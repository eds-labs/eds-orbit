import { z } from "zod";

export const crossBorderTreatment = z.enum(["intra_community", "export"]);
export const crossBorderInvoiceTreatment = z.object({
  treatment: crossBorderTreatment,
  destinationCountry: z.string().regex(/^[A-Z]{2}$/u),
});
export const crossBorderInvoiceStatus = z.strictObject({
  treatment: crossBorderTreatment,
  mayRecordEvidence: z.boolean(),
  onlineVatCheck: z.boolean(),
  deliveries: z
    .array(
      z.strictObject({
        id: z.uuid(),
        reference: z.string(),
        deliveredOn: z.iso.date(),
        invoiceBy: z.iso.date().optional(),
        transportConfirmed: z.boolean(),
        vatStatus: z.enum([
          "not_required",
          "missing",
          "valid",
          "invalid",
          "unavailable",
        ]),
        transportEvidenceId: z.uuid().optional(),
        vatEvidenceId: z.uuid().optional(),
      }),
    )
    .min(1)
    .max(100),
});

export const crossBorderEvidenceInput = z.strictObject({
  kind: z.enum(["transport", "vat_official"]),
  confirmed: z.literal(true),
  reference: z.string().trim().min(1).max(120),
  filename: z.string().trim().min(1).max(200),
  pdfBase64: z.base64().min(8).max(5_600_000),
});

export const crossBorderVatInput = z.strictObject({
  issuerReleaseId: z.uuid().toLowerCase(),
});
export const crossBorderEvidenceResult = z.strictObject({
  id: z.uuid(),
  status: z.enum(["recorded", "valid", "invalid", "unavailable"]),
});
export type CrossBorderInvoiceStatus = z.output<
  typeof crossBorderInvoiceStatus
>;
