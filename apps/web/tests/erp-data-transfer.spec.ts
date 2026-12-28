import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "./fixtures";

const projectId = "030e948b-2689-418e-a4a6-66c463a95c50";
const workspaceId = "f1b1d07c-203a-4884-8e3c-f86322fffafb";
const base = `/api/projects/${projectId}/erp/data-transfer`;
const view = `/p/${projectId}/erp-data-transfer`;
const csv = "Code;Bezeichnung\n001;Demo adapter\n";
const dataset = {
  key: "articles",
  label: "Articles",
  canImport: true,
  canExport: true,
  fields: [
    { key: "sku", label: "Article SKU", required: true },
    { key: "name", label: "Article name", required: true },
    { key: "sourceId", label: "External record ID" },
  ],
};

async function mockShell(
  page: Page,
  {
    locale = "en",
    studio = false,
  }: { locale?: "de" | "en"; studio?: boolean } = {},
) {
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith(base)) return route.fallback();
      if (path === "/api/setup") {
        return route.fulfill({ json: { configured: true } });
      }
      if (path === "/api/me") {
        return route.fulfill({
          json: {
            user: {
              id: "c04ee19b-1648-4378-a824-e33012e185d8",
              name: "Synthetic Owner",
              email: "owner@example.test",
              locale,
            },
            account: true,
            workspaces: [{ id: workspaceId, name: "Test", role: "owner" }],
            projects: [
              {
                id: projectId,
                workspaceId,
                name: "Synthetic ERP",
                timezone: "UTC",
                language: "en",
                mode: "active",
                paused: false,
                generation: 1,
                role: "owner",
              },
            ],
          },
        });
      }
      if (path.endsWith("/erp-favorites")) {
        return route.fulfill({
          json: { revision: 1, items: [], availableTargetIds: ["articles"] },
        });
      }
      if (path.endsWith("/modules")) {
        return route.fulfill({
          json: {
            features: { studioDashboards: studio, studioTables: studio },
            modules: [
              {
                id: "inventory",
                enabled: true,
                effectiveEnabled: true,
                access: "owner",
              },
            ],
          },
        });
      }
      return route.fulfill({
        status: 404,
        json: { error: { code: "NOT_FOUND" } },
      });
    },
  );
}

