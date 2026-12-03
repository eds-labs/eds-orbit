import { existsSync, readFileSync } from "node:fs";
import type { SafetyArticle } from "../../../packages/schemas/src/inventory-safety.ts";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and a synthetic Inventory project",
);

async function request<T>(
  page: Page,
  method: "GET" | "POST" | "PUT" | "PATCH",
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

test("shares product safety edits, checks exact warning languages and preserves a conflicting draft", async ({
  page,
}) => {
  const seed = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    secondProjectId?: string;
  };
  const root = `/p/${seed.projectId}/inventory`;
  const api = `/api/projects/${seed.projectId}/inventory`;
  const key = Date.now().toString();
  const sku = `SAFETY-${key}`;
  const name = `Synthetic kettle ${key}`;
  const model = "Kettle with insulated grip";
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const identity = await request<{
    projects: {
      id: string;
      name: string;
      timezone: string;
      contentLanguages?: string[];
    }[];
  }>(page, "GET", "/api/me");
  const project = identity.projects.find(({ id }) => id === seed.projectId)!;
  await request(
    page,
    "POST",
    `/api/projects/${project.id}/actions/project-settings`,
    {
      name: project.name,
      timezone: project.timezone,
      defaultContentLanguage: "de",
      contentLanguages: [
        ...new Set(["de", "fr", ...(project.contentLanguages ?? [])]),
      ],
    },
  );
  const article = await request<{ id: string }>(
    page,
    "POST",
    `${api}/articles`,
    { name, sku, baseUnitCode: "piece", activate: true },
  );
  const path = `${api}/articles/${article.id}/safety`;
  const profile = await request<{ id: string }>(
    page,
    "POST",
    `${api}/safety-profiles`,
    {
      key: `warnings-${key}`,
      label: `Synthetic warning profile ${key}`,
      baseVersion: null,
      market: "FR",
      language: "fr",
      channel: "internal",
      rules: ["identity", "warning"],
      requireGtin: false,
      requireModel: true,
      warningLanguages: ["fr"],
      includeComponents: false,
    },
  );

  await page.goto(root);
  await page.getByLabel("Search articles", { exact: true }).fill(sku);
  await page
    .getByRole("button", { name: `${sku} · ${name}`, exact: true })
    .click();
  const quick = page.getByRole("region", {
    name: "Article quick details",
    exact: true,
  });
  await quick
    .getByRole("tab", { name: "Product safety", exact: true })
    .press("Enter");
  await quick.getByLabel("Type or model", { exact: true }).fill(model);
  await quick
    .getByRole("tab", { name: "Safety warnings", exact: true })
    .press("Enter");
  await quick
    .getByLabel("Warnings required", { exact: true })
    .selectOption("applicable");
  await quick
    .getByRole("textbox", { name: "Safety warning", exact: true })
    .fill("Vorsicht, heiße Oberflächen.");
  await quick
    .getByLabel("Warning status", { exact: true })
    .selectOption("ready");
  await quick
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/articles/${article.id}$`));
  await expect(
    page.getByRole("textbox", { name: "Safety warning", exact: true }),
  ).toHaveText("Vorsicht, heiße Oberflächen.");
  await page
    .getByRole("tab", { name: "Identification and manufacturer", exact: true })
    .press("Enter");
  await expect(page.getByLabel("Type or model", { exact: true })).toHaveValue(
    model,
  );
  await page
    .getByRole("button", { name: "Save product safety", exact: true })
    .click();
  await expect(
    page.getByText("Product safety saved.", { exact: true }),
  ).toBeVisible();

  await page.getByRole("tab", { name: "Safety warnings", exact: true }).click();
  await page.getByLabel("Warning language", { exact: true }).selectOption("fr");
  await expect(
    page.getByText("Other language for reference (de)", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Safety warning", exact: true }),
  ).toHaveText("");
  await page
    .getByRole("button", { name: "Stage an empty revision", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Save product safety", exact: true })
    .click();
  await expect(
    page.getByText("The current revision is explicitly empty.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Other language for reference (de)", { exact: true }),
  ).toHaveCount(0);

  await page
    .getByRole("tab", { name: "Assessment status", exact: true })
    .click();
  await expect(page.getByText("Not assessed", { exact: true })).toBeVisible();
  await page
    .getByLabel("Assessment profile", { exact: true })
    .selectOption(profile.id);
  await page
    .getByRole("button", { name: "Assess current data", exact: true })
    .click();
  await expect(
    page.getByText("Information incomplete", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: /required language|language and status/ })
      .filter({ hasText: "(fr)" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Open information", exact: true })
    .click();
  await page.getByLabel("Warning language", { exact: true }).selectOption("fr");
  await page
    .getByRole("textbox", { name: "Safety warning", exact: true })
    .fill("Attention, surfaces chaudes.");
  await page
    .getByLabel("Warning status", { exact: true })
    .selectOption("ready");
  await page
    .getByRole("button", { name: "Save product safety", exact: true })
    .click();
  await expect(
    page.getByText("Product safety saved.", { exact: true }),
  ).toBeVisible();

  await page
    .getByRole("tab", { name: "Assessment status", exact: true })
    .click();
  await page
    .getByLabel("Assessment profile", { exact: true })
    .selectOption(profile.id);
  await page
    .getByRole("button", { name: "Assess current data", exact: true })
    .click();
  await expect(
    page.getByText("Information complete for this assessment profile", {
      exact: true,
    }),
  ).toBeVisible();
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await expect(
      page.getByText("Information complete for this assessment profile", {
        exact: true,
      }),
    ).toBeVisible();
  }

  await page
    .getByRole("tab", { name: "Identification and manufacturer", exact: true })
    .click();
  await page
    .getByLabel("Type or model", { exact: true })
    .fill("Unsaved model in this tab");
  const latest = await request<SafetyArticle>(page, "GET", path);
  await request(page, "PUT", path, {
    ...latest.settings,
    version: latest.version,
    model: "Concurrently saved model",
  });
  await page
    .getByRole("button", { name: "Save product safety", exact: true })
    .click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "The article changed in the meantime." }),
  ).toBeVisible();
  await expect(page.getByLabel("Type or model", { exact: true })).toHaveValue(
    "Unsaved model in this tab",
  );
  await page
    .getByRole("button", { name: "Discard product safety draft", exact: true })
    .click();
  await expect(page.getByLabel("Type or model", { exact: true })).toHaveValue(
    "Concurrently saved model",
  );
  if (seed.secondProjectId) {
    const inaccessible = await page.request.get(
      path.replace(seed.projectId, seed.secondProjectId),
    );
    expect(inaccessible.status()).toBe(404);
  }
});

test("uses a canonical business contact and binds an explicitly covered private document version", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const root = `/p/${projectId}/inventory`;
  const api = `/api/projects/${projectId}/inventory`;
  const key = Date.now().toString();
  const makerName = `Synthetic controls manufacturer ${key}`;
  const email = "products@example.invalid";
  const articleName = `Synthetic control panel ${key}`;
  const reference = `TEST-DOC-${key}`;
  const title = "Synthetic declaration";
  const pdf = {
    name: "test-declaration.pdf",
    mimeType: "application/pdf",
    buffer: readFileSync(
      new URL("../../api/tests/fixtures/finance/invoice.pdf", import.meta.url),
    ),
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const maker = await request<{
    id: string;
    version: number;
    partnerId: string;
  }>(page, "POST", `${api}/manufacturers`, { partnerName: makerName });
  await request(page, "PATCH", `${api}/manufacturers/${maker.id}`, {
    version: maker.version,
    addresses: [
      {
        kind: "registered",
        street: "Fixture avenue",
        houseNumber: "2",
        postalCode: "10100",
        city: "Fixture town",
        countryCode: "DE",
      },
    ],
    contacts: [
      {
        kind: "general",
        name: "Product desk",
        department: "Internal team",
        email,
        preferred: true,
      },
    ],
  });
  const article = await request<{ id: string }>(
    page,
    "POST",
    `${api}/articles`,
    {
      name: articleName,
      sku: `CONTROL-${key}`,
      baseUnitCode: "piece",
      manufacturerId: maker.id,
      activate: true,
    },
  );
  const coveredSku = `COVERED-${key}`;
  const extra = await request<{ id: string }>(page, "POST", `${api}/articles`, {
    name: `Synthetic alternate model ${key}`,
    sku: coveredSku,
    baseUnitCode: "piece",
    activate: true,
  });
  const path = `${api}/articles/${article.id}/safety`;
  const articleSections = page.getByRole("navigation", {
    name: "Article sections",
    exact: true,
  });
  await page.goto(`${root}/articles/${article.id}`);
  await articleSections
    .getByRole("button", { name: "Product safety", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Open manufacturer record", exact: true }),
  ).toHaveAttribute("href", `${root}/manufacturers/${maker.id}`);
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  await page
    .getByRole("tab", { name: "Responsible party", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Assign responsible party", exact: true })
    .click();
  const parties = page.getByRole("dialog", {
    name: "Choose a business partner",
    exact: true,
  });
  await parties
    .getByLabel("Find business partners", { exact: true })
    .fill(makerName);
  await parties.getByRole("button", { name: "Search", exact: true }).click();
  await parties
    .getByLabel("Business partner", { exact: true })
    .selectOption(maker.partnerId);
  await parties
    .getByLabel("Business address", { exact: true })
    .selectOption({ label: "Fixture avenue 2 10100 Fixture town DE" });
  await parties
    .getByLabel("Business contact", { exact: true })
    .selectOption({ label: `Product desk · ${email}` });
  await parties
    .getByRole("button", { name: "Use this assignment", exact: true })
    .click();
  await page
    .getByLabel("Responsible party role", { exact: true })
    .selectOption("manufacturer");
  await page
    .getByLabel("Source or reason for assignment", { exact: true })
    .fill("Synthetic written designation");
  await page
    .getByRole("button", { name: "Save product safety", exact: true })
    .click();
  await expect(
    page.getByText("Product safety saved.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Internal team", { exact: true })).toHaveCount(0);

  await articleSections
    .getByRole("button", { name: "Documents", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Upload document", exact: true })
    .click();
  const upload = page.getByRole("dialog", {
    name: "Upload files",
    exact: true,
  });
  await upload
    .getByLabel("Media role", { exact: true })
    .selectOption("conformity");
  await upload.getByLabel("Title", { exact: true }).fill(title);
  await upload.getByLabel("Version label", { exact: true }).fill("1.0");
  await upload.getByLabel("Choose file", { exact: true }).setInputFiles(pdf);
  await upload.getByRole("button", { name: "Save", exact: true }).click();
  await expect(upload).toBeHidden();

  const before = await request<SafetyArticle>(page, "GET", path);
  const v1 = before.media.find((item) => item.title === title)!;
  await articleSections
    .getByRole("button", { name: "Product safety", exact: true })
    .click();
  await page
    .getByRole("tab", { name: "CE and declarations", exact: true })
    .click();
  await page
    .getByLabel("CE applicability", { exact: true })
    .selectOption("applicable");
  await page
    .getByLabel("Reason and source for the CE decision", { exact: true })
    .fill("Synthetic model assessment");
  await page
    .getByLabel("Recorded CE marking information", { exact: true })
    .fill("Synthetic data plate");
  await page
    .getByRole("button", { name: "Bind evidence", exact: true })
    .click();
  await page
    .getByLabel("Declaration file version", { exact: true })
    .selectOption(v1.fileVersionId);
  await expect(
    page.getByText("Internal evidence", { exact: true }),
  ).toBeVisible();
  const href = await page
    .getByRole("link", { name: "Download file version", exact: true })
    .getAttribute("href");
  expect(href).toContain(v1.fileVersionId);
  expect((await page.request.get(href!)).status()).toBe(200);
  await page.getByLabel("Document reference", { exact: true }).fill(reference);
  await page
    .getByRole("button", { name: "Include this article", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Choose other articles", exact: true })
    .click();
  const coverage = page.getByRole("dialog", {
    name: "Choose concrete article coverage",
    exact: true,
  });
  await coverage
    .getByLabel("Article name or SKU", { exact: true })
    .fill(coveredSku);
  await coverage.getByRole("button", { name: "Search", exact: true }).click();
  await coverage
    .getByRole("button", { name: `Choose ${coveredSku}`, exact: true })
    .click();
  await coverage
    .getByRole("button", { name: "Finish selection", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Save product safety", exact: true })
    .click();
  await expect(page.getByText(reference, { exact: true })).toBeVisible();
  const after = await request<SafetyArticle>(page, "GET", path);
  expect(after.settings.responsible?.partnerId).toBe(maker.partnerId);
  expect(after.declarations[0]).toMatchObject({
    fileVersionId: v1.fileVersionId,
    releaseId: null,
    archivedAt: null,
    coverage: expect.arrayContaining([article.id, extra.id]),
  });
});
