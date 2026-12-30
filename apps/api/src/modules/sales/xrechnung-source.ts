import { z } from "zod";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { salesQuantityDecimal } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import { salesLineQuantity } from "../../../../../packages/schemas/src/sales-line.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesXRechnungIssueData,
  salesXRechnungProfile,
} from "../../../../../packages/schemas/src/sales-xrechnung.ts";
import { DomainError } from "../../shared.ts";
import { formatMicros } from "../finance/contract.ts";
import type { XRechnungDocument } from "./xrechnung-xml.ts";

export function xrechnungPilotEnabled(scope: Pick<Scope, "projectId">) {
  const config = loadConfig();
  return (
    config.EXECUTION_MODE === "test" &&
    config.ENABLE_EXTERNAL_WRITES === "false" &&
    config.ORBIT_XRECHNUNG_PILOT_PROJECT_ID === scope.projectId
  );
}

const text = z.string().trim().min(1);
const money = z.string().regex(/^[0-9]{1,14}\.[0-9]{2}$/u);
const approvedUnit = z.enum(["piece", "C62"]);
const pilotTaxBasisPoints = z.literal([700, 1900]);
const address = z.object({
  street: text,
  houseNumber: text.nullish(),
  extra: text.nullish(),
  postalCode: z
    .string()
    .trim()
    .regex(/^[0-9]{5}$/u),
  city: text,
});

export const frozenXRechnungSource = z.object({
  xrechnung: salesXRechnungIssueData.extend({
    profile: z.literal(salesXRechnungProfile),
  }),
  businessType: z.literal("B2B"),
  currency: z.literal("EUR"),
  issuer: z.object({
    legalName: text,
    vatId: z
      .string()
      .trim()
      .regex(/^DE\s?[0-9]{9}$/u),
    address: address.extend({ country: z.literal("DE") }),
  }),
  documentAddresses: z.object({
    billing: address.extend({ name: text, countryCode: z.literal("DE") }),
  }),
  deliveryId: z.uuid(),
  deliveredOn: z.iso.date(),
  issueDate: z.iso.date(),
  dueDate: z.iso.date(),
  advanceApplication: z.undefined().optional(),
  installments: z.undefined().optional(),
  paymentConditions: z
    .object({
      term: z.object({ discount: z.undefined().nullish() }).nullish(),
    })
    .nullish(),
  lines: z
    .array(
      z.object({
        positionId: z.uuid(),
        description: text,
        quantity: salesLineQuantity,
        unitCode: approvedUnit,
        unitNet: money,
        amount: money,
        tax: money,
        taxBasisPoints: pilotTaxBasisPoints,
        discountBasisPoints: z.union([z.literal(0), z.null()]).optional(),
      }),
    )
    .min(1)
    .max(100),
  totals: z.object({ net: money, tax: money, gross: money }),
});

const correctionLine = z.object({
  positionId: z.uuid(),
  description: text,
  quantity: salesLineQuantity,
  unitCode: approvedUnit,
  netMicros: z.string().regex(/^[0-9]{1,20}$/u),
  taxMicros: z.string().regex(/^[0-9]{1,20}$/u),
  taxBasisPoints: pilotTaxBasisPoints,
});
export const xrechnungCorrectionLines = z.array(correctionLine).min(1).max(100);

type InvoiceSource = z.output<typeof frozenXRechnungSource>;
type Correction = {
  number: string;
  issueDate: Date;
  reason: string;
  lines: z.output<typeof xrechnungCorrectionLines>;
  netMicros: bigint;
  taxMicros: bigint;
};

function streetLine(value: z.output<typeof address>) {
  return [value.street, value.houseNumber, value.extra]
    .filter(Boolean)
    .join(" ");
}

export function xrechnungDocument(
  invoice: InvoiceSource,
  invoiceNumber: string,
  correction?: Correction,
): XRechnungDocument {
  const { xrechnung, issuer, documentAddresses, totals } = invoice;
  const billing = documentAddresses.billing;
  const usesReducedRate = invoice.lines.some(({ taxBasisPoints }) => taxBasisPoints === 700);
  const invoiceLines = invoice.lines.map((line) => ({
    id: line.positionId,
    description: line.description,
    quantity: salesQuantityDecimal(line.quantity),
    unitCode: "C62",
    unitNet: line.unitNet,
    net: line.amount,
    ...(usesReducedRate && { tax: line.tax, taxBasisPoints: line.taxBasisPoints }),
  }));
  const common = {
    buyerReference: xrechnung.buyerReference,
    issuer: {
      name: issuer.legalName,
      street: streetLine(issuer.address),
      postalCode: issuer.address.postalCode,
      city: issuer.address.city,
      email: xrechnung.issuerEmail,
      vatId: issuer.vatId.replace(/\s/u, ""),
      contactName: xrechnung.issuerContactName,
      contactPhone: xrechnung.issuerContactPhone,
    },
    buyer: {
      name: billing.name,
      street: streetLine(billing),
      postalCode: billing.postalCode,
      city: billing.city,
      email: xrechnung.buyerEmail,
    },
    deliveredOn: invoice.deliveredOn,
  };
  if (!correction)
    return {
      ...common,
      kind: "invoice",
      number: invoiceNumber,
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate,
      paymentIban: xrechnung.paymentIban,
      lines: invoiceLines,
      totals,
    };
  const lines = correction.lines.map((line) => {
    const original = invoiceLines.find(({ id }) => id === line.positionId);
    if (!original || (original.taxBasisPoints ?? 1900) !== line.taxBasisPoints)
      throw new DomainError("SALES_XRECHNUNG_SOURCE_INELIGIBLE", 409);
    return {
      ...original,
      description: line.description,
      quantity: salesQuantityDecimal(line.quantity),
      net: formatMicros(BigInt(line.netMicros), "EUR"),
      ...(usesReducedRate && { tax: formatMicros(BigInt(line.taxMicros), "EUR") }),
    };
  });
  return {
    ...common,
    kind: "correction",
    number: correction.number,
    issueDate: correction.issueDate.toISOString().slice(0, 10),
    original: { number: invoiceNumber, issueDate: invoice.issueDate },
    reason: correction.reason,
    lines,
    totals: {
      net: formatMicros(correction.netMicros, "EUR"),
      tax: formatMicros(correction.taxMicros, "EUR"),
      gross: formatMicros(correction.netMicros + correction.taxMicros, "EUR"),
    },
  };
}
