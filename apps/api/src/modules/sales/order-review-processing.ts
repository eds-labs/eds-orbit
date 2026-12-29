import { reservationSummaries } from "./reservation-bindings.ts";
import { salesStockIndicators } from "../inventory/contract.ts";
import { requireModule } from "./gate.ts";
import { authorizedOrderIntake } from "../../platform/tenancy/order-intake.ts";
import { publishErpWorkflowEvent } from "../../platform/events/erp-workflow-events.ts";
import { z } from "zod";
import { Prisma, scoped, withSavepoint, type DbTx } from "../../../../../packages/db/src/index.ts";
import { ids, json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  commerceSalesOrderImportInput,
  commerceSalesOrderImportReceipt,
  commerceSalesOrderReviewInput,
  type CommerceSalesOrderImport,
  type CommerceSalesOrderReviewInput,
} from "../../../../../packages/schemas/src/sales-commerce-order-import.ts";
import {
  orderReviewAssessment, orderReviewPaymentEvidence, orderReviewSource, orderReviewView,
  type OrderReviewAssessment, type OrderReviewList, type OrderReviewPaymentEvidence,
  type OrderReviewQuery, type OrderReviewReason, type OrderReviewReleaseInput, type OrderReviewSource,
  type OrderReviewView, type OrderReviewSubmitInput, type OrderReviewVersionInput,
} from "../../../../../packages/schemas/src/sales-order-review.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import type { JobDef, PeriodicTask } from "../../platform/jobs/types.ts";
import {
  registeredCommerceSalesOrderImport,
  registeredCommerceSalesOrderReviewSource,
} from "../../platform/modules/contributions.ts";
import { enabledModules } from "../../platform/modules/enforcement.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { audit, data, DomainError, hash } from "../../shared.ts";
import { orderReviewEnabled, requireOrderReview } from "./order-review-access.ts";
import { createOrderDraft, patchOrderDraft } from "./order-drafts.ts";
import { evaluateOrderReview } from "./order-review-evaluation.ts";
import { resolveOrderReviewRules } from "./order-review-rules.ts";
import { READ, WRITE } from "./permissions.ts";
import { releaseReviewedOrder } from "./release-order.ts";
import { readShippingReadiness } from "./shipping-readiness.ts";

const queue = "sales_order_review";
const stockShort = "ORDER_REVIEW_STOCK_SHORT";
const maxVersion = 2_147_483_647;
const localSource = { kind: "orbit" } as const;
const commerceEnvelope = z.object({
  authority: z.enum(["legacy", "review", "intake"]),
  input: commerceSalesOrderReviewInput,
});
type CommerceEnvelope = z.output<typeof commerceEnvelope>;
type Review = Prisma.SalesOrderReviewGetPayload<object>;
type OrderReviewStatus = OrderReviewView["status"];
type ResolvedRules = Awaited<ReturnType<typeof resolveOrderReviewRules>>;
type Receipt = { movementId: string; stockItemId: string; quantity: number };
type Grant = {
  source: OrderReviewSource;
  autoRelease: boolean;
  mappingsApproved: boolean;
  resolvedDraft?: CommerceSalesOrderImport["draft"];
  inventoryAuthority: "orbit" | "external";
  paymentEvidence?: OrderReviewPaymentEvidence;
};
const jobEnvelope = z.object({
  resourceId: z.uuid(),
  actorId: z.string().min(1),
  version: z.coerce.number().int().positive(),
});
const liveClaim = z.object({
  status: z.literal("running"),
  attempts: z.int().positive(),
  worker: z.string().min(1),
  leaseUntil: z.iso.datetime(),
});

const domainFailure = (error: unknown): error is DomainError =>
  error instanceof DomainError && [400, 403, 404, 409, 422].includes(error.status);
const tenant = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });

function hard(code: string): OrderReviewReason {
  return { code, level: "hard" };
}

function assessmentOf(review: Review) {
  return orderReviewAssessment.safeParse(review.result).data;
}

function sourceOf(review: Review) {
  return orderReviewSource.parse(review.source);
}

function publicAssessment(assessment: OrderReviewAssessment) {
  return orderReviewAssessment.parse({
    reasons: assessment.reasons,
    expectedVersion: assessment.expectedVersion,
    approvalHash: assessment.approvalHash,
    partialDeliveryAllowed: assessment.partialDeliveryAllowed,
    readyAfterRelease: assessment.readyAfterRelease,
  });
}

function view(review: Review, orderReference?: string, commerce?: OrderReviewView["commerce"]) {
  const evaluation = assessmentOf(review);
  const external = commerceEnvelope.safeParse(review.normalizedInput);
  return orderReviewView.parse({
    id: review.id,
    orderId: review.orderId,
    orderVersion: review.orderVersion ?? undefined,
    version: review.version,
    source: sourceOf(review),
    status: review.status,
    reasons: evaluation?.reasons ?? [],
    orderReference: orderReference ?? null,
    sourceReference: external.data?.input.source.orderId ?? null,
    commerce,
    readyAfterRelease: evaluation?.readyAfterRelease,
    canRecheck: review.submitted && review.status !== "released" && (!commerce || commerce.importStatus === "draft_created"),
    canRelease: review.submitted && review.status !== "released" &&
      Boolean(evaluation?.approvalHash) &&
      !evaluation?.reasons.some(({ level }) => level === "hard" || level === "waiting"),
    submitted: review.submitted,
    updatedAt: review.updatedAt.toISOString(),
  });
}

