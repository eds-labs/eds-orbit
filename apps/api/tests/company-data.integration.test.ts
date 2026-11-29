import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  authDb,
  closeDatabase,
  scoped,
} from "../../../packages/db/src/index.ts";
import {
  emptyCompanyProfile,
  type ProjectCompanyProfile,
} from "../../../packages/schemas/src/project-company-data.ts";
import { makeAuth } from "../src/auth.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { buildServer } from "../src/server.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const path = (projectId: string) =>
  `/api/management/projects/${projectId}/company-data`;
const primaryAccount = randomUUID();
const testIban = "DE89370400440532013000";
const profile: ProjectCompanyProfile = {
  ...emptyCompanyProfile,
  legalName: "EDS-Labs Testgesellschaft",
  legalForm: "Test-GmbH",
  address: {
    street: "Musterweg 12",
    addressLine2: "",
    city: "Musterstadt",
    region: "",
    postalCode: "12345",
    country: "de",
  },
  billingAddress: {
    street: "Testpost 3",
    addressLine2: "",
    city: "Teststadt",
    region: "",
    postalCode: "23456",
    country: "de",
  },
  taxNumber: "TEST-TAX-987654",
  vatId: "TEST-VAT-543210",
  registerName: "Testregister",
  registerNumber: "TEST-123456",
  bankAccounts: [
    {
      id: primaryAccount,
      holder: "EDS-Labs Testgesellschaft",
      bank: "Musterbank",
      kind: "iban",
      accountNumber: "de89 3704 0044 0532 0130 00",
      routingCode: "",
      bic: "testdeff",
      currency: "eur",
    },
    {
      id: randomUUID(),
      holder: "EDS-Labs Testgesellschaft",
      bank: "Fictional US Bank",
      kind: "local",
      accountNumber: "SYNTH123456",
      routingCode: "1234",
      bic: "",
      currency: "usd",
    },
  ],
  defaultBankAccountId: primaryAccount,
};

