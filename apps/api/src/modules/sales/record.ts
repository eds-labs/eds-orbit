import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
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
import { DomainError } from "../../shared.ts";
import { salesDocumentAddresses } from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import {
  salesOrderDraftAddress,
  salesOrderDraftSnapshot,
} from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { readIssuedPaymentStates } from "../finance/contract.ts";
import { offerDeliveryDetails } from "./delivery-details.ts";
import { orderOutstanding } from "./service.ts";
import {
  deliveryPositionOrderId,
  readDeliverySourceGroups,
  recordedDeliveryPositions,
} from "./delivery-sources.ts";
import { orderSource } from "./operations-context.ts";
import { readOrderConfirmation } from "./order-confirmations.ts";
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
  releaseCompanyId: true,
  releaseVersion: true,
} as const;
const deliveryLines = recordedDeliveryPositions.max(100).catch([]);

function found<T>(row: T | null): T {
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

type OrderDocument = NonNullable<SalesRecord["relatedDocuments"]>[number];

/** Project only references within the selected order, without reading PDFs. */
async function orderDocuments(
  tx: DbTx,
  s: Scope,
  orderId: string,
): Promise<OrderDocument[]> {
  const rows = await tx.$queryRaw<
    Array<{
      kind: OrderDocument["kind"];
      id: string;
      reference: string;
      documentDate: string | null;
      financeId: string | null;
    }>
  >`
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
           to_char("deliveredOn", 'YYYY-MM-DD') AS "documentDate", NULL::uuid AS "financeId"
    FROM deliveries
    UNION ALL
    SELECT 'invoice', issued.id, issued.number, issued."createdAt",
           issued.snapshot->>'issueDate', issued."invoiceId"
    FROM deliveries
    JOIN "FinanceIssuedInvoice" issued ON issued."deliveryId" = deliveries.id
      AND issued."workspaceId" = ${s.workspaceId}::uuid
      AND issued."projectId" = ${s.projectId}::uuid
    ORDER BY "createdAt" DESC, kind, id
  `;
  const financeIds = rows.flatMap(({ financeId }) =>
    financeId ? [financeId] : [],
  );
  const settlement = financeIds.length
    ? await readIssuedPaymentStates(tx, s, financeIds)
    : null;
  const date = z.iso.date();
  return rows.map(({ kind, id, reference, documentDate, financeId }) => ({
    kind,
    id,
    reference,
    documentDate: date.safeParse(documentDate).data,
    paymentStatus: financeId ? settlement?.get(financeId) : undefined,
  }));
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
      return {
        kind,
        id,
        reference: row.externalKey,
        createdAt: row.createdAt.toISOString(),
        revision: row.revision,
        ...(row.acceptedAt && { state: "accepted" }),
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
            ...orderSourceSelect,
            releasedAt: true,
            directFulfillment: true,
            version: true,
            draftSnapshot: true,
          },
        }),
      );
      if (order.status === "draft" && !order.offerId) {
        const draft = salesOrderDraftSnapshot.safeParse(order.draftSnapshot);
        if (!draft.success)
          throw new DomainError("SALES_ORDER_DRAFT_INVALID", 409);
        const { customerName, address, currency, lines } = draft.data;
        return {
          kind,
          id,
          reference: order.externalKey,
          createdAt: order.createdAt.toISOString(),
          state: "draft",
          revision: order.version,
          customerName,
          draftAddress: address,
          promisedDeliveryOn: draft.data.promisedDeliveryOn ?? undefined,
          currency,
          lines: lines.map((line, index) => ({
            id: line.id,
            position: index + 1,
            description: line.description,
            articleName: line.articleName ?? undefined,
            quantity: line.quantity,
            unit: line.unit,
            unitSnapshot: line.unitSnapshot,
            unitNet: line.effectiveUnitNet ?? line.unitNet,
            taxBasisPoints: line.taxBasisPoints,
          })),
        };
      }
      const source = await orderSource(tx, s, order);
      const releaseRevision = source.orderRevision;
      const confirmation = await tx.salesOrderConfirmation.findFirst({
        where: { ...tenant, orderId: id, orderRevision: releaseRevision },
        select: { id: true },
      });
      const positions = await tx.financeSaleLine.findMany({
        where: { ...tenant, orderId: id },
        select: {
          id: true,
          position: true,
          sourceOfferLineId: true,
          sourceDraftLineId: true,
          itemId: true,
          setVersionId: true,
          articleName: true,
          description: true,
          quantity: true,
          unitNet: true,
          taxBasisPoints: true,
          unitSnapshot: true,
          reserved: true,
          delivered: true,
          canceled: true,
        },
        orderBy: { position: "asc" },
        take: 100,
      });
      const { recipient, currency, paymentConditions, documentAddresses, promisedDeliveryOn } =
        snapshot.parse(source.snapshot);
      return {
        kind,
        id,
        reference: order.externalKey,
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
        orderVersion: order.version,
        promisedDeliveryOn,
        reservationAvailable: !order.directFulfillment &&
          positions.some((line) => line.itemId !== null || line.setVersionId !== null),
        orderChangeAvailable:
          order.status === "open" && !order.directFulfillment &&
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
        draftAddress: source.offer
          ? undefined
          : directAddress.parse(source.snapshot).address,
        deliveryDetails: source.deliveryDetails ?? undefined,
        relatedDocuments: await orderDocuments(tx, s, id),
        lines: positions.map(
          ({
            position,
            articleName,
            unitSnapshot,
            sourceOfferLineId,
            sourceDraftLineId,
            itemId: _itemId,
            setVersionId: _setVersionId,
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
              ...(sourceOfferLineId && { sourceOfferLineId }),
              ...(sourceDraftLineId && { sourceDraftLineId }),
              quantity,
              reserved: normalizeSalesQuantity(line.reserved),
              delivered: normalizeSalesQuantity(line.delivered),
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
        select: { id: true, externalKey: true, ...orderSourceSelect },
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
      const lines = deliveryLines.parse(delivery.lines).flatMap((line) => {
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
          position: true,
          description: true,
          articleName: true,
          itemId: true,
          setVersionId: true,
          unitSnapshot: true,
        },
      });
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
      // Preserve the booked destination, falling back to the pinned release for legacy deliveries.
      const deliveryDestination =
        delivery.destination === null
          ? document.destination
          : salesDeliveryDestination.safeParse(delivery.destination).data;
      return {
        kind,
        id,
        reference: delivery.externalKey,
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
        ...(shipping ? { documentAddresses: { shipping } } : {}),
        draftAddress: source.offer
          ? undefined
          : directAddress.parse(source.snapshot).address,
        deliveryDetails: source.deliveryDetails ?? undefined,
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
          deliveryId: string;
          snapshot: unknown;
          pdfAvailable: boolean;
        }>
      >`
        SELECT number, "createdAt", "deliveryId", snapshot, octet_length(pdf) > 0 AS "pdfAvailable"
        FROM "FinanceIssuedInvoice"
        WHERE "workspaceId" = ${s.workspaceId}::uuid AND "projectId" = ${s.projectId}::uuid AND id = ${id}::uuid
      `;
      if (!invoice) throw new DomainError("NOT_FOUND", 404);
      const delivery = found(
        await tx.financeDelivery.findFirst({
          where: { ...tenant, id: invoice.deliveryId },
          select: { id: true, externalKey: true },
        }),
      );
      const {
        issueDate,
        dueDate,
        installments,
        currency,
        total,
        lines,
        discountUntil,
        paymentConditions,
        documentAddresses,
      } = snapshot.parse(invoice.snapshot);
      const discount = paymentConditions?.term?.discount;
      return {
        kind,
        id,
        reference: invoice.number,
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
        pdfAvailable: invoice.pdfAvailable,
        source: {
          kind: "delivery",
          id: delivery.id,
          reference: delivery.externalKey,
        },
        lines,
      };
    }
  }
}
