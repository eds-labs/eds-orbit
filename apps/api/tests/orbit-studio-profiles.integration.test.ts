import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, db, scoped } from "../../../packages/db/src/index.ts";
import { articleStudioView } from "../../../packages/studio/src/inventory.ts";
import { articleListTable } from "../../../packages/studio/src/table-references.ts";
import {
  studioProfileDocumentSchema,
  type StudioProfileDocument,
  type StudioProfileView,
} from "../../../packages/studio/src/profile.ts";
import { makeAuth } from "../src/auth.ts";
import { defaultEntitlements, setEntitlementsResolver } from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

const profilesPath = "/studio/profiles";
const articlePath = "/studio/views/" + articleStudioView.key;
const form: StudioProfileView = {
  viewKey: articleStudioView.key,
  kind: "form",
  source: "standard",
};
const table: StudioProfileView = {
  viewKey: articleListTable.viewKey,
  kind: "table",
  source: "standard",
};
type Actor = "owner" | "editor" | "manager" | "viewer" | "outsider";
type Project = { id: string; workspaceId: string };

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Orbit Studio profile persistence",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let externalId: string;
    let requestNo = 0;
    const actors = new Map<Actor, { id: string; cookie: string }>();

    function call(
      project: Project,
      path: string,
      method: "GET" | "POST" | "PUT" = "GET",
      payload?: unknown,
      actor: Actor = "owner",
    ) {
      requestNo += 1;
      return app.inject({
        method,
        url: "/api/projects/" + project.id + path,
        remoteAddress: "198.19.87." + ((requestNo % 250) + 1),
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: actors.get(actor)!.cookie,
        },
        ...(payload === undefined
          ? {}
          : {
              payload: JSON.stringify(payload),
              headers: {
                origin: process.env.APP_ORIGIN!,
                cookie: actors.get(actor)!.cookie,
                "content-type": "application/json",
              },
            }),
      });
    }

    async function response(
      request: ReturnType<typeof call>,
      status = 200,
      code?: string,
    ) {
      const result = await request;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
      return result.json();
    }

    async function project(workspace = workspaceId) {
      const row = await authDb.project.create({
        data: {
          workspaceId: workspace,
          name: "Synthetic profile project",
          ...(workspace === workspaceId
            ? {
                members: {
                  create: [
                    { role: "editor", userId: actors.get("editor")!.id },
                    { role: "owner", userId: actors.get("manager")!.id },
                    { role: "viewer", userId: actors.get("viewer")!.id },
                  ],
                },
              }
            : {}),
        },
      });
      await scoped(workspace, row.id, (tx) =>
        tx.projectModule.create({
          data: {
            workspaceId: workspace,
            projectId: row.id,
            moduleId: "inventory",
            moduleVersion: "1.0.0",
            enabled: true,
          },
        }),
      );
      return row;
    }

    function document(
      name: string,
      patch: Partial<StudioProfileDocument> = {},
    ) {
      return studioProfileDocumentSchema.parse({
        schemaVersion: 1,
        name,
        views: [form, table],
        ...patch,
      });
    }

    function save(current: Project, doc: StudioProfileDocument) {
      return response(call(current, profilesPath, "POST", { document: doc }));
    }

    const publication = (current: Project, id: string, revision: number) =>
      call(current, profilesPath + "/" + id + "/publish", "POST", {
        expectedRevision: revision,
      });

    beforeAll(async () => {
      for (const [flag, value] of Object.entries({
        ORBIT_STUDIO_PROFILES: "true",
        ORBIT_STUDIO_ARTICLE: "true",
        ORBIT_STUDIO_TABLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(flag, value);
      app = await buildServer();
      for (const actor of [
        "owner",
        "editor",
        "manager",
        "viewer",
        "outsider",
      ] as const) {
        const email = "profile-" + randomUUID() + "@example.invalid";
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: actor },
        });
        const login = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: "198.19.88." + (actors.size + 10),
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(login.statusCode).toBe(200);
        const rawCookies = login.headers["set-cookie"];
        const cookie = (Array.isArray(rawCookies) ? rawCookies : [rawCookies])
          .map((value) => value!.split(";")[0])
          .join("; ");
        actors.set(actor, { id: user.id, cookie });
      }

      async function workspace(owner: Actor, others: Actor[] = []) {
        return (
          await authDb.workspace.create({
            data: {
              name: "Synthetic Studio profile organization",
              members: {
                create: [
                  { userId: actors.get(owner)!.id, role: "owner" },
                  ...others.map((actor) => ({
                    userId: actors.get(actor)!.id,
                    role: "viewer",
                  })),
                ],
              },
            },
          })
        ).id;
      }
      workspaceId = await workspace("owner", ["editor", "manager", "viewer"]);
      externalId = await workspace("outsider");
    });

    afterAll(async () => {
      await app?.close();
      await authDb.workspace.deleteMany({
        where: { id: { in: [workspaceId, externalId].filter(Boolean) } },
      });
      await authDb.user.deleteMany({
        where: { id: { in: [...actors.values()].map(({ id }) => id) } },
      });
      vi.unstubAllEnvs();
    });

    it("keeps an existing profile available after the designer entitlement is lost", async () => {
      const current = await project();
      const saved = await save(current, document("Licensed project profile", { defaultForProject: true }));
      await response(publication(current, saved.id, saved.revision));
      await authDb.organizationModule.upsert({
        where: { workspaceId_moduleId: { workspaceId: current.workspaceId, moduleId: "inventory" } },
        create: {
          workspaceId: current.workspaceId, moduleId: "inventory", enabled: true,
          changedBy: actors.get("owner")!.id,
        },
        update: { enabled: true },
      });
      setEntitlementsResolver(() => ({ ...defaultEntitlements(), features: {} }));
      process.env.ORBIT_ENTITLEMENT_MODE = "licensed";
      try {
        expect(await response(call(current, articlePath + "/active"))).toMatchObject({
          canEdit: false, canEditPersonal: false, profile: { profileId: saved.id, level: "project-profile" },
        });
        await response(call(current, profilesPath + "/" + saved.id), 403, "STUDIO_ENTITLEMENT_REQUIRED");
        setEntitlementsResolver(() => ({
          ...defaultEntitlements(), modulesAllowed: new Set(), features: { studioDesigner: true },
        }));
        await response(call(current, articlePath + "/active"), 403, "MODULE_ENTITLEMENT_REQUIRED");
      } finally {
        setEntitlementsResolver();
        process.env.ORBIT_ENTITLEMENT_MODE = "internal";
      }
    });

    it("isolates immutable drafts, publication, archive, undo and duplicate across project boundaries", async () => {
      const current = await project();
      const peer = await project();
      const draftDocument = document("Inventory defaults", {
        defaultForProject: true,
      });
      const first = await save(current, draftDocument);
      expect(first).toMatchObject({
        origin: "project",
        revision: 1,
        published: null,
        draft: { status: "draft" },
      });
      const path = profilesPath + "/" + first.id;
      await response(
        call(current, path, "GET", undefined, "editor"),
        403,
        "FORBIDDEN",
      );
      await response(
        call(current, path, "GET", undefined, "outsider"),
        404,
        "NOT_FOUND",
      );
      await response(call(peer, path), 404, "NOT_FOUND");
      expect(
        await response(call(current, articlePath + "/active")),
      ).toMatchObject({ profile: { level: "standard" } });

      const changes = ["Draft one", "Draft two"].map((name) =>
        call(current, path + "/draft", "PUT", {
          expectedRevision: 1,
          document: { ...draftDocument, name },
        }),
      );
      const competing = await Promise.all(changes);
      expect(competing.map((entry) => entry.statusCode).sort()).toEqual([
        200, 409,
      ]);
      const released = await response(publication(current, first.id, 2));
      expect(released).toMatchObject({
        draft: null,
        revision: 3,
        published: { revision: 3, status: "published" },
      });
      expect(
        await response(call(current, articlePath + "/active")),
      ).toMatchObject({
        profile: {
          level: "project-profile",
          profileId: first.id,
          profileRevision: 3,
        },
      });

      const copy = await response(
        call(current, path + "/duplicate", "POST", { expectedRevision: 3 }),
      );
      expect(copy.id).not.toBe(first.id);
      expect(copy.draft.document).toMatchObject({
        defaultForProject: false,
        assignments: { userIds: [], roles: [] },
      });
      await response(
        call(current, path + "/archive", "POST", { expectedRevision: 3 }),
      );
      expect(
        await response(call(current, articlePath + "/active")),
      ).toMatchObject({ profile: { level: "standard" } });
      expect(
        await response(
          call(current, path + "/restore", "POST", {
            expectedRevision: 4,
            revision: 3,
          }),
        ),
      ).toMatchObject({
        archived: false,
        revision: 5,
        published: { revision: 5 },
      });
      expect(
        (await response(call(current, path + "/versions"))).versions,
      ).toMatchObject([
        { revision: 5, status: "published" },
        { revision: 3, status: "archived" },
      ]);

      expect(await db.studioProfile.count()).toBe(0);
      expect(
        await scoped(peer.workspaceId, peer.id, (tx) =>
          tx.studioProfileRevision.count(),
        ),
      ).toBe(0);
      const audits = await scoped(current.workspaceId, current.id, (tx) =>
        tx.auditEvent.findMany({
          where: { resourceId: first.id },
          orderBy: { createdAt: "asc" },
          select: { action: true },
        }),
      );
      expect(audits.map(({ action }) => action)).toEqual([
        "studio.profile.create",
        "studio.profile.draft",
        "studio.profile.publish",
        "studio.profile.archive",
        "studio.profile.restore",
      ]);
    });

    it("rejects foreign users, drafts and project revisions while pinning an exact previously published layout", async () => {
      const current = await project();
      const peer = await project();
      const standard = articleStudioView.standardLayout;
      await response(
        call(current, articlePath + "/draft", "PUT", {
          expectedRevision: 0,
          layout: standard,
        }),
      );
      const first = await response(call(current, articlePath));
      const makePin = (revision: number): StudioProfileView => ({
        ...form,
        source: "revision",
        layoutId: first.layoutId,
        revision,
      });
      await response(
        call(current, profilesPath, "POST", {
          document: document("Draft pin", { views: [makePin(1)] }),
        }),
        400,
      );
      await response(
        call(current, articlePath + "/publish", "POST", {
          expectedRevision: 1,
        }),
      );
      await response(
        call(peer, profilesPath, "POST", {
          document: document("Foreign project", { views: [makePin(2)] }),
        }),
        400,
      );
      await response(
        call(current, profilesPath, "POST", {
          document: document("Foreign user", {
            assignments: { userIds: [actors.get("outsider")!.id], roles: [] },
          }),
        }),
        400,
        "STUDIO_PROFILE_MEMBER_INVALID",
      );
      const profile = await save(
        current,
        document("Released pin", { views: [makePin(2)] }),
      );
      await response(publication(current, profile.id, 1));
      await response(
        call(current, articlePath + "/restore-standard", "POST", {
          expectedRevision: 2,
        }),
      );
      const query = new URLSearchParams({
        viewKey: form.viewKey,
        kind: form.kind,
        layoutId: first.layoutId,
        revision: "2",
      });
      const candidatePath = profilesPath + "/candidate?" + query;
      expect(await response(call(current, candidatePath))).toMatchObject({
        layout: standard,
      });
      await response(call(peer, candidatePath), 404, "NOT_FOUND");
      const pins = await scoped(current.workspaceId, current.id, (tx) =>
        tx.studioProfileLayoutReference.findMany({
          where: { profileId: profile.id },
          select: { layoutId: true, layoutRevision: true },
        }),
      );
      expect(pins).toEqual([
        { layoutId: first.layoutId, layoutRevision: 2 },
        { layoutId: first.layoutId, layoutRevision: 2 },
      ]);
    });

    it("blocks equal-priority publication conflicts and applies freshly checked existing role assignments per view", async () => {
      const current = await project();
      const assigned = {
        userIds: [],
        roles: [{ module: "inventory", role: "editor" as const }],
      };
      const accepted = await save(
        current,
        document("Inventory editor", {
          assignments: assigned,
          priority: 10,
          views: [form],
        }),
      );
      await response(publication(current, accepted.id, 1));
      const conflict = await save(
        current,
        document("Conflicting editor", {
          assignments: assigned,
          priority: 10,
          views: [form],
        }),
      );
      await response(
        publication(current, conflict.id, 1),
        409,
        "STUDIO_PROFILE_ASSIGNMENT_CONFLICT",
      );
      const otherView = await save(
        current,
        document("Inventory editor table", {
          assignments: assigned,
          priority: 10,
          views: [table],
        }),
      );
      await response(publication(current, otherView.id, 1));
      const active = articlePath + "/active";
      expect(
        await response(call(current, active, "GET", undefined, "editor")),
      ).toMatchObject({
        profile: { level: "role", profileId: accepted.id },
      });
      await authDb.projectMember.update({
        where: {
          projectId_userId: {
            projectId: current.id,
            userId: actors.get("editor")!.id,
          },
        },
        data: { role: "viewer" },
      });
      await response(
        call(current, active, "GET", undefined, "editor"),
        403,
        "FORBIDDEN",
      );
      await authDb.projectMember.updateMany({
        where: { projectId: current.id, userId: actors.get("editor")!.id },
        data: { role: "owner" },
      });
      expect(
        await response(call(current, active, "GET", undefined, "editor")),
      ).toMatchObject({
        profile: { level: "standard", profileId: null },
      });
    });

    it("copies portable organization snapshots into another project only through the organization owner", async () => {
      const current = await project();
      const peer = await project();
      const foreign = await project(externalId);
      const templates = profilesPath + "/templates";
      const source = await save(
        current,
        document("Original profile", {
          description: "Private project note",
          assignments: { roles: [{ role: "editor" }], userIds: [] },
        }),
      );
      await response(publication(current, source.id, 1));
      await response(
        call(current, templates, "GET", undefined, "manager"),
        404,
        "NOT_FOUND",
      );
      const exported = await response(
        call(current, templates, "POST", {
          profileId: source.id,
          revision: 2,
          name: "Portable profile",
        }),
      );
      expect(await db.studioOrganizationTemplate.count()).toBe(0);
      expect((await response(call(peer, templates))).templates).toMatchObject([
        { id: exported.id },
      ]);
      expect(
        (await response(call(foreign, templates, "GET", undefined, "outsider")))
          .templates,
      ).toEqual([]);
      const apply = templates + "/" + exported.id + "/apply";
      await response(
        call(foreign, apply, "POST", {}, "outsider"),
        404,
        "NOT_FOUND",
      );
      const draft = await response(
        call(peer, apply, "POST", { name: "Project copy" }),
      );
      expect(draft).toMatchObject({
        origin: "organization",
        draft: {
          document: {
            name: "Project copy",
            description: "",
            assignments: { roles: [], userIds: [] },
          },
        },
      });
      expect(await response(call(peer, articlePath + "/active"))).toMatchObject(
        { profile: { level: "standard" } },
      );
      await response(publication(peer, draft.id, 1));
      expect(await response(call(peer, articlePath + "/active"))).toMatchObject(
        { profile: { level: "organization", profileId: draft.id } },
      );

      const withFilter = await save(
        current,
        document("Nonportable search", {
          views: [
            {
              ...table,
              source: "configuration",
              configuration: {
                ...articleListTable.standardLayout,
                filters: articleListTable.standardLayout.filters.map(
                  (filter) =>
                    filter.id === "q"
                      ? {
                          ...filter,
                          value: {
                            operator: "contains",
                            value: "private project search",
                          },
                        }
                      : filter,
                ),
              },
            },
          ],
        }),
      );
      await response(publication(current, withFilter.id, 1));
      await response(
        call(current, templates, "POST", {
          profileId: withFilter.id,
          revision: 2,
          name: "Private search",
        }),
        400,
        "STUDIO_PROFILE_TEMPLATE_HAS_CONTEXT",
      );
    });
  },
);
