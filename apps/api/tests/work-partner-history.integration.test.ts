import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import {
  workPartnerHistoryView,
  workPartnerTaskLinkView,
} from "../../../packages/schemas/src/work-partner-history.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

const privateText = "synthetic restricted task content";
const at = "2026-03-15T10:11:12.123Z";
const relation = {
  sourceType: "work.task",
  targetType: "crm.partner",
  relation: "relates_to",
  createdByKind: "user",
} as const;

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02 Work task history by partner", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let workspaceId: string;
  let projectId: string;
  let sibling: string;
  let disabledWork: string;
  let disabledCrm: string;
  let primary: string;
  let secondary: string;
  let siblingPartner: string;
  let partnerWithoutWork: string;
  let partnerWithoutCrm: string;
  const people = new Map<"owner" | "editor", { id: string; cookie: string }>();

  function call(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    {
      actor = "owner",
      project = projectId,
      payload,
    }: { actor?: "owner" | "editor"; project?: string; payload?: object } = {},
  ) {
    return app.inject({
      method,
      url: `/api/projects/${project}/work${path}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: people.get(actor)!.cookie,
      },
      ...(payload ? { payload } : {}),
    });
  }

  function history(partnerId = primary, query = "", options = {}) {
    return call(
      "GET",
      `/partners/${partnerId}/history${query ? `?${query}` : ""}`,
      options,
    );
  }

  function link(
    partnerId: string,
    taskNumber: number,
    actor: "owner" | "editor" = "owner",
  ) {
    return call("POST", `/partners/${partnerId}/tasks`, {
      actor,
      payload: { taskNumber },
    });
  }

  function unlink(
    partnerId: string,
    linkId: string,
    actor: "owner" | "editor" = "owner",
  ) {
    return call("DELETE", `/partners/${partnerId}/tasks/${linkId}`, { actor });
  }

  async function page(response = history()) {
    const result = await response;
    expect(result.statusCode, result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    return workPartnerHistoryView.parse(result.json());
  }

  async function linked(response: ReturnType<typeof link>) {
    const result = await response;
    expect(result.statusCode, result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    return workPartnerTaskLinkView.parse(result.json());
  }

  async function task(title: string, path = "/tasks", project = projectId) {
    const response = await call("POST", path, {
      project,
      payload: { title, description: privateText },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ id: string; number: number; version: number }>();
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_CRM: "true",
      ORBIT_WORK: "true",
      ORBIT_FINANCE: "false",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);
    app = await buildServer();

    for (const [index, actor] of (["owner", "editor"] as const).entries()) {
      const email = `ap02-work-history-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Work history ${actor}` },
      });
      const result = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 90}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(result.statusCode, result.body).toBe(200);
      const cookies = result.headers["set-cookie"];
      people.set(actor, {
        id: user.id,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((cookie) => cookie!.split(";")[0])
          .join("; "),
      });
    }
    const owner = people.get("owner")!.id;
    const editor = people.get("editor")!.id;
    workspaceId = (
      await authDb.workspace.create({
        data: {
          name: "Synthetic Work history workspace",
          members: {
            create: [
              { userId: owner, role: "owner" },
              { userId: editor, role: "viewer" },
            ],
          },
        },
      })
    ).id;

    async function project(name: string, work: boolean, crm: boolean) {
      const { id } = await authDb.project.create({
        data: {
          workspaceId,
          name,
          members: { create: { userId: editor, role: "editor" } },
        },
      });
      await scoped(workspaceId, id, (tx) =>
        tx.projectModule.createMany({
          data: [
            { moduleId: "work", enabled: work },
            { moduleId: "crm", enabled: crm },
          ].map((module) => ({
            ...module,
            workspaceId,
            projectId: id,
            moduleVersion: "1.0.0",
          })),
        }),
      );
      return id;
    }

    async function partner(projectId: string, key: string) {
      return (
        await scoped(workspaceId, projectId, (tx) =>
          tx.financeCounterparty.create({
            data: {
              workspaceId,
              projectId,
              id: randomUUID(),
              name: `Synthetic Work history partner ${key}`,
              normalizedName: `synthetic work history partner ${key}`,
              roles: ["customer"],
            },
          }),
        )
      ).id;
    }

    projectId = await project("Work history", true, true);
    sibling = await project("Sibling project", true, true);
    disabledWork = await project("Work disabled", false, true);
    disabledCrm = await project("CRM disabled", true, false);
    primary = await partner(projectId, "primary");
    secondary = await partner(projectId, "secondary");
    siblingPartner = await partner(sibling, "sibling");
    partnerWithoutWork = await partner(disabledWork, "disabled-work");
    partnerWithoutCrm = await partner(disabledCrm, "disabled-crm");
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    if (workspaceId)
      await authDb.workspace.deleteMany({ where: { id: workspaceId } });
    await authDb.user.deleteMany({
      where: { id: { in: [...people.values()].map(({ id }) => id) } },
    });
    setEntitlementsResolver();
    vi.unstubAllEnvs();
  });

  it("uses explicit shared links before paging, with stable cursors and native archive status", async () => {
    const first = await task("First project task");
    const second = await task("Second project task");
    const unrelated = await task("Unrelated project task");
    const personal = await task("Restricted personal task", "/personal-tasks");
    const settings = (await call("GET", "/settings")).json();
    const update = await call("PUT", "/settings", {
      payload: {
        ...settings,
        settings: {
          ...settings.settings,
          teams: [
            {
              key: "team",
              name: "Synthetic team",
              memberUserIds: [people.get("owner")!.id],
            },
          ],
        },
      },
    });
    expect(update.statusCode, update.body).toBe(200);
    const handoff = await call(
      "POST",
      `/personal-tasks/${personal.id}/handoff`,
      {
        payload: {
          confirmed: true,
          teamKey: "team",
          assigneeUserId: people.get("owner")!.id,
          title: "Restricted team task",
        },
      },
    );
    expect(handoff.statusCode, handoff.body).toBe(200);
    const team = handoff.json<{ id: string; number: number }>();

    expect((await page()).items).toEqual([]);
    const firstLink = await linked(link(primary, first.number));
    await linked(link(primary, second.number));
    const archived = await call("POST", `/tasks/${first.id}/archive`, {
      payload: { expectedVersion: first.version },
    });
    expect(archived.statusCode, archived.body).toBe(200);

    await scoped(workspaceId, projectId, async (tx) => {
      await tx.workTask.updateMany({
        where: { id: { in: [first.id, second.id] } },
        data: { createdAt: new Date(at) },
      });
      await tx.objectLink.createMany({
        data: [
          { sourceId: personal.id, targetId: primary },
          { sourceId: team.id, targetId: primary },
          {
            sourceId: unrelated.id,
            targetId: primary,
            createdByKind: "system",
          },
          { sourceId: unrelated.id, targetId: primary, relation: "implements" },
          { sourceId: unrelated.id, targetId: secondary },
        ].map((row) => ({
          workspaceId,
          projectId,
          id: randomUUID(),
          ...relation,
          ...row,
        })),
      });
    });

    for (const hidden of [personal, team]) {
      const native = await call("GET", `/tasks/${hidden.id}`);
      expect(native.statusCode, native.body).toBe(200);
      expect(native.headers["cache-control"]).toBe("private, no-store");
      expect(native.json().links).toEqual([]);
      expect((await link(primary, hidden.number)).statusCode).toBe(404);
      expect((await call("GET", `/tasks/${hidden.id}/links`)).statusCode).toBe(
        404,
      );
      expect(
        (
          await call("POST", `/tasks/${hidden.id}/links`, {
            payload: {
              targetType: "crm.partner",
              targetId: secondary,
              relation: "relates_to",
            },
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await call("POST", `/tasks/${second.id}/links`, {
            payload: {
              targetType: "work.task",
              targetId: hidden.id,
              relation: "relates_to",
            },
          })
        ).statusCode,
      ).toBe(404);
    }
    const lookup = (
      await call("GET", "/link-targets?type=work.task&q=Restricted")
    ).json();
    expect(lookup.items).toEqual([]);

    const firstPage = await page(history(primary, "limit=1"));
    const newest = firstPage.items[0]!;
    expect(firstPage.next).toEqual({ createdAt: at, id: newest.id });
    const query = new URLSearchParams({
      limit: "1",
      afterCreatedAt: at,
      afterId: newest.id,
    });
    const lastPage = await page(history(primary, query.toString()));
    expect(lastPage.next).toBeNull();
    const rows = [...firstPage.items, ...lastPage.items];
    expect(rows.map(({ id }) => id)).toEqual(
      [first.id, second.id].sort().reverse(),
    );
    expect(rows.find(({ id }) => id === first.id)).toStrictEqual({
      id: first.id,
      linkId: firstLink.linkId,
      number: first.number,
      title: "First project task",
      statusCategory: "todo",
      createdAt: at,
      updatedAt: expect.any(String),
      archivedAt: expect.any(String),
    });
    expect((await history()).body).not.toContain(privateText);
  });

  it("makes attach idempotent and scopes unlink to the selected partner and task", async () => {
    const row = await task("Project task for attachment replay");
    const [first, replay] = await Promise.all([
      linked(link(primary, row.number)),
      linked(link(primary, row.number)),
    ]);
    expect(first).toEqual(replay);
    const second = await linked(link(secondary, row.number));
    expect(second.linkId).not.toBe(first.linkId);
    expect((await unlink(secondary, first.linkId)).statusCode).toBe(404);
    expect((await unlink(primary, first.linkId)).json()).toEqual({
      linkId: first.linkId,
      removed: true,
    });
    expect((await unlink(primary, first.linkId)).statusCode).toBe(404);
    expect((await page()).items.map(({ id }) => id)).not.toContain(row.id);
    expect(
      (await page(history(secondary))).items.map(({ id }) => id),
    ).toContain(row.id);
    expect((await call("GET", `/tasks/${row.id}`)).json().task.id).toBe(row.id);

    expect((await history(siblingPartner)).statusCode).toBe(404);
    expect((await link(siblingPartner, row.number)).statusCode).toBe(404);
    const foreign = await task("Sibling project task", "/tasks", sibling);
    expect(
      (
        await call("POST", `/tasks/${foreign.id}/links`, {
          payload: {
            targetType: "crm.partner",
            targetId: primary,
            relation: "relates_to",
          },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await history(partnerWithoutWork, "", { project: disabledWork }))
        .statusCode,
    ).toBe(404);
    expect(
      (await history(partnerWithoutCrm, "", { project: disabledCrm }))
        .statusCode,
    ).toBe(404);
    expect(
      (await history(primary, "afterCreatedAt=" + encodeURIComponent(at)))
        .statusCode,
    ).toBe(400);
    expect((await link(primary, 2_147_483_648)).statusCode).toBe(400);
  });

  it("uses current independent module roles and guards generic canonical mutations", async () => {
    const row = await task("Project task for role revocation");
    const request = {
      targetType: "crm.partner",
      targetId: primary,
      relation: "relates_to",
    };
    const attachment = await linked(link(primary, row.number, "editor"));
    const visible = await call("GET", `/tasks/${row.id}/links`, {
      actor: "editor",
    });
    expect(visible.json().items.map(({ id }: { id: string }) => id)).toContain(
      attachment.linkId,
    );
    expect(
      (
        await call("POST", `/tasks/${row.id}/links`, {
          actor: "editor",
          payload: request,
        })
      ).json(),
    ).toEqual({ id: attachment.linkId });

    for (const moduleId of ["work", "crm"]) {
      const key = { projectId, userId: people.get("editor")!.id, moduleId };
      await authDb.projectMemberModuleRole.create({
        data: { ...key, workspaceId, role: "viewer" },
      });
      const options = { actor: "editor" as const };
      try {
        expect((await link(primary, row.number, "editor")).statusCode).toBe(
          403,
        );
        expect(
          (await unlink(primary, attachment.linkId, "editor")).statusCode,
        ).toBe(403);
        expect(
          (
            await call("POST", `/tasks/${row.id}/links`, {
              ...options,
              payload: request,
            })
          ).statusCode,
        ).toBe(403);
        expect(
          (await call("DELETE", `/links/${attachment.linkId}`, options))
            .statusCode,
        ).toBe(403);
        if (moduleId === "work") {
          await page(history(primary, "", options));
          await authDb.projectMemberModuleRole.update({
            where: { projectId_userId_moduleId: key },
            data: { role: "none" },
          });
          expect((await history(primary, "", options)).statusCode).toBe(404);
          expect(
            (await call("GET", `/tasks/${row.id}`, options)).statusCode,
          ).toBe(404);
        } else {
          expect((await history(primary, "", options)).statusCode).toBe(403);
          const native = await call("GET", `/tasks/${row.id}`, options);
          expect(native.statusCode, native.body).toBe(200);
          expect(native.json().links).toEqual([]);
          const generic = await call("GET", `/tasks/${row.id}/links`, options);
          expect(generic.json().items).toEqual([]);
        }
      } finally {
        await authDb.projectMemberModuleRole.delete({
          where: { projectId_userId_moduleId: key },
        });
      }
    }
  });

  it("rejects unsupported partner links and hides legacy link metadata from readers without CRM access", async () => {
    const row = await task("Project task for partner link visibility");
    const path = `/tasks/${row.id}/links`;
    const unsupported = {
      targetType: "crm.partner",
      targetId: primary,
      relation: "documents",
    };
    const rejected = await call("POST", path, { payload: unsupported });
    expect(rejected.statusCode).toBe(422);
    expect(rejected.json()).toMatchObject({
      error: { code: "LINK_PAIR_UNSUPPORTED" },
    });

    const legacy = await scoped(workspaceId, projectId, (tx) =>
      tx.objectLink.create({
        data: {
          workspaceId,
          projectId,
          id: randomUUID(),
          sourceType: "work.task",
          sourceId: row.id,
          ...unsupported,
          createdByKind: "user",
          createdById: people.get("owner")!.id,
        },
      }),
    );
    const key = {
      projectId,
      userId: people.get("editor")!.id,
      moduleId: "crm",
    };
    await authDb.projectMemberModuleRole.create({
      data: { ...key, workspaceId, role: "viewer" },
    });
    try {
      const result = await call("GET", path, { actor: "editor" });
      expect(result.statusCode).toBe(200);
      expect(result.json()).toEqual({ items: [] });
      expect(result.body).not.toContain(primary);
      expect(result.body).not.toContain(legacy.id);
      expect(
        (await call("DELETE", `/links/${legacy.id}`, { actor: "editor" }))
          .statusCode,
      ).toBe(404);
    } finally {
      await authDb.projectMemberModuleRole.delete({
        where: { projectId_userId_moduleId: key },
      });
    }
  });

  it("rechecks the license for both modules using the same session", async () => {
    await page();
    const grant = defaultEntitlements();
    for (const moduleId of ["work", "crm"]) {
      const { [moduleId]: _disabled, ...modules } = grant.license!.modules;
      setEntitlementsResolver(() => ({
        ...grant,
        modulesAllowed: new Set(
          [...grant.modulesAllowed!].filter((allowed) => allowed !== moduleId),
        ),
        license: { ...grant.license!, modules },
      }));
      try {
        expect((await history()).statusCode).toBe(403);
      } finally {
        setEntitlementsResolver();
      }
    }
    await page();
  });
});