function visibleOrderReference(order: { draftReference: string | null; externalKey: string; status: string }) {
  return order.status === "draft" ? order.draftReference ?? order.externalKey : order.externalKey;
}

async function orderReference(tx: DbTx, scope: Scope, orderId: string | null) {
  if (!orderId) return undefined;
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...tenant(scope), id: orderId },
    select: { externalKey: true, draftReference: true, status: true },
  });
  return order ? visibleOrderReference(order) : undefined;
}

async function commerceReviewMetadata(tx: DbTx, scope: Scope, reviews: readonly Review[]) {
  const keys = reviews.filter(row => commerceEnvelope.safeParse(row.normalizedInput).data?.authority === "intake").map(row => row.id);
  if (!keys.length) return new Map<string, NonNullable<OrderReviewView["commerce"]>>();
  const imports = await tx.commerceOrderImport.findMany({ where: { ...tenant(scope), reviewId: { in: keys } } });
  const [receipts, channels] = await Promise.all([
    tx.commerceInboxReceipt.findMany({ where: { ...tenant(scope), id: { in: imports.map(row => row.currentReceiptId) } },
      select: { id: true, state: true, errorCode: true, result: true },
    }),
    tx.commerceChannel.findMany({ where: { ...tenant(scope), id: { in: imports.map(row => row.channelId) } }, select: { id: true, name: true } }),
  ]);
  const byReceipt = new Map(receipts.map(receipt => [receipt.id, receipt]));
  const byChannel = new Map(channels.map(channel => [channel.id, channel.name]));
  return new Map(imports.flatMap((row): [string, NonNullable<OrderReviewView["commerce"]>][] => {
    const receipt = byReceipt.get(row.currentReceiptId);
    if (!row.reviewId || !receipt) return [];
    const issues = z.array(z.object({ code: z.string() })).safeParse(receipt.result).data ?? [];
    return [[row.reviewId, {
      externalOrderNumber: row.externalOrderNumber, channelName: byChannel.get(row.channelId) ?? null,
      importStatus: receipt.state, reservationStatus: row.inventoryAuthority === "orbit" ? "native" : row.handoffAt ? "bound" : "awaiting_handoff",
      issueCodes: [...issues.map(({ code }) => code), ...(receipt.errorCode ? [receipt.errorCode] : [])],
    }]];
  }));
}

async function projectView(tx: DbTx, scope: Scope, review: Review) {
  const [reference, commerce] = await Promise.all([
    orderReference(tx, scope, review.orderId),
    commerceReviewMetadata(tx, scope, [review]),
  ]);
  const result = view(review, reference, commerce.get(review.id));
  if (review.status === "released" && review.orderId && await salesStockIndicators(tx, scope)) {
    const lifecycle = (await reservationSummaries(tx, scope, [review.orderId])).get(review.orderId);
    if (lifecycle) return { ...result, reservationLifecycle: lifecycle };
  }
  return result;
}

async function findReview(tx: DbTx, scope: Scope, id: string) {
  const row = await tx.salesOrderReview.findFirst({ where: { ...tenant(scope), id } });
  if (!row) throw new DomainError("ORDER_REVIEW_NOT_FOUND", 404);
  return row;
}

async function lookupOrderReview(tx: DbTx, scope: Scope, orderId: string) {
  return tx.salesOrderReview.findFirst({ where: { ...tenant(scope), orderId } });
}

export async function reviewSourceForOrder(tx: DbTx, scope: Scope, orderId: string) {
  const row = await lookupOrderReview(tx, scope, orderId);
  return row ? sourceOf(row) : localSource;
}

export async function reviewEvidenceForOrder(tx: DbTx, scope: Scope, orderId: string) {
  const row = await lookupOrderReview(tx, scope, orderId);
  if (!row?.sourceKey) return { reasons: [] };
  const envelope = commerceEnvelope.safeParse(row.normalizedInput).data;
  const identity = envelope?.authority === "intake" ? scope : await actorScope(scope.workspaceId, scope.projectId, row.actorId);
  const origin = identity && moduleScope(identity, "sales");
  const grant = origin && envelope ? await resolveGrant(tx, origin, envelope) : null;
  const proof = commerceReviewProof(row, envelope, grant);
  return {
    reasons: proof.reasons,
    source: grant?.source,
    commerceImport: proof.commerceImport,
    paymentEvidence: proof.evidence,
    totals: envelope?.input.totals,
    handoff: envelope?.authority === "intake" ? envelope.input.handoff : undefined,
    releasedChannelPrices: envelope?.authority === "intake" ? envelope.input.releasedChannelPrices : undefined,
    enforceImportedPriceApproval: envelope?.authority === "intake",
  };
}

export async function readOrderReviews(tx: DbTx, scope: Scope, query: OrderReviewQuery): Promise<OrderReviewList> {
  await requireOrderReview(tx, scope, READ);
  const filter = {
    ...tenant(scope),
    ...(query.orderId ? { orderId: query.orderId } : {}),
    ...(query.status ? { status: query.status } : query.orderId ? {} : { submitted: true }),
  };
  if (query.cursor && !await tx.salesOrderReview.findFirst({
    where: { ...filter, id: query.cursor }, select: { id: true },
  })) throw new DomainError("ORDER_REVIEW_CURSOR_NOT_FOUND", 404);
  const rows = await tx.salesOrderReview.findMany({
    where: filter,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    cursor: query.cursor ? { id: query.cursor } : undefined,
    skip: query.cursor ? 1 : 0,
    take: query.limit + 1,
  });
  const page = rows.slice(0, query.limit);
  const references = await tx.financeSaleOrder.findMany({
    where: { ...tenant(scope), id: { in: page.flatMap(({ orderId }) => orderId ? [orderId] : []) } },
    select: { id: true, externalKey: true, draftReference: true, status: true },
  });
  const mapped = new Map(references.map((order) => [order.id, visibleOrderReference(order)]));
  const commerce = await commerceReviewMetadata(tx, scope, page);
  return {
    items: page.map((row) => view(row, row.orderId ? mapped.get(row.orderId) : undefined, commerce.get(row.id))),
    nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
  };
}

