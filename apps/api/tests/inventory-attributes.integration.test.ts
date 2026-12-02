import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

import type { AttributeValue } from "../../../packages/module-contracts/src/item-attributes.ts";

type Person = "owner" | "editor" | "viewer";
type Method = "GET" | "POST" | "PATCH" | "PUT";
type RecordRef = {
  id: string;
  version: number;
  active: boolean;
  code: string;
  name: string;
};
type Article = {
  id: string;
  version: number;
  name: string;
  attributeQuality: string;
  primaryCategoryId: string | null;
};
type AttributeResult = {
  defaultLocale: string;
  quality: string;
  items: {
    definition: RecordRef & { options: RecordRef[] };
    group: RecordRef;
    value: AttributeValue | null;
    suggested: AttributeValue | null;
    issue: string | null;
    required: boolean;
    conflict: boolean;
    sources: { categoryId: string; distance: number }[];
  }[];
};
type Rule = {
  definitionId: string;
  required: boolean;
  inherit: boolean;
  sortOrder: number;
  defaultValue: AttributeValue | null;
};
type CategoryRules = {
  version: number;
  affectedArticleCount: number;
  rules: Rule[];
  inherited: (Rule & { categoryId: string; distance: number })[];
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Inventory typed attributes",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let sibling: string;
    let disabled: string;
    let foreign: string;
    const users = new Map<
      Person,
      { id: string; cookie: string; email: string }
    >();
    const orgs: string[] = [];
    let requestNumber = 0;

    function request(
      method: Method,
      route: string,
      data?: object,
      who: Person = "owner",
      project = projectId,
    ) {
      // Each synthetic request has its own IP; the combined suites exceed the
      // production per-IP write quota without exercising rate limiting here.
      const client = requestNumber++;
      return app.inject({
        method,
        remoteAddress: [
          198,
          19,
          Math.floor(client / 250),
          (client % 250) + 1,
        ].join("."),
        url: `/api/projects/${project}${route}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get(who)!.cookie,
        },
        ...(data ? { payload: data } : {}),
      });
    }
    function inventory(
      method: Method,
      route: string,
      data?: object,
      who: Person = "owner",
      project = projectId,
    ) {
      return request(method, `/inventory${route}`, data, who, project);
    }
    async function success<T>(
      response: ReturnType<typeof request>,
    ): Promise<T> {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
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

    let systemGroup: RecordRef;
    async function addGroup(code: string, project = projectId) {
      return success<RecordRef>(
        inventory(
          "POST",
          "/attribute-groups",
          {
            code,
            name: "Original technical group",
            translations: { de: { name: "Technische Daten" } },
          },
          "owner",
          project,
        ),
      );
    }
    const addDefinition = (
      code: string,
      kind: string,
      config: object = {},
      project = projectId,
    ) =>
      success<RecordRef>(
        inventory(
          "POST",
          "/attributes",
          {
            groupId: systemGroup.id,
            code,
            name: code,
            kind,
            ...config,
          },
          "owner",
          project,
        ),
      );
    const createOption = (definitionId: string, code: string) =>
      success<RecordRef>(
        inventory("POST", "/attributes/" + definitionId + "/options", {
          code,
          name: code,
        }),
      );
    const createArticle = (sku: string, config: object = {}) =>
      success<Article>(
        inventory("POST", "/articles", {
          sku,
          name: sku,
          unit: "piece",
          ...config,
        }),
      );
    const edit = (article: Article, config: object) =>
      success<Article>(
        inventory("PATCH", "/articles/" + article.id, {
          version: article.version,
          ...config,
        }),
      );
    const attributes = (article: Article, query = "") =>
      success<AttributeResult>(
        inventory("GET", "/articles/" + article.id + "/attributes" + query),
      );
    const category = (name: string, parentId: string | null = null) =>
      success<RecordRef>(
        inventory("POST", "/categories", { name, parentId, sortOrder: 0 }),
      );
    const categoryRules = (categoryId: string) =>
      success<CategoryRules>(
        inventory("GET", "/categories/" + categoryId + "/attribute-rules"),
      );
    async function setRules(categoryId: string, rules: Rule[]) {
      const current = await categoryRules(categoryId);
      return success<CategoryRules>(
        inventory("PUT", "/categories/" + categoryId + "/attribute-rules", {
          version: current.version,
          rules,
        }),
      );
    }
    const rule = (
      definitionId: string,
      required = false,
      inherit = true,
      defaultValue: AttributeValue | null = null,
    ): Rule => ({
      definitionId,
      required,
      inherit,
      defaultValue,
      sortOrder: 0,
    });
    const rowFor = (result: AttributeResult, definitionId: string) =>
      result.items.find(({ definition }) => definition.id === definitionId);

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_CRM: "true",
        ORBIT_FINANCE: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const [index, person] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const email = `inventory-attribute-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic attribute ${person}` },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.95.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const headers = response.headers["set-cookie"];
        users.set(person, {
          id: user.id,
          email,
          cookie: (Array.isArray(headers) ? headers : [headers])
            .map((entry) => entry!.split(";")[0])
            .join("; "),
        });
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic attribute organization",
          members: {
            create: [...users].map(([person, { id }]) => ({
              userId: id,
              role: person === "owner" ? "owner" : "viewer",
            })),
          },
        },
      });
      workspaceId = workspace.id;
      orgs.push(workspaceId);
      async function createProject(name: string, enabled: boolean) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            language: "de",
            contentLanguages: ["de", "en"],
            members: {
              create: (["editor", "viewer"] as const).map((role) => ({
                userId: users.get(role)!.id,
                role,
              })),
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
      projectId = await createProject("Directory pilot", true);
      sibling = await createProject("Independent attribute", true);
      disabled = await createProject("Disabled Inventory", false);
      const outsider = await authDb.workspace.create({
        data: {
          name: "Foreign attribute organization",
          projects: { create: { name: "Foreign attribute" } },
        },
        include: { projects: true },
      });
      orgs.push(outsider.id);
      foreign = outsider.projects[0]!.id;
      systemGroup = await addGroup("TECH");
    });

    afterAll(async () => {
      await app?.close();
      await authDb.workspace.deleteMany({ where: { id: { in: orgs } } });
      await authDb.user.deleteMany({
        where: { id: { in: [...users.values()].map(({ id }) => id) } },
      });
    });

    it("stores every typed shape exactly and keeps empty, zero, false and absent distinct", async () => {
      const text = await addDefinition("MODEL", "text", {
        translatable: true,
        maxLength: 40,
        translations: {
          de: { name: "Modell" },
          en: { description: "Model name" },
        },
      });
      const lines = await addDefinition("NOTES", "multiline");
      const integer = await addDefinition("PORTS", "integer", {
        minNumeric: "0",
      });
      const decimal = await addDefinition("RATIO", "decimal", { precision: 3 });
      const yesNo = await addDefinition("WIRELESS", "boolean");
      const single = await addDefinition("FINISH", "single", {
        variantAxis: true,
      });
      const multi = await addDefinition("FILTER_TYPES", "multi", {
        minOptions: 0,
        maxOptions: 3,
      });
      const measured = await addDefinition("LENGTH", "measurement", {
        unitCode: "cm",
        precision: 4,
      });
      const silent = await addDefinition("OPTIONAL", "text");
      const option = await createOption(single.id, "BLACK");
      const cat = await category("Typed defaults fixture");
      await setRules(cat.id, [rule(silent.id)]);
      const item = await createArticle("ATTR-TYPES", {
        categoryIds: [cat.id],
        primaryCategoryId: cat.id,
        attributes: [
          {
            definitionId: text.id,
            value: {
              kind: "text",
              text: "",
              translations: { de: "Sondermodell" },
            },
          },
          {
            definitionId: lines.id,
            value: { kind: "multiline", text: "One\nTwo" },
          },
          { definitionId: integer.id, value: { kind: "integer", number: "0" } },
          {
            definitionId: decimal.id,
            value: { kind: "decimal", number: "2.503" },
          },
          {
            definitionId: yesNo.id,
            value: { kind: "boolean", boolean: false },
          },
          {
            definitionId: single.id,
            value: { kind: "single", optionIds: [option.id] },
          },
          { definitionId: multi.id, value: { kind: "multi", optionIds: [] } },
          {
            definitionId: measured.id,
            value: { kind: "measurement", number: "12.5", unitCode: "mm" },
          },
        ],
      });
      expect(item).toMatchObject({
        attributeQuality: "complete",
        primaryCategoryId: cat.id,
      });
      const result = await attributes(item);
      expect(result.defaultLocale).toBe("de");
      expect(rowFor(result, text.id)).toMatchObject({
        group: { translations: { de: { name: "Technische Daten" } } },
        definition: { translations: { de: { name: "Modell" } } },
        value: { kind: "text", text: "", translations: { de: "Sondermodell" } },
      });
      expect(rowFor(result, lines.id)?.value).toEqual({
        kind: "multiline",
        text: "One\nTwo",
        translations: {},
      });
      expect(rowFor(result, integer.id)?.value).toEqual({
        kind: "integer",
        number: "0",
      });
      expect(rowFor(result, decimal.id)?.value).toEqual({
        kind: "decimal",
        number: "2.503",
      });
      expect(rowFor(result, yesNo.id)?.value).toEqual({
        kind: "boolean",
        boolean: false,
      });
      expect(rowFor(result, single.id)?.value).toEqual({
        kind: "single",
        optionIds: [option.id],
      });
      expect(rowFor(result, multi.id)?.value).toEqual({
        kind: "multi",
        optionIds: [],
      });
      expect(rowFor(result, measured.id)?.value).toEqual({
        kind: "measurement",
        number: "1.25",
        unitCode: "cm",
      });
      expect(rowFor(result, silent.id)?.value).toBeNull();

      for (const [definitionId, value] of [
        [decimal.id, { kind: "decimal", number: "2.5031" }],
        [integer.id, { kind: "integer", number: "-1" }],
        [measured.id, { kind: "measurement", number: "1", unitCode: "kg" }],
        [text.id, { kind: "text", text: "x".repeat(41) }],
        [yesNo.id, { kind: "text", text: "no" }],
      ] as const) {
        await failure(
          inventory("PATCH", "/articles/" + item.id, {
            version: item.version,
            name: "must roll back",
            attributes: [{ definitionId, value }],
          }),
          400,
          "ATTRIBUTE_VALUE_INVALID",
        );
      }
      expect(
        await success<Article>(inventory("GET", "/articles/" + item.id)),
      ).toMatchObject({
        version: item.version,
        name: "ATTR-TYPES",
      });
      const units = await success<{ items: { code: string }[] }>(
        inventory("GET", "/units"),
      );
      expect(units.items.map(({ code }) => code)).toContain("cm");
      expect(units.items.map(({ code }) => code)).not.toContain("kw");
      await failure(
        inventory("POST", "/articles", {
          sku: "ATTR-TECH-TRADE",
          name: "Technical unit cannot book stock",
          baseUnitCode: "kw",
        }),
        400,
        "INVENTORY_UNIT_INVALID",
      );
      const cleared = await edit(item, {
        attributes: [{ definitionId: yesNo.id, value: null }],
      });
      expect(rowFor(await attributes(cleared), yesNo.id)).toBeUndefined();
    });

    it("resolves nearest rules, accumulates requirements, handles conflicts and preserves actual values across moves", async () => {
      const size = await addDefinition("SIZE", "integer", {
        defaultValue: { kind: "integer", number: "1" },
      });
      const mandatory = await addDefinition("MANDATORY", "boolean");
      const grandparent = await category("Root rules");
      const parent = await category("Near overrides", grandparent.id);
      const leaf = await category("Inherited leaf", parent.id);
      const other = await category("Second assignment");
      const alternative = await category("New parent");
      const digits = (number: string): AttributeValue => ({
        kind: "integer",
        number,
      });
      await setRules(grandparent.id, [rule(size.id, false, true, digits("2"))]);
      await setRules(parent.id, [rule(size.id, false, true, digits("4"))]);
      await setRules(other.id, [
        rule(size.id, true, true, digits("7")),
        rule(mandatory.id, true),
      ]);
      await setRules(alternative.id, [rule(size.id, false, true, digits("9"))]);
      const item = await createArticle("ATTR-INHERIT", {
        categoryIds: [other.id, leaf.id],
      });
      expect(item.attributeQuality).toBe("conflict");
      const conflicted = await attributes(item);
      expect(rowFor(conflicted, size.id)).toMatchObject({
        conflict: true,
        required: true,
        suggested: null,
        value: null,
        sources: expect.arrayContaining([
          expect.objectContaining({ categoryId: parent.id, distance: 1 }),
        ]),
      });
      expect(rowFor(conflicted, size.id)?.sources).not.toContainEqual(
        expect.objectContaining({ categoryId: grandparent.id }),
      );
      const preview = await attributes(item, "?primaryCategoryId=" + leaf.id);
      expect(rowFor(preview, size.id)).toMatchObject({
        suggested: digits("4"),
        required: true,
        value: null,
        conflict: false,
      });
      expect(rowFor(preview, mandatory.id)?.issue).toBe("missing-required");
      const saved = await edit(item, {
        primaryCategoryId: leaf.id,
        attributes: [
          { definitionId: size.id, value: digits("0") },
          {
            definitionId: mandatory.id,
            value: { kind: "boolean", boolean: false },
          },
        ],
      });
      expect(saved.attributeQuality).toBe("complete");
      const current = await categoryRules(leaf.id);
      await success(
        inventory("PATCH", "/categories/" + leaf.id, {
          parentId: alternative.id,
          version: current.version,
        }),
      );
      const afterMove = await attributes(saved);
      expect(rowFor(afterMove, size.id)).toMatchObject({
        value: digits("0"),
        suggested: null,
        sources: expect.arrayContaining([
          expect.objectContaining({ categoryId: alternative.id, distance: 1 }),
        ]),
      });
      const detached = await edit(saved, { categoryIds: [] });
      expect(rowFor(await attributes(detached), size.id)).toMatchObject({
        value: digits("0"),
        required: false,
      });
      const inherited = await categoryRules(leaf.id);
      expect(inherited.inherited).toContainEqual(
        expect.objectContaining({
          definitionId: size.id,
          categoryId: alternative.id,
        }),
      );
    });

    it("flags retroactive requirements, retains archived option identities, and rejects incompatible changes", async () => {
      const definition = await addDefinition("RETRO_COLOR", "multi", {
        maxOptions: 2,
      });
      const option = await createOption(definition.id, "RED");
      const second = await createOption(definition.id, "BLUE");
      const categoryRecord = await category("Existing stock area");
      let item = await createArticle("ATTR-LEGACY", {
        categoryIds: [categoryRecord.id],
      });
      expect(item.attributeQuality).toBe("complete");
      const assigned = await setRules(categoryRecord.id, [
        rule(definition.id, true),
      ]);
      expect(assigned.affectedArticleCount).toBe(1);
      expect((await attributes(item)).quality).toBe("incomplete");
      item = await edit(item, { name: "Legacy article still editable" });
      expect(item.attributeQuality).toBe("incomplete");

      const rename = await success<RecordRef>(
        inventory(
          "PATCH",
          "/attributes/" + definition.id + "/options/" + option.id,
          {
            version: option.version,
            name: "Red revised",
            translations: { de: { name: "Rot" } },
          },
        ),
      );
      item = await edit(item, {
        attributes: [
          {
            definitionId: definition.id,
            value: { kind: "multi", optionIds: [option.id, second.id] },
          },
        ],
      });
      expect(item.attributeQuality).toBe("complete");
      await success(
        inventory(
          "PATCH",
          "/attributes/" + definition.id + "/options/" + option.id,
          {
            version: rename.version,
            active: false,
          },
        ),
      );
      const historic = rowFor(await attributes(item), definition.id);
      expect(historic).toMatchObject({
        issue: "archived-option",
        definition: {
          options: expect.arrayContaining([
            expect.objectContaining({
              id: option.id,
              name: "Red revised",
              active: false,
              translations: { de: { name: "Rot" } },
            }),
          ]),
        },
      });
      expect(historic?.value).toMatchObject({
        optionIds: expect.arrayContaining([option.id, second.id]),
      });
      await failure(
        inventory("POST", "/articles", {
          sku: "ATTR-ARCHIVE",
          name: "Invalid entry",
          unit: "piece",
          attributes: [
            {
              definitionId: definition.id,
              value: { kind: "multi", optionIds: [option.id] },
            },
          ],
        }),
        400,
        "ATTRIBUTE_OPTION_INACTIVE",
      );
      await failure(
        inventory("PATCH", "/attributes/" + definition.id, {
          version: definition.version,
          kind: "boolean",
          maxOptions: null,
        }),
        409,
      );
      const stillThere = await edit(item, {
        attributes: [
          {
            definitionId: definition.id,
            value: { kind: "multi", optionIds: [second.id] },
          },
        ],
      });
      expect(stillThere.attributeQuality).toBe("complete");
      await failure(
        inventory("PATCH", "/articles/" + item.id, {
          version: item.version,
          name: "stale",
        }),
        409,
      );
      await failure(
        inventory("POST", "/articles", {
          sku: "ATTR-REPEAT",
          name: "Bad options",
          unit: "piece",
          attributes: [
            {
              definitionId: definition.id,
              value: { kind: "multi", optionIds: [second.id, second.id] },
            },
          ],
        }),
        400,
      );
      const currentDefinition = await success<RecordRef>(
        inventory("GET", "/attributes/" + definition.id),
      );
      await success(
        inventory("PATCH", "/attributes/" + definition.id, {
          version: currentDefinition.version,
          active: false,
        }),
      );
      expect(rowFor(await attributes(stillThere), definition.id)).toMatchObject(
        {
          issue: "archived-definition",
          value: { kind: "multi", optionIds: [second.id] },
        },
      );
      await failure(
        inventory("POST", "/articles", {
          sku: "ATTR-ARCHIVED-DEFINITION",
          name: "Archived definition must stay historical",
          unit: "piece",
          attributes: [
            {
              definitionId: definition.id,
              value: { kind: "multi", optionIds: [second.id] },
            },
          ],
        }),
        409,
        "ATTRIBUTE_DEFINITION_INACTIVE",
      );
    });

    it("filters by ranges, exact values, option unions and row presence before paging and category facets", async () => {
      const a = await addDefinition("FILTER_SCORE", "decimal", {
        filterable: true,
      });
      const b = await addDefinition("FILTER_NOTE", "text", {
        filterable: true,
      });
      const c = await addDefinition("FILTER_MODES", "multi", {
        filterable: true,
      });
      const hidden = await addDefinition("NO_FILTER", "boolean");
      const left = await createOption(c.id, "LEFT");
      const right = await createOption(c.id, "RIGHT");
      const other = await createOption(c.id, "OTHER");
      const cat = await category("Filtered category");
      const group = await success<{ id: string }>(
        inventory("POST", "/item-groups", { name: "Commercially grouped" }),
      );
      const tag = await success<{ id: string }>(
        inventory("POST", "/article-tags", {
          name: "Filter articles",
          color: "blue",
        }),
      );
      const base = {
        categoryIds: [cat.id],
        itemGroupId: group.id,
        tagIds: [tag.id],
      };
      for (const [sku, score, label, options] of [
        ["FILTER-01", "5.125", "Exact", [left.id]],
        ["FILTER-02", "6", "Exact", [right.id]],
        ["FILTER-03", "5.5", "Exact", [other.id]],
        ["FILTER-04", "5.5", "", [left.id]],
      ] as const) {
        await createArticle(sku, {
          ...base,
          attributes: [
            { definitionId: a.id, value: { kind: "decimal", number: score } },
            { definitionId: b.id, value: { kind: "text", text: label } },
            {
              definitionId: c.id,
              value: { kind: "multi", optionIds: options },
            },
          ],
        });
      }
      await createArticle("FILTER-05", base);
      const search = (filters: object[], page = "1") =>
        "/articles?" +
        new URLSearchParams({
          category: cat.id,
          itemGroupId: group.id,
          tagIds: tag.id,
          sort: "sku",
          page,
          pageSize: "1",
          attributeFilters: JSON.stringify(filters),
        });
      const combined = [
        { definitionId: a.id, op: "range", min: "5", max: "6" },
        {
          definitionId: b.id,
          op: "equals",
          value: { kind: "text", text: "Exact" },
        },
        { definitionId: c.id, op: "options", optionIds: [left.id, right.id] },
      ];
      expect(await success(inventory("GET", search(combined)))).toMatchObject({
        total: 2,
        items: [{ sku: "FILTER-01" }],
      });
      expect(
        await success(inventory("GET", search(combined, "2"))),
      ).toMatchObject({ total: 2, items: [{ sku: "FILTER-02" }] });
      expect(
        await success(
          inventory("GET", search([{ definitionId: b.id, op: "present" }])),
        ),
      ).toMatchObject({ total: 4 });
      expect(
        await success(
          inventory("GET", search([{ definitionId: b.id, op: "missing" }])),
        ),
      ).toMatchObject({ total: 1, items: [{ sku: "FILTER-05" }] });
      await failure(
        inventory("GET", search([{ definitionId: hidden.id, op: "present" }])),
        400,
        "ATTRIBUTE_FILTER_INVALID",
      );
    });

    it("fences taxonomy, values and category rules by project and Inventory authority", async () => {
      const remote = await addGroup("TECH", sibling);
      const foreignAttribute = await addDefinition(
        "FOREIGN",
        "boolean",
        { groupId: remote.id },
        sibling,
      );
      await failure(
        inventory("GET", "/attributes/" + foreignAttribute.id),
        404,
      );
      await failure(
        inventory("GET", "/attributes", undefined, "owner", foreign),
        404,
      );
      await failure(
        inventory("GET", "/attributes", undefined, "owner", disabled),
        404,
      );
      await failure(
        inventory(
          "POST",
          "/attribute-groups",
          { code: "VIEWER", name: "Viewer" },
          "viewer",
        ),
        403,
      );
      await failure(
        inventory("POST", "/attribute-groups", {
          code: "tech",
          name: "Duplicate",
        }),
        409,
      );
      await failure(
        inventory("POST", "/articles", {
          name: "Foreign reference",
          sku: "ATTR-FOREIGN",
          unit: "piece",
          attributes: [
            {
              definitionId: foreignAttribute.id,
              value: { kind: "boolean", boolean: true },
            },
          ],
        }),
        404,
      );
      const cat = await category("Configuration authority");
      const value = await addDefinition("CONFIG_OWNER", "boolean");
      const current = await categoryRules(cat.id);
      await failure(
        inventory(
          "PUT",
          "/categories/" + cat.id + "/attribute-rules",
          {
            version: current.version,
            rules: [rule(value.id)],
          },
          "editor",
        ),
        403,
      );
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["inventory"]),
      }));
      try {
        expect((await addDefinition("INVENTORY_ONLY", "text")).code).toBe(
          "INVENTORY_ONLY",
        );
      } finally {
        setEntitlementsResolver();
      }
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["knowledge"]),
      }));
      try {
        await failure(
          inventory("GET", "/attributes"),
          403,
          "MODULE_ENTITLEMENT_REQUIRED",
        );
      } finally {
        setEntitlementsResolver();
      }
    });

    describe("sellable variant groups", () => {
      type Variant = {
        articleId: string;
        sku: string;
        optionIds: string[];
        created: boolean;
      };
      type Candidate = {
        key: string;
        optionIds: string[];
        label: string;
        existingArticleId: string | null;
      };
      type VariantGroup = {
        group: RecordRef & { variantCount: number };
        axes: RecordRef[];
        variants: Variant[];
      };
      const path = (id: string) => "/variant-groups/" + id;
      const createGroup = (code: string, axisIds: string[]) =>
        success<VariantGroup>(
          inventory("POST", "/variant-groups", {
            code,
            name: code,
            axisIds,
            baseUnitCode: "piece",
          }),
        );
      const axis = (code: string) =>
        addDefinition(code, "single", { variantAxis: true, filterable: true });
      const preview = (
        id: string,
        selections: { definitionId: string; optionIds: string[] }[],
        locale = "de",
      ) =>
        success<{ version: number; candidates: Candidate[] }>(
          inventory("POST", path(id) + "/preview?locale=" + locale, {
            selections,
          }),
        );
      const apply = (
        group: RecordRef,
        variants: { optionIds: string[]; sku: string; ean?: string | null }[],
      ) =>
        inventory("POST", path(group.id) + "/apply", {
          version: group.version,
          variants,
        });

      it("canonicalizes scoped single-choice axes and previews each combination only once", async () => {
        const color = await axis("VAR_COLOR");
        const size = await axis("VAR_SIZE");
        const red = await createOption(color.id, "RED");
        const blue = await createOption(color.id, "BLUE");
        const small = await createOption(size.id, "SMALL");
        const large = await createOption(size.id, "LARGE");
        await success(
          inventory("PATCH", "/attributes/" + color.id + "/options/" + red.id, {
            version: red.version,
            translations: { en: { name: "Translated Red" } },
          }),
        );
        const unsupported = await addDefinition("VAR_UNSUPPORTED", "multi", {
          variantAxis: true,
        });
        await failure(
          inventory("POST", "/variant-groups", {
            code: "VAR_BAD",
            name: "Invalid axes",
            axisIds: [unsupported.id],
            baseUnitCode: "piece",
          }),
          400,
          "INVENTORY_VARIANT_AXES_INVALID",
        );
        await failure(
          inventory("POST", "/variant-groups", {
            code: "VAR_DUP_AXIS",
            name: "Duplicate axes",
            axisIds: [color.id, color.id],
            baseUnitCode: "piece",
          }),
          400,
          "INVENTORY_VARIANT_AXES_INVALID",
        );
        const { group, axes } = await createGroup("var_config", [
          size.id,
          color.id,
        ]);
        expect(group.code).toBe("VAR_CONFIG");
        expect(axes.map(({ id }) => id)).toEqual([color.id, size.id].sort());
        await failure(
          inventory("POST", "/variant-groups", {
            code: "var_config",
            name: "Duplicate code",
            axisIds: [color.id],
            baseUnitCode: "piece",
          }),
          409,
          "INVENTORY_VARIANT_GROUP_CODE_CONFLICT",
        );
        const selected = [
          { definitionId: color.id, optionIds: [red.id, blue.id] },
          { definitionId: size.id, optionIds: [small.id, large.id] },
        ];
        const first = await preview(group.id, selected, "en");
        const second = await preview(
          group.id,
          [...selected].reverse().map(({ definitionId, optionIds }) => ({
            definitionId,
            optionIds: [...optionIds].reverse(),
          })),
          "en",
        );
        expect(first).toEqual(second);
        expect(first.candidates).toHaveLength(4);
        expect(new Set(first.candidates.map(({ key }) => key)).size).toBe(4);
        expect(
          first.candidates.filter(({ label }) =>
            label.includes("Translated Red"),
          ),
        ).toHaveLength(2);
        expect(
          first.candidates.every(
            ({ existingArticleId }) => existingArticleId === null,
          ),
        ).toBe(true);
        await failure(
          inventory("POST", path(group.id) + "/preview", {
            selections: [selected[0], selected[0]],
          }),
          400,
          "INVENTORY_VARIANT_AXES_INVALID",
        );
        await failure(
          inventory("POST", path(group.id) + "/preview", {
            selections: [
              { definitionId: color.id, optionIds: [small.id] },
              selected[1],
            ],
          }),
          400,
          "INVENTORY_VARIANT_OPTIONS_INVALID",
        );
        await failure(
          apply(group, [
            {
              optionIds: [...first.candidates[0]!.optionIds].reverse(),
              sku: "VAR-SWAPPED",
            },
          ]),
          400,
          "INVENTORY_VARIANT_OPTIONS_INVALID",
        );
        expect(
          (await success<VariantGroup>(inventory("GET", path(group.id))))
            .variants,
        ).toEqual([]);
        const firstPair = first.candidates[0]!;
        const { variants } = await success<{ variants: Variant[] }>(
          apply(group, [
            { optionIds: firstPair.optionIds, sku: "VAR-TWO-AXES" },
          ]),
        );
        const child = await success<Article>(
          inventory("GET", "/articles/" + variants[0]!.articleId),
        );
        const effective = await attributes(child);
        for (const [index, { id }] of axes.entries())
          expect(rowFor(effective, id)).toMatchObject({
            identityLocked: true,
            value: { kind: "single", optionIds: [firstPair.optionIds[index]] },
          });
        const otherGroup = await createGroup("VAR_OTHER_GROUP", [
          color.id,
          size.id,
        ]);
        const repeatedPair = await success<{ variants: Variant[] }>(
          apply(otherGroup.group, [
            { optionIds: firstPair.optionIds, sku: "VAR-OTHER-PAIR" },
          ]),
        );
        expect(repeatedPair.variants[0]!.articleId).not.toBe(child.id);
      });

      it("creates selected sellable children atomically and replays concurrent requests without duplicates", async () => {
        const fabric = await axis("VAR_FABRIC");
        const cotton = await createOption(fabric.id, "COTTON");
        const linen = await createOption(fabric.id, "LINEN");
        const wool = await createOption(fabric.id, "WOOL");
        const { group } = await createGroup("VAR_TEXTILES", [fabric.id]);
        const original = {
          optionIds: [cotton.id],
          sku: "VAR-COTTON",
          ean: "04006381333931",
        };
        const copies = await Promise.all([
          success<{ variants: Variant[] }>(apply(group, [original])),
          success<{ variants: Variant[] }>(apply(group, [original])),
        ]);
        const [created, replay] = copies.flatMap(({ variants }) => variants);
        expect([created!.created, replay!.created].sort()).toEqual([
          false,
          true,
        ]);
        expect(created!.articleId).toBe(replay!.articleId);
        expect(created!.articleId).not.toBe(group.id);
        expect(
          await success(inventory("GET", "/articles/" + created!.articleId)),
        ).toMatchObject({
          sku: original.sku,
          ean: original.ean,
          unit: "piece",
          positions: [],
        });
        expect(
          await success(
            inventory("GET", "/articles/" + created!.articleId + "/variant"),
          ),
        ).toMatchObject({
          variant: {
            group: { id: group.id },
            child: { articleId: created!.articleId, ean: original.ean },
          },
        });
        const shown = await preview(group.id, [
          { definitionId: fabric.id, optionIds: [cotton.id, linen.id] },
        ]);
        expect(
          shown.candidates.find(({ optionIds }) => optionIds[0] === cotton.id)
            ?.existingArticleId,
        ).toBe(created!.articleId);
        await failure(
          apply(group, [{ ...original, sku: "VAR-REPLACEMENT" }]),
          409,
          "INVENTORY_VARIANT_COMBINATION_CONFLICT",
        );
        const linenInput = { optionIds: [linen.id], sku: "VAR-LINEN" };
        await failure(
          apply(group, [
            linenInput,
            { optionIds: [wool.id], sku: " var-cotton " },
          ]),
          409,
          "INVENTORY_SKU_CONFLICT",
        );
        await failure(
          apply(group, [
            linenInput,
            { optionIds: [wool.id], sku: "VAR-WOOL", ean: "4006381333931" },
          ]),
          409,
          "INVENTORY_IDENTIFIER_CONFLICT",
        );
        await failure(
          apply(group, [linenInput, linenInput]),
          409,
          "INVENTORY_VARIANT_COMBINATION_CONFLICT",
        );
        await failure(
          apply(group, [{ ...linenInput, ean: "4006381333932" }]),
          400,
          "INVENTORY_GTIN_INVALID",
        );
        expect(
          (await success<VariantGroup>(inventory("GET", path(group.id)))).group
            .variantCount,
        ).toBe(1);
        const query = encodeURIComponent("VAR-LINEN");
        expect(
          await success(inventory("GET", "/articles?q=" + query)),
        ).toMatchObject({ items: [] });
      });

      it("keeps typed axes read-only and books inventory separately on each child UUID", async () => {
        const finish = await axis("VAR_FINISH");
        const matte = await createOption(finish.id, "MATTE");
        const polished = await createOption(finish.id, "POLISHED");
        const local = await addDefinition("VAR_LOCAL_TEXT", "text");
        const { group } = await createGroup("VAR_HARDWARE", [finish.id]);
        const { variants } = await success<{ variants: Variant[] }>(
          apply(group, [
            { optionIds: [matte.id], sku: "VAR-MATTE" },
            { optionIds: [polished.id], sku: "VAR-POLISHED" },
          ]),
        );
        const first = await success<Article>(
          inventory("GET", "/articles/" + variants[0]!.articleId),
        );
        const second = variants[1]!.articleId;
        expect(rowFor(await attributes(first), finish.id)).toMatchObject({
          identityLocked: true,
          value: { kind: "single", optionIds: [matte.id] },
        });
        await failure(
          inventory("PATCH", "/articles/" + first.id, {
            version: first.version,
            attributes: [{ definitionId: finish.id, value: null }],
          }),
          409,
          "INVENTORY_VARIANT_AXIS_LOCKED",
        );
        await edit(first, {
          attributes: [
            {
              definitionId: local.id,
              value: { kind: "text", text: "Child-specific" },
            },
          ],
        });
        expect(rowFor(await attributes(first), local.id)).toMatchObject({
          identityLocked: false,
          value: { kind: "text", text: "Child-specific" },
        });
        await failure(
          inventory("POST", "/articles/" + group.id + "/positions", {
            location: "east",
          }),
          404,
        );
        await failure(inventory("GET", "/articles/" + group.id), 404);
        const book = async (id: string, quantity: number) => {
          const draft = await success<{
            version: number;
            master: { lifecycle: string };
          }>(inventory("GET", "/articles/" + id));
          expect(draft.master.lifecycle).toBe("draft");
          await success(
            inventory("POST", "/articles/" + id + "/lifecycle", {
              target: "active",
              version: draft.version,
            }),
          );
          const article = await success<{ positions: { id: string }[] }>(
            inventory("POST", "/articles/" + id + "/positions", {
              location: "east",
            }),
          );
          const position = article.positions[0]!;
          await success(
            inventory("POST", "/items/" + position.id + "/movements", {
              externalKey: randomUUID(),
              kind: "receipt",
              delta: quantity,
              reason: "Synthetic independent receipt",
            }),
          );
          return position.id;
        };
        const leftPosition = await book(first.id, 3);
        const rightPosition = await book(second, 8);
        expect(leftPosition).not.toBe(rightPosition);
        expect(
          await success(inventory("GET", "/articles/" + first.id)),
        ).toMatchObject({
          positions: [{ id: leftPosition, onHand: 3 }],
        });
        expect(
          await success(inventory("GET", "/articles/" + second)),
        ).toMatchObject({
          positions: [{ id: rightPosition, onHand: 8 }],
        });
        const query = encodeURIComponent(
          JSON.stringify([
            {
              definitionId: finish.id,
              op: "options",
              optionIds: [polished.id],
            },
          ]),
        );
        expect(
          await success(
            inventory("GET", "/articles?attributeFilters=" + query),
          ),
        ).toMatchObject({
          items: [{ id: second }],
        });
      });

      it("inherits typed defaults live, preserves overrides and protects active child requirements", async () => {
        const finish = await axis("LIVE_FINISH");
        const matte = await createOption(finish.id, "MATTE");
        const gloss = await createOption(finish.id, "GLOSS");
        const integer = await addDefinition("LIVE_OFFSET", "integer", {
          filterable: true,
        });
        const enabled = await addDefinition("LIVE_ENABLED", "boolean");
        const text = await addDefinition("LIVE_NOTE", "text", {
          translatable: true,
          filterable: true,
        });
        const choices = await addDefinition("LIVE_CHOICES", "multi", {
          filterable: true,
        });
        const cat = await category("Variant technical requirements");
        await setRules(cat.id, [
          {
            definitionId: integer.id,
            required: true,
            inherit: true,
            sortOrder: 0,
            defaultValue: { kind: "integer", number: "9" },
          },
        ]);
        const { group } = await createGroup("LIVE_FINISH_GROUP", [finish.id]);
        const { variants } = await success<{ variants: Variant[] }>(
          apply(group, [
            { optionIds: [matte.id], sku: "LIVE-FINISH-01" },
            { optionIds: [gloss.id], sku: "LIVE-FINISH-02" },
          ]),
        );
        const groupPath = path(group.id) + "/attributes";
        const groupVersion = () =>
          success<{ version: number }>(inventory("GET", groupPath));
        const getArticle = (id: string) =>
          success<Article>(inventory("GET", "/articles/" + id));
        let active = await getArticle(variants[0]!.articleId);
        let draft = await getArticle(variants[1]!.articleId);
        const firstVersion = (await groupVersion()).version;
        await failure(
          inventory("PATCH", groupPath, {
            version: firstVersion,
            attributes: [{ definitionId: finish.id, value: null }],
          }),
          409,
          "INVENTORY_VARIANT_AXIS_LOCKED",
        );
        const defaults = [
          { definitionId: integer.id, value: { kind: "integer", number: "0" } },
          {
            definitionId: enabled.id,
            value: { kind: "boolean", boolean: false },
          },
          {
            definitionId: text.id,
            value: {
              kind: "text",
              text: "",
              translations: { de: "Gemeinsam" },
            },
          },
          { definitionId: choices.id, value: { kind: "multi", optionIds: [] } },
        ];
        expect(
          await success(
            inventory("POST", groupPath + "/impact", {
              version: firstVersion,
              attributes: defaults,
            }),
          ),
        ).toMatchObject({ affectedVariants: 2, blocked: false });
        const saved = await success<{ version: number }>(
          inventory("PATCH", groupPath, {
            version: firstVersion,
            attributes: defaults,
          }),
        );
        active = await edit(active, { categoryIds: [cat.id] });
        expect(active.attributeQuality).toBe("complete");
        active = await success<Article>(
          inventory("POST", "/articles/" + active.id + "/lifecycle", {
            version: active.version,
            target: "active",
          }),
        );
        const inherited = await attributes(active);
        expect(inherited).toMatchObject({
          variantGroupId: group.id,
          variantGroupVersion: saved.version,
        });
        for (const { definitionId, value } of defaults) {
          expect(rowFor(inherited, definitionId)).toMatchObject({
            origin: "group",
            sourceGroupId: group.id,
            value,
            inheritedValue: value,
          });
        }
        expect(rowFor(inherited, finish.id)).toMatchObject({
          origin: "fixed",
          value: { kind: "single", optionIds: [matte.id] },
        });
        await failure(
          inventory("PATCH", "/articles/" + draft.id, {
            version: draft.version,
            variantGroupVersion: firstVersion,
            attributes: [{ definitionId: text.id, mode: "empty", value: null }],
          }),
          409,
          "INVENTORY_VARIANT_VERSION_CONFLICT",
        );
        draft = await edit(draft, {
          variantGroupVersion: saved.version,
          attributes: [
            { definitionId: text.id, mode: "empty", value: null },
            {
              definitionId: enabled.id,
              value: { kind: "boolean", boolean: true },
            },
          ],
        });
        expect(rowFor(await attributes(draft), text.id)).toMatchObject({
          origin: "empty",
          value: null,
          inheritedValue: { kind: "text", text: "" },
        });
        const search = (filters: object[]) =>
          "/articles?" +
          new URLSearchParams({
            sort: "sku",
            pageSize: "1",
            attributeFilters: JSON.stringify(filters),
          });
        expect(
          await success(
            inventory(
              "GET",
              search([
                { definitionId: integer.id, op: "range", min: "0", max: "0" },
                { definitionId: text.id, op: "missing" },
                {
                  definitionId: finish.id,
                  op: "options",
                  optionIds: [gloss.id],
                },
              ]),
            ),
          ),
        ).toMatchObject({ total: 1, items: [{ id: draft.id }] });
        expect(
          await success(
            inventory(
              "GET",
              search([
                {
                  definitionId: integer.id,
                  op: "equals",
                  value: { kind: "integer", number: "0" },
                },
                { definitionId: text.id, op: "present" },
              ]),
            ),
          ),
        ).toMatchObject({ total: 1, items: [{ id: active.id }] });
        const removal = {
          version: saved.version,
          attributes: [{ definitionId: integer.id, value: null }],
        };
        expect(
          await success(inventory("POST", groupPath + "/impact", removal)),
        ).toMatchObject({
          affectedVariants: 2,
          newlyMissingRequired: 1,
          blocked: true,
          issues: [
            {
              articleId: active.id,
              definitionId: integer.id,
              issue: "missing-required",
              active: true,
            },
          ],
        });
        await failure(
          inventory("PATCH", groupPath, removal),
          409,
          "INVENTORY_VARIANT_ACTIVE_ATTRIBUTE_IMPACT",
        );
        expect((await groupVersion()).version).toBe(saved.version);
        const next = await success<{ version: number }>(
          inventory("PATCH", groupPath, {
            ...removal,
            attributes: [
              {
                definitionId: enabled.id,
                value: { kind: "boolean", boolean: false },
              },
              {
                definitionId: text.id,
                value: { kind: "text", text: "Revised group" },
              },
            ],
          }),
        );
        expect(rowFor(await attributes(draft), enabled.id)).toMatchObject({
          origin: "own",
          value: { boolean: true },
        });
        expect(rowFor(await attributes(draft), text.id)).toMatchObject({
          origin: "empty",
          value: null,
        });
        draft = await edit(draft, {
          variantGroupVersion: next.version,
          attributes: [{ definitionId: text.id, value: null }],
        });
        expect(rowFor(await attributes(draft), text.id)).toMatchObject({
          origin: "group",
          value: { kind: "text", text: "Revised group" },
        });
      });

      it("preserves historical combinations through axis and group archival and protects the generation version", async () => {
        const format = await axis("VAR_FORMAT");
        const small = await createOption(format.id, "SMALL");
        const large = await createOption(format.id, "LARGE");
        const { group } = await createGroup("VAR_PRINT", [format.id]);
        const selected = { optionIds: [small.id], sku: "VAR-FORMAT-S" };
        const { variants } = await success<{ variants: Variant[] }>(
          apply(group, [selected]),
        );
        await failure(
          inventory("PATCH", "/attributes/" + format.id, {
            version: format.version,
            variantAxis: false,
          }),
          409,
          "INVENTORY_VARIANT_AXIS_IN_USE",
        );
        await success(
          inventory(
            "PATCH",
            "/attributes/" + format.id + "/options/" + small.id,
            {
              version: small.version,
              name: "Historic format",
              active: false,
            },
          ),
        );
        expect(await success(inventory("GET", path(group.id)))).toMatchObject({
          variants: [
            { articleId: variants[0]!.articleId, label: "Historic format" },
          ],
        });
        expect(await success(apply(group, [selected]))).toMatchObject({
          variants: [{ articleId: variants[0]!.articleId, created: false }],
        });
        await failure(
          inventory("POST", path(group.id) + "/preview", {
            selections: [{ definitionId: format.id, optionIds: [small.id] }],
          }),
          400,
          "INVENTORY_VARIANT_OPTIONS_INVALID",
        );
        const archived = await success<VariantGroup>(
          inventory("PATCH", path(group.id), {
            version: group.version,
            active: false,
          }),
        );
        await failure(
          apply(group, [{ optionIds: [large.id], sku: "VAR-FORMAT-L" }]),
          409,
          "INVENTORY_VARIANT_VERSION_CONFLICT",
        );
        await failure(
          apply(archived.group, [
            { optionIds: [large.id], sku: "VAR-FORMAT-L" },
          ]),
          409,
          "INVENTORY_VARIANT_GROUP_INACTIVE",
        );
        expect(
          await success(
            inventory(
              "GET",
              "/articles/" + variants[0]!.articleId + "/variant",
            ),
          ),
        ).toMatchObject({
          variant: {
            group: { id: group.id, active: false },
            child: { articleId: variants[0]!.articleId },
          },
        });
      });

      it("enforces Inventory rights, project scope and the pre-expansion combination limit", async () => {
        const first = await axis("VAR_WIDE_FIRST");
        const second = await axis("VAR_WIDE_SECOND");
        const { group } = await createGroup("VAR_SCOPED", [
          first.id,
          second.id,
        ]);
        await failure(
          inventory("GET", path(group.id), undefined, "viewer"),
          403,
        );
        await failure(
          inventory(
            "PATCH",
            path(group.id),
            { version: group.version, active: false },
            "viewer",
          ),
          403,
        );
        await failure(
          inventory("GET", path(group.id), undefined, "owner", sibling),
          404,
        );
        await failure(
          inventory("GET", path(group.id), undefined, "owner", foreign),
          404,
        );
        await failure(
          inventory("GET", "/variant-groups", undefined, "owner", disabled),
          404,
          "MODULE_DISABLED",
        );
        await failure(
          inventory(
            "POST",
            "/variant-groups",
            {
              code: "VAR_SCOPED",
              name: "Foreign axes",
              baseUnitCode: "piece",
              axisIds: [first.id],
            },
            "owner",
            sibling,
          ),
          400,
          "INVENTORY_VARIANT_AXES_INVALID",
        );
        const selections = [];
        for (const [definition, count] of [
          [first, 11],
          [second, 10],
        ] as const) {
          const optionIds = [];
          for (let index = 0; index < count; index++)
            optionIds.push(
              (await createOption(definition.id, "CHOICE_" + index)).id,
            );
          selections.push({ definitionId: definition.id, optionIds });
        }
        await failure(
          inventory("POST", path(group.id) + "/preview", { selections }),
          400,
          "INVENTORY_VARIANT_LIMIT",
        );
      });
    });
  },
);
