import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";

const users = ["owner", "editor", "viewer"] as const;
type User = (typeof users)[number];
const privateMarker = "synthetic accounting data outside the Sales profile";

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02 Sales customer master profile fields", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let workspaceId: string;
  let projectId: string;
  let siblingId: string;
  const sessions = new Map<User, { id: string; cookie: string }>();

  function request(
    method: "GET" | "POST" | "PATCH",
    {
      suffix = "",
      actor = "editor",
      payload,
      project = projectId,
    }: {
      suffix?: string;
      actor?: User;
      payload?: Record<string, unknown>;
      project?: string;
    } = {},
  ) {
    return app.inject({
      method,
      url: `/api/projects/${project}/sales/customers${suffix}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: sessions.get(actor)!.cookie,
      },
      payload,
    });
  }

  async function createCustomer(data: Record<string, unknown>) {
    const response = await request("POST", { payload: data });
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  }

  beforeAll(async () => {
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    vi.stubEnv("ORBIT_SALES", "true");
    vi.stubEnv("ORBIT_CRM", "true");
    vi.stubEnv("ORBIT_FINANCE", "true");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    vi.stubEnv("EXECUTION_MODE", "test");
    app = await buildServer();

    for (const [index, actor] of users.entries()) {
      const email = `ap02-sales-profile-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Synthetic Sales ${actor}` },
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${82 + index}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(response.statusCode, response.body).toBe(200);
      const raw = response.headers["set-cookie"];
      sessions.set(actor, {
        id: user.id,
        cookie: (Array.isArray(raw) ? raw : [raw])
          .map((value) => value!.split(";")[0])
          .join("; "),
      });
    }

    workspaceId = (
      await authDb.workspace.create({
        data: {
          name: "Synthetic AP02 Sales customer profiles",
          members: {
            create: users.map((actor) => ({
              userId: sessions.get(actor)!.id,
              role: actor === "owner" ? "owner" : "viewer",
            })),
          },
        },
      })
    ).id;
    projectId = (
      await authDb.project.create({
        data: {
          workspaceId,
          name: "Sales-only customer profiles",
          members: {
            create: (["editor", "viewer"] as const).map((actor) => ({
              userId: sessions.get(actor)!.id,
              role: actor,
            })),
          },
        },
      })
    ).id;
    siblingId = (
      await authDb.project.create({
        data: { workspaceId, name: "Sibling Sales-only project" },
      })
    ).id;
    for (const id of [projectId, siblingId])
      await scoped(workspaceId, id, (tx) =>
        tx.projectModule.createMany({
          data: ["sales", "crm", "finance"].map((moduleId) => ({
            workspaceId,
            projectId: id,
            moduleId,
            moduleVersion: "1.0.0",
            enabled: moduleId === "sales",
          })),
        }),
      );
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    if (workspaceId)
      await authDb.workspace.delete({ where: { id: workspaceId } });
    await authDb.user.deleteMany({
      where: { id: { in: [...sessions.values()].map(({ id }) => id) } },
    });
    vi.unstubAllEnvs();
  });

  it("roundtrips optional fields through an active Sales profile and preserves the existing partner and number", async () => {
    const name = "Synthetic private individual";
    const partner = await scoped(workspaceId, projectId, (tx) =>
      tx.financeCounterparty.create({
        data: {
          id: randomUUID(),
          workspaceId,
          projectId,
          name,
          normalizedName: name.toLowerCase(),
          kind: "person",
          roles: ["supplier"],
          taxId: privateMarker,
        },
      }),
    );
    const profile = await createCustomer({ partnerId: partner.id });
    expect(profile).toMatchObject({
      partnerId: partner.id,
      name,
      customerSince: null,
      legalForm: null,
      industry: null,
      website: null,
      registryNumber: null,
      registryCountry: null,
      registryAuthority: null,
    });
    const suffix = `/${profile.id}`;
    const fields = {
      customerSince: "2024-02-29",
      legalForm: "  Société anonyme  ",
      industry: "  International manufacturing  ",
      website: "https://example.invalid/about?lang=fr",
    };
    const edited = await request("PATCH", {
      suffix,
      payload: { version: profile.version, ...fields },
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.body).not.toContain(privateMarker);
    const saved = edited.json();
    expect(saved).toMatchObject({
      id: profile.id,
      partnerId: partner.id,
      number: profile.number,
      version: profile.version + 1,
      customerSince: "2024-02-29T00:00:00.000Z",
      legalForm: "Société anonyme",
      industry: "International manufacturing",
      website: fields.website,
    });
    const listing = await request("GET", {
      suffix: `?${new URLSearchParams({ q: name })}`,
    });
    expect(listing.statusCode, listing.body).toBe(200);
    expect(listing.json().items).toEqual([saved]);

    for (const invalid of [
      { customerSince: "2023-02-29" },
      { legalForm: " " },
      { industry: "A".repeat(101) },
      { website: "ftp://example.invalid" },
    ]) {
      const rejected = await request("PATCH", {
        suffix,
        payload: { version: saved.version, ...invalid },
      });
      expect(rejected.statusCode, rejected.body).toBe(400);
    }
    const stale = await request("PATCH", {
      suffix,
      payload: { version: profile.version, website: null },
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect((await request("GET", { suffix })).json()).toEqual(saved);

    const archive = await request("PATCH", {
      suffix,
      payload: { version: saved.version, active: false, website: null },
    });
    expect(archive.statusCode, archive.body).toBe(200);
    expect(archive.json()).toEqual({
      ...saved,
      version: saved.version + 1,
      active: false,
      website: null,
    });
    const persistedPartner = await scoped(workspaceId, projectId, (tx) =>
      tx.financeCounterparty.findUniqueOrThrow({
        where: { id: partner.id },
        select: { kind: true, roles: true, taxId: true },
      }),
    );
    expect(persistedPartner).toEqual({
      kind: "person",
      roles: ["supplier"],
      taxId: privateMarker,
    });
  });

  it("records optional international company register details with Sales permissions", async () => {
    const name = "Synthetic international company";
    const registered = {
      registryNumber: "CHE-123.456.789",
      registryCountry: "CH",
      registryAuthority: "Registre du commerce de Genève",
    };
    const profile = await createCustomer({
      partnerName: name,
      registryNumber: `  ${registered.registryNumber}  `,
      registryCountry: " ch ",
      registryAuthority: `  ${registered.registryAuthority}  `,
    });
    expect(profile).toMatchObject(registered);
    const suffix = `/${profile.id}`;

    for (const invalid of [
      { registryCountry: "ZZ" },
      { registryCountry: "CHE" },
      { registryAuthority: " " },
      { registryAuthority: "A".repeat(161) },
      { registryAuthority: "Registry\nSecond line" },
    ]) {
      const rejected = await request("PATCH", {
        suffix,
        payload: { version: profile.version, ...invalid },
      });
      expect(rejected.statusCode, rejected.body).toBe(400);
    }

    const denied = await request("PATCH", {
      suffix,
      actor: "viewer",
      payload: { version: profile.version, registryCountry: "GB" },
    });
    expect(denied.statusCode).toBe(403);
    for (const options of [
      { actor: "viewer" },
      { actor: "owner", project: siblingId },
    ] as const) {
      const hidden = await request("GET", { suffix, ...options });
      expect(hidden.statusCode).toBe(options.actor === "viewer" ? 403 : 404);
      expect(hidden.body).not.toContain(registered.registryAuthority);
    }

    const edited = await request("PATCH", {
      suffix,
      payload: { version: profile.version, website: "https://example.invalid" },
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json()).toMatchObject(registered);
    const listed = await request("GET", {
      suffix: `?${new URLSearchParams({ q: name })}`,
    });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json().items).toEqual([edited.json()]);

    const cleared = await request("PATCH", {
      suffix,
      payload: {
        version: edited.json().version,
        registryCountry: null,
        registryAuthority: null,
      },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect(cleared.json()).toMatchObject({
      registryNumber: registered.registryNumber,
      registryCountry: null,
      registryAuthority: null,
    });
    expect((await request("GET", { suffix })).json()).toEqual(cleared.json());
  });

  it("applies Sales roles, CRM activation and project isolation independently", async () => {
    const profile = await createCustomer({
      partnerName: "Synthetic scoped Sales customer",
      customerSince: "2020-03-01",
      legalForm: "SA",
      industry: "Synthetic Components",
      website: "https://example.invalid",
    });
    const suffix = `/${profile.id}`;
    const crm = await app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/crm/partners/${profile.partnerId}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: sessions.get("editor")!.cookie,
      },
    });
    expect(crm.statusCode, crm.body).toBe(404);
    const viewer = await request("GET", { suffix, actor: "viewer" });
    expect(viewer.statusCode).toBe(403);
    expect(viewer.body).not.toContain(profile.website);
    const foreign = await request("GET", {
      suffix,
      project: siblingId,
      actor: "owner",
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.body).not.toContain(profile.website);

    const member = {
      projectId,
      userId: sessions.get("editor")!.id,
      moduleId: "sales",
    };
    await authDb.projectMemberModuleRole.create({
      data: { ...member, workspaceId, role: "viewer" },
    });
    try {
      expect((await request("GET", { suffix })).statusCode).toBe(403);
      const denied = await request("PATCH", {
        suffix,
        payload: {
          version: profile.version,
          industry: "Denied industry update",
        },
      });
      expect(denied.statusCode).toBe(403);
      expect(denied.body).not.toContain(profile.website);
      const owner = await request("GET", { suffix, actor: "owner" });
      expect(owner.statusCode).toBe(200);
      expect(owner.json()).toEqual(profile);
    } finally {
      await authDb.projectMemberModuleRole.delete({
        where: { projectId_userId_moduleId: member },
      });
    }
  });
});
