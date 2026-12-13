import { z } from "zod";
import { salesLineUnitCode, salesQuantityValue } from "./sales-line.ts";

const uuid = z.uuid().toLowerCase();
const revision = z.int().positive();

export const salesDocumentFlowParams = z.object({ id: uuid });
export const salesDocumentFlowQuery = z.strictObject({
  lineId: uuid.optional(),
});

export const salesDocumentFlowKind = z.enum([
  "offer",
  "order",
  "delivery",
  "invoice",
  "correction",
  "payment",
]);

const nodeKey = z.templateLiteral([salesDocumentFlowKind, ":", z.uuid()]);

export const salesDocumentFlowNode = z.object({
  kind: salesDocumentFlowKind,
  id: uuid,
  reference: z.string(),
  documentDate: z.iso.date().optional(),
  revision: revision.optional(),
  state: z.string().optional(),
  originalInvoiceId: uuid.optional(),
  paymentEntryId: uuid.optional(),
});

export const salesDocumentFlowPosition = z.object({
  orderId: uuid,
  orderLineId: uuid,
  fromLineId: uuid.optional(),
  toLineId: uuid.optional(),
  quantity: salesQuantityValue.optional(),
  unitCode: salesLineUnitCode.optional(),
  orderRevision: revision.optional(),
  sourceRevision: revision.optional(),
  targetRevision: revision.optional(),
  position: z.int().positive().optional(),
  description: z.string().optional(),
  allocationId: uuid.optional(),
});

export const salesDocumentFlowEdge = z.object({
  from: nodeKey,
  to: nodeKey,
  positions: z.array(salesDocumentFlowPosition).max(512),
});

export const salesDocumentFlowView = z.object({
  nodes: z.array(salesDocumentFlowNode).max(256),
  edges: z.array(salesDocumentFlowEdge).max(512),
  partial: z.boolean(),
  deliveryStatus: z.enum([
    "not_applicable",
    "not_delivered",
    "partially_delivered",
    "delivered",
  ]),
  lineId: uuid.optional(),
});

export type SalesDocumentFlowKind = z.output<typeof salesDocumentFlowKind>;
export type SalesDocumentFlowNode = z.output<typeof salesDocumentFlowNode>;
export type SalesDocumentFlowPosition = z.output<
  typeof salesDocumentFlowPosition
>;
export type SalesDocumentFlowEdge = z.output<typeof salesDocumentFlowEdge>;
export type SalesDocumentFlow = z.output<typeof salesDocumentFlowView>;
