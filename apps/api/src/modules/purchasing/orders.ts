import { randomUUID } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import { decimalToMicros } from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  isoWeekdayForDate,
  type StockPurchaseOrderReleasePreview,
} from "../../../../../packages/schemas/src/purchasing-delivery-days.ts";
import {
  purchaseOrder,
  type IssuePurchaseOrder,
  type PurchaseOrderPage,
  type PurchaseOrderQuery,
} from "../../../../../packages/schemas/src/purchasing-orders.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireCommercialPartner } from "../crm/contract.ts";
import { resolvePaymentCondition } from "../finance/contract.ts";
import {
  assertProductOperation,
  assertPurchasingPlanningWarehouse,
  assertPurchasingStockArticle,
  purchaseStockQuantity,
  purchasingPriceUnits,
} from "../inventory/contract.ts";
import {
  requirePurchaseOrderCharges,
  reviewPurchaseOrderCharges,
  supplierOrderChargesSelect,
} from "./order-charges.ts";
import { orderDraftDetail } from "./order-drafts.ts";
import { sumPurchaseGoodsNet } from "./order-minimum.ts";
import { ORDER_ISSUE } from "./permissions.ts";
import { effectivePrice } from "./prices.ts";
import {
  readPurchaseOrderAgreement,
  reviewPurchaseOrderAgreement,
  supplierAgreementSelect,
} from "./supplier-agreement.ts";
import { projectDeliveryWeekdays } from "./supplier-delivery-days.ts";

const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const formatDay = (value: Date | null) =>
  value ? value.toISOString().slice(0, 10) : null;

type OrderSummary = PurchaseOrderPage["items"][number];
type OrderSummaryRow = Omit<OrderSummary, "issuedAt" | "promisedDeliveryOn"> & {
  issuedAt: Date;
  promisedDeliveryOn: Date | null;
};

function summarize(row: OrderSummaryRow): OrderSummary {
  return {
    ...row,
    issuedAt: row.issuedAt.toISOString(),
    promisedDeliveryOn: formatDay(row.promisedDeliveryOn),
  };
}

/** Recheck the actor after entering the project transaction, before recording a new effect or replay. */
export async function requirePurchaseOrderActor(
  tx: DbTx,
  scope: Scope,
  permission: PermissionDef,
) {
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!actor) throw new DomainError("NOT_FOUND", 404);
  const effective = moduleScope(actor, "purchasing");
  authorize(effective, permission);
  await assertModuleEnabled(tx, effective, "purchasing");
  return effective;
}

// These fragments use the issued-order alias and preserve native receipt status across views.
export const purchaseOrderStatusSql = Prisma.sql`CASE
    WHEN cancellation.id IS NOT NULL THEN 'cancelled'
    WHEN NOT progress."anyReceived" THEN 'open'
    WHEN progress."allReceived" THEN 'completed'
    ELSE 'partial' END`;

export const purchaseOrderReceiptProgressSql = Prisma.sql`
    LEFT JOIN "PurchasingOrderCancellation" cancellation
      ON (cancellation."workspaceId", cancellation."projectId", cancellation."orderId")
        = (issued."workspaceId", issued."projectId", issued.id)
    CROSS JOIN LATERAL (
      SELECT COALESCE(bool_or(received.quantity > 0), false) AS "anyReceived",
        COALESCE(bool_and(received.quantity = line."orderedBaseQuantity"), false) AS "allReceived",
        COALESCE(bool_or(received.quantity < line."orderedBaseQuantity"), false) AS "hasOutstanding"
      FROM "PurchasingOrderLine" line
      CROSS JOIN LATERAL (
        SELECT COALESCE(sum(posting."stockQuantity"), 0) AS quantity
        FROM "PurchasingReceiptLine" posting
        WHERE (posting."workspaceId", posting."projectId", posting."orderId", posting."orderLineId")
          = (line."workspaceId", line."projectId", line."orderId", line.id)
      ) received
      WHERE (line."workspaceId", line."projectId", line."orderId")
        = (issued."workspaceId", issued."projectId", issued.id)
    ) progress
`;

