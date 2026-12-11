import { randomUUID } from "node:crypto";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesOrderDraftInput,
  salesOrderDraftPatch,
  salesOrderDraftSnapshot,
  type SalesOrderDraftInput,
  type SalesOrderDraftView,
} from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireCommercialPartner } from "../crm/contract.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import { requireModule } from "./gate.ts";

const draftSelect = {
  id: true,
  externalKey: true,
  version: true,
  createdAt: true,
  draftSnapshot: true,
  draftPartnerId: true,
  draftRequestHash: true,
} satisfies Prisma.FinanceSaleOrderSelect;

type DraftRow = Prisma.FinanceSaleOrderGetPayload<{
  select: typeof draftSelect;
}>;
type DraftContent = Omit<SalesOrderDraftInput, "id">;

function draftScope({ workspaceId, projectId }: Scope) {
  return { workspaceId, projectId, status: "draft" } as const;
}

function draftView(row: DraftRow): SalesOrderDraftView {
  const { schemaVersion: _schemaVersion, ...snapshot } =
    salesOrderDraftSnapshot.parse(row.draftSnapshot);
  return {
    ...snapshot,
    id: row.id,
    reference: row.externalKey,
    status: "draft",
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

function normalized({
  customerId,
  address,
  currency,
  lines,
}: DraftContent): DraftContent {
  return {
    customerId: customerId.toLowerCase(),
    address,
    currency,
    lines: lines.map((line) => {
      const micros = parseAmount(line.unitNet, currency);
      if (micros <= 0n) throw new DomainError("PRICE_INVALID", 422);
      return {
        ...line,
        id: line.id.toLowerCase(),
        unitNet: formatMicros(micros, currency),
      };
    }),
  };
}

async function draftCustomer(tx: DbTx, s: Scope, id: string) {
  const profile = await tx.salesCustomerProfile.findFirst({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, id },
    select: { partnerId: true, active: true },
  });
  if (!profile) throw new DomainError("NOT_FOUND", 404);
  if (!profile.active) throw new DomainError("CUSTOMER_PROFILE_ARCHIVED", 409);
  return requireCommercialPartner(tx, s, profile.partnerId);
}

function replay(row: DraftRow, requestHash: string) {
  if (row.draftRequestHash !== requestHash)
    throw new DomainError("RETRY_CONFLICT", 409);
  return draftView(row);
}

async function findDraft(tx: DbTx, s: Scope, id: string) {
  const row = await tx.financeSaleOrder.findFirst({
    where: { ...draftScope(s), id },
    select: draftSelect,
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

/** Persist an unreleased Sales document without offer, commercial number or operational lines. */
export async function createOrderDraft(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const { id: draftRequestId, ...input } = salesOrderDraftInput.parse(raw);
  const content = normalized(input);
  const requestHash = hash(content);
  const where = { ...draftScope(s), draftRequestId };
  const existing = await tx.financeSaleOrder.findFirst({
    where,
    select: draftSelect,
  });
  if (existing) return replay(existing, requestHash);

  const partner = await draftCustomer(tx, s, content.customerId);
  const id = randomUUID();
  const [created] = await tx.financeSaleOrder.createManyAndReturn({
    data: [
      {
        ...where,
        id,
        externalKey: `DRAFT-${id.toUpperCase()}`,
        draftPartnerId: partner.id,
        draftRequestHash: requestHash,
        draftSnapshot: json({
          ...content,
          schemaVersion: 1,
          customerName: partner.name,
        }),
      },
    ],
    skipDuplicates: true,
    select: draftSelect,
  });
  if (!created) {
    // A concurrent retry may have won the unique project/request key.
    const committed = await tx.financeSaleOrder.findFirst({
      where,
      select: draftSelect,
    });
    if (!committed) throw new DomainError("RETRY_CONFLICT", 409);
    return replay(committed, requestHash);
  }
  await audit(tx, s, "sales.order_draft.created", id, {
    version: created.version,
  });
  return draftView(created);
}

export async function readOrderDraft(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  return draftView(await findDraft(tx, s, id));
}

export async function patchOrderDraft(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const { expectedVersion, ...changes } = salesOrderDraftPatch.parse(raw);
  const row = await findDraft(tx, s, id);
  const conflict = () => new DomainError("SALES_ORDER_DRAFT_CONFLICT", 409);
  if (row.version !== expectedVersion) throw conflict();

  const snapshot = salesOrderDraftSnapshot.parse(row.draftSnapshot);
  const content = normalized({ ...snapshot, ...changes });
  const selected =
    content.customerId === snapshot.customerId
      ? { id: row.draftPartnerId, name: snapshot.customerName }
      : await draftCustomer(tx, s, content.customerId);
  const next = {
    ...content,
    schemaVersion: snapshot.schemaVersion,
    customerName: selected.name,
  };
  if (hash(next) === hash(snapshot)) return draftView(row);

  const [updated] = await tx.financeSaleOrder.updateManyAndReturn({
    where: { ...draftScope(s), id, version: expectedVersion },
    data: {
      version: { increment: 1 },
      draftPartnerId: selected.id,
      draftSnapshot: json(next),
    },
    select: draftSelect,
  });
  if (!updated) throw conflict();
  await audit(tx, s, "sales.order_draft.updated", id, {
    version: updated.version,
  });
  return draftView(updated);
}
