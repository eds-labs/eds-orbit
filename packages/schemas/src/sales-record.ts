import { z } from "zod";
import {
  issuedInstallment,
  paymentTermSnapshot,
} from "./payment-conditions.ts";
import { salesDeliveryDetails } from "./sales-delivery-details.ts";
import { salesDocumentAddresses } from "./sales-document-addresses.ts";

export const salesRecordKind = z.enum([
  "offer",
  "order",
  "delivery",
  "invoice",
]);
export type SalesRecordKind = z.output<typeof salesRecordKind>;

export const salesRecordParams = z.object({
  id: z.uuid(),
  kind: salesRecordKind,
});

const line = z.object({
  description: z.string(),
  quantity: z.int().positive(),
  unitNet: z.string().optional(),
});

const earlyPaymentDiscount = paymentTermSnapshot.shape.discount
  .unwrap()
  .extend({
    until: z.iso.date().optional(),
  });

export const salesRecordView = z.object({
  ...salesRecordParams.shape,
  reference: z.string(),
  createdAt: z.iso.datetime(),
  state: z.enum(["accepted", "open", "closed"]).optional(),
  revision: z.int().positive().optional(),
  documentDate: z.iso.date().optional(),
  dueDate: z.iso.date().optional(),
  earlyPaymentDiscount: earlyPaymentDiscount.optional(),
  installments: z.array(issuedInstallment).min(2).max(12).optional(),
  documentAddresses: salesDocumentAddresses.optional(),
  deliveryDetails: salesDeliveryDetails.optional(),
  currency: z.string().optional(),
  total: z.string().optional(),
  pdfAvailable: z.boolean().optional(),
  source: salesRecordParams.extend({ reference: z.string() }).optional(),
  lines: z
    .array(
      line.extend({
        reserved: z.int().optional(),
        delivered: z.int().optional(),
        canceled: z.int().optional(),
        outstanding: z.int().optional(),
      }),
    )
    .max(100),
});

export type SalesRecord = z.output<typeof salesRecordView>;
