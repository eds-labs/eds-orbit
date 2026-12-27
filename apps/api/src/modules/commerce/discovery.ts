import { Prisma, scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { z } from "zod";
import { commerceDiscoveryItem, commerceDiscoveryReport, type commerceProposalDecision } from "../../../../../packages/schemas/src/commerce.ts";
import { assertBoundApiPrincipal, readActiveApiPrincipal, requireApiScope, type ApiPrincipal } from "../../platform/api-keys/keys.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import { jobErrorCode, retryableJobError } from "../../platform/jobs/retry.ts";
import type { JobDef } from "../../platform/jobs/types.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { commerceTenant } from "./contract.ts";
import { checkRevision, commerceConflict, commerceNotFound, createAccount, createChannel, recordProfile } from "./records.ts";
import { commerceScopes } from "./scopes.ts";

type Item = z.infer<typeof commerceDiscoveryItem>;
const queueClass = "commerce_discovery";

function externalAccount(item: Item) {
  return {
    platformType: item.platformType, providerNamespace: item.providerNamespace,
    externalAccountId: item.externalAccountId,
  };
}

function identity(item: Item) {
  return hash({ ...externalAccount(item), ...(item.kind !== "account" ? { channel: item.externalChannelId } : {}) });
}

export function receiptView(row: { id: string; state: string; revision: number; acceptedAt: Date; errorCode: string | null }) {
  return {
    id: row.id, state: row.state, revision: row.revision, acceptedAt: row.acceptedAt.toISOString(),
    reasonCodes: row.errorCode ? [row.errorCode] : [],
  };
}

export async function submitDiscovery(tx: DbTx, principal: ApiPrincipal, raw: unknown) {
  const report = commerceDiscoveryReport.parse(raw);
  if (new Set(report.items.map(identity)).size !== report.items.length)
    throw new DomainError("COMMERCE_DUPLICATE_DISCOVERY_ITEM", 422);
  const where = {
    ...commerceTenant(principal), installationId: principal.commerceInstallationId!,
    kind: "discovery", requestRef: report.reportId,
  };
  const payloadHash = hash(report);
  const previous = await tx.commerceInboxReceipt.findFirst({ where });
  if (previous && previous.payloadHash !== payloadHash) throw commerceConflict();
  if (previous && (previous.state === "applied" ||
      previous.keyId === principal.keyId && previous.state === "accepted")) return receiptView(previous);
  const receipt = previous
    ? await tx.commerceInboxReceipt.update({ where: { id: previous.id, ...commerceTenant(principal) }, data: {
      keyId: principal.keyId, state: "accepted", errorCode: null, payload: report, revision: { increment: 1 },
    } })
    : await tx.commerceInboxReceipt.create({ data: { ...where, keyId: principal.keyId, payloadHash, payload: report } });
  await enqueue(tx, principal.scope, queueClass, receipt.id, `commerce-discovery:${receipt.id}:${receipt.revision}`, undefined, { revision: String(receipt.revision) });
  return receiptView(receipt);
}

async function applyReport(tx: DbTx, principal: ApiPrincipal, report: ReturnType<typeof commerceDiscoveryReport.parse>) {
  const tenant = commerceTenant(principal);
  for (const item of report.items) {
    const where = { ...tenant, installationId: principal.commerceInstallationId!, identity: identity(item) };
    const previous = await tx.commerceDiscoveryProposal.findFirst({ where });
    if (previous && previous.sequence >= BigInt(report.sequence)) {
      if (previous.sequence === BigInt(report.sequence) &&
          (previous.sourceRevision !== report.sourceRevision || hash(previous.payload) !== hash(item)))
        throw commerceConflict();
      continue;
    }
    const data = { sourceRevision: report.sourceRevision, sequence: BigInt(report.sequence), payload: item };
    if (!previous) await tx.commerceDiscoveryProposal.create({ data: { ...where, ...data, kind: item.kind } });
    else {
      const updated = hash(previous.payload) !== hash(item)
        ? { status: "pending", decidedAt: null, decidedBy: null }
        : {};
      await tx.commerceDiscoveryProposal.updateMany({
        where: { ...tenant, id: previous.id },
        data: { ...data, ...updated, revision: { increment: 1 } },
      });
    }
  }
}

async function blockDiscovery(tx: DbTx, scope: Scope, job: Record<string, unknown>, errorCode: string) {
  await tx.commerceInboxReceipt.updateMany({
    where: { ...commerceTenant(scope), id: String(job.resourceId), kind: "discovery", revision: Number(job.revision), state: "accepted" },
    data: { state: "rejected", errorCode, payload: Prisma.DbNull },
  });
}

export const commerceDiscoveryJob: JobDef = {
  queueClass,
  finalizeOnlyCurrentClaim: true,
  onBlockedByModule: (tx, job, scope) => blockDiscovery(tx, scope, job, "COMMERCE_MODULE_UNAVAILABLE"),
  onBlockedByPause: (tx, job, scope) => blockDiscovery(tx, scope, job, "PROJECT_PAUSED"),
  onLeaseExpired: async (tx, scope, job) => {
    if (job.attempts >= job.maxAttempts) await blockDiscovery(tx, scope, job, "COMMERCE_DISCOVERY_RETRY_EXHAUSTED");
  },
  async handler({ scope, job }) {
    const run = <T>(callback: (tx: DbTx) => Promise<T>) => scoped(scope.workspaceId, scope.projectId, callback);
    try {
      await run(async (tx) => {
        const where = { ...commerceTenant(scope), id: String(job.resourceId), revision: Number(job.revision), state: "accepted", kind: "discovery" };
        const receipt = await tx.commerceInboxReceipt.findFirst({ where });
        if (!receipt) return;
        const principal = await readActiveApiPrincipal(scope, receipt.keyId);
        if (principal.commerceInstallationId !== receipt.installationId) throw commerceNotFound();
        requireApiScope(principal, commerceScopes.installationReport);
        await assertBoundApiPrincipal(tx, principal);
        const report = commerceDiscoveryReport.parse(receipt.payload);
        await applyReport(tx, principal, report);
        await tx.commerceInboxReceipt.updateMany({ where, data: { state: "applied", errorCode: null, payload: Prisma.DbNull } });
        await audit(tx, principal.scope, "commerce.discovery.applied", receipt.id, { count: report.items.length });
      });
    } catch (error) {
      if (error instanceof DomainError && [401, 403, 404, 409].includes(error.status)) {
        await run((tx) => blockDiscovery(tx, scope, job,
          error.status === 409 ? error.code : "COMMERCE_AUTHORITY_UNAVAILABLE",
        ));
        return;
      }
      if (!retryableJobError(jobErrorCode(error)) || job.attempts >= job.maxAttempts) {
        const errorCode = "COMMERCE_DISCOVERY_RETRY_EXHAUSTED";
        await run((tx) => blockDiscovery(tx, scope, job, errorCode));
        return { status: "blocked_dependency", errorCode };
      }
      throw error;
    }
  },
};

export async function decideDiscovery(tx: DbTx, scope: Scope, proposalId: string, input: z.infer<typeof commerceProposalDecision>) {
  const tenant = commerceTenant(scope);
  const proposal = await tx.commerceDiscoveryProposal.findFirst({
    where: { ...tenant, id: proposalId }, include: { installation: true },
  });
  if (!proposal || proposal.installation.status === "archived") throw commerceNotFound();
  checkRevision(proposal, input.expectedRevision);
  if (proposal.status !== "pending") throw commerceConflict();
  let targetId = proposal.targetId;
  if (input.decision === "accept") {
    const item = commerceDiscoveryItem.parse(proposal.payload);
    const accountIdentity = externalAccount(item);
    const account = await tx.commercePlatformAccount.findFirst({ where: { ...tenant, ...accountIdentity } });
    if (account && (account.installationId !== proposal.installationId || account.status === "archived"))
      throw new DomainError("COMMERCE_IDENTITY_CONFLICT", 409);
    if (item.kind === "account") targetId = account?.id ?? (await createAccount(tx, scope, {
      ...accountIdentity, installationId: proposal.installationId, name: item.name,
    })).id;
    else {
      if (!account) throw new DomainError("COMMERCE_DISCOVERY_PARENT_REQUIRED", 409);
      const channel = await tx.commerceChannel.findFirst({
        where: { ...tenant, accountId: account.id, externalChannelId: item.externalChannelId },
      });
      if (channel && (channel.status === "archived" || channel.kind !== item.kind))
        throw new DomainError("COMMERCE_IDENTITY_CONFLICT", 409);
      if (channel) {
        targetId = channel.id;
        if (hash([...channel.capabilities].sort()) !== hash([...item.capabilities].sort())) {
          const updated = await tx.commerceChannel.update({
            where: { ...tenant, id: channel.id },
            data: { capabilities: item.capabilities, revision: { increment: 1 }, accessRevision: { increment: 1 } },
          });
          await recordProfile(tx, updated);
        }
      } else {
        targetId = (await createChannel(tx, scope, {
          accountId: account.id, externalChannelId: item.externalChannelId, name: item.name,
          kind: item.kind, locale: item.locale, currency: item.currency, capabilities: item.capabilities,
        })).id;
      }
    }
  }
  const status = input.decision === "accept" ? "accepted" : "rejected";
  await tx.commerceDiscoveryProposal.updateMany({
    where: { ...tenant, id: proposalId },
    data: { status, targetId, decidedAt: new Date(), decidedBy: scope.userId, revision: { increment: 1 } },
  });
  await audit(tx, scope, `commerce.discovery.${status}`, proposalId, { targetId });
  return { id: proposalId, status, targetId, revision: proposal.revision + 1 };
}
