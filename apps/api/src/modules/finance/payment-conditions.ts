import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { type DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  paymentConditionArchive,
  paymentConditionCreate,
  paymentInstallments,
  type PaymentInstallments,
  paymentConditionQuery,
  paymentConditionUpdate,
  paymentConditionView,
  type PaymentCondition,
} from "../../../../../packages/schemas/src/payment-conditions.ts";
import { z } from "zod";
import { audit, DomainError } from "../../shared.ts";
import { assertUpdated } from "./common.ts";
import { financeActive, requireFinance } from "./gate.ts";

const pageSize = 25;
const scopeWhere = (s: Scope) => ({
  workspaceId: s.workspaceId,
  projectId: s.projectId,
});
const fields = {
  id: true,
  kind: true,
  code: true,
  name: true,
  validFrom: true,
  validUntil: true,
  dueDays: true,
  discountDays: true,
  discountBasisPoints: true,
  installments: true,
  version: true,
  archivedAt: true,
} satisfies Prisma.FinancePaymentConditionSelect;

type Row = Prisma.FinancePaymentConditionGetPayload<{ select: typeof fields }>;
const dateString = (value: Date | null) =>
  value?.toISOString().slice(0, 10) ?? null;
const utcDate = (value: string | null) =>
  value ? new Date(`${value}T00:00:00Z`) : null;

function view(row: Row): PaymentCondition {
  const {
    dueDays,
    discountDays,
    discountBasisPoints,
    installments,
    validFrom,
    validUntil,
    archivedAt,
    ...record
  } = row;
  return paymentConditionView.parse({
    ...record,
    validFrom: dateString(validFrom),
    validUntil: dateString(validUntil),
    archivedAt: archivedAt?.toISOString() ?? null,
    ...(record.kind === "term"
      ? {
          dueDays,
          ...(installments !== null ? { installments } : {}),
          discount:
            discountDays === null
              ? null
              : { days: discountDays, basisPoints: discountBasisPoints },
        }
      : {}),
  });
}

function values(
  input:
    | z.infer<typeof paymentConditionCreate>
    | z.infer<typeof paymentConditionUpdate>,
) {
  return {
    name: input.name,
    validFrom: utcDate(input.validFrom),
    validUntil: utcDate(input.validUntil),
    dueDays: input.kind === "term" ? input.dueDays : null,
    installments:
      input.kind === "term" && input.installments
        ? input.installments
        : Prisma.DbNull,
    discountDays: input.kind === "term" ? (input.discount?.days ?? null) : null,
    discountBasisPoints:
      input.kind === "term" ? (input.discount?.basisPoints ?? null) : null,
  };
}

export async function listPaymentConditions(tx: DbTx, s: Scope, raw: unknown) {
  const query = paymentConditionQuery.parse(raw);
  const rows = await tx.financePaymentCondition.findMany({
    where: {
      ...scopeWhere(s),
      kind: query.kind,
      ...(query.includeArchived === "true" ? {} : { archivedAt: null }),
      ...(query.after ? { code: { gt: query.after } } : {}),
    },
    select: fields,
    orderBy: { code: "asc" },
    take: pageSize + 1,
  });
  const items = rows.slice(0, pageSize).map(view);
  return {
    items,
    next: rows.length > pageSize ? items[pageSize - 1]!.code : null,
  };
}

function availableConditions(s: Scope, kind: "method" | "term", on: string) {
  const effectiveDate = utcDate(on)!;
  return {
    ...scopeWhere(s),
    kind,
    archivedAt: null,
    AND: [
      { OR: [{ validFrom: null }, { validFrom: { lte: effectiveDate } }] },
      { OR: [{ validUntil: null }, { validUntil: { gte: effectiveDate } }] },
    ],
  } satisfies Prisma.FinancePaymentConditionWhereInput;
}

/** Project-scoped payment labels for the authorized commercial workflow editor. */
export async function listWorkflowPaymentMethods(tx: DbTx, s: Scope) {
  if (!(await financeActive(tx, s))) return [];
  return tx.financePaymentCondition.findMany({
    where: availableConditions(
      s,
      "method",
      new Date().toISOString().slice(0, 10),
    ),
    orderBy: { code: "asc" },
    select: { id: true, name: true },
  });
}

/**
 * An authorized commercial editor may choose a scoped definition while
 * Finance is active. The option list excludes ledger and payment-execution data.
 */
export async function listOfferPaymentConditionOptions(
  tx: DbTx,
  s: Scope,
  {
    kind,
    q,
    currentId,
    on = new Date().toISOString().slice(0, 10),
  }: {
    kind: "method" | "term";
    q: string;
    currentId?: string;
    on?: string;
  },
) {
  if (!(await financeActive(tx, s))) return null;
  const available = availableConditions(s, kind, on);
  const labels = { id: true, code: true, name: true } as const;
  const [matches, current] = await Promise.all([
    tx.financePaymentCondition.findMany({
      where: {
        ...available,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: "insensitive" } },
                { code: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: { code: "asc" },
      select: labels,
      take: 51,
    }),
    currentId
      ? tx.financePaymentCondition.findFirst({
          where: { ...available, id: currentId },
          select: labels,
        })
      : null,
  ]);
  return {
    items: matches.slice(0, 50),
    current,
    hasMore: matches.length > 50,
  };
}