export async function readOrderReview(tx: DbTx, scope: Scope, id: string) {
  await requireOrderReview(tx, scope, READ);
  return projectView(tx, scope, await findReview(tx, scope, id));
}

async function requireRunningProject(tx: DbTx, scope: Scope) {
  const project = await tx.project.findFirst({
    where: { id: scope.projectId, workspaceId: scope.workspaceId, kind: "project" },
    select: { paused: true },
  });
  if (!project) throw new DomainError("NOT_FOUND", 404);
  if (project.paused) throw new DomainError("PROJECT_PAUSED", 409);
}

async function currentActor(tx: DbTx, scope: Scope, actorId: string) {
  const actor = await actorScope(scope.workspaceId, scope.projectId, actorId);
  if (!actor) throw new DomainError("ORDER_REVIEW_ACTOR_UNAVAILABLE", 403);
  const sales = moduleScope(actor, "sales");
  await requireOrderReview(tx, sales, WRITE);
  return sales;
}

function assertVersion(row: Review, expectedVersion: number) {
  if (row.version !== expectedVersion || row.version >= maxVersion)
    throw new DomainError("ORDER_REVIEW_VERSION_CONFLICT", 409);
}

async function loadDraftVersion(tx: DbTx, scope: Scope, orderId: string) {
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...tenant(scope), id: orderId },
    select: { version: true, status: true, immediateSale: true, directFulfillment: true, noChargeReplacement: true },
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  if (order.status !== "draft" || order.immediateSale || order.directFulfillment || order.noChargeReplacement)
    throw new DomainError("ORDER_REVIEW_ORDER_INELIGIBLE", 409);
  return order.version;
}

async function queueReview(tx: DbTx, scope: Scope, review: Review, cause: string) {
  const actor = { ...scope, userId: review.actorId };
  const job = await enqueue(tx, actor, queue, review.id,
    `${queue}:${review.id}:${review.version}`, new Date(),
    { version: String(review.version), cause });
  return tx.salesOrderReview.update({
    where: { id: review.id },
    data: { jobId: job.id, status: "pending", retryAt: null },
  });
}

async function recordDecision(
  tx: DbTx, scope: Scope, review: Review, kind: string, rules: ResolvedRules | null,
  assessment: OrderReviewAssessment, details: { reason?: string; evidence?: OrderReviewPaymentEvidence; cause?: string } = {},
) {
  const evidence = details.evidence && {
    reference: details.evidence.reference,
    state: details.evidence.state,
    verifiedAt: details.evidence.verifiedAt,
  };
  await tx.salesOrderReviewDecision.create({
    data: {
      ...ids(scope), reviewId: review.id, actorId: scope.userId, kind, status: review.status,
      details: json({
        orderId: review.orderId, orderVersion: review.orderVersion, sourceRevision: review.sourceRevision,
        versions: rules?.revisions ?? [], reviewVersion: review.version, assessment,
        cause: details.cause, reason: details.reason, evidence,
      }),
    },
  });
  await audit(tx, scope, `sales.order_review.${kind}`, review.id, {
    orderId: review.orderId, reviewVersion: review.version, ruleRevisions: rules?.revisions ?? [],
    status: review.status, codes: assessment.reasons.map(({ code }) => code),
  });
}

function unavailable(reasons: OrderReviewReason[]): OrderReviewAssessment {
  return { reasons, partialDeliveryAllowed: false, readyAfterRelease: false };
}

async function saveDecision(
  tx: DbTx, scope: Scope, review: Review, kind: string, status: OrderReviewStatus,
  rules: ResolvedRules | null, assessment: OrderReviewAssessment & { stockItemIds?: string[] },
  details?: Parameters<typeof recordDecision>[6],
) {
  const assessed = publicAssessment(assessment);
  const next = await tx.salesOrderReview.update({
    where: { id: review.id },
    data: {
      version: { increment: 1 }, status, result: json(assessed),
      orderVersion: assessment.expectedVersion ?? review.orderVersion,
      stockItemIds: status === "released" ? [] : [...new Set(assessment.stockItemIds ?? [])],
      ...(details?.evidence && { paymentEvidence: json(details.evidence) }),
    },
  });
  await recordDecision(tx, scope, next, kind, rules, assessed, details);
  return next;
}

export async function checkOrderReviewDraft(tx: DbTx, scope: Scope, orderId: string, expectedVersion: number) {
  if (!orderReviewEnabled()) return;
  await requireOrderReview(tx, scope, WRITE);
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...tenant(scope), id: orderId },
    select: { version: true, status: true, immediateSale: true, directFulfillment: true, noChargeReplacement: true },
  });
  if (!order || order.version !== expectedVersion || order.status !== "draft" ||
      order.immediateSale || order.directFulfillment || order.noChargeReplacement) return;
  const previous = await lookupOrderReview(tx, scope, orderId);
  if (previous?.orderVersion === expectedVersion || previous?.status === "released") return;
  if (previous?.submitted) {
    await queueReview(tx, scope, await tx.salesOrderReview.update({
      where: { id: previous.id }, data: { orderVersion: expectedVersion, version: { increment: 1 } },
    }), "draft_changed");
    return;
  }
  const rules = await resolveOrderReviewRules(tx, scope, localSource);
  const evaluated = await evaluateOrderReview(tx, scope, orderId, rules.policy);
  const assessment = publicAssessment(evaluated);
  const saved = previous
    ? await tx.salesOrderReview.update({
      where: { id: previous.id },
      data: { version: { increment: 1 }, orderVersion: expectedVersion, result: json(assessment) },
    })
    : await tx.salesOrderReview.create({
      data: { ...ids(scope), orderId, orderVersion: expectedVersion, actorId: scope.userId,
        source: json(localSource), status: "draft", submitted: false, result: json(assessment) },
    });
  await recordDecision(tx, scope, saved, "checked", rules, assessment);
}

