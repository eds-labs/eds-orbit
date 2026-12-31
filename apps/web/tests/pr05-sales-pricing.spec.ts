import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  SalesPriceListInput,
  SalesPriceRuleInput,
} from "../../../packages/schemas/src/sales-pricing";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_PR05_PRICING !== "1" || !existsSync(SEED),
  "requires the isolated PR05 pricing owner fixture",
);

function waitForPost(page: Page, endpoint: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === endpoint &&
      response.request().method() === "POST",
  );
}

test("filters and freezes a central Sales selection before approving and publishing three native price revisions", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/p/${projectId}/sales/pricing`;
  const api = `/api/projects/${projectId}`;
  const pricing = `${api}/sales/pricing`;
  const root = `${pricing}/price-changes`;
  const suffix = randomUUID().slice(0, 7).toUpperCase();
  const valid = { validFrom: "2020-01-01", validUntil: null, archived: false };
  const list = {
    ...valid,
    listId: randomUUID(),
    expectedVersion: null,
    requestId: randomUUID(),
    code: `PR05-${suffix}`,
    name: `Synthetic PR05 list ${suffix}`,
    currency: "EUR",
    standard: false,
  } satisfies SalesPriceListInput;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page);
  await body(await mutate(page, pricing + "/lists/publish", list));
  const rules = [];
  for (const [index, net] of ["10.00", "20.00", "30.00", "40.00"].entries()) {
    const { id } = await body<{ id: string }>(
      await mutate(page, api + "/inventory/articles", {
        sku: `PR05-${suffix}-${index + 1}`,
        name:
          index === 3
            ? `Outside selection ${suffix}`
            : `Bulk selection ${suffix} item ${index + 1}`,
        baseUnitCode: "piece",
        activate: true,
      }),
    );
    const rule = {
      ...valid,
      ruleId: randomUUID(),
      requestId: randomUUID(),
      expectedVersion: null,
      scope: "list",
      articleId: id,
      listId: list.listId,
      unitCode: "piece",
      currency: list.currency,
      priority: 0,
      customerId: null,
      groupId: null,
      value: {
        kind: "price",
        net,
        campaign: false,
        combinable: false,
        convert: false,
      },
    } satisfies SalesPriceRuleInput;
    await body(await mutate(page, pricing + "/rules/publish", rule));
    rules.push(rule);
  }

  await page.goto(path);
  const listSearch = page.getByLabel("Find price list", { exact: true });
  await listSearch.fill(list.code);
  await expect(
    page
      .getByRole("table", { name: "Price rules" })
      .getByText(`Outside selection ${suffix}`, { exact: false }),
  ).toBeVisible();
  await page.getByText("More price filters", { exact: true }).click();
  await page
    .getByLabel("Article name or SKU", { exact: true })
    .fill(`Bulk selection ${suffix}`);
  await page
    .getByRole("button", { name: "Apply price filters", exact: true })
    .click();
  const table = page.getByRole("table", { name: "Price rules" });
  await expect(
    table.getByText(`Outside selection ${suffix}`, { exact: false }),
  ).toHaveCount(0);
  await expect(table.getByRole("checkbox")).toHaveCount(3);
  const [firstRule] = rules;
  await table
    .getByRole("checkbox", { name: `Select rule for PR05-${suffix}-1` })
    .check();
  await expect(
    page.getByText("1 rules selected", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Select filtered results", exact: true })
    .click();
  await expect(
    page.getByText("Filter selection: 3 rules", { exact: true }),
  ).toBeVisible();

  await page.getByText("Bulk changes and CSV", { exact: true }).click();
  await page
    .getByLabel("Change in basis points (1000 = +10%)", { exact: true })
    .fill("1000");
  await page
    .getByRole("button", { name: "Continue to change preview", exact: true })
    .click();
  const previewResponse = waitForPost(page, root + "/preview");
  await page
    .getByRole("button", { name: "Preview changes", exact: true })
    .click();
  const apiPreview = await previewResponse;
  expect(apiPreview.ok(), await apiPreview.text()).toBe(true);
  const preview = (await apiPreview.json()) as {
    rows: { before: string; after: string }[];
    stageable: boolean;
  };
  expect(preview.stageable).toBe(true);
  expect(
    preview.rows
      .map(({ before, after }) => [Number(before), Number(after)])
      .sort((a, b) => a[0]! - b[0]!),
  ).toEqual([
    [10, 11],
    [20, 22],
    [30, 33],
  ]);
  await expect(page.getByText(/11\.00/).first()).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("pr05-sales-bulk-1440-en-light.png"),
    scale: "css",
    animations: "disabled",
  });

  const unchanged = await body<{ items: { version: number }[] }>(
    await page.request.get(`${pricing}/rules/${firstRule!.ruleId}/history`),
  );
  expect(unchanged.items.map(({ version }) => version)).toEqual([1]);

  await page
    .getByLabel("Reason for change", { exact: true })
    .fill("PR05 synthetic bulk uplift");
  const stageResponse = waitForPost(page, root + "/stage");
  await page.getByRole("button", { name: "Stage change", exact: true }).click();
  const staged = (await (await stageResponse).json()) as {
    id: string;
    phase: string;
  };
  expect(staged.phase).toBe("pending");
  const decisionResponse = waitForPost(page, `${root}/${staged.id}/decision`);
  await page
    .getByLabel("Decision reason", { exact: true })
    .fill("Approved the reviewed percentage change");
  await page
    .getByRole("button", { name: "Approve change", exact: true })
    .click();
  expect(await (await decisionResponse).json()).toMatchObject({
    phase: "approved",
  });
  const publishedResponse = waitForPost(page, `${root}/${staged.id}/run`);
  await page
    .getByRole("button", { name: "Publish next batch", exact: true })
    .click();
  expect(await (await publishedResponse).json()).toMatchObject({
    phase: "completed",
    cursor: 3,
  });

  await page
    .getByRole("button", { name: "Back to prices", exact: true })
    .click();
  await expect(
    page.getByText(`Bulk selection ${suffix} item 1`, { exact: false }).first(),
  ).toBeVisible();
  const history = await body<{
    items: { version: number; value: { net: string } }[];
  }>(await page.request.get(`${pricing}/rules/${firstRule!.ruleId}/history`));
  expect(
    history.items.map(({ version, value: { net } }) => [version, Number(net)]),
  ).toEqual([
    [2, 11],
    [1, 10],
  ]);
  const excluded = await body<{ items: { version: number }[] }>(
    await page.request.get(`${pricing}/rules/${rules[3]!.ruleId}/history`),
  );
  expect(excluded.items.map(({ version }) => version)).toEqual([1]);

  const exported = await body<{ filename: string; csv: string }>(
    await mutate(page, pricing + "/price-change-export", {
      scope: "rules",
      listIds: [list.listId],
      selection: { ruleIds: [firstRule!.ruleId] },
    }),
  );
  expect(exported.csv).toContain(`PR05-${suffix}-1`);
  if (!(await page.getByRole("combobox", { name: "Method", exact: true }).isVisible())) {
    await page.getByText("Bulk changes and CSV", { exact: true }).click();
  }
  await page.getByRole("combobox", { name: "Method", exact: true }).selectOption("csv");
  await page.getByLabel("UTF-8 CSV", { exact: true }).setInputFiles({
    name: "broken-row.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(exported.csv + '"incomplete"\r\n', "utf8"),
  });
  await page
    .getByRole("button", { name: "Continue to change preview", exact: true })
    .click();
  const csvResponse = waitForPost(page, root + "/preview");
  await page
    .getByRole("button", { name: "Preview changes", exact: true })
    .click();
  const rejected = (await (await csvResponse).json()) as {
    errors: { row: number; code: string }[];
    stageable: boolean;
  };
  expect(rejected.stageable).toBe(false);
  expect(rejected.errors).toContainEqual({ row: 4, code: "PRICE_CSV_COLUMNS" });
  await expect(
    page
      .getByText("The columns do not match the template.", { exact: false })
      .first(),
  ).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  const germanLocale = page.getByRole("button", { name: "DE", exact: true });
  await germanLocale.click();
  await expect(germanLocale).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByText("Preise und Konditionen", { exact: true }).first(),
  ).toBeVisible();
  await page.getByText("Weitere Preisfilter", { exact: true }).click();
  await page
    .getByLabel("Artikelname oder SKU", { exact: true })
    .scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: testInfo.outputPath("pr05-sales-filters-390-de-dark.png"),
    scale: "css",
    animations: "disabled",
  });
});

test("allows a Sales editor to prepare a change while withholding the approval and publish actions", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const editorSeed =
    process.env.E2E_PR05_EDITOR_SEED ?? ".runtime/pr05/editor.json";
  test.skip(
    !existsSync(editorSeed),
    "requires the isolated PR05 Sales editor account",
  );
  const editor = JSON.parse(readFileSync(editorSeed, "utf8")) as {
    email: string;
    password: string;
  };
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const suffix = randomUUID().slice(0, 7).toUpperCase();
  const api = `/api/projects/${projectId}`;
  const pricing = `${api}/sales/pricing`;
  const root = `${pricing}/price-changes`;
  const valid = { validFrom: "2020-01-01", validUntil: null, archived: false };
  await signIn(page);
  const list = {
    ...valid,
    listId: randomUUID(),
    expectedVersion: null,
    requestId: randomUUID(),
    code: `PR05-ROLE-${suffix}`,
    name: `Synthetic role fixture ${suffix}`,
    currency: "EUR",
    standard: false,
  } satisfies SalesPriceListInput;
  await body(await mutate(page, pricing + "/lists/publish", list));
  const article = await body<{ id: string }>(
    await mutate(page, api + "/inventory/articles", {
      sku: `PR05-ROLE-${suffix}`,
      name: "Synthetic role-scoped price",
      baseUnitCode: "piece",
      activate: true,
    }),
  );
  const rule = {
    ...valid,
    ruleId: randomUUID(),
    expectedVersion: null,
    requestId: randomUUID(),
    scope: "list",
    listId: list.listId,
    articleId: article.id,
    unitCode: "piece",
    currency: list.currency,
    customerId: null,
    groupId: null,
    priority: 0,
    value: {
      kind: "price",
      net: "12.00",
      campaign: false,
      combinable: false,
      convert: false,
    },
  } satisfies SalesPriceRuleInput;
  await body(await mutate(page, pricing + "/rules/publish", rule));

  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const member = await context.newPage();
    await signIn(member, editor);
    const input = {
      kind: "bulk",
      scope: "rules",
      selection: { ruleIds: [rule.ruleId] },
      operation: { kind: "absolute", net: "13.00" },
    };
    const plan = await body<{ fingerprint: string; stageable: boolean }>(
      await mutate(member, root + "/preview", { input }),
    );
    expect(plan.stageable).toBe(true);
    const reason = `Editor prepares exact native revision ${suffix}`;
    const draft = await body<{ id: string; phase: string }>(
      await mutate(member, root + "/stage", {
        input,
        fingerprint: plan.fingerprint,
        requestId: randomUUID(),
        reason,
      }),
    );
    expect(draft.phase).toBe("pending");
    await member.goto(`/p/${projectId}/sales/pricing`);
    await member
      .getByRole("navigation", { name: "Pricing sections", exact: true })
      .getByRole("button", { name: "Price changes", exact: true })
      .click();
    await member.getByRole("button", { name: new RegExp(reason) }).click();
    await expect(
      member.getByText("Price changes", { exact: true }).last(),
    ).toBeVisible();
    await expect(member.getByText("After 13.00", { exact: true }).first()).toBeVisible();
    await expect(
      member.getByRole("button", { name: "Approve change", exact: true }),
    ).toHaveCount(0);
    await expect(
      member.getByRole("button", { name: "Publish next batch", exact: true }),
    ).toHaveCount(0);
    await expect(
      member.getByRole("button", { name: "Cost price proposals", exact: true }),
    ).toHaveCount(0);
    const denied = await mutate(member, `${root}/${draft.id}/decision`, {
      fingerprint: plan.fingerprint,
      reason: "Synthetic editor cannot approve",
      decision: "approve",
    });
    expect(denied.status()).toBe(403);
  } finally {
    await context.close();
  }
});
