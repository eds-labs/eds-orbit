import { z } from "zod";

export const financePartnerHistoryKind = z.enum([
  "open_item",
  "document",
  "payment",
]);

const date = z.iso.date();
const id = z.uuid();
const currency = z.string().regex(/^[A-Z]{3,4}$/);
const micros = z.string().regex(/^-?\d+$/);

export const financePartnerHistoryQuery = z
  .strictObject({
    kind: financePartnerHistoryKind,
    limit: z.coerce.number().int().min(1).max(100).default(25),
    from: date.optional(),
    through: date.optional(),
    afterDate: date.optional(),
    afterId: id.optional(),
  })
  .refine(({ afterDate, afterId }) => Boolean(afterDate) === Boolean(afterId))
  .refine(({ from, through }) => !from || !through || from <= through);

const cursor = z.strictObject({ date, id });
const documentRow = cursor.extend({
  kind: z.literal("document"),
  dueDate: date.nullable(),
  number: z.string().nullable(),
  documentKind: z.enum(["invoice", "credit_note", "receipt"]),
  direction: z.enum(["receivable", "payable"]),
  status: z.enum(["open", "partially_paid", "paid", "void"]),
  currency,
  totalMicros: micros,
  openAmountMicros: micros.nullable(),
  creditedInvoiceId: id.nullable(),
});

const allocationRow = cursor.extend({
  kind: z.literal("payment"),
  direction: z.enum(["incoming", "outgoing"]),
  status: z.enum(["posted", "void"]),
  currency,
  amountMicros: micros,
  invoiceId: id,
  invoiceNumber: z.string().nullable(),
});

export const financePartnerHistoryView = z.strictObject({
  asOf: z.iso.datetime(),
  items: z
    .array(z.discriminatedUnion("kind", [documentRow, allocationRow]))
    .max(100),
  next: cursor.nullable(),
});

export type FinancePartnerHistoryKind = z.output<
  typeof financePartnerHistoryKind
>;
export type FinancePartnerHistory = z.output<typeof financePartnerHistoryView>;