describe.skipIf(!enabled)("project company data", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let workspaceId: string,
    projectId: string,
    siblingId: string,
    outsideId: string,
    libraryId: string;
  let owner: string, editor: string, viewer: string, projectOwner: string;
  const workspaces: string[] = [];
  const users: string[] = [];
  const headers = (cookie?: string) => ({
    origin: process.env.APP_ORIGIN!,
    [CLIENT_IP_HEADER]: `198.18.${randomBytes(1)[0]}.${randomBytes(1)[0]}`,
    ...(cookie ? { cookie } : {}),
  });
  const request = (url: string, cookie?: string, payload?: object) =>
    app.inject({
      method: payload ? "PUT" : "GET",
      url,
      headers: headers(cookie),
      ...(payload ? { payload } : {}),
    });
  const save = (version: number, next: ProjectCompanyProfile) =>
    request(path(projectId), owner, { version, profile: next });
  const login = async (name: string) => {
    const email = `${randomUUID()}@example.invalid`;
    const password = randomBytes(24).toString("base64url");
    const { user } = await makeAuth().api.signUpEmail({
      body: { name, email, password },
    });
    users.push(user.id);
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      headers: headers(),
      payload: { email, password },
    });
    expect(response.statusCode).toBe(200);
    const set = response.headers["set-cookie"];
    const cookie = (Array.isArray(set) ? set : [set])
      .map((value) => value!.split(";")[0])
      .join("; ");
    return { id: user.id, cookie };
  };

  beforeAll(async () => {
    app = await buildServer();
    const first = await login("Synthetic organization owner");
    owner = first.cookie;
    const workspace = await authDb.workspace.create({
      data: {
        name: "Synthetic Orbit pilot",
        members: { create: { userId: first.id, role: "owner" } },
      },
    });
    const outside = await authDb.workspace.create({
      data: { name: "Unrelated test organization" },
    });
    workspaces.push(workspace.id, outside.id);
    workspaceId = workspace.id;
    const createProject = async (id: string, name: string, kind = "project") =>
      (
        await authDb.project.create({
          data: { workspaceId: id, name, kind },
          select: { id: true },
        })
      ).id;
    projectId = await createProject(workspaceId, "EDS-Labs");
    siblingId = await createProject(workspaceId, "FamilyPlan Test");
    outsideId = await createProject(outside.id, "Unrelated Test");
    libraryId = await createProject(workspaceId, "Test Library", "library");
    for (const role of ["editor", "viewer", "owner"] as const) {
      const member = await login(`Synthetic project ${role}`);
      await authDb.workspaceMember.create({
        data: { workspaceId, userId: member.id, role: "viewer" },
      });
      await authDb.projectMember.create({
        data: { workspaceId, projectId, userId: member.id, role },
      });
      if (role === "editor") editor = member.cookie;
      if (role === "viewer") viewer = member.cookie;
      if (role === "owner") projectOwner = member.cookie;
    }
  });

  afterAll(async () => {
    await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await authDb.user.deleteMany({ where: { id: { in: users } } });
    await app?.close();
    await closeDatabase();
  });

  it("stores, masks, edits and clears an EDS-Labs test profile with a content-free audit", async () => {
    expect((await request(path(projectId), owner)).json()).toEqual({
      version: 0,
      profile: null,
    });
    const saved = await save(0, profile);
    expect(saved.statusCode).toBe(200);
    expect(saved.headers["cache-control"]).toBe("no-store");
    expect(saved.json()).toMatchObject({
      version: 1,
      profile: {
        legalName: profile.legalName,
        taxNumber: "•••• 7654",
        defaultBankAccountId: primaryAccount,
        bankAccounts: [
          { accountNumber: "•••• 3000", bic: "•••• DEFF" },
          { accountNumber: "•••• 3456", routingCode: "••••" },
        ],
      },
    });
    expect(saved.body).not.toContain(testIban);
    expect((await request(path(projectId), projectOwner)).json()).toEqual(
      saved.json(),
    );
    const edit = await request(`${path(projectId)}?view=edit`, owner);
    expect(edit.headers["cache-control"]).toBe("no-store");
    expect(edit.json()).toMatchObject({
      profile: {
        taxNumber: profile.taxNumber,
        address: { country: "DE" },
        bankAccounts: [
          { accountNumber: testIban, currency: "EUR" },
          { routingCode: "1234" },
        ],
      },
    });
    const scopedData = () =>
      scoped(workspaceId, projectId, async (tx) => ({
        record: await tx.projectCompanyData.findFirstOrThrow(),
        audit: await tx.auditEvent.findMany({
          where: { action: "project_company_data.update" },
          orderBy: { createdAt: "asc" },
        }),
      }));
    const { record } = await scopedData();
    for (const value of [
      testIban,
      profile.legalName,
      profile.taxNumber,
      profile.vatId,
      profile.address.street,
    ]) {
      expect(record.encryptedProfile).toBeTruthy();
      expect(record.encryptedProfile).not.toContain(value);
    }
    expect((await save(1, profile)).json().version).toBe(1);
    const updated = await save(1, {
      ...profile,
      taxNumber: "",
      bankAccounts: [profile.bankAccounts[1]!],
      defaultBankAccountId: null,
    });
    expect(updated.json()).toMatchObject({
      version: 2,
      profile: { taxNumber: "", defaultBankAccountId: null },
    });
    const events = (await scopedData()).audit;
    expect(events.map(({ metadata }) => metadata)).toMatchObject([
      {
        version: 1,
        fields: expect.arrayContaining(["taxNumber", "bankAccounts"]),
      },
      {
        version: 2,
        fields: ["taxNumber", "bankAccounts", "defaultBankAccountId"],
      },
    ]);
    expect(events[1]?.actorId).toBe(users[0]);
    expect(JSON.stringify(events)).not.toContain(profile.taxNumber);
    expect((await save(2, emptyCompanyProfile)).json()).toEqual({
      version: 3,
      profile: null,
    });
    expect((await scopedData()).record.encryptedProfile).toBeNull();
  });

  it("isolates projects and denies readers, editors and callers outside the project", async () => {
    const current = await request(path(projectId), owner);
    const seeded = await save(current.json().version, profile);
    expect(seeded.statusCode).toBe(200);
    const version = seeded.json().version;
    for (const [cookie, expected] of [
      [undefined, 401],
      [editor, 403],
      [viewer, 403],
    ] as const) {
      expect((await request(path(projectId), cookie)).statusCode).toBe(
        expected,
      );
      expect(
        (await request(`${path(projectId)}?view=edit`, cookie)).statusCode,
      ).toBe(expected);
      expect(
        (await request(path(projectId), cookie, { version, profile }))
          .statusCode,
      ).toBe(expected);
    }
    expect((await request(path(siblingId), owner)).json()).toEqual({
      version: 0,
      profile: null,
    });
    expect((await request(path(siblingId), projectOwner)).statusCode).toBe(404);
    expect(
      (await request(path(outsideId), owner, { version: 0, profile }))
        .statusCode,
    ).toBe(404);
    expect((await request(path(libraryId), owner)).statusCode).toBe(404);
    expect(
      await scoped(workspaceId, siblingId, (tx) =>
        tx.projectCompanyData.count({ where: { projectId } }),
      ),
    ).toBe(0);
    for (const [cookie, hasCapability] of [
      [owner, true],
      [projectOwner, true],
      [editor, false],
      [viewer, false],
    ] as const) {
      const caps = await request("/api/management/capabilities", cookie);
      expect(
        caps
          .json()
          .projects.find((p: { id: string }) => p.id === projectId)
          .capabilities.includes("project.company-data"),
      ).toBe(hasCapability);
    }
  });

  it("rejects invalid account data and concurrent edits without overwriting", async () => {
    const version: number = (await request(path(projectId), owner)).json()
      .version;
    const invalid = await save(version, {
      ...profile,
      bankAccounts: [
        {
          ...profile.bankAccounts[0]!,
          accountNumber: "DE00 0000 0000 0000 0000 00",
        },
      ],
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe("COMPANY_DATA_INVALID_IBAN");
    expect(invalid.body).not.toContain("DE00");
    const badDefault = await save(version, {
      ...profile,
      defaultBankAccountId: randomUUID(),
    });
    expect(badDefault.json().error.code).toBe("COMPANY_DATA_INVALID_ACCOUNTS");
    const writes = await Promise.all([
      save(version, {
        ...profile,
        legalName: "First concurrent synthetic name",
      }),
      save(version, {
        ...profile,
        legalName: "Second concurrent synthetic name",
      }),
    ]);
    expect(writes.map(({ statusCode }) => statusCode).sort()).toEqual([
      200, 409,
    ]);
    expect(
      writes.find(({ statusCode }) => statusCode === 409)?.json().error.code,
    ).toBe("COMPANY_DATA_CONFLICT");
    expect((await request(path(projectId), owner)).json().version).toBe(
      version + 1,
    );
    expect((await request(path(siblingId), owner)).json().profile).toBeNull();
    expect((await request("/api/me", owner)).body).not.toContain(
      profile.taxNumber,
    );
  });
});
