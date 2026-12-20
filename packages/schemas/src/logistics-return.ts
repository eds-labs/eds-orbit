import { z } from "zod";
import { customerReplacementContext } from "./customer-return-replacement.ts";
import { returnInput } from "./customer-shipping.ts";

const uuid = z.uuid().toLowerCase();
const text = z.string();
const quantity = z.int().positive().max(1_000_000);
const remaining = z.int().nonnegative().max(1_000_000);

export const logisticsReturnState = z.enum([
  "requested",
  "partially_received",
  "received",
]);
export const logisticsReturnHandling = z.enum([
  "inspect",
  "replacement_requested",
  "credit_requested",
]);
const returnMode = z.enum(["legacy", "position"]);
const receiptSelection = z.strictObject({ lineId: uuid, quantity });
const claimSelection = receiptSelection.extend({
  reason: returnInput.shape.reason,
  handling: logisticsReturnHandling,
});
const uniqueLines = (lines: readonly { lineId: string }[]) =>
  new Set(lines.map(({ lineId }) => lineId)).size === lines.length;

export const logisticsReturnCreateInput = returnInput.extend({
  originShipmentId: uuid,
  labelMode: z.enum(["manual", "fixture"]).optional(),
  lines: z.array(claimSelection).min(1).max(100).refine(uniqueLines),
});
export const logisticsReturnReceiptInput = z.strictObject({
  requestId: uuid,
  confirmed: z.literal(true),
  lines: z.array(receiptSelection).min(1).max(100).refine(uniqueLines),
});

export const logisticsReturnContext = z.strictObject({
  originShipmentId: uuid,
  shipmentReference: text,
  lines: z.array(
    z.strictObject({
      lineId: uuid,
      description: text,
      unitCode: text.nullable(),
      shippedQuantity: quantity,
      claimedQuantity: remaining,
      availableQuantity: remaining,
    }),
  ),
});

export const logisticsReturnListSortKeys = [
  "reference",
  "state",
  "createdAt",
] as const;
export const logisticsReturnListQuery = z.strictObject({
  q: z.string().trim().max(120).optional(),
  state: logisticsReturnState.optional(),
  sortBy: z.enum(logisticsReturnListSortKeys).default("createdAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const logisticsReturnListItem = z.strictObject({
  id: uuid,
  originShipmentId: uuid,
  shipmentId: uuid,
  reference: text,
  shipmentReference: text,
  state: logisticsReturnState,
  mode: returnMode,
  createdAt: z.iso.datetime(),
  receivedAt: z.iso.datetime().nullable(),
});
export const logisticsReturnListView = z.strictObject({
  items: z.array(logisticsReturnListItem),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
});
export const logisticsReturnList = logisticsReturnListView;

export const logisticsReturnReceipt = z.strictObject({
  id: uuid,
  returnCaseId: uuid,
  receivedAt: z.iso.datetime(),
  lines: z.array(receiptSelection).min(1).max(100),
});
export const logisticsReturnInspectionResult = z.enum(["good", "defective"]);
export const logisticsReturnDispositionDecision = z.enum([
  "restock",
  "keep_blocked",
  "dispose",
]);

const dispositionLine = z.strictObject({
  receiptId: uuid,
  lineId: uuid,
  quantity,
  result: logisticsReturnInspectionResult,
  decision: logisticsReturnDispositionDecision,
  reason: returnInput.shape.reason,
});
export const logisticsReturnDispositionInput = z.strictObject({
  requestId: uuid,
  confirmed: z.literal(true),
  lines: z
    .array(dispositionLine)
    .min(1)
    .max(100)
    .refine((lines) =>
      lines.every(
        ({ result, decision }) => result === "good" || decision !== "restock",
      ),
    ),
});

export const logisticsReturnDisposition = z.strictObject({
  id: uuid,
  returnCaseId: uuid,
  decidedAt: z.iso.datetime(),
  lines: z.array(dispositionLine).min(1).max(100),
});

export const logisticsReturnInspection = z.strictObject({
  canBook: z.boolean(),
  lines: z.array(
    z.strictObject({
      receiptId: uuid,
      lineId: uuid,
      quantity,
      decidedQuantity: remaining,
      availableQuantity: remaining,
    }),
  ),
  dispositions: z.array(logisticsReturnDisposition),
});

export const logisticsReturnDetail = logisticsReturnListItem.extend({
  reason: text,
  customerMessage: text,
  lines: z.array(
    z.strictObject({
      lineId: uuid,
      description: text,
      unitCode: text.nullable(),
      shippedQuantity: quantity,
      requestedQuantity: quantity,
      receivedQuantity: remaining,
      reason: text,
      handling: logisticsReturnHandling.nullable(),
    }),
  ),
  receipts: z.array(logisticsReturnReceipt),
  inspection: logisticsReturnInspection.optional(),
  replacement: customerReplacementContext.optional(),
});

export type LogisticsReturnContext = z.output<typeof logisticsReturnContext>;
export type LogisticsReturnCreateInput = z.output<
  typeof logisticsReturnCreateInput
>;
export type LogisticsReturnReceiptInput = z.output<
  typeof logisticsReturnReceiptInput
>;
export type LogisticsReturnListItem = z.output<typeof logisticsReturnListItem>;
export type LogisticsReturnListQuery = z.output<
  typeof logisticsReturnListQuery
>;
export type LogisticsReturnList = z.output<typeof logisticsReturnListView>;
export type LogisticsReturnDetail = z.output<typeof logisticsReturnDetail>;
export type LogisticsReturnReceipt = z.output<typeof logisticsReturnReceipt>;
export type LogisticsReturnDispositionInput = z.output<
  typeof logisticsReturnDispositionInput
>;
export type LogisticsReturnDisposition = z.output<
  typeof logisticsReturnDisposition
>;
export type LogisticsReturnInspection = z.output<
  typeof logisticsReturnInspection
>;
