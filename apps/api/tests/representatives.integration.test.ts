import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import {
  representativeAssignmentResult,
  representativeAssignmentRevisionInput,
} from "../../../packages/schemas/src/representatives.ts";
import { makeAuth } from "../src/auth.ts";
import { moduleRegistry } from "../src/modules/registry.ts";
import { installLicenseEvidence } from "../src/platform/entitlements/management.ts";
import { setOrganizationModuleEnabled } from "../src/platform/modules/activation.ts";
import { buildServer } from "../src/server.ts";

const roles = ["owner", "editor", "viewer"] as const;
type Role = (typeof roles)[number];
const installationId = "synthetic-representatives-installation";
const licenseKey = generateKeyPairSync("ed25519");

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP07 Representatives assignment routes", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let workspaceId: string;
  let primary: string;
  let sibling: string;
  let disabled: string;
  let unlicensed: string;
  let outsider: string;
  const accounts = new Map<Role, { id: string; cookie: string }>();
  const workspaces: string[] = [];
  let requestNumber = 0;

  async function createWorkspace(name: string, withMembers: boolean) {
    const { id } = await authDb.workspace.create({
      data: {
        name,
        ...(withMembers
          ? {
              members: {
                create: roles.map((role) => ({
                  userId: accounts.get(role)!.id,
                  role: role === "owner" ? "owner" : "viewer",
                })),
              },
            }
          : {}),
      },
    });
    workspaces.push(id);
    return id;
  }

  async function createProject(
    organizationId: string,
    name: string,
    active: boolean,
  ) {
    const { id } = await authDb.project.create({
      data: {
        workspaceId: organizationId,
        name,
        ...(organizationId === workspaceId
          ? {
              members: {
                create: (["editor", "viewer"] as const).map((role) => ({
                  userId: accounts.get(role)!.id,
                  role,
                })),
              },
            }
          : {}),
      },
    });
    await scoped(organizationId, id, (tx) =>
      tx.projectModule.createMany({
        data: [
          { moduleId: "crm", enabled: true },
          { moduleId: "representatives", enabled: active },
        ].map((module) => ({
          ...module,
          workspaceId: organizationId,
          projectId: id,
          moduleVersion: "1.0.0",
        })),
      }),
    );
    return id;
  }

  async function installSyntheticLicense() {
    const now = Date.now();
    const issuedAt = new Date(now - 1000).toISOString();
    const modules = ["crm", "representatives"];
    const payload = JSON.stringify({
      version: 1,
      workspaceId,
      installationId,
      revision: 1,
      source: "self_hosted",
      issuedAt,
      offlineUntil: new Date(now + 86_400_000).toISOString(),
      grants: modules.map((module) => ({
        module,
        kind: "perpetual",
        notBefore: issuedAt,
        expiresAt: null,
      })),
    });
    const actor = { workspaceId, userId: accounts.get("owner")!.id };
    await installLicenseEvidence(actor, {
      keyId: "synthetic",
      payload,
      signature: sign(
        null,
        Buffer.from(payload),
        licenseKey.privateKey,
      ).toString("base64"),
    });
    for (const module of modules)
      await setOrganizationModuleEnabled(actor, moduleRegistry(), module, true);
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_CRM: "true",
      ORBIT_REPRESENTATIVES: "true",
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_ENTITLEMENT_MODE: "licensed",
      ORBIT_INSTALLATION_ID: installationId,
      ORBIT_LICENSE_PUBLIC_KEYS: JSON.stringify({
        synthetic: licenseKey.publicKey
          .export({ type: "spki", format: "pem" })
          .toString(),
      }),
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);

    app = await buildServer();
    for (const [index, role] of roles.entries()) {
      const email = `representatives-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Synthetic representative ${role}` },
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 10}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(response.statusCode).toBe(200);
      const cookies = response.headers["set-cookie"];
      accounts.set(role, {
        id: user.id,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((cookie) => cookie!.split(";")[0])
          .join("; "),
      });
    }
    workspaceId = await createWorkspace("Synthetic Representatives", true);
    primary = await createProject(workspaceId, "Representatives pilot", true);
    sibling = await createProject(workspaceId, "Sibling Representatives", true);
    disabled = await createProject(
      workspaceId,
      "Disabled Representatives",
      false,
    );
    unlicensed = await createProject(
      await createWorkspace("Unlicensed Representatives", true),
      "Unlicensed Representatives",
      true,
    );
    outsider = await createProject(
      await createWorkspace("Foreign Representatives", false),
      "Foreign Representatives",
      true,
    );
    await installSyntheticLicense();
  });

  afterAll(async () => {
    await app?.close();
    await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await authDb.user.deleteMany({
      where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
    });
    vi.unstubAllEnvs();
  });

  async function partner(roles: string[], projectId = primary) {
    const id = randomUUID();
    await scoped(workspaceId, projectId, (tx) =>
      tx.financeCounterparty.create({
        data: {
          id,
          workspaceId,
          projectId,
          name: `Synthetic partner ${id}`,
          normalizedName: `synthetic partner ${id}`,
          roles,
        },
      }),
    );
    return id;
  }

  function request(
    customerId: string,
    method: "GET" | "POST",
    options: {
      role?: Role;
      projectId?: string;
      at?: string;
      payload?: object;
    } = {},
  ) {
    const { role = "owner", projectId = primary, at, payload } = options;
    return app.inject({
      method,
      remoteAddress: `198.18.97.${20 + requestNumber++}`,
      url: `/api/projects/${projectId}/representatives/customers/${customerId}/assignment${at ? `?at=${encodeURIComponent(at)}` : ""}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: accounts.get(role)!.cookie,
      },
      ...(payload ? { payload } : {}),
    });
  }

  async function success(response: ReturnType<typeof request>) {
    const result = await response;
    expect(result.statusCode, result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    return representativeAssignmentResult.parse(result.json());
  }

  async function failure(
    response: ReturnType<typeof request>,
    status: number,
    code?: string,
  ) {
    const result = await response;
    expect(result.statusCode, result.body).toBe(status);
    if (code) expect(result.json()).toMatchObject({ error: { code } });
  }

  function assignment(assignedTo: string, expectedRevision = 0) {
    return {
      expectedRevision,
      assignment: {
        representativeId: assignedTo,
        ruleKey: "EU_STANDARD",
        ruleVersion: 1,
      },
    } satisfies z.input<typeof representativeAssignmentRevisionInput>;
  }

  it("enforces organization entitlements, project activation and membership", async () => {
    const customer = await partner(["customer"]);
    await failure(request(customer, "GET", { projectId: unlicensed }), 403);
    await failure(
      request(customer, "GET", { projectId: disabled }),
      404,
      "MODULE_DISABLED",
    );
    await failure(
      request(customer, "GET", { projectId: outsider }),
      404,
      "NOT_FOUND",
    );
  });

  it("permits editor reads, holds configuration to owners and denies viewers", async () => {
    const customer = await partner(["customer"]);
    const representative = await partner([]);
    expect(await success(request(customer, "GET", { role: "editor" }))).toEqual(
      {
        status: "unassigned",
        revision: 0,
      },
    );
    await failure(
      request(customer, "GET", { role: "viewer" }),
      403,
      "FORBIDDEN",
    );
    await failure(
      request(customer, "POST", {
        role: "editor",
        payload: assignment(representative),
      }),
      403,
      "FORBIDDEN",
    );
  });

  it("returns current and historical assignments across replacement and revocation", async () => {
    const customer = await partner(["customer"]);
    const firstRepresentative = await partner([]);
    const secondRepresentative = await partner([]);
    const initial = await success(
      request(customer, "POST", { payload: assignment(firstRepresentative) }),
    );
    expect(initial.status).toBe("assigned");
    if (initial.status !== "assigned") throw new Error("Missing assignment");
    expect(initial.assignment).toMatchObject({
      customerId: customer,
      representativeId: firstRepresentative,
      revision: 1,
      ruleKey: "EU_STANDARD",
      ruleVersion: 1,
    });
    const replacement = assignment(secondRepresentative, 1);
    replacement.assignment.ruleVersion = 2;
    expect(
      await success(request(customer, "POST", { payload: replacement })),
    ).toMatchObject({
      status: "assigned",
      assignment: {
        representativeId: secondRepresentative,
        revision: 2,
        ruleVersion: 2,
      },
    });
    expect(
      await success(
        request(customer, "POST", {
          payload: { expectedRevision: 2, assignment: null },
        }),
      ),
    ).toEqual({ status: "unassigned", revision: 3 });
    expect(await success(request(customer, "GET"))).toEqual({
      status: "unassigned",
      revision: 3,
    });
    expect(
      await success(
        request(customer, "GET", { at: initial.assignment.effectiveAt }),
      ),
    ).toEqual(initial);

    for (const id of [customer, firstRepresentative, secondRepresentative]) {
      await failure(
        app.inject({
          method: "DELETE",
          url: `/api/projects/${primary}/crm/counterparties/${id}`,
          remoteAddress: `198.18.97.${20 + requestNumber++}`,
          headers: {
            origin: process.env.APP_ORIGIN!,
            cookie: accounts.get("owner")!.cookie,
          },
        }),
        409,
        "PARTNER_MASTER_IN_USE",
      );
    }
  });

  it("serializes concurrent assignments and rejects the stale expected revision", async () => {
    const customer = await partner(["customer"]);
    const representative = await partner([]);
    const results = await Promise.all([
      request(customer, "POST", { payload: assignment(representative) }),
      request(customer, "POST", { payload: assignment(representative) }),
    ]);
    expect(results.map(({ statusCode }) => statusCode).sort()).toEqual([
      200, 409,
    ]);
    expect(
      results.find(({ statusCode }) => statusCode === 409)?.json(),
    ).toMatchObject({
      error: { code: "REPRESENTATIVE_ASSIGNMENT_REVISION_CONFLICT" },
    });
    expect(await success(request(customer, "GET"))).toMatchObject({
      status: "assigned",
      assignment: { representativeId: representative, revision: 1 },
    });
  });

  it("rejects foreign customer and representative identities and forged scope", async () => {
    const customer = await partner(["customer"]);
    const representative = await partner([]);
    const foreign = await partner([], sibling);
    await failure(
      request(customer, "GET", { projectId: sibling }),
      404,
      "PARTNER_NOT_FOUND",
    );
    await failure(
      request(customer, "POST", {
        projectId: sibling,
        payload: assignment(foreign),
      }),
      404,
      "PARTNER_NOT_FOUND",
    );
    await failure(
      request(customer, "POST", { payload: assignment(foreign) }),
      404,
      "PARTNER_NOT_FOUND",
    );
    await failure(
      request(customer, "POST", {
        payload: { ...assignment(representative), workspaceId },
      }),
      400,
    );
    await failure(request(customer, "GET", { at: "yesterday" }), 400);
    expect(await success(request(customer, "GET"))).toEqual({
      status: "unassigned",
      revision: 0,
    });
  });
});
