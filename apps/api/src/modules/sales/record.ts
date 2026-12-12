import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  issuedInstallment,
  paymentTermSnapshot,
} from "../../../../../packages/schemas/src/payment-conditions.ts";
import type {
  SalesRecord,
  SalesRecordKind,
} from "../../../../../packages/schemas/src/sales-record.ts";
import { DomainError } from "../../shared.ts";
import { salesDocumentAddresses } from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import { salesOrderDraftSnapshot } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { readIssuedPaymentStates } from "../finance/contract.ts";
import { offerDeliveryDetails } from "./delivery-details.ts";
import { orderOutstanding } from "./service.ts";
import {
  salesLineQuantity,
  salesQuantitySnapshot,
} from "../../../../../packages/schemas/src/sales-line.ts";
import {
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
    installments: z
      .array(issuedInstallment)
      .min(2)
      .max(12)
      .optional()
      .catch(undefined),
    dueDate: z.iso.date().optional().catch(undefined),
    discountUntil: z.iso.date().optional().catch(undefined),
    documentAddresses: salesDocumentAddresses.optional().catch(undefined),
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
const deliveryLines = z
  .array(
    z.object({
      lineId: z.uuid(),
      quantity: salesLineQuantity,
    }),
  )
  .max(100)
  .catch([]);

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
      SELECT id, "externalKey", "createdAt", "deliveredOn"
      FROM "FinanceDelivery"
      WHERE "workspaceId" = ${s.workspaceId}::uuid
        AND "projectId" = ${s.projectId}::uuid
        AND "orderId" = ${orderId}::uuid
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
            status: true,
            offerId: true,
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
      const offerId = found(order.offerId);
      const offer = found(
        await tx.financeSaleOffer.findFirst({
          where: { ...tenant, id: offerId },
          select: {
            id: true,
            externalKey: true,
            snapshot: true,
            revision: true,
          },
        }),
      );
      const positions = await tx.financeSaleLine.findMany({
        where: { ...tenant, orderId: id },
        select: {
          id: true,
          position: true,
          sourceOfferLineId: true,
          articleName: true,
          description: true,
          quantity: true,
          unitNet: true,
          unitSnapshot: true,
          reserved: true,
          delivered: true,
          canceled: true,
        },
        orderBy: { position: "asc" },
        take: 100,
      });
      const { recipient, currency, paymentConditions, documentAddresses } =
        snapshot.parse(offer.snapshot);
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
        source: {
          kind: "offer",
          id: offer.id,
          reference: offer.externalKey,
          revision: offer.revision,
        },
        currency,
        earlyPaymentDiscount: paymentConditions?.term?.discount ?? undefined,
        documentAddresses,
        deliveryDetails:
          (await offerDeliveryDetails(tx, s, offer.id)) ?? undefined,
        relatedDocuments: await orderDocuments(tx, s, id),
        lines: positions.map(
          ({
            position,
            articleName,
            unitSnapshot,
            sourceOfferLineId,
            ...line
          }) => ({
            ...line,
            ...(position >= 0 ? { position: position + 1 } : {}),
            articleName: articleName ?? undefined,
            ...(sourceOfferLineId && { sourceOfferLineId }),
            quantity: normalizeSalesQuantity(line.quantity),
            reserved: normalizeSalesQuantity(line.reserved),
            delivered: normalizeSalesQuantity(line.delivered),
            canceled: normalizeSalesQuantity(line.canceled),
            unitSnapshot: salesQuantitySnapshot.safeParse(unitSnapshot).data,
            outstanding: orderOutstanding(line),
          }),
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
            lines: true,
          },
        }),
      );
      const order = found(
        await tx.financeSaleOrder.findFirst({
          where: { ...tenant, id: delivery.orderId },
          select: { id: true, externalKey: true, offerId: true },
        }),
      );
      const offerId = found(order.offerId);
      const offer = await tx.financeSaleOffer.findFirst({
        where: { ...tenant, id: offerId },
        select: { snapshot: true },
      });
      const shipping = snapshot.parse(offer?.snapshot).documentAddresses
        ?.shipping;
      const lines = deliveryLines.parse(delivery.lines);
      const positions = await tx.financeSaleLine.findMany({
        where: {
          ...tenant,
          orderId: order.id,
          id: { in: lines.map((line) => line.lineId) },
        },
        select: { id: true, description: true, unitSnapshot: true },
      });
      const byId = new Map(
        positions.map((position) => [position.id, position]),
      );
      return {
        kind,
        id,
        reference: delivery.externalKey,
        createdAt: delivery.createdAt.toISOString(),
        documentDate: delivery.deliveredOn.toISOString().slice(0, 10),
        ...(shipping ? { documentAddresses: { shipping } } : {}),
        deliveryDetails:
          (await offerDeliveryDetails(tx, s, offerId)) ?? undefined,
        source: { kind: "order", id: order.id, reference: order.externalKey },
        lines: lines.flatMap(({ lineId, quantity }) => {
          const position = byId.get(lineId);
          if (!position) return [];
          const snapshot = salesQuantitySnapshot.safeParse(
            position.unitSnapshot,
          ).data;
          const unitSnapshot = snapshot && {
            ...snapshot,
            baseQuantity:
              snapshot.baseQuantity === null
                ? null
                : salesQuantityToBaseUnits(
                    quantity,
                    snapshot.numerator,
                    snapshot.denominator,
                  ),
          };
          return [
            { description: position.description, quantity, unitSnapshot },
          ];
        }),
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