export async function submitOrderReview(tx: DbTx, scope: Scope, input: OrderReviewSubmitInput) {
  await requireOrderReview(tx, scope, WRITE);
  await requireRunningProject(tx, scope);
  const version = await loadDraftVersion(tx, scope, input.orderId);
  if (version !== input.expectedVersion) throw new DomainError("ORDER_REVIEW_ORDER_CHANGED", 409);
  const old = await lookupOrderReview(tx, scope, input.orderId);
  if (old?.submitted && old.orderVersion === version)
    return projectView(tx, scope, old);
  const row = old
    ? await tx.salesOrderReview.update({
      where: { id: old.id },
      data: { version: { increment: 1 }, submitted: true, orderVersion: version,
        ...(!old.sourceKey && { actorId: scope.userId }) },
    })
    : await tx.salesOrderReview.create({
      data: { ...ids(scope), orderId: input.orderId, orderVersion: version, actorId: scope.userId,
        source: json(localSource), status: "pending", submitted: true },
    });
  const queued = await queueReview(tx, scope, row, "submitted");
  await recordDecision(tx, scope, queued, "submitted", null, unavailable([]));
  return projectView(tx, scope, queued);
}

export async function recheckOrderReview(tx: DbTx, scope: Scope, id: string, input: OrderReviewVersionInput) {
  await requireOrderReview(tx, scope, WRITE);
  await requireRunningProject(tx, scope);
  const row = await findReview(tx, scope, id);
  assertVersion(row, input.expectedVersion);
  if (row.status === "released" || !row.submitted)
    throw new DomainError("ORDER_REVIEW_NOT_RECHECKABLE", 409);
  const queued = await queueReview(tx, scope, await tx.salesOrderReview.update({
    where: { id }, data: { version: { increment: 1 }, ...((!row.sourceKey || commerceEnvelope.safeParse(row.normalizedInput).data?.authority === "intake") && { actorId: scope.userId }) },
  }), "operator_recheck");
  await recordDecision(tx, scope, queued, "rechecked", null, unavailable([]));
  return projectView(tx, scope, queued);
}

function exactCommerceImport(input: CommerceSalesOrderReviewInput, resolvedDraft?: CommerceSalesOrderImport["draft"]) {
  const needsMapping = !input.draft || Boolean(input.unresolvedLines.length) ||
    input.draft.lines.some(({ itemId, articleId }) => !itemId && !articleId);
  const mapped = commerceSalesOrderImportInput.safeParse({
    source: input.source, destinationKind: input.destinationKind,
    draft: needsMapping && resolvedDraft ? resolvedDraft : input.draft,
  });
  return mapped.data;
}

async function resolveGrant(tx: DbTx, scope: Scope, envelope: CommerceEnvelope): Promise<Grant | null> {
  if (envelope.authority === "review" || envelope.authority === "intake") {
    const grant = await registeredCommerceSalesOrderReviewSource()?.(tx, scope, envelope.input);
    if (!grant) return null;
    const source = orderReviewSource.parse(grant.source);
    if (source.kind === "orbit" || source.sourceId !== envelope.input.source.channelId ||
        (source.shopId !== undefined && source.shopId !== envelope.input.source.shopId))
      return null;
    return {
      ...grant, source,
      resolvedDraft: grant.resolvedDraft
        ? commerceSalesOrderImportInput.shape.draft.parse(grant.resolvedDraft) : undefined,
      paymentEvidence: grant.paymentEvidence ? orderReviewPaymentEvidence.parse(grant.paymentEvidence) : undefined,
    };
  }
  const input = exactCommerceImport(envelope.input);
  if (!input) return null;
  const grant = await registeredCommerceSalesOrderImport()?.(tx, scope, input);
  return grant ? {
    ...grant, mappingsApproved: true,
    source: { kind: "shop", shopId: input.source.shopId, sourceId: input.source.channelId },
  } : null;
}

function staleEvidence(prior: OrderReviewPaymentEvidence | undefined, current: OrderReviewPaymentEvidence | undefined) {
  if (!prior || !current) return false;
  const earlier = Date.parse(prior.verifiedAt);
  const incoming = Date.parse(current.verifiedAt);
  return incoming < earlier || (incoming === earlier && hash(prior) !== hash(current));
}

function validEvidenceUpdate(prior: OrderReviewPaymentEvidence | undefined, current: OrderReviewPaymentEvidence | undefined) {
  return Boolean(current && !staleEvidence(prior, current) && hash(prior ?? null) !== hash(current ?? null));
}

function commerceKey({ shopId, channelId, orderId }: CommerceSalesOrderReviewInput["source"]) {
  return hash([shopId, channelId, orderId]);
}

