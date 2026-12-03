import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SupplierSource } from "../../../packages/schemas/src/purchasing";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 Purchasing and Inventory fixtures",
);

test("limits a dropshipping source to approved countries and allows editing after supplier revocation", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const headers = { origin: new URL(page.url()).origin };
  const id = randomUUID().slice(0, 8);
  const supplierSku = `DROP-${id}`;

  async function write<T>(method: "post" | "put", path: string, data: object) {
    const response = await page.request[method](api + path, { headers, data });
    const output = await response.text();
    expect(response.status(), output).toBe(200);
    return JSON.parse(output) as T;
  }

  const article = await write<{ id: string }>("post", "/inventory/articles", {
    sku: supplierSku,
    name: `Synthetic dropshipping item ${id}`,
    baseUnitCode: "piece",
    location: "Dropshipping fixture bay",
    activate: true,
  });
  const supplier = await write<{ id: string; version: number }>(
    "post",
    "/purchasing/suppliers",
    { partnerName: `Synthetic dropshipping supplier ${id}` },
  );
  const base = `/purchasing/suppliers/${supplier.id}`;
  const source = await write<SupplierSource>("post", `${base}/sources`, {
    articleId: article.id,
    supplierSku,
  });
  const supplierUrl = `/p/${projectId}/purchasing?supplier=${supplier.id}&section=sources`;
  const articleUrl = `/p/${projectId}/inventory/articles/${article.id}`;
  const dialog = page.getByRole("dialog", { name: "Edit source", exact: true });
  const enabled = dialog.getByRole("checkbox", {
    name: "Enable dropshipping for this source",
    exact: true,
  });
  const restrict = dialog.getByRole("checkbox", {
    name: "Limit to selected countries",
    exact: true,
  });
  const save = dialog.getByRole("button", { name: "Save", exact: true });

  async function editSource() {
    await page
      .getByRole("button", { name: `Edit source ${supplierSku}`, exact: true })
      .click();
    await expect(dialog).toBeVisible();
  }

  async function saveSource() {
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "PATCH" &&
        response.url().endsWith(`${base}/sources/${source.id}`),
    );
    await save.click();
    return saved;
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(supplierUrl);
  await editSource();
  await expect(
    dialog.getByText(
      "Dropshipping requires an active source and approved supplier countries.",
    ),
  ).toBeVisible();
  await expect(enabled).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

  const approved = await write<{ version: number }>(
    "put",
    `${base}/dropshipping`,
    {
      version: supplier.version,
      enabled: true,
      countries: ["DE", "FR"],
    },
  );
  await editSource();
  await enabled.check();
  await restrict.check();
  await expect(save).toBeDisabled();
  const germany = dialog.getByRole("checkbox", {
    name: "Germany (DE)",
    exact: true,
  });
  await germany.check();
  const grant = await saveSource();
  expect(grant.status(), await grant.text()).toBe(200);
  expect(await grant.json()).toMatchObject({
    dropshipping: {
      enabled: true,
      countries: ["DE"],
      effectiveCountries: ["DE"],
    },
  });
  await expect(
    page.getByText("Dropshipping: DE", { exact: true }),
  ).toBeVisible();

  await page.goto(articleUrl);
  await page
    .getByRole("navigation", { name: "Article sections" })
    .getByRole("button", { name: "Supplier sources", exact: true })
    .click();
  const row = page.getByRole("listitem").filter({ hasText: supplierSku });
  await expect(
    row.getByText("Dropshipping: DE", { exact: true }),
  ).toBeVisible();
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 390) {
      await row.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath("ap02-source-dropshipping-390.png"),
      });
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(supplierUrl);
  await editSource();
  await dialog
    .getByRole("checkbox", { name: "France (FR)", exact: true })
    .check();
  await write("put", `${base}/dropshipping`, {
    version: approved.version,
    enabled: false,
    countries: [],
  });

  const rejected = await saveSource();
  expect(rejected.status()).toBe(409);
  await expect(dialog.getByRole("alert")).toContainText(
    "The supplier’s dropshipping approval is no longer active.",
  );
  await expect(
    dialog.getByRole("checkbox", { name: /^France \(FR\)/ }),
  ).toBeChecked();
  await dialog
    .getByRole("button", { name: "Revert dropshipping changes", exact: true })
    .click();
  await expect(enabled).toBeChecked();
  await dialog
    .getByRole("textbox", { name: "Supplier item name" })
    .fill("Updated display name");
  const unrelated = await saveSource();
  expect(unrelated.status(), await unrelated.text()).toBe(200);
  expect(unrelated.request().postDataJSON()).not.toHaveProperty("dropshipping");
  await expect(page.getByText(/Updated display name/)).toBeVisible();
  await expect(
    page.getByText("Dropshipping currently unavailable", { exact: true }),
  ).toBeVisible();

  await editSource();
  await enabled.uncheck();
  const disabled = await saveSource();
  expect(disabled.status(), await disabled.text()).toBe(200);
  expect(disabled.request().postDataJSON()).toMatchObject({
    dropshipping: { enabled: false, countries: [] },
  });
  expect(await disabled.json()).not.toHaveProperty("dropshipping");
  await expect(page.getByText(/Updated display name/)).toBeVisible();
  await expect(
    page.getByText("Dropshipping currently unavailable", { exact: true }),
  ).toHaveCount(0);
});
