import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import type {
  ArticleContent,
  CategoryContent,
  ContentLanguageConfig,
} from "../../../packages/schemas/src/inventory-content.ts";
import { makeAuth } from "../src/auth.ts";
import {
  offerArticleTextDefaults,
  purchaseArticleTextDefaults,
} from "../src/modules/inventory/contract.ts";
import { buildServer } from "../src/server.ts";

type Role = "owner" | "viewer";
type Method = "GET" | "POST" | "PATCH";
type Detail<Content> = {
  id: string;
  name: string;
  version: number;
  content: Content[];
  contentLanguages: ContentLanguageConfig;
};
type Article = Detail<ArticleContent> & {
  sku: string;
  positions: { id: string }[];
  master: { internalNote: string | null };
};
type Category = Detail<CategoryContent> & {
  categoryNumber: string;
  parentId: string | null;
};
type ArticlePage = {
  items: { id: string; contentSummary: Record<string, boolean> }[];
  total: number;
};

const richText = {
  schema: "orbit-doc",
  version: 1,
  blocks: [
    { type: "heading", level: 2, content: [{ text: "Pump specifications" }] },
    {
      type: "paragraph",
      content: [
        {
          text: "Reference",
          marks: ["bold", "italic"],
          link: { href: "https://example.invalid/docs" },
        },
      ],
    },
    {
      type: "list",
      ordered: true,
      items: [[{ type: "paragraph", content: [{ text: "Housing" }] }]],
    },
  ],
} as const;

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.4c localized Inventory texts",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let project: string;
    let neighbor: string;
    let disabled: string;
    const accounts = new Map<Role, { id: string; cookie: string }>();
    let requestNo = 0;

    function call(
      method: Method,
      path: string,
      payload?: object,
      projectId = project,
      role: Role = "owner",
    ) {
      requestNo += 1;
      return app.inject({
        method,
        url: `/api/projects/${projectId}/inventory${path}`,
        remoteAddress: [
          198,
          20,
          Math.floor(requestNo / 250),
          (requestNo % 250) + 1,
        ].join("."),
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(role)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    }

    async function ok<T>(request: ReturnType<typeof call>) {
      const response = await request;
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    }

    async function fails(
      request: ReturnType<typeof call>,
      status: number,
      code?: string,
    ) {
      const response = await request;
      expect(response.statusCode, response.body).toBe(status);
      if (code) expect(response.json()).toMatchObject({ error: { code } });
    }

    function createArticle(
      sku: string,
      fields: object = {},
      projectId = project,
    ) {
      return ok<Article>(
        call(
          "POST",
          "/articles",
          { sku, name: sku, baseUnitCode: "piece", ...fields },
          projectId,
        ),
      );
    }

    function editArticle(
      article: Article,
      fields: object,
      projectId = project,
    ) {
      return ok<Article>(
        call(
          "PATCH",
          "/articles/" + article.id,
          { version: article.version, ...fields },
          projectId,
        ),
      );
    }

    function createCategory(name: string, fields: object = {}) {
      return ok<Category>(
        call("POST", "/categories", {
          name,
          parentId: null,
          sortOrder: 0,
          ...fields,
        }),
      );
    }

    const scope = (projectId = project): Scope => ({
      workspaceId,
      projectId,
      userId: accounts.get("owner")!.id,
      role: "owner",
    });

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_FINANCE: "false",
        ORBIT_SALES: "false",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const role of ["owner", "viewer"] as const) {
        const email = "inventory-content-" + randomUUID() + "@example.invalid";
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: role },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: role === "owner" ? "198.18.92.10" : "198.18.92.11",
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const cookie = (
          Array.isArray(response.headers["set-cookie"])
            ? response.headers["set-cookie"]
            : [response.headers["set-cookie"]]
        )
          .map((entry) => entry!.split(";")[0])
          .join("; ");
        accounts.set(role, { id: user.id, cookie });
      }

      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic content accounts",
          members: {
            create: [...accounts].map(([role, { id }]) => ({
              userId: id,
              role,
            })),
          },
        },
      });
      workspaceId = workspace.id;
      async function addProject(enabled: boolean) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name: "Localized fixture project",
            language: "en",
            contentLanguages: ["en", "de", "fr"],
            members: {
              create: { userId: accounts.get("viewer")!.id, role: "viewer" },
            },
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
      project = await addProject(true);
      neighbor = await addProject(true);
      disabled = await addProject(false);
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.deleteMany({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
    });

    it("keeps the canonical name and text purposes distinct while sharing one versioned save", async () => {
      const initial = await createArticle("CONTENT-ROUNDTRIP", {
        name: "Original operating name",
        activate: true,
        location: "MAIN",
        master: { internalNote: "Operational remark" },
      });
      expect(initial.content).toEqual([]);
      expect(initial.contentLanguages).toEqual({
        defaultLanguage: "en",
        languages: ["en", "de", "fr"],
        canonicalNameLanguage: null,
      });
      const english = {
        name: "Hydraulic pump",
        shortDescription: "A compact pump",
        longDescription: richText,
        technicalDescription: "Configuration A",
        salesDescription: "Sales description A",
        purchaseDescription: "Supplier requirements A",
        internalDescription: "Private safety review",
        keywords: ["Café Pump", "CAFE pump", "Component A"],
        seoTitle: "Hydraulic Pumps",
        seoDescription: "A hydraulic product",
        slug: "Hydraulic Pump",
      };
      const saved = await editArticle(initial, {
        content: [
          { locale: "en", fields: english },
          {
            locale: "de",
            fields: {
              name: "Hydraulikpumpe",
              salesDescription: "Verkaufstext",
            },
          },
          {
            locale: "fr",
            fields: { name: "Pompe hydraulique", salesDescription: "" },
          },
        ],
      });
      expect(saved).toMatchObject({
        id: initial.id,
        sku: initial.sku,
        name: english.name,
        version: initial.version + 1,
        contentLanguages: { canonicalNameLanguage: "en" },
        master: { internalNote: "Operational remark" },
      });
      expect(
        saved.content.find(({ locale }) => locale === "en")?.fields,
      ).toEqual({
        ...english,
        slug: "hydraulic-pump",
        keywords: ["Café Pump", "Component A"],
        name: null,
      });
      expect(await ok<Article>(call("GET", "/articles/" + initial.id))).toEqual(
        saved,
      );
      const [defaults, purchase, audit] = await scoped(
        workspaceId,
        project,
        async (tx) =>
          Promise.all([
            offerArticleTextDefaults(
              tx,
              scope(),
              [{ itemId: initial.positions[0]!.id }],
              "fr",
            ),
            purchaseArticleTextDefaults(tx, scope(), [initial.id], "de"),
            tx.auditEvent.findMany({
              where: {
                projectId: project,
                action: "inventory.article.content_updated",
              },
            }),
          ]),
      );
      expect(defaults).toEqual({
        language: "fr",
        lines: [{ unit: "piece", articleName: "Pompe hydraulique", description: "" }],
      });
      expect(purchase).toEqual({
        language: "de",
        lines: [
          {
            articleName: "Hydraulikpumpe",
            description: "Supplier requirements A",
          },
        ],
      });
      expect(audit).toHaveLength(1);
      expect(JSON.stringify(audit)).not.toContain("Private safety review");

      await fails(
        call("PATCH", "/articles/" + initial.id, {
          version: initial.version,
          content: [
            { locale: "de", fields: { shortDescription: "Stale edit" } },
          ],
        }),
        409,
        "ARTICLE_VERSION_CONFLICT",
      );
      const cleared = await editArticle(saved, {
        name: "Canonical pump label",
        content: [{ locale: "fr", fields: { salesDescription: null } }],
      });
      const commercial = await scoped(workspaceId, project, (tx) =>
        offerArticleTextDefaults(
          tx,
          scope(),
          [{ itemId: initial.positions[0]!.id }],
          "fr",
        ),
      );
      expect(commercial.lines[0]).toEqual({
        unit: "piece",
        articleName: "Pompe hydraulique",
        description: english.salesDescription,
      });
      expect(cleared.name).toBe("Canonical pump label");
      await fails(
        call("GET", "/articles/" + initial.id, undefined, neighbor),
        404,
        "NOT_FOUND",
      );
      await fails(
        call("GET", "/articles/" + initial.id, undefined, project, "viewer"),
        403,
      );
      await fails(call("GET", "/content-languages", undefined, disabled), 404);
    });

    it("resolves content-language settings independently of canonical labels and preserves inactive translations", async () => {
      const article = await createArticle(
        "CONTENT-LOCALES",
        { name: "Canonical", activate: true, location: "MAIN" },
        neighbor,
      );
      const localized = await editArticle(
        article,
        {
          content: [
            { locale: "en", fields: { name: "Canonical EN" } },
            {
              locale: "de",
              fields: { name: "Übersetzt DE", shortDescription: "Aktiv" },
            },
          ],
        },
        neighbor,
      );
      const legacy = await createArticle(
        "CONTENT-NEW-DEFAULT",
        {
          name: "Untagged original",
          content: [{ locale: "de", fields: { name: "Frühere Übersetzung" } }],
        },
        neighbor,
      );
      await authDb.project.update({
        where: { id: neighbor },
        data: { language: "de" },
      });
      const defaultTranslation = await editArticle(
        legacy,
        {
          content: [
            { locale: "de", fields: { name: "Aktualisierte Übersetzung" } },
          ],
        },
        neighbor,
      );
      expect(defaultTranslation).toMatchObject({
        name: "Untagged original",
        contentLanguages: {
          defaultLanguage: "de",
          canonicalNameLanguage: null,
        },
        content: [
          { locale: "de", fields: { name: "Aktualisierte Übersetzung" } },
        ],
      });

      const fresh = await ok<Article>(
        call("GET", "/articles/" + localized.id, undefined, neighbor),
      );
      expect(fresh).toMatchObject({
        name: "Canonical EN",
        contentLanguages: {
          defaultLanguage: "de",
          canonicalNameLanguage: "en",
        },
      });
      const commercial = await scoped(workspaceId, neighbor, (tx) =>
        offerArticleTextDefaults(tx, scope(neighbor), [
          { itemId: article.positions[0]!.id },
        ]),
      );
      expect(commercial.lines[0]).toEqual({
        unit: "piece",
        articleName: "Übersetzt DE",
        description: null,
      });

      await authDb.project.update({
        where: { id: neighbor },
        data: { language: "en", contentLanguages: ["en", "fr"] },
      });
      expect(
        (
          await ok<Article>(
            call("GET", "/articles/" + localized.id, undefined, neighbor),
          )
        ).content.map(({ locale }) => locale),
      ).toEqual(["en"]);
      await fails(
        call(
          "PATCH",
          "/articles/" + localized.id,
          {
            version: localized.version,
            content: [
              { locale: "de", fields: { shortDescription: "Unavailable" } },
            ],
          },
          neighbor,
        ),
        400,
        "CONTENT_LANGUAGE_DISABLED",
      );

      await authDb.project.update({
        where: { id: neighbor },
        data: { contentLanguages: ["en", "de", "fr"] },
      });
      expect(
        (
          await ok<Article>(
            call("GET", "/articles/" + localized.id, undefined, neighbor),
          )
        ).content,
      ).toContainEqual(
        expect.objectContaining({
          locale: "de",
          fields: expect.objectContaining({ shortDescription: "Aktiv" }),
        }),
      );
    });

    it("searches internal normalized names and keywords, and filters and sorts per-language completeness", async () => {
      const detailed = await createArticle("LOCAL-SEARCH-1", {
        content: [
          {
            locale: "de",
            fields: {
              name: "Öldruckgehäuse",
              shortDescription: "Kurz",
              longDescription: richText,
              seoTitle: "Gehäuse",
              seoDescription: "Gehäuse aus Aluminium",
              slug: "Gehäuse",
              keywords: ["Prüfstraße", "Schott GmbH"],
            },
          },
          { locale: "fr", fields: { name: "Carter" } },
        ],
      });
      await createArticle("LOCAL-SEARCH-2", {}, neighbor);
      for (const q of ["prufstrasse", "oldruckgehause", "SCHOTT GmbH"]) {
        const match = await ok<ArticlePage>(
          call("GET", "/articles?q=" + encodeURIComponent(q)),
        );
        expect(match.items.map(({ id }) => id)).toEqual([detailed.id]);
      }
      const result = await ok<ArticlePage>(
        call(
          "GET",
          "/articles?contentLocale=de&hasShortDescription=true&hasLongDescription=true&missingTranslations=false&missingSeo=false&sort=hasLongDescription",
        ),
      );
      expect(
        result.items.map(({ id, contentSummary }) => ({ id, contentSummary })),
      ).toEqual([
        {
          id: detailed.id,
          contentSummary: {
            hasShortDescription: true,
            hasLongDescription: true,
            missingTranslations: false,
            missingSeo: false,
          },
        },
      ]);
      expect(
        (
          await ok<ArticlePage>(
            call("GET", "/articles?q=oldruckgehause", undefined, neighbor),
          )
        ).total,
      ).toBe(0);
    });

    it("enforces scoped slugs, keeps deliberate slugs on rename and controls category duplication", async () => {
      const category = await createCategory("Pumps", {
        content: [
          {
            locale: "en",
            fields: {
              name: "Pumps",
              slug: "Café Pumps",
              shortDescription: "",
              seoTitle: "Pumps",
              seoDescription: "All pumps",
            },
          },
          {
            locale: "de",
            fields: {
              name: "Pumpen",
              slug: "Pumpen",
              longDescription: richText,
            },
          },
        ],
      });
      const categoryPath = "/categories/" + category.id;
      expect(
        await ok<Category>(call("GET", categoryPath + "/content")),
      ).toEqual(category);
      const article = await createArticle("LOCALIZATION-SLUG-1", {
        content: [{ locale: "en", fields: { slug: "Café Pumps" } }],
      });
      const check = (query: string, projectId = project) =>
        ok<{ slug: string; available: boolean }>(
          call(
            "GET",
            "/content-slug?entity=article&locale=en&value=CAFÉ%20PUMPS" + query,
            undefined,
            projectId,
          ),
        );
      expect(await check("")).toEqual({ slug: "cafe-pumps", available: false });
      expect(await check("&id=" + article.id)).toEqual({
        slug: "cafe-pumps",
        available: true,
      });
      expect(await check("", neighbor)).toEqual({
        slug: "cafe-pumps",
        available: true,
      });
      expect(
        (await editArticle(article, { name: "Renamed" })).content[0]?.fields
          .slug,
      ).toBe("cafe-pumps");

      const conflicting = await createArticle("LOCALIZATION-SLUG-2");
      await fails(
        call("PATCH", "/articles/" + conflicting.id, {
          version: conflicting.version,
          content: [
            { locale: "de", fields: { name: "Rolled back" } },
            { locale: "en", fields: { slug: "Cafe Pumps" } },
          ],
        }),
        409,
        "CONTENT_SLUG_CONFLICT",
      );
      expect(
        await ok<Article>(call("GET", "/articles/" + conflicting.id)),
      ).toMatchObject({
        version: conflicting.version,
        content: [],
      });
      const disjoint = await editArticle(conflicting, {
        content: [{ locale: "de", fields: { slug: "Cafe Pumps" } }],
      });
      expect(disjoint.content[0]?.fields.slug).toBe("cafe-pumps");

      const duplicate = await ok<Category>(
        call("POST", categoryPath + "/duplicate", {
          name: "Pumps copy",
          parentId: null,
          sortOrder: 0,
          active: true,
          version: category.version,
          copyContent: true,
        }),
      );
      expect(duplicate.id).not.toBe(category.id);
      expect(duplicate.categoryNumber).not.toBe(category.categoryNumber);
      expect(duplicate.content).toEqual(
        category.content.map((row) => ({
          ...row,
          fields: { ...row.fields, slug: null },
        })),
      );
      expect(duplicate.contentLanguages.canonicalNameLanguage).toBe("en");
      expect(
        (
          await ok<Category>(
            call("POST", categoryPath + "/duplicate", {
              name: "Empty copy",
              parentId: null,
              sortOrder: 0,
              active: true,
              version: category.version,
            }),
          )
        ).content,
      ).toEqual([]);
      await fails(
        call("PATCH", categoryPath, {
          content: [{ locale: "de", fields: { name: "Neue Pumpen" } }],
        }),
        400,
      );
      const updated = await ok<Category>(
        call("PATCH", categoryPath, {
          version: category.version,
          content: [{ locale: "de", fields: { name: "Neue Pumpen" } }],
        }),
      );
      expect(updated).toMatchObject({
        id: category.id,
        categoryNumber: category.categoryNumber,
        parentId: category.parentId,
      });
      expect(
        updated.content.find(({ locale }) => locale === "de")?.fields,
      ).toMatchObject({ name: "Neue Pumpen", slug: "pumpen" });
    });

    it("rejects stored HTML, unsafe links, external assets and oversized fields", async () => {
      const article = await createArticle("LOCALIZATION-VALIDATION");
      const reject = (fields: object) =>
        fails(
          call("PATCH", "/articles/" + article.id, {
            version: article.version,
            content: [{ locale: "en", fields }],
          }),
          400,
        );
      await reject({ longDescription: "<p>Not a document</p>" });
      await reject({
        longDescription: {
          schema: "orbit-doc",
          version: 1,
          blocks: [
            {
              type: "paragraph",
              content: [
                { text: "File", link: { href: "file:///synthetic/example" } },
              ],
            },
          ],
        },
      });
      await reject({
        longDescription: {
          schema: "orbit-doc",
          version: 1,
          blocks: [
            { type: "image", src: "https://example.invalid/example.png" },
          ],
        },
      });
      await reject({ shortDescription: "x".repeat(2001) });
      await reject({ seoTitle: "x".repeat(301) });
      const category = await createCategory("Public category");
      await fails(
        call("PATCH", "/categories/" + category.id, {
          version: category.version,
          content: [
            { locale: "en", fields: { internalDescription: "Private" } },
          ],
        }),
        400,
      );
    });
    type Row = { id: string; version: number };
    async function family(code: string, optionCount: number) {
      const taxonomy = await ok<Row>(call("POST", "/attribute-groups", { code, name: code }));
      const axis = await ok<Row>(call("POST", "/attributes", {
        code: code + "_AXIS", name: code, groupId: taxonomy.id, kind: "single", variantAxis: true,
      }));
      const options = [];
      for (let index = 0; index < optionCount; index++) {
        options.push(await ok<Row>(call("POST", `/attributes/${axis.id}/options`, {
          code: "OPTION_" + index, name: "Option " + index,
        })));
      }
      const { group } = await ok<{ group: Row }>(call("POST", "/variant-groups", {
        code, name: code, baseUnitCode: "piece", axisIds: [axis.id],
      }));
      const { variants } = await ok<{ variants: { articleId: string; created: boolean }[] }>(call("POST", `/variant-groups/${group.id}/apply`, {
        version: group.version, variants: options.map(({ id }, index) => ({ sku: code + "-" + index, optionIds: [id] })),
      }));
      return { group, variants, axis, options };
    }

    it("resolves group master links and localized purposes without rewriting children", async () => {
      const { group, variants, axis, options } = await family("HERITANCE", 2);
      const [first, second] = variants.map(({ articleId }) => articleId);
      const { id: manufacturerId } = await ok<Row>(call("POST", "/manufacturers", { partnerName: "Needleworks" }));
      const { id: itemGroupId } = await ok<Row>(call("POST", "/item-groups", { name: "Group merchandise" }));
      const { id: categoryId } = await ok<Row>(call("POST", "/categories", { name: "Shared catalog category", parentId: null, sortOrder: 0 }));
      const { id: tagId } = await ok<Row>(call("POST", "/article-tags", { name: "Shared textiles", color: "blue" }));
      const masterPath = `/variant-groups/${group.id}/master-defaults`;
      const textPath = `/variant-groups/${group.id}/content`;
      const masterInput = {
        version: group.version, manufacturerId, brandId: null, itemGroupId, originCountry: "PT",
        customsCode: "2400", customsSystem: null, categoryIds: [categoryId], primaryCategoryId: categoryId, tagIds: [tagId],
      };
      expect(await ok(call("POST", masterPath + "/impact", masterInput))).toMatchObject({ blocked: false, affectedVariants: 2 });
      const master = await ok<{ version: number }>(call("PATCH", masterPath, masterInput));
      await fails(call("PATCH", masterPath, masterInput), 409);
      const changeText = (locale: string, version: number, fields: object) => call("PATCH", textPath, { locale, version, fields });
      await ok(changeText("en", 0, {
        name: "Shared product", salesDescription: "Shared English offer", internalDescription: "Internal group confidential",
        purchaseDescription: "Purchase source", seoTitle: "Group SEO", keywords: ["Héritage Textile"], longDescription: richText,
      }));
      await ok(changeText("de", 0, { salesDescription: "Verkauf der Gruppe", shortDescription: "Gemeinsame Beschreibung" }));
      await fails(changeText("de", 0, { salesDescription: "Stale" }), 409);
      await fails(changeText("de", 1, { slug: "invalid-shared-slug" }), 400);
      await fails(changeText("de", 1, { longDescription: { schema: "orbit-doc", version: 1, blocks: [{ type: "html" }] } }), 400);
      await fails(call("GET", textPath, undefined, neighbor), 404);
      const detail = await ok<Article>(call("GET", `/articles/${first}`));
      expect(detail).toMatchObject({ name: expect.stringContaining("Option 0"), manufacturerId: null, manufacturer: { id: manufacturerId } });
      expect(detail).toMatchObject({ variantGroupContent: { groupId: group.id } });
      const saved = await editArticle(detail, { content: [{ locale: "en", fields: { salesDescription: "Own default", slug: "child-zero" } }] });
      const sales = (locale: string) => scoped(workspaceId, project, (tx) => offerArticleTextDefaults(tx, scope(), [{ articleId: first! }], locale));
      const prior = await sales("de");
      expect(prior).toEqual({
        language: "de",
        lines: [{ unit: "piece", articleName: "Shared product", description: "Verkauf der Gruppe" }],
      });
      const excluded = await editArticle(saved, { content: [{ locale: "de", fields: { salesDescription: "" } }] });
      expect(await sales("de")).toMatchObject({ lines: [{ description: "" }] });
      await editArticle(excluded, { content: [{ locale: "de", fields: { salesDescription: null } }] });
      const beforeGroupEdit = await ok<Article & { variantGroupContent: { revision: string } }>(call("GET", `/articles/${first}`));
      await ok(changeText("de", 1, { salesDescription: "Gruppentext bearbeitet" }));
      await fails(call("PATCH", `/articles/${first}`, {
        version: beforeGroupEdit.version,
        groupContentRevision: beforeGroupEdit.variantGroupContent.revision,
        content: [{ locale: "de", fields: { salesDescription: "Stale child draft" } }],
      }), 409, "ARTICLE_VERSION_CONFLICT");
      expect(await sales("de")).toMatchObject({ lines: [{ description: "Gruppentext bearbeitet" }] });
      expect(prior.lines[0]?.description).toBe("Verkauf der Gruppe");
      expect(await scoped(workspaceId, project, (tx) => purchaseArticleTextDefaults(tx, scope(), [first!], "fr")))
        .toMatchObject({ lines: [{ description: "Purchase source" }] });

      const listWith = (params: string) => ok<ArticlePage>(call("GET", "/articles?" + params));
      expect((await listWith(`manufacturerId=${manufacturerId}&pageSize=1`)).total).toBe(2);
      expect((await listWith("q=Heritage%20Textile")).total).toBe(2);
      expect((await listWith(`category=${categoryId}&tagIds=${tagId}`)).total).toBe(2);
      const childPath = `/articles/${first}/variant-master`;
      const child = await ok<{ version: number; groupVersion: number; policy: object }>(call("GET", childPath));
      const suppress = { ...child.policy, version: child.version, groupVersion: child.groupVersion,
        emptyFields: ["manufacturerId"], excludedCategoryIds: [categoryId], excludedTagIds: [tagId] };
      const childSaved = await ok<typeof child>(call("PATCH", childPath, suppress));
      expect(childSaved).toMatchObject({ primaryConflict: true, effective: { manufacturerId: null, tagIds: [], categoryIds: [] } });
      expect((await listWith(`manufacturerId=${manufacturerId}&pageSize=1`)).items.map(({ id }) => id)).toEqual([second]);
      expect((await listWith(`category=${categoryId}&tagIds=${tagId}`)).total).toBe(1);
      await ok(call("PATCH", childPath, {
        ...childSaved.policy, version: childSaved.version, groupVersion: childSaved.groupVersion,
        emptyFields: [], excludedCategoryIds: [], excludedTagIds: [],
      }));
      expect((await listWith(`category=${categoryId}&tagIds=${tagId}`)).total).toBe(2);
      const preview = await ok(call("POST", `/variant-groups/${group.id}/preview`, { selections: [{ definitionId: axis.id, optionIds: [options[0]!.id] }] }));
      expect(preview).toMatchObject({ version: master.version, defaults: { hasMaster: true, categoryCount: 1, textLocaleCount: 2 },
        candidates: [{ existingArticleId: first, inheritedImageCount: 0 }] });
      const replay = await ok(call("POST", `/variant-groups/${group.id}/apply`, { version: master.version, variants: [{ sku: "HERITANCE-0", optionIds: [options[0]!.id] }] }));
      expect(replay).toMatchObject({ variants: [{ articleId: first, created: false }] });
      expect(await scoped(workspaceId,project,(tx) => tx.financeStockItem.count({ where:{ projectId: project, articleId: { in: [first!,second!] } } }))).toBe(0);
    });

    it("measures effective list filters across 240 synthetic variants before paging", async () => {
      const { id: manufacturerId } = await ok<Row>(call("POST", "/manufacturers", { partnerName: "Benchmark factory" }));
      for (let index = 0; index < 6; index++) {
        const { group } = await family("BENCH_" + index, 40);
        await ok(call("PATCH", `/variant-groups/${group.id}/master-defaults`, {
          version: group.version, manufacturerId, brandId:null,itemGroupId:null,originCountry:null,
          customsCode:null,customsSystem:null,categoryIds:[],primaryCategoryId:null,tagIds:[],
        }));
      }
      const observed = [];
      const pageIds = new Set<string>();
      for (let page = 1; page <= 6; page++) {
        const start = performance.now();
        const result = await ok<ArticlePage>(call("GET", `/articles?manufacturerId=${manufacturerId}&pageSize=40&page=${page}`));
        observed.push(performance.now()-start);
        expect(result.total).toBe(240);
        expect(result.items).toHaveLength(40);
        result.items.forEach(({id})=>pageIds.add(id));
      }
      expect(pageIds.size).toBe(240);
      const ordered=observed.sort((a,b)=>a-b);
      const evidence = process.env.ORBIT_AP015C_BENCHMARK_OUTPUT;
      if (evidence) writeFileSync(evidence, JSON.stringify({
        variants: 240, pages: 6, medianMs: (ordered[2]! + ordered[3]!) / 2, maxMs: ordered[5],
      }) + "\n");
    }, 60_000);

  },
);