function commerceReviewProof(row: Review, envelope: CommerceEnvelope | undefined, grant: Grant | null | undefined) {
  const commerceImport = envelope && exactCommerceImport(envelope.input, grant?.resolvedDraft);
  const priorEvidence = orderReviewPaymentEvidence.safeParse(row.paymentEvidence).data;
  const stale = staleEvidence(priorEvidence, grant?.paymentEvidence);
  const reasons: OrderReviewReason[] = [];
  if (row.sourceKey && (!envelope || !grant))
    reasons.push(hard("COMMERCE_ORDER_SOURCE_UNAVAILABLE"));
  if (stale) reasons.push(hard("COMMERCE_ORDER_PAYMENT_EVIDENCE_STALE"));
  if (grant?.inventoryAuthority === "external" && !(envelope?.authority === "intake" && envelope.input.handoff))
    reasons.push(hard("COMMERCE_ORDER_EXTERNAL_RESERVATION_UNSUPPORTED"));
  if (envelope && (!commerceImport || !grant?.mappingsApproved ||
      (!grant.resolvedDraft && envelope.input.unresolvedLines.length)))
    reasons.push(hard("COMMERCE_ORDER_LINE_UNMAPPED"));
  return { commerceImport, evidence: stale ? undefined : grant?.paymentEvidence, reasons };
}

/** A work item already managed by WF.05 remains the external identity
 * authority even when new review processing is disabled. */
export async function legacyCommerceReviewReplay(tx: DbTx, scope: Scope, input: CommerceSalesOrderImport) {
  const prior = await tx.salesOrderReview.findFirst({
    where: { ...tenant(scope), sourceKey: commerceKey(input.source) },
  });
  if (!prior) return null;
  const envelope = commerceEnvelope.safeParse(prior.normalizedInput).data;
  const mapped = envelope && exactCommerceImport(envelope.input);
  if (prior.sourceRevision !== input.source.revision || (mapped && hash(mapped) !== hash(input)))
    throw new DomainError("COMMERCE_ORDER_IMPORT_CONFLICT", 409);
  if (prior.status === "released" && prior.orderId) {
    const order = await tx.financeSaleOrder.findFirst({
      where: { ...tenant(scope), id: prior.orderId }, select: { releaseSnapshot: true },
    });
    const receipt = commerceSalesOrderImportReceipt.safeParse(
      (order?.releaseSnapshot as { commerceImport?: unknown } | null)?.commerceImport,
    );
    if (!receipt.success || receipt.data.identityHash !== prior.sourceKey ||
        receipt.data.payloadHash !== hash(input))
      throw new DomainError("COMMERCE_ORDER_IMPORT_CONFLICT", 409);
    return { orderId: prior.orderId, status: "released" as const };
  }
  throw new DomainError("COMMERCE_ORDER_REVIEW_PENDING", 409);
}

export async function acceptCommerceOrderReview(
  tx: DbTx, scope: Scope, input: CommerceSalesOrderReviewInput, authority: CommerceEnvelope["authority"],
) {
  await requireOrderReview(tx, scope, WRITE);
  await requireRunningProject(tx, scope);
  const envelope = { authority, input };
  const grant = await resolveGrant(tx, scope, envelope);
  if (!grant) throw new DomainError("COMMERCE_ORDER_SOURCE_UNAVAILABLE", 404);
  const { revision } = input.source;
  const sourceKey = commerceKey(input.source);
  const payloadHash = hash(input);
  const prior = await tx.salesOrderReview.findFirst({ where: { ...tenant(scope), sourceKey } });
  if (prior) {
    const previous = commerceEnvelope.parse(prior.normalizedInput);
    if (previous.authority !== authority)
      throw new DomainError("COMMERCE_ORDER_IMPORT_CONFLICT", 409);
    if (prior.sourceRevision === revision) {
      if (prior.payloadHash !== payloadHash) throw new DomainError("COMMERCE_ORDER_IMPORT_CONFLICT", 409);
      const oldEvidence = orderReviewPaymentEvidence.safeParse(prior.paymentEvidence).data;
      if (prior.status === "released") return projectView(tx, scope, prior);
      if (staleEvidence(oldEvidence, grant.paymentEvidence))
        throw new DomainError("COMMERCE_ORDER_PAYMENT_EVIDENCE_STALE", 409);
      if (!validEvidenceUpdate(oldEvidence, grant.paymentEvidence))
        return projectView(tx, scope, prior);
      const changed = await tx.salesOrderReview.update({
        where: { id: prior.id },
        data: { version: { increment: 1 }, paymentEvidence: grant.paymentEvidence
          ? json(grant.paymentEvidence) : Prisma.DbNull },
      });
      return projectView(tx, scope, await queueReview(tx, scope, changed, "payment_evidence"));
    }
    if (prior.status === "released" || input.revisionSequence === undefined ||
        previous.input.revisionSequence === undefined ||
        input.revisionSequence <= previous.input.revisionSequence)
      throw new DomainError("COMMERCE_ORDER_IMPORT_CONFLICT", 409);
    const changed = await tx.salesOrderReview.update({
      where: { id: prior.id },
      data: {
        sourceRevision: revision, payloadHash, normalizedInput: json(envelope), source: json(grant.source),
        version: { increment: 1 }, orderVersion: null, stockItemIds: [],
        paymentEvidence: grant.paymentEvidence ? json(grant.paymentEvidence) : Prisma.DbNull,
      },
    });
    const queued = await queueReview(tx, scope, changed, "source_revision");
    await recordDecision(tx, scope, queued, "import_updated", null, unavailable([]));
    return projectView(tx, scope, queued);
  }

  const legacy = await tx.financeSaleOrder.findFirst({
    where: { ...tenant(scope), releaseSnapshot: { path: ["commerceImport", "identityHash"], equals: sourceKey } },
    select: { id: true, version: true, releaseSnapshot: true },
  });
  if (legacy) {
    const mapped = exactCommerceImport(input);
    const match = commerceSalesOrderImportReceipt.safeParse(
      (legacy.releaseSnapshot as { commerceImport?: unknown } | null)?.commerceImport,
    );
    if (!mapped || !match.success || match.data.payloadHash !== hash(mapped))
      throw new DomainError("COMMERCE_ORDER_IMPORT_CONFLICT", 409);
  }
  const created = await tx.salesOrderReview.create({
    data: {
      ...ids(scope), actorId: scope.userId, source: json(grant.source), sourceKey,
      sourceRevision: revision, payloadHash, normalizedInput: json(envelope), submitted: true,
      paymentEvidence: grant.paymentEvidence ? json(grant.paymentEvidence) : Prisma.DbNull,
      orderId: legacy?.id, orderVersion: legacy?.version, status: legacy ? "released" : "pending",
    },
  });
  const result = legacy ? created : await queueReview(tx, scope, created, "imported");
  await recordDecision(tx, scope, result, legacy ? "legacy_linked" : "imported", null, unavailable([]));
  if (!legacy) await publishErpWorkflowEvent(tx, scope, "order_imported", "sales.order_review", result.id, {
    orderId: result.orderId ?? undefined, reviewId: result.id,
  });
  return projectView(tx, scope, result);
}

