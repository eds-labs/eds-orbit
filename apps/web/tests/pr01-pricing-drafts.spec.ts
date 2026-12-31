import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  SalesPriceListInput,
  SalesPriceRuleInput,
} from "../../../packages/schemas/src/sales-pricing";
import type { SalesPricingDraftRevision } from "../../../packages/schemas/src/sales-pricing-drafts";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const validity = { validFrom: "2020-01-01", validUntil: null, archived: false };
test.skip(
  process.env.E2E_PR01_PRICING !== "1" || !existsSync(SEED),
  "requires isolated PR01 browser fixtures",
);

const field = (root: Locator | Page, name: string) =>
  root.getByLabel(name, { exact: true });
const button = (root: Locator | Page, name: string) =>
  root.getByRole("button", { name, exact: true });
const choice = (root: Locator | Page, name: string) =>
  root.getByRole("combobox", { name, exact: true });

async function save(
  page: Page,
  dialog: Locator,
  reason: string,
  expected = 200,
) {
  await field(dialog, "Reason for change").fill(reason);
  const saved = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith("/sales/pricing/drafts") &&
      response.request().method() === "POST",
  );
  await button(dialog, "Save draft").click();
  const response = await saved;
  expect(response.status(), await response.text()).toBe(expected);
  if (expected !== 200) return null;
  await expect(dialog).toBeHidden();
  return (await response.json()) as SalesPricingDraftRevision;
}

async function open(page: Page, name: string) {
  await button(page, name).click();
  return page.getByRole("dialog", { name, exact: true });
}

async function capture(page: Page, name: string, dialog?: Locator) {
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  if (dialog)
    await expect
      .poll(() =>
        dialog.evaluate(
          (node) =>
            node.scrollWidth <= node.clientWidth + 1 &&
            node.getBoundingClientRect().width <= innerWidth,
        ),
      )
      .toBe(true);
  await page.screenshot({
    path: `.runtime/pr01-browser/${name}.png`,
    animations: "disabled",
  });
}

