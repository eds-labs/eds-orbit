import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { entitlementsFor, entitled } from "../src/platform/entitlements/entitlements.ts";
import { installLicenseEvidence, revokeLicenseEvidence } from "../src/platform/entitlements/management.ts";
import { listOrganizationModuleStates, setOrganizationModuleEnabled } from "../src/platform/modules/activation.ts";
import { moduleRegistry } from "../src/modules/registry.ts";

const enabled = Boolean(process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL);
const pair = generateKeyPairSync("ed25519");
const publicKey = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
const installationId = "synthetic-license-integration";

describe.skipIf(!enabled)("persisted organization license evidence", () => {
  let actor: { userId: string; workspaceId: string };
  let outsider: string;
  beforeAll(async () => {
    const user = await authDb.user.create({ data: { id: randomUUID(), name: "License owner", email: `${randomUUID()}@example.invalid` } });
    const other = await authDb.user.create({ data: { id: randomUUID(), name: "License outsider", email: `${randomUUID()}@example.invalid` } });
    outsider = other.id;
    const workspace = await authDb.workspace.create({ data: { name: "Synthetic license", members: { create: { userId: user.id, role: "owner" } } } });
    actor = { userId: user.id, workspaceId: workspace.id };
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    if (actor) await authDb.workspace.delete({ where: { id: actor.workspaceId } });
    await authDb.user.deleteMany({ where: { id: { in: [actor?.userId, outsider].filter(Boolean) } } });
    await closeDatabase();
  });
  const configure = () => {
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "licensed");
    vi.stubEnv("ORBIT_INSTALLATION_ID", installationId);
    vi.stubEnv("ORBIT_LICENSE_PUBLIC_KEYS", JSON.stringify({ synthetic: publicKey }));
  };
  function evidence(revision: number, workspaceId = actor.workspaceId) {
    const now = Date.now();
    const payload = JSON.stringify({
      version: 1, workspaceId, installationId, revision, source: "self_hosted",
      issuedAt: new Date(now - 1000).toISOString(), offlineUntil: new Date(now + 86400000).toISOString(),
      grants: ["knowledge", "marketing"].map((module) => ({ module, kind: "perpetual", notBefore: new Date(now - 1000).toISOString(), expiresAt: null })),
      features: { assistantVoice: true }, limits: { agentsMax: 3 }, models: [], triggers: ["manual"],
    });
    return { keyId: "synthetic", payload, signature: sign(null, Buffer.from(payload), pair.privateKey).toString("base64") };
  }
  it("fails closed with no proof and never falls back to internal mode", async () => {
    configure();
    expect(entitled(await entitlementsFor(actor.workspaceId), { module: "marketing" })).toBe(false);
    expect((await entitlementsFor(actor.workspaceId)).license?.state).toBe("unavailable");
  });
  it("rejects unauthorized and cross-tenant proof installation", async () => {
    configure();
    await expect(installLicenseEvidence({ ...actor, userId: outsider }, evidence(1))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(installLicenseEvidence(actor, evidence(1, randomUUID()))).rejects.toMatchObject({ code: "LICENSE_EVIDENCE_INVALID" });
  });
  it("imports a verified grant idempotently without activating a module", async () => {
    configure(); const proof = evidence(1);
    await installLicenseEvidence(actor, proof);
    await installLicenseEvidence(actor, proof);
    const rights = await entitlementsFor(actor.workspaceId);
    expect(rights).toMatchObject({ agentsMax: 3, assistantVoice: true, license: { state: "verified", revision: 1 } });
    expect(entitled(rights, { module: "marketing" })).toBe(true);
    expect(entitled(rights, { module: "finance" })).toBe(false);
    const states = await listOrganizationModuleStates(actor, moduleRegistry());
    expect(states.modules.find((m) => m.id === "marketing")).toMatchObject({ enabled: false, entitled: true });
  });
  it("requires dependencies explicitly, never auto-activates them", async () => {
    configure();
    await expect(setOrganizationModuleEnabled(actor, moduleRegistry(), "marketing", true)).rejects.toMatchObject({ code: "MODULE_DEPENDENCY_DISABLED" });
    await setOrganizationModuleEnabled(actor, moduleRegistry(), "knowledge", true);
    await setOrganizationModuleEnabled(actor, moduleRegistry(), "marketing", true);
    await expect(setOrganizationModuleEnabled(actor, moduleRegistry(), "knowledge", false)).rejects.toMatchObject({ code: "MODULE_REQUIRED" });
  });
  it("durably revokes rights and rejects replay of an old signed snapshot", async () => {
    configure();
    await revokeLicenseEvidence(actor, 1);
    expect(entitled(await entitlementsFor(actor.workspaceId), { module: "marketing" })).toBe(false);
    await expect(installLicenseEvidence(actor, evidence(1))).rejects.toMatchObject({ code: "LICENSE_REVISION_CONFLICT" });
    await expect(revokeLicenseEvidence(actor, 2)).rejects.toMatchObject({ code: "LICENSE_REVISION_CONFLICT" });
    await installLicenseEvidence(actor, evidence(2));
    expect(entitled(await entitlementsFor(actor.workspaceId), { module: "marketing" })).toBe(true);
    expect((await listOrganizationModuleStates(actor, moduleRegistry())).modules.find((m) => m.id === "marketing")?.enabled).toBe(true);
  });
  it("fails closed on unavailable verification keys and preserves the grant for recovery", async () => {
    configure(); vi.stubEnv("ORBIT_LICENSE_PUBLIC_KEYS", "{}");
    expect((await entitlementsFor(actor.workspaceId)).license?.state).toBe("unavailable");
    expect((await authDb.organizationEntitlement.findUnique({ where: { workspaceId: actor.workspaceId } }))?.revision).toBe(2);
  });
  it("records content-free audit events, not proof contents", async () => {
    const rows = await authDb.systemAuditEvent.findMany({ where: { workspaceId: actor.workspaceId, action: { startsWith: "organization.license." } } });
    expect(rows.map((r) => r.action)).toContain("organization.license.revoked");
    for (const row of rows) expect(JSON.stringify(row.metadata)).not.toMatch(/BEGIN|signature|payload|assistantVoice/);
  });
});
