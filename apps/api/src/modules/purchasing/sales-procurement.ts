import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { formatMicros } from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { createOrderDraft } from "../../../../../packages/schemas/src/purchasing-order-drafts.ts";
import type { SalesProcurementReference } from "../../../../../packages/schemas/src/sales-procurement.ts";
import {
  purchaseQuantity,
  type PurchasePriceUnit,
} from "../../../../../packages/schemas/src/purchasing.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import {
  effectiveRole,
  moduleScope,
} from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { commercialPartnerIdentityProjection } from "../crm/contract.ts";
import {
  assertPurchasingStockArticle,
  purchasingPriceUnits,
} from "../inventory/contract.ts";
import { orderDraftDetail, saveOrderDraft } from "./order-drafts.ts";
import {
  purchaseOrderReceiptProgressSql,
  purchaseOrderStatusSql,
  requirePurchaseOrderActor,
} from "./orders.ts";
import { PRICE_READ, PRICE_WRITE } from "./permissions.ts";
import {
  knownCurrency,
  projectSourcePrice,
  resolvePriceQuantity,
} from "./prices.ts";

export type { SalesProcurementReference };

export type SalesProcurementAccess = "unavailable" | "none" | "read" | "write";

export type SalesProcurementOption = {
  supplierId: string;
  supplierName: string;
  sourceId: string;
  sourceVersion: number;
  unitCode: string;
  quantity: string;
  currency: string;
  unitNet: string;
  priceId: string;
};

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

export async function getSalesProcurementAccess(
  tx: DbTx,
  s: Scope,
): Promise<SalesProcurementAccess> {
  const actor = await actorScope(s.workspaceId, s.projectId, s.userId);
  if (!actor || effectiveRole(actor, "purchasing") === "none") return "none";
  const purchasing = moduleScope(actor, "purchasing");
  if (!(await moduleActive(tx, purchasing, "purchasing"))) return "unavailable";
  if (!can(purchasing, PRICE_READ)) return "none";
  return can(purchasing, PRICE_WRITE) ? "write" : "read";
}

/** Called inside a Sales order transaction to prevent competing handoffs. */
export async function hasSalesProcurementHandoffs(
  tx: DbTx,
  s: Scope,
  orderId: string,
) {
  return Boolean(
    await tx.purchasingOrderDraft.findFirst({
      where: { ...tenant(s), salesOrderId: orderId },
      select: { id: true },
    }),
  );
}

type ReferenceRow = Omit<SalesProcurementReference, "quantity"> & {
  quantity: Prisma.Decimal;
};

async function references(
  tx: DbTx,
  s: Scope,
  filter: Prisma.Sql,
): Promise<SalesProcurementReference[]> {
  const rows = await tx.$queryRaw<ReferenceRow[]>`
    SELECT draft.id AS "draftId", issued.id AS "orderId", issued.number,
      CASE WHEN issued.id IS NULL THEN 'draft' ELSE (${purchaseOrderStatusSql}) END AS status,
      draft."salesOrderLineId" AS "lineId", draft."supplierName",
      line.quantity, line."priceSnapshot" ->> 'unitCode' AS "unitCode"
    FROM "PurchasingOrderDraft" draft
    JOIN "PurchasingOrderDraftLine" line
      ON (line."workspaceId", line."projectId", line."draftId")
        = (draft."workspaceId", draft."projectId", draft.id)
      AND line.position = 1
    LEFT JOIN "PurchasingOrder" issued
      ON (issued."workspaceId", issued."projectId", issued."draftId")
        = (draft."workspaceId", draft."projectId", draft.id)
    ${purchaseOrderReceiptProgressSql}
    WHERE draft."workspaceId" = ${s.workspaceId}::uuid
      AND draft."projectId" = ${s.projectId}::uuid
      AND draft."salesOrderLineId" IS NOT NULL AND ${filter}
    ORDER BY draft."createdAt", draft.id
  `;
  return rows.map(({ quantity, ...row }) => ({
    ...row,
    quantity: quantity.toFixed(6),
  }));
}

