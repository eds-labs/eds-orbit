import { freightGroupLineId } from "./freight-agreement.ts";
import { positionArticleNumbers } from "./position-article-numbers.ts";
import { salesOrderCustomerReferences } from "../../../../../packages/schemas/src/sales-order-customer-references.ts";
import { z } from "zod";
import { salesShippingMethod } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import { crossBorderInvoiceTreatment } from "../../../../../packages/schemas/src/sales-cross-border-evidence.ts";
import { orderDraftDocumentAddresses } from "./order-draft-terms.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { salesImmediateSaleReference } from "../../../../../packages/schemas/src/sales-immediate-sale.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesDeliveryDestination } from "../../../../../packages/schemas/src/sales-delivery-assistant.ts";
import {
  issuedInstallment,
  paymentTermSnapshot,
  selectedPaymentConditions,
} from "../../../../../packages/schemas/src/payment-conditions.ts";
import type {
  SalesRecord,
  SalesRecordKind,
} from "../../../../../packages/schemas/src/sales-record.ts";
import {
  registeredCommercePartnerOrderSource,
  registeredRepresentativesContract,
} from "../../platform/modules/contributions.ts";
import { DomainError } from "../../shared.ts";
import { salesDocumentAddresses } from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import {
  salesOrderDraftAddress,
  salesOrderDraftSnapshot,
} from "../../../../../packages/schemas/src/sales-order-draft.ts";
import {
  canPostIssuedDocument,
  CURRENCY_DECIMALS,
  formatMicros,
  parseAmount,
  readIssuedInvoiceSettlements,
  readIssuedPaymentStates,
} from "../finance/contract.ts";
import {
  readSalesCustomerReplacementLinks,
  readSalesReturnReferences,
} from "../logistics/contract.ts";
import { customerReplacement } from "../../../../../packages/schemas/src/customer-return-replacement.ts";
import {
  readCustomerReplacementOrder,
  readCustomerReplacementOrderReferences,
} from "./customer-replacements.ts";
import { offerDeliveryDetails } from "./delivery-details.ts";
import { readSalesDeliveryFollowup } from "./delivery-followup.ts";
import { projectDraftDiscountDemand, projectSalesDiscountDemand } from "./discount-approval-sources.ts";
import { readSalesDiscountApprovalForSource } from "./discount-approvals.ts";
import { readSalesOrderAdvance } from "./order-advances.ts";
import { readSalesOrderProcess } from "./process-profiles.ts";
import { readIssuedInvoiceAdvance } from "./invoice-advances.ts";
import { orderNet, readOrderStock, readOrderTransport } from "./order-list-operations.ts";
import { offerSnapshot, orderOutstanding } from "./service.ts";
import { orderShippingChargeLineId } from "./order-shipping-charge.ts";
import {
  canRecordServiceLine,
  releasedLineUnit,
  requiresServiceProof,
  serviceProofReference,
} from "./service-proofs.ts";
import {
  deliveryPositionOrderId,
  readDeliverySourceGroups,
  recordedDeliveryPositions,
} from "./delivery-sources.ts";
import { salesInvoiceSettlement } from "./settlement.ts";
import { orderSource, saleDestination } from "./operations-context.ts";
import { readOrderConfirmation } from "./order-confirmations.ts";
import { salesLineNet, salesLineTax, salesLineTotals } from "./line-amounts.ts";
import {
  salesLineQuantity,
  salesQuantitySnapshot,
} from "../../../../../packages/schemas/src/sales-line.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
  salesQuantityToBaseUnits,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";

const snapshotLine = z.object({
  description: z.string(),
  quantity: salesLineQuantity,
  unitNet: z.string().optional(),
  effectiveUnitNet: z.string().optional(),
  unit: z.string().optional(),
  unitSnapshot: salesQuantitySnapshot.optional(),
});

const frozenInvoiceLines = z
  .object({
    lines: z
      .array(
        snapshotLine.extend({
          lineId: z.uuid().toLowerCase().optional().catch(undefined),
          positionId: z.uuid().toLowerCase().optional().catch(undefined),
          unitCode: z.string().optional().catch(undefined),
          articleName: z.string().optional().catch(undefined),
          amount: z
            .string()
            .regex(/^[0-9]+(?:\.[0-9]+)?$/u)
            .optional()
            .catch(undefined),
          tax: z
            .string()
            .regex(/^[0-9]+(?:\.[0-9]+)?$/u)
            .optional()
            .catch(undefined),
          categoryId: z.uuid().optional().catch(undefined),
          taxBasisPoints: z
            .int()
            .min(0)
            .max(10_000)
            .optional()
            .catch(undefined),
        }),
      )
      .max(100)
      .catch([]),
  })
  .catch({ lines: [] });
const snapshot = z
  .object({
    recipient: z
      .object({ name: z.string().trim().min(1) })
      .optional()
      .catch(undefined),
    currency: z
      .string()
      .regex(/^[A-Z]{3,5}$/)
      .optional()
      .catch(undefined),
    issueDate: z.iso.date().optional().catch(undefined),
    crossBorderTax: crossBorderInvoiceTreatment.optional().catch(undefined),
    immediateSale: salesImmediateSaleReference.optional().catch(undefined),
    promisedDeliveryOn: z.iso.date().optional().catch(undefined),
    installments: z
      .array(issuedInstallment)
      .min(2)
      .max(12)
      .optional()
      .catch(undefined),
    dueDate: z.iso.date().optional().catch(undefined),
    discountUntil: z.iso.date().optional().catch(undefined),
    documentAddresses: salesDocumentAddresses.optional().catch(undefined),
    destination: salesDeliveryDestination.optional().catch(undefined),
    paymentConditions: z
      .object({
        term: z
          .object({ discount: paymentTermSnapshot.shape.discount })
          .optional(),
      })
      .optional()
      .catch(undefined),
    total: z
      .string()
      .regex(/^-?\d+(?:\.\d+)?$/)
      .optional()
      .catch(undefined),
    lines: z.array(snapshotLine).max(100).catch([]),
  })
  .catch({ lines: [] });
