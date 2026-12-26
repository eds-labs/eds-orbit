import {
  quickArticleStandardLayout,
  quickArticleStudioViewKey,
} from "../../../../packages/studio/src/inventory-quick";
import { walkStudioNodes } from "../../../../packages/studio/src/layout";
import { articleListTable } from "../../../../packages/studio/src/table-references";
import type {
  StudioDetail,
  StudioPersonalDetail,
} from "../../src/platform/studio/api";
import type {
  ActiveStudioTable,
  StudioTablePreferenceResource,
} from "../../src/platform/studio/table-api";
import { expect, type Page } from "../fixtures";

type Method = "GET" | "POST" | "PATCH" | "PUT";
type Article = {
  id: string;
  sku: string;
  name: string;
  version: number;
  categoryIds: string[];
};
type Category = { id: string; name: string; parentId: string | null };
type Inventory = { items: Article[]; categories: Category[] };

export const articleSku = "ODS04-001";
export const savedSkuWidth = 212;
export const quickLayoutName = "ODS reference quick edit";
export const personalProfileName = "ODS reference preferences";
const categoryName =
  "Maschinenkomponenten für die internationale Anlagenüberwachung";
const subcategoryName = "Verbindungstechnik und Sicherheitsverschraubungen";

export async function orbitRequest<T>(
  page: Page,
  method: Method,
  path: string,
  data?: object,
): Promise<T> {
  const origin = new URL(page.url()).origin;
  const url = new URL(path, origin);
  if (url.origin !== origin || !url.pathname.startsWith("/api/"))
    throw new Error("The ODS fixture can only use the local Orbit API.");
  const response = await page.request.fetch(url.toString(), {
    method,
    maxRedirects: 0,
    ...(data ? { data, headers: { origin } } : {}),
  });
  expect(
    response.ok(),
    `${method} ${url.pathname} (${response.status()})`,
  ).toBe(true);
  return response.json();
}

export async function seedInventory(page: Page, api: string) {
  const inventory = api + "/inventory";
  const { categories, items } = await orbitRequest<Inventory>(
    page,
    "GET",
    inventory + "/articles?q=ODS04-&sort=sku&direction=asc",
  );

  const ensureCategory = (name: string, parentId: string | null) =>
    categories.find(
      (item) => item.name === name && item.parentId === parentId,
    ) ??
    orbitRequest<Category>(page, "POST", inventory + "/categories", {
      parentId,
      name,
      sortOrder: 0,
    });
  const category = await ensureCategory(categoryName, null);
  const subcategory = await ensureCategory(subcategoryName, category.id);
  const articles: Article[] = [];
  for (const [sku, name, categoryId] of [
    [
      articleSku,
      "Druckbeständige Verschraubung für internationale Anlagenüberwachung",
      subcategory.id,
    ],
    ["ODS04-002", "Protective enclosure", category.id],
    ["ODS04-003", "Cable guide", category.id],
  ]) {
    const article =
      items.find((item) => item.sku === sku) ??
      (await orbitRequest<Article>(page, "POST", inventory + "/articles", {
        sku,
        name,
        baseUnitCode: "piece",
        activate: true,
      }));
    const current = await orbitRequest<Article>(
      page,
      "GET",
      `${inventory}/articles/${article.id}`,
    );
    articles.push(
      current.categoryIds.includes(categoryId)
        ? article
        : await orbitRequest<Article>(
            page,
            "PATCH",
            `${inventory}/articles/${article.id}`,
            {
              version: current.version,
              categoryIds: [categoryId],
              primaryCategoryId: categoryId,
            },
          ),
    );
  }
  return { article: articles[0]!, category, subcategory };
}

