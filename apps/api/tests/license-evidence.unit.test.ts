import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { grantState, verifyLicenseEvidence, type LicenseClaims } from "../src/platform/entitlements/evidence.ts";

const workspaceId = "00000000-0000-4000-8000-000000000001";
const installationId = "synthetic-installation";
const now = new Date("2026-12-01T12:00:00Z");
const pair = generateKeyPairSync("ed25519");
const keys = { test: pair.publicKey.export({ type: "spki", format: "pem" }).toString() };
const binding = { workspaceId, installationId, revision: 3, revokedAt: null };
const claims = (): LicenseClaims => ({
  version: 1, workspaceId, installationId, revision: 3, source: "self_hosted",
  issuedAt: "2026-12-01T00:00:00Z", offlineUntil: "2026-12-08T00:00:00Z",
  grants: [{ module: "sales", kind: "subscription", notBefore: "2026-11-01T00:00:00Z", expiresAt: "2026-12-03T00:00:00Z" }],
  bundles: ["business"], features: { assistantVoice: true }, limits: { agentsMax: 10 }, models: [], triggers: ["manual"],
});
function proof(value: unknown = claims()) {
  const payload = JSON.stringify(value);
  return { keyId: "test", payload, signature: sign(null, Buffer.from(payload), pair.privateKey).toString("base64") };
}

describe("verified licensing evidence", () => {
  it("accepts independently signed SaaS and self-hosted snapshots with the exact tenant binding", () => {
    for (const source of ["saas", "self_hosted"] as const)
      expect(verifyLicenseEvidence(proof({ ...claims(), source }), binding, keys, now)?.source).toBe(source);
  });
  it("rejects tampering and unknown signing keys", () => {
    const signed = proof();
    expect(verifyLicenseEvidence({ ...signed, payload: signed.payload.replace('"agentsMax":10', '"agentsMax":100') }, binding, keys, now)).toBeNull();
    expect(verifyLicenseEvidence({ ...signed, keyId: "unknown" }, binding, keys, now)).toBeNull();
  });
  it("rejects cross-organization and cross-installation evidence and rollback revisions", () => {
    for (const change of [{ workspaceId: "00000000-0000-4000-8000-000000000002" }, { installationId: "another" }, { revision: 2 }])
      expect(verifyLicenseEvidence(proof(), { ...binding, ...change }, keys, now)).toBeNull();
  });
  it("revocation overrides an otherwise valid lease", () => {
    expect(verifyLicenseEvidence(proof(), { ...binding, revokedAt: now }, keys, now)).toBeNull();
    expect(grantState({ ...claims().grants[0]!, revokedAt: now.toISOString(), graceUntil: "2026-12-06T00:00:00Z" }, now)).toBe("revoked");
  });
  it("rejects internal installation identity and unsigned evidence", () => {
    expect(verifyLicenseEvidence(proof(), { ...binding, installationId: "orbit-internal" }, keys, now)).toBeNull();
    expect(verifyLicenseEvidence(claims(), binding, keys, now)).toBeNull();
  });
  it("enforces bounded offline operation even for a perpetual license", () => {
    const value = claims(); value.grants[0] = { ...value.grants[0]!, kind: "perpetual", expiresAt: null };
    expect(verifyLicenseEvidence(proof(value), binding, keys, now)).not.toBeNull();
    expect(verifyLicenseEvidence(proof(value), binding, keys, new Date(value.offlineUntil))).toBeNull();
    expect(verifyLicenseEvidence(proof({ ...value, offlineUntil: "2027-01-02T00:00:00Z" }), binding, keys, now)).toBeNull();
  });
  it("refuses evidence issued in the future", () => {
    expect(verifyLicenseEvidence(proof({ ...claims(), issuedAt: "2026-12-02T00:00:00Z" }), binding, keys, now)).toBeNull();
  });
  it("permits an explicit bounded grace period, never an implicit extension", () => {
    const value = claims(); value.grants[0] = { ...value.grants[0]!, expiresAt: "2026-11-30T00:00:00Z", graceUntil: "2026-12-03T00:00:00Z" };
    expect(verifyLicenseEvidence(proof(value), binding, keys, now)).not.toBeNull();
    expect(grantState(value.grants[0]!, now)).toBe("grace");
    expect(grantState({ ...value.grants[0]!, graceUntil: undefined }, now)).toBe("expired");
    expect(verifyLicenseEvidence(proof({ ...value, grants: [{ ...value.grants[0]!, graceUntil: "2026-12-20T00:00:00Z" }] }), binding, keys, now)).toBeNull();
  });
  it("refuses nonperpetual unbounded grants and duplicate module grants", () => {
    expect(verifyLicenseEvidence(proof({ ...claims(), grants: [{ ...claims().grants[0], expiresAt: null }] }), binding, keys, now)).toBeNull();
    expect(verifyLicenseEvidence(proof({ ...claims(), grants: [claims().grants[0], claims().grants[0]] }), binding, keys, now)).toBeNull();
  });
  it("does not start trials before notBefore, and expiry is exclusive", () => {
    const value = { ...claims().grants[0]!, kind: "trial" as const, notBefore: "2026-12-02T00:00:00Z" };
    expect(grantState(value, now)).toBe("not_yet_valid");
    expect(grantState(value, new Date(value.expiresAt!))).toBe("expired");
  });
  it("validates resource limits and unexpected input fields", () => {
    expect(verifyLicenseEvidence(proof({ ...claims(), limits: { agentsMax: -1 } }), binding, keys, now)).toBeNull();
    for (const key of ["usersMax", "futureResourceMax"])
      expect(verifyLicenseEvidence(proof({ ...claims(), limits: { [key]: 5 } }), binding, keys, now)).toBeNull();
    expect(verifyLicenseEvidence(proof({ ...claims(), bypass: true }), binding, keys, now)).toBeNull();
  });
});
