import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import {
  crmPartnerNote,
  crmPartnerNotes,
} from "../../../packages/schemas/src/crm-partner-notes.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";

const privateText = "Synthetic confidential note <script>literal text</script>";
const roles = ["owner", "editor", "viewer"] as const;
type Role = (typeof roles)[number];

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02 CRM partner notes", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let scope: Scope;
  let siblingId: string;
  let cust: string;
  let both: string;
  let supplier: string;
  let foreign: string;
  const users = new Map<Role, { id: string; cookie: string }>();

  function request(
    method: "GET" | "POST",
    partner: string,
    endpoint: string,
    payload?: unknown,
    role: Role | null = "owner",
  ) {
    return app.inject({
      method,
      url: `/api/projects/${scope.projectId}/crm/partners/${partner}/notes${endpoint}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        ...(role ? { cookie: users.get(role)!.cookie } : {}),
      },
      ...(payload ? { payload } : {}),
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
      const email = `ap02-crm-notes-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Notes ${role}` },
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 122}`,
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
        name: "Synthetic CRM notes",
        members: {
          create: roles.map((role) => ({
            role: role === "owner" ? "owner" : "viewer",
            userId: users.get(role)!.id,
          })),
        },
      },
    });
    const project = await authDb.project.create({
      data: {
        workspaceId: workspace.id,
        name: "CRM notes",
        members: {
          create: (["editor", "viewer"] as const).map((role) => ({
            role,
            userId: users.get(role)!.id,
          })),
        },
      },
    });
    const sibling = await authDb.project.create({
      data: { workspaceId: workspace.id, name: "Sibling CRM notes" },
    });
    siblingId = sibling.id;
    scope = {
      projectId: project.id,
      workspaceId: workspace.id,
      userId: users.get("owner")!.id,
      role: "owner",
    };
    cust = randomUUID();
    both = randomUUID();
    supplier = randomUUID();
    foreign = randomUUID();
    await scoped(workspace.id, project.id, async (tx) => {
      const tenant = { workspaceId: workspace.id, projectId: project.id };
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
          { id: cust, name: "Customer only", roles: ["customer"] },
          {
            id: both,
            name: "Both commercial roles",
            roles: ["supplier", "customer"],
          },
          { id: supplier, name: "Supplier only", roles: ["supplier"] },
        ].map((partner) => ({
          ...partner,
          ...tenant,
          normalizedName: partner.name.toLowerCase(),
        })),
      });
    });
    await scoped(workspace.id, siblingId, async (tx) => {
      await tx.financeCounterparty.create({
        data: {
          id: foreign,
          workspaceId: workspace.id,
          projectId: siblingId,
          name: "Foreign customer",
          normalizedName: "foreign customer",
          roles: ["customer"],
        },
      });
    });
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    if (scope)
      await authDb.workspace.deleteMany({ where: { id: scope.workspaceId } });
    await authDb.user.deleteMany({
      where: { id: { in: [...users.values()].map(({ id }) => id) } },
    });
    vi.unstubAllEnvs();
  });

  it("list and create require the CRM audience, the matching role and exact partner", async () => {
    const conversation = {
      requestId: randomUUID(),
      kind: "conversation",
      body: privateText,
      occurredOn: "2026-01-02",
    };
    const accepted = await request("POST", both, "", conversation, "editor");
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.headers["cache-control"]).toContain("no-store");
    const note = crmPartnerNote.parse(accepted.json());
    expect(note).toMatchObject({
      kind: "conversation",
      occurredOn: "2026-01-02",
      body: privateText,
      canRedact: true,
    });
    expect(accepted.body).not.toContain(users.get("editor")!.id);
    const replay = await request("POST", both, "", conversation, "editor");
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(note);
    expect(
      (
        await request(
          "POST",
          both,
          "",
          { ...conversation, body: "Changed" },
          "editor",
        )
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await request(
          "POST",
          both,
          "",
          { ...conversation, occurredOn: undefined },
          "editor",
        )
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await request(
          "POST",
          both,
          "",
          { ...conversation, occurredOn: "2026-02-31" },
          "editor",
        )
      ).statusCode,
    ).toBe(400);

    const list = (id: string, kind: string, role: Role | null = "owner") =>
      request("GET", id, `?kind=${kind}`, undefined, role);
    expect((await list(both, "conversation", null)).statusCode).toBe(401);
    expect((await list(both, "conversation", "viewer")).statusCode).toBe(403);
    expect((await list(foreign, "conversation")).statusCode).toBe(404);
    expect((await list(cust, "supplier_internal")).statusCode).toBe(404);
    expect((await list(supplier, "conversation")).statusCode).toBe(404);
    expect(
      (
        await request("POST", cust, "", {
          requestId: randomUUID(),
          kind: "supplier_internal",
          body: "Wrong audience",
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await request("POST", both, "", {
          requestId: randomUUID(),
          kind: "supplier_internal",
          body: "Supplier-only detail",
        })
      ).statusCode,
    ).toBe(200);
    const customer = await list(both, "customer_internal");
    expect(customer.statusCode).toBe(200);
    expect(crmPartnerNotes.parse(customer.json()).items).toEqual([]);
    const supplierNotes = await list(both, "supplier_internal");
    expect(supplierNotes.body).not.toContain(privateText);
    const survey = await list(both, "conversation");
    expect(survey.body).not.toContain("Supplier-only detail");
    expect(survey.headers["cache-control"]).toContain("no-store");
  });

  it("pages only matching notes and leaves a content-free exact redaction", async () => {
    const input = {
      requestId: randomUUID(),
      kind: "customer_internal",
      body: privateText,
    };
    const first = await request("POST", cust, "", input);
    expect(first.statusCode, first.body).toBe(200);
    const note = crmPartnerNote.parse(first.json());
    const second = await request("POST", cust, "", {
      ...input,
      requestId: randomUUID(),
      body: "Second",
    });
    expect(second.statusCode).toBe(200);
    const page = crmPartnerNotes.parse(
      (await request("GET", cust, "?kind=customer_internal&limit=1")).json(),
    );
    expect(page.items).toHaveLength(1);
    expect(page.next).not.toBeNull();
    const cursor = new URLSearchParams({
      kind: "customer_internal",
      limit: "1",
      afterId: page.next!.id,
      afterCreatedAt: page.next!.createdAt,
    });
    const following = crmPartnerNotes.parse(
      (await request("GET", cust, `?${cursor}`)).json(),
    );
    expect(following.items).toHaveLength(1);
    expect(following.items[0]?.id).not.toBe(page.items[0]?.id);
    expect(following.next).toBeNull();

    const endpoint = `/${note.id}/redact`;
    expect((await request("POST", both, endpoint)).statusCode).toBe(404);
    expect(
      (await request("POST", cust, endpoint, undefined, "editor")).statusCode,
    ).toBe(403);
    expect(
      (await request("POST", cust, endpoint, undefined, "viewer")).statusCode,
    ).toBe(403);
    const redaction = await request("POST", cust, endpoint);
    expect(redaction.statusCode, redaction.body).toBe(200);
    expect(crmPartnerNote.parse(redaction.json())).toMatchObject({
      id: note.id,
      body: null,
      canRedact: false,
      redactedAt: expect.any(String),
    });
    expect((await request("POST", cust, endpoint)).json()).toEqual(
      redaction.json(),
    );
    expect((await request("POST", cust, "", input)).json()).toEqual(
      redaction.json(),
    );
    expect(
      (await request("GET", cust, "?kind=customer_internal")).body,
    ).not.toContain(privateText);

    const counts = await scoped(
      scope.workspaceId,
      scope.projectId,
      async (tx) => ({
        audit: await tx.auditEvent.findMany({
          where: { projectId: scope.projectId, resourceId: note.id },
          select: { action: true, metadata: true },
          orderBy: { action: "asc" },
        }),
        related: await tx.crmPartnerNote.findFirst({
          where: { id: note.id },
          select: { body: true },
        }),
      }),
    );
    expect(counts.audit).toEqual([
      { action: "crm.partner_note.created", metadata: {} },
      { action: "crm.partner_note.redacted", metadata: {} },
    ]);
    expect(counts.related?.body).toBeNull();
    const foreignRead = await scoped(scope.workspaceId, siblingId, (tx) =>
      tx.crmPartnerNote.findFirst({ where: { id: note.id } }),
    );
    expect(foreignRead).toBeNull();
  });

  it("retains existing notes on a CRM block and honors the active module gate", async () => {
    const input = {
      requestId: randomUUID(),
      kind: "supplier_internal",
      body: "Synthetic supplier record before blocking",
    };
    const created = await request("POST", supplier, "", input, "editor");
    expect(created.statusCode, created.body).toBe(200);
    const note = crmPartnerNote.parse(created.json());
    const tenant = {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
    };
    const setBlocked = (blocked: boolean) =>
      scoped(tenant.workspaceId, tenant.projectId, (tx) =>
        tx.financeCounterparty.updateMany({
          where: { ...tenant, id: supplier },
          data: { blockedAt: blocked ? new Date() : null },
        }),
      );
    const setEnabled = (enabled: boolean) =>
      scoped(tenant.workspaceId, tenant.projectId, (tx) =>
        tx.projectModule.updateMany({
          where: { ...tenant, moduleId: "crm" },
          data: { enabled },
        }),
      );
    const notesQuery = "?kind=supplier_internal";
    const redact = `/${note.id}/redact`;
    await setBlocked(true);
    try {
      const denied = await request(
        "POST",
        supplier,
        "",
        { ...input, requestId: randomUUID() },
        "editor",
      );
      expect(denied.statusCode, denied.body).toBe(409);
      expect(denied.body).not.toContain(input.body);
      const current = await request("GET", supplier, notesQuery);
      expect(current.statusCode).toBe(200);
      expect(crmPartnerNotes.parse(current.json()).items).toContainEqual(note);
      await setEnabled(false);
      try {
        expect((await request("GET", supplier, notesQuery)).statusCode).toBe(
          404,
        );
        expect((await request("POST", supplier, redact)).statusCode).toBe(404);
      } finally {
        await setEnabled(true);
      }
      const removed = await request("POST", supplier, redact, {}, "editor");
      expect(removed.statusCode, removed.body).toBe(200);
      expect(crmPartnerNote.parse(removed.json())).toMatchObject({
        id: note.id,
        body: null,
        canRedact: false,
      });
    } finally {
      await setBlocked(false);
    }
  });
});
