import { openArticleFilterGroup } from "./article-list-options-helpers";
import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import type {
  ArticleContent,
  CategoryContent,
} from "../../../packages/schemas/src/inventory-content";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic Inventory project",
);

type Ref = { id: string; version: number; name: string };
type Article = Ref & { sku: string; content: ArticleContent[] };
type Category = Ref & { content: CategoryContent[] };

async function request<T>(
  page: Page,
  method: "GET" | "POST" | "PATCH",
  path: string,
  data?: object,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  expect(response.status(), method + " " + path).toBe(200);
  return response.json();
}

async function setup(page: Page) {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const identity = await request<{
    projects: {
      id: string;
      name: string;
      timezone: string;
      contentLanguages?: string[];
    }[];
  }>(page, "GET", "/api/me");
  const project = identity.projects.find(({ id }) => id === projectId)!;
  await request(
    page,
    "POST",
    `/api/projects/${projectId}/actions/project-settings`,
    {
      name: project.name,
      timezone: project.timezone,
      defaultContentLanguage: "en",
      contentLanguages: [
        ...new Set([...(project.contentLanguages ?? []), "en", "fr"]),
      ],
    },
  );
  return {
    view: `/p/${projectId}/inventory`,
    api: `/api/projects/${projectId}/inventory`,
  };
}

async function editArticleText(page: Page) {
  const rail = page.getByRole("navigation", {
    name: "Article sections",
    exact: true,
  });
  await rail
    .getByRole("button", { name: "Descriptions and text", exact: true })
    .click();
}