test("edits draft Sales formulas, memberships and matrix with preview, conflicts and history", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const api = `/api/projects/${projectId}`;
  const pricing = `${api}/sales/pricing`;
  const url = `/p/${projectId}/sales/pricing`;
  const suffix = randomUUID().slice(0, 8).toUpperCase();
  const sku = `PR01-${suffix}`;
  const articleName = `Camera ${suffix}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page);
  const { id: articleId } = await body<{ id: string }>(
    await mutate(page, `${api}/inventory/articles`, {
      sku,
      name: articleName,
      baseUnitCode: "piece",
      location: "PR01 warehouse",
      activate: true,
    }),
  );
  async function createList(code: string, name: string) {
    const input = {
      ...validity,
      listId: randomUUID(),
      expectedVersion: null,
      requestId: randomUUID(),
      code: `${code}-${suffix}`,
      name,
      currency: "EUR",
      standard: false,
    } satisfies SalesPriceListInput;
    await body(await mutate(page, `${pricing}/lists/publish`, input));
    return input;
  }
  const reference = await createList("BASE", "PR01 Reference");
  const target = await createList("PARTNER", "PR01 Partner");
  await body(
    await mutate(page, `${pricing}/rules/publish`, {
      ...validity,
      ruleId: randomUUID(),
      requestId: randomUUID(),
      expectedVersion: null,
      scope: "list",
      currency: "EUR",
      articleId,
      unitCode: "piece",
      customerId: null,
      groupId: null,
      listId: reference.listId,
      priority: 0,
      value: {
        kind: "price",
        net: "100",
        combinable: true,
        campaign: false,
        convert: false,
      },
    } satisfies SalesPriceRuleInput),
  );

  await page.goto(url);
  await field(page, "Find price list").fill(target.code);
  await choice(page, "Sort price lists").selectOption("name:desc");
  await choice(page, "Price list").selectOption(target.listId);
  async function formulaDialog(percent: string) {
    const dialog = await open(page, "Create list formula");
    await field(dialog, "Search reference price list").fill(reference.code);
    await choice(dialog, "Reference price list").selectOption(reference.listId);
    await field(dialog, "Percentage (%)").fill(percent);
    return dialog;
  }
  const formula = await formulaDialog("-15");
  await field(formula, "Search preview article").fill(sku);
  await choice(formula, "Preview article").selectOption(articleId);
  await button(formula, "Calculate price").click();
  await expect(
    formula.getByText("85.00 EUR / piece", { exact: true }),
  ).toBeVisible();
  await expect(
    formula.getByText("Derived price", { exact: false }),
  ).toBeVisible();
  await capture(page, "formula-1440-en-light", formula);
  const savedFormula = await save(page, formula, "First partner formula");
  expect(savedFormula?.version).toBe(1);

  const formulas = page.getByRole("region", { name: "List formulas" });
  await expect(
    formulas.getByText(reference.name, { exact: false }),
  ).toBeVisible();
  const overlap = await formulaDialog("-10");
  await save(page, overlap, "Conflicting partner formula", 409);
  await expect(overlap.getByRole("alert")).toContainText("overlaps");
  await page.keyboard.press("Escape");
  await expect(overlap).toBeHidden();
  await expect(button(formulas, "Create list formula")).toBeFocused();

  const nav = button(page, "Discount groups and matrix");
  await nav.focus();
  await nav.press("Enter");
  const section = choice(page, "Rule section");
  async function createGroup(name: string, code: string, title: string) {
    const dialog = await open(page, name);
    await field(dialog, "Code").fill(code);
    await field(dialog, "Name").fill(title);
    const group = await save(page, dialog, "Synthetic discount group");
    return group!.draftId;
  }
  const customerCode = `PREMIUM-${suffix}`;
  const articleCode = `ACCESSORY-${suffix}`;
  const customerGroupId = await createGroup(
    "Create customer discount group",
    customerCode,
    `Premium ${suffix}`,
  );
  await section.selectOption("articleDiscountGroup");
  const articleGroupId = await createGroup(
    "Create article discount group",
    articleCode,
    `Accessories ${suffix}`,
  );
  await section.selectOption("articleDiscountMembership");
  const membership = await open(page, "Create article discount assignment");
  await field(membership, "Search article / variant").fill(sku);
  await choice(membership, "Article / variant").selectOption(articleId);
  await field(membership, "Search article discount group").fill(articleCode);
  await choice(membership, "Article discount group").selectOption(
    articleGroupId,
  );
  await save(page, membership, "Synthetic article membership");
  await expect(page.getByText(articleName, { exact: false })).toBeVisible();

  await section.selectOption("matrix");
  const matrix = await open(page, "Create matrix rule");
  await field(matrix, "Search customer discount group").fill(customerCode);
  await choice(matrix, "Customer discount group").selectOption(customerGroupId);
  await field(matrix, "Search article discount group").fill(articleCode);
  await choice(matrix, "Article discount group").selectOption(articleGroupId);
  await field(matrix, "Sales unit").fill("piece");
  await field(matrix, "Percentage (%)").fill("5");
  await field(matrix, "Base net price per unit").fill("75");
  const preview = button(matrix, "Calculate price");
  await preview.click();
  await expect(
    matrix.getByText("71.25 EUR / piece", { exact: true }),
  ).toBeVisible();
  await field(matrix, "Base price allows discounts").uncheck();
  await preview.click();
  await expect(
    matrix.getByText("75.00 EUR / piece", { exact: true }),
  ).toBeVisible();
  await field(matrix, "Base price allows discounts").check();
  await choice(matrix, "Individual discount for preview").selectOption(
    "percent",
  );
  await field(matrix, "Individual discount amount").fill("0");
  await preview.click();
  await expect(
    matrix.getByText("75.00 EUR / piece", { exact: true }),
  ).toBeVisible();
  await capture(page, "matrix-1440-en-light", matrix);
  const savedMatrix = await save(page, matrix, "Five percent for accessories");

  const row = page
    .getByRole("listitem")
    .filter({ hasText: `Accessories ${suffix}` });
  await expect(row.getByText("5 %", { exact: false })).toBeVisible();
  await button(row, "Edit draft").click();
  const editor = page.getByRole("dialog", { name: "Edit matrix rule" });
  await field(editor, "Percentage (%)").fill("0");
  const revised = await save(page, editor, "Explicit zero percent");
  expect(revised).toMatchObject({
    draftId: savedMatrix?.draftId,
    version: 2,
    value: { discount: { type: "percent", basisPoints: 0 } },
  });
  await expect(row.getByText("Revision 2")).toBeVisible();
  await button(row, "Draft history").click();
  const history = page.getByRole("dialog", { name: "Draft history" });
  await expect(history.getByText("Five percent for accessories")).toBeVisible();
  await expect(history.getByText("Explicit zero percent")).toBeVisible();
  await expect(history.getByText("0 %", { exact: false })).toBeVisible();
  await expect(history.getByText("5 %", { exact: false })).toBeVisible();
  await capture(page, "matrix-history-1440-en-light", history);
  await button(history, "Close").click();
  await capture(page, "matrix-list-1440-en-light");

  await page.goto(url);
  const germanLocale = page.getByRole("button", { name: "DE", exact: true });
  await germanLocale.click();
  await expect(germanLocale).toHaveAttribute("aria-pressed", "true");
  await button(page, "Rabattgruppen und Matrix").click();
  await choice(page, "Regelbereich").selectOption("matrix");
  await button(row, "Entwurf bearbeiten").click();
  const german = page.getByRole("dialog", { name: "Matrixregel bearbeiten" });
  await expect(field(german, "Prozentsatz (%)")).toHaveValue("0");
  for (const [width, height] of [
    [760, 900],
    [390, 844],
    [320, 740],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: "dark" });
    await capture(page, `matrix-${width}-de-dark`, german);
  }
  await button(german, "Schließen").click();
});
