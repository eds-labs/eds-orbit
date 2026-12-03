import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped, type DbTx } from "../../../packages/db/src/index.ts";
import {
  calendarPartnerHistoryView,
  calendarPartnerLinkView,
} from "../../../packages/schemas/src/calendar-partner-history.ts";
import { makeAuth } from "../src/auth.ts";
import { collaborationSessionLinkType } from "../src/modules/collaboration/partner-history.ts";
import { linkPrune, linksOf } from "../src/platform/links/links.ts";
import { buildServer } from "../src/server.ts";

const actors = ["owner", "participant", "busy"] as const;
type Actor = (typeof actors)[number];
const startsAt = "2026-04-10T09:00:00.000Z";
const privateText = "synthetic agenda and private minutes";
const secretTitle = "no-title-for-busy-viewer";
let workspaceId: string;
let projectId: string;
let partnerId: string;
let siblingId: string;

describe.skipIf(!process.env.TEST_DATABASE_URL)("AP02 partner meetings", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  const people = new Map<Actor, { id: string; cookie: string }>();
  const user = (actor: Actor) => people.get(actor)!.id;
  let seriesId: string;
  let first: string;
  let second: string;
  let unlinked: string;
  let siblingMeeting: string;

  function request(
    method: "GET" | "POST" | "DELETE",
    path: string,
    actor: Actor = "owner",
    payload?: unknown,
    project = projectId,
  ) {
    return app.inject({
      method,
      url: `/api/projects/${project}/collaboration${path}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: people.get(actor)!.cookie,
      },
      ...(payload ? { payload } : {}),
    });
  }

  const partner = () => `/partners/${partnerId}`;
  function history(actor: Actor = "owner", query = "") {
    return request("GET", `${partner()}/history${query}`, actor);
  }
  function link(sessionId: string, actor: Actor = "owner") {
    return request("POST", `${partner()}/sessions`, actor, { sessionId });
  }
  function unlink(linkId: string, actor: Actor = "owner") {
    return request("DELETE", `${partner()}/sessions/${linkId}`, actor);
  }
  async function rows(actor: Actor = "owner", query = "") {
    const response = await history(actor, query);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).not.toContain(privateText);
    return calendarPartnerHistoryView.parse(response.json());
  }
  async function add(sessionId: string) {
    const response = await link(sessionId);
    expect(response.statusCode, response.body).toBe(200);
    return calendarPartnerLinkView.parse(response.json());
  }
  async function seedSeries(tx: DbTx, project: string) {
    const series = await tx.workMeetingSeries.create({
      data: {
        id: randomUUID(),
        workspaceId,
        projectId: project,
        title: secretTitle,
        organizerId: user("owner"),
        participantIds: [user("owner"), user("participant")],
        busyReaderIds: [user("busy")],
        durationMinutes: 45,
        timeZone: "Europe/Berlin",
        agenda: privateText,
        conferenceUrl: "https://example.invalid/synthetic-conference",
      },
    });
    const sessions = await Promise.all(
      [1, 2, 3].map((ordinal) =>
        tx.workMeetingSession.create({
          data: {
            workspaceId,
            projectId: project,
            id: randomUUID(),
            seriesId: series.id,
            ordinal,
            startsAt: new Date(startsAt),
            minutes: privateText,
          },
        }),
      ),
    );
    return { seriesId: series.id, sessions: sessions.map(({ id }) => id) };
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_CRM: "true",
      ORBIT_COLLABORATION: "true",
      ORBIT_WORK: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);
    app = await buildServer();

    for (const [index, actor] of actors.entries()) {
      const email = `ap02-calendar-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: actor },
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 200}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(response.statusCode, response.body).toBe(200);
      const cookies = response.headers["set-cookie"];
      people.set(actor, {
        id: user.id,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((cookie) => cookie!.split(";")[0])
          .join("; "),
      });
    }
    const workspace = await authDb.workspace.create({
      data: {
        name: "Synthetic Calendar workspace",
        members: {
          create: actors.map((actor) => ({
            userId: user(actor),
            role: actor === "owner" ? "owner" : "viewer",
          })),
        },
      },
    });
    workspaceId = workspace.id;
    async function project(name: string) {
      const project = await authDb.project.create({
        data: {
          workspaceId,
          name,
          members: {
            create: [
              { userId: user("participant"), role: "editor" },
              { userId: user("busy"), role: "editor" },
            ],
          },
        },
      });
      await scoped(workspaceId, project.id, (tx) =>
        tx.projectModule.createMany({
          data: ["crm", "collaboration", "work"].map((moduleId) => ({
            workspaceId,
            projectId: project.id,
            moduleId,
            moduleVersion: "1.0.0",
            enabled: true,
          })),
        }),
      );
      return project.id;
    }
    projectId = await project("Calendar");
    siblingId = await project("Sibling");
    await scoped(workspaceId, projectId, async (tx) => {
      partnerId = (
        await tx.financeCounterparty.create({
          data: {
            workspaceId,
            projectId,
            id: randomUUID(),
            name: "Synthetic meeting partner",
            normalizedName: "syntheticmeetingpartner",
          },
        })
      ).id;
      const seeded = await seedSeries(tx, projectId);
      seriesId = seeded.seriesId;
      [first, second, unlinked] = seeded.sessions as [string, string, string];
    });
    siblingMeeting = (
      await scoped(workspaceId, siblingId, (tx) => seedSeries(tx, siblingId))
    ).sessions[0]!;
  });

  afterAll(async () => {
    await app?.close();
    if (workspaceId)
      await authDb.workspace.delete({ where: { id: workspaceId } });
    await authDb.user.deleteMany({
      where: { id: { in: [...people.values()].map(({ id }) => id) } },
    });
    vi.unstubAllEnvs();
  });

  it("uses explicit organizer links and stable paging without duplicating native meetings", async () => {
    expect((await rows()).items).toEqual([]);
    const linked = await add(first);
    expect(await add(first)).toEqual(linked);
    const secondLink = await add(second);
    try {
      const page = await rows("owner", "?limit=1");
      expect(page.items).toHaveLength(1);
      expect(page.next).not.toBeNull();
      const params = new URLSearchParams({
        limit: "1",
        afterStartsAt: page.next!.startsAt,
        afterId: page.next!.id,
      });
      const next = await rows("owner", `?${params}`);
      expect(next.next).toBeNull();
      const all = [...page.items, ...next.items];
      expect(new Set(all.map(({ id }) => id))).toEqual(
        new Set([first, second]),
      );
      expect(all[0]).toMatchObject({
        title: secretTitle,
        startsAt,
        endsAt: "2026-04-10T09:45:00.000Z",
        timeZone: "Europe/Berlin",
        canUnlink: true,
      });
      expect(all[0]).not.toHaveProperty("agenda");
      expect(all[0]).not.toHaveProperty("conferenceUrl");
      expect((await history("owner", "?limit=101")).statusCode).toBe(400);
      expect((await history("owner", `?afterId=${first}`)).statusCode).toBe(
        400,
      );
      const native = await request("GET", `/sessions/${first}`);
      expect(native.statusCode).toBe(200);
      expect(native.body).toContain(privateText);
      expect(native.headers["cache-control"]).toBe("private, no-store");
    } finally {
      expect((await unlink(linked.linkId)).statusCode).toBe(200);
      expect((await unlink(secondLink.linkId)).statusCode).toBe(200);
    }
    expect((await rows()).items).toEqual([]);
    expect((await request("GET", `/sessions/${first}`)).statusCode).toBe(200);
  });

  it("denies same-project non-organizers, busy-only readers, wrong IDs, and current rights revocation", async () => {
    expect((await link(unlinked, "participant")).statusCode).toBe(403);
    expect((await link(unlinked, "busy")).statusCode).toBe(404);
    expect((await link(siblingMeeting)).statusCode).toBe(404);
    expect(
      (
        await request("POST", `${partner()}/sessions`, "owner", {
          sessionId: first,
          title: privateText,
        })
      ).statusCode,
    ).toBe(400);
    const linked = await add(first);
    try {
      expect((await rows("participant")).items).toMatchObject([
        { id: first, canUnlink: false },
      ]);
      expect((await unlink(linked.linkId, "participant")).statusCode).toBe(403);
      expect(
        (await request("GET", `/sessions/${first}`, "busy")).statusCode,
      ).toBe(404);
      const busy = await history("busy");
      expect(busy.json().items).toEqual([]);
      expect(busy.body).not.toContain(secretTitle);
      expect(busy.body).not.toContain(startsAt);
      expect(busy.body).not.toContain(first);
      expect(
        (
          await request(
            "GET",
            `${partner()}/history`,
            "owner",
            undefined,
            siblingId,
          )
        ).statusCode,
      ).toBe(404);
      const worker = {
        workspaceId,
        projectId,
        role: "owner",
        userId: "worker",
      } as const;
      const resolved = await scoped(workspaceId, projectId, (tx) =>
        collaborationSessionLinkType.resolve(tx, worker, [first]),
      );
      expect(resolved.get(first)?.title).toBe("");
      await linkPrune.run(worker);
      expect((await rows("participant")).items).toHaveLength(1);

      await scoped(workspaceId, projectId, (tx) =>
        tx.workMeetingSeries.update({
          where: { id: seriesId },
          data: { participantIds: [user("owner")] },
        }),
      );
      expect((await rows("participant")).items).toEqual([]);
      expect(
        (await request("GET", `/sessions/${first}`, "participant")).statusCode,
      ).toBe(404);
    } finally {
      await scoped(workspaceId, projectId, (tx) =>
        tx.workMeetingSeries.update({
          where: { id: seriesId },
          data: { participantIds: [user("owner"), user("participant")] },
        }),
      );
      expect((await unlink(linked.linkId)).statusCode).toBe(200);
    }
  });

  it("blocks generic Work links to private sessions and hides their identifiers from busy-only readers", async () => {
    function work(
      method: "GET" | "POST" | "DELETE",
      path: string,
      actor: Actor,
      payload?: object,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/work${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: people.get(actor)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    }
    const task = await work("POST", "/tasks", "owner", {
      title: "Synthetic calendar generic link review",
    });
    expect(task.statusCode, task.body).toBe(200);
    const taskId = task.json<{ id: string }>().id;
    const input = {
      source: { type: "work.task", id: taskId },
      target: { type: "collaboration.session", id: first },
      relation: "relates_to",
    };
    const attempted = await work(
      "POST",
      `/tasks/${taskId}/links`,
      "participant",
      {
        targetType: input.target.type,
        targetId: input.target.id,
        relation: input.relation,
      },
    );
    expect(attempted.statusCode, attempted.body).toBe(422);
    expect(attempted.json().error.code).toBe("LINK_PAIR_UNSUPPORTED");
    // Simulate an existing inconsistent relation so lookup also has to hide it.
    const rogueId = randomUUID();
    await scoped(workspaceId, projectId, (tx) =>
      tx.objectLink.create({
        data: {
          id: rogueId,
          workspaceId,
          projectId,
          sourceType: input.source.type,
          sourceId: taskId,
          targetType: input.target.type,
          targetId: first,
          relation: input.relation,
          createdByKind: "user",
          createdById: user("owner"),
        },
      }),
    );
    const hidden = await work("GET", `/tasks/${taskId}/links`, "busy");
    expect(hidden.statusCode, hidden.body).toBe(200);
    expect(hidden.json().items).toEqual([]);
    expect(hidden.body).not.toContain(first);
    expect(hidden.body).not.toContain(rogueId);
    const unauthorizedDelete = await work(
      "DELETE",
      `/links/${rogueId}`,
      "busy",
    );
    expect(unauthorizedDelete.statusCode).toBe(404);
    expect(unauthorizedDelete.body).not.toContain(first);
    expect(unauthorizedDelete.body).not.toContain(rogueId);

    const linked = await add(first);
    try {
      const busyScope = {
        workspaceId,
        projectId,
        role: "editor",
        userId: user("busy"),
      } as const;
      const throughPartner = await scoped(workspaceId, projectId, (tx) =>
        linksOf(tx, busyScope, { type: "crm.partner", id: partnerId }),
      );
      const throughSession = await scoped(workspaceId, projectId, (tx) =>
        linksOf(tx, busyScope, { type: "collaboration.session", id: first }),
      );
      expect(throughPartner).toEqual([]);
      expect(throughSession).toEqual([]);
    } finally {
      expect((await unlink(linked.linkId)).statusCode).toBe(200);
    }
  });

  it("requires both enabled sources and never changes the native meeting on unlink", async () => {
    const linked = await add(first);
    for (const moduleId of ["crm", "collaboration"]) {
      const update = (enabled: boolean) =>
        scoped(workspaceId, projectId, (tx) =>
          tx.projectModule.updateMany({
            where: { projectId, moduleId },
            data: { enabled },
          }),
        );
      await update(false);
      try {
        expect((await history()).statusCode).toBe(404);
        expect((await link(second)).statusCode).toBe(404);
        expect((await unlink(linked.linkId)).statusCode).toBe(404);
        expect((await request("GET", `/sessions/${first}`)).statusCode).toBe(
          moduleId === "crm" ? 200 : 404,
        );
      } finally {
        await update(true);
      }
    }
    expect((await rows()).items).toMatchObject([{ id: first }]);
    expect((await unlink(linked.linkId)).json()).toEqual({
      linkId: linked.linkId,
      removed: true,
    });
    expect((await request("GET", `/sessions/${first}`)).statusCode).toBe(200);
  });
});
