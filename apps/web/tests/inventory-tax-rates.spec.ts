import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs an isolated Orbit shell and a synthetic Inventory project",
);

test("shows all 30 standard countries and persists a custom country rate", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/p/${projectId}/inventory/tax-rates`;
  const api = `/api/projects/${projectId}/inventory/tax-classes`;
  const code = "VAT-QA-" + Date.now();
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(path);

  await expect(
    page.getByRole("heading", { name: "Tax rates", exact: true }),
  ).toBeVisible();
  const rates = page.getByRole("table");
  await expect(rates.getByRole("row")).toHaveCount(31);
  await expect(rates.getByRole("row", { name: /DE · Germany/ })).toContainText(
    "19%",
  );
  await expect(
    rates.getByRole("row", { name: /CH · Switzerland/ }),
  ).toContainText("8.1%");

  await rates
    .getByRole("button", { name: "CH · Switzerland", exact: true })
    .click();
  const swiss = page.getByRole("dialog", { name: "CH · Switzerland" });
  const activeVersion = swiss
    .getByRole("listitem")
    .filter({ hasText: "Applied in project from" })
    .filter({ hasText: "8.1%" });
  await expect(activeVersion).toContainText("Statutory start");
  await expect(activeVersion).toContainText("Recorded on");
  await expect(activeVersion).toContainText("Source checked on");
  await expect(
    swiss.getByRole("listitem").filter({ hasText: "7.7%" }),
  ).toContainText("Ends on (exclusive)");
  await swiss.getByRole("button", { name: "Cancel", exact: true }).click();

  await page
    .getByLabel("Tax class", { exact: true })
    .selectOption({ label: "Reduced" });
  await rates
    .getByRole("button", { name: "AT · Austria", exact: true })
    .click();
  const austria = page.getByRole("dialog", { name: "AT · Austria" });
  const candidates = austria.getByLabel("Use an official rate");
  await expect(candidates.getByRole("option", { name: /^10%/ })).toHaveCount(1);
  await expect(candidates.getByRole("option", { name: /^13%/ })).toHaveCount(1);
  await expect(
    austria.getByRole("button", { name: "Save country rate" }),
  ).toBeDisabled();
  await austria.getByRole("button", { name: "Cancel", exact: true }).click();

  await page
    .getByRole("button", { name: "Create tax class", exact: true })
    .click();
  const create = page.getByRole("dialog", { name: "Create tax class" });
  await create.getByLabel("Tax class code", { exact: true }).fill(code);
  await create
    .getByLabel("Tax class name", { exact: true })
    .fill("Synthetic country rates");
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && response.url().endsWith(api),
  );
  await create
    .getByRole("button", { name: "Save tax class", exact: true })
    .click();
  const response = await created;
  expect(response.status()).toBe(200);
  const { id } = (await response.json()) as { id: string };

  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("button", { name: "Add country rate", exact: true })
    .click();
  const editor = page.getByRole("dialog", { name: "Add country rate" });
  await editor.getByLabel("Country", { exact: true }).selectOption("DE");
  await editor.getByLabel("Tax rate (%)", { exact: true }).fill("6,75");
  await editor.getByLabel("Effective from", { exact: true }).fill("2020-01-01");
  await editor
    .getByRole("button", { name: "Save country rate", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Country rate saved." }),
  ).toBeVisible();
  await expect(rates.getByRole("row", { name: /DE · Germany/ })).toContainText(
    "6.75%",
  );

  await page.goto(path + "?taxClass=" + id);
  await expect(rates.getByRole("row", { name: /DE · Germany/ })).toContainText(
    "6.75%",
  );
  for (const width of [320, 390, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  const inventory = `/p/${projectId}/inventory`;
  await page.goto(inventory);
  await page.getByRole("button", { name: "Create item", exact: true }).click();
  const articleDialog = page.getByRole("dialog", {
    name: "Create item",
    exact: true,
  });
  await articleDialog.getByLabel("SKU", { exact: true }).fill(code);
  await articleDialog
    .getByLabel("Name", { exact: true })
    .fill("Synthetic tax article");
  const articleApi = `/api/projects/${projectId}/inventory/articles`;
  const articleCreated = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(articleApi),
  );
  await articleDialog
    .getByRole("button", { name: "Save item", exact: true })
    .click();
  const articleResponse = await articleCreated;
  expect(articleResponse.status()).toBe(200);
  const { id: articleId } = (await articleResponse.json()) as { id: string };
  await expect(
    page.getByRole("tab", { name: "Master data", exact: true }),
  ).toBeVisible();
  const commercial = page.getByRole("tab", {
    name: "Commercial data",
    exact: true,
  });
  const tab = (await commercial.count()) ? "Commercial data" : "Master data";
  await page.getByRole("tab", { name: tab, exact: true }).click();
  const quick = page.getByRole("tabpanel", { name: tab, exact: true });
  await quick.getByLabel("Tax class", { exact: true }).selectOption(id);
  await expect(
    quick.getByRole("link", { name: "Open tax rate management" }),
  ).toHaveAttribute("href", path + "?erpView=tax-rates&taxClass=" + id);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Changes saved.", { exact: true })).toBeVisible();
  const persisted = await page.request.get(articleApi + "/" + articleId);
  expect(persisted.ok()).toBe(true);
  expect((await persisted.json()).master.taxClassId).toBe(id);
});
