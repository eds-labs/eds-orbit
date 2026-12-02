import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic Inventory project",
);

function fixture() {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  return {
    api: `/api/projects/${projectId}/inventory`,
    list: `/p/${projectId}/inventory`,
  };
}

async function write<T>(
  page: Page,
  method: "POST" | "PATCH",
  path: string,
  data: object,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    data,
    headers: { origin: new URL(page.url()).origin },
  });
  expect(response.status()).toBe(200);
  return response.json();
}

type Article = { id: string; sku: string; name: string; version: number };
type Category = { id: string; name: string };

test("the full article and quick details share one draft and return to the original row", async ({
  page,
}) => {
  const { api, list } = fixture();
  await signIn(page);
  const suffix = Date.now();
  const sku = `EDITOR-${suffix}`;
  const location = `Synthetic warehouse ${suffix}`;
  const category = await write<Category>(page, "POST", `${api}/categories`, {
    name: `Editor category ${suffix}`,
    parentId: null,
    sortOrder: 1,
  });
  const article = await write<Article>(page, "POST", `${api}/articles`, {
    sku,
    name: "Synthetic valve mounting kit",
    unit: "piece",
    ean: "00123457",
    location,
    activate: true,
  });
  await write(page, "PATCH", `${api}/articles/${article.id}`, {
    version: article.version,
    categoryIds: [category.id],
  });
  const full = `${list}/articles/${article.id}`;
  await page.goto(list);
  const search = page.getByLabel("Search articles", { exact: true });
  const warehouse = page.getByLabel("Stock location", { exact: true });
  const row = page.getByRole("button", {
    name: `${sku} · ${article.name}`,
    exact: true,
  });
  const categoryButton = page.getByRole("button", {
    name: `${category.name} 1`,
    exact: true,
  });
  await search.fill(sku);
  await warehouse.selectOption(location);
  await categoryButton.click();
  await row.click();
  await page.getByRole("tab", { name: "Master data" }).click();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Quick draft retained in the full editor");
  await page.getByRole("link", { name: "Open article details" }).click();

  await expect(page).toHaveURL(full);
  await expect(
    page.getByRole("heading", { name: article.name, level: 1 }),
  ).toBeFocused();
  await expect(name).toHaveValue("Quick draft retained in the full editor");
  await expect(page.getByRole("textbox", { name: "EAN / GTIN" })).toHaveValue(
    "00123457",
  );
  await expect(
    page.getByRole("dialog", { name: "Unsaved changes" }),
  ).toHaveCount(0);

  const sections = page.getByRole("navigation", {
    name: "Article sections",
    exact: true,
  });
  await sections
    .getByRole("button", { name: "Categories", exact: true })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Categories", level: 2 }),
  ).toBeFocused();
  await expect(
    page.getByRole("checkbox", { name: category.name, exact: true }),
  ).toBeChecked();
  await sections
    .getByRole("button", { name: "Stock positions", exact: true })
    .click();
  await expect(page.getByText(location, { exact: true })).toBeVisible();
  await sections
    .getByRole("button", { name: "Stock booking", exact: true })
    .click();
  await page
    .getByLabel("Booking location", { exact: true })
    .selectOption({ label: location });
  await page.getByLabel(/^Quantity change/).fill("3");
  await page
    .getByLabel("Reason", { exact: true })
    .fill("This booking remains a draft");
  await sections.getByRole("button", { name: "General", exact: true }).click();
  await expect(name).toHaveValue("Quick draft retained in the full editor");
  await name.fill("Full editor draft retained in quick details");
  await page.getByRole("link", { name: "Back to article list" }).click();

  await expect(page).toHaveURL(list);
  await expect(row).toBeFocused();
  await expect(search).toHaveValue(sku);
  await expect(warehouse).toHaveValue(location);
  await expect(categoryButton).toHaveAttribute("aria-current", "true");
  await page.getByRole("tab", { name: "Master data" }).click();
  await expect(name).toHaveValue("Full editor draft retained in quick details");
  await page.getByRole("tab", { name: "Stock booking" }).click();
  await expect(page.getByLabel(/^Quantity change/)).toHaveValue("3");
  await expect(page.getByLabel("Reason", { exact: true })).toHaveValue(
    "This booking remains a draft",
  );

  await page.getByRole("link", { name: "Open article details" }).click();
  await expect(page).toHaveURL(full);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByRole("heading", {
      name: "Full editor draft retained in quick details",
      level: 1,
    }),
  ).toBeVisible();
  const saved = await page.request.get(`${api}/articles/${article.id}`);
  expect(await saved.json()).toMatchObject({
    name: "Full editor draft retained in quick details",
    ean: "00123457",
    categoryIds: [category.id],
    positions: [{ onHand: 0, reserved: 0 }],
  });
  await page.goBack();
  await expect(page).toHaveURL(list);
  await expect(
    page.getByRole("button", {
      name: `${sku} · Full editor draft retained in quick details`,
    }),
  ).toBeFocused();
  await page.goForward();
  await expect(page).toHaveURL(full);
  await expect(
    page.getByRole("heading", {
      name: "Full editor draft retained in quick details",
      level: 1,
    }),
  ).toBeVisible();
  await sections
    .getByRole("button", { name: "Categories", exact: true })
    .click();
  await page
    .getByRole("checkbox", { name: category.name, exact: true })
    .uncheck();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Changes saved.", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to article list" }).click();
  await expect(page).toHaveURL(list);
  await expect(
    page.getByText("The selected article is outside these results.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Article list", level: 2 }),
  ).toBeFocused();
  await expect(
    page.getByRole("button", { name: `${category.name} 0`, exact: true }),
  ).toHaveAttribute("aria-current", "true");
});