/** Link the Commerce worker's order to the native WF.05 lane without assigning it a Sales role. */
export async function saveCommerceIntakeReview(
  tx: DbTx, scope: Scope, input: CommerceSalesOrderReviewInput, source: OrderReviewSource,
  order: { id: string; version: number } | null, issues: readonly { code: string }[],
) {
  if (!authorizedOrderIntake(tx, scope) || !orderReviewEnabled())
    throw new DomainError("FORBIDDEN", 403);
  await requireModule(tx, scope);
  await requireRunningProject(tx, scope);
  const sourceKey = commerceKey(input.source);
  const prior = await tx.salesOrderReview.findFirst({ where: { ...tenant(scope), sourceKey } });
  if (prior && (prior.status === "released" || commerceEnvelope.safeParse(prior.normalizedInput).data?.authority !== "intake" ||
      (prior.orderId && order && prior.orderId !== order.id)))
    throw new DomainError("COMMERCE_ORDER_IMPORT_CONFLICT", 409);
  const data = {
    source: json(source), sourceRevision: input.source.revision, payloadHash: hash(input),
    normalizedInput: json({ authority: "intake", input }), submitted: true,
    status: "needs_review", result: json(unavailable(issues.map(({ code }) => hard(code)))),
    ...(order && { orderId: order.id, orderVersion: order.version }),
  };
  const saved = prior
    ? await tx.salesOrderReview.update({ where: { id: prior.id }, data: { ...data, version: { increment: 1 } } })
    : await tx.salesOrderReview.create({ data: { ...ids(scope), ...data, sourceKey, actorId: scope.userId } });
  await recordDecision(tx, scope, saved, prior ? "import_updated" : "imported", null, unavailable(issues.map(({ code }) => hard(code))));
  if (!prior) await publishErpWorkflowEvent(tx, scope, "order_imported", "sales.order_review", saved.id, {
    orderId: saved.orderId ?? undefined, reviewId: saved.id,
  });
  return { id: saved.id };
}

async function prepareReview(tx: DbTx, scope: Scope, row: Review, manual = false) {
  const envelope = commerceEnvelope.safeParse(row.normalizedInput).data;
  const sourceActor = envelope && envelope.authority !== "intake" && manual ? await currentActor(tx, scope, row.actorId) : scope;
  const grant = envelope ? await resolveGrant(tx, sourceActor, envelope) : undefined;
  const selectedSource = grant?.source ?? sourceOf(row);
  const rules = await resolveOrderReviewRules(tx, scope, selectedSource);
  const { evidence, commerceImport, reasons } = commerceReviewProof(row, envelope, grant);
  if (rules.conflict) reasons.push({ code: "ORDER_REVIEW_RULE_CONFLICT", level: "review" });
  if (rules.policy.mode !== "automatic") reasons.push({ code: "ORDER_REVIEW_MANUAL_REQUIRED", level: "review" });
  if (grant && !grant.autoRelease)
    reasons.push({ code: "COMMERCE_ORDER_AUTO_RELEASE_DISABLED", level: "review" });
  let current = grant && hash(grant.source) !== hash(row.source)
    ? await tx.salesOrderReview.update({ where: { id: row.id }, data: { source: json(grant.source) } })
    : row;
  if (commerceImport && !reasons.some(({ level }) => level === "hard") && row.orderVersion === null) {
    const { destinationKind, draft } = commerceImport;
    const materialized = await withSavepoint(tx, async () => {
      if (!row.orderId) return createOrderDraft(tx, scope, { ...draft, id: row.id }, undefined, destinationKind);
      const expectedVersion = await loadDraftVersion(tx, scope, row.orderId);
      return patchOrderDraft(tx, scope, row.orderId, {
        ...draft, expectedVersion,
        customerReferences: draft.customerReferences ?? null,
        promisedDeliveryOn: draft.promisedDeliveryOn ?? null,
        taxContext: draft.taxContext ?? null,
      }, destinationKind);
    }, (error) => {
      if (!domainFailure(error)) throw error;
      reasons.push(hard(error.code));
      return undefined;
    });
    if (materialized) {
      current = await tx.salesOrderReview.update({
        where: { id: row.id },
        data: { orderId: materialized.id, orderVersion: materialized.version, source: json(grant!.source) },
      });
    }
  }
  if (!current.orderId || reasons.some(({ level }) => level === "hard"))
    return { current, rules, evidence, commerceImport, assessment: unavailable(reasons) };
  const evaluation = await evaluateOrderReview(tx, scope, current.orderId, rules.policy, evidence, {
    commerceImport,
    importedTotals: envelope?.input.totals,
    handoff: envelope?.authority === "intake" ? envelope.input.handoff : undefined,
    releasedChannelPrices: envelope?.authority === "intake" ? envelope.input.releasedChannelPrices : undefined,
    enforceImportedPriceApproval: envelope?.authority === "intake",
  });
  return {
    current, rules, evidence, commerceImport,
    assessment: { ...evaluation, reasons: [...evaluation.reasons, ...reasons] },
  };
}

