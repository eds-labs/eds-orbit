import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  ArticleSourcingPage,
  SupplierSource,
} from "../../../packages/schemas/src/purchasing";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner fixture and article sourcing",
);

test("shares sources between the article and supplier workspaces and respects module access", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const api = `/api/projects/${projectId}`;
  const purchasing = `${api}/purchasing`;
  const suffix = randomUUID().slice(0, 8);
  const articleName = `Source test carton ${suffix}`;
  const firstName = `First supplier ${suffix}`;
  const secondName = `Second supplier ${suffix}`;

  async function create<T>(path: string, data: object): Promise<T> {
    const response = await page.request.post(api + path, { headers, data });
    const output = await response.text();
    expect(response.status(), output).toBe(200);
    return JSON.parse(output) as T;
  }

  const article = await create<{ id: string }>("/inventory/articles", {
    sku: `SOURCE-${suffix}`,
    name: articleName,
    baseUnitCode: "piece",
    location: "Sourcing test warehouse",
    activate: true,
  });
  const supplierA = await create<{ id: string }>("/purchasing/suppliers", {
    partnerName: firstName,
    defaultLeadTimeDays: 8,
  });
  const supplierB = await create<{ id: string }>("/purchasing/suppliers", {
    partnerName: secondName,
    defaultLeadTimeDays: 6,
  });
  const aSources = `/purchasing/suppliers/${supplierA.id}/sources`;
  const bSources = `/purchasing/suppliers/${supplierB.id}/sources`;
  const productUrl = "https://example.invalid/supplier-item";
  const first = await create<SupplierSource>(aSources, {
    articleId: article.id,
    supplierSku: "000-A/01",
    supplierLabel: "First vendor reference",
    leadTimeDays: 0,
    productUrl,
  });
  const second = await create<SupplierSource>(bSources, {
    articleId: article.id,
    supplierSku: "000-A/02",
    supplierLabel: "Second vendor reference",
  });
  const sourceUrl = `${purchasing}/articles/${article.id}/sources`;
  const articleUrl = `/p/${projectId}/inventory/articles/${article.id}`;
  async function sources(): Promise<ArticleSourcingPage> {
    const response = await page.request.get(sourceUrl);
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }

  await page.goto(articleUrl);
  const rail = page.getByRole("navigation", { name: "Article sections" });
  await rail
    .getByRole("button", { name: "Supplier sources", exact: true })
    .click();
  const panel = page.getByRole("region", { name: "Supplier sources" });
  const firstRow = panel.getByRole("listitem").filter({ hasText: firstName });
  const secondRow = panel.getByRole("listitem").filter({ hasText: secondName });
  await expect(
    firstRow.getByText("000-A/01 · First vendor reference"),
  ).toBeVisible();
  await expect(firstRow.getByText("Lead time: 0 calendar days")).toBeVisible();
  await expect(
    secondRow.getByText("Lead time: 6 calendar days · Supplier default"),
  ).toBeVisible();
  await expect(
    firstRow.getByRole("link", { name: "Supplier product page" }),
  ).toHaveAttribute("href", productUrl);

  async function prefer(name: string) {
    await panel.getByRole("button", { name: `Prefer ${name}` }).click();
    const modal = page.getByRole("dialog", { name: "Set preferred source" });
    if (name === secondName)
      await expect(
        modal.getByText("The current preferred source will be replaced."),
      ).toBeVisible();
    await modal.getByRole("button", { name: "Save", exact: true }).click();
    await expect(modal).toBeHidden();
  }
  await prefer(firstName);
  await expect(firstRow.getByText("Preferred", { exact: true })).toBeVisible();
  await prefer(secondName);
  await expect(secondRow.getByText("Preferred", { exact: true })).toBeVisible();
  await expect(firstRow.getByText("Preferred", { exact: true })).toHaveCount(0);
  expect((await sources()).preferredSourceId).toBe(second.id);

  await firstRow.getByRole("link", { name: firstName, exact: true }).click();
  await expect(
    page.getByRole("link", { name: articleName, exact: true }),
  ).toHaveAttribute("href", articleUrl);
  await page.getByRole("button", { name: "Edit source 000-A/01" }).click();
  const editor = page.getByRole("dialog", { name: "Edit source" });
  await expect(editor.getByLabel("Lead time in calendar days")).toHaveValue(
    "0",
  );
  await editor.getByLabel("Lead time in calendar days").fill("3");
  await editor.getByLabel("Product link").fill("");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(page.getByText("Lead time: 3 calendar days")).toBeVisible();
  expect(
    (await sources()).items.find(({ id }) => id === first.id),
  ).toMatchObject({
    leadTimeDays: 3,
    productUrl: null,
  });

  await page.setViewportSize({ width: 390, height: 900 });
  await page.getByRole("link", { name: articleName, exact: true }).click();
  await page.getByRole("combobox", { name: "Article sections" }).selectOption("sources");
  await expect(firstRow.getByText("Lead time: 3 calendar days")).toBeVisible();
  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(panel).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("article-sources-mobile.png"),
      });
  }
  await page.screenshot({
    path: testInfo.outputPath("article-sources-desktop.png"),
  });

  const toggle = `${api}/modules/purchasing`;
  try {
    const result = await page.request.put(toggle, {
      headers,
      data: { enabled: false },
    });
    expect(result.ok(), await result.text()).toBe(true);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: articleName, exact: true }),
    ).toBeVisible();
    await expect(
      rail.getByRole("button", { name: "Supplier sources" }),
    ).toHaveCount(0);
    expect((await page.request.get(sourceUrl)).status()).toBe(404);
  } finally {
    const result = await page.request.put(toggle, {
      headers,
      data: { enabled: true },
    });
    expect(result.ok(), await result.text()).toBe(true);
  }
});