test("supports a direct link, rejects foreign records and fits the German record workspace on phones and desktop", async ({
  page,
}, testInfo) => {
  const { api, list } = fixture();
  await signIn(page);
  const name =
    "Druckbeständige Verschraubung für die automatisierte Anlagenüberwachung und Ersatzteilverwaltung";
  const article = await write<Article>(page, "POST", `${api}/articles`, {
    sku: `FULL-VIEW-${Date.now()}`,
    name,
    unit: "Stück",
    ean: "00123464",
    location: "Hauptlager Verbindungstechnik West",
    activate: true,
  });
  const full = `${list}/articles/${article.id}`;
  const browserFixture = JSON.parse(
    readFileSync(".runtime/business-sidebar-browser.json", "utf8"),
  ) as {
    projectId: string;
    secondProjectId: string;
    independentProjectId: string;
  };
  const foreignProject = list.includes(browserFixture.projectId)
    ? browserFixture.secondProjectId
    : browserFixture.projectId;
  await page.goto(`/p/${foreignProject}/inventory/articles/${article.id}`);
  await expect(
    page.getByRole("heading", { name: "Article unavailable", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  await page.goto(
    `/p/${browserFixture.independentProjectId}/inventory/articles/${article.id}`,
  );
  await expect(
    page.getByText("Module turned off", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Back to article list" }),
  ).toHaveCount(0);

  const detailRequest = (url: URL) =>
    url.pathname === `${api}/articles/${article.id}`;
  let failOnce = true;
  await page.route(detailRequest, async (route) => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({
        status: 503,
        json: { error: { code: "TEMPORARY_FAILURE" } },
      });
    } else await route.fallback();
  });
  await page.goto(full);
  await expect(
    page.getByText("The data could not be loaded.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page.getByRole("heading", { name, exact: true, level: 1 }),
  ).toBeVisible();
  await page.unroute(detailRequest);

  await page.evaluate(() => localStorage.setItem("orbit.locale", "de"));
  await page.goto(full);
  await expect(
    page.getByRole("heading", { name, exact: true, level: 1 }),
  ).toBeVisible();
  async function checkWidth(label: string) {
    const bounds = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(bounds.scroll, label).toBeLessThanOrEqual(bounds.client + 1);
  }
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [320, 390, 759, 760, 761, 1440, 2560]) {
      await page.setViewportSize({ width, height: width < 1000 ? 880 : 1050 });
      if (width <= 760) {
        const chooser = page.getByRole("combobox", {
          name: "Artikelbereiche",
          exact: true,
        });
        await chooser.selectOption("positions");
        await expect(
          page.getByRole("heading", { name: "Bestände", level: 2 }),
        ).toBeVisible();
        await checkWidth(`${scheme} stock positions at ${width}px`);
        await chooser.selectOption("master");
      } else {
        const rail = page.getByRole("navigation", {
          name: "Artikelbereiche",
          exact: true,
        });
        await expect(
          rail.getByRole("button", { name: "Allgemein" }),
        ).toHaveAttribute("aria-current", "true");
      }
      await expect(
        page.getByRole("heading", {
          name: "Grunddaten und Kennungen",
          level: 2,
        }),
      ).toBeVisible();
      await checkWidth(`${scheme} general at ${width}px`);
      await page.screenshot({
        path: testInfo.outputPath(`article-${scheme}-${width}.png`),
        animations: "disabled",
      });
    }
  }
});

test("validates identity, shares code and unit drafts, and finds the saved barcode", async ({
  page,
}) => {
  const { api, list } = fixture();
  await signIn(page);
  await page.goto(list);
  const suffix = Date.now();
  const sku = `IDENTITY-${suffix}`;
  const name = `Packaging fixture ${suffix}`;
  const barcode = `CARTON-${suffix}`;
  const concurrentCode = `LEGACY-${suffix}`;
  const body = `000${String(suffix).slice(-9)}`;
  const weighted = [...body]
    .reverse()
    .reduce(
      (total, digit, index) =>
        total + Number(digit) * (index % 2 === 0 ? 3 : 1),
      0,
    );
  const digit = (10 - (weighted % 10)) % 10;
  const ean = body + digit;

  await page.getByRole("button", { name: "Create item", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Create item", exact: true });
  await create.getByLabel("SKU", { exact: true }).fill(sku);
  await create.getByLabel("Name", { exact: true }).fill(name);
  await create.getByLabel("Base unit", { exact: true }).selectOption("piece");
  await create
    .getByLabel("EAN/GTIN", { exact: true })
    .fill(body + ((digit + 1) % 10));
  await create.getByRole("button", { name: "Save item", exact: true }).click();
  await expect(create.getByRole("alert")).toContainText("valid check digit");
  await create.getByLabel("EAN/GTIN", { exact: true }).fill(ean);
  const [created] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith(`${api}/articles`) &&
        response.request().method() === "POST",
    ),
    create.getByRole("button", { name: "Save item", exact: true }).click(),
  ]);
  expect(created.status()).toBe(200);
  const article = await created.json();
  expect(article).toMatchObject({ sku, baseUnitCode: "piece", ean });
  await expect(create).not.toBeVisible();

  await page.getByRole("button", { name: "Create item", exact: true }).click();
  await create
    .getByLabel("SKU", { exact: true })
    .fill(` ${sku.toLowerCase()} `);
  await create.getByLabel("Name", { exact: true }).fill("Conflicting fixture");
  await create.getByRole("button", { name: "Save item", exact: true }).click();
  await expect(create.getByRole("alert")).toContainText(
    "SKU is already assigned",
  );
  await create.getByRole("button", { name: "Cancel", exact: true }).click();

  await page.getByRole("tab", { name: "Master data", exact: true }).click();
  const quick = page.getByRole("tabpanel");
  await expect(
    quick.getByLabel("Base unit", { exact: true }),
  ).not.toBeEditable();
  await expect(
    quick.getByLabel("Item number / SKU", { exact: true }),
  ).not.toBeEditable();
  await quick.getByRole("button", { name: "Add unit", exact: true }).click();
  const row = quick.getByRole("group", { name: "Conversion 1", exact: true });
  await row.getByLabel("Unit", { exact: true }).selectOption("carton");
  await row.getByLabel("Packaging", { exact: true }).check();
  await row.getByLabel("Numerator", { exact: true }).fill("12");
  await row.getByLabel("Denominator", { exact: true }).fill("1");
  await quick
    .getByRole("button", { name: "Add identifier", exact: true })
    .click();
  const identifier = quick.getByRole("group", {
    name: "Identifier 1",
    exact: true,
  });
  await identifier
    .getByLabel("Identifier type", { exact: true })
    .selectOption("internal_barcode");
  await identifier.getByLabel("Code", { exact: true }).fill(barcode);
  await identifier
    .getByLabel("Packaging unit", { exact: true })
    .selectOption("carton");

  await page.getByRole("link", { name: "Open article details" }).click();
  const navigation = page.getByRole("navigation", {
    name: "Article sections",
    exact: true,
  });
  await navigation
    .getByRole("button", { name: "Identifiers", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Code", exact: true }),
  ).toHaveValue(barcode);
  await navigation
    .getByRole("button", { name: "Units of measure", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Numerator", exact: true }),
  ).toHaveValue("12");
  await write(page, "PATCH", `${api}/articles/${article.id}`, {
    version: article.version,
    identifiers: [{ kind: "alternate_sku", value: concurrentCode }],
  });
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByText(
      "The article changed while you were editing. Your draft is still here.",
      { exact: true },
    ),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Use the new version and keep my draft" })
    .click();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Changes saved.", { exact: true })).toBeVisible();

  const saved = await page.request.get(`${api}/articles/${article.id}`);
  expect(await saved.json()).toMatchObject({
    id: article.id,
    ean,
    baseUnitCode: "piece",
    identifiers: [
      { kind: "alternate_sku", value: concurrentCode, unitCode: null },
      { kind: "internal_barcode", value: barcode, unitCode: "carton" },
    ],
    units: [
      {
        unitCode: "carton",
        roles: ["packaging"],
        numerator: "12",
        denominator: "1",
      },
    ],
  });
  const conversion = await page.request.get(
    `${api}/articles/${article.id}/unit-conversion?from=carton&to=piece&quantity=0.25`,
  );
  expect(conversion.status()).toBe(200);
  expect(await conversion.json()).toEqual({ numerator: "3", denominator: "1" });

  await page.getByRole("link", { name: "Back to article list" }).click();
  await page
    .getByLabel("Search articles", { exact: true })
    .fill(barcode.toLowerCase());
  await expect(
    page.getByRole("button", { name: `${sku} · ${name}`, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Find exact code", exact: true })
    .click();
  await page
    .getByRole("link", { name: "Open matched item", exact: true })
    .click();
  await expect(page).toHaveURL(`${list}/articles/${article.id}`);
  await expect(page.getByRole("textbox", { name: "EAN / GTIN" })).toHaveValue(
    ean,
  );
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await page
      .getByRole("combobox", { name: "Article sections", exact: true })
      .selectOption({ label: "Units of measure" });
    await expect(
      page.getByRole("textbox", { name: "Numerator", exact: true }),
    ).toHaveValue("12");
    const pageWidth = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }));
    expect(pageWidth.document).toBeLessThanOrEqual(pageWidth.viewport + 1);
  }
});

test("manages project units from the Inventory workspace", async ({ page }) => {
  const { list } = fixture();
  await signIn(page);
  await page.goto(list);
  const code = `dozen-${Date.now()}`;
  await page.getByRole("button", { name: "Manage units", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Manage units",
    exact: true,
  });
  await dialog.getByLabel("Code", { exact: true }).fill(code);
  await dialog.getByLabel("Label", { exact: true }).fill("Synthetic dozen");
  await dialog.getByLabel("Numerator", { exact: true }).fill("12");
  await dialog.getByRole("button", { name: "Save unit", exact: true }).click();
  await expect(dialog.getByLabel("Project unit", { exact: true })).toHaveValue(
    code,
  );
  await expect(dialog.getByLabel("Label", { exact: true })).toHaveValue(
    "Synthetic dozen",
  );
  await dialog.getByLabel("Label", { exact: true }).fill("Updated dozen");
  await dialog.getByRole("button", { name: "Save unit", exact: true }).click();
  await expect(
    dialog.getByRole("option", {
      name: `Updated dozen (${code})`,
      exact: true,
    }),
  ).toBeAttached();
  await dialog
    .getByRole("button", { name: "Remove unit", exact: true })
    .click();
  const removal = page.waitForResponse(
    (response) =>
      response.url().endsWith("/units/" + code) &&
      response.request().method() === "DELETE",
  );
  await dialog
    .getByRole("button", { name: "Confirm removal", exact: true })
    .click();
  expect((await removal).status()).toBe(200);
  await expect(
    dialog.getByRole("option", {
      name: `Updated dozen (${code})`,
      exact: true,
    }),
  ).toHaveCount(0);
});