test("maps CSV fields, resolves preflight errors, retries confirmation, and exports selected columns", async ({
  page,
}) => {
  await mockShell(page);
  const oldPreview = {
    previewId: null,
    counts: { new: 0, update: 0, unchanged: 0, book: 0, error: 1 },
    rows: [
      {
        line: 2,
        key: "001",
        status: "error",
        changes: [],
        issues: [{ field: "name", message: "Duplicate name" }],
      },
    ],
  };
  const counts = { new: 0, update: 1, unchanged: 0, book: 0, error: 0 };
  const newPreview = {
    previewId: "synthetic-preview",
    counts,
    rows: [
      {
        line: 2,
        key: "001",
        status: "update",
        changes: [
          { field: "name", before: "Prior name", after: "Demo adapter" },
        ],
        issues: [],
      },
    ],
  };
  let previewCalls = 0;
  let applyCalls = 0;
  const templates: unknown[] = [];
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      const method = route.request().method();
      if (path === base)
        return route.fulfill({ json: { datasets: [dataset] } });
      if (path === base + "/templates" && method === "GET")
        return route.fulfill({ json: { templates } });
      if (path === base + "/templates" && method === "POST") {
        const template = {
          id: "synthetic-template",
          ...route.request().postDataJSON(),
        };
        templates.push(template);
        return route.fulfill({ json: template });
      }
      if (path === base + "/inspect") {
        expect(route.request().postDataJSON()).toEqual({
          csv,
          dataset: "articles",
        });
        return route.fulfill({
          json: {
            delimiter: ";",
            headers: ["Code", "Bezeichnung"],
            rows: [["001", "Demo adapter"]],
            rowCount: 1,
          },
        });
      }
      if (path === base + "/preview") {
        expect(route.request().postDataJSON()).toMatchObject({
          csv,
          dataset: "articles",
          delimiter: ";",
          mapping: { sku: "Code", name: "Bezeichnung" },
        });
        return route.fulfill({
          json: previewCalls++ === 0 ? oldPreview : newPreview,
        });
      }
      if (path === base + "/apply") {
        expect(route.request().postDataJSON()).toEqual({
          previewId: "synthetic-preview",
          csv,
        });
        if (applyCalls++ === 0)
          return route.fulfill({
            status: 502,
            json: { error: { code: "API_UNAVAILABLE" } },
          });
        return route.fulfill({ json: { applied: 1, counts } });
      }
      if (path === base + "/export") {
        expect(route.request().postDataJSON()).toEqual({
          dataset: "articles",
          fields: ["sku"],
          filter: "001",
        });
        return route.fulfill({
          contentType: "text/csv",
          headers: {
            "content-disposition":
              'attachment; filename="orbit-articles-2026-12-20.csv"',
          },
          body: "sku\n001\n",
        });
      }
      throw new Error(`Unexpected CSV endpoint ${path}`);
    },
  );
  await page.goto(`/p/${projectId}/erp`);
  await page.getByRole("link", { name: "CSV import and export" }).click();
  await expect(
    page.getByRole("heading", { name: "CSV import and export" }),
  ).toBeVisible();
  await page.getByLabel("Choose file").setInputFiles({
    name: "example.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page.getByRole("button", { name: "Read CSV" }).click();
  await page.getByLabel("Article SKU *").selectOption("Code");
  await page.getByLabel("Article name *").selectOption("Bezeichnung");
  await page.getByLabel("Template name").fill("Legacy ERP");
  await page.getByRole("button", { name: "Save template" }).click();
  await expect(page.getByText("Template saved · Legacy ERP")).toBeVisible();
  await expect(page.getByRole("option", { name: "Legacy ERP" })).toBeAttached();

  await page.getByRole("button", { name: "Run test" }).click();
  await expect(page.getByText("Duplicate name")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Confirm import" }),
  ).toHaveCount(0);
  const issueDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download error report" }).click();
  expect(await readFile(await (await issueDownload).path(), "utf8")).toContain(
    "Duplicate name",
  );

  await page.getByRole("button", { name: "Run test" }).click();
  await expect(page.getByText("Prior name")).toBeVisible();
  await page.getByLabel("Article name *").selectOption("");
  await expect(page.getByRole("button", { name: "Run test" })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Confirm import" }),
  ).toHaveCount(0);
  await page.getByLabel("Article name *").selectOption("Bezeichnung");
  await page.getByRole("button", { name: "Run test" }).click();
  await page.getByRole("button", { name: "Confirm import" }).click();
  const confirm = page.getByRole("dialog");
  await confirm.getByRole("button", { name: "Run import" }).click();
  await expect(confirm.getByText(/Retry the same confirmation/)).toBeVisible();
  await confirm.getByRole("button", { name: "Run import" }).click();
  await expect(
    page.getByText("Import processed · 1 row applied"),
  ).toBeVisible();
  expect(applyCalls).toBe(2);

  for (const width of [320, 390, 759, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }

  await page.getByRole("tab", { name: "Export", exact: true }).click();
  await expect(page.getByLabel("External record ID")).toHaveCount(0);
  await page.getByLabel("Article name").uncheck();
  await page.getByLabel("Filter records").fill("001");
  const fileDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const exported = await fileDownload;
  expect(exported.suggestedFilename()).toBe("orbit-articles-2026-12-20.csv");
  expect(await readFile(await exported.path(), "utf8")).toBe("sku\n001\n");
});

test("shows no CSV operations for an unavailable project", async ({ page }) => {
  await mockShell(page);
  await page.route(`**${base}`, (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: "NOT_FOUND" } },
    }),
  );
  await page.goto(view);
  await expect(
    page.getByText("No CSV operations are available in this project."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Read CSV" })).toHaveCount(0);
});

