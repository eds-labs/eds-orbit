import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SourcePrice } from "../../../packages/schemas/src/purchasing";
import type { PriceListEdition } from "../../../packages/schemas/src/purchasing-price-lists";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 Purchasing and Inventory fixtures",
);

test("publishes supplier price list editions through the native price ledger", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const headers = { origin: new URL(page.url()).origin };
  const suffix = randomUUID().slice(0, 8);
  const listName = `Spring terms ${suffix}`;
  const code = `SPRING-${suffix.toUpperCase()}`;

  async function create<T>(path: string, data: object): Promise<T> {
    const response = await page.request.post(api + path, { headers, data });
    const output = await response.text();
    expect(response.status(), output).toBe(200);
    return JSON.parse(output) as T;
  }
  const supplier = await create<{ id: string }>("/purchasing/suppliers", {
    partnerName: `Edition supplier ${suffix}`,
  });
  const supplierPath = `/purchasing/suppliers/${supplier.id}`;
  async function addSource(kind: string) {
    const name = `Edition item ${kind} ${suffix}`;
    const article = await create<{ id: string }>("/inventory/articles", {
      sku: `EDITION-${kind}-${suffix}`,
      name,
      baseUnitCode: "piece",
      location: "Edition stock",
      activate: true,
    });
    const sku = `000-ED-${kind}`;
    const source = await create<{ id: string }>(`${supplierPath}/sources`, {
      articleId: article.id,
      supplierSku: sku,
    });
    return { ...source, sku, name };
  }
  const first = await addSource("A");
  const second = await addSource("B");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/p/${projectId}/purchasing?supplier=${supplier.id}`);
  await page
    .getByRole("navigation", { name: "Detail sections" })
    .getByRole("button", { name: "Price lists", exact: true })
    .click();

  const published = page.getByRole("region", { name: "Published price list" });
  async function addEntry(
    dialog: ReturnType<typeof page.getByRole>,
    source: typeof first,
  ) {
    await dialog
      .getByRole("combobox", { name: "Source to add to price list" })
      .selectOption(source.id);
    await dialog.getByRole("button", { name: "Add price list entry" }).click();
    const row = dialog.getByRole("group", {
      name: `${source.sku} · ${source.name}`,
    });
    await row
      .getByRole("combobox", { name: "Purchasing unit", exact: true })
      .selectOption("piece");
    return row;
  }

  async function publish(dialog: ReturnType<typeof page.getByRole>) {
    const response = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith(`${supplierPath}/price-lists`),
    );
    await dialog.getByRole("button", { name: "Publish", exact: true }).click();
    const result = await response;
    const output = await result.text();
    expect(result.status(), output).toBe(200);
    return JSON.parse(output) as PriceListEdition;
  }

  await page
    .getByRole("button", { name: "New price list", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Publish price list",
    exact: true,
  });
  await dialog.getByLabel("List code", { exact: true }).fill(code);
  await dialog.getByLabel("Price list name", { exact: true }).fill(listName);
  await dialog.getByLabel("Valid from", { exact: true }).fill("2026-01-03");
  await dialog.getByLabel("Valid through", { exact: true }).fill("2026-04-04");
  const firstEntry = await addEntry(dialog, first);
  await firstEntry.getByLabel("Net price", { exact: true }).fill("10");
  await firstEntry.getByText("Quantity conditions", { exact: true }).click();
  await firstEntry
    .getByRole("button", { name: "Add discount tier", exact: true })
    .click();
  await firstEntry
    .getByLabel("Discount from quantity 1", { exact: true })
    .fill("12");
  await firstEntry
    .getByLabel("Discount percentage 1", { exact: true })
    .fill("15");
  const secondEntry = await addEntry(dialog, second);
  await secondEntry.getByLabel("Net price", { exact: true }).fill("20");

  const editionOne = await publish(dialog);
  expect(editionOne).toMatchObject({
    revision: 1,
    code,
    name: listName,
    entryCount: 2,
  });
  await expect(
    published.getByRole("heading", { name: `${listName} · Edition 1` }),
  ).toBeVisible();

  async function effective(sourceId: string, day: string) {
    const response = await page.request.get(
      `${api}${supplierPath}/sources/${sourceId}/prices/effective?currency=EUR&unitCode=piece&quantity=12&asOf=${day}`,
    );
    expect(response.ok(), await response.text()).toBe(true);
    return ((await response.json()) as { price: SourcePrice }).price;
  }
  expect(await effective(first.id, "2026-01-20")).toMatchObject({
    id: editionOne.entries[0]!.price.id,
    net: "8.500000",
    appliedDiscountBasisPoints: 1500,
  });

  await published
    .getByRole("button", { name: "New edition", exact: true })
    .click();
  const revision = page.getByRole("dialog", {
    name: "Publish new edition",
    exact: true,
  });
  await revision.getByLabel("Valid from", { exact: true }).fill("2026-02-01");
  const revised = await addEntry(revision, first);
  await expect(revised.getByLabel("Net price", { exact: true })).toHaveValue(
    "10.000000",
  );
  await revised.getByLabel("Net price", { exact: true }).fill("12");
  const editionTwo = await publish(revision);
  expect(editionTwo).toMatchObject({ revision: 2, entryCount: 1 });
  await expect(
    published.getByRole("heading", { name: `${listName} · Edition 2` }),
  ).toBeVisible();
  expect(await effective(first.id, "2026-02-08")).toMatchObject({
    id: editionTwo.entries[0]!.price.id,
    net: "10.200000",
    appliedDiscountBasisPoints: 1500,
  });
  expect(await effective(second.id, "2026-02-08")).toMatchObject({
    id: editionOne.entries[1]!.price.id,
    net: "20.000000",
  });

  await page.getByRole("button", { name: "Edition 1", exact: true }).click();
  await expect(
    published.getByRole("heading", { name: `${listName} · Edition 1` }),
  ).toBeVisible();
  await expect(
    published.getByRole("link", { name: first.sku }),
  ).toHaveAttribute(
    "href",
    new RegExp(`price=${editionOne.entries[0]!.price.id}$`),
  );
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width === 1440 || width === 390)
      await page.screenshot({
        path: testInfo.outputPath(`supplier-price-list-${width}.png`),
      });
  }
});