const directAddress = z.object({ address: salesOrderDraftAddress });
const orderSourceSelect = {
  offerId: true,
  releaseSnapshot: true,
  customerReferences: true,
  releaseCompanyId: true,
  releaseVersion: true,
} as const;
const deliveryLines = recordedDeliveryPositions.max(100).catch([]);

function found<T>(row: T | null): T {
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

type OrderDocument = NonNullable<SalesRecord["relatedDocuments"]>[number];

type RelatedDocumentRow = {
  kind: OrderDocument["kind"];
  id: string;
  reference: string;
  documentDate: string | null;
  financeId: string | null;
  documentTotal: string | null;
};

/** Project only references within the selected order, without reading PDFs. */
async function orderDocuments(
  tx: DbTx,
  s: Scope,
  orderId: string,
  orderLineIds: readonly string[],
): Promise<OrderDocument[]> {
  const rows = await tx.$queryRaw<RelatedDocumentRow[]>`
    WITH deliveries AS (
      SELECT delivery.id, delivery."externalKey", delivery."createdAt", delivery."deliveredOn"
      FROM "FinanceDelivery" delivery
      WHERE delivery."workspaceId" = ${s.workspaceId}::uuid
        AND delivery."projectId" = ${s.projectId}::uuid
        AND (
          delivery."orderId" = ${orderId}::uuid OR EXISTS (
            SELECT 1 FROM "SalesDeliverySource" source
            WHERE (source."workspaceId", source."projectId", source."deliveryId") =
                  (delivery."workspaceId", delivery."projectId", delivery.id)
              AND source."orderId" = ${orderId}::uuid
          )
        )
    )
    SELECT 'delivery' AS kind, id, "externalKey" AS reference, "createdAt",
           to_char("deliveredOn", 'YYYY-MM-DD') AS "documentDate", NULL::uuid AS "financeId", NULL::text AS "documentTotal"
    FROM deliveries
    UNION ALL
    SELECT 'invoice', issued.id, issued.number, issued."createdAt",
           issued.snapshot->>'issueDate', issued."invoiceId", issued.snapshot->>'total'
    FROM "FinanceIssuedInvoice" issued
    WHERE issued."workspaceId" = ${s.workspaceId}::uuid
      AND issued."projectId" = ${s.projectId}::uuid
      AND (
        issued."deliveryId" IN (SELECT id FROM deliveries) OR EXISTS (
          SELECT 1 FROM "SalesInvoiceAllocation" allocation
          WHERE (allocation."workspaceId", allocation."projectId", allocation."invoiceId") =
                (issued."workspaceId", issued."projectId", issued.id)
            AND allocation."orderId" = ${orderId}::uuid
        )
      )
    ORDER BY "createdAt" DESC, kind, id
  `;
  const deliveryIds = rows.flatMap(({ id, kind }) => kind === "delivery" ? [id] : []);
  return [
    ...await relatedDocuments(tx, s, rows),
    ...await readSalesReturnReferences(tx, s, deliveryIds, orderLineIds),
  ];
}

async function deliveryInvoices(tx: DbTx, s: Scope, deliveryId: string) {
  const rows = await tx.$queryRaw<RelatedDocumentRow[]>`
    SELECT 'invoice' AS kind, issued.id, issued.number AS reference,
           issued.snapshot->>'issueDate' AS "documentDate", issued."invoiceId" AS "financeId",
           issued.snapshot->>'total' AS "documentTotal"
    FROM "FinanceIssuedInvoice" issued
    WHERE issued."workspaceId" = ${s.workspaceId}::uuid
      AND issued."projectId" = ${s.projectId}::uuid
      AND (
        issued."deliveryId" = ${deliveryId}::uuid OR EXISTS (
          SELECT 1 FROM "SalesInvoiceAllocation" allocation
          WHERE (allocation."workspaceId", allocation."projectId", allocation."invoiceId") =
                (issued."workspaceId", issued."projectId", issued.id)
            AND allocation."deliveryId" = ${deliveryId}::uuid
        )
      )
    ORDER BY issued."createdAt" DESC, issued.id
  `;
  return relatedDocuments(tx, s, rows);
}

async function relatedDocuments(
  tx: DbTx,
  s: Scope,
  rows: RelatedDocumentRow[],
): Promise<OrderDocument[]> {
  const financeIds = rows.flatMap(({ financeId }) =>
    financeId ? [financeId] : [],
  );
  const [settlements, states] = await Promise.all([
    readIssuedInvoiceSettlements(tx, s, financeIds),
    financeIds.length ? readIssuedPaymentStates(tx, s, financeIds) : null,
  ]);
  const date = z.iso.date();
  return rows.map(
    ({ kind, id, reference, documentDate, financeId, documentTotal }) => ({
      kind,
      id,
      reference,
      documentDate: date.safeParse(documentDate).data,
      paymentStatus: financeId ? states?.get(financeId) : undefined,
      settlement:
        kind === "invoice"
          ? salesInvoiceSettlement(settlements, financeId, documentTotal)
          : undefined,
    }),
  );
}

/** Exact source rows already validated when the invoice was issued or migrated. */
async function invoiceAllocations(tx: DbTx, s: Scope, invoiceId: string) {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      invoiceLineId: string;
      orderId: string;
      orderReference: string;
      orderLineId: string;
      orderRevision: number | null;
      deliveryId: string | null;
      deliveryReference: string | null;
      deliveredOn: Date | null;
      serviceProofId: string | null;
      performedOn: Date | null;
      quantity: string;
      unitCode: string | null;
      amount: string;
      tax: string;
    }>
  >`
    SELECT source.id, source."invoiceLineId", source."orderId", sale."externalKey" AS "orderReference",
           source."orderLineId", source."orderRevision", source."deliveryId",
           delivery."externalKey" AS "deliveryReference", delivery."deliveredOn", source.quantity::text,
           proof.id AS "serviceProofId", proof."performedOn",
           source."unitCode", source.amount, source.tax
    FROM "SalesInvoiceAllocation" source
    JOIN "FinanceSaleOrder" sale
      ON (sale."workspaceId", sale."projectId", sale.id) =
         (source."workspaceId", source."projectId", source."orderId")
    LEFT JOIN "FinanceDelivery" delivery
      ON (delivery."workspaceId", delivery."projectId", delivery.id) =
         (source."workspaceId", source."projectId", source."deliveryId")
    LEFT JOIN "SalesServiceProof" proof
      ON (proof."workspaceId", proof."projectId", proof.id) =
         (source."workspaceId", source."projectId", source."serviceProofId")
    WHERE source."workspaceId" = ${s.workspaceId}::uuid
      AND source."projectId" = ${s.projectId}::uuid
      AND source."invoiceId" = ${invoiceId}::uuid
    ORDER BY source."invoiceLineId", source."orderId", source."deliveryId", source.id
  `;
  return rows.map(({ deliveredOn, serviceProofId, performedOn, ...row }) => ({
    allocation: {
      ...row,
      quantity: normalizeSalesQuantity(row.quantity),
      ...(serviceProofId && performedOn && {
        serviceProofId,
        serviceProofReference: serviceProofReference(serviceProofId),
        performedOn: performedOn.toISOString().slice(0, 10),
      }),
    },
    deliveredOn,
  }));
}

