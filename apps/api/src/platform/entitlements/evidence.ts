import { createPublicKey, verify } from "node:crypto";
import { z } from "zod";

/** A verified, bounded lease over commercial rights, independent of a billing provider. */
const instant = z.iso.datetime({ offset: true });
const limit = z.number().int().nonnegative().nullable();
const grant = z.strictObject({
  module: z.string().regex(/^[a-z][a-z0-9_-]{1,30}$/),
  kind: z.enum(["subscription", "trial", "perpetual"]),
  notBefore: instant,
  expiresAt: instant.nullable(),
  graceUntil: instant.nullable().optional(),
  revokedAt: instant.nullable().optional(),
});
export const licenseClaims = z.strictObject({
  version: z.literal(1),
  workspaceId: z.uuid(),
  installationId: z.string().min(1).max(200),
  revision: z.number().int().positive(),
  source: z.enum(["saas", "self_hosted"]),
  issuedAt: instant,
  offlineUntil: instant,
  // Issuers expand bundles into explicit module grants; Orbit never infers purchases.
  grants: z.array(grant).max(128),
  bundles: z.array(z.string().min(1).max(100)).max(64).default([]),
  features: z.record(z.string().max(120), z.boolean()).default({}),
  // Only enforced limits are accepted. Unknown (including unimplemented) claims fail closed.
  limits: z.strictObject({
    agentsMax: limit.optional(),
    membersMax: limit.optional(),
    seoWebsitesMax: limit.optional(),
    seoKeywordsMax: limit.optional(),
    seoTrackedKeywordsMax: limit.optional(),
    seoMinTrackingIntervalHours: limit.optional(),
    seoCompetitorsMax: limit.optional(),
    seoProviderMonthlyMicros: limit.optional(),
    seoGeoSamplesPerMonth: limit.optional(),
    seoRetentionDays: limit.optional(),
  }).default({}),
  models: z.array(z.string().max(200)).max(256).nullable().default([]),
  triggers: z.array(z.enum(["manual", "schedule", "event"])).default([]),
});
export type LicenseClaims = z.infer<typeof licenseClaims>;
const envelope = z.strictObject({
  keyId: z.string().min(1).max(100),
  payload: z.string().min(1).max(131072),
  signature: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(512),
});
export const MAX_OFFLINE_LEASE_MS = 30 * 86400000;
export const MAX_GRACE_MS = 7 * 86400000;
export type GrantState = "active" | "grace" | "not_yet_valid" | "expired" | "revoked";

export function grantState(value: LicenseClaims["grants"][number], now: Date): GrantState {
  if (value.revokedAt) return "revoked";
  if (Date.parse(value.notBefore) > now.getTime()) return "not_yet_valid";
  if (value.expiresAt === null || Date.parse(value.expiresAt) > now.getTime()) return "active";
  if (value.graceUntil && Date.parse(value.graceUntil) > now.getTime()) return "grace";
  return "expired";
}

/** Never accepts unsigned evidence or an unbounded grace/offline fallback. */
export function verifyLicenseEvidence(
  raw: unknown,
  binding: { workspaceId: string; installationId: string; revision: number; revokedAt: Date | null },
  keys: Readonly<Record<string, string>>,
  now = new Date(),
): LicenseClaims | null {
  if (binding.revokedAt || binding.installationId === "orbit-internal") return null;
  try {
    const proof = envelope.parse(raw);
    const pem = keys[proof.keyId];
    if (!pem) return null;
    const key = createPublicKey(pem);
    if (key.asymmetricKeyType !== "ed25519") return null;
    if (!verify(null, Buffer.from(proof.payload, "utf8"), key, Buffer.from(proof.signature, "base64"))) return null;
    const claims = licenseClaims.parse(JSON.parse(proof.payload));
    if (claims.workspaceId !== binding.workspaceId || claims.installationId !== binding.installationId || claims.revision !== binding.revision) return null;
    const issued = Date.parse(claims.issuedAt), offline = Date.parse(claims.offlineUntil);
    if (issued > now.getTime() || offline <= now.getTime() || offline <= issued || offline - issued > MAX_OFFLINE_LEASE_MS) return null;
    if (new Set(claims.grants.map((g) => g.module)).size !== claims.grants.length) return null;
    for (const g of claims.grants) {
      if (g.kind !== "perpetual" && g.expiresAt === null) return null;
      if (g.expiresAt && Date.parse(g.expiresAt) <= Date.parse(g.notBefore)) return null;
      if (g.graceUntil && (!g.expiresAt || Date.parse(g.graceUntil) <= Date.parse(g.expiresAt) || Date.parse(g.graceUntil) - Date.parse(g.expiresAt) > MAX_GRACE_MS)) return null;
    }
    return claims;
  } catch {
    return null;
  }
}