export async function readSalesProcurementReferences(
  tx: DbTx,
  s: Scope,
  orderId: string,
) {
  const actor = await requirePurchaseOrderActor(tx, s, PRICE_READ);
  return references(
    tx,
    actor,
    Prisma.sql`draft."salesOrderId" = ${orderId}::uuid`,
  );
}

export async function readSalesProcurementReplay(
  tx: DbTx,
  s: Scope,
  requestId: string,
  requestHash: string,
) {
  const actor = await requirePurchaseOrderActor(tx, s, PRICE_WRITE);
  authorize(actor, PRICE_READ);
  return readReplay(tx, actor, requestId, requestHash);
}

const procurementReplaySnapshot = z.object({
  requestHash: z.string().regex(/^[0-9a-f]{64}$/u),
});

async function readReplay(
  tx: DbTx,
  s: Scope,
  requestId: string,
  requestHash: string,
) {
  const draft = await tx.purchasingOrderDraft.findFirst({
    where: { ...tenant(s), requestId },
    select: { id: true, salesDemand: true, salesOrderLineId: true },
  });
  if (!draft) return null;
  const snapshot = procurementReplaySnapshot.safeParse(draft.salesDemand);
  if (
    !draft.salesOrderLineId ||
    !snapshot.success ||
    snapshot.data.requestHash !== requestHash
  )
    throw new DomainError("RETRY_CONFLICT", 409);
  return draftReference(
    await orderDraftDetail(tx, s, draft.id),
    draft.salesOrderLineId,
  );
}

function draftReference(
  draft: Awaited<ReturnType<typeof orderDraftDetail>>,
  lineId: string,
): SalesProcurementReference {
  const [line] = draft.lines;
  if (!line) throw new DomainError("PURCHASE_ORDER_INCOMPLETE", 409);
  return {
    draftId: draft.id,
    orderId: null,
    number: null,
    status: "draft",
    lineId,
    supplierName: draft.supplierName,
    quantity: line.quantity,
    unitCode: line.price.unitCode,
  };
}

type PriceRow = Parameters<typeof projectSourcePrice>[0] & {
  supplierId: string;
  supplierName: string;
  sourceId: string;
  currentSourceVersion: number;
};

function orderQuantity(baseQuantity: number, unit: PurchasePriceUnit) {
  const numerator = BigInt(unit.numerator);
  const scaled = BigInt(baseQuantity) * 1_000_000n * BigInt(unit.denominator);
  if (scaled % numerator) return null;
  return (
    purchaseQuantity.safeParse(formatMicros(scaled / numerator, 6)).data ?? null
  );
}

function sourceOption(
  row: PriceRow,
  units: ReadonlyMap<string, PurchasePriceUnit>,
  baseQuantity: number,
): SalesProcurementOption | null {
  const unit = units.get(row.unitCode);
  if (
    !unit ||
    unit.baseUnitCode !== row.baseUnitCode ||
    unit.numerator !== row.numerator ||
    unit.denominator !== row.denominator
  )
    return null;
  const quantity = orderQuantity(baseQuantity, unit);
  if (!quantity) return null;

  try {
    knownCurrency(row.currency);
    const price = resolvePriceQuantity(projectSourcePrice(row), quantity);
    return {
      supplierId: row.supplierId,
      supplierName: row.supplierName,
      sourceId: row.sourceId,
      sourceVersion: row.currentSourceVersion,
      unitCode: price.unitCode,
      quantity,
      currency: price.currency,
      unitNet: price.net,
      priceId: price.id,
    };
  } catch (error) {
    if (
      error instanceof DomainError &&
      (error.code === "PURCHASE_MINIMUM_QUANTITY" ||
        error.code === "PURCHASE_ORDER_MULTIPLE" ||
        error.code === "CURRENCY_UNSUPPORTED")
    )
      return null;
    throw error;
  }
}