export async function listPurchaseOrders(
  tx: DbTx,
  scope: Scope,
  {
    draftId,
    supplierId,
    supplierQuery,
    articleId,
    articleQuery,
    status,
    issuedFrom,
    issuedTo,
    hasOutstanding,
    sort,
    direction,
    page,
    pageSize,
  }: PurchaseOrderQuery,
): Promise<PurchaseOrderPage> {
  const state = purchaseOrderStatusSql;
  const outstanding = Prisma.sql`(cancellation.id IS NULL AND progress."hasOutstanding")`;
  const sortColumn = {
    number: Prisma.sql`issued.number`,
    supplierName: Prisma.sql`lower(draft."supplierName")`,
    status: state,
    issuedAt: Prisma.sql`issued."issuedAt"`,
    promisedDeliveryOn: Prisma.sql`issued."promisedDeliveryOn"`,
    currency: Prisma.sql`draft.currency`,
  }[sort];
  const sortDirection =
    direction === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const orderNumberTie =
    sort === "number" ? Prisma.empty : Prisma.sql`, issued.number ASC`;
  const matchingArticle =
    articleId || articleQuery
      ? Prisma.sql`AND EXISTS (
      SELECT 1 FROM "PurchasingOrderLine" line
      ${
        articleQuery
          ? Prisma.sql`
        JOIN "PurchasingOrderDraftLine" snapshot
          ON (snapshot."workspaceId", snapshot."projectId", snapshot."draftId", snapshot.id)
            = (line."workspaceId", line."projectId", issued."draftId", line."draftLineId")
      `
          : Prisma.empty
      }
      WHERE (line."workspaceId", line."projectId", line."orderId")
        = (issued."workspaceId", issued."projectId", issued.id)
      ${articleId ? Prisma.sql`AND line."articleId" = ${articleId}::uuid` : Prisma.empty}
      ${
        articleQuery
          ? Prisma.sql`AND (
        strpos(lower(snapshot."articleSku"), lower(${articleQuery})) > 0
        OR strpos(lower(snapshot."articleName"), lower(${articleQuery})) > 0
      )`
          : Prisma.empty
      }
    )`
      : Prisma.empty;
  const matching = Prisma.sql`
    FROM "PurchasingOrder" issued
    JOIN "PurchasingOrderDraft" draft ON
      (draft."workspaceId", draft."projectId", draft.id)
        = (issued."workspaceId", issued."projectId", issued."draftId")
    ${purchaseOrderReceiptProgressSql}
    WHERE issued."workspaceId" = ${scope.workspaceId}::uuid
      AND issued."projectId" = ${scope.projectId}::uuid
    ${draftId ? Prisma.sql`AND issued."draftId" = ${draftId}::uuid` : Prisma.empty}
    ${supplierId ? Prisma.sql`AND issued."supplierId" = ${supplierId}::uuid` : Prisma.empty}
    ${supplierQuery ? Prisma.sql`AND strpos(lower(draft."supplierName"), lower(${supplierQuery})) > 0` : Prisma.empty}
    ${matchingArticle}
    ${issuedFrom ? Prisma.sql`AND issued."issuedAt" >= (${issuedFrom}::date::timestamp AT TIME ZONE 'UTC')` : Prisma.empty}
    ${issuedTo ? Prisma.sql`AND issued."issuedAt" < ((${issuedTo}::date + 1)::timestamp AT TIME ZONE 'UTC')` : Prisma.empty}
    ${hasOutstanding ? Prisma.sql`AND ${outstanding} = ${hasOutstanding === "yes"}` : Prisma.empty}
    ${status ? Prisma.sql`AND (${state}) = ${status}` : Prisma.empty}
  `;
  const [rows, count] = await Promise.all([
    tx.$queryRaw<OrderSummaryRow[]>`
      SELECT issued.id, issued."draftId", issued.number, issued."supplierId", draft."supplierName",
        draft.currency, issued."issuedAt", issued."promisedDeliveryOn", (${state}) AS status
      ${matching}
      ORDER BY ${sortColumn} ${sortDirection} NULLS LAST${orderNumberTie}, issued.id ASC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    `,
    tx.$queryRaw<
      { total: number }[]
    >`SELECT count(*)::int AS total ${matching}`,
  ]);
  return {
    items: rows.map(summarize),
    total: count[0]?.total ?? 0,
    page,
    pageSize,
  };
}