test("shares multilingual quick and full drafts, saves rich text and finds articles with localized text filters", async ({
  page,
}) => {
  const { api, view } = await setup(page);
  const key = Date.now().toString();
  const article = await request<Article>(page, "POST", api + "/articles", {
    sku: "TEXT-" + key,
    name: "Synthetic valve " + key,
    baseUnitCode: "piece",
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(view);
  await page
    .getByRole("searchbox", { name: "Search articles", exact: true })
    .fill(article.sku);
  await page
    .getByRole("button", {
      name: `${article.sku} · ${article.name}`,
      exact: true,
    })
    .click();
  await page.getByRole("tab", { name: "Text", exact: true }).click();
  const language = page.getByLabel("Content language", { exact: true });
  const short = page.getByRole("textbox", {
    name: "Short description",
    exact: true,
  });
  await short.fill("English description");
  await language.selectOption("fr");
  await expect(short).toHaveAttribute("placeholder", "English description");
  await page
    .getByRole("button", {
      name: "Set explicitly blank · Short description",
      exact: true,
    })
    .click();
  await expect(short).not.toHaveAttribute("placeholder", "English description");
  await page
    .getByRole("button", {
      name: "Reset to language fallback · Short description",
      exact: true,
    })
    .click();
  await expect(short).toHaveAttribute("placeholder", "English description");
  await page
    .getByLabel("Translated name", { exact: true })
    .fill("Vanne synthétique " + key);
  await short.fill("Brève description française");
  await language.selectOption("en");
  await expect(short).toHaveValue("English description");
  await language.selectOption("fr");
  await expect(short).toHaveValue("Brève description française");
  await page
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await editArticleText(page);
  await language.selectOption("fr");
  await expect(short).toHaveValue("Brève description française");
  const body = page.getByRole("textbox", {
    name: "Long description",
    exact: true,
  });
  await body.fill("Produit synthétique");
  await body.press("ControlOrMeta+a");
  await page.getByRole("button", { name: "Bold", exact: true }).click();
  await expect(body.locator("strong")).toHaveText("Produit synthétique");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(body.locator("strong")).toHaveCount(0);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(body.locator("strong")).toHaveText("Produit synthétique");

  const keywords = page.getByLabel("Search terms", { exact: true });
  await keywords.fill("Bouchon spécial");
  await keywords.press("Enter");
  await keywords.fill("bouchon special");
  await keywords.press("Enter");
  await expect(
    page
      .getByRole("list", { name: "Entered search terms" })
      .getByRole("listitem"),
  ).toHaveCount(1);

  await page.getByRole("button", { name: "Use name", exact: true }).click();
  await page
    .getByRole("button", { name: "Use description", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Generate slug from name", exact: true })
    .click();
  await page.getByRole("button", { name: "Check slug", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Slug available" }),
  ).toBeVisible();
  const preview = page.getByRole("region", {
    name: "Search result preview",
    exact: true,
  });
  await expect(preview).toContainText("/fr/vanne-synthetique-" + key);
  await expect(preview).toContainText("Brève description française");

  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Changes saved.", { exact: true })).toBeVisible();
  const saved = await request<Article>(
    page,
    "GET",
    api + "/articles/" + article.id,
  );
  expect(saved.name).toBe(article.name);
  expect(
    saved.content.find(({ locale }) => locale === "fr")?.fields,
  ).toMatchObject({
    name: "Vanne synthétique " + key,
    longDescription: {
      blocks: [
        {
          type: "paragraph",
          content: [{ text: "Produit synthétique", marks: ["bold"] }],
        },
      ],
    },
    keywords: ["Bouchon spécial"],
    slug: "vanne-synthetique-" + key,
  });

  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(language).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page
    .getByRole("link", { name: "Back to article list", exact: true })
    .click();
  await page
    .getByRole("searchbox", { name: "Search articles", exact: true })
    .fill("bouchon special");
  const row = page.getByRole("row").filter({ hasText: article.sku });
  await expect(row).toBeVisible();
  await openArticleFilterGroup(page, "Filter article text");
  await page
    .getByLabel("Language for text checks", { exact: true })
    .selectOption("fr");
  await page
    .getByRole("combobox", { name: "Has long description", exact: true })
    .selectOption("true");
  await expect(row).toBeVisible();
  await page.getByText("Columns and sorting", { exact: true }).click();
  await page
    .getByRole("checkbox", { name: "Has long description", exact: true })
    .check();
  await expect(
    row.getByRole("cell", { name: "Yes", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("columnheader", {
      name: "Has long description",
      exact: true,
    }),
  ).toBeVisible();
});

test("edits category translations and keeps duplicated slugs available to the original", async ({
  page,
}) => {
  const { api, view } = await setup(page);
  const key = Date.now().toString();
  const category = await request<Category>(page, "POST", api + "/categories", {
    name: "Synthetic fittings " + key,
    parentId: null,
    sortOrder: 1,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(view);
  const search = page.getByLabel("Search categories", { exact: true });
  await search.fill(category.name);
  await page
    .getByRole("button", { name: "Actions for " + category.name, exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Edit category", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Edit category",
    exact: true,
  });
  await dialog
    .getByText("Descriptions, translations and SEO", { exact: true })
    .click();
  await dialog
    .getByLabel("Content language", { exact: true })
    .selectOption("fr");
  await dialog
    .getByLabel("Translated name", { exact: true })
    .fill("Raccords " + key);
  await dialog
    .getByLabel("Short description", { exact: true })
    .fill("Pièces de raccordement");
  await dialog
    .getByRole("textbox", { name: "Long description", exact: true })
    .fill("Une catégorie de pièces synthétiques.");
  await dialog
    .getByRole("button", { name: "Generate slug from name", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Save category", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  const saved = await request<Category>(
    page,
    "GET",
    api + "/categories/" + category.id + "/content",
  );
  expect(
    saved.content.find(({ locale }) => locale === "fr")?.fields,
  ).toMatchObject({
    name: "Raccords " + key,
    slug: "raccords-" + key,
  });
  await page
    .getByRole("button", { name: "Actions for " + category.name, exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Duplicate category", exact: true })
    .click();
  const duplicate = page.getByRole("dialog", {
    name: "Duplicate category",
    exact: true,
  });
  await duplicate
    .getByLabel("Copy text translations and SEO fields", { exact: true })
    .check();
  const result = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`/categories/${category.id}/duplicate`),
  );
  await duplicate
    .getByRole("button", { name: "Duplicate category", exact: true })
    .click();
  const response = await result;
  expect(response.status()).toBe(200);
  const copied = (await response.json()) as Category;
  const detail = await request<Category>(
    page,
    "GET",
    api + "/categories/" + copied.id + "/content",
  );
  expect(
    detail.content.find(({ locale }) => locale === "fr")?.fields,
  ).toMatchObject({
    name: "Raccords " + key,
    slug: null,
  });
});

test("previews saved AI sources and cost, keeps suggestions as editable discardable drafts", async ({
  page,
}) => {
  const { api, view } = await setup(page);
  const key = Date.now().toString();
  const article = await request<Article>(page, "POST", api + "/articles", {
    sku: "AI-" + key,
    name: "Synthetic adapter " + key,
    baseUnitCode: "piece",
  });
  const path = api + "/articles/" + article.id;
  await request(page, "PATCH", path, {
    version: article.version,
    content: [
      {
        locale: "en",
        fields: {
          shortDescription: "A synthetic source",
          internalDescription: "Private synthetic notes",
        },
      },
    ],
  });
  let provider = false;
  let calls = 0;
  let ambiguous = false;
  let expiresAt = "";
  await page.route(
    (url) => url.pathname === path + "/content-ai/preview",
    (route) => {
      const intent = route.request().postDataJSON();
      if (intent.mode === "generate") {
        expect(intent).toMatchObject({
          mode: "generate",
          targetLanguage: "fr",
          fields: ["seoTitle"],
          tone: "technical",
          length: "short",
        });
      } else {
        expect(intent).toMatchObject({
          mode: "translate",
          sourceLanguage: "en",
          targetLanguage: "fr",
          fields: ["shortDescription"],
        });
      }
      if (!provider)
        return route.fulfill({
          status: 409,
          json: { error: { code: "INVENTORY_CONTENT_AI_PROVIDER_REQUIRED" } },
        });
      expiresAt = new Date(Date.now() + 60_000).toISOString();
      return route.fulfill({
        json: {
          requestId: "13b9d985-6f5e-46a9-8622-f3d85d78c607",
          confirmation: "a".repeat(64),
          expiresAt,
          model: "synthetic-model",
          provider: "synthetic-provider",
          maximumCostMicros: 53000,
          sources: [{ label: "shortDescription", value: "A synthetic source" }],
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === path + "/content-ai/suggest",
    (route) => {
      calls++;
      const intent = route.request().postDataJSON();
      expect(intent).toMatchObject({
        confirmation: "a".repeat(64),
        expiresAt,
      });
      if (ambiguous)
        return route.fulfill({
          status: 409,
          json: { error: { code: "AGENT_OUTCOME_UNKNOWN" } },
        });
      return route.fulfill({
        json: {
          fields:
            intent.mode === "generate"
              ? { seoTitle: "Titre d’adaptateur" }
              : { shortDescription: "Une proposition" },
          agentRunId: null,
          costMicros: 15000,
        },
      });
    },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(view + "/articles/" + article.id);
  await editArticleText(page);
  await page.getByLabel("Content language", { exact: true }).selectOption("fr");
  const trigger = page.getByRole("button", {
    name: "AI suggestion · Short description",
    exact: true,
  });
  const dialog = page.getByRole("dialog", {
    name: "AI text suggestion",
    exact: true,
  });
  async function configure() {
    await trigger.click();
    await dialog.getByLabel("Task", { exact: true }).selectOption("translate");
    await dialog
      .getByRole("button", { name: "Review preview", exact: true })
      .click();
  }
  await configure();
  await expect(dialog.getByRole("alert")).toContainText(
    "No AI provider is configured",
  );
  expect(calls).toBe(0);
  provider = true;
  await dialog
    .getByRole("button", { name: "Review preview", exact: true })
    .click();
  await expect(
    dialog.getByText("A synthetic source", { exact: true }),
  ).toBeVisible();
  await expect(dialog).not.toContainText("Private synthetic notes");
  await expect(dialog).toContainText("synthetic-model");
  expect(calls).toBe(0);
  await dialog
    .getByRole("button", { name: "Confirm AI call", exact: true })
    .click();
  await expect(
    dialog.getByLabel("Short description", { exact: true }),
  ).toHaveValue("Une proposition");
  await dialog
    .getByRole("button", { name: "Discard suggestion", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Save changes", exact: true }),
  ).toBeDisabled();

  await configure();
  await dialog
    .getByRole("button", { name: "Confirm AI call", exact: true })
    .click();
  await dialog
    .getByLabel("Short description", { exact: true })
    .fill("Une proposition révisée");
  await dialog
    .getByRole("button", { name: "Apply to draft", exact: true })
    .click();
  await expect(
    page.getByLabel("Short description", { exact: true }),
  ).toHaveValue("Une proposition révisée");
  expect(
    (await request<Article>(page, "GET", path)).content.some(
      ({ locale }) => locale === "fr",
    ),
  ).toBe(false);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Changes saved.", { exact: true })).toBeVisible();
  expect(
    (await request<Article>(page, "GET", path)).content.find(
      ({ locale }) => locale === "fr",
    )?.fields.shortDescription,
  ).toBe("Une proposition révisée");
  await page
    .getByRole("button", { name: "AI suggestion · SEO title", exact: true })
    .click();
  await dialog.getByLabel("Tone", { exact: true }).selectOption("technical");
  ambiguous = true;
  await dialog.getByLabel("Length", { exact: true }).selectOption("short");
  await dialog
    .getByRole("button", { name: "Review preview", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Confirm AI call", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText(
    "This request may already have incurred usage charges.",
  );
  await dialog
    .getByRole("button", { name: "Change selection", exact: true })
    .click();
  ambiguous = false;
  await dialog
    .getByRole("button", { name: "Review preview", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Confirm AI call", exact: true })
    .click();
  await expect(dialog.getByLabel("SEO title", { exact: true })).toHaveValue(
    "Titre d’adaptateur",
  );
  await dialog
    .getByRole("button", { name: "Apply to draft", exact: true })
    .click();
  await expect(page.getByLabel("SEO title", { exact: true })).toHaveValue(
    "Titre d’adaptateur",
  );
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Changes saved.", { exact: true })).toBeVisible();
  expect(
    (await request<Article>(page, "GET", path)).content.find(
      ({ locale }) => locale === "fr",
    )?.fields.seoTitle,
  ).toBe("Titre d’adaptateur");
  expect(calls).toBe(4);
});