async function getPaymentCondition(tx: DbTx, s: Scope, id: string) {
  const row = await tx.financePaymentCondition.findFirst({
    where: { ...scopeWhere(s), id },
    select: fields,
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

export async function createPaymentCondition(tx: DbTx, s: Scope, raw: unknown) {
  const input = paymentConditionCreate.parse(raw);
  const { kind, code } = input;
  if (
    await tx.financePaymentCondition.findFirst({
      where: { ...scopeWhere(s), kind, code },
      select: { id: true },
    })
  ) {
    throw new DomainError("PAYMENT_CONDITION_CODE_IN_USE", 409);
  }
  // The scoped write transaction serializes competing inserts in this project.
  const row = await tx.financePaymentCondition.create({
    data: { ...ids(s), kind, code, ...values(input) },
    select: fields,
  });
  await audit(tx, s, "finance.payment_condition.created", row.id, {
    kind,
    version: row.version,
  });
  return view(row);
}

export async function updatePaymentCondition(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  let input = paymentConditionUpdate.parse(raw);
  const row = await getPaymentCondition(tx, s, id);
  if (row.kind !== input.kind)
    throw new DomainError("PAYMENT_CONDITION_KIND_MISMATCH", 422);
  if (row.archivedAt) throw new DomainError("PAYMENT_CONDITION_ARCHIVED", 409);
  if (row.version !== input.version)
    throw new DomainError("VERSION_CONFLICT", 409);
  if (
    input.kind === "term" &&
    input.installments === undefined &&
    row.installments
  ) {
    input = paymentConditionUpdate.parse({
      ...input,
      installments: paymentInstallments.parse(row.installments),
    });
  }
  const revised = await tx.financePaymentCondition.updateMany({
    where: { ...scopeWhere(s), id, version: input.version, archivedAt: null },
    data: { ...values(input), version: { increment: 1 } },
  });
  assertUpdated(revised.count);
  await audit(tx, s, "finance.payment_condition.updated", id, {
    kind: row.kind,
    version: input.version + 1,
  });
  return view(await getPaymentCondition(tx, s, id));
}

export async function archivePaymentCondition(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const { version } = paymentConditionArchive.parse(raw);
  const row = await getPaymentCondition(tx, s, id);
  if (row.archivedAt && row.version === version) return view(row);
  const revised = await tx.financePaymentCondition.updateMany({
    where: { ...scopeWhere(s), id, version, archivedAt: null },
    data: { archivedAt: new Date(), version: { increment: 1 } },
  });
  assertUpdated(revised.count);
  await audit(tx, s, "finance.payment_condition.archived", id, {
    kind: row.kind,
    version: version + 1,
  });
  return view(await getPaymentCondition(tx, s, id));
}

export function paymentCalendarDeadline(start: string, days: number) {
  const date = utcDate(start)!;
  date.setUTCDate(date.getUTCDate() + days);
  const result = dateString(date);
  if (!z.iso.date().safeParse(result).success)
    throw new DomainError("PAYMENT_CONDITION_DATE_OUT_OF_RANGE", 422);
  return result!;
}

/**
 * A caller first authorizes the commercial operation in its owning module.
 * Finance availability gates resolution; no Finance books, contacts or methods
 * capable of executing a payment are exposed. Store the result in the document
 * at application time so archive or future edits never recalculate history.
 */
export async function resolvePaymentCondition(
  tx: DbTx,
  s: Scope,
  reference: { id: string; kind: "method" | "term"; on: string },
) {
  await requireFinance(tx, s);
  const id = z.uuid().parse(reference.id);
  const on = z.iso.date().parse(reference.on);
  const record = view(await getPaymentCondition(tx, s, id));
  if (record.kind !== reference.kind)
    throw new DomainError("PAYMENT_CONDITION_KIND_MISMATCH", 422);
  if (
    record.archivedAt ||
    (record.validFrom && on < record.validFrom) ||
    (record.validUntil && on > record.validUntil)
  ) {
    throw new DomainError("PAYMENT_CONDITION_UNAVAILABLE", 409);
  }
  if (record.kind === "term") {
    const { archivedAt: _, ...snapshot } = record;
    return {
      ...snapshot,
      on,
      dueOn: paymentCalendarDeadline(on, record.dueDays),
      discountUntil: record.discount
        ? paymentCalendarDeadline(on, record.discount.days)
        : null,
    };
  }
  const { archivedAt: _, ...snapshot } = record;
  return { ...snapshot, on, dueOn: null, discountUntil: null };
}

/** Distribute an invoice in smallest currency units by cumulative percentage. */
export function paymentInstallmentSchedule(
  issueDate: string,
  totalMicros: bigint,
  currencyDecimals: number,
  installments: PaymentInstallments,
) {
  const quantum = 10n ** BigInt(6 - currencyDecimals);
  if (totalMicros % quantum !== 0n)
    throw new DomainError("PAYMENT_INSTALLMENT_AMOUNT_INVALID", 422);
  const units = totalMicros / quantum;
  let percentage = 0n;
  let distributed = 0n;
  return installments.map(({ days, basisPoints }) => {
    percentage += BigInt(basisPoints);
    const cumulative = (units * percentage) / 10_000n;
    const amountMicros = (cumulative - distributed) * quantum;
    if (amountMicros <= 0n)
      throw new DomainError("PAYMENT_INSTALLMENT_AMOUNT_TOO_SMALL", 422);
    distributed = cumulative;
    return { dueOn: paymentCalendarDeadline(issueDate, days), amountMicros };
  });
}
