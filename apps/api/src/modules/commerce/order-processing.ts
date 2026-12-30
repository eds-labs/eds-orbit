import { draftCancellationFence } from "./lifecycle-inbox.ts";
import { z, ZodError } from "zod";
import { Prisma, scoped, withSavepoint, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { commerceOrderImport } from "../../../../../packages/schemas/src/commerce-orders.ts";
import type { CommerceSalesOrderReviewInput } from "../../../../../packages/schemas/src/sales-commerce-order-import.ts";
import { assertBoundApiPrincipal, readActiveApiPrincipal, requireApiScope } from "../../platform/api-keys/keys.ts";
import type { JobDef } from "../../platform/jobs/types.ts";
import { jobErrorCode, retryableJobError } from "../../platform/jobs/retry.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { inAuthorizedOrderIntake } from "../../platform/tenancy/order-intake.ts";
import { audit, data, DomainError } from "../../platform/shared.ts";
import { createOrderDraft, patchOrderDraft, saveCommerceIntakeReview } from "../sales/contract.ts";
import { activeListingChannel } from "./catalog.ts";
import { commerceTenant, requireCommerceChannel } from "./contract.ts";
import { commerceOrderJobClass, commerceOrderReceiptKind, orderImportEnabled, orderPolicy, orderReceipt } from "./order-inbox.ts";
import { resolveOrderDraft } from "./order-mappings.ts";
import { commerceNotFound } from "./records.ts";
import { commerceScopes } from "./scopes.ts";

async function blocked(tx: DbTx, scope: Scope, job: Record<string, unknown>, errorCode: string) {
  await tx.commerceInboxReceipt.updateMany({
    where: {
      ...commerceTenant(scope), id: String(job.resourceId), kind: commerceOrderReceiptKind,
      revision: Number(job.revision), state: "accepted",
    },
    data: { state: "failed", errorCode },
  });
}

const jobClaim = z.object({
  status: z.literal("running"), worker: z.string(), attempts: z.int().positive(), leaseUntil: z.iso.datetime(),
});

async function currentClaim(tx: DbTx, scope: Scope, id: string, job: unknown) {
  const claimed = jobClaim.safeParse(job).data;
  if (!claimed || Date.parse(claimed.leaseUntil) <= Date.now()) return false;
  const row = await tx.entity.findFirst({ where: { ...commerceTenant(scope), id, kind: "jobs" } });
  if (!row) return false;
  const active = jobClaim.safeParse(data(row)).data;
  return active?.worker === claimed.worker && active.attempts === claimed.attempts && active.leaseUntil === claimed.leaseUntil;
}

export const commerceOrderJob: JobDef = {
  queueClass: commerceOrderJobClass,
  finalizeOnlyCurrentClaim: true,
  reportRetryExceptions: false,
  onBlockedByModule: (tx, job, scope) => blocked(tx, scope, job, "COMMERCE_MODULE_UNAVAILABLE"),
  onBlockedByPause: (tx, job, scope) => blocked(tx, scope, job, "PROJECT_PAUSED"),
  onLeaseExpired: async (tx, scope, job) => {
    if (job.attempts >= job.maxAttempts) await blocked(tx, scope, job, "COMMERCE_ORDER_RETRY_EXHAUSTED");
  },
  async handler({ scope, jobId, job }) {
    const run = <T>(work: (tx: DbTx) => Promise<T>) => scoped(scope.workspaceId, scope.projectId, work);
    const failCurrent = (code: string) => run(async tx => {
      if (await currentClaim(tx, scope, jobId, job)) await blocked(tx, scope, job, code);
    });
    try {
      await run(async (tx) => {
        if (!await currentClaim(tx, scope, jobId, job)) return;
        const tenant = commerceTenant(scope);
        const row = await tx.commerceInboxReceipt.findFirst({ where: {
          ...tenant, id: String(job.resourceId), kind: commerceOrderReceiptKind,
          revision: Number(job.revision), state: "accepted",
        } });
        if (!row?.channelId) return;
        const { order, revision } = await orderReceipt(tx, scope, row.channelId, row.id);
        if (order.currentReceiptId !== row.id) return;
        if (await draftCancellationFence(tx, scope, row.channelId, order.id))
          return blocked(tx, scope, job, "COMMERCE_ORDER_CANCELLED");
        if (!orderImportEnabled() || !(await orderPolicy(tx, scope, row.channelId)).policy.enabled)
          return blocked(tx, scope, job, "COMMERCE_ORDER_IMPORT_DISABLED");
        const project = await tx.project.findFirst({ where: { workspaceId: scope.workspaceId, id: scope.projectId, kind: "project" }, select: { paused: true } });
        if (project?.paused !== false) return blocked(tx, scope, job, "PROJECT_PAUSED");
        const principal = await readActiveApiPrincipal(scope, row.keyId);
        if (principal.commerceInstallationId !== row.installationId) throw commerceNotFound();
        requireApiScope(principal, commerceScopes.orderWrite);
        await assertBoundApiPrincipal(tx, principal);
        const access = await requireCommerceChannel(tx, principal, row.channelId, "orders.write");
        if (access.channel.accountId !== order.accountId) throw commerceNotFound();
        await assertModuleEnabled(tx, scope, "sales");
        const input = commerceOrderImport.parse(row.payload);
        const native = order.orderId && await tx.financeSaleOrder.findFirst({ where: { ...tenant, id: order.orderId } });
        if (order.orderId && (!native || native.status !== "draft" || native.version !== order.draftVersion)) {
          await tx.commerceInboxReceipt.update({ where: { id: row.id }, data: {
            state: "needs_review", result: [{ code: "COMMERCE_ORDER_NATIVE_DRAFT_CHANGED" }],
          } });
          return;
        }
        await inAuthorizedOrderIntake(tx, principal, async () => {
          const outcome = await withSavepoint<{
            issues: { code: string; externalLineId?: string }[];
            draft?: CommerceSalesOrderReviewInput["draft"];
            materialized?: { id: string; version: number };
            handoff?: CommerceSalesOrderReviewInput["handoff"];
            methodRevisions?: { shipping: number; payment: number };
            releasedChannelPrices?: CommerceSalesOrderReviewInput["releasedChannelPrices"];
          }>(tx, async () => {
            const mapped = await resolveOrderDraft(tx, principal.scope, order, input);
            if (!mapped.draft) return { issues: mapped.issues };
            const draft = mapped.draft;
            const freight = {
              source: "external" as const,
              channelId: order.channelId,
              price: { amount: input.shipping.gross, basis: "gross" as const, currency: input.currency },
              reportedTax: input.shipping.tax,
              reportedNet: input.shipping.net,
              reason: "Commercial shipping amount supplied by the sales channel",
            };
            const materialized = native
              ? await patchOrderDraft(tx, principal.scope, native.id, { ...draft, expectedVersion: native.version }, "delivery", freight)
              : await createOrderDraft(tx, principal.scope, { ...draft, id: order.id }, undefined, "delivery", freight);
            return { ...mapped, materialized };
          }, (error) => {
            if (!(error instanceof DomainError) && !(error instanceof ZodError)) throw error;
            if (error instanceof DomainError && error.status >= 500) throw error;
            return { issues: [{ code: error instanceof DomainError ? error.code : "COMMERCE_ORDER_NATIVE_VALIDATION_FAILED" }] };
          });
          const { draft: mapped, materialized, handoff, releasedChannelPrices } = outcome;
          const source = { kind: access.channel.kind === "marketplace" ? "marketplace" : "shop",
            shopId: order.accountId, sourceId: order.channelId } as const;
          const normalized: CommerceSalesOrderReviewInput = {
            source: { shopId: order.accountId, channelId: order.channelId, orderId: order.externalOrderId, revision: revision.sourceRevision },
            destinationKind: input.destination, draft: mapped, revisionSequence: revision.sequence,
            totals: { ...input.totals, currency: input.currency, shippingGross: input.shipping.gross },
            unresolvedLines: [], handoff, releasedChannelPrices,
          };
          const review = await saveCommerceIntakeReview(tx, principal.scope, normalized, source, materialized ?? null, outcome.issues);
          await tx.commerceOrderImport.update({ where: { id: order.id }, data: {
            reviewId: review.id,
            ...(materialized && { orderId: materialized.id, draftVersion: materialized.version, customerId: mapped?.customerId }),
          } });
          await tx.commerceInboxReceipt.update({ where: { id: row.id }, data: {
            state: materialized ? "draft_created" : "needs_review",
            result: outcome.issues.length ? outcome.issues : Prisma.DbNull,
          } });
          await audit(tx, principal.scope, "commerce.order_import.processed", order.id, {
            receiptId: row.id, reviewId: review.id, orderId: materialized?.id, methodRevisions: outcome.methodRevisions, issues: outcome.issues.map(x => x.code),
          });
        });
      });
    } catch (error) {
      if (error instanceof DomainError && [401, 403, 404].includes(error.status)) {
        await failCurrent("COMMERCE_ORDER_AUTHORITY_UNAVAILABLE");
        return;
      }
      if (!retryableJobError(jobErrorCode(error)) || job.attempts >= job.maxAttempts) {
        await failCurrent(error instanceof DomainError && error.status < 500 ? error.code : "COMMERCE_ORDER_RETRY_EXHAUSTED");
        return;
      }
      throw error;
    }
  },
};

export const commerceOrderReviewSource: NonNullable<ModuleContributions["commerceSalesOrderReviewSource"]> = async (tx, scope, input) => {
  if (!orderImportEnabled()) return null;
  const tenant = commerceTenant(scope);
  const { shopId, channelId, orderId, revision } = input.source;
  const order = await tx.commerceOrderImport.findFirst({
    where: { ...tenant, channelId, accountId: shopId, externalOrderId: orderId },
  });
  if (!order) return null;
  const receipt = await orderReceipt(tx, scope, channelId, order.currentReceiptId);
  if (receipt.revision.sourceRevision !== revision || receipt.receipt.state !== "draft_created" ||
      !(await orderPolicy(tx, scope, channelId)).policy.enabled || !input.draft) return null;
  const channel = await activeListingChannel(tx, scope, channelId);
  return {
    source: { kind: channel.kind === "marketplace" ? "marketplace" : "shop", shopId, sourceId: channelId },
    inventoryAuthority: order.inventoryAuthority === "orbit" ? "orbit" : "external",
    // The local pilot is always manual. Reported payment is source evidence,
    // never a verified Finance payment.
    autoRelease: false, mappingsApproved: true, resolvedDraft: input.draft,
  };
};
