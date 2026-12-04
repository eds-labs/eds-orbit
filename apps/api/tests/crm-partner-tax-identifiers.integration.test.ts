import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { crmPartnerTaxIdentifiers } from "../../../packages/schemas/src/crm-partner-tax-identifiers.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";

const roles = ["owner", "editor", "viewer"] as const;
type Role = (typeof roles)[number];
const legacyTaxId = "legacy-tax-id-ambiguous";
const vatId = { countryCode: "DE", number: "DE000000001" };
const nationalTaxNumber = { countryCode: "DE", number: "00/000/00001" };

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02 CRM partner tax identifiers", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let workspaceId: string;
  let projectId: string;
  let siblingId: string;
  const both = randomUUID();
  const customer = randomUUID();
  const supplier = randomUUID();
  const blocked = randomUUID();
  const foreign = randomUUID();
  const users = new Map<Role, { id: string; cookie: string }>();

  function request(
    method: "GET" | "PATCH",
    partner: string,
    payload?: unknown,
    role: Role | null = "owner",
    endpoint = "/tax-identifiers",
  ) {
    return app.inject({
      method,
      url: `/api/projects/${projectId}/crm/partners${partner ? "/" + partner : ""}${endpoint}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        ...(role ? { cookie: users.get(role)!.cookie } : {}),
      },
      ...(payload ? { payload } : {}),
    });
  }

  function deleteAsEditor(partnerId: string) {
    return app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/crm/counterparties/${partnerId}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: users.get("editor")!.cookie,
      },
    });
  }

  beforeAll(async () => {
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    vi.stubEnv("ORBIT_CRM", "true");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    vi.stubEnv("EXECUTION_MODE", "test");
    app = await buildServer();
    for (const [index, role] of roles.entries()) {
      const email = `ap02-crm-tax-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Tax identifiers ${role}` },
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${140 + index}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(response.statusCode).toBe(200);
      const raw = response.headers["set-cookie"];
      const cookie = (Array.isArray(raw) ? raw : [raw])
        .map((item) => item!.split(";")[0])
        .join("; ");
      users.set(role, { id: user.id, cookie });
    }

    const workspace = await authDb.workspace.create({
      data: {
        name: "Synthetic CRM tax identifiers",
        members: {
          create: roles.map((role) => ({
            role: role === "owner" ? "owner" : "viewer",
            userId: users.get(role)!.id,
          })),
        },
      },
    });
    workspaceId = workspace.id;
    const project = await authDb.project.create({
      data: {
        workspaceId,
        name: "Tax identifiers",
        members: {
          create: (["editor", "viewer"] as const).map((role) => ({
            role,
            userId: users.get(role)!.id,
          })),
        },
      },
    });
    projectId = project.id;
    const sibling = await authDb.project.create({
      data: { workspaceId, name: "Sibling tax identifiers" },
    });
    siblingId = sibling.id;
    await scoped(workspaceId, projectId, async (tx) => {
      const tenant = { workspaceId, projectId };
      await tx.projectModule.create({
        data: {
          ...tenant,
          moduleId: "crm",
          moduleVersion: "1.0.0",
          enabled: true,
        },
      });
      await tx.financeCounterparty.createMany({
        data: [
          {
            id: both,
            name: "Both commercial roles",
            roles: ["customer", "supplier"],
          },
          { id: customer, name: "Customer only", roles: ["customer"] },
          { id: supplier, name: "Supplier only", roles: ["supplier"] },
          {
            id: blocked,
            name: "Blocked customer",
            roles: ["customer"],
            blockedAt: new Date(),
          },
        ].map((partner) => ({
          ...partner,
          ...tenant,
          normalizedName: partner.name.toLowerCase(),
          taxId: legacyTaxId,
        })),
      });
    });
    await scoped(workspaceId, siblingId, async (tx) => {
      await tx.financeCounterparty.create({
        data: {
          id: foreign,
          workspaceId,
          projectId: siblingId,
          name: "Sibling supplier",
          normalizedName: "sibling supplier",
          roles: ["supplier"],
        },
      });
    });
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    if (workspaceId)
      await authDb.workspace.deleteMany({ where: { id: workspaceId } });
    await authDb.user.deleteMany({
      where: { id: { in: [...users.values()].map(({ id }) => id) } },
    });
    vi.unstubAllEnvs();
  });

  it("uses a single versioned record and keeps identifiers out of regular CRM reads and audit payloads", async () => {
    expect((await request("GET", both)).json()).toEqual({
      version: 0,
      vatId: null,
      nationalTaxNumber: null,
    });

    const response = await request("PATCH", both, {
      version: 0,
      vatId: { countryCode: "de", number: " de 000000001 " },
      nationalTaxNumber,
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(crmPartnerTaxIdentifiers.parse(response.json())).toEqual({
      version: 1,
      vatId,
      nationalTaxNumber,
    });
    const read = await request("GET", both);
    expect(read.headers["cache-control"]).toContain("no-store");
    expect(read.json()).toStrictEqual(response.json());
    const detail = await request("GET", both, undefined, "editor", "");
    const listing = await request("GET", "", undefined, "editor", "");
    for (const ordinaryRead of [detail, listing]) {
      expect(ordinaryRead.statusCode).toBe(200);
      expect(ordinaryRead.body).not.toContain(vatId.number);
      expect(ordinaryRead.body).not.toContain(nationalTaxNumber.number);
      expect(ordinaryRead.body).not.toContain(legacyTaxId);
    }
    const before = await scoped(workspaceId, projectId, async (tx) => ({
      partner: await tx.financeCounterparty.findUniqueOrThrow({
        where: { id: both },
        select: { taxId: true, roles: true, version: true },
      }),
      events: await tx.auditEvent.findMany({
        where: {
          action: "crm.partner.tax_identifiers_updated",
          resourceId: both,
        },
        select: { metadata: true },
      }),
    }));
    expect(before.partner).toEqual({
      taxId: legacyTaxId,
      roles: ["customer", "supplier"],
      version: 1,
    });
    expect(before.events).toEqual([
      {
        metadata: {
          version: 1,
          fields: [
            "vatCountryCode",
            "vatNumber",
            "nationalCountryCode",
            "nationalTaxNumber",
          ],
        },
      },
    ]);
    expect(
      (await request("PATCH", both, { version: 0, vatId: null })).statusCode,
    ).toBe(409);
    expect(
      (await request("PATCH", both, { version: 1, vatId })).json(),
    ).toStrictEqual(read.json());
    expect(
      (await request("PATCH", both, { version: 1, vatId: null })).json(),
    ).toEqual({
      version: 2,
      vatId: null,
      nationalTaxNumber,
    });
  });

  it("accepts scoped customer and supplier registrations and validates types, issuer, and format", async () => {
    const customerResponse = await request("PATCH", customer, {
      version: 0,
      vatId: { countryCode: "GR", number: "el000000003" },
    });
    expect(customerResponse.statusCode, customerResponse.body).toBe(200);
    const supplierResponse = await request("PATCH", supplier, {
      version: 0,
      vatId: { countryCode: "GB", number: "xi 000000002" },
    });
    expect(supplierResponse.statusCode, supplierResponse.body).toBe(200);
    expect(supplierResponse.json().vatId).toEqual({
      countryCode: "GB",
      number: "XI000000002",
    });
    for (const invalid of [
      { version: 1, vatId: { countryCode: "XX", number: "XX000000002" } },
      { version: 1, vatId: { countryCode: "DE", number: "FR000000002" } },
      { version: 1, vatId: { countryCode: "DE", number: "DE00000002" } },
      { version: 1, vatId: { countryCode: "FR", number: "FRABC" } },
      { version: 1, nationalTaxNumber: { countryCode: "US", number: "AB" } },
      {
        version: 1,
        nationalTaxNumber: { countryCode: "US", number: "123\n456" },
      },
      { version: 1, taxId: "legacy value" },
    ]) {
      const response = await request("PATCH", supplier, invalid);
      expect(response.statusCode, response.body).toBe(400);
      expect(response.body).not.toContain("XX000000002");
      expect(response.body).not.toContain("FR000000002");
    }
    expect((await request("GET", supplier)).json()).toStrictEqual(
      supplierResponse.json(),
    );
  });

  it("preserves owner-managed tax data on delete and allows deleting a cleared partner", async () => {
    const id = randomUUID();
    await scoped(workspaceId, projectId, (tx) =>
      tx.financeCounterparty.create({
        data: {
          id,
          workspaceId,
          projectId,
          name: "Unreferenced tax partner",
          normalizedName: "unreferenced tax partner",
          roles: ["customer"],
        },
      }),
    );
    const recorded = await request("PATCH", id, {
      version: 0,
      nationalTaxNumber,
    });
    expect(recorded.statusCode, recorded.body).toBe(200);
    const denied = await deleteAsEditor(id);
    expect(denied.statusCode, denied.body).toBe(409);
    expect(denied.json().error.code).toBe("PARTNER_MASTER_IN_USE");
    expect(denied.body).not.toContain(nationalTaxNumber.number);
    expect((await request("GET", id)).json()).toEqual(recorded.json());

    const cleared = await request("PATCH", id, {
      version: 1,
      nationalTaxNumber: null,
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    const deleted = await deleteAsEditor(id);
    expect(deleted.statusCode, deleted.body).toBe(200);
    expect(deleted.json()).toEqual({ id, deleted: true });
    expect((await request("GET", id)).statusCode).toBe(404);
  });

  it("denies anonymous and non-owner callers, cross-project objects and writes to blocked partners", async () => {
    expect((await request("GET", both, undefined, null)).statusCode).toBe(401);
    for (const role of ["editor", "viewer"] as const) {
      expect((await request("GET", both, undefined, role)).statusCode).toBe(
        403,
      );
      expect(
        (await request("PATCH", both, { version: 2, vatId }, role)).statusCode,
      ).toBe(403);
    }
    expect((await request("GET", foreign)).statusCode).toBe(404);
    expect(
      (await request("PATCH", foreign, { version: 0, vatId })).statusCode,
    ).toBe(404);
    expect(
      (await request("PATCH", blocked, { version: 0, vatId })).statusCode,
    ).toBe(409);
    expect(
      await scoped(workspaceId, siblingId, (tx) =>
        tx.crmPartnerTaxIdentifiers.count(),
      ),
    ).toBe(0);
    await scoped(workspaceId, projectId, (tx) =>
      tx.projectModule.updateMany({
        where: { projectId, moduleId: "crm" },
        data: { enabled: false },
      }),
    );
    try {
      expect((await request("GET", both)).statusCode).toBe(404);
    } finally {
      await scoped(workspaceId, projectId, (tx) =>
        tx.projectModule.updateMany({
          where: { projectId, moduleId: "crm" },
          data: { enabled: true },
        }),
      );
    }
  });
});