function reviewedStatus(assessment: OrderReviewAssessment): OrderReviewStatus {
  if (assessment.reasons.some(({ code, level }) => level === "hard" || (level === "review" && code !== stockShort)))
    return "needs_review";
  if (assessment.reasons.some(({ code, level }) => level === "waiting" || code === stockShort))
    return "waiting";
  return assessment.approvalHash ? "needs_review" : "failed";
}

async function commitReviewedOrder(
  tx: DbTx, scope: Scope, preparation: Awaited<ReturnType<typeof prepareReview>>,
  kind: "automatic_release" | "manual_release", reason?: string, cause?: string,
) {
  const { current, rules, evidence, assessment, commerceImport } = preparation;
  if (!current.orderId || !assessment.expectedVersion || !assessment.approvalHash)
    throw new DomainError("ORDER_REVIEW_RELEASE_UNAVAILABLE", 409);
  const source = commerceEnvelope.safeParse(current.normalizedInput).data;
  const order = await releaseReviewedOrder(tx, scope, current.orderId, {
    reviewId: current.id,
    expectedVersion: assessment.expectedVersion,
    approvalHash: assessment.approvalHash,
    requestId: current.id,
    partialDeliveryAllowed: assessment.partialDeliveryAllowed,
    handoff: source?.authority === "intake" ? source.input.handoff : undefined,
    ...(commerceImport && current.sourceKey && {
      commerceImport: {
        source: commerceImport.source, identityHash: current.sourceKey, payloadHash: hash(commerceImport),
      },
    }),
  });
  const readiness = await readShippingReadiness(tx, scope, order.id);
  return saveDecision(tx, scope, current, kind, "released", rules, {
    ...assessment, expectedVersion: order.version,
    readyAfterRelease: readiness.state === "ready",
  }, { evidence, reason, cause });
}

export async function previewRegularOrderReviewRelease(tx: DbTx, scope: Scope, orderId: string) {
  const relative = await tx.salesOrderReview.findFirst({ where: { ...tenant(scope), orderId, submitted: true } });
  if (!relative) return null;
  await requireOrderReview(tx, scope, WRITE);
  // Commerce review can refresh a source grant or materialize a draft and has
  // its own review entry point. Keep batch previews on the native Orbit lane.
  if (relative.sourceKey || relative.status === "released")
    throw new DomainError("SALES_ORDER_REVIEW_REQUIRED", 409);
  const { assessment } = await prepareReview(tx, scope, relative, true);
  const blocked = assessment.reasons.find(({ level }) => level === "hard" || level === "waiting");
  if (blocked) throw new DomainError(blocked.code, 409);
  if (assessment.reasons.some(({ level }) => level === "review"))
    throw new DomainError("ORDER_REVIEW_REASON_REQUIRED", 409);
  if (relative.orderVersion !== null && assessment.expectedVersion !== relative.orderVersion)
    throw new DomainError("ORDER_REVIEW_ORDER_CHANGED", 409);
  if (!assessment.expectedVersion || !assessment.approvalHash)
    throw new DomainError("ORDER_REVIEW_RELEASE_UNAVAILABLE", 409);
  return { id: relative.id, expectedVersion: relative.version, assessment };
}

export async function releaseOrderReview(tx: DbTx, scope: Scope, id: string, input: OrderReviewReleaseInput) {
  await requireOrderReview(tx, scope, WRITE);
  await requireRunningProject(tx, scope);
  const row = await findReview(tx, scope, id);
  if (row.status === "released" && (row.version === input.expectedVersion || row.version === input.expectedVersion + 1))
    return projectView(tx, scope, row);
  assertVersion(row, input.expectedVersion);
  if (!row.submitted || row.status === "released")
    throw new DomainError("ORDER_REVIEW_RELEASE_UNAVAILABLE", 409);
  const resolved = await prepareReview(tx, scope, row, true);
  const { assessment } = resolved;
  const blocked = assessment.reasons.find(({ level }) => level === "hard" || level === "waiting");
  if (blocked) throw new DomainError(blocked.code, 409);
  if (row.orderVersion !== null && assessment.expectedVersion !== row.orderVersion)
    throw new DomainError("ORDER_REVIEW_ORDER_CHANGED", 409);
  if (assessment.reasons.some(({ level }) => level === "review") && !input.reason)
    throw new DomainError("ORDER_REVIEW_REASON_REQUIRED", 409);
  return projectView(tx, scope,
    await commitReviewedOrder(tx, scope, resolved, "manual_release", input.reason));
}

