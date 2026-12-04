import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  financePartyNumberInput,
  type FinancePartyNumberKind,
  type FinancePartyNumbers,
} from "../../../../../packages/schemas/src/finance-party-number.ts";
import { audit, DomainError } from "../../shared.ts";

const series = {
  debtor: "D",
  creditor: "C",
} satisfies Record<FinancePartyNumberKind, string>;
const maxCounter = 2_147_483_647;

function tenant({ workspaceId, projectId }: Scope) {
  return { workspaceId, projectId };
}

async function accountingPartner(tx: DbTx, scope: Scope, id: string) {
  const partner = await tx.financeCounterparty.findFirst({
    where: { ...tenant(scope), id },
    select: { id: true, blockedAt: true },
  });
  if (!partner) throw new DomainError("NOT_FOUND", 404);
  return partner;
}

function generatedCode(kind: FinancePartyNumberKind, number: number) {
  return `${series[kind]}-${String(number).padStart(6, "0")}`;
}

function existingSequence(kind: FinancePartyNumberKind, code: string) {
  const match = code.match(/^([DC])-(\d{6,10})$/);
  if (!match || match[1] !== series[kind]) return null;
  const number = Number(match[2]);
  return number > 0 &&
    number <= maxCounter &&
    generatedCode(kind, number) === code
    ? number
    : null;
}

async function readNumbers(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
): Promise<FinancePartyNumbers> {
  const rows = await tx.financePartyNumber.findMany({
    where: { ...tenant(scope), partnerId },
    select: { kind: true, code: true },
  });
  return {
    debtor: rows.find(({ kind }) => kind === "debtor")?.code ?? null,
    creditor: rows.find(({ kind }) => kind === "creditor")?.code ?? null,
  };
}

export async function financePartyNumberView(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
) {
  const partner = await accountingPartner(tx, scope, partnerId);
  return readNumbers(tx, scope, partner.id);
}

/** Finance handlers run in the project-locked transaction shared by both number series. */
export async function assignFinancePartyNumber(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  raw: unknown,
) {
  const { kind, code } = financePartyNumberInput.parse(raw);
  const partner = await accountingPartner(tx, scope, partnerId);
  const existing = await readNumbers(tx, scope, partner.id);
  if (existing[kind]) {
    if (code && existing[kind] !== code)
      throw new DomainError("FINANCE_PARTY_NUMBER_ALREADY_ASSIGNED", 409);
    return existing;
  }
  if (partner.blockedAt) throw new DomainError("FINANCE_PARTY_BLOCKED", 409);

  const local = tenant(scope);
  const counterKey = { projectId: scope.projectId, kind };
  const where = { projectId_kind: counterKey };
  const counter = await tx.financePartyNumberCounter.findUnique({ where });
  if (!code && counter?.lastNumber === maxCounter)
    throw new DomainError("FINANCE_PARTY_NUMBER_EXHAUSTED", 409);

  const assigned = code ?? generatedCode(kind, (counter?.lastNumber ?? 0) + 1);
  if (
    await tx.financePartyNumber.findFirst({
      where: { ...local, kind, code: assigned },
      select: { partnerId: true },
    })
  )
    throw new DomainError("FINANCE_PARTY_NUMBER_CONFLICT", 409);

  const sequence = existingSequence(kind, assigned);
  if (sequence !== null && sequence > (counter?.lastNumber ?? 0)) {
    await tx.financePartyNumberCounter.upsert({
      where,
      create: { ...local, kind, lastNumber: sequence },
      update: { lastNumber: sequence },
    });
  }
  await tx.financePartyNumber.create({
    data: { ...local, partnerId: partner.id, kind, code: assigned },
  });
  await audit(tx, scope, "finance.party_number.assigned", partner.id, { kind });
  return { ...existing, [kind]: assigned };
}
