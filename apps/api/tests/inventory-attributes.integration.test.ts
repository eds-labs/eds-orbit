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

    function request(
      method: Method,
      route: string,
      data?: object,
      who: Person = "owner",
      project = projectId,
    ) {
      return app.inject({
        method,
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
  },
);
