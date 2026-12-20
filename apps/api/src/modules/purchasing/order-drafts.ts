import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  type createOrderDraft,
  orderDraft,
  type orderDraftPage,
  type orderDraftQuery,
} from "../../../../../packages/schemas/src/purchasing-order-drafts.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  canReadSupplierDocumentSnapshot,
  requireCommercialPartner,
  requireSupplierDocumentAccess,
  supplierDocumentSnapshot,
} from "../crm/contract.ts";
import { resolvePaymentCondition } from "../finance/contract.ts";
import {
  assertPurchasingPlanningWarehouse,
  purchaseArticleTextDefaults,
  purchasingArticleReferences,
  purchasingPriceUnits,
} from "../inventory/contract.ts";
import { effectivePrice } from "./prices.ts";
import { resolveDraftDeliveryTerm } from "./delivery-terms.ts";

type DraftQuery = z.output<typeof orderDraftQuery>;
type DraftInput = z.output<typeof createOrderDraft>;
type OrderDraft = z.output<typeof orderDraft>;
type DraftDates = Pick<
  OrderDraft,
  "id" | "supplierId" | "supplierName" | "currency" | "contentLanguage"
> & {
  priceOn: Date;
  requestedDeliveryOn: Date | null;
  createdAt: Date;
};

const scopeWhere = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const formatDay = (value: Date) => value.toISOString().slice(0, 10);

function summary({
  id,
  supplierId,
  supplierName,
  currency,
  contentLanguage,
  priceOn,
  requestedDeliveryOn,
  createdAt,
}: DraftDates) {
  return {
    id,
    supplierId,
    supplierName,
    currency,
    contentLanguage,
    priceOn: formatDay(priceOn),
    requestedDeliveryOn: requestedDeliveryOn
      ? formatDay(requestedDeliveryOn)
      : null,
    createdAt: createdAt.toISOString(),
  };
}

