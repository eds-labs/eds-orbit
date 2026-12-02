import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { storeFile } from "../src/platform/files/files.ts";
import { buildServer } from "../src/server.ts";
import type {
  MediaAssignmentView,
  MediaVersionView,
} from "../src/modules/inventory/media-schemas.ts";

const logo = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqBEAAAAASUVORK5CYII=",
  "base64",
);
const replacementLogo = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const pdf = Buffer.from("%PDF-1.6\n% Synthetic Inventory document\n%%EOF\n");
type Method = "GET" | "POST" | "PATCH" | "DELETE";
type Person = "owner" | "viewer" | "anonymous";
type Document = {
  id: string;
  fileId: string;
  label: string;
  kind: string;
  version: number;
  validFrom: string | null;
  validUntil: string | null;
  file: { name: string | null; mime: string; size: number };
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Inventory manufacturer and brand files",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let secondProject: string;
    let disabledProject: string;
    const users = new Map<Person, { id: string; cookie: string }>();
    const origin = () => process.env.APP_ORIGIN!;
    const inventory = (project: string) => `/api/projects/${project}/inventory`;
    const docs = (id: string) => `/manufacturers/${id}/documents`;
    const ownScope = (project = projectId) => ({
      workspaceId,
      projectId: project,
      role: "owner" as const,
      userId: users.get("owner")!.id,
    });

    function request(
      method: Method,
      path: string,
      options: {
        project?: string;
        who?: Person;
        payload?: Buffer | object;
        mime?: string;
      } = {},
    ) {
      const cookie = users.get(options.who ?? "owner")?.cookie;
      return app.inject({
        method,
        url: `${inventory(options.project ?? projectId)}${path}`,
        headers: {
          origin: origin(),
          ...(cookie && { cookie }),
          ...(options.mime && {
            "content-type": "application/octet-stream",
            "x-file-type": options.mime,
            "x-file-name": encodeURIComponent(
              options.mime === "application/pdf" ? "Terms.pdf" : "Logo.png",
            ),
          }),
        },
        payload: options.payload,
      });
    }
    async function success<T>(
      response: ReturnType<typeof request>,
      status = 200,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      return result.json<T>();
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
    async function manufacturer(project = projectId) {
      return scoped(workspaceId, project, async (tx) => {
        const id = randomUUID();
        const name = `Synthetic maker ${id}`;
        await tx.financeCounterparty.create({
          data: {
            id,
            workspaceId,
            projectId: project,
            name,
            normalizedName: name.toLowerCase(),
          },
        });
        return tx.inventoryManufacturer.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId: project,
            partnerId: id,
          },
        });
      });
    }

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        ORBIT_FILES: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const [index, person] of (["owner", "viewer"] as const).entries()) {
        const email = `inventory-file-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `File ${person}` },
        });
        users.set(person, { id: user.id, cookie: "" });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.47.${index + 10}`,
          headers: { origin: origin() },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const header = response.headers["set-cookie"];
        users.get(person)!.cookie = (Array.isArray(header) ? header : [header])
          .map((value) => value!.split(";")[0])
          .join("; ");
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Inventory manufacturer files synthetic workspace",
          members: {
            create: [...users].map(([person, user]) => ({
              userId: user.id,
              role: person === "owner" ? "owner" : "viewer",
            })),
          },
        },
      });
      workspaceId = workspace.id;
      async function project(name: string, enabled: boolean) {
        const { id } = await authDb.project.create({
          data: { workspaceId, name },
        });
        await authDb.projectMember.create({
          data: {
            workspaceId,
            projectId: id,
            userId: users.get("viewer")!.id,
            role: "viewer",
          },
        });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.create({
            data: {
              workspaceId,
              projectId: id,
              moduleId: "inventory",
              moduleVersion: "1.0.0",
              enabled,
            },
          }),
        );
        return id;
      }
      projectId = await project("Synthetic authorized files", true);
      secondProject = await project("Synthetic unrelated files", true);
      disabledProject = await project(
        "Synthetic unavailable Inventory files",
        false,
      );
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.deleteMany({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...users.values()].map(({ id }) => id) } },
      });
    });

    it("serves encrypted manufacturer and brand logos privately and checks write versions", async () => {
      const maker = await manufacturer();
      const path = `/manufacturers/${maker.id}/logo`;
      const brand = await scoped(workspaceId, projectId, (tx) =>
        tx.inventoryBrand.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            name: "Synthetic file identity",
          },
        }),
      );
      const brandPath = `/brands/${brand.id}/logo`;
      for (const logoPath of [path, brandPath]) {
        const created = await success<{ logoFileId: string; version: number }>(
          request("POST", `${logoPath}?version=1`, {
            payload: logo,
            mime: "image/png",
          }),
          201,
        );
        expect(created.version).toBe(2);
        const downloaded = await request("GET", logoPath);
        expect(downloaded.statusCode).toBe(200);
        expect(downloaded.rawPayload).toEqual(logo);
        expect(downloaded.headers).toMatchObject({
          "content-type": "image/png",
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
        });
        expect(downloaded.headers["content-disposition"]).toMatch(/^inline;/);
        const generic = await app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/files/${created.logoFileId}`,
          headers: { origin: origin(), cookie: users.get("owner")!.cookie },
        });
        expect(generic.statusCode).toBe(404);
        await failure(request("GET", logoPath, { who: "anonymous" }), 401);
        await failure(
          request("GET", logoPath, { project: secondProject }),
          404,
        );
        await failure(
          request("POST", `${logoPath}?version=1`, {
            payload: logo,
            mime: "image/png",
          }),
          409,
          "INVENTORY_FILE_VERSION_CONFLICT",
        );
        const replaced = await success<{ logoFileId: string; version: number }>(
          request("POST", `${logoPath}?version=2`, {
            payload: replacementLogo,
            mime: "image/png",
          }),
          201,
        );
        expect(replaced.logoFileId).not.toBe(created.logoFileId);
        expect(replaced.version).toBe(3);
        expect((await request("GET", logoPath)).rawPayload).toEqual(
          replacementLogo,
        );
        expect(
          (
            await app.inject({
              method: "GET",
              url: `/api/projects/${projectId}/files/${created.logoFileId}`,
              headers: { origin: origin(), cookie: users.get("owner")!.cookie },
            })
          ).statusCode,
        ).toBe(404);
        const mediaPath = logoPath.replace(/\/logo$/, "/media");
        const media = await success<{ items: MediaAssignmentView[] }>(
          request("GET", mediaPath),
        );
        expect(media.items).toMatchObject([
          {
            role: "logo",
            visibility: "internal",
            currentVersion: { number: 2, file: { id: replaced.logoFileId } },
          },
        ]);
        const versions = await success<{ items: MediaVersionView[] }>(
          request("GET", `${mediaPath}/${media.items[0]!.id}/versions`),
        );
        expect(versions.items.map(({ file }) => file?.id)).toEqual([
          replaced.logoFileId,
          created.logoFileId,
        ]);
        const detached = await success<{ logoFileId: null; version: number }>(
          request("DELETE", `${logoPath}?version=3`),
        );
        expect(detached).toEqual({ logoFileId: null, version: 4 });
        await failure(request("GET", logoPath), 404);
        expect(await success(request("GET", mediaPath))).toMatchObject({
          items: [],
        });
      }
    });

    it("keeps attached documents private and validates version, dates and record scope", async () => {
      const maker = await manufacturer();
      const other = await manufacturer();
      const base = docs(maker.id);
      const { item, version } = await success<{
        item: Document;
        version: number;
      }>(
        request(
          "POST",
          `${base}?version=1&kind=warranty&label=Terms&validFrom=2026-01-01&validUntil=2026-12-31`,
          { payload: pdf, mime: "application/pdf" },
        ),
        201,
      );
      expect(item).toMatchObject({
        label: "Terms",
        kind: "warranty",
        version: 1,
        validFrom: "2026-01-01",
        validUntil: "2026-12-31",
        file: { name: "Terms.pdf", mime: "application/pdf", size: pdf.length },
      });
      expect(version).toBe(2);
      expect(await success(request("GET", base))).toEqual({
        items: [item],
        filesAvailable: true,
      });
      const path = `${base}/${item.id}`;
      const downloaded = await request("GET", `${path}/content`);
      expect(downloaded.rawPayload).toEqual(pdf);
      expect(downloaded.headers["content-disposition"]).toMatch(/^attachment;/);
      await failure(
        request("GET", `${docs(other.id)}/${item.id}/content`),
        404,
      );
      await failure(
        request("GET", `${path}/content`, { project: secondProject }),
        404,
      );
      await failure(
        request("GET", `${path}/content`, { who: "anonymous" }),
        401,
      );
      await failure(
        request("POST", `${base}?version=2&kind=technical&label=Unsafe`, {
          who: "viewer",
          payload: pdf,
          mime: "application/pdf",
        }),
        403,
      );
      await failure(
        request("PATCH", path, {
          payload: { version: 1, validUntil: "2025-01-01" },
        }),
        400,
        "INVENTORY_DOCUMENT_DATES_INVALID",
      );
      const edited = await success<{ item: Document }>(
        request("PATCH", path, {
          payload: { version: 1, label: "Warranty terms", validUntil: null },
        }),
      );
      expect(edited.item).toMatchObject({
        label: "Warranty terms",
        version: 2,
        validFrom: "2026-01-01",
        validUntil: null,
      });
      const mediaPath = `/manufacturers/${maker.id}/media`;
      const media = await success<{ items: MediaAssignmentView[] }>(
        request("GET", mediaPath),
      );
      expect(media.items).toMatchObject([
        {
          role: "warranty",
          visibility: "internal",
          currentVersion: {
            number: 2,
            title: "Warranty terms",
            validUntil: null,
            file: { id: item.fileId },
          },
        },
      ]);
      const versions = await success<{ items: MediaVersionView[] }>(
        request("GET", `${mediaPath}/${media.items[0]!.id}/versions`),
      );
      expect(
        versions.items.map(({ title, validUntil }) => ({ title, validUntil })),
      ).toEqual([
        { title: "Warranty terms", validUntil: null },
        { title: "Terms", validUntil: "2026-12-31" },
      ]);
      await failure(
        request("PATCH", path, { payload: { version: 1, label: "stale" } }),
        409,
        "INVENTORY_FILE_VERSION_CONFLICT",
      );
      expect(await success(request("DELETE", `${path}?version=2`))).toEqual({
        id: item.id,
        detached: true,
      });
      await failure(request("GET", `${path}/content`), 404);
    });

    it("rejects unsafe binaries, disabled modules and forged links into other modules", async () => {
      const maker = await manufacturer();
      const disabled = await manufacturer(disabledProject);
      const base = docs(maker.id);
      await failure(
        request("POST", `/manufacturers/${maker.id}/logo?version=1`, {
          payload: pdf,
          mime: "application/pdf",
        }),
        415,
        "FILE_TYPE_NOT_ALLOWED",
      );
      await failure(
        request("POST", `/manufacturers/${maker.id}/logo?version=1`, {
          payload: pdf,
          mime: "image/png",
        }),
        415,
        "FILE_TYPE_NOT_ALLOWED",
      );
      await failure(
        request(
          "POST",
          `${docs(disabled.id)}?version=1&kind=catalog&label=Manual`,
          {
            project: disabledProject,
            payload: pdf,
            mime: "application/pdf",
          },
        ),
        404,
        "MODULE_DISABLED",
      );
      const unrelated = await storeFile(ownScope(), {
        moduleId: "finance",
        bytes: pdf,
        mime: "application/pdf",
      });
      const forgedId = randomUUID();
      await scoped(workspaceId, projectId, (tx) =>
        tx.inventoryManufacturerDocument.create({
          data: {
            id: forgedId,
            workspaceId,
            projectId,
            manufacturerId: maker.id,
            fileId: unrelated.id,
            kind: "other",
            label: "Synthetic foreign-module reference",
          },
        }),
      );
      expect(await success(request("GET", base))).toEqual({
        items: [],
        filesAvailable: true,
      });
      await failure(request("GET", `${base}/${forgedId}/content`), 404);
      const fresh = await success<{ item: Document }>(
        request("POST", `${base}?version=1&kind=technical&label=Stale`, {
          payload: pdf,
          mime: "application/pdf",
        }),
        201,
      );
      await expect(
        scoped(workspaceId, projectId, (tx) =>
          tx.file.update({
            where: { id: fresh.item.fileId },
            data: { deletedAt: new Date() },
          }),
        ),
      ).rejects.toMatchObject({ code: "P2003" });
      const stale = await storeFile(ownScope(), {
        moduleId: "inventory",
        bytes: pdf,
        mime: "application/pdf",
      });
      const staleId = randomUUID();
      await scoped(workspaceId, projectId, async (tx) => {
        await tx.file.update({
          where: { id: stale.id },
          data: { deletedAt: new Date() },
        });
        await tx.inventoryManufacturerDocument.create({
          data: {
            id: staleId,
            workspaceId,
            projectId,
            manufacturerId: maker.id,
            fileId: stale.id,
            kind: "technical",
            label: "Legacy unavailable file",
          },
        });
      });
      expect(await success(request("GET", base))).toEqual({
        items: [fresh.item],
        filesAvailable: true,
      });
      await failure(request("GET", `${base}/${staleId}/content`), 404);
      const previous = process.env.ORBIT_FILES;
      process.env.ORBIT_FILES = "false";
      try {
        expect(await success(request("GET", base))).toEqual({
          items: [],
          filesAvailable: false,
        });
        await failure(
          request("POST", `${base}?version=1&kind=catalog&label=Manual`, {
            payload: pdf,
            mime: "application/pdf",
          }),
          404,
          "FILES_NOT_CONFIGURED",
        );
      } finally {
        process.env.ORBIT_FILES = previous;
      }
    });
  },
);