export async function purchaseOrderDetail(tx: DbTx, scope: Scope, id: string) {
  const where = scopeWhere(scope);
  const row = await tx.purchasingOrder.findFirst({ where: { ...where, id } });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  const [draft, lines, totals, cancellation, cancelledLines, agreement] =
    await Promise.all([
      orderDraftDetail(tx, scope, row.draftId),
      tx.purchasingOrderLine.findMany({
        where: { ...where, orderId: id },
        orderBy: { position: "asc" },
      }),
      tx.purchasingReceiptLine.groupBy({
        by: ["orderLineId"],
        where: { ...where, orderId: id },
        _sum: { quantity: true, stockQuantity: true },
      }),
      tx.purchasingOrderCancellation.findFirst({
        where: { ...where, orderId: id },
        select: { id: true, requestId: true, reason: true, cancelledAt: true },
      }),
      tx.purchasingOrderCancellationLine.findMany({
        where: { ...where, orderId: id },
      }),
      row.agreementSnapshot
        ? readPurchaseOrderAgreement(
            tx,
            scope,
            row.supplierId,
            row.agreementSnapshot,
          )
        : undefined,
    ]);
  const draftById = new Map(draft.lines.map((line) => [line.id, line]));
  const receivedByLine = new Map(
    totals.map((line) => [line.orderLineId, line._sum]),
  );
  const cancelledByLine = new Map(
    cancelledLines.map((line) => [line.orderLineId, line]),
  );
  const received = lines.map((line) => {
    const commercial = draftById.get(line.draftLineId);
    if (!commercial) throw new DomainError("PURCHASE_ORDER_INCOMPLETE", 409);
    const total = receivedByLine.get(line.id);
    const receivedQuantity = total?.quantity ?? new Prisma.Decimal(0);
    const receivedBaseQuantity = total?.stockQuantity ?? 0;
    const cancelled = cancelledByLine.get(line.id);
    const cancelledQuantity = cancelled?.quantity ?? new Prisma.Decimal(0);
    const cancelledBaseQuantity = cancelled?.stockQuantity ?? 0;
    return {
      ...commercial,
      id: line.id,
      draftLineId: line.draftLineId,
      orderedBaseQuantity: line.orderedBaseQuantity,
      receivedBaseQuantity,
      cancelledBaseQuantity,
      remainingBaseQuantity:
        line.orderedBaseQuantity - receivedBaseQuantity - cancelledBaseQuantity,
      receivedQuantity: receivedQuantity.toFixed(6),
      cancelledQuantity: cancelledQuantity.toFixed(6),
      remainingQuantity: new Prisma.Decimal(commercial.quantity)
        .sub(receivedQuantity)
        .sub(cancelledQuantity)
        .toFixed(6),
    };
  });
  const deliveryStatus = received.every(
    (line) => line.remainingBaseQuantity === 0,
  )
    ? "completed"
    : received.some((line) => line.receivedBaseQuantity > 0)
      ? "partial"
      : "open";
  return purchaseOrder.parse({
    ...summarize({
      id,
      draftId: draft.id,
      supplierId: row.supplierId,
      supplierName: draft.supplierName,
      number: row.number,
      status: cancellation ? "cancelled" : deliveryStatus,
      currency: draft.currency,
      issuedAt: row.issuedAt,
      promisedDeliveryOn: row.promisedDeliveryOn,
    }),
    shipTo: row.shipTo,
    ...(row.planningWarehouseId ? { planningWarehouseId: row.planningWarehouseId } : {}),
    priceOn: draft.priceOn,
    requestedDeliveryOn: draft.requestedDeliveryOn,
    contentLanguage: draft.contentLanguage,
    paymentTerm: draft.paymentTerm,
    ...(draft.paymentMethod ? { paymentMethod: draft.paymentMethod } : {}),
    ...(draft.supplierDocument && { supplierDocument: draft.supplierDocument }),
    ...(draft.deliveryTerm && { deliveryTerm: draft.deliveryTerm }),
    ...(agreement && { agreement }),
    ...(row.commercialAmounts === null
      ? {}
      : { commercialAmounts: row.commercialAmounts }),
    ...(row.deliverySchedule === null
      ? {}
      : { deliverySchedule: row.deliverySchedule }),
    cancellation: cancellation
      ? { ...cancellation, cancelledAt: cancellation.cancelledAt.toISOString() }
      : null,
    lines: received,
  });
}

async function reviewStockOrderAmounts(
  tx: DbTx,
  scope: Scope,
  draft: Awaited<ReturnType<typeof orderDraftDetail>>,
): Promise<StockPurchaseOrderReleasePreview> {
  const supplier = await tx.purchasingSupplier.findFirst({
    where: { ...scopeWhere(scope), id: draft.supplierId },
    select: {
      ...supplierOrderChargesSelect,
      ...supplierAgreementSelect,
      active: true,
      deliveryWeekdayMask: true,
    },
  });
  if (!supplier?.active) throw new DomainError("SUPPLIER_ARCHIVED", 409);
  await requireCommercialPartner(tx, scope, supplier.partnerId);
  const agreement = await reviewPurchaseOrderAgreement(
    tx,
    scope,
    supplier,
    draft.priceOn,
  );
  return {
    ...reviewPurchaseOrderCharges(
      supplier,
      draft.currency,
      sumPurchaseGoodsNet(
        draft.lines.map(({ quantity, price }) => ({
          quantity,
          net: price.net,
        })),
      ),
    ),
    deliveryWeekdays: projectDeliveryWeekdays(supplier.deliveryWeekdayMask),
    ...(agreement && { agreement }),
  };
}