export async function seedStudio(page: Page, api: string, userId: string) {
  const layoutPath = `${api}/studio/views/${quickArticleStudioViewKey}`;
  let detail = await orbitRequest<StudioDetail>(page, "GET", layoutPath);
  if (detail.published?.name !== quickLayoutName) {
    const layout = quickArticleStandardLayout("en");
    const identity = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) => node.id === "master-identity",
    )?.node;
    if (identity?.kind !== "group")
      throw new Error("The Studio fixture needs the article identity group.");
    identity.span = 3;
    identity.appearance = {
      ...identity.appearance,
      mobileSpan: 8,
      tabletSpan: 4,
    };
    const draft = await orbitRequest<StudioDetail>(
      page,
      "PUT",
      layoutPath + "/draft",
      { expectedRevision: detail.revision, layout, name: quickLayoutName },
    );
    detail = await orbitRequest<StudioDetail>(
      page,
      "POST",
      layoutPath + "/publish",
      { expectedRevision: draft.revision },
    );
  }
  if (!detail.layoutId || !detail.published)
    throw new Error("The ODS quick edit layout was not published.");

  const profilePath = api + "/studio/profiles";
  const { profiles } = await orbitRequest<{
    profiles: {
      id: string;
      document: { name: string };
      hasPublication: boolean;
    }[];
  }>(page, "GET", profilePath);
  const existing = profiles.find(
    (profile) => profile.document.name === personalProfileName,
  );
  if (!existing) {
    const profile = await orbitRequest<{ id: string; revision: number }>(
      page,
      "POST",
      profilePath,
      {
        document: {
          schemaVersion: 1,
          name: personalProfileName,
          priority: 100,
          assignments: { userIds: [userId], roles: [] },
          policy: {
            personalForm: true,
            fieldOrder: true,
            lockedNodeIds: ["stock-content"],
          },
          views: [
            {
              viewKey: quickArticleStudioViewKey,
              kind: "form",
              source: "revision",
              layoutId: detail.layoutId,
              revision: detail.published.revision,
            },
          ],
        },
      },
    );
    await orbitRequest(page, "POST", `${profilePath}/${profile.id}/publish`, {
      expectedRevision: profile.revision,
    });
  } else if (!existing.hasPublication) {
    throw new Error("The ODS Studio profile is present without a publication.");
  }

  const personalPath = layoutPath + "/personal";
  const personal = await orbitRequest<StudioPersonalDetail>(
    page,
    "GET",
    personalPath,
  );
  if (!personal.hasSaved) {
    const layout = personal.detail.standardLayout;
    const field = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) => node.id === "field-name",
    )?.node;
    if (field?.kind !== "field")
      throw new Error("The Studio fixture needs the article name field.");
    field.span = 8;
    const saved = await orbitRequest<StudioPersonalDetail>(
      page,
      "PUT",
      personalPath,
      {
        layout,
        expectedRevision: personal.revision,
        baseToken: personal.baseToken,
      },
    );
    expect(saved.hasSaved).toBe(true);
  }

  const tablePath = `${api}/studio/tables/${articleListTable.id}`;
  const { layout } = await orbitRequest<ActiveStudioTable>(
    page,
    "GET",
    tablePath + "/active",
  );
  const preferencesPath = tablePath + "/preferences";
  const { revision, context, preferences } =
    await orbitRequest<StudioTablePreferenceResource>(
      page,
      "GET",
      preferencesPath,
    );
  const sku = preferences.quick?.columns.find((column) => column.id === "sku");
  if (sku?.width !== savedSkuWidth || sku.pin !== "left") {
    const updated = await orbitRequest<StudioTablePreferenceResource>(
      page,
      "PUT",
      preferencesPath,
      {
        expectedRevision: revision,
        ...(context === undefined ? {} : { context }),
        preferences: {
          ...preferences,
          activeId: null,
          defaultId: null,
          quick: {
            ...layout,
            columns: layout.columns.map((column) =>
              column.id === "sku"
                ? { ...column, width: savedSkuWidth, pin: "left" }
                : column,
            ),
          },
        },
      },
    );
    expect(updated.preferences.quick?.columns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "sku",
          width: savedSkuWidth,
          pin: "left",
        }),
      ]),
    );
  }
}
