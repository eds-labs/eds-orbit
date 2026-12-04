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
import { offerDeliveryDetails } from "./delivery-details.ts";
import { orderOutstanding } from "./service.ts";

const snapshotLine = z.object({
  description: z.string(),
  quantity: z.int().positive(),
  unitNet: z.string().optional(),
});
const snapshot = z
  .object({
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
      quantity: z.int().positive(),
    }),
  )
  .max(100)
  .catch([]);

function found<T>(row: T | null): T {
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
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
        lines,
      };
    }
    case "order": {
      const order = found(
        await tx.financeSaleOrder.findFirst({
          where,
          select: { ...identity, status: true, offerId: true },
        }),
      );
      const offer = found(
        await tx.financeSaleOffer.findFirst({
          where: { ...tenant, id: order.offerId },
          select: { id: true, externalKey: true, snapshot: true },
        }),
      );
      const positions = await tx.financeSaleLine.findMany({
        where: { ...tenant, orderId: id },
        select: {
          description: true,
          quantity: true,
          unitNet: true,
          reserved: true,
          delivered: true,
          canceled: true,
        },
        orderBy: { position: "asc" },
        take: 100,
      });
      const { currency, paymentConditions, documentAddresses } = snapshot.parse(
        offer.snapshot,
      );
      return {
        kind,
        id,
        reference: order.externalKey,
        createdAt: order.createdAt.toISOString(),
        state:
          order.status === "open" || order.status === "closed"
            ? order.status
            : undefined,
        source: { kind: "offer", id: offer.id, reference: offer.externalKey },
        currency,
        earlyPaymentDiscount: paymentConditions?.term?.discount ?? undefined,
        documentAddresses,
        deliveryDetails:
          (await offerDeliveryDetails(tx, s, offer.id)) ?? undefined,
        lines: positions.map((line) => ({
          ...line,
          outstanding: orderOutstanding(line),
        })),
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
      const offer = await tx.financeSaleOffer.findFirst({
        where: { ...tenant, id: order.offerId },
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
        select: { id: true, description: true },
      });
      const descriptions = new Map(
        positions.map((position) => [position.id, position.description]),
      );
      return {
        kind,
        id,
        reference: delivery.externalKey,
        createdAt: delivery.createdAt.toISOString(),
        documentDate: delivery.deliveredOn.toISOString().slice(0, 10),
        ...(shipping ? { documentAddresses: { shipping } } : {}),
        deliveryDetails:
          (await offerDeliveryDetails(tx, s, order.offerId)) ?? undefined,
        source: { kind: "order", id: order.id, reference: order.externalKey },
        lines: lines.flatMap(({ lineId, quantity }) => {
          const description = descriptions.get(lineId);
          return description === undefined ? [] : [{ description, quantity }];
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
