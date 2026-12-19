import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesPriceListInput } from "../../../packages/schemas/src/sales-pricing";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_PR04_VARIANTS !== "1" || !existsSync(SEED),
  "requires isolated PR04 browser fixtures",
);

test("publishes, overrides, restores and excludes a variant group price in the native article", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const ap = `/api/projects/${projectId}`;
  const inv = `${ap}/inventory`;
  const pricing = `${ap}/sales/pricing`;
  const suffix = randomUUID().slice(0, 7).toUpperCase();
  const day = new Date().toISOString().slice(0, 10);
  const send = async <T>(path: string, value: object) =>
    body<T>(await mutate(page, path, value));
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const attributes = await send<{ id: string }>(`${inv}/attribute-groups`, {
    code: `PR04-ATTR-${suffix}`,
    name: `Variant test attributes ${suffix}`,
  });
  const axis = await send<{ id: string }>(`${inv}/attributes`, {
    code: `PR04-AXIS-${suffix}`,
    name: `Variant test axis ${suffix}`,
    groupId: attributes.id,
    kind: "single",
    variantAxis: true,
  });
  const option = await send<{ id: string }>(
    `${inv}/attributes/${axis.id}/options`,
    {
      code: "SAMPLE",
      name: "Synthetic option",
    },
  );
  const { group } = await send<{ group: { id: string; version: number } }>(
    `${inv}/variant-groups`,
    {
      code: `PR04-GROUP-${suffix}`,
      name: `Synthetic variant group ${suffix}`,
      baseUnitCode: "piece",
      axisIds: [axis.id],
    },
  );
  const { variants } = await send<{ variants: { articleId: string }[] }>(
    `${inv}/variant-groups/${group.id}/apply`,
    {
      version: group.version,
      activate: true,
      variants: [{ sku: `PR04-ITEM-${suffix}`, optionIds: [option.id] }],
    },
  );
  const articleId = variants[0]!.articleId;
  const list: SalesPriceListInput = {
    listId: randomUUID(),
    expectedVersion: null,
    requestId: randomUUID(),
    validFrom: day,
    validUntil: null,
    archived: false,
    standard: false,
    code: `PR04-VAR-${suffix}`,
    name: `Synthetic variant price list ${suffix}`,
    currency: "EUR",
  };
  await send(`${pricing}/lists/publish`, list);
  await page.goto(`/p/${projectId}/inventory/articles/${articleId}`);
  const rail = page.getByRole("navigation", { name: /^(Layout|Article) sections$/ });
  await expect(rail).toBeVisible();
  const pricingGroup = rail.locator("summary").filter({ hasText: "Prices and calculation" });
  if (await pricingGroup.isVisible()) await pricingGroup.click();
  await rail.getByRole("button", { name: /^Sales prices$|^Sales price lists and tiers$/ }).click();
  await page.getByText("Advanced price rules and tiers", { exact: true }).click();
  const panel = page.getByRole("region", {
    name: "Variant pricing",
    exact: true,
  });
  await expect(panel).toBeVisible();
  await panel
    .getByLabel("Find variant price list", { exact: true })
    .fill(list.code);
  await expect(
    panel.getByRole("combobox", { name: "Variant price list", exact: true }),
  ).toHaveValue(list.listId);

  async function publishPrice(button: string, net: string) {
    await panel.getByRole("button", { name: button, exact: true }).click();
    const modal = page.getByRole("dialog", {
      name: "Create price rule",
      exact: true,
    });
    await modal.getByLabel("Net unit price", { exact: true }).fill(net);
    await modal
      .getByRole("button", { name: "Review change", exact: true })
      .click();
    await modal
      .getByRole("button", { name: "Publish revision", exact: true })
      .click();
    await expect(modal).toBeHidden();
  }
  async function change(mode: string) {
    await panel
      .getByRole("button", { name: "Change inheritance", exact: true })
      .click();
    const modal = page.getByRole("dialog", {
      name: "Variant price inheritance",
      exact: true,
    });
    await modal
      .getByRole("combobox", { name: "Price source", exact: true })
      .selectOption(mode);
    await modal
      .getByLabel("Publication reason", { exact: true })
      .fill(`Synthetic review of ${mode}`);
    await modal
      .getByRole("button", {
        name: "Publish variant pricing rule",
        exact: true,
      })
      .click();
    await expect(modal).toBeHidden();
  }
  async function priced(expected: Record<string, unknown>) {
    await expect
      .poll(
        async () => {
          const pageSize = 20;
          for (let page = 1; page <= 1_000; page++) {
            const result = await send<{
              items: { list: { listId: string }; quote: unknown }[];
              total: number;
            }>(`${pricing}/articles/${articleId}/lists`, {
              currency: "EUR", on: day, unit: "piece", quantity: "1", page, pageSize,
            });
            const matching = result.items.find((row) => row.list.listId === list.listId);
            if (matching || page * pageSize >= result.total) return matching?.quote;
          }
        },
        { timeout: 15_000 },
      )
      .toMatchObject(expected);
  }

  await publishPrice("Create group price", "100");
  await change("inherit");
  await priced({ status: "resolved", unitNet: "100.00" });
  await panel
    .locator("p")
    .filter({ hasText: "Inherit from variant group" })
    .evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.screenshot({
    path: testInfo.outputPath("pr04-variant-inherited-1440.png"),
    animations: "disabled",
    scale: "css",
  });

  await publishPrice("Create variant value", "80");
  await change("override");
  await priced({ status: "resolved", unitNet: "80.00" });
  await change("reset");
  await priced({ status: "resolved", unitNet: "100.00" });

  await page.setViewportSize({ width: 390, height: 844 });
  await change("exclude");
  await priced({
    status: "unresolved",
    reason: "SALES_VARIANT_PRICE_EXCLUDED",
  });
  await panel
    .locator("p")
    .filter({ hasText: "Exclude value" })
    .evaluate((element) => element.scrollIntoView({ block: "center" }));
  const panelWidths = await panel.evaluate((element) => ({
    layout: element.clientWidth,
    content: element.scrollWidth,
    overflow: Array.from(element.querySelectorAll("*"))
      .filter((child) => child.scrollWidth > child.clientWidth + 1)
      .map((child) => [child.tagName, child.clientWidth, child.scrollWidth]),
  }));
  expect(panelWidths.content, JSON.stringify(panelWidths)).toBeLessThanOrEqual(
    panelWidths.layout,
  );
  await page.screenshot({
    path: testInfo.outputPath("pr04-variant-excluded-390.png"),
    animations: "disabled",
    scale: "css",
  });
});