async function stillClaimed(tx: DbTx, scope: Scope, id: string, job: Record<string, unknown>) {
  const claimed = liveClaim.safeParse(job);
  if (!claimed.data || Date.parse(claimed.data.leaseUntil) <= Date.now()) return false;
  const current = liveClaim.safeParse(data(await tx.entity.findFirst({
    where: { ...tenant(scope), id, kind: "jobs" },
  }))).data;
  return current && current.worker === claimed.data.worker &&
    current.attempts === claimed.data.attempts && current.leaseUntil === claimed.data.leaseUntil;
}

async function pendingReview(tx: DbTx, scope: Scope, job: Record<string, unknown>) {
  const input = jobEnvelope.safeParse(job).data;
  if (!input) return null;
  return tx.salesOrderReview.findFirst({
    where: { ...tenant(scope), id: input.resourceId, version: input.version, actorId: input.actorId, status: "pending" },
  });
}

async function blockJob(tx: DbTx, scope: Scope, job: Record<string, unknown>, code: string) {
  if (!orderReviewEnabled()) return;
  const row = await pendingReview(tx, scope, job);
  if (row) await saveDecision(tx, scope, row, "job_blocked", "failed", null, unavailable([hard(code)]));
}

export const orderReviewJob: JobDef = {
  queueClass: queue,
  finalizeOnlyCurrentClaim: true,
  reportRetryExceptions: false,
  async handler({ scope, job, jobId }) {
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      const row = await pendingReview(tx, scope, job);
      if (!row || row.jobId !== jobId || !await stillClaimed(tx, scope, jobId, job)) return;
      const cause = typeof job.cause === "string" ? job.cause : undefined;
      try {
        await requireRunningProject(tx, scope);
        const actor = await currentActor(tx, scope, row.actorId);
        const result = await prepareReview(tx, actor, row);
        const { assessment, current, evidence, rules } = result;
        const clean = assessment.approvalHash && assessment.reasons.every(({ level }) => level === "informational");
        if (clean) {
          await withSavepoint(tx, () => commitReviewedOrder(tx, actor, result, "automatic_release", undefined, cause),
            async (error) => {
              if (!domainFailure(error)) throw error;
              return saveDecision(tx, actor, current, "release_blocked", "needs_review", rules,
                { ...assessment, reasons: [...assessment.reasons, hard(error.code)] }, { evidence, cause });
            },
          );
        } else {
          await saveDecision(tx, actor, current, "evaluated", reviewedStatus(assessment), rules, assessment, { evidence, cause });
        }
      } catch (error) {
        if (!domainFailure(error)) throw error;
        await saveDecision(tx, scope, row, "job_blocked", "failed", null, unavailable([hard(error.code)]), { cause });
        return { status: "blocked_dependency", errorCode: error.code };
      }
    });
  },
  onBlockedByPause: (tx, job, scope) => blockJob(tx, scope, job, "PROJECT_PAUSED"),
  onBlockedByModule: (tx, job, scope) => blockJob(tx, scope, job, "ORDER_REVIEW_MODULE_UNAVAILABLE"),
};

const receiptWakeBatch = 25;

async function enqueueReceiptReviews(tx: DbTx, scope: Scope, at: Date) {
  const waiting = await tx.salesOrderReview.findMany({
    where: { ...tenant(scope), status: "waiting", submitted: true, retryAt: { lte: at } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: receiptWakeBatch,
  });
  for (const row of waiting) {
    await queueReview(tx, scope, await tx.salesOrderReview.update({
      where: { id: row.id }, data: { version: { increment: 1 } },
    }), "inventory_receipt");
  }
}

async function nextReceiptReview(tx: DbTx, scope: Scope) {
  if (!orderReviewEnabled()) return null;
  const project = await tx.project.findFirst({
    where: { workspaceId: scope.workspaceId, id: scope.projectId, kind: "project" },
    select: { paused: true },
  });
  if (!project || project.paused) return null;
  const next = await tx.salesOrderReview.findFirst({
    where: { ...tenant(scope), status: "waiting", submitted: true, retryAt: { not: null } },
    orderBy: { retryAt: "asc" },
    select: { retryAt: true },
  });
  return next?.retryAt ?? null;
}

export const orderReviewReceiptTask: PeriodicTask = {
  name: "sales-order-review-receipts",
  nextDueAt: nextReceiptReview,
  async run(scope) {
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      const now = new Date();
      const scheduled = await nextReceiptReview(tx, scope);
      if (scheduled && scheduled <= now) await enqueueReceiptReviews(tx, scope, now);
      const next = await nextReceiptReview(tx, scope);
      return next ? { wakeAt: new Date(Math.max(next.getTime(), now.getTime() + 1_000)) } : undefined;
    });
  },
};

/** Inventory has already verified the positive receipt. Defer subsequent
 * evaluation until after the receipt and native backlog allocation commit. */
export async function wakeOrderReviewsOnReceipts(tx: DbTx, scope: Scope, receipts: readonly Receipt[]) {
  if (!orderReviewEnabled() || !receipts.length || !(await enabledModules(tx, scope)).has("sales")) return;
  const now = new Date();
  const due = await tx.salesOrderReview.updateMany({
    where: {
      ...tenant(scope), status: "waiting", submitted: true, retryAt: null,
      result: { path: ["reasons"], array_contains: [{ code: stockShort }] },
      stockItemIds: { hasSome: [...new Set(receipts.map(({ stockItemId }) => stockItemId))] },
    },
    data: { retryAt: now },
  });
  if (due.count) await enqueueReceiptReviews(tx, scope, now);
}
