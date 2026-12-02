import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { solidRaster } from "../../../packages/creative/src/raster.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { createApiKey } from "../src/platform/api-keys/keys.ts";
import { deleteFile } from "../src/platform/files/files.ts";
import { buildServer } from "../src/server.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.4d media bytes and revocable delivery",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let owner: Scope;
    let cookie: string;
    let project: string;
    let ip = 0;
    let path: string;
    const origin = process.env.APP_ORIGIN!;
    function call(
      method: "GET" | "POST" | "PATCH" | "DELETE",
      relative: string,
      value?: Record<string, unknown> | Buffer,
      headers: Record<string, string> = {},
    ) {
      return app.inject({
        method,
        url: relative.startsWith("/api/v1/")
          ? relative
          : `/api/projects/${project}${relative}`,
        headers: {
          origin,
          ...(relative.startsWith("/api/v1/") ? {} : { cookie }),
          ...headers,
        },
        ...(value ? { payload: value } : {}),
        remoteAddress: `198.18.46.${++ip}`,
      });
    }

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_FILES: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        ORBIT_INVENTORY: "true",
        ORBIT_MODULES: "true",
        ORBIT_API_V1: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      const email = `inventory-media-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: "Synthetic media acceptance" },
      });
      const signIn = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        headers: { origin },
        payload: { email, password },
      });
      expect(signIn.statusCode).toBe(200);
      const set = signIn.headers["set-cookie"];
      cookie = (Array.isArray(set) ? set : [set])
        .map((entry) => entry!.split(";")[0])
        .join("; ");
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic media acceptance",
          members: { create: { userId: user.id, role: "owner" } },
        },
      });
      const row = await authDb.project.create({
        data: {
          workspaceId: workspace.id,
          name: "Synthetic inventory image",
          language: "en",
          contentLanguages: ["en", "de"],
        },
      });
      project = row.id;
      owner = {
        workspaceId: workspace.id,
        projectId: project,
        userId: user.id,
        role: "owner",
      };
      await scoped(workspace.id, project, (tx) =>
        tx.projectModule.create({
          data: {
            workspaceId: workspace.id,
            projectId: project,
            moduleId: "inventory",
            enabled: true,
            moduleVersion: "0.1.0",
          },
        }),
      );
      const item = await call("POST", "/inventory/articles", {
        sku: "MEDIA-TEST",
        name: "Workbench",
        baseUnitCode: "piece",
      });
      expect(item.statusCode, item.body).toBe(200);
      path = `/inventory/articles/${item.json().id}/media`;
    });

    afterAll(async () => {
      await app?.close();
      if (owner) {
        await authDb.workspace.deleteMany({ where: { id: owner.workspaceId } });
        await authDb.user.deleteMany({ where: { id: owner.userId } });
      }
    });

    const headers = {
      "content-type": "application/octet-stream",
      "x-file-type": "image/png",
      "x-file-name": encodeURIComponent("Werkbank.png"),
    };

    it("atomically stores original bytes, privately derives a bounded preview and publishes only the exact released rendition", async () => {
      const { bytes } = await solidRaster("#195892", 48, 32);
      const uploaded = await call(
        "POST",
        path + "/upload?kind=image&role=product",
        bytes,
        headers,
      );
      expect(uploaded.statusCode, uploaded.body).toBe(201);
      const first = uploaded.json().item;
      const versionId = first.currentVersion.id;
      const id = first.currentVersion.file.id;
      const content = `${path}/${first.id}/versions/${versionId}/content`;
      const downloaded = await call("GET", content);
      expect(downloaded.statusCode, downloaded.body).toBe(200);
      expect(downloaded.rawPayload).toEqual(bytes);
      expect(downloaded.headers["content-disposition"]).toMatch(
        /^attachment;.*Werkbank\.png/,
      );
      const preview = await call("GET", content + "?view=thumbnail");
      expect(preview.headers["content-type"]).toBe("image/webp");
      expect(preview.headers["cache-control"]).toContain("no-store");
      expect(
        (
          await call("GET", content + "?view=preview", undefined, {
            cookie: "",
          })
        ).statusCode,
      ).toBe(401);
      expect((await call("GET", `/files/${id}`)).statusCode).toBe(404);
      await expect(deleteFile(owner, id)).rejects.toMatchObject({
        code: "FILE_REFERENCED",
        status: 409,
      });

      const configured = await call("PATCH", `${path}/${first.id}`, {
        version: first.version,
        visibility: "external",
        metadata: [{ locale: "en", alt: "A blue workbench" }],
      });
      expect(configured.statusCode, configured.body).toBe(200);
      const next = configured.json().item ?? configured.json();
      const released = await call("POST", `${path}/${first.id}/release`, {
        version: next.version,
        versionId,
        scope: "public",
        confirmed: true,
      });
      expect(released.statusCode, released.body).toBe(200);
      const approved = released.json().item ?? released.json();
      const machine = `/api/v1/inventory/media/${approved.release.id}`;
      const machineKey = await createApiKey(owner, {
        name: "Synthetic media delivery",
        scopes: ["inventory:media.read"],
      });
      const authorization = { authorization: `Bearer ${machineKey.token}` };
      expect((await call("GET", machine)).statusCode).toBe(401);
      const delivered = await call("GET", machine, undefined, authorization);
      expect(delivered.statusCode, delivered.body).toBe(200);
      expect(delivered.headers["content-type"]).toBe("image/webp");
      expect(delivered.headers["cache-control"]).toContain("no-store");
      const revoked = await call("POST", `${path}/${first.id}/revoke`, {
        version: approved.version,
        releaseId: approved.release.id,
        confirmed: true,
      });
      expect(revoked.statusCode, revoked.body).toBe(200);
      expect(
        (await call("GET", machine, undefined, authorization)).statusCode,
      ).toBe(404);
      expect((await call("GET", content)).statusCode).toBe(200);
    });

    it("leaves neither a file row nor a database blob for invalid uploads and failed attachments", async () => {
      const counts = () =>
        scoped(owner.workspaceId, project, async (tx) =>
          Promise.all([
            tx.file.count({ where: { projectId: project } }),
            tx.fileBlob.count({ where: { projectId: project } }),
          ]),
        );
      const before = await counts();
      const invalid = await call(
        "POST",
        path + "/upload?kind=image&role=product",
        Buffer.from("Not an image"),
        headers,
      );
      expect(invalid.statusCode, invalid.body).toBe(415);
      const { bytes } = await solidRaster("#195892", 48, 32);
      const disallowed = await call(
        "POST",
        path + "/upload?kind=image&role=certificate",
        bytes,
        headers,
      );
      expect(disallowed.statusCode, disallowed.body).toBeGreaterThanOrEqual(
        400,
      );
      expect(await counts()).toEqual(before);
    });
  },
);