async function orderReplacementReferences(tx: DbTx, s: Scope, orderId: string) {
  const links = await readSalesCustomerReplacementLinks(tx, s, orderId);
  if (!links.length) return [];
  const original = await readCustomerReplacementOrderReferences(
    tx,
    s,
    links.map(({ originalOrderId }) => originalOrderId),
  );
  const replacements = await Promise.all(
    links.map(async ({ approvedAt, ...link }) => {
      const originalOrderReference = original.get(link.originalOrderId);
      if (!originalOrderReference) return null;
      const fulfillment = await readCustomerReplacementOrder(
        tx,
        s,
        link.replacementOrderId,
        link.replacementOrderLineId,
      );
      return fulfillment
        ? customerReplacement.parse({
            ...link,
            approvedAt,
            originalOrderReference,
            fulfillment,
          })
        : null;
    }),
  );
  return replacements.filter((entry) => entry !== null);
}

function draftRecordTotals(
  draft: z.output<typeof salesOrderDraftSnapshot>,
): SalesRecord["orderTotals"] {
  try {
    const { currency, totals: { net, tax, gross } } = salesLineTotals(draft);
    return { currency, net, tax, gross };
  } catch (error) {
    if (error instanceof DomainError && error.status === 422) return;
    throw error;
  }
}

/** Released lines retain effective prices and frozen tax rates after amendments.
 * Valuation includes delivered quantities and subtracts only canceled units. */
function releasedRecordTotals(
  netValue: SalesRecord["netValue"],
  lines: readonly { unitNet: string; quantity: string; taxBasisPoints: number }[],
): SalesRecord["orderTotals"] {
  if (!netValue) return;
  const { currency, amount: net } = netValue;
  let tax = 0n;
  try {
    for (const { unitNet, quantity, taxBasisPoints } of lines) {
      if (
        !Number.isInteger(taxBasisPoints) ||
        taxBasisPoints < 0 ||
        taxBasisPoints > 10_000 ||
        quantity.startsWith("-")
      ) {
        return;
      }
      const lineValue = salesLineNet(currency, parseAmount(unitNet, currency), quantity);
      tax += salesLineTax(lineValue, taxBasisPoints, currency);
    }
    return {
      currency,
      net,
      tax: formatMicros(tax, currency),
      gross: formatMicros(parseAmount(net, currency) + tax, currency),
    };
  } catch (error) {
    if (error instanceof DomainError && error.status === 422) return;
    throw error;
  }
}

async function readOrderCommerceSource(tx: DbTx, scope: Scope, orderId: string) {
  const projection = await registeredCommercePartnerOrderSource()?.(tx, scope, {
    orderId,
  });
  if (!projection) return;
  const [source] = await tx.$queryRaw<NonNullable<SalesRecord["commerce"]>[]>`
    SELECT origin, "externalOrderNumber", "channelId", "channelName"
    FROM (${projection}) source_order
    WHERE "orderId" = ${orderId}::uuid
    LIMIT 1
  `;
  return source;
}

