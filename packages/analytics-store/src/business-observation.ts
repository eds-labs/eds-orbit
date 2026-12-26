import { createHash } from "node:crypto";
import { z } from "zod";
import type { AnalyticsScope } from "./index.ts";
import {
  businessOutcomeKinds,
  serverConversionSchema,
  type ServerConversion,
} from "./conversion-contract.ts";

export const businessConsentPurpose = "business-conversion-v2" as const;
export const businessVersion = z.literal(2).optional();
const uuid = z.uuid().transform((value) => value.toLowerCase());
export const exactBrowserOrigin = z
  .string()
  .max(512)
  .refine((value) => {
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && url.origin === value;
    } catch {
      return false;
    }
  });
export const businessBrowserContextSchema = z.strictObject({
  eventId: uuid,
  origin: exactBrowserOrigin,
  boundAt: z.iso.datetime({ offset: true }),
});
export const scopedBusinessBrowserContextSchema =
  businessBrowserContextSchema.extend({
    eventId: z.uuid({ version: "v8" }),
    boundAt: z.iso.datetime(),
  });

export function validBusinessMeasurement(
  name: string | undefined,
  conversion: ServerConversion | undefined,
) {
  if (
    !name ||
    !businessOutcomeKinds.some((kind) => kind === name) ||
    !conversion
  )
    return false;
  if (name === "payment_completed") return (conversion.amountMinor ?? 0) > 0;
  return name === "order_completed" || conversion.amountMinor === undefined;
}

export const businessServerEventSchema = z
  .strictObject({
    id: uuid,
    timestamp: z.iso.datetime({ offset: true }),
    type: z.literal("event"),
    name: z.enum(businessOutcomeKinds),
    // Only the origin crosses the storage boundary for server business events.
    url: z.string().url().max(2048),
    conversion: serverConversionSchema,
    browserContext: businessBrowserContextSchema.optional(),
  })
  .refine((event) => validBusinessMeasurement(event.name, event.conversion));

export function businessBoundInWindow(boundAt: string, occurredAt: string) {
  const age = Date.parse(occurredAt) - Date.parse(boundAt);
  return age >= 0 && age <= 86_400_000;
}

export function canonicalBusinessFingerprint(event: {
  name?: string;
  occurredAt: string;
  url: string;
  conversion: ServerConversion;
}) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        2,
        event.name,
        event.occurredAt,
        event.url,
        event.conversion.amountMinor ?? null,
        event.conversion.currency ?? null,
      ]),
    )
    .digest("hex");
}

// IDs have independent namespaces by kind and authorized origin within a site.
export function scopedBrowserId(
  scope: AnalyticsScope,
  origin: string,
  kind: "event" | "session" | "visitor",
  id: string,
) {
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        "orbit-browser-observation-v2",
        scope.workspaceId,
        scope.projectId,
        scope.siteId,
        origin,
        kind,
        id.toLowerCase(),
      ]),
    )
    .digest();
  digest[6] = (digest[6] & 0x0f) | 0x80;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export class AnalyticsBusinessConflict extends Error {
  constructor() {
    super("ANALYTICS_BUSINESS_CONFLICT");
  }
}
