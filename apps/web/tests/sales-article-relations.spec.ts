import { existsSync, readFileSync } from "node:fs";
import type { BomView } from "../../../packages/schemas/src/inventory-bundles.ts";
import type { RelationView } from "../../../packages/schemas/src/inventory-relations.ts";
import { openPositionDetails } from "./ap08-position-helpers";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs isolated synthetic Inventory, CRM and Sales modules",
);
type Article = {
  id: string;
  version: number;
  positions: Array<{ id: string }>;
};

async function write<T>(
  page: Page,
  method: "POST" | "PUT" | "PATCH",
  url: string,
  data: object,
): Promise<T> {
  const request = () =>
    page.request.fetch(url, {
      method,
      data,
      headers: { origin: new URL(page.url()).origin },
    });
  let response = await request();
  if (response.status() === 429) {
    const retrySeconds = Number(response.headers()["retry-after"]) || 11;
    await page.waitForTimeout(Math.min(60, Math.max(1, retrySeconds)) * 1000);
    response = await request();
  }
  expect(
    response.status(),
    method + " " + url + " " + (await response.text()),
  ).toBe(200);
  return response.json();
}

test("explicitly adds a related set once and reviews replacement values before revising the offer", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const api = `/api/projects/${projectId}`;
  const inventory = `${api}/inventory`;
  const suffix = Date.now().toString();
  const names = {
    customer: `Related customer ${suffix}`,
    source: `Original article ${suffix}`,
    replacement: `Weighted alternative ${suffix}`,
    bundle: `Suggested trade set ${suffix}`,
    blocked: `Blocked alternative ${suffix}`,
  };
  const warehouse = `Related stock ${suffix}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const partner = await write<{ id: string }>(
    page,
    "POST",
    `${api}/crm/counterparties`,
    { name: names.customer, roles: ["customer"] },
  );
  await write(page, "POST", `${api}/crm/clients/import`, {
    csv:
      "externalKey,company,counterpartyId,contact,email\n" +
      [
        suffix,
        names.customer,
        partner.id,
        "Synthetic contact",
        `${suffix}@example.invalid`,
      ].join(","),
    confirm: true,
  });
  const taxClass = await write<{ id: string }>(
    page,
    "POST",
    `${inventory}/tax-classes`,
    { code: `RELATED-${suffix}`, name: "Synthetic set tax class" },
  );
  const article = (code: string, name: string, extra: object = {}) =>
    write<Article>(page, "POST", `${inventory}/articles`, {
      sku: `${code}-${suffix}`,
      name,
      baseUnitCode: "piece",
      location: warehouse,
      activate: true,
      ...extra,
    });
  const source = await article("RELATED-SOURCE", names.source);
  const alternative = await article("RELATED-ALTERNATIVE", names.replacement, {
    baseUnitCode: "kg",
  });
  const newText = "Localized description from the chosen alternative";
  await write(page, "PATCH", `${inventory}/articles/${alternative.id}`, {
    version: alternative.version,
    content: [
      {
        locale: "en",
        fields: { name: names.replacement, salesDescription: newText },
      },
    ],
  });
  const blocked = await article("RELATED-BLOCKED", names.blocked, {
    master: { salesEnabled: false },
  });
  const component = await article("RELATED-COMPONENT", "Synthetic component", {
    master: { taxClassId: taxClass.id, salesEnabled: false },
  });
  const set = await article("RELATED-SET", names.bundle, {
    location: undefined,
    activate: false,
    master: { articleType: "bundle", taxClassId: taxClass.id },
  });
  const bomPath = `${inventory}/articles/${set.id}/bom`;
  const bom = await write<BomView>(page, "PUT", bomPath, {
    description: null,
    validUntil: null,
    components: [
      { articleId: component.id, quantity: "2", unitCode: "piece", note: null },
    ],
  });
  await write(page, "POST", `${bomPath}/activate`, {
    version: bom.versions[0]!.revision,
  });
  await write(page, "POST", `${inventory}/articles/${set.id}/lifecycle`, {
    target: "active",
    version: set.version,
  });
  const relationsPath = `${inventory}/articles/${source.id}/relations`;
  const relationResponse = await page.request.get(relationsPath);
  expect(relationResponse.status(), await relationResponse.text()).toBe(200);
  const relation = (await relationResponse.json()) as RelationView;
  await write(page, "PUT", relationsPath, {
    version: relation.version,
    groupVersion: relation.groupVersion,
    replaceKinds: [],
    exclusions: [],
    entries: [
      {
        kind: "accessory",
        targetId: set.id,
        active: true,
        note: "Private assembly note",
      },
      { kind: "cross_sell", targetId: set.id, active: true, note: null },
      {
        kind: "alternative",
        targetId: alternative.id,
        active: true,
        note: null,
      },
      { kind: "alternative", targetId: blocked.id, active: true, note: null },
    ],
  });

  await page.goto(`/p/${projectId}/sales?erpView=sales-operations`);
  await page.getByText("Create offer", { exact: true }).click();
  const form = page.getByRole("form", { name: "offer", exact: true });
  await form
    .getByRole("combobox", { name: "Customer", exact: true })
    .selectOption({ label: names.customer });
  await form.getByLabel("Recipient name", { exact: true }).fill(names.customer);
  await form
    .getByLabel("Billing address", { exact: true })
    .fill("1 Example Road, Test City");
  await form.getByLabel("Country code", { exact: true }).fill("DE");
  await form
    .getByRole("combobox", { name: "Document language", exact: true })
    .selectOption("en");
  const original = form.getByRole("group", { name: "Line 1", exact: true });
  await original
    .getByRole("combobox", { name: "Item or service", exact: true })
    .selectOption({
      label: `RELATED-SOURCE-${suffix} · ${names.source} · ${warehouse}`,
    });
  await openPositionDetails(original);
  await expect(
    original.getByLabel("Item name on document", { exact: true }),
  ).toHaveValue(names.source);
  await original.getByLabel("Quantity", { exact: true }).fill("2");
  await original.getByLabel("Tax rate (%)", { exact: true }).fill("19");
  await original
    .getByRole("textbox", { name: "Service / description", exact: true })
    .fill("Originally agreed description");
  await original.getByText("Related items", { exact: true }).click();
  const addSet = original.getByRole("button", {
    name: `Add ${names.bundle}`,
    exact: true,
  });
  await expect(addSet).toBeVisible();
  await expect(
    form.getByRole("group", { name: "Line 2", exact: true }),
  ).toHaveCount(0);
  await expect(form.getByText(names.blocked, { exact: true })).toHaveCount(0);
  await expect(
    form.getByText("Accessory · Additional recommendation", { exact: true }),
  ).toBeVisible();
  await expect(
    form.getByText("Private assembly note", { exact: true }),
  ).toHaveCount(0);
  await addSet.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  const setLine = form.getByRole("group", { name: "Line 2", exact: true });
  await expect(setLine).toBeVisible();
  await expect(addSet).toBeDisabled();
  await expect(
    form.getByRole("group", { name: "Line 3", exact: true }),
  ).toHaveCount(0);
  await openPositionDetails(setLine);
  await expect(
    setLine.getByRole("combobox", { name: "Bundle location", exact: true }),
  ).toHaveValue(warehouse);
  await expect(
    setLine.getByLabel("Item name on document", { exact: true }),
  ).toHaveValue(names.bundle);
  await setLine.getByLabel("Quantity", { exact: true }).fill("2");
  await setLine.getByLabel("Net unit price", { exact: true }).fill("25.00");
  await setLine.getByLabel("Tax rate (%)", { exact: true }).fill("19");
  await form.getByRole("button", { name: "Save offer", exact: true }).click();
  const customerOffer = page.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: `${names.customer} · B2B · EUR`,
      exact: true,
    }),
  });
  await expect(customerOffer).toHaveCount(1);
  await expect(
    customerOffer
      .getByRole("listitem")
      .filter({ hasText: `2 piece × ${names.bundle}` }),
  ).toBeVisible();
  await customerOffer.getByText("Edit offer draft", { exact: true }).click();
  const revision = customerOffer.getByRole("form", {
    name: "Edit offer draft",
    exact: true,
  });
  const lineToReplace = revision.getByRole("group", {
    name: "Line 1",
    exact: true,
  });
  await openPositionDetails(lineToReplace);
  await lineToReplace.getByText("Related items", { exact: true }).click();
  await lineToReplace
    .getByRole("button", {
      name: `Review replacement with ${names.replacement}`,
      exact: true,
    })
    .click();
  const comparison = revision.getByRole("region", {
    name: "Review replacement",
    exact: true,
  });
  const candidate = comparison.getByRole("group", {
    name: "Replacement line",
    exact: true,
  });
  await expect(
    comparison.getByText("Originally agreed description", { exact: true }),
  ).toBeVisible();
  await expect(comparison.getByText("2 piece", { exact: true })).toBeVisible();
  await expect(candidate.getByText("Unit · kg", { exact: true })).toBeVisible();
  await expect(candidate.getByLabel("Quantity", { exact: true })).toHaveValue(
    "",
  );
  await expect(
    candidate.getByLabel("Net unit price", { exact: true }),
  ).toHaveValue("");
  await expect(
    candidate.getByLabel("Tax rate (%)", { exact: true }),
  ).toHaveValue("");
  await expect(
    candidate.getByRole("textbox", {
      name: "Service / description",
      exact: true,
    }),
  ).toHaveValue(newText);
  const replace = candidate.getByRole("button", {
    name: "Replace line",
    exact: true,
  });
  await expect(replace).toBeDisabled();
  await candidate.getByLabel("Quantity", { exact: true }).fill("3");
  await candidate.getByLabel("Net unit price", { exact: true }).fill("99.00");
  await candidate.getByLabel("Tax rate (%)", { exact: true }).fill("7");
  for (const width of [390, 320, 760, 761]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(replace).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
  await replace.click();
  await expect(comparison).toHaveCount(0);
  await revision
    .getByRole("button", { name: "Save new offer revision", exact: true })
    .click();
  await expect(customerOffer).toHaveCount(2);
  const originalOffer = customerOffer.filter({ hasText: "Superseded" });
  await expect(
    originalOffer
      .getByRole("listitem")
      .filter({ hasText: `2 piece × ${names.source}` }),
  ).toBeVisible();
  await expect(
    originalOffer.getByText("Originally agreed description", { exact: true }),
  ).toBeVisible();
  const newOffer = customerOffer.filter({ hasText: names.replacement });
  await expect(
    newOffer
      .getByRole("listitem")
      .filter({ hasText: `3 kg × ${names.replacement}` }),
  ).toBeVisible();
  await expect(newOffer.getByText(newText, { exact: true })).toBeVisible();
  await expect(
    newOffer
      .getByRole("listitem")
      .filter({ hasText: `2 piece × ${names.bundle}` }),
  ).toBeVisible();
  const readSales = await page.request.get(`${api}/finance/sales`);
  const offers = (await readSales.json()) as {
    offers: Array<{
      revision: number;
      snapshot: { recipient: { name: string }; lines: object[] };
    }>;
  };
  const revisions = offers.offers
    .filter(({ snapshot }) => snapshot.recipient.name === names.customer)
    .sort((a, b) => a.revision - b.revision);
  expect(revisions.map(({ snapshot }) => snapshot.lines.length)).toEqual([
    2, 2,
  ]);
  expect(revisions[1]!.snapshot.lines[0]).toMatchObject({
    itemId: alternative.positions[0]!.id,
    quantity: 3,
    unitNet: "99.00",
    taxBasisPoints: 700,
  });
});
