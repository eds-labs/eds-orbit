import { z } from "zod";
import { attributionInternalHostsSchema } from "../../../../../packages/module-contracts/src/analytics-attribution.ts";
const origin = z
  .string()
  .max(512)
  .refine((value) => {
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && url.origin === value;
    } catch {
      return false;
    }
  }, "EXACT_HTTP_ORIGIN_REQUIRED");
const timezone = z
  .string()
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });
export const siteTrafficClass = z.enum(["measurement", "test"]);
export const siteTrafficSelection = z.enum(["measurement", "test", "all"]);
export const siteInput = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    kind: z.enum(["website", "app"]).default("website"),
    allowedOrigins: z
      .array(origin)
      .min(1)
      .max(20)
      .transform((v) => [...new Set(v)]),
    timezone: timezone.default("UTC"),
    attributionInternalHosts: attributionInternalHostsSchema
      .removeDefault()
      .optional(),
    consentRequired: z.boolean().default(true),
    retentionDays: z.int().min(1).max(730).default(90),
    enabled: z.boolean().default(false),
    trafficClass: siteTrafficClass.default("measurement"),
    testKind: z.enum(["development", "test", "internal"]).optional(),
    measurementSiteId: z
      .uuid()
      .transform((id) => id.toLowerCase())
      .optional(),
  })
  .refine(
    ({ trafficClass, testKind, measurementSiteId, consentRequired }) =>
      trafficClass === "test"
        ? !!testKind && !!measurementSiteId && consentRequired
        : !testKind && !measurementSiteId,
    "ANALYTICS_TEST_SITE_POLICY_REQUIRED",
  );
export const sitePatch = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    kind: z.enum(["website", "app"]),
    allowedOrigins: z
      .array(origin)
      .min(1)
      .max(20)
      .transform((v) => [...new Set(v)]),
    timezone,
    attributionInternalHosts: attributionInternalHostsSchema.removeDefault(),
    consentRequired: z.boolean(),
    retentionDays: z.int().min(1).max(730),
    enabled: z.boolean(),
  })
  .partial()
  .extend({ version: z.int().positive() });
export const versionInput = z.strictObject({ version: z.int().positive() });
export const CONFIG_LEASE_MS = 15 * 60_000;
export const CONFIG_RENEW_MS = 5 * 60_000;
