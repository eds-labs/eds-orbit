import {
  createWorkTask,
  workTaskAvailable,
} from "../src/modules/work/contract.ts";
import { timeAvailability } from "../src/modules/hr/time-availability.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  authDb,
  scoped,
  closeDatabase,
} from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";

const enabled = !!process.env.TEST_DATABASE_URL;
describe.skipIf(!enabled)("Independent Work extractions", () => {
  let app: Awaited<ReturnType<typeof buildServer>>,
    workspaceId: string,
    projectId: string,
    foreignId: string;
  const ids: Record<string, string> = {},
    cookies: Record<string, string> = {};
  const call = (
    who: string,
    method: "GET" | "POST" | "PUT",
    path: string,
    payload?: object,
    project = projectId,
  ) =>
    app.inject({
      method,
      url: `/api/projects/${project}${path}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: cookies[who]!,
        [CLIENT_IP_HEADER]: `198.18.${randomBytes(1)[0]}.9`,
      },
      ...(payload ? { payload } : {}),
    });
  beforeAll(async () => {
    for (const key of [
      "ORBIT_HR",
      "ORBIT_ASSETS",
      "ORBIT_QUALITY",
      "ORBIT_COLLABORATION",
      "ORBIT_MODULES",
      "ORBIT_MODULE_ROLES",
    ])
      vi.stubEnv(key, "true");
    vi.stubEnv("ORBIT_WORK", "false");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    app = await buildServer();
    for (const who of ["owner", "editor", "viewer"]) {
      const email = `${randomUUID()}@example.invalid`,
        password = randomBytes(24).toString("base64url");
      ids[who] = (
        await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic ${who}` },
        })
      ).user.id;
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        headers: {
          origin: process.env.APP_ORIGIN!,
          [CLIENT_IP_HEADER]: `198.18.${randomBytes(1)[0]}.7`,
        },
        payload: { email, password },
      });
      expect(response.statusCode, response.body).toBe(200);
      const set = response.headers["set-cookie"];
      cookies[who] = (Array.isArray(set) ? set : [set])
        .map((v) => v!.split(";")[0])
        .join("; ");
    }
    workspaceId = (
      await authDb.workspace.create({
        data: {
          name: "Synthetic independent modules",
          members: {
            create: Object.entries(ids).map(([who, userId]) => ({
              userId,
              role: who === "owner" ? "owner" : "viewer",
            })),
          },
        },
      })
    ).id;
    projectId = (
      await authDb.project.create({
        data: { workspaceId, name: "Independent modules" },
      })
    ).id;
    foreignId = (
      await authDb.project.create({
        data: { workspaceId, name: "Other project" },
      })
    ).id;
    for (const role of ["editor", "viewer"] as const)
      await authDb.projectMember.create({
        data: { workspaceId, projectId, userId: ids[role]!, role },
      });
    await scoped(workspaceId, projectId, async (tx) => {
      await tx.projectModule.createMany({
        data: ["hr", "assets", "quality", "collaboration"].map((moduleId) => ({
          workspaceId,
          projectId,
          moduleId,
          enabled: true,
          moduleVersion: "1.0.0",
        })),
      });
    });
    await authDb.projectMemberModuleRole.create({
      data: {
        workspaceId,
        projectId,
        userId: ids.editor!,
        moduleId: "work",
        role: "none",
        changedBy: ids.owner!,
      },
    });
    await authDb.projectMemberModuleRole.createMany({
      data: ["hr", "assets", "quality", "collaboration"].map((moduleId) => ({
        workspaceId,
        projectId,
        userId: ids.editor!,
        moduleId,
        role: "editor",
        changedBy: ids.owner!,
      })),
    });
  });
  afterAll(async () => {
    if (workspaceId)
      await authDb.workspace.delete({ where: { id: workspaceId } });
    await authDb.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await app?.close();
    await closeDatabase();
    vi.unstubAllEnvs();
  });
  it("HR works without Work but never grants owners implicit personnel access", async () => {
    expect((await call("owner", "POST", "/hr/employees", {})).statusCode).toBe(
      403,
    );
    expect(
      (
        await call("owner", "POST", "/hr/access", {
          userId: ids.editor,
          active: true,
          confirmed: true,
        })
      ).statusCode,
    ).toBe(200);
    const created = await call("editor", "POST", "/hr/employees", {
      userId: ids.editor,
      managerId: ids.owner,
      timeZone: "Europe/Berlin",
      scheduledMinutes: 480,
      personnel: {
        displayName: "Synthetic employee",
        notes: "PRIVATE-HR-NOTE",
      },
    });
    expect(created.statusCode, created.body).toBe(200);
    const owner = await call("owner", "GET", "/hr");
    expect(owner.statusCode).toBe(200);
    expect(owner.body).not.toContain("PRIVATE-HR-NOTE");
    expect(
      (await call("editor", "GET", "/work/personnel")).json().employees,
    ).toHaveLength(1);
    expect(
      (await call("editor", "GET", "/hr", undefined, foreignId)).statusCode,
    ).toBe(404);
    expect((await call("editor", "GET", "/work/overview")).statusCode).toBe(
      404,
    );
  });
  it("Assets runs without Work, denies viewers and keeps data after reactivation", async () => {
    const body = {
      inventoryNumber: "MOD-1",
      serialNumber: "SYNTHETIC",
      assetType: "Laptop",
      location: "Office",
    };
    expect(
      (await call("viewer", "POST", "/assets/equipment", body)).statusCode,
    ).toBe(403);
    const created = await call("editor", "POST", "/assets/equipment", body);
    expect(created.statusCode, created.body).toBe(200);
    expect(
      (await call("editor", "GET", "/work/equipment")).json().items,
    ).toHaveLength(1);
    await call("owner", "PUT", "/modules/assets", { enabled: false });
    expect((await call("editor", "GET", "/assets/equipment")).statusCode).toBe(
      404,
    );
    expect((await call("editor", "GET", "/work/equipment")).statusCode).toBe(
      404,
    );
    await call("owner", "PUT", "/modules/assets", { enabled: true });
    expect(
      (await call("editor", "GET", "/assets/equipment")).json().items[0].id,
    ).toBe(created.json().id);
  });
  it("Collaboration messages work without Work and task conversion cannot bypass Work", async () => {
    const created = await call("editor", "POST", "/collaboration/rooms", {
      kind: "channel",
      title: "Independent",
      memberIds: [ids.owner],
    });
    expect(created.statusCode, created.body).toBe(200);
    const room = created.json();
    const message = await call(
      "editor",
      "POST",
      `/collaboration/rooms/${room.id}/messages`,
      { body: "Synthetic message" },
    );
    expect(message.statusCode, message.body).toBe(200);
    expect(
      (await call("viewer", "GET", `/collaboration/rooms/${room.id}/messages`))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await call(
          "editor",
          "POST",
          `/collaboration/messages/${message.json().id}/task`,
          { confirmed: true, title: "No bypass" },
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (await call("editor", "GET", `/work/rooms/${room.id}/messages`)).json()
        .items,
    ).toHaveLength(1);
  });
  it("Collaboration editor cannot inherit write access into Work from a viewer project role", async () => {
    vi.stubEnv("ORBIT_WORK", "true");
    await call("owner", "PUT", "/modules/work", { enabled: true });
    await authDb.projectMemberModuleRole.create({
      data: {
        workspaceId,
        projectId,
        userId: ids.viewer!,
        moduleId: "collaboration",
        role: "editor",
        changedBy: ids.owner!,
      },
    });
    try {
      const created = await call("viewer", "POST", "/collaboration/rooms", {
        kind: "channel",
        title: "Source editor only",
        memberIds: [],
      });
      expect(created.statusCode, created.body).toBe(200);
      const message = await call(
        "viewer",
        "POST",
        `/collaboration/rooms/${created.json().id}/messages`,
        { body: "No cross-module role escalation" },
      );
      expect(message.statusCode, message.body).toBe(200);
      const converted = await call(
        "viewer",
        "POST",
        `/collaboration/messages/${message.json().id}/task`,
        { confirmed: true, title: "Must not be created" },
      );
      expect(converted.statusCode, converted.body).toBe(403);
    } finally {
      await authDb.projectMemberModuleRole.updateMany({
        where: { projectId, userId: ids.viewer!, moduleId: "collaboration" },
        data: { role: "viewer" },
      });
      await call("owner", "PUT", "/modules/work", { enabled: false });
      vi.stubEnv("ORBIT_WORK", "false");
    }
  });
  it("rehydrates cached project roles and target overrides before public Work and HR contracts", async () => {
    vi.stubEnv("ORBIT_WORK", "true");
    await call("owner", "PUT", "/modules/work", { enabled: true });
    const userId = ids.viewer!;
    await authDb.projectMember.update({
      where: { projectId_userId: { projectId, userId } },
      data: { role: "editor" },
    });
    const cached: Scope = {
      workspaceId,
      projectId,
      userId,
      role: "editor",
      projectRole: "editor",
      moduleRoles: { work: "editor", hr: "editor" },
    };
    await authDb.projectMember.update({
      where: { projectId_userId: { projectId, userId } },
      data: { role: "viewer" },
    });
    const override = (moduleId: string, role: "editor" | "none") =>
      authDb.projectMemberModuleRole.upsert({
        where: { projectId_userId_moduleId: { projectId, userId, moduleId } },
        create: {
          workspaceId,
          projectId,
          userId,
          moduleId,
          role,
          changedBy: ids.owner!,
        },
        update: { role },
      });
    try {
      for (const projectRole of ["editor", "owner"] as const) {
        await expect(
          scoped(workspaceId, projectId, (tx) =>
            createWorkTask(
              tx,
              { ...cached, projectRole },
              { title: "Stale role must not create" },
            ),
          ),
        ).rejects.toMatchObject({ status: 403 });
      }
      await override("work", "editor");
      expect(
        await scoped(workspaceId, projectId, (tx) =>
          workTaskAvailable(tx, cached),
        ),
      ).toBe(true);
      await override("work", "none");
      await override("hr", "none");
      const staleOwner = { ...cached, projectRole: "owner" as const };
      await expect(
        scoped(workspaceId, projectId, (tx) =>
          createWorkTask(tx, staleOwner, {
            title: "Revoked target cannot inherit ownership",
          }),
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        scoped(workspaceId, projectId, (tx) =>
          timeAvailability(tx, staleOwner, {
            userId,
            startsAt: "2026-01-02T00:00:00Z",
            endsAt: "2026-01-03T00:00:00Z",
          }),
        ),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await authDb.projectMemberModuleRole.deleteMany({
        where: { projectId, userId, moduleId: { in: ["work", "hr"] } },
      });
      await call("owner", "PUT", "/modules/work", { enabled: false });
      vi.stubEnv("ORBIT_WORK", "false");
    }
  });
  it("Quality owns corrective measures when Work is unavailable", async () => {
    const documentId = await scoped(workspaceId, projectId, async (tx) => {
      const partner = await tx.financeCounterparty.create({
        data: {
          id: randomUUID(),
          workspaceId,
          projectId,
          name: "Synthetic",
          normalizedName: "synthetic",
        },
      });
      const company = await tx.crmCompany.create({
        data: {
          id: randomUUID(),
          workspaceId,
          projectId,
          name: "Synthetic",
          externalKey: "quality-fixture",
          counterpartyId: partner.id,
        },
      });
      const doc = await tx.clientDocument.create({
        data: {
          id: randomUUID(),
          workspaceId,
          projectId,
          companyId: company.id,
          title: "Released instruction",
          createdBy: ids.owner!,
        },
      });
      const file = await tx.file.create({
        data: {
          id: randomUUID(),
          workspaceId,
          projectId,
          moduleId: "crm",
          key: `synthetic/${randomUUID()}`,
          mime: "text/plain",
          size: 12,
          sha256: "a".repeat(64),
          encryption: "aes-256-gcm/v1",
          createdBy: ids.owner!,
        },
      });
      await tx.clientDocumentVersion.create({
        data: {
          id: randomUUID(),
          workspaceId,
          projectId,
          documentId: doc.id,
          number: 1,
          fileId: file.id,
          released: true,
        },
      });
      return doc.id;
    });
    await scoped(workspaceId, projectId, (tx) =>
      tx.workInstructionRevision.create({
        data: {
          id: randomUUID(),
          workspaceId,
          projectId,
          instructionKey: "standalone",
          number: 1,
          title: "Synthetic revision",
          text: "Inspect",
          steps: [{ key: "one", label: "Check" }],
          validFrom: new Date("2026-01-01"),
          releasedBy: ids.owner!,
          documentId,
          documentNumber: 1,
          fileSha256: "a".repeat(64),
        },
      }),
    );
    const created = await call("editor", "POST", "/quality/checks", {
      instructionKey: "standalone",
    });
    expect(created.statusCode, created.body).toBe(200);
    const result = await call(
      "editor",
      "POST",
      `/quality/checks/${created.json().id}/complete`,
      {
        expectedVersion: 1,
        confirmed: true,
        results: [
          {
            stepKey: "one",
            passed: false,
            evidence: "Synthetic finding",
            cause: "Synthetic cause",
            actionTitle: "Correct",
            assigneeUserId: ids.editor,
            dueDate: "2027-01-01",
          },
        ],
      },
    );
    expect(result.statusCode, result.body).toBe(200);
    const measure = result.json().measures[0];
    expect(measure.taskId).toBeNull();
    expect(
      (
        await call(
          "editor",
          "POST",
          `/quality/measures/${measure.id}/complete`,
          {},
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await call(
          "editor",
          "POST",
          `/quality/measures/${measure.id}/effectiveness`,
          { confirmed: true, evidence: "Self" },
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await call(
          "owner",
          "POST",
          `/quality/measures/${measure.id}/effectiveness`,
          { confirmed: true, evidence: "Independent" },
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await call(
          "editor",
          "GET",
          `/quality/checks/${created.json().id}/export`,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      await scoped(workspaceId, projectId, (tx) => tx.workTask.count()),
    ).toBe(0);
  });
  it("Quality editor retains a local measure without inheriting Work writes from its source role", async () => {
    vi.stubEnv("ORBIT_WORK", "true");
    await call("owner", "PUT", "/modules/work", { enabled: true });
    await authDb.projectMemberModuleRole.create({
      data: {
        workspaceId,
        projectId,
        userId: ids.viewer!,
        moduleId: "quality",
        role: "editor",
        changedBy: ids.owner!,
      },
    });
    const created = await call("viewer", "POST", "/quality/checks", {
      instructionKey: "standalone",
    });
    expect(created.statusCode, created.body).toBe(200);
    const completed = await call(
      "viewer",
      "POST",
      `/quality/checks/${created.json().id}/complete`,
      {
        expectedVersion: 1,
        confirmed: true,
        results: [
          {
            stepKey: "one",
            passed: false,
            evidence: "Viewer finding",
            cause: "Viewer cause",
            actionTitle: "Local only",
            assigneeUserId: ids.viewer,
            dueDate: "2027-01-01",
          },
        ],
      },
    );
    expect(completed.statusCode, completed.body).toBe(200);
    expect(completed.json().measures[0].taskId).toBeNull();
    expect(
      await scoped(workspaceId, projectId, (tx) => tx.workTask.count()),
    ).toBe(0);
  });
  it("reconciles Work allocations with HR attendance without duplicating personnel records", async () => {
    vi.stubEnv("ORBIT_WORK", "true");
    await authDb.projectMemberModuleRole.update({
      where: {
        projectId_userId_moduleId: {
          projectId,
          userId: ids.editor!,
          moduleId: "work",
        },
      },
      data: { role: "editor" },
    });
    expect(
      (await call("owner", "PUT", "/modules/work", { enabled: true }))
        .statusCode,
    ).toBe(200);
    const startsAt = "2026-01-02T08:00:00Z",
      endsAt = "2026-01-02T16:00:00Z";
    const attendance = await call("editor", "POST", "/hr/attendance", {
      startsAt,
      endsAt,
      breaks: [],
    });
    expect(attendance.statusCode, attendance.body).toBe(200);
    const task = await call("editor", "POST", "/work/tasks", {
      title: "Allocation only",
    });
    expect(task.statusCode, task.body).toBe(200);
    expect(
      (
        await call("editor", "POST", `/work/tasks/${task.json().id}/time`, {
          startsAt,
          minutes: 600,
          billable: true,
        })
      ).statusCode,
    ).toBe(200);
    const result = await call(
      "editor",
      "GET",
      "/work/time/reconciliation?" +
        new URLSearchParams({
          startsAt: "2026-01-02T00:00:00Z",
          endsAt: "2026-01-03T00:00:00Z",
        }),
    );
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json()).toMatchObject({
      kind: "project-allocation",
      allocatedMinutes: 600,
      availableMinutes: 480,
      exceedsAttendance: true,
    });
    expect((await call("editor", "GET", "/hr")).json().attendance).toHaveLength(
      1,
    );
    vi.stubEnv("ORBIT_HR", "false");
    const withoutHr = await call(
      "editor",
      "GET",
      "/work/time/reconciliation?" +
        new URLSearchParams({
          startsAt: "2026-01-02T00:00:00Z",
          endsAt: "2026-01-03T00:00:00Z",
        }),
    );
    expect(withoutHr.json()).toMatchObject({
      allocatedMinutes: 600,
      availableMinutes: null,
      attendanceStatus: "unavailable",
    });
    vi.stubEnv("ORBIT_HR", "true");
  });
});
