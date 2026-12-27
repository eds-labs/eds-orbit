import { openArticleListOption } from "./article-list-options-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { ArticleLogistics } from "../../../packages/schemas/src/inventory-article-logistics";
import type { ShippingClass } from "../../../packages/schemas/src/logistics-shipping-classes";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP04_08A !== "1" || !existsSync(SEED),
  "needs the isolated AP04.08a browser fixture",
);

async function fixture(page: Page) {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as { projectId: string };
  await signIn(page);
  const projectsApi = `/api/projects/${projectId}`;
  const base = `${projectsApi}/inventory`;
  const headers = { origin: new URL(page.url()).origin };
  const id = randomUUID().slice(0, 8).toUpperCase();
  async function mutate<T>(method: "post" | "patch", path: string, data: unknown): Promise<T> {
    const response = await page.request[method](path, { headers, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  async function openProfile(articleId: string) {
    await page.goto(`/p/${projectId}/inventory/articles/${articleId}`);
    const stockTab = page.getByRole("tab", { name: "Stock", exact: true });
    const sections = page.getByRole("combobox", { name: /^(Article sections|Layout sections)$/ });
    await expect(stockTab.or(sections).first()).toBeVisible();
    if (await sections.isVisible()) await sections.selectOption("positions");
    else await stockTab.click();
    return page.getByRole("region", { name: "Article logistics", exact: true });
  }
  return { projectId, projectsApi, base, id, mutate, openProfile };
}

test("creates a shipping class and records native article measures and packaging levels", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { projectId, projectsApi, base, id, mutate, openProfile } = await fixture(page);
  const classPath = `${projectsApi}/finance/shipping/classes`;
  await page.goto(`/p/${projectId}/logistics?view=methods`);
  await page.getByText("Shipping classes", { exact: true }).click();
  await page.getByRole("button", { name: "Create shipping class" }).click();
  const classCode = "AP04-08A-" + id;
  const className = "Synthetic standard parcel " + id;
  await page.getByRole("textbox", { name: "Code", exact: true }).fill(classCode);
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(className);
  await page.getByRole("button", { name: "Save shipping class" }).click();
  await expect(page.getByText(`${classCode} · ${className} · Standard`)).toBeVisible();
  const classList = await page.request.get(classPath);
  expect(classList.ok(), await classList.text()).toBe(true);
  const shippingClass = ((await classList.json()) as { items: ShippingClass[] }).items.find(({ code }) => code === classCode)!;

  const article = await mutate<{ id: string; version: number }>("post", `${base}/articles`, {
    sku: "AP04-08A-" + id, name: "Synthetic packed article", baseUnitCode: "piece", activate: true,
  });
  const path = `${base}/articles/${article.id}`;
  const ean = "0123456789012";
  await mutate("patch", path, {
    version: article.version,
    units: [
      { unitCode: "carton", roles: ["packaging"], numerator: "6", denominator: "1" },
      { unitCode: "pallet", roles: ["packaging"], numerator: "48", denominator: "1" },
    ],
    identifiers: [{ kind: "ean", value: ean, unitCode: "carton" }],
  });

  const profile = await openProfile(article.id);
  await expect(profile.getByText("Unknown", { exact: true })).toHaveCount(6);
  await profile.getByRole("button", { name: "Edit logistics profile" }).click();
  for (const [label, value] of [
    ["Length (mm)", "200"],
    ["Width (mm)", "100"],
    ["Height (mm)", "50"],
    ["Net weight (g)", "120"],
    ["Shipping weight (g)", "180"],
  ] as const) {
    await profile.getByRole("spinbutton", { name: label, exact: true }).fill(value);
  }
  await profile.getByRole("combobox", { name: "Shipping class" }).selectOption(shippingClass.id);
  await profile.getByRole("checkbox", { name: "Ship separately" }).check();
  await profile.getByRole("combobox", { name: "Add existing unit" }).selectOption("carton");
  await profile.getByRole("combobox", { name: "Add existing unit" }).selectOption("pallet");
  const carton = profile.getByRole("group", { name: "carton · 6 base units" });
  await expect(carton.getByText(`GTIN ${ean}`)).toBeVisible();
  await carton.getByRole("spinbutton", { name: "Length (mm)" }).fill("390");
  const pallet = profile.getByRole("group", { name: "pallet · 48 base units" });
  await pallet.getByRole("combobox", { name: "Package level" }).selectOption("pallet");
  await pallet.getByRole("combobox", { name: "Contained carton" }).selectOption("carton");
  await profile.getByRole("button", { name: "Save profile" }).click();
  await expect(profile.getByText("1,000,000 mm³", { exact: true })).toBeVisible();
  await expect(profile.getByText("Contains carton", { exact: false })).toBeVisible();
  await expect(profile.getByText(className, { exact: true })).toBeVisible();
  const lookup = await page.request.get(`${base}/articles/lookup?code=${ean}`);
  expect(lookup.ok(), await lookup.text()).toBe(true);
  expect(await lookup.json()).toMatchObject({ id: article.id, matchedUnitCode: "carton" });
  const record = await page.request.get(path + "/logistics");
  expect(record.ok(), await record.text()).toBe(true);
  expect((await record.json()) as ArticleLogistics).toMatchObject({
    netWeightGrams: 120, shippingWeightGrams: 180, volumeMm3: 1_000_000,
    shippingClassId: shippingClass.id, separatelyShipped: true,
    packages: expect.arrayContaining([
      expect.objectContaining({ unitCode: "carton", baseQuantity: 6, lengthMm: 390, widthMm: null, volumeMm3: null }),
      expect.objectContaining({ unitCode: "pallet", baseQuantity: 48, containsUnitCode: "carton" }),
    ]),
    unitOptions: expect.arrayContaining([{ unitCode: "carton", baseQuantity: 6, gtins: [ean] }]),
  });

  await page.goto(`/p/${projectId}/logistics?view=methods`);
  await page.getByText("Shipping classes", { exact: true }).click();
  await page.getByRole("button", { name: `Edit ${className}` }).click();
  await expect(page.getByRole("textbox", { name: "Code", exact: true })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Active", exact: true }).uncheck();
  await page.getByRole("button", { name: "Save shipping class" }).click();
  await expect(page.getByText(`${classCode} · ${className} · Standard · Inactive`)).toBeVisible();
  const updatedClasses = await page.request.get(classPath);
  expect(updatedClasses.ok(), await updatedClasses.text()).toBe(true);
  expect(await updatedClasses.json()).toMatchObject({
    items: expect.arrayContaining([expect.objectContaining({ id: shippingClass.id, code: classCode, active: false, version: 2 })]),
  });
});

test("inherits, overrides and restores variant logistics through the full workspace", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { base, id, mutate, openProfile } = await fixture(page);
  const taxonomy = await mutate<{ id: string }>("post", `${base}/attribute-groups`, {
    code: "LOGISTICS_" + id, name: "Synthetic logistics attributes",
  });
  const axis = await mutate<{ id: string }>("post", `${base}/attributes`, {
    groupId: taxonomy.id, code: "LOG_COLOR_" + id, name: "Synthetic color", kind: "single", variantAxis: true,
  });
  const option = await mutate<{ id: string }>("post", `${base}/attributes/${axis.id}/options`, { code: "BLUE", name: "Blue" });
  const { group } = await mutate<{ group: { id: string; version: number } }>("post", `${base}/variant-groups`, {
    code: "LOG-GROUP-" + id, name: "Synthetic logistics group", baseUnitCode: "piece", axisIds: [axis.id],
  });
  const { variants } = await mutate<{ variants: { articleId: string }[] }>("post", `${base}/variant-groups/${group.id}/apply`, {
    version: group.version, activate: true, variants: [{ sku: "LOG-BLUE-" + id, optionIds: [option.id] }],
  });
  const profile = await openProfile(variants[0]!.articleId);
  await profile.getByRole("button", { name: "Variant group logistics" }).click();
  await profile.getByRole("spinbutton", { name: "Net weight (g)" }).fill("120");
  await profile.getByRole("button", { name: "Save profile" }).click();
  await expect(profile.getByText("Logistics data inherited from the variant group.")).toBeVisible();
  await expect(profile.getByText("120 g", { exact: true })).toBeVisible();

  await profile.getByRole("button", { name: "Override inherited logistics" }).click();
  await profile.getByRole("spinbutton", { name: "Net weight (g)" }).fill("135");
  await profile.getByRole("button", { name: "Save profile" }).click();
  await expect(profile.getByText("135 g", { exact: true })).toBeVisible();
  await expect(profile.getByText("Logistics data inherited from the variant group.")).toBeHidden();

  await profile.getByRole("button", { name: "Edit logistics profile" }).click();
  await profile.getByRole("button", { name: "Restore group profile" }).click();
  await expect(profile.getByText("Logistics data inherited from the variant group.")).toBeVisible();
  await expect(profile.getByText("120 g", { exact: true })).toBeVisible();
});

test("projects logistics through Studio table columns and the read-only quick workspace", async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 1000 });
  const { projectId, base, id, mutate } = await fixture(page);
  const sku = "AP04-08A-STUDIO-" + id;
  const name = "Synthetic Studio logistics";
  const article = await mutate<{ id: string }>("post", `${base}/articles`, {
    sku, name, baseUnitCode: "piece", activate: true,
  });
  await mutate("patch", `${base}/articles/${article.id}/logistics`, {
    version: 0, netWeightGrams: 135, shippingWeightGrams: 180, lengthMm: 200,
    widthMm: 100, heightMm: 50, shippingClassId: null, separatelyShipped: false, packages: [],
  });
  await page.goto(`/p/${projectId}/inventory?erpView=articles`);
  const search = page.getByLabel("Search articles", { exact: true });
  await search.fill(sku);
  await search.press("Enter");
  await openArticleListOption(page, "Columns and sorting");
  await page.getByRole("button", { name: "Customize columns", exact: true }).click();
  const columns = page.getByRole("dialog", { name: "Customize columns" });
  await columns.getByRole("checkbox", { name: "Volume (mm³)", exact: true }).check();
  await columns.getByRole("button", { name: "Save personal changes" }).click();
  await expect(page.getByRole("columnheader", { name: "Volume (mm³)", exact: true })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: sku });
  await expect(row.getByRole("cell", { name: "1,000,000", exact: true })).toBeVisible();
  await row.getByRole("button", { name: `${sku} · ${name}`, exact: true }).click();
  await page.getByRole("tab", { name: "Stock", exact: true }).click();
  const profile = page.getByRole("region", { name: "Article logistics", exact: true });
  await expect(profile.getByText("1,000,000 mm³", { exact: true })).toBeVisible();
  await expect(profile.getByRole("button", { name: "Edit logistics profile" })).toHaveCount(0);
});
