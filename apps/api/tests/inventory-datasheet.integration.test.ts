import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { solidRaster } from "../../../packages/creative/src/raster.ts";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { extractDocument } from "../../../packages/knowledge/src/extract.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { makeAuth } from "../src/auth.ts";
import type { MediaAssignmentView } from "../src/modules/inventory/media-schemas.ts";
import type { DatasheetSnapshot } from "../src/modules/inventory/datasheet-schemas.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { buildServer } from "../src/server.ts";

type Preview = {
  snapshot: DatasheetSnapshot;
  pdfBase64: string;
  previewHash: string;
};
type Article = { id: string; version: number };
const template = "standard-v1";
const localized = { language: "pl", template };

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.4d Inventory technical data sheets",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let owner: Scope;
    let neighbor: string;
    let viewerId: string;
    const cookies = new Map<string, string>();
    const requestOrigin = process.env.APP_ORIGIN!;
    let ip = 0;
    const call = (
      method: "GET" | "POST" | "PATCH",
      path: string,
      payload?: object | Buffer,
      options: {
        role?: string;
        project?: string;
        headers?: Record<string, string>;
      } = {},
    ) =>
      app.inject({
        method,
        url: `/api/projects/${options.project ?? owner.projectId}/inventory${path}`,
        headers: {
          origin: requestOrigin,
          cookie: cookies.get(options.role ?? "owner") ?? "",
          ...options.headers,
        },
        ...(payload ? { payload } : {}),
        remoteAddress: `198.18.47.${++ip}`,
      });
    async function json<T>(request: ReturnType<typeof call>, status = 200) {
      const response = await request;
      expect(response.statusCode, response.body.slice(0, 1000)).toBe(status);
      return response.json<T>();
    }
    async function failed(
      request: ReturnType<typeof call>,
      status: number,
      code: string,
    ) {
      const response = await request;
      expect(response.statusCode, response.body.slice(0, 1000)).toBe(status);
      expect(response.json()).toMatchObject({ error: { code } });
    }

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_FILES: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        ORBIT_CRM: "false",
        ORBIT_MARKETING: "false",
        ORBIT_CMS: "false",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      async function signIn(role: string) {
        const email = `datasheet-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: role },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          headers: { origin: requestOrigin },
          remoteAddress: `198.18.47.${++ip}`,
          payload: { email, password },
        });
        expect(response.statusCode, response.body).toBe(200);
        const header = response.headers["set-cookie"];
        cookies.set(
          role,
          (Array.isArray(header) ? header : [header])
            .map((part) => part!.split(";")[0])
            .join("; "),
        );
        return user.id;
      }
      const userId = await signIn("owner");
      viewerId = await signIn("viewer");
      const { id: workspaceId } = await authDb.workspace.create({
        data: {
          name: "Synthetic data sheet workspace",
          members: {
            create: [
              { userId, role: "owner" },
              { userId: viewerId, role: "viewer" },
            ],
          },
        },
      });
      async function project(name: string) {
        const row = await authDb.project.create({
          data: {
            workspaceId,
            name,
            language: "en",
            contentLanguages: ["en", "pl", "ar"],
          },
        });
        await authDb.projectMember.create({
          data: {
            workspaceId,
            projectId: row.id,
            userId: viewerId,
            role: "viewer",
          },
        });
        await scoped(workspaceId, row.id, (tx) =>
          tx.projectModule.create({
            data: {
              workspaceId,
              projectId: row.id,
              moduleId: "inventory",
              enabled: true,
              moduleVersion: "1.0.0",
            },
          }),
        );
        return row.id;
      }
      owner = {
        workspaceId,
        projectId: await project("Synthetic data sheets"),
        userId,
        role: "owner",
      };
      neighbor = await project("Synthetic isolated Inventory project");
      await scoped(workspaceId, owner.projectId, (tx) =>
        saveCompanyData(tx, owner, {
          version: 0,
          profile: {
            ...emptyCompanyProfile,
            legalName: "Łączniki Orbit",
            taxNumber: "PRIVATE-TAX-DATA",
          },
        }),
      );
    });

    afterAll(async () => {
      await app?.close();
      if (owner)
        await authDb.workspace.deleteMany({ where: { id: owner.workspaceId } });
      if (owner || viewerId)
        await authDb.user.deleteMany({
          where: { id: { in: [owner?.userId, viewerId].filter(Boolean) } },
        });
    });

    async function approveMedia(
      article: Article,
      media: MediaAssignmentView,
      fields: object = {},
    ) {
      const path = `/articles/${article.id}/media/${media.id}`;
      const approvedUse = await json<MediaAssignmentView>(
        call("PATCH", path, {
          visibility: "external",
          version: media.version,
          ...fields,
        }),
      );
      return json<MediaAssignmentView>(
        call("POST", `${path}/release`, {
          version: approvedUse.version,
          versionId: approvedUse.currentVersion.id,
          scope: "public",
          confirmed: true,
        }),
      );
    }

    it("generates, reviews, commits and versions a Unicode PDF with released and selected scoped sources", async () => {
      const firstArticle = await json<Article>(
        call("POST", "/articles", {
          sku: "DATA-100",
          name: "Connector",
          baseUnitCode: "piece",
          ean: "4006381333931",
          master: { internalNote: "PRIVATE-ARTICLE-NOTE" },
          content: [
            {
              locale: "pl",
              fields: {
                name: "Łącznik żółty — Φ 12 mm",
                shortDescription: "Przeznaczony do przepływu.",
                technicalDescription:
                  "Średnica nominalna 12,5 µm — tolerancja ±3 °C. ".repeat(220),
                purchaseDescription: "PRIVATE-PURCHASE-TEXT",
                internalDescription: "PRIVATE-INTERNAL-TEXT",
              },
            },
          ],
        }),
      );
      const path = `/articles/${firstArticle.id}`;
      const attributes = await scoped(
        owner.workspaceId,
        owner.projectId,
        async (tx) => {
          const tenant = {
            workspaceId: owner.workspaceId,
            projectId: owner.projectId,
          };
          const group = await tx.inventoryAttributeGroup.create({
            data: {
              ...tenant,
              id: randomUUID(),
              code: "TECHNICAL",
              name: "Technical",
              translations: { pl: { name: "Parametry" } },
            },
          });
          const measurement = await tx.inventoryAttributeDefinition.create({
            data: {
              ...tenant,
              id: randomUUID(),
              groupId: group.id,
              code: "RANGE",
              name: "Range",
              translations: { pl: { name: "Zakres" } },
              kind: "measurement",
              unitCode: "celsius",
            },
          });
          const hidden = await tx.inventoryAttributeDefinition.create({
            data: {
              ...tenant,
              id: randomUUID(),
              groupId: group.id,
              code: "SCRATCH",
              name: "Scratchpad",
              kind: "text",
            },
          });
          await tx.inventoryArticleAttribute.createMany({
            data: [
              {
                ...tenant,
                id: randomUUID(),
                articleId: firstArticle.id,
                definitionId: measurement.id,
                kind: "measurement",
                numericValue: "12.5",
                unitCode: "celsius",
              },
              {
                ...tenant,
                id: randomUUID(),
                articleId: firstArticle.id,
                definitionId: hidden.id,
                kind: "text",
                textValue: "PRIVATE-UNSELECTED-ATTRIBUTE",
              },
            ],
          });
          return { included: measurement.id, unselected: hidden.id };
        },
      );
      const { bytes } = await solidRaster("#195892", 64, 32);
      const imageHeaders = {
        "content-type": "application/octet-stream",
        "x-file-type": "image/png",
        "x-file-name": "synthetic.png",
      };
      const uploadImage = (role: "product" | "logo") =>
        json<{ item: MediaAssignmentView }>(
          call("POST", `${path}/media/upload?kind=image&role=${role}`, bytes, {
            headers: imageHeaders,
          }),
          201,
        );
      const image = await approveMedia(
        firstArticle,
        (await uploadImage("product")).item,
        {
          main: true,
          metadata: [
            { locale: "pl", title: "Widok z przodu", alt: "Niebieski łącznik" },
          ],
        },
      );
      const logo = await approveMedia(
        firstArticle,
        (await uploadImage("logo")).item,
        {
          metadata: [{ locale: "pl", title: "Logo firmy", decorative: true }],
        },
      );
      async function uploadManual(title: string) {
        return (
          await json<{ item: MediaAssignmentView }>(
            call(
              "POST",
              `${path}/media/upload?kind=document&role=manual&title=${encodeURIComponent(title)}&language=pl`,
              Buffer.from("Synthetic manual."),
              {
                headers: {
                  "content-type": "application/octet-stream",
                  "x-file-type": "text/plain",
                  "x-file-name": "manual.txt",
                },
              },
            ),
            201,
          )
        ).item;
      }
      const manual = await approveMedia(
        firstArticle,
        await uploadManual("Instrukcja łączenia"),
      );
      await uploadManual("PRIVATE-UNRELEASED-DOCUMENT");

      const sources = await json<{
        snapshot: DatasheetSnapshot;
        attributeOptions: Array<{ id: string; label: string; value: string }>;
        logoOptions: Array<{ id: string; label: string }>;
      }>(call("GET", `${path}/datasheets/sources?language=pl`));
      expect(sources.logoOptions).toEqual([
        { id: logo.id, label: "Logo firmy" },
      ]);
      expect(sources.snapshot).toMatchObject({
        companyName: "Łączniki Orbit",
        groups: [],
        mainImage: { assignmentId: image.id },
        product: { gtin: "4006381333931" },
        documents: [{ assignmentId: manual.id, title: "Instrukcja łączenia" }],
      });
      expect(sources.attributeOptions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: attributes.included,
            label: "Zakres",
            value: "12,5 °C",
          }),
        ]),
      );
      expect(JSON.stringify(sources.snapshot)).not.toContain("PRIVATE-");
      const choice = {
        ...localized,
        attributeIds: [attributes.included],
        companyLogoAssignmentId: logo.id,
      };
      const preview = await json<Preview>(
        call("POST", `${path}/datasheets/preview`, choice),
      );
      expect(preview.snapshot).toMatchObject({
        language: "pl",
        template,
        templateLanguage: "pl",
        articleId: firstArticle.id,
        documentVersion: 1,
        companyLogo: { assignmentId: logo.id },
        mainImage: { assignmentId: image.id, alt: "Niebieski łącznik" },
        groups: [
          {
            name: "Parametry",
            rows: [
              { id: attributes.included, label: "Zakres", value: "12,5 °C" },
            ],
          },
        ],
      });
      const bytesOfPreview = Buffer.from(preview.pdfBase64, "base64");
      expect(bytesOfPreview.toString("latin1")).toMatch(/\/Subtype \/Image/);
      expect(bytesOfPreview.toString("latin1")).toContain("/FontFile2");
      const decoded = await extractDocument(bytesOfPreview, "application/pdf");
      expect(decoded.pages).toBeGreaterThan(1);
      expect(decoded.text).toContain("Łącznik żółty — Φ 12 mm");
      expect(decoded.text).toContain("Karta danych technicznych");
      expect(decoded.text).toContain("Niebieski łącznik");
      expect(decoded.text).toContain("12,5 °C");
      expect(decoded.text).not.toContain("PRIVATE-");

      const input = {
        ...choice,
        generatedAt: preview.snapshot.generatedAt,
        previewHash: preview.previewHash,
      };
      const invalidProof = `${input.previewHash.startsWith("0") ? "1" : "0"}${input.previewHash.slice(1)}`;
      await failed(
        call("POST", `${path}/datasheets`, {
          ...input,
          previewHash: invalidProof,
        }),
        409,
        "DATASHEET_PREVIEW_STALE",
      );
      const saved = await Promise.all([
        json<MediaAssignmentView>(call("POST", `${path}/datasheets`, input)),
        json<MediaAssignmentView>(call("POST", `${path}/datasheets`, input)),
      ]);
      const first = saved[0]!;
      expect(saved[1]?.id).toBe(first.id);
      expect(first).toMatchObject({
        role: "datasheet",
        visibility: "internal",
        release: null,
        currentVersion: {
          generated: true,
          distributionSafe: true,
          number: 1,
          language: "pl",
        },
      });
      await failed(
        call("POST", `${path}/datasheets`, { ...input, attributeIds: [] }),
        409,
        "DATASHEET_PREVIEW_STALE",
      );

      const oldVersionPath = `${path}/media/${first.id}/versions/${first.currentVersion.id}/content`;
      const old = await call("GET", oldVersionPath);
      expect(old.statusCode, old.body.slice(0, 1000)).toBe(200);
      expect(old.rawPayload).toEqual(bytesOfPreview);
      const approved = await approveMedia(firstArticle, first);
      expect(approved.release?.versionId).toBe(first.currentVersion.id);
      const revisedChoice = {
        ...choice,
        assignmentId: first.id,
        version: approved.version,
      };
      const stale = await json<Preview>(
        call("POST", `${path}/datasheets/preview`, revisedChoice),
      );
      const article = await json<Article>(call("GET", path));
      await json(
        call("PATCH", path, {
          version: article.version,
          content: [
            { locale: "pl", fields: { shortDescription: "Opis po zmianie." } },
          ],
        }),
      );
      await failed(
        call("POST", `${path}/datasheets`, {
          ...revisedChoice,
          generatedAt: stale.snapshot.generatedAt,
          previewHash: stale.previewHash,
        }),
        409,
        "DATASHEET_PREVIEW_STALE",
      );
      const revised = await json<Preview>(
        call("POST", `${path}/datasheets/preview`, revisedChoice),
      );
      const second = await json<MediaAssignmentView>(
        call("POST", `${path}/datasheets`, {
          ...revisedChoice,
          generatedAt: revised.snapshot.generatedAt,
          previewHash: revised.previewHash,
        }),
      );
      expect(second.id).toBe(first.id);
      expect(second.currentVersion).toMatchObject({
        number: 2,
        predecessorId: first.currentVersion.id,
      });
      expect(second.release?.versionId).toBe(first.currentVersion.id);
      expect((await call("GET", oldVersionPath)).rawPayload).toEqual(
        bytesOfPreview,
      );
      const snapshots = await scoped(owner.workspaceId, owner.projectId, (tx) =>
        tx.inventoryMediaVersion.findMany({
          where: { projectId: owner.projectId, assetId: first.assetId },
          orderBy: { number: "asc" },
          select: { snapshot: true },
        }),
      );
      expect(snapshots[0]!.snapshot).toMatchObject(preview.snapshot);
      expect(snapshots[1]!.snapshot).toMatchObject(revised.snapshot);
      expect(revised.snapshot.product.shortDescription).toBe(
        "Opis po zmianie.",
      );
    }, 50_000);

    it("keeps image-less output possible and rejects unauthorized scope, unsupported Unicode and wrong selections", async () => {
      const article = await json<Article>(
        call("POST", "/articles", {
          sku: "DATA-CASES",
          name: "Tinned contact",
          baseUnitCode: "piece",
        }),
      );
      const path = `/articles/${article.id}`;
      const noImage = await json<Preview>(
        call("POST", `${path}/datasheets/preview`, {
          template,
          language: "en",
        }),
      );
      expect(noImage.snapshot.mainImage).toBeNull();
      expect(
        Buffer.from(noImage.pdfBase64, "base64").toString("latin1"),
      ).not.toMatch(/\/Subtype \/Image/);
      await failed(
        call("POST", `${path}/datasheets/preview`, {
          template,
          language: "ar",
        }),
        422,
        "DATASHEET_LANGUAGE_UNSUPPORTED",
      );
      await failed(
        call("POST", `${path}/datasheets/preview`, {
          template,
          language: "en",
          attributeIds: [randomUUID()],
        }),
        422,
        "DATASHEET_ATTRIBUTE_UNAVAILABLE",
      );
      await failed(
        call("POST", `${path}/datasheets/preview`, {
          template,
          language: "en",
          companyLogoAssignmentId: randomUUID(),
        }),
        404,
        "DATASHEET_LOGO_UNAVAILABLE",
      );
      await failed(
        call(
          "POST",
          `${path}/datasheets/preview`,
          { template, language: "en" },
          { role: "viewer" },
        ),
        403,
        "FORBIDDEN",
      );
      await failed(
        call(
          "POST",
          `${path}/datasheets/preview`,
          { template, language: "en" },
          { project: neighbor },
        ),
        404,
        "NOT_FOUND",
      );
      await json(
        call("PATCH", path, {
          version: article.version,
          content: [
            {
              locale: "en",
              fields: { technicalDescription: "Connector 工具" },
            },
          ],
        }),
      );
      await failed(
        call("POST", `${path}/datasheets/preview`, {
          template,
          language: "en",
        }),
        422,
        "DATASHEET_GLYPH_UNSUPPORTED",
      );
      const files = await scoped(owner.workspaceId, owner.projectId, (tx) =>
        tx.inventoryMediaAssignment.count({
          where: {
            workspaceId: owner.workspaceId,
            projectId: owner.projectId,
            articleId: article.id,
          },
        }),
      );
      expect(files).toBe(0);
    });
  },
);