/** One native Sales record, after current Sales authorization. */
export async function readSalesRecord(
  tx: DbTx,
  s: Scope,
  kind: SalesRecordKind,
  id: string,
): Promise<SalesRecord> {
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const where = { ...tenant, id };
  const identity = { externalKey: true, createdAt: true } as const;

  switch (kind) {
    case "offer": {
      const row = found(
        await tx.financeSaleOffer.findFirst({
          where,
          select: {
            ...identity,
            acceptedAt: true,
            revision: true,
            snapshot: true,
          },
        }),
      );
      const { currency, lines, paymentConditions, documentAddresses } =
        snapshot.parse(row.snapshot);
      const commercial = row.acceptedAt ? offerSnapshot.safeParse(row.snapshot).data : undefined;
      const discountApproval = commercial ? await projectSalesDiscountDemand(tx, s, {
        kind: "offer_order", id, version: row.revision,
      }, commercial.lines) : undefined;
      return {
        kind,
        id,
        reference: row.externalKey,
        createdAt: row.createdAt.toISOString(),
        revision: row.revision,
        ...(row.acceptedAt && { state: "accepted" }),
        ...(discountApproval && { discountApproval }),
        currency,
        earlyPaymentDiscount: paymentConditions?.term?.discount ?? undefined,
        documentAddresses,
        deliveryDetails: (await offerDeliveryDetails(tx, s, id)) ?? undefined,
        lines: lines.map(({ effectiveUnitNet, ...line }) => ({
          ...line,
          unitNet: effectiveUnitNet ?? line.unitNet,
        })),
      };
    }
    case "order": {
      const order = found(
        await tx.financeSaleOrder.findFirst({
          where,
          select: {
            ...identity,
            id: true,
            status: true,
            draftReference: true,
            ...orderSourceSelect,
            offerRepresentativeSnapshot: true,
            releasedAt: true,
            directFulfillment: true,
            immediateSale: true,
            noChargeReplacement: true,
            destination: true,
            version: true,
            draftSnapshot: true,
          },
        }),
      );
      const [processProfile, commerce] = await Promise.all([
        readSalesOrderProcess(tx, s, id),
        readOrderCommerceSource(tx, s, id),
      ]);
      if (order.status === "draft" && !order.offerId) {
        const draft = salesOrderDraftSnapshot.safeParse(order.draftSnapshot);
        if (!draft.success)
          throw new DomainError("SALES_ORDER_DRAFT_INVALID", 409);
        const { customerName, address, currency, lines } = draft.data;
        const discountApproval = await projectDraftDiscountDemand(tx, s, order, lines);
        const orderTotals = draftRecordTotals(draft.data);
        const articleNumber = await positionArticleNumbers(tx, s, lines);
        return {
          kind,
          id,
          reference: order.externalKey,
          ...(commerce && { commerce }),
          ...(order.draftReference && { draftReference: order.draftReference }),
          createdAt: order.createdAt.toISOString(),
          state: "draft",
          ...(order.immediateSale && { immediateSale: true as const }),
          revision: order.version,
          ...(processProfile && { processProfile }),
          ...(discountApproval && { discountApproval }),
          customerName,
          netValue: orderTotals
            ? { amount: orderTotals.net, currency, basis: "net" }
            : (orderNet({ currency, draft: draft.data, effectiveLines: null }) ?? undefined),
          ...(orderTotals && { orderTotals }),
          draftAddress: address,
          documentAddresses: orderDraftDocumentAddresses(id, draft.data),
          contentLanguage: draft.data.terms?.contentLanguage,
          paymentConditions: draft.data.terms?.paymentConditions,
          deliveryDetails: draft.data.terms?.deliveryDetails,
          customerReferences: draft.data.customerReferences ?? undefined,
          promisedDeliveryOn: draft.data.promisedDeliveryOn ?? undefined,
          currency,
          lines: lines.map((line, index) => ({
            id: line.id,
            position: index + 1,
            description: line.description,
            articleName: line.articleName ?? undefined,
            articleNumber: articleNumber(line),
            quantity: line.quantity,
            unit: line.unit,
            unitSnapshot: line.unitSnapshot,
            unitNet: line.effectiveUnitNet ?? line.unitNet,
            taxBasisPoints: line.taxBasisPoints,
          })),
        };
      }
      const source = await orderSource(tx, s, order);
      const originalRepresentative = order.offerId
        ? order.offerRepresentativeSnapshot
        : z.object({ representative: z.unknown().optional() })
            .safeParse(order.releaseSnapshot).data?.representative;
      const representativeReference = originalRepresentative
        ? await registeredRepresentativesContract()?.projectFrozenReference(s, originalRepresentative)
        : undefined;
      const releaseRevision = source.orderRevision;
      const confirmation = await tx.salesOrderConfirmation.findFirst({
        where: { ...tenant, orderId: id, orderRevision: releaseRevision },
        select: { id: true },
      });
      const projectedLines = await tx.financeSaleLine.findMany({
        where: { ...tenant, orderId: id },
        select: {
          id: true,
          position: true,
          sourceOfferLineId: true,
          sourceDraftLineId: true,
          itemId: true,
          setVersionId: true,
          articleId: true,
          articleName: true,
          description: true,
          quantity: true,
          unitNet: true,
          taxBasisPoints: true,
          unitSnapshot: true,
          reserved: true,
          delivered: true,
          performed: true,
          setSnapshot: true,
          canceled: true,
        },
        orderBy: { position: "asc" },
        take: 101,
      });
      const positions = projectedLines.slice(0, 100);
      const articleNumber = await positionArticleNumbers(tx, s, positions);
      const { recipient, currency, paymentConditions, documentAddresses, promisedDeliveryOn } =
        snapshot.parse(source.snapshot);
      const frozenOrder = offerSnapshot.safeParse(source.snapshot).data;
      const orderCustomerId = order.offerId ? undefined
        : z.object({ customerId: z.uuid() }).safeParse(source.snapshot).data?.customerId;
      const freightLineId = !order.offerId && frozenOrder?.amounts?.shipping
        ? orderShippingChargeLineId(id)
        : undefined;
      const freightGroups = new Set(frozenOrder?.shippingAgreement?.tax?.groups
        .map(({ key }) => freightGroupLineId(order.offerId ?? id, key)) ?? []);
      const discountApproval = frozenOrder?.lines.some(({ discountBasisPoints }) => discountBasisPoints)
        ? await readSalesDiscountApprovalForSource(tx, s, order.offerId ? { kind: "offer_order", id: order.offerId }
          : { kind: order.immediateSale ? "immediate_sale" : "draft_release", id })
        : undefined;
      const serviceDestination = saleDestination.safeParse(
        order.destination ?? frozenOrder?.destination,
      ).data?.kind === "service";
      const proofEligible = new Map(positions.map((line) => [
        line.id,
        canRecordServiceLine(line, releasedLineUnit(source, frozenOrder, line)),
      ]));
      const proofOnly = new Set(positions.filter((line) =>
        requiresServiceProof(line.performed, proofEligible.get(line.id), serviceDestination),
      ).map(({ id }) => id));
      const replacements = await orderReplacementReferences(tx, s, id);
      const deliveryFollowup = await readSalesDeliveryFollowup(tx, s, id, order.version);
      const lineIds = positions.map((line) => line.id);
      const relatedDocuments = await orderDocuments(tx, s, id, lineIds);
      const deliveryIds = relatedDocuments.flatMap((doc) => doc.kind === "delivery" ? [doc.id] : []);
      const pendingGoods = positions.filter((line) =>
        !proofOnly.has(line.id) &&
        (!freightLineId || line.sourceDraftLineId !== freightLineId) &&
        compareSalesQuantities(orderOutstanding(line), 0) > 0,
      );
      const warehouse = order.status === "open" && !order.directFulfillment &&
        !order.immediateSale && pendingGoods.length > 0;
      const stock = warehouse && pendingGoods.every((line) => line.itemId || line.setVersionId)
        ? await readOrderStock(tx, s, id)
        : undefined;
      const serviceOnly = !order.directFulfillment &&
        positions.length > 0 &&
        positions.every(({ id }) => proofOnly.has(id));
      const effectiveLines = positions.map(({ unitNet, quantity, canceled, taxBasisPoints }) => ({
        unitNet,
        quantity: quantity.minus(canceled).toFixed(),
        taxBasisPoints,
      }));
      const netValue = orderNet({ currency: currency ?? null, draft: null, effectiveLines }) ?? undefined;
      const orderTotals = projectedLines.length <= 100
        ? releasedRecordTotals(netValue, effectiveLines)
        : undefined;
      const historicalFreight = frozenOrder?.amounts?.shipping;
      const freightLines = effectiveLines.filter((_, index) => {
        const line = positions[index]!;
        return Boolean(freightLineId && line.sourceDraftLineId === freightLineId) ||
          freightGroups.has(line.sourceDraftLineId ?? line.sourceOfferLineId ?? "");
      });
      const fallbackFreight = freightLines.length > 0
        ? releasedRecordTotals(orderNet({ currency: currency ?? null, draft: null, effectiveLines: freightLines }) ?? undefined, freightLines)
        : undefined;
      const freightCurrency = historicalFreight ? frozenOrder?.currency : fallbackFreight?.currency ?? frozenOrder?.currency;
      const freightAmounts = historicalFreight ?? (fallbackFreight && {
        net: fallbackFreight.net, tax: fallbackFreight.tax, gross: fallbackFreight.gross,
      });
      return {
        kind,
        id,
        reference: order.externalKey,
        ...(freightCurrency && (freightAmounts || frozenOrder?.shippingAgreement) && {
          customerFreight: { currency: freightCurrency, amounts: freightAmounts ?? null, agreement: frozenOrder?.shippingAgreement ?? null },
        }),
        ...(commerce && { commerce }),
        customerName: recipient?.name,
        createdAt: order.createdAt.toISOString(),
        state:
          order.status === "open" || order.status === "closed"
            ? order.status
            : undefined,
        ...(source.offer && {
          source: {
            kind: "offer" as const,
            id: source.offer.id,
            reference: source.offer.externalKey,
            revision: source.offer.revision,
          },
        }),
        netValue,
        ...(orderTotals && { orderTotals }),
        availability: warehouse ? stock?.availability ?? "unavailable" : "not_applicable",
        ...(stock?.review && { stockReviewRequired: true as const }),
        orderVersion: order.version,
        ...(orderCustomerId && { orderCustomerId }),
        ...(processProfile && { processProfile }),
        ...(discountApproval && { discountApproval }),
        ...(deliveryFollowup && { deliveryFollowup }),
        orderAdvance: await readSalesOrderAdvance(tx, s, id),
        ...(representativeReference && { representativeReference }),
        ...(replacements.length && { replacements }),
        ...(order.noChargeReplacement && { noChargeReplacement: true as const }),
        ...(serviceOnly && { serviceOnly }),
        ...(order.immediateSale && { immediateSale: true as const }),
        promisedDeliveryOn,
        reservationAvailable: !order.directFulfillment &&
          positions.some((line) => line.itemId !== null || line.setVersionId !== null),
        orderChangeAvailable:
          order.status === "open" && !order.directFulfillment && !order.noChargeReplacement &&
          positions.some((line) => compareSalesQuantities(orderOutstanding(line), 0) > 0),
        paymentConditions: z.object({ paymentConditions: selectedPaymentConditions.optional() })
          .safeParse(source.snapshot).data?.paymentConditions,
        release: {
          source: source.offer ? "offer" : "direct",
          revision: releaseRevision,
          releasedAt: (source.revisionCreatedAt ?? order.releasedAt)?.toISOString(),
          confirmationId: confirmation?.id,
        },
        currency,
        earlyPaymentDiscount: paymentConditions?.term?.discount ?? undefined,
        documentAddresses,
        contentLanguage: frozenOrder?.contentLanguage,
        draftAddress: source.offer
          ? undefined
          : order.noChargeReplacement
            ? directAddress.safeParse(source.snapshot).data?.address
            : directAddress.parse(source.snapshot).address,
        deliveryDetails: source.deliveryDetails ?? undefined,
        customerReferences: frozenOrder?.customerReferences ??
          salesOrderCustomerReferences.safeParse(order.customerReferences).data,
        relatedDocuments,
        shippingStatus: await readOrderTransport(tx, s, deliveryIds, lineIds),
        lines: positions.map(
          ({
            position,
            articleName,
            unitSnapshot,
            sourceOfferLineId,
            sourceDraftLineId,
            itemId,
            articleId,
            setVersionId: _setVersionId,
            setSnapshot: _setSnapshot,
            ...line
          }) => {
            const frozen = salesQuantitySnapshot.safeParse(unitSnapshot).data;
            const quantity = normalizeSalesQuantity(line.quantity);
            const currentUnit = frozen && frozen.baseQuantity !== null
              ? {
                  ...frozen,
                  baseQuantity: salesQuantityToBaseUnits(
                    quantity, frozen.numerator, frozen.denominator,
                  ),
                }
              : frozen;
            return {
              ...line,
              ...(position >= 0 ? { position: position + 1 } : {}),
              articleName: articleName ?? undefined,
              articleNumber: articleNumber({ articleId, itemId }),
              ...(sourceOfferLineId && { sourceOfferLineId }),
              ...(sourceDraftLineId && { sourceDraftLineId }),
              ...(itemId && { itemId }),
              ...(articleId && { articleId }),
              ...((freightLineId && sourceDraftLineId === freightLineId) || freightGroups.has(sourceDraftLineId ?? sourceOfferLineId ?? "") ? { shippingCharge: true as const } : {}),
              quantity,
              reserved: normalizeSalesQuantity(line.reserved),
              delivered: normalizeSalesQuantity(line.delivered),
              performed: proofEligible.get(line.id)
                ? normalizeSalesQuantity(line.performed)
                : undefined,
              serviceEligible: Boolean(proofEligible.get(line.id)) || undefined,
              requiresServiceProof: proofOnly.has(line.id) || undefined,
              canceled: normalizeSalesQuantity(line.canceled),
              unitSnapshot: currentUnit,
              outstanding: orderOutstanding(line),
            };
          },
        ),
      };
    }
    case "delivery": {
      const delivery = found(
        await tx.financeDelivery.findFirst({
          where,
          select: {
            ...identity,
            orderId: true,
            deliveredOn: true,
            orderRevision: true,
            destination: true,
            shippingMethod: true,
            directFulfillment: true,
            lines: true,
          },
        }),
      );
      const recordedSources = (
        await readDeliverySourceGroups(tx, s, [{ id }])
      ).get(id);
      const sourceIds = [
        ...new Set([
          delivery.orderId,
          ...(recordedSources ?? []).map(({ orderId }) => orderId),
        ]),
      ];
      const orders = await tx.financeSaleOrder.findMany({
        where: { ...tenant, id: { in: sourceIds } },
        select: { id: true, externalKey: true, noChargeReplacement: true, ...orderSourceSelect },
      });
      const order = found(
        orders.find(({ id }) => id === delivery.orderId) ?? null,
      );
      const contexts = await Promise.all(
        orders.map(async (order) => {
          const linked = recordedSources?.find(
            ({ orderId }) => orderId === order.id,
          );
          const revision = linked
            ? linked.orderRevision
            : delivery.orderRevision;
          const source = await orderSource(tx, s, order, revision);
          return {
            id: order.id,
            source,
            document: snapshot.parse(source.snapshot),
            reference: {
              kind: "order" as const,
              id: order.id,
              reference: linked?.orderReference ?? order.externalKey,
              ...(revision !== null && { revision: source.orderRevision }),
            },
          };
        }),
      );
      const byOrder = new Map(contexts.map((context) => [context.id, context]));
      const { source, document, reference } = found(
        byOrder.get(order.id) ?? null,
      );
      const shipping = document.documentAddresses?.shipping;
      const bookedLines = deliveryLines.parse(delivery.lines);
      const lines = bookedLines.flatMap((line) => {
        const orderId = deliveryPositionOrderId(
          line,
          delivery,
          recordedSources,
        );
        return orderId ? [{ ...line, orderId }] : [];
      });
      const positions = await tx.financeSaleLine.findMany({
        where: {
          ...tenant,
          id: { in: lines.map((line) => line.lineId) },
          orderId: { in: sourceIds },
        },
        select: {
          id: true,
          orderId: true,
          unitNet: true,
          position: true,
          description: true,
          articleName: true,
          articleId: true,
          itemId: true,
          setVersionId: true,
          unitSnapshot: true,
        },
      });
      const articleNumber = await positionArticleNumbers(tx, s, positions);
      const byId = new Map(
        positions.map((position) => [position.id, position]),
      );
      const deliveredPositions = lines.flatMap((line) => {
        const position = byId.get(line.lineId);
        const context = byOrder.get(line.orderId);
        return position?.orderId === line.orderId && context
          ? [{ line, position, context }]
          : [];
      });
      // Like the invoice draft, price only booked quantities against their own sold lines.
      const netValue = deliveredPositions.length === bookedLines.length &&
        positions.length === bookedLines.length &&
        deliveredPositions.every(({ line, context }) =>
          context.document.currency === document.currency &&
          (line.orderRevision == null || line.orderRevision === context.reference.revision),
        )
        ? orderNet({
            currency: document.currency ?? null,
            draft: null,
            effectiveLines: deliveredPositions.map(({ line, position }) => ({
              unitNet: position.unitNet, quantity: String(line.quantity),
            })),
          })
        : null;
      // Preserve the booked destination, falling back to the pinned release for legacy deliveries.
      const deliveryDestination =
        delivery.destination === null
          ? document.destination
          : salesDeliveryDestination.safeParse(delivery.destination).data;
      const documents = [
        ...await deliveryInvoices(tx, s, id),
        ...await readSalesReturnReferences(tx, s, [id]),
      ];
      return {
        kind,
        id,
        reference: delivery.externalKey,
        netValue: netValue ?? undefined,
        customerName: document.recipient?.name,
        createdAt: delivery.createdAt.toISOString(),
        documentDate: delivery.deliveredOn.toISOString().slice(0, 10),
        deliveryKind: delivery.directFulfillment
          ? "direct"
          : deliveredPositions.some(
                ({ position }) => position.itemId || position.setVersionId,
              )
            ? "delivery"
            : "service",
        deliveryDestination,
        ...(orders.every(({ noChargeReplacement }) => noChargeReplacement) &&
          { noChargeReplacement: true as const }),
        ...(shipping ? { documentAddresses: { shipping } } : {}),
        draftAddress: source.offer
          ? undefined
          : order.noChargeReplacement
            ? directAddress.safeParse(source.snapshot).data?.address
            : directAddress.parse(source.snapshot).address,
        deliveryDetails: delivery.shippingMethod || source.deliveryDetails
          ? {
              deliveryTerms: source.deliveryDetails?.deliveryTerms ?? null,
              dispatchInstructions: source.deliveryDetails?.dispatchInstructions ?? null,
              ...(delivery.shippingMethod && {
                shippingMethod: salesShippingMethod.parse(delivery.shippingMethod),
              }),
            }
          : undefined,
        ...(documents.length && { relatedDocuments: documents }),
        source: reference,
        ...(recordedSources?.length && {
          sources: recordedSources.flatMap(({ orderId }) => {
            const context = byOrder.get(orderId);
            return context ? [context.reference] : [];
          }),
        }),
        lines: deliveredPositions.map(({ line, position, context }) => {
          const { quantity } = line;
          const basis = salesQuantitySnapshot.safeParse(
            position.unitSnapshot,
          ).data;
          const unitSnapshot = basis && {
            ...basis,
            baseQuantity:
              basis.baseQuantity === null
                ? null
                : salesQuantityToBaseUnits(
                    quantity,
                    basis.numerator,
                    basis.denominator,
                  ),
          };
          const sourceIndex = context.source.lineIds
            ? context.source.lineIds.indexOf(position.id)
            : position.position;
          const originalLine = context.document.lines[sourceIndex];
          return {
            id: position.id,
            ...(position.position >= 0 && { position: position.position + 1 }),
            description: position.description,
            articleName: position.articleName ?? undefined,
            articleNumber: articleNumber(position),
            quantity,
            unit:
              line.unit ??
              basis?.unitCode ??
              originalLine?.unitSnapshot?.unitCode ??
              originalLine?.unit ??
              (position.setVersionId ? "set" : undefined),
            unitSnapshot,
            ...(recordedSources?.length && { source: context.reference }),
          };
        }),
      };
    }
    case "confirmation": {
      const confirmation = await readOrderConfirmation(tx, s, id);
      const frozen = confirmation.snapshot;
      return {
        kind,
        id: confirmation.id,
        reference: confirmation.number,
        createdAt: confirmation.issuedAt,
        revision: confirmation.orderRevision,
        documentDate: confirmation.issuedAt.slice(0, 10),
        customerName: frozen.recipient.name,
        documentAddresses: frozen.documentAddresses,
        currency: frozen.currency,
        total: frozen.totals.gross,
        pdfAvailable: true,
        source: {
          kind: "order",
          id: frozen.orderId,
          reference: frozen.orderReference,
          revision: frozen.orderRevision,
        },
        lines: frozen.lines.map((line, index) => ({
          id: line.lineId,
          position: index + 1,
          description: line.description,
          articleName: line.articleName,
          quantity: line.quantity,
          unit: line.unitCode,
          unitSnapshot: line.unitSnapshot,
          unitNet: line.unitNet,
          taxBasisPoints: line.taxBasisPoints,
        })),
      };
    }
    case "invoice": {
      // Check for a retained PDF without loading its bytes into the JSON response.
      const [invoice] = await tx.$queryRaw<
        Array<{
          number: string;
          createdAt: Date;
          deliveryId: string | null;
          invoiceId: string | null;
          snapshot: unknown;
          pdfAvailable: boolean;
        }>
      >`
        SELECT number, "createdAt", "deliveryId", "invoiceId", snapshot, octet_length(pdf) > 0 AS "pdfAvailable"
        FROM "FinanceIssuedInvoice"
        WHERE "workspaceId" = ${s.workspaceId}::uuid AND "projectId" = ${s.projectId}::uuid AND id = ${id}::uuid
      `;
      if (!invoice) throw new DomainError("NOT_FOUND", 404);
      const [delivery, sourceRows, finding] = await Promise.all([
        invoice.deliveryId
          ? tx.financeDelivery.findFirst({
              where: { ...tenant, id: invoice.deliveryId },
              select: { id: true, externalKey: true },
            })
          : null,
        invoiceAllocations(tx, s, id),
        tx.salesInvoiceSourceFinding.findFirst({
          where: { ...tenant, invoiceId: id },
          select: { invoiceId: true },
        }),
      ]);
      const {
        issueDate,
        immediateSale,
        dueDate,
        installments,
        currency,
        total,
        recipient,
        discountUntil,
        paymentConditions,
        documentAddresses,
        crossBorderTax,
      } = snapshot.parse(invoice.snapshot);
      const discount = paymentConditions?.term?.discount;
      const allocations = sourceRows.map(({ allocation }) => allocation);
      const deliverySources = new Map<
        string,
        NonNullable<SalesRecord["invoiceDeliverySources"]>[number]
      >();
      for (const { allocation, deliveredOn } of sourceRows) {
        const { deliveryId, deliveryReference } = allocation;
        if (deliveryId && deliveryReference && deliveredOn)
          deliverySources.set(deliveryId, {
            deliveryId,
            deliveryReference,
            deliveredOn: deliveredOn.toISOString().slice(0, 10),
          });
      }
      const sourceState = finding
        ? "legacy_unverified"
        : allocations.length
          ? "verified"
          : invoice.deliveryId
            ? "legacy_unverified"
            : "unavailable";
      const advanceApplication = readIssuedInvoiceAdvance(invoice.snapshot);
      const settlements = await readIssuedInvoiceSettlements(
        tx,
        s,
        invoice.invoiceId ? [invoice.invoiceId] : [],
      );
      const settlement = salesInvoiceSettlement(
        settlements,
        invoice.invoiceId,
        total,
      );
      const accountingStatus = invoice.invoiceId
        ? "posted"
        : settlement.status === "not_required"
          ? "not_required"
          : "pending";
      const frozenLines = frozenInvoiceLines.parse(invoice.snapshot).lines;
      const billable = frozenLines.filter(
        ({ amount, tax }) => amount && tax && /[1-9]/u.test(amount + tax),
      );
      const financeHandoffAvailable = Boolean(
        accountingStatus === "pending" &&
        sourceState === "verified" &&
        currency &&
        Object.hasOwn(CURRENCY_DECIMALS, currency) &&
        issueDate &&
        dueDate &&
        billable.length &&
        (await canPostIssuedDocument(tx, s)),
      );
      const categoryNeeds = billable.flatMap(
        ({ description, lineId, positionId, categoryId }) => {
          const id = positionId ?? lineId;
          return id && !categoryId ? [{ id, description }] : [];
        },
      );
      return {
        kind,
        id,
        reference: invoice.number,
        customerName: recipient?.name,
        createdAt: invoice.createdAt.toISOString(),
        documentDate: issueDate,
        dueDate,
        installments,
        documentAddresses,
        earlyPaymentDiscount: discount
          ? { ...discount, until: discountUntil }
          : undefined,
        currency,
        total,
        ...(advanceApplication && { advanceApplication }),
        pdfAvailable: invoice.pdfAvailable,
        source: delivery
          ? {
              kind: "delivery",
              id: delivery.id,
              reference: delivery.externalKey,
            }
          : undefined,
        invoiceSourceState: sourceState,
        ...(crossBorderTax && { crossBorderTax }),
        invoiceImmediateSale:
          sourceState === "verified" ? immediateSale : undefined,
        invoiceDeliverySources:
          !finding && deliverySources.size >= 2 && deliverySources.size <= 25
            ? [...deliverySources.values()].sort(
                (left, right) =>
                  left.deliveredOn.localeCompare(right.deliveredOn) ||
                  left.deliveryReference.localeCompare(right.deliveryReference),
              )
            : undefined,
        invoiceAllocations: finding ? [] : allocations,
        accountingStatus,
        settlement,
        financeHandoffAvailable,
        invoiceFinanceCategoryNeeds: financeHandoffAvailable
          ? categoryNeeds
          : undefined,
        lines: frozenLines.map(
          (
            {
              positionId,
              lineId,
              unitCode,
              amount: _amount,
              tax: _tax,
              categoryId: _categoryId,
              ...line
            },
            index,
          ) => ({
            ...line,
            id: positionId ?? lineId,
            position: index + 1,
            unit: unitCode ?? line.unitSnapshot?.unitCode ?? line.unit,
          }),
        ),
      };
    }
  }
}