export async function previewPurchaseOrderIssue(
  tx: DbTx,
  scope: Scope,
  draftId: string,
): Promise<StockPurchaseOrderReleasePreview> {
  scope = await requirePurchaseOrderActor(tx, scope, ORDER_ISSUE);
  const draft = await orderDraftDetail(tx, scope, draftId);
  if (!draft.lines.length)
    throw new DomainError("PURCHASE_ORDER_INCOMPLETE", 409);
  return reviewStockOrderAmounts(tx, scope, draft);
}

export async function issuePurchaseOrder(
  tx: DbTx,
  scope: Scope,
  draftId: string,
  input: IssuePurchaseOrder,
) {
  scope = await requirePurchaseOrderActor(tx, scope, ORDER_ISSUE);
  const where = scopeWhere(scope);
  const {
    requestId,
    shipTo,
    planningWarehouseId,
    promisedDeliveryOn,
    expectedSupplierVersion,
    confirmOffSchedule,
    agreementRevisionId,
  } = input;
  const requestHash = hash({
    draftId,
    shipTo,
    ...(planningWarehouseId ? { planningWarehouseId } : {}),
    promisedDeliveryOn,
    ...(confirmOffSchedule && { confirmOffSchedule }),
    ...(agreementRevisionId && { agreementRevisionId }),
    ...(expectedSupplierVersion === undefined
      ? {}
      : { expectedSupplierVersion }),
  });
  const previous = await tx.purchasingOrder.findFirst({
    where: { ...where, requestId },
    select: { id: true, requestHash: true },
  });
  if (previous) {
    if (previous.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return purchaseOrderDetail(tx, scope, previous.id);
  }

  const draft = await orderDraftDetail(tx, scope, draftId, true);
  if (planningWarehouseId && draft.planningWarehouseId && planningWarehouseId !== draft.planningWarehouseId)
    throw new DomainError("PURCHASING_PLANNING_WAREHOUSE_MISMATCH", 409);
  const destinationWarehouseId = draft.planningWarehouseId ?? planningWarehouseId;
  if (destinationWarehouseId)
    await assertPurchasingPlanningWarehouse(tx, scope, destinationWarehouseId);
  if (!draft.lines.length)
    throw new DomainError("PURCHASE_ORDER_INCOMPLETE", 409);
  if (
    await tx.purchasingOrder.findFirst({
      where: { ...where, draftId },
      select: { id: true },
    })
  )
    throw new DomainError("ORDER_DRAFT_ISSUED", 409);
  if (!isErpCountryCode(shipTo.country))
    throw new DomainError("PURCHASE_SHIP_TO_COUNTRY_INVALID", 422);
  const review = await reviewStockOrderAmounts(tx, scope, draft);
  if (
    agreementRevisionId &&
    (review.agreement?.revisionId !== agreementRevisionId ||
      expectedSupplierVersion !== review.supplierVersion)
  )
    throw new DomainError("PURCHASE_SUPPLIER_AGREEMENT_CHANGED", 409);
  if (draft.paymentTerm) {
    const term = await resolvePaymentCondition(tx, scope, {
      id: draft.paymentTerm.id,
      kind: "term",
      on: draft.priceOn,
    });
    if (term.kind !== "term" || term.version !== draft.paymentTerm.version)
      throw new DomainError("PAYMENT_CONDITION_CHANGED", 409);
  }

  if (draft.paymentMethod) {
    const method = await resolvePaymentCondition(tx, scope, {
      id: draft.paymentMethod.id,
      kind: "method",
      on: draft.priceOn,
    });
    if (method.version !== draft.paymentMethod.version)
      throw new DomainError("PAYMENT_CONDITION_CHANGED", 409);
  }

  const sourceRows = await tx.purchasingSupplierSource.findMany({
    where: {
      ...where,
      supplierId: draft.supplierId,
      id: { in: draft.lines.map(({ sourceId }) => sourceId) },
    },
    select: { id: true, articleId: true, active: true },
  });
  const sourceById = new Map(sourceRows.map((row) => [row.id, row]));
  const id = randomUUID();
  const lines = await Promise.all(
    draft.lines.map(async (line) => {
      const source = sourceById.get(line.sourceId);
      if (!source?.active || source.articleId !== line.articleId)
        throw new DomainError("SUPPLIER_SOURCE_INACTIVE", 409);
      const { price } = await effectivePrice(
        tx,
        scope,
        draft.supplierId,
        line.sourceId,
        {
          currency: draft.currency,
          unitCode: line.price.unitCode,
          asOf: draft.priceOn,
          quantity: line.quantity,
        },
      ).catch((error: unknown) => {
        // A saved draft may become ineligible after a price revision.
        if (
          error instanceof DomainError &&
          ["PURCHASE_MINIMUM_QUANTITY", "PURCHASE_ORDER_MULTIPLE"].includes(
            error.code,
          )
        )
          throw new DomainError("SOURCE_PRICE_CHANGED", 409);
        throw error;
      });
      if (
        price?.id !== line.price.id ||
        decimalToMicros(price.net) !== decimalToMicros(line.price.net) ||
        price.appliedTierMinimum !== line.price.appliedTierMinimum ||
        price.appliedDiscountBasisPoints !==
          line.price.appliedDiscountBasisPoints ||
        price.appliedDiscountMinimum !== line.price.appliedDiscountMinimum
      )
        throw new DomainError("SOURCE_PRICE_CHANGED", 409);
      const units = await purchasingPriceUnits(tx, scope, line.articleId);
      if (
        !units.some(
          (unit) =>
            unit.unitCode === price.unitCode &&
            unit.baseUnitCode === price.baseUnitCode &&
            unit.numerator === price.numerator &&
            unit.denominator === price.denominator,
        )
      )
        throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 409);
      await assertPurchasingStockArticle(
        tx,
        scope,
        line.articleId,
        price.baseUnitCode,
      );

      return {
        ...where,
        id: randomUUID(),
        orderId: id,
        draftLineId: line.id,
        position: line.position,
        articleId: line.articleId,
        orderedBaseQuantity: purchaseStockQuantity(line.quantity, price),
      };
    }),
  );
  const { deliveryWeekdays, supplierVersion } = review;
  if (
    deliveryWeekdays &&
    !review.amounts.minimumOrder &&
    !review.amounts.freight &&
    expectedSupplierVersion !== supplierVersion
  )
    throw new DomainError("PURCHASE_DELIVERY_DAYS_VERSION_CONFLICT", 409);
  requirePurchaseOrderCharges(review, expectedSupplierVersion);
  const outsideSchedule =
    deliveryWeekdays !== null &&
    promisedDeliveryOn !== undefined &&
    !deliveryWeekdays.includes(isoWeekdayForDate(promisedDeliveryOn));
  if (outsideSchedule && !confirmOffSchedule)
    throw new DomainError("PURCHASE_DELIVERY_OUTSIDE_SCHEDULE", 409);
  if (!outsideSchedule && confirmOffSchedule)
    throw new DomainError("PURCHASE_DELIVERY_EXCEPTION_NOT_APPLICABLE", 409);
  await assertProductOperation(tx, scope, {
    action: "order",
    items: draft.lines.map((line) => ({
      articleId: line.articleId,
      quantity: line.quantity,
      unit: line.price.unitCode,
    })),
    destinationCountry: shipTo.country,
    reference: { kind: "purchase_order", id },
  });

  const counter = await tx.purchasingOrderNumber.upsert({
    where: { projectId: scope.projectId },
    create: { ...where, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
    select: { lastNumber: true },
  });
  await tx.purchasingOrder.create({
    data: {
      ...where,
      id,
      draftId,
      supplierId: draft.supplierId,
      number: counter.lastNumber,
      requestId,
      requestHash,
      issuedBy: scope.userId,
      shipTo,
      planningWarehouseId: destinationWarehouseId,
      commercialAmounts: review.amounts,
      ...(agreementRevisionId && { agreementSnapshot: review.agreement }),
      ...(deliveryWeekdays && {
        deliverySchedule: {
          supplierVersion,
          deliveryWeekdays,
          exceptionAccepted: outsideSchedule,
        },
      }),
      promisedDeliveryOn: promisedDeliveryOn
        ? new Date(`${promisedDeliveryOn}T00:00:00.000Z`)
        : null,
    },
  });
  await tx.purchasingOrderLine.createMany({ data: lines });
  await audit(tx, scope, "purchasing.order.issued", id, {
    draftId,
    supplierId: draft.supplierId,
    number: counter.lastNumber,
    lines: lines.length,
  });
  return purchaseOrderDetail(tx, scope, id);
}