export async function listOrderDrafts(
  tx: DbTx,
  scope: Scope,
  { supplierId, articleId, page, pageSize }: DraftQuery,
): Promise<z.output<typeof orderDraftPage>> {
  const where = Prisma.sql`
    FROM "PurchasingOrderDraft" draft
    WHERE draft."workspaceId" = ${scope.workspaceId}::uuid AND draft."projectId" = ${scope.projectId}::uuid
    ${supplierId ? Prisma.sql`AND draft."supplierId" = ${supplierId}::uuid` : Prisma.empty}
    ${
      articleId
        ? Prisma.sql`AND EXISTS (
      SELECT 1 FROM "PurchasingOrderDraftLine" line
      WHERE (line."workspaceId", line."projectId", line."draftId") = (draft."workspaceId", draft."projectId", draft.id)
        AND line."articleId" = ${articleId}::uuid
    )`
        : Prisma.empty
    }
  `;
  const [rows, totals] = await Promise.all([
    tx.$queryRaw<DraftDates[]>`
      SELECT draft.id, draft."supplierId", draft."supplierName", draft.currency,
             draft."contentLanguage", draft."priceOn", draft."requestedDeliveryOn", draft."createdAt"
      ${where} ORDER BY draft."createdAt" DESC, draft.id DESC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    `,
    tx.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${where}`,
  ]);
  return {
    items: rows.map(summary),
    total: totals[0]?.total ?? 0,
    page,
    pageSize,
  };
}

export async function orderDraftDetail(
  tx: DbTx,
  scope: Scope,
  id: string,
  forIssue = false,
): Promise<OrderDraft> {
  const where = scopeWhere(scope);
  const row = await tx.purchasingOrderDraft.findFirst({
    where: { ...where, id },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.supplierDocumentSnapshot && forIssue)
    await requireSupplierDocumentAccess(tx, scope);
  const supplierDocument =
    row.supplierDocumentSnapshot &&
    (forIssue || (await canReadSupplierDocumentSnapshot(tx, scope)))
      ? row.supplierDocumentSnapshot
      : undefined;
  const lines = await tx.purchasingOrderDraftLine.findMany({
    where: { ...where, draftId: id },
    orderBy: { position: "asc" },
  });
  return orderDraft.parse({
    ...summary(row),
    ...(row.planningWarehouseId ? { planningWarehouseId: row.planningWarehouseId } : {}),
    ...(row.defaultCurrencySupplierVersion === null
      ? {}
      : { defaultCurrencySupplierVersion: row.defaultCurrencySupplierVersion }),
    paymentTerm: row.paymentTermSnapshot,
    ...(supplierDocument && { supplierDocument }),
    ...(row.deliveryTermSnapshot !== null && {
      deliveryTerm: row.deliveryTermSnapshot,
    }),
    ...(row.paymentMethodSnapshot === null
      ? {}
      : { paymentMethod: row.paymentMethodSnapshot }),
    lines: lines.map((line) => ({
      id: line.id,
      position: line.position,
      sourceId: line.supplierSourceId,
      articleId: line.articleId,
      articleSku: line.articleSku,
      articleName: line.articleName,
      supplierSku: line.supplierSku,
      description: line.description,
      quantity: line.quantity.toFixed(6),
      price: line.priceSnapshot,
    })),
  });
}

async function draftLines(
  tx: DbTx,
  scope: Scope,
  input: DraftInput,
  currency: string,
) {
  const where = scopeWhere(scope);
  const sources = await tx.purchasingSupplierSource.findMany({
    where: {
      ...where,
      supplierId: input.supplierId,
      id: { in: input.lines.map(({ sourceId }) => sourceId) },
    },
    select: {
      id: true,
      active: true,
      version: true,
      articleId: true,
      supplierSku: true,
    },
  });
  const byId = new Map(sources.map((source) => [source.id, source]));
  return Promise.all(
    input.lines.map(async (line) => {
      const source = byId.get(line.sourceId);
      if (!source) throw new DomainError("NOT_FOUND", 404);
      if (!source.active)
        throw new DomainError("SUPPLIER_SOURCE_INACTIVE", 409);
      if (source.version !== line.expectedSourceVersion)
        throw new DomainError("VERSION_CONFLICT", 409);
      const { price } = await effectivePrice(
        tx,
        scope,
        input.supplierId,
        source.id,
        {
          currency,
          unitCode: line.unitCode,
          asOf: input.priceOn,
          quantity: line.quantity,
        },
      );
      if (!price || price.id !== line.expectedPriceId)
        throw new DomainError("SOURCE_PRICE_CHANGED", 409);
      const units = await purchasingPriceUnits(tx, scope, source.articleId);
      if (
        !units.some(
          (unit) =>
            unit.unitCode === price.unitCode &&
            unit.baseUnitCode === price.baseUnitCode &&
            unit.numerator === price.numerator &&
            unit.denominator === price.denominator,
        )
      ) {
        throw new DomainError("INVENTORY_UNIT_INCOMPATIBLE", 409);
      }
      return { source, price, quantity: new Prisma.Decimal(line.quantity) };
    }),
  );
}

type SalesOrigin = {
  salesOrderId: string;
  salesOrderLineId: string;
  salesDemand: Prisma.InputJsonValue;
};

export async function saveOrderDraft(
  tx: DbTx,
  scope: Scope,
  input: DraftInput,
  origin?: SalesOrigin,
): Promise<OrderDraft> {
  const where = scopeWhere(scope);
  const requestHash = hash(origin ? { input, origin } : input);
  const previous = await tx.purchasingOrderDraft.findFirst({
    where: { ...where, requestId: input.requestId },
    select: { id: true, requestHash: true },
  });
  if (previous) {
    if (previous.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return orderDraftDetail(tx, scope, previous.id);
  }
  if (input.planningWarehouseId)
    await assertPurchasingPlanningWarehouse(tx, scope, input.planningWarehouseId);
  const supplier = await tx.purchasingSupplier.findFirst({
    where: { ...where, id: input.supplierId },
    select: {
      id: true,
      active: true,
      partnerId: true,
      version: true,
      defaultPurchaseCurrency: true,
      defaultDeliveryTermId: true,
      defaultPaymentTermId: true,
      defaultPaymentMethodId: true,
    },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  if (!supplier.active) throw new DomainError("SUPPLIER_ARCHIVED", 409);
  const { name: supplierName } = await requireCommercialPartner(
    tx,
    scope,
    supplier.partnerId,
  );
  if (
    input.currency === undefined &&
    input.expectedDefaultCurrency !== undefined &&
    input.expectedDefaultCurrency !== supplier.defaultPurchaseCurrency
  ) {
    throw new DomainError("PURCHASE_DEFAULT_CURRENCY_CHANGED", 409);
  }
  const currency = input.currency ?? supplier.defaultPurchaseCurrency;
  if (currency === null)
    throw new DomainError("PURCHASE_CURRENCY_REQUIRED", 422);
  const inheritPaymentTerm = input.paymentTermId === undefined;
  if (
    inheritPaymentTerm &&
    input.expectedDefaultPaymentTermId !== undefined &&
    input.expectedDefaultPaymentTermId !== supplier.defaultPaymentTermId
  ) {
    throw new DomainError("PURCHASE_DEFAULT_PAYMENT_TERM_CHANGED", 409);
  }
  const paymentTermId = inheritPaymentTerm
    ? supplier.defaultPaymentTermId
    : input.paymentTermId;
  const inheritPaymentMethod = input.paymentMethodId === undefined;
  if (
    inheritPaymentMethod &&
    input.expectedDefaultPaymentMethodId !== undefined &&
    input.expectedDefaultPaymentMethodId !== supplier.defaultPaymentMethodId
  ) {
    throw new DomainError("PURCHASE_DEFAULT_PAYMENT_METHOD_CHANGED", 409);
  }
  const paymentMethodId = inheritPaymentMethod
    ? supplier.defaultPaymentMethodId
    : input.paymentMethodId;
  const deliveryTerm = await resolveDraftDeliveryTerm(
    tx,
    scope,
    input.deliveryTermId === undefined
      ? supplier.defaultDeliveryTermId
      : input.deliveryTermId,
    input.expectedDeliveryTerm,
  );
  const supplierDocument = input.supplierDocument
    ? await supplierDocumentSnapshot(
        tx,
        scope,
        supplier.partnerId,
        input.supplierDocument,
      )
    : undefined;
  const validated = await draftLines(tx, scope, input, currency);
  const articleIds = validated.map(({ source }) => source.articleId);
  const localized = await purchaseArticleTextDefaults(
    tx,
    scope,
    articleIds,
    input.language,
  );
  const articles = await purchasingArticleReferences(tx, scope, articleIds);
  const byArticle = new Map(articles.map(({ id, sku }) => [id, sku]));
  let paymentTerm: OrderDraft["paymentTerm"] = null;
  if (paymentTermId) {
    const term = await resolvePaymentCondition(tx, scope, {
      id: paymentTermId,
      kind: "term",
      on: input.priceOn,
    });
    if (term.kind !== "term")
      throw new DomainError("PAYMENT_CONDITION_KIND_MISMATCH", 422);
    paymentTerm = {
      id: term.id,
      name: term.name,
      version: term.version,
      dueDays: term.dueDays,
      discount: term.discount,
      ...(term.installments ? { installments: term.installments } : {}),
      ...(inheritPaymentTerm ? { supplierVersion: supplier.version } : {}),
    };
  }
  let paymentMethod: OrderDraft["paymentMethod"];
  if (paymentMethodId) {
    const method = await resolvePaymentCondition(tx, scope, {
      id: paymentMethodId,
      kind: "method",
      on: input.priceOn,
    });
    paymentMethod = {
      id: method.id,
      code: method.code,
      name: method.name,
      version: method.version,
      ...(inheritPaymentMethod ? { supplierVersion: supplier.version } : {}),
    };
  }
  const id = randomUUID();
  const rows = validated.map(({ price, quantity, source }, index) => {
    const sku = byArticle.get(source.articleId);
    const text = localized.lines[index];
    if (!sku || !text) throw new DomainError("NOT_FOUND", 404);
    return {
      id: randomUUID(),
      ...where,
      draftId: id,
      position: index + 1,
      supplierSourceId: source.id,
      sourcePriceVersion: price.sourceVersion,
      articleId: source.articleId,
      articleSku: sku,
      articleName: text.articleName,
      supplierSku: source.supplierSku,
      description: text.description,
      quantity,
      priceSnapshot: price,
    };
  });
  await tx.purchasingOrderDraft.create({
    data: {
      id,
      ...where,
      requestId: input.requestId,
      requestHash,
      supplierId: supplier.id,
      planningWarehouseId: input.planningWarehouseId,
      supplierName,
      currency,
      defaultCurrencySupplierVersion:
        input.currency === undefined ? supplier.version : null,
      priceOn: day(input.priceOn),
      contentLanguage: localized.language,
      requestedDeliveryOn: input.requestedDeliveryOn
        ? day(input.requestedDeliveryOn)
        : null,
      paymentTermSnapshot: paymentTerm ?? Prisma.DbNull,
      paymentMethodSnapshot: paymentMethod ?? Prisma.DbNull,
      supplierDocumentSnapshot: supplierDocument ?? Prisma.DbNull,
      deliveryTermSnapshot: deliveryTerm ?? Prisma.DbNull,
      ...origin,
    },
  });
  await tx.purchasingOrderDraftLine.createMany({ data: rows });
  await audit(tx, scope, "purchasing.order_draft.created", id, {
    supplierId: supplier.id,
    lines: rows.length,
  });
  return orderDraftDetail(tx, scope, id);
}