export async function resolveSalesProcurementOptions(
  tx: DbTx,
  s: Scope,
  {
    articleId,
    baseUnitCode,
    baseQuantity,
    priceOn,
  }: {
    articleId: string;
    baseUnitCode: string;
    baseQuantity: number;
    priceOn: string;
  },
) {
  const actor = await requirePurchaseOrderActor(tx, s, PRICE_READ);
  if (
    !Number.isSafeInteger(baseQuantity) ||
    baseQuantity < 1 ||
    baseQuantity > 2_147_483_647
  )
    throw new DomainError("PURCHASE_QUANTITY_INCOMPATIBLE", 422);
  await assertPurchasingStockArticle(tx, actor, articleId, baseUnitCode);
  const units = new Map(
    (await purchasingPriceUnits(tx, actor, articleId)).map((unit) => [
      unit.unitCode,
      unit,
    ]),
  );
  const rows = await tx.$queryRaw<PriceRow[]>`
    SELECT price.*, source.version AS "currentSourceVersion",
      supplier.id AS "supplierId", partner.name AS "supplierName"
    FROM "PurchasingSupplierSource" source
    JOIN "PurchasingSupplier" supplier
      ON (supplier."workspaceId", supplier."projectId", supplier.id)
        = (source."workspaceId", source."projectId", source."supplierId")
    JOIN (${commercialPartnerIdentityProjection(actor)}) partner ON partner.id = supplier."partnerId"
    CROSS JOIN LATERAL (
      SELECT DISTINCT ON (revision.currency, revision."unitCode") revision.*
      FROM "PurchasingSourcePrice" revision
      WHERE (revision."workspaceId", revision."projectId", revision."sourceId")
          = (source."workspaceId", source."projectId", source.id)
        AND revision."validFrom" <= ${priceOn}::date
      ORDER BY revision.currency, revision."unitCode", revision."validFrom" DESC,
        revision."sourceVersion" DESC
    ) price
    WHERE source."workspaceId" = ${s.workspaceId}::uuid
      AND source."projectId" = ${s.projectId}::uuid
      AND source."articleId" = ${articleId}::uuid
      AND source.active AND supplier.active
      AND (price."validUntil" IS NULL OR price."validUntil" >= ${priceOn}::date)
    ORDER BY source.preferred DESC, partner.name, source.id, price.currency, price."unitCode"
  `;
  return rows.flatMap((row) => {
    const option = sourceOption(row, units, baseQuantity);
    return option ? [option] : [];
  });
}

export async function createSalesProcurementDraft(
  tx: DbTx,
  s: Scope,
  {
    requestId,
    requestHash,
    orderId,
    lineId,
    source,
    priceOn,
    salesDemand,
  }: {
    requestId: string;
    requestHash: string;
    orderId: string;
    lineId: string;
    source: SalesProcurementOption;
    priceOn: string;
    salesDemand: Record<string, unknown>;
  },
): Promise<SalesProcurementReference> {
  const actor = await requirePurchaseOrderActor(tx, s, PRICE_WRITE);
  authorize(actor, PRICE_READ);
  const prior = await readReplay(tx, actor, requestId, requestHash);
  if (prior) return prior;
  if (
    await tx.purchasingOrderDraft.findFirst({
      where: { ...tenant(s), salesOrderLineId: lineId },
      select: { id: true },
    })
  )
    throw new DomainError("SALES_PROCUREMENT_ALREADY_REFERENCED", 409);

  const draft = await saveOrderDraft(
    tx,
    actor,
    createOrderDraft.parse({
      requestId,
      supplierId: source.supplierId,
      currency: source.currency,
      priceOn,
      lines: [
        {
          sourceId: source.sourceId,
          expectedSourceVersion: source.sourceVersion,
          expectedPriceId: source.priceId,
          unitCode: source.unitCode,
          quantity: source.quantity,
        },
      ],
    }),
    {
      salesOrderId: orderId,
      salesOrderLineId: lineId,
      salesDemand: json({ ...salesDemand, requestHash }),
    },
  );
  return draftReference(draft, lineId);
}
