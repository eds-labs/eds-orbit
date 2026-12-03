import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { solidRaster } from "../../../packages/creative/src/raster.ts";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { extractDocument } from "../../../packages/knowledge/src/extract.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import type { SafetyArticle } from "../../../packages/schemas/src/inventory-safety.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { makeAuth } from "../src/auth.ts";
import type { MediaAssignmentView } from "../src/modules/inventory/media-schemas.ts";
import type { DatasheetSnapshot } from "../src/modules/inventory/datasheet-schemas.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { buildServer } from "../src/server.ts";
import { renderTechnicalPdf } from "../src/platform/documents/technical-pdf.ts";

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
      method: "GET" | "POST" | "PATCH" | "PUT",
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

    it("gates protected datasheets against exact-language warnings and current media releases", async () => {
      const article = await json<Article>(
        call("POST", "/articles", {
          sku: "DATA-SAFETY-100",
          name: "Synthetic valve",
          baseUnitCode: "piece",
          content: [{ locale: "pl", fields: { name: "Zawór testowy" } }],
        }),
      );
      const path = `/articles/${article.id}`;
      const addProfile = (key: string, requiresReleasedDeclaration: boolean) =>
        json<{ id: string }>(
          call("POST", "/safety-profiles", {
            key,
            label: "PL-Produktangaben",
            baseVersion: null,
            market: "PL",
            language: "pl",
            channel: "datasheet",
            rules: [
              "identity",
              "warning",
              "ce",
              "declaration",
              "released_image",
              ...(requiresReleasedDeclaration ? ["released_declaration"] : []),
            ],
            warningLanguages: ["pl"],
            requireGtin: false,
            requireModel: false,
            includeComponents: false,
          }),
        );
      const profile = await addProfile("regulated-datasheet-pl", false);
      const publicEvidence = await addProfile(
        "released-evidence-datasheet-pl",
        true,
      );
      const safety = { market: "PL", profileId: profile.id };
      const selection = {
        ...localized,
        safety: { ...safety, mode: "regulated" },
      };
      let data = await json<SafetyArticle>(
        call("PUT", `${path}/safety`, {
          version: article.version,
          model: null,
          responsible: null,
          warningApplicability: { state: "applicable", reason: null },
          ce: {
            state: "applicable",
            reason: "Synthetic conformity scope",
            marking: "CE",
          },
        }),
      );
      async function warning(language: string, value: string) {
        data = await json<SafetyArticle>(
          call("POST", `${path}/safety/warnings`, {
            version: data.version,
            language,
            status: "ready",
            body: {
              schema: "orbit-doc",
              version: 1,
              blocks: [{ type: "paragraph", content: [{ text: value }] }],
            },
          }),
        );
      }
      await warning("en", "ENGLISH-ONLY-WARNING");
      const declarationBytes = await renderTechnicalPdf({
        language: "pl",
        heading: "Synthetic declaration",
        subtitle: "Test fixture",
        issuer: "Synthetic issuer",
        revision: "1",
        generatedAt: "2026-07-01T10:00:00.000Z",
        identity: [],
        sections: [],
      });
      const media = (
        await json<{ item: MediaAssignmentView }>(
          call(
            "POST",
            `${path}/media/upload?kind=document&role=conformity&title=Signed%20reference&issuer=Synthetic%20issuer&issuedOn=2026-07-01&language=pl&versionLabel=C-3`,
            declarationBytes,
            {
              headers: {
                "content-type": "application/octet-stream",
                "x-file-type": "application/pdf",
                "x-file-name": "declaration.pdf",
              },
            },
          ),
          201,
        )
      ).item;
      data = await json<SafetyArticle>(
        call("POST", `${path}/safety/declarations`, {
          version: data.version,
          assignmentId: media.id,
          fileVersionId: media.currentVersion.id,
          coverage: [article.id],
          reference: "CONFORMITY-100",
          reviewOn: null,
        }),
      );

      const blocked = () =>
        failed(
          call("POST", `${path}/datasheets/preview`, selection),
          422,
          "DATASHEET_PRODUCT_SAFETY_INCOMPLETE",
        );
      await blocked();
      const draft = await json<Preview>(
        call("POST", `${path}/datasheets/preview`, {
          ...selection,
          safety: { ...safety, mode: "preview" },
        }),
      );
      expect(draft.snapshot.safety?.assessment).toMatchObject({
        status: "incomplete",
        issues: expect.arrayContaining([
          expect.objectContaining({
            code: "WARNING_LANGUAGE_MISSING",
            language: "pl",
          }),
        ]),
      });
      const draftText = (
        await extractDocument(
          Buffer.from(draft.pdfBase64, "base64"),
          "application/pdf",
        )
      ).text;
      expect(draftText).toContain("Wersja robocza");
      expect(draftText).toMatch(/Dowód\s+wewnętrzny/u);
      expect(draftText).not.toContain("ENGLISH-ONLY-WARNING");
      const proof = ({ snapshot, previewHash }: Preview) => ({
        generatedAt: snapshot.generatedAt,
        previewHash,
      });
      await failed(
        call("POST", `${path}/datasheets`, { ...selection, ...proof(draft) }),
        422,
        "DATASHEET_PRODUCT_SAFETY_INCOMPLETE",
      );

      await warning("pl", "Odłącz urządzenie przed otwarciem.");
      await blocked();
      const declarationAssignment = `${path}/media/${media.id}`;
      const declarationExternal = await json<MediaAssignmentView>(
        call("PATCH", declarationAssignment, {
          version: media.version,
          visibility: "external",
        }),
      );
      await failed(
        call("POST", `${declarationAssignment}/release`, {
          version: declarationExternal.version,
          versionId: media.currentVersion.id,
          scope: "public",
          confirmed: true,
        }),
        409,
        "INVENTORY_MEDIA_DISTRIBUTION_BLOCKED",
      );
      const image = (
        await json<{ item: MediaAssignmentView }>(
          call(
            "POST",
            `${path}/media/upload?kind=image&role=product`,
            (await solidRaster("#195892", 64, 32)).bytes,
            {
              headers: {
                "content-type": "application/octet-stream",
                "x-file-type": "image/png",
                "x-file-name": "synthetic.png",
              },
            },
          ),
          201,
        )
      ).item;
      const released = await approveMedia(article, image, { main: true });
      const requiresExternalDocument = {
        ...safety,
        profileId: publicEvidence.id,
      };
      const externalEvidence = await json<{ snapshot: DatasheetSnapshot }>(
        call(
          "GET",
          `${path}/datasheets/sources?language=pl&safetyMode=regulated&market=PL&profileId=${publicEvidence.id}`,
        ),
      );
      expect(
        externalEvidence.snapshot.safety?.assessment.issues.map(
          ({ code }) => code,
        ),
      ).toEqual(["DECLARATION_RELEASE_MISSING"]);
      await failed(
        call("POST", `${path}/datasheets/preview`, {
          ...selection,
          safety: { ...requiresExternalDocument, mode: "regulated" },
        }),
        422,
        "DATASHEET_PRODUCT_SAFETY_INCOMPLETE",
      );
      const preview = () =>
        json<Preview>(call("POST", `${path}/datasheets/preview`, selection));
      const first = await preview();
      expect(first.snapshot.safety?.assessment).toMatchObject({
        status: "complete",
        profile: { id: profile.id, version: 1 },
        product: {
          warnings: expect.arrayContaining([
            expect.objectContaining({ language: "pl", revision: 1 }),
          ]),
          declarations: [
            {
              fileVersionId: media.currentVersion.id,
              versionLabel: "C-3",
              releaseId: null,
            },
          ],
        },
      });
      expect(first.snapshot.mainImage?.releaseId).toBe(released.release?.id);
      await warning("pl", "Odłącz zasilanie i załóż rękawice.");
      await failed(
        call("POST", `${path}/datasheets`, { ...selection, ...proof(first) }),
        409,
        "DATASHEET_PREVIEW_STALE",
      );
      const final = await preview();
      expect(final.snapshot.safety?.assessment.revision).not.toBe(
        first.snapshot.safety?.assessment.revision,
      );
      await failed(
        call("POST", `${path}/datasheets`, { ...localized, ...proof(final) }),
        409,
        "DATASHEET_PREVIEW_STALE",
      );
      const saved = await json<MediaAssignmentView>(
        call("POST", `${path}/datasheets`, { ...selection, ...proof(final) }),
      );
      expect(saved).toMatchObject({
        visibility: "internal",
        release: null,
        currentVersion: { distributionSafe: false, generated: true },
      });
      const content = `${path}/media/${saved.id}/versions/${saved.currentVersion.id}/content`;
      const bytes = Buffer.from(final.pdfBase64, "base64");
      expect((await call("GET", content)).rawPayload).toEqual(bytes);
      const text = (await extractDocument(bytes, "application/pdf")).text;
      expect(text).toContain("Dane kompletne według profilu");
      expect(text).toContain("Odłącz zasilanie i załóż rękawice.");
      expect(text).toContain("CONFORMITY-100");
      expect(text).toMatch(/Dowód\s+wewnętrzny/u);
      const snapshot = await scoped(owner.workspaceId, owner.projectId, (tx) =>
        tx.inventoryMediaVersion.findUniqueOrThrow({
          where: { id: saved.currentVersion.id },
          select: { snapshot: true },
        }),
      );
      expect(snapshot.snapshot).toMatchObject(final.snapshot);

      const assignment = `${path}/media/${saved.id}`;
      const external = await json<MediaAssignmentView>(
        call("PATCH", assignment, {
          version: saved.version,
          visibility: "external",
        }),
      );
      await failed(
        call("POST", `${assignment}/release`, {
          version: external.version,
          versionId: saved.currentVersion.id,
          scope: "public",
          confirmed: true,
        }),
        409,
        "INVENTORY_MEDIA_DISTRIBUTION_BLOCKED",
      );
      const beforeRevoke = await preview();
      await json(
        call("POST", `${path}/media/${image.id}/revoke`, {
          version: released.version,
          releaseId: released.release!.id,
          confirmed: true,
        }),
      );
      await blocked();
      await failed(
        call("POST", `${path}/datasheets`, {
          ...selection,
          ...proof(beforeRevoke),
        }),
        422,
        "DATASHEET_PRODUCT_SAFETY_INCOMPLETE",
      );
      expect((await call("GET", content)).rawPayload).toEqual(bytes);
      await failed(
        call("POST", `${path}/datasheets/preview`, selection, {
          role: "viewer",
        }),
        403,
        "FORBIDDEN",
      );
      await failed(
        call("POST", `${path}/datasheets/preview`, selection, {
          project: neighbor,
        }),
        404,
        "NOT_FOUND",
      );
    }, 50_000);

    it("freezes effective variant sources and retains the original group media approval scope", async () => {
      const row = <T>(path: string, payload: object) =>
        json<T>(call("POST", path, payload));
      const technical = await row<{ id: string }>("/attribute-groups", {
        code: "SHEET_VARIANT",
        name: "Technical characteristics",
      });
      const axis = await row<{ id: string }>("/attributes", {
        groupId: technical.id,
        code: "SHEET_FINISH",
        name: "Finish",
        kind: "single",
        variantAxis: true,
      });
      const option = await row<{ id: string }>(
        `/attributes/${axis.id}/options`,
        {
          code: "NICKEL",
          name: "Nickel",
        },
      );
      const length = await row<{ id: string }>("/attributes", {
        groupId: technical.id,
        code: "SHEET_DIMENSION",
        name: "Length",
        kind: "measurement",
        unitCode: "mm",
      });
      const { group } = await row<{ group: { id: string; version: number } }>(
        "/variant-groups",
        {
          code: "SHEET_FAMILY",
          name: "Connector",
          axisIds: [axis.id],
          baseUnitCode: "piece",
        },
      );
      const root = `/variant-groups/${group.id}`;
      const { variants } = await row<{ variants: { articleId: string }[] }>(
        root + "/apply",
        {
          version: group.version,
          variants: [{ sku: "DATA-CHILD-01", optionIds: [option.id] }],
        },
      );
      const articleId = variants[0]!.articleId;
      const path = `/articles/${articleId}`;
      const content = (version: number, shortDescription: string) =>
        json(
          call("PATCH", root + "/content", {
            locale: "pl",
            version,
            fields: {
              name: "Łącznik wariantowy",
              shortDescription,
              technicalDescription: "Wspólny opis techniczny.",
              internalDescription: "PRIVATE-GROUP-COPY",
            },
          }),
        );
      await content(0, "Wspólny opis.");
      const initialGroup = await json<{ version: number }>(
        call("GET", root + "/attributes"),
      );
      const brand = await row<{ id: string }>("/brands", {
        name: "Orbit Connect",
      });
      const masterGroup = await json<{ version: number }>(
        call("PATCH", root + "/master-defaults", {
          version: initialGroup.version,
          brandId: brand.id,
          manufacturerId: null,
          itemGroupId: null,
          originCountry: null,
          customsCode: null,
          customsSystem: null,
          categoryIds: [],
          primaryCategoryId: null,
          tagIds: [],
        }),
      );
      const updatedGroup = await json<{ version: number }>(
        call("PATCH", root + "/attributes", {
          version: masterGroup.version,
          attributes: [
            {
              definitionId: length.id,
              value: { kind: "measurement", number: "12.5", unitCode: "mm" },
            },
          ],
        }),
      );
      const { bytes } = await solidRaster("#144D9A", 40, 20);
      const { item: image } = await json<{ item: MediaAssignmentView }>(
        call("POST", root + "/media/upload?kind=image&role=product", bytes, {
          headers: {
            "content-type": "application/octet-stream",
            "x-file-type": "image/png",
            "x-file-name": "shared.png",
          },
        }),
        201,
      );
      const groupImagePath = `${root}/media/${image.id}`;
      const visibleImage = await json<MediaAssignmentView>(
        call("PATCH", groupImagePath, {
          version: image.version,
          visibility: "external",
          main: true,
          metadata: [{ locale: "pl", alt: "Wspólny widok produktu" }],
        }),
      );
      const approved = await json<MediaAssignmentView>(
        call("POST", groupImagePath + "/release", {
          version: visibleImage.version,
          versionId: visibleImage.currentVersion.id,
          scope: "public",
          confirmed: true,
        }),
      );
      const { item: manual } = await json<{ item: MediaAssignmentView }>(
        call(
          "POST",
          root +
            "/media/upload?kind=document&role=manual&language=pl&title=Instrukcja",
          Buffer.from("Synthetic shared manual."),
          {
            headers: {
              "content-type": "application/octet-stream",
              "x-file-type": "text/plain",
              "x-file-name": "shared-manual.txt",
            },
          },
        ),
        201,
      );
      const manualPath = `${root}/media/${manual.id}`;
      const visibleManual = await json<MediaAssignmentView>(
        call("PATCH", manualPath, {
          version: manual.version,
          visibility: "external",
        }),
      );
      const approvedManual = await json<MediaAssignmentView>(
        call("POST", manualPath + "/release", {
          version: visibleManual.version,
          versionId: manual.currentVersion.id,
          scope: "public",
          confirmed: true,
        }),
      );
      const choice = { ...localized, attributeIds: [axis.id, length.id] };
      const preview = (payload: object) =>
        row<Preview>(path + "/datasheets/preview", payload);
      const save = (payload: object, sheet: Preview) =>
        call("POST", path + "/datasheets", {
          ...payload,
          generatedAt: sheet.snapshot.generatedAt,
          previewHash: sheet.previewHash,
        });
      const firstPreview = await preview(choice);
      expect(firstPreview.snapshot).toMatchObject({
        variant: {
          groupId: group.id,
          groupVersion: updatedGroup.version,
          groupContentRevisions: [{ locale: "pl", version: 1 }],
          textSources: {
            name: "group_requested",
            shortDescription: "group_requested",
            technicalDescription: "group_requested",
          },
        },
        product: {
          name: "Łącznik wariantowy",
          brand: "Orbit Connect",
          shortDescription: "Wspólny opis.",
        },
        mainImage: {
          assignmentId: image.id,
          ownerId: group.id,
          versionId: approved.currentVersion.id,
          releaseId: approved.release!.id,
          source: "group",
        },
        documents: [
          {
            assignmentId: manual.id,
            ownerId: group.id,
            versionId: manual.currentVersion.id,
            releaseId: approvedManual.release!.id,
            source: "group",
            title: "Instrukcja",
          },
        ],
        groups: [
          {
            rows: expect.arrayContaining([
              expect.objectContaining({
                id: axis.id,
                value: "Nickel",
                origin: "fixed",
              }),
              expect.objectContaining({
                id: length.id,
                value: "12,5 mm",
                origin: "group",
                sourceGroupVersion: updatedGroup.version,
              }),
            ]),
          },
        ],
      });
      expect(JSON.stringify(firstPreview.snapshot)).not.toContain(
        "PRIVATE-GROUP-COPY",
      );
      const first = await json<MediaAssignmentView>(save(choice, firstPreview));
      expect(first.currentVersion).toMatchObject({
        number: 1,
        distributionSafe: false,
      });
      const assignmentPath = `${path}/media/${first.id}`;
      const external = await json<MediaAssignmentView>(
        call("PATCH", assignmentPath, {
          version: first.version,
          visibility: "external",
        }),
      );
      await failed(
        call("POST", assignmentPath + "/release", {
          version: external.version,
          versionId: first.currentVersion.id,
          scope: "public",
          confirmed: true,
        }),
        409,
        "INVENTORY_MEDIA_DISTRIBUTION_BLOCKED",
      );
      const next = {
        ...choice,
        assignmentId: first.id,
        version: external.version,
      };
      const stale = await preview(next);
      await json(
        call("POST", groupImagePath + "/revoke", {
          version: approved.version,
          releaseId: approved.release!.id,
          confirmed: true,
        }),
      );
      await failed(save(next, stale), 409, "DATASHEET_PREVIEW_STALE");
      await content(1, "Opis po zmianie.");
      const nextPreview = await preview(next);
      expect(nextPreview.snapshot).toMatchObject({
        mainImage: null,
        product: { shortDescription: "Opis po zmianie." },
        variant: { groupContentRevisions: [{ locale: "pl", version: 2 }] },
      });
      const revised = await json<MediaAssignmentView>(save(next, nextPreview));
      expect(revised.currentVersion).toMatchObject({
        number: 2,
        predecessorId: first.currentVersion.id,
      });
      const stored = await call(
        "GET",
        `${assignmentPath}/versions/${first.currentVersion.id}/content`,
      );
      expect(stored.statusCode).toBe(200);
      expect(stored.rawPayload).toEqual(
        Buffer.from(firstPreview.pdfBase64, "base64"),
      );
    });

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
