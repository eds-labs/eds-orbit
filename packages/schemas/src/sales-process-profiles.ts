import { salesOrderCustomerReferences } from "./sales-order-customer-references.ts";
import { z } from "zod";

export const salesProcessKind = z.enum([
  "b2b",
  "prepayment",
  "service",
  "direct_sale",
]);
export const SALES_PROCESS_PREPAYMENT_REQUIRED = "357.00";
export const salesProcessSource = z.enum([
  "project_default",
  "native_default",
  "explicit",
]);
const configurationVersion = z.int().min(0).max(2_147_483_647);
const orderVersion = z.int().positive().max(2_147_483_647);
const label = z.string().trim().min(1).max(80);
const approvalHash = z.string().regex(/^[0-9a-f]{64}$/u);

export const salesProcessSettingsProfile = z.strictObject({
  kind: salesProcessKind,
  label,
  enabled: z.boolean(),
});

export const salesProcessSettingsView = z.strictObject({
  version: configurationVersion,
  defaultKind: salesProcessKind,
  profiles: z
    .array(salesProcessSettingsProfile.extend({ available: z.boolean() }))
    .length(4),
  canManage: z.boolean(),
});

export const salesProcessSettingsInput = z
  .strictObject({
    expectedVersion: configurationVersion,
    defaultKind: salesProcessKind,
    profiles: z.array(salesProcessSettingsProfile).length(4),
  })
  .superRefine(({ defaultKind, profiles }, context) => {
    if (new Set(profiles.map(({ kind }) => kind)).size !== 4)
      context.addIssue({
        code: "custom",
        path: ["profiles"],
        message: "Duplicate process profile",
      });
    if (!profiles.some(({ kind, enabled }) => kind === defaultKind && enabled))
      context.addIssue({
        code: "custom",
        path: ["defaultKind"],
        message: "Default process profile must be enabled",
      });
  });

export const salesOrderProcessProfile = z.strictObject({
  kind: salesProcessKind,
  label,
  configurationVersion,
  source: salesProcessSource,
  canChange: z.boolean(),
  advanceRequired: z.literal(SALES_PROCESS_PREPAYMENT_REQUIRED).optional(),
});

export const salesOfferProcessOrderInput = z.object({
  customerReferences: salesOrderCustomerReferences.optional(),
  processProfileKind: salesProcessKind.optional(),
  confirmed: z.literal(true).optional(),
});

export const salesProcessChangeInput = z.strictObject({
  expectedVersion: orderVersion,
  kind: salesProcessKind,
});

export const salesProcessChangePreview = z.strictObject({
  expectedVersion: orderVersion,
  target: salesOrderProcessProfile,
  approvalHash,
});

export const salesProcessChangeApplyInput = salesProcessChangeInput.extend({
  approvalHash,
  confirmed: z.literal(true),
});

export type SalesProcessKind = z.output<typeof salesProcessKind>;
export type SalesProcessSource = z.output<typeof salesProcessSource>;
export type SalesProcessSettingsProfile = z.output<
  typeof salesProcessSettingsProfile
>;
export type SalesProcessSettingsView = z.output<
  typeof salesProcessSettingsView
>;
export type SalesProcessSettingsInput = z.output<
  typeof salesProcessSettingsInput
>;
export type SalesOrderProcessProfile = z.output<
  typeof salesOrderProcessProfile
>;
export type SalesProcessChangeInput = z.output<typeof salesProcessChangeInput>;
export type SalesProcessChangePreview = z.output<
  typeof salesProcessChangePreview
>;
export type SalesProcessChangeApplyInput = z.output<
  typeof salesProcessChangeApplyInput
>;