test("opens transfer from compact ERP navigation and asks AI about approved headers only", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockShell(page);
  let requests = 0;
  let inspectCalls = 0;
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === base)
        return route.fulfill({
          json: { datasets: [dataset], mappingAi: true },
        });
      if (path.endsWith("/templates"))
        return route.fulfill({ json: { templates: [] } });
      if (path.endsWith("/inspect")) {
        expect(route.request().postDataJSON()).toEqual({
          csv,
          dataset: "articles",
        });
        return route.fulfill({
          json: {
            delimiter: ";",
            headers: ["Code", "Bezeichnung"],
            rows: [["001", "Demo adapter"]],
            rowCount: 1,
            mappingAi: {
              receipt: "synthetic-inspection-" + ++inspectCalls,
              columns: [0, 1],
            },
          },
        });
      }
      if (path.endsWith("/suggest-mapping")) {
        requests++;
        expect(route.request().postDataJSON()).toEqual({
          dataset: "articles",
          receipt: "synthetic-inspection-" + inspectCalls,
          columns: [0],
          fields: ["sku", "name", "sourceId"],
          headersConfirmed: true,
        });
        return requests === 1
          ? route.fulfill({
              json: {
                suggestions: [{ column: 0, field: "sku", status: "suggested" }],
              },
            })
          : route.fulfill({
              status: 409,
              json: { error: { code: "ERP_CSV_AI_UNAVAILABLE" } },
            });
      }
      throw new Error("Unexpected CSV endpoint " + path);
    },
  );
  await page.goto("/p/" + projectId + "/erp");
  await page.getByRole("button", { name: "ERP menu", exact: true }).click();
  await page
    .getByRole("navigation", { name: "ERP navigation" })
    .getByRole("link", { name: "Import / Export", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "CSV import and export" }),
  ).toBeVisible();

  async function inspectFile(name: string) {
    await page.getByLabel("Choose file").setInputFiles({
      name,
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
    await page.getByRole("button", { name: "Read CSV" }).click();
    await expect(
      page.getByRole("heading", { name: "Field mapping" }),
    ).toBeFocused();
  }
  async function requestSuggestions() {
    await page
      .getByRole("button", { name: "Get AI suggestions", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Choose headers for AI" });
    await dialog.getByLabel("Bezeichnung", { exact: true }).uncheck();
    const send = dialog.getByRole("button", {
      name: "Send and get suggestions",
    });
    await expect(send).toBeDisabled();
    await dialog
      .getByLabel(
        "The selection contains only headers and no confidential information.",
      )
      .check();
    await send.click();
  }

  await inspectFile("PRIVATE_FILENAME.csv");
  expect(requests).toBe(0);
  await requestSuggestions();
  await expect(page.getByLabel("Article SKU *")).toHaveValue("");
  await page.getByRole("button", { name: "Use Code for Article SKU" }).click();
  await expect(page.getByLabel("Article SKU *")).toHaveValue("Code");

  await inspectFile("another.csv");
  // A new inspection cannot receive suggestions from the first inspection.
  await page.getByLabel("Article SKU *").selectOption("");
  await requestSuggestions();
  await expect(
    page.getByText("AI suggestions are unavailable.", { exact: false }),
  ).toBeVisible();
  await page.getByLabel("Article SKU *").selectOption("Code");
  await page.getByLabel("Article name *").selectOption("Bezeichnung");
  await expect(page.getByRole("button", { name: "Run test" })).toBeEnabled();
});

test("shows export only when the project catalog denies import", async ({
  page,
}) => {
  await mockShell(page);
  await page.route("**" + base, (route) =>
    route.fulfill({
      json: { datasets: [{ ...dataset, canImport: false }] },
    }),
  );
  await page.goto("/p/" + projectId + "/erp");
  await page
    .getByRole("link", { name: "CSV import and export", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Download CSV" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Read CSV" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Get AI suggestions" }),
  ).toHaveCount(0);
});

test("keeps the approved ODS flow accessible in the German dark Studio shell", async ({
  page,
}, info) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 844 });
  await mockShell(page, { locale: "de", studio: true });
  await page.route(
    (url) => url.pathname.startsWith(base),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === base)
        return route.fulfill({
          json: { datasets: [dataset], mappingAi: true },
        });
      if (path.endsWith("/templates"))
        return route.fulfill({ json: { templates: [] } });
      return route.fulfill({
        json: {
          delimiter: ";",
          headers: ["Code", "Bezeichnung"],
          rows: [["001", "Demo"]],
          rowCount: 1,
          mappingAi: { receipt: "synthetic", columns: [0, 1] },
        },
      });
    },
  );
  await page.goto("/p/" + projectId + "/erp");
  await page
    .getByRole("link", { name: "CSV-Import und -Export", exact: true })
    .click();
  await page.getByLabel("Datei auswählen").setInputFiles({
    name: "synthetisch.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page.getByRole("button", { name: "CSV einlesen" }).click();
  await expect(
    page.getByRole("heading", { name: "Feldzuordnung" }),
  ).toBeFocused();
  const opener = page.getByRole("button", {
    name: "KI-Vorschläge holen",
    exact: true,
  });
  await opener.focus();
  await page.keyboard.press("Enter");
  const modal = page.getByRole("dialog", {
    name: "Überschriften für die KI auswählen",
  });
  await expect(modal).toBeVisible();
  expect(
    (
      await new AxeBuilder({ page })
        .include("dialog[open]")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  await expect(opener).toBeFocused();
  expect(
    (
      await new AxeBuilder({ page })
        .include("#main")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await info.attach("ERP transfer dark and compact", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});

test("discards a delayed AI result after selecting a different dataset", async ({
  page,
}) => {
  await mockShell(page);
  let deliver = () => {};
  const waitForChange = new Promise<void>((resolve) => {
    deliver = resolve;
  });
  let started = () => {};
  const startedSuggestion = new Promise<void>((resolve) => {
    started = resolve;
  });
  const categories = {
    ...dataset,
    key: "categories",
    label: "Categories",
    fields: [{ key: "categoryNumber", label: "Category number" }],
  };
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === base)
        return route.fulfill({
          json: { datasets: [dataset, categories], mappingAi: true },
        });
      if (path.endsWith("/templates"))
        return route.fulfill({ json: { templates: [] } });
      if (path.endsWith("/suggest-mapping")) {
        started();
        await waitForChange;
        return route.fulfill({
          json: {
            suggestions: [{ column: 0, field: "sku", status: "suggested" }],
          },
        });
      }
      return route.fulfill({
        json: {
          delimiter: ";",
          headers: ["Code", "Bezeichnung"],
          rows: [["001", "Demo"]],
          rowCount: 1,
          mappingAi: {
            receipt: "synthetic-old-article-inspection",
            columns: [0, 1],
          },
        },
      });
    },
  );
  await page.goto(view);
  await page.getByLabel("Choose file").setInputFiles({
    name: "articles.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page.getByRole("button", { name: "Read CSV" }).click();
  await page
    .getByRole("button", { name: "Get AI suggestions", exact: true })
    .click();
  await page
    .getByLabel(
      "The selection contains only headers and no confidential information.",
    )
    .check();
  await page.getByRole("button", { name: "Send and get suggestions" }).click();
  await startedSuggestion;
  await page.getByLabel("Data type").selectOption("categories");
  const response = page.waitForResponse((response) =>
    response.url().endsWith("/suggest-mapping"),
  );
  deliver();
  expect((await response).status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "Field mapping" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Use Code for Article SKU" }),
  ).toHaveCount(0);
});
