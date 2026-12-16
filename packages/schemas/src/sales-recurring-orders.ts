import { z } from "zod";
import {
  salesCurrencies,
  salesLineMoneyInput,
  salesLineTotalsView,
  salesLineUnit,
} from "./sales-line.ts";
import { salesProcessKind } from "./sales-process-profiles.ts";

const uuid = z.uuid().toLowerCase();
const day = z.iso.date().refine((value) => /^[1-9]/u.test(value));
const version = z.int().positive().max(2_147_483_647);
const title = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\x00-\x1f\x7f]+$/u);

export const salesRecurringStatus = z.enum(["active", "paused", "withdrawn"]);
export const salesRecurringMonth = z
  .string()
  .regex(/^[1-9][0-9]{3}-(?:0[1-9]|1[0-2])$/u);

export const salesRecurringProjectParams = z.strictObject({ projectId: uuid });
export const salesRecurringTemplateParams = salesRecurringProjectParams.extend({
  id: uuid,
});

export const salesRecurringSaveInput = z.strictObject({
  id: uuid,
  expectedVersion: z.int().nonnegative().max(2_147_483_647),
  title,
  sourceDraftId: uuid,
  sourceDraftVersion: version,
  startsOn: day,
  endsOn: day,
  confirmed: z.literal(true),
});

export const salesRecurringStateInput = z.strictObject({
  expectedVersion: version,
  status: salesRecurringStatus,
});

export const salesRecurringPreviewInput = z.strictObject({
  expectedVersion: version,
  period: salesRecurringMonth,
});

const hash = z.string().regex(/^[0-9a-f]{64}$/u);

export const salesRecurringConfirmInput = salesRecurringPreviewInput.extend({
  approvalHash: hash,
  confirmed: z.literal(true),
});

export const salesRecurringPeriod = z.strictObject({
  period: salesRecurringMonth,
  templateVersion: version,
  orderId: uuid,
  createdAt: z.iso.datetime(),
  mode: z.enum(["schedule", "backfill"]),
});

export const salesRecurringTemplate = z.strictObject({
  id: uuid,
  version,
  title,
  sourceDraftId: uuid,
  sourceDraftVersion: version,
  startsOn: day,
  endsOn: day,
  status: salesRecurringStatus,
  customerName: z.string().min(1),
  currency: salesCurrencies,
  processKind: salesProcessKind,
  approvedBy: z.string().min(1),
  approvedAt: z.iso.datetime(),
  periods: z.array(salesRecurringPeriod),
});

export const salesRecurringPreview = z.strictObject({
  templateId: uuid,
  templateVersion: version,
  period: salesRecurringMonth,
  scheduledAt: z.iso.datetime(),
  customerName: z.string().min(1),
  title,
  approvalHash: hash,
  currency: salesCurrencies,
  lines: salesLineMoneyInput
    .extend({
      id: uuid,
      description: z.string().min(1).max(500),
      unit: salesLineUnit,
    })
    .array()
    .min(1)
    .max(100),
  totals: salesLineTotalsView.shape.totals,
  existing: salesRecurringPeriod.optional(),
});

export const salesRecurringList = z.strictObject({
  active: z.boolean(),
  items: z.array(salesRecurringTemplate),
});

export type SalesRecurringSaveInput = z.output<typeof salesRecurringSaveInput>;
export type SalesRecurringStateInput = z.output<
  typeof salesRecurringStateInput
>;
export type SalesRecurringPreviewInput = z.output<
  typeof salesRecurringPreviewInput
>;
export type SalesRecurringConfirmInput = z.output<
  typeof salesRecurringConfirmInput
>;
export type SalesRecurringPeriod = z.output<typeof salesRecurringPeriod>;
export type SalesRecurringTemplate = z.output<typeof salesRecurringTemplate>;
export type SalesRecurringPreview = z.output<typeof salesRecurringPreview>;
export type SalesRecurringList = z.output<typeof salesRecurringList>;
