import { requireModule } from "./gate.ts";
import { companyReference, bindContractDocument } from "../crm/contract.ts";
import { assertPartnerCategory } from "../finance/contract.ts";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  resolveLocalTime,
  isTimeZone,
} from "../../platform/time/zoned-time.ts";
import {
  ids,
  json,
  day,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { CURRENCY_DECIMALS } from "../finance/contract.ts";
const currency = z.enum(
  Object.keys(CURRENCY_DECIMALS) as [string, ...string[]],
);
import { contractReviewers as financeReviewers } from "./reviewers.ts";
import { parseAmount, formatMicros } from "../finance/contract.ts";

const text = z.string().trim().min(1).max(500);
const fail = (code: string): never => {
  throw new DomainError(code, 409);
};
/** Object visibility shared by the Contracts list, history and detail. */
export function contractReaderScope(s: Scope) {
  return {
    workspaceId: s.workspaceId,
    projectId: s.projectId,
    readerIds: { has: s.userId },
  };
}

export async function contractFor(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const row = await tx.financeContract.findFirst({
    where: { ...contractReaderScope(s), id },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}
export async function createContract(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const i = z
    .object({
      companyId: z.uuid(),
      kind: z.enum(["supplier", "customer"]),
      title: text,
      responsibleId: text,
      readerIds: z.array(text).min(1).max(100),
    })
    .strict()
    .parse(raw);
  const permitted = new Set(await financeReviewers(s));
  if (
    !i.readerIds.includes(s.userId) ||
    !i.readerIds.includes(i.responsibleId) ||
    i.readerIds.some((id) => !permitted.has(id))
  )
    fail("CONTRACT_READER_INVALID");
  await companyReference(tx, s, i.companyId);
  return tx.financeContract.create({ data: { ...ids(s), ...i } });
}
export async function approveContractRevision(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const i = z
    .object({
      version: z.number().int().positive(),
      documentId: z.uuid().nullable().optional(),
      documentNumber: z.number().int().positive().nullable().optional(),
      wording: text,
      deadlineLocal: z.string(),
      timeZone: z.string().refine(isTimeZone),
      confirmed: z.literal(true),
    })
    .strict()
    .parse(raw);
  if ((i.documentId == null) !== (i.documentNumber == null))
    throw new DomainError("CONTRACT_DOCUMENT_REFERENCE_INVALID", 422);
  const contract = await contractFor(tx, s, id);
  if (contract.responsibleId !== s.userId)
    throw new DomainError("CONTRACT_APPROVER_REQUIRED", 403);
  if (contract.version !== i.version) fail("VERSION_CONFLICT");
  const at = resolveLocalTime(i.deadlineLocal, i.timeZone);
  if (at.kind !== "exact")
    throw new DomainError("DEADLINE_LOCAL_AMBIGUOUS", 409);
  if (i.documentId && i.documentNumber)
    await bindContractDocument(tx, s, {
      documentId: i.documentId,
      documentNumber: i.documentNumber,
      companyId: contract.companyId,
      readerIds: contract.readerIds,
    });
  if (contract.activeRevisionId)
    await tx.financeContractRevision.updateMany({
      where: {
        projectId: s.projectId,
        id: contract.activeRevisionId,
        reminderState: "pending",
      },
      data: { reminderState: "superseded" },
    });
  const revision = await tx.financeContractRevision.create({
    data: {
      ...ids(s),
      contractId: id,
      number: contract.version,
      documentId: i.documentId ?? null,
      documentNumber: i.documentNumber ?? null,
      wording: i.wording,
      deadlineAt: at.at,
      timeZone: i.timeZone,
      approvedBy: s.userId,
    },
  });
  await tx.financeContract.update({
    where: { id },
    data: { activeRevisionId: revision.id, version: { increment: 1 } },
  });
  await tx.$executeRaw`UPDATE "Project" SET "workDueAt"=${at.at}
    WHERE id=${s.projectId}::uuid AND "workDueAt" > ${at.at}`;
  await audit(tx, s, "contract.revision.approved", id, {
    revisionId: revision.id,
    documentId: i.documentId ?? null,
    documentNumber: i.documentNumber ?? null,
  });
  return revision;
}
export async function contractView(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const contract = await contractFor(tx, s, id);
  return {
    ...contract,
    revisions: await tx.financeContractRevision.findMany({
      where: {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        contractId: id,
      },
      orderBy: { number: "desc" },
    }),
  };
}
export async function createSubscription(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const i = z
    .object({
      contractId: z.uuid(),
      revisionId: z.uuid(),
      direction: z.enum(["purchase", "sale"]),
      product: text,
      currency,
      unitNet: text,
      taxBasisPoints: z.number().int().min(0).max(10000),
      categoryId: z.uuid().nullable().optional(),
      seatLimit: z.number().int().min(1).max(10000),
      intervalMonths: z.number().int().min(1).max(12),
      startsOn: day,
    })
    .strict()
    .parse(raw);
  const contract = await contractFor(tx, s, i.contractId);
  if (contract.activeRevisionId !== i.revisionId)
    fail("CONTRACT_REVISION_CHANGED");
  if (parseAmount(i.unitNet, i.currency) <= 0n) fail("PRICE_INVALID");
  await assertPartnerCategory(tx, s, i.categoryId);
  return tx.financeSubscription.create({
    data: {
      ...ids(s),
      ...i,
      startsOn: new Date(i.startsOn),
      termsHistory: json([
        { effectiveOn: i.startsOn, unitNet: i.unitNet, seatLimit: i.seatLimit },
      ]),
    },
  });
}
export async function subscriptionFor(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const row = await tx.financeSubscription.findFirst({
    where: { id, projectId: s.projectId },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  await contractFor(tx, s, row.contractId);
  return row;
}
export async function assignSeat(tx: DbTx, s: Scope, id: string, raw: unknown) {
  await requireModule(tx, s);
  const { holderId } = z.object({ holderId: text }).strict().parse(raw);
  const sub = await subscriptionFor(tx, s, id);
  const seats = await tx.financeLicenseSeat.findMany({
    where: { projectId: s.projectId, subscriptionId: id, returnedAt: null },
  });
  const old = seats.find((x) => x.holderId === holderId);
  if (old) return old;
  const limits = (
    sub.termsHistory as Array<{ effectiveOn: string; seatLimit: number }>
  )
    .filter((t) => t.effectiveOn <= new Date().toISOString().slice(0, 10))
    .map((t) => t.seatLimit);
  const limit = limits.at(-1) ?? sub.seatLimit;
  if (seats.length >= limit) fail("LICENSE_LIMIT_REACHED");
  const row = await tx.financeLicenseSeat.create({
    data: { ...ids(s), subscriptionId: id, holderId },
  });
  await audit(tx, s, "subscription.seat.assigned", row.id, {
    subscriptionId: id,
  });
  return row;
}
export async function returnSeat(
  tx: DbTx,
  s: Scope,
  id: string,
  seatId: string,
) {
  await requireModule(tx, s);
  await subscriptionFor(tx, s, id);
  await tx.financeLicenseSeat.updateMany({
    where: {
      projectId: s.projectId,
      id: seatId,
      subscriptionId: id,
      returnedAt: null,
    },
    data: { returnedAt: new Date() },
  });
  return { returned: true };
}
export async function draftPeriod(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const { period } = z
    .object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) })
    .strict()
    .parse(raw);
  const sub = await subscriptionFor(tx, s, id);
  if (sub.direction !== "sale") fail("SALES_SUBSCRIPTION_REQUIRED");
  const contract = await contractFor(tx, s, sub.contractId);
  const month = new Date(period + "-01T00:00:00Z");
  const delta =
    (month.getUTCFullYear() - sub.startsOn.getUTCFullYear()) * 12 +
    month.getUTCMonth() -
    sub.startsOn.getUTCMonth();
  if (delta < 0 || delta % sub.intervalMonths !== 0) fail("PERIOD_INVALID");
  const old = await tx.financeSubscriptionPeriod.findFirst({
    where: { projectId: s.projectId, contractId: sub.contractId, period },
  });
  if (old) {
    if (old.subscriptionId !== id) fail("CONTRACT_PERIOD_ALREADY_ASSIGNED");
    return old;
  }
  const history = sub.termsHistory as Array<{
    effectiveOn: string;
    unitNet: string;
    seatLimit: number;
  }>;
  const terms = history
    .filter((t) => t.effectiveOn.slice(0, 7) <= period)
    .sort((a, b) => b.effectiveOn.localeCompare(a.effectiveOn))[0]!;
  const row = await tx.financeSubscriptionPeriod.create({
    data: {
      ...ids(s),
      subscriptionId: id,
      contractId: sub.contractId,
      revisionId: sub.revisionId,
      period,
      snapshot: json({
        companyId: contract.companyId,
        contractId: contract.id,
        revisionId: sub.revisionId,
        product: sub.product,
        currency: sub.currency,
        quantity: terms.seatLimit,
        unitNet: terms.unitNet,
        net: formatMicros(
          parseAmount(terms.unitNet, sub.currency) * BigInt(terms.seatLimit),
          sub.currency,
        ),
        taxBasisPoints: sub.taxBasisPoints,
        categoryId: sub.categoryId,
        period,
      }),
    },
  });
  await audit(tx, s, "subscription.period.drafted", row.id, {
    subscriptionId: id,
    revisionId: sub.revisionId,
  });
  return row;
}
export async function contractOverview(tx: DbTx, s: Scope) {
  await requireModule(tx, s);
  const contracts = await tx.financeContract.findMany({
    where: contractReaderScope(s),
  });
  const contractIds = contracts.map((c) => c.id);
  return {
    contracts: await Promise.all(
      contracts.map((c) => contractView(tx, s, c.id)),
    ),
    subscriptions: await tx.financeSubscription.findMany({
      where: { projectId: s.projectId, contractId: { in: contractIds } },
    }),
    seats: await tx.financeLicenseSeat.findMany({
      where: {
        projectId: s.projectId,
        subscriptionId: {
          in: (
            await tx.financeSubscription.findMany({
              where: {
                projectId: s.projectId,
                contractId: { in: contractIds },
              },
              select: { id: true },
            })
          ).map((x) => x.id),
        },
      },
    }),
    drafts: await tx.financeSubscriptionPeriod.findMany({
      where: { projectId: s.projectId, contractId: { in: contractIds } },
    }),
  };
}

/** Append effective-dated terms; historical draft snapshots never change. */
export async function scheduleSubscriptionTerms(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const i = z
    .object({
      expectedVersion: z.number().int().positive(),
      effectiveOn: day,
      unitNet: text,
      seatLimit: z.number().int().min(1).max(10000),
      confirmed: z.literal(true),
    })
    .strict()
    .parse(raw);
  const sub = await subscriptionFor(tx, s, id);
  if (sub.version !== i.expectedVersion) fail("VERSION_CONFLICT");
  const history = sub.termsHistory as Array<{
    effectiveOn: string;
    unitNet: string;
    seatLimit: number;
  }>;
  const latest = history.at(-1)!;
  if (
    i.effectiveOn < new Date().toISOString().slice(0, 10) ||
    i.effectiveOn <= latest.effectiveOn ||
    i.effectiveOn.slice(8) !== "01"
  )
    fail("TERMS_EFFECTIVE_DATE_INVALID");
  if (parseAmount(i.unitNet, sub.currency) <= 0n) fail("PRICE_INVALID");
  if (
    (await tx.financeLicenseSeat.count({
      where: { projectId: s.projectId, subscriptionId: id, returnedAt: null },
    })) > i.seatLimit
  )
    fail("SEATS_EXCEED_NEW_LIMIT");
  const result = await tx.financeSubscription.update({
    where: { id },
    data: {
      termsHistory: json([
        ...history,
        {
          effectiveOn: i.effectiveOn,
          unitNet: i.unitNet,
          seatLimit: i.seatLimit,
        },
      ]),
      version: { increment: 1 },
    },
  });
  await audit(tx, s, "subscription.terms.scheduled", id, {
    effectiveOn: i.effectiveOn,
  });
  return result;
}
