import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import type {
  OrderDraftPricePreviewView,
  SalesOrderDraftView,
} from "../../../packages/schemas/src/sales-order-draft";
import type { SalesPriceRuleInput } from "../../../packages/schemas/src/sales-pricing";
import { body, mutate } from "./ap08-invoice-helpers";
import { openPositionDetails } from "./ap08-position-helpers";
import { chooseSalesCustomer } from "./ap08-search-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const artifacts = ".runtime/ap08-ux13-pricing";
const fixtureFile = `${artifacts}/fixture.json`;
const phase = process.env.E2E_AP08_PRICING_VISUAL;
const customerOnly = process.env.E2E_AP08_PRICING_VISUAL_CUSTOMER_ONLY === "1";
const visualWidth = process.env.E2E_AP08_PRICING_VISUAL_WIDTH;
const sizes = [
  [1366, 768],
  [1440, 900],
  [1920, 1080],
  [760, 900],
  [390, 844],
  [320, 740],
] as const;

type Article = { id: string; sku: string; name: string };
type BuyerKind = "standard" | "group" | "customer";
type Buyer = { id: string; kind: BuyerKind; name: string };
type Address = {
  street: string;
  houseNumber: string;
  postalCode: string;
  city: string;
  countryCode: string;
};

function fixture() {
  const data = JSON.parse(readFileSync(fixtureFile, "utf8")) as {
    projectId: string;
    groupId: string;
    customers: Buyer[];
    articles: [Article, Article, Article];
    billing: Address;
  };
  const api = `/api/projects/${data.projectId}`;
  const sales = `/p/${data.projectId}/sales`;
  return {
    ...data,
    api,
    drafts: `${api}/finance/sales/order-drafts`,
    pricing: `${api}/sales/pricing`,
    studio: `${api}/studio/views/sales.order.detail`,
    orders: `${sales}/orders`,
    draftUrl: (id: string) => `${sales}/record?kind=order&id=${id}`,
  };
}

test.skip(
  process.env.E2E_AP08_PRICING !== "1" ||
    !existsSync(SEED) ||
    !existsSync(fixtureFile),
  "requires the isolated Sales pricing browser fixture",
);

const editor = (page: Page) => page.getByTestId("sales-order-draft");
const customer = (draft: Locator) =>
  draft.getByRole("combobox", { name: "Customer", exact: true });
const position = (draft: Locator) =>
  draft.locator("[data-position-row]").first();
const price = (line: Locator) =>
  line.getByLabel("Net unit price", { exact: true });
const quantity = (line: Locator) =>
  line.getByLabel("Quantity", { exact: true });

async function selectArticle(line: Locator, article: Article) {
  const field = line.getByRole("combobox", {
    name: "Item or service",
    exact: true,
  });
  await field.fill(article.sku);
  await line
    .page()
    .locator(`[role="option"][data-choice-id="article:${article.id}"]`)
    .click();
  await expect(line.getByLabel("Description", { exact: true })).toHaveValue(
    article.name,
  );
}

async function selectCustomer(draft: Locator, kind: BuyerKind) {
  const buyer = fixture().customers.find((item) => item.kind === kind)!;
  await chooseSalesCustomer(customer(draft), buyer.id);
  await expect(
    draft.getByRole("combobox", { name: "Currency", exact: true }),
  ).toHaveValue("USD");
}

async function newDraft(page: Page) {
  await page.goto(fixture().orders);
  await page.getByRole("link", { name: "New order", exact: true }).click();
  const draft = editor(page);
  await expect(customer(draft)).toBeVisible();
  return draft;
}

function fixtureUuid(articleId: string, key: string) {
  const hash = createHash("sha256").update(`${articleId}:${key}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

async function publishRule(
  page: Page,
  article: Article,
  kind: BuyerKind,
  net: string,
  tiers?: { minimum: string; net: string }[],
  revision?: { ruleId: string; version: number },
) {
  const { projectId, pricing, groupId, customers } = fixture();
  const listId =
    kind === "standard" ? fixtureUuid(projectId, "standard-price-list") : null;
  if (listId) {
    await body(
      await mutate(page, `${pricing}/lists/publish`, {
        listId,
        requestId: fixtureUuid(projectId, "publish-standard-price-list"),
        code: "UX13-PRICING-USD",
        name: "UX13 browser standard prices",
        currency: "USD",
        expectedVersion: null,
        archived: false,
        standard: true,
        validFrom: "2026-01-01",
        validUntil: null,
      }),
    );
  }
  const rule = {
    ruleId: revision?.ruleId ?? fixtureUuid(article.id, kind),
    requestId: revision
      ? randomUUID()
      : fixtureUuid(article.id, `${kind}-publish`),
    expectedVersion: revision?.version ?? null,
    scope: kind === "standard" ? "list" : kind,
    articleId: article.id,
    currency: "USD",
    unitCode: "piece",
    customerId:
      kind === "customer"
        ? customers.find(({ kind }) => kind === "customer")!.id
        : null,
    groupId: kind === "group" ? groupId : null,
    listId,
    validFrom: "2026-01-01",
    validUntil: null,
    archived: false,
    priority: 0,
    value: {
      kind: "price",
      net,
      tiers,
      campaign: false,
      combinable: true,
      convert: true,
    },
  } satisfies SalesPriceRuleInput;
  const kindPath = kind === "standard" ? "rules" : "conditions";
  return body<{ ruleId: string; version: number }>(
    await mutate(page, `${pricing}/${kindPath}/publish`, rule),
  );
}

test("captures comparable order pricing at six widths in both themes", async ({
  page,
}) => {
  test.skip(
    phase !== "before" && phase !== "after",
    "opt-in visual comparison",
  );
  test.setTimeout(280_000);
  const { articles } = fixture();
  await signIn(page);
  await page.goto(fixture().orders);
  mkdirSync(`${artifacts}/browser`, { recursive: true });
  if (phase === "after") {
    await publishRule(page, articles[0], "customer", "80", [
      { minimum: "10", net: "65" },
    ]);
  }
  for (const [width, height] of sizes) {
    if (visualWidth && Number(visualWidth) !== width) continue;
    for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme });
      const draft = await newDraft(page);
      await selectCustomer(draft, "customer");
      const line = position(draft);
      await selectArticle(line, articles[0]);
      async function revealPrice(row: Locator) {
        if (width > 760) return;
        await price(row).scrollIntoViewIfNeeded();
        if (width === 320) {
          await price(row).evaluate((input) => {
            window.scrollBy(
              0,
              input.getBoundingClientRect().bottom - (window.innerHeight - 145),
            );
          });
        }
      }
      async function capture(scene: string, expectedPrice: string) {
        await expect(price(line)).toHaveValue(expectedPrice);
        await expect
          .poll(() =>
            page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          )
          .toBe(true);
        await revealPrice(line);
        await page.screenshot({
          path: `${artifacts}/browser/${phase}-${scene}-${width}x${height}-${colorScheme}.png`,
          animations: "disabled",
        });
      }
      if (phase === "after") {
        await expect(
          draft
            .getByTestId("sales-position-editor")
            .locator("[data-position-summary]")
            .getByText("Gross total", { exact: true })
            .locator("..")
            .getByText("80.00 USD", { exact: true }),
        ).toBeVisible();
        if (width >= 1366) {
          await expect(customer(draft)).toBeInViewport();
          await expect(price(line)).toBeInViewport({ ratio: 0.95 });
          await expect(
            draft.getByRole("button", { name: "Save & release", exact: true }),
          ).toBeInViewport();
        }
      }
      await capture("customer-price", phase === "after" ? "80.00" : "");
      if (customerOnly) continue;
      await quantity(line).fill("10");
      await quantity(line).press("Tab");
      if (phase === "after") {
        await expect(
          draft
            .getByTestId("sales-position-editor")
            .locator("[data-position-summary]")
            .getByText("Gross total", { exact: true })
            .locator("..")
            .getByText("650.00 USD", { exact: true }),
        ).toBeVisible();
      }
      await capture("quantity-tier", phase === "after" ? "65.00" : "");
      const missingDraft = await newDraft(page);
      await selectCustomer(missingDraft, "customer");
      const missing = position(missingDraft);
      await selectArticle(missing, articles[2]);
      await expect(price(missing)).toHaveValue("");
      await expect(
        missing.locator('[data-price-source="missing"]'),
      ).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        )
        .toBe(true);
      await revealPrice(missing);
      await page.screenshot({
        path: `${artifacts}/browser/${phase}-missing-price-${width}x${height}-${colorScheme}.png`,
        animations: "disabled",
      });
    }
  }
});

test.describe("Sales order pricing", () => {
  test.skip(
    Boolean(phase),
    "functional checks run separately from visual captures",
  );
  test.setTimeout(120_000);

  test("follows Sales precedence and inclusive tiers, then freezes the saved choice", async ({
    page,
  }) => {
    const { articles, drafts, draftUrl } = fixture();
    const [, article] = articles;
    await signIn(page);
    await page.goto(fixture().orders);
    await publishRule(page, article, "standard", "100");
    await publishRule(page, article, "group", "85");
    const tier = [{ minimum: "10", net: "65" }];
    const initialSpecial = await publishRule(
      page,
      article,
      "customer",
      "80",
      tier,
    );
    const { items } = await body<{
      items: Array<{ ruleId: string; version: number }>;
    }>(
      await page.request.get(
        `${fixture().pricing}/conditions?${new URLSearchParams({ articleId: article.id })}`,
      ),
    );
    const special = items.find(
      ({ ruleId }) => ruleId === initialSpecial.ruleId,
    )!;
    const draft = await newDraft(page);
    if (process.env.E2E_AP08_MODE === "native") {
      await expect(
        draft.getByRole("link", { name: "Edit layout", exact: true }),
      ).toHaveCount(0);
    }
    const line = position(draft);
    await selectCustomer(draft, "standard");
    await selectArticle(line, article);
    await expect(price(line)).toHaveValue("100.00");
    await selectCustomer(draft, "group");
    await expect(price(line)).toHaveValue("85.00");
    await expect(line.getByText("Group price", { exact: true })).toBeVisible();
    await selectCustomer(draft, "customer");
    await expect(price(line)).toHaveValue("80.00");
    await expect(
      line.getByText("Customer price", { exact: true }),
    ).toBeVisible();
    await quantity(line).fill("9.999999");
    await quantity(line).press("Tab");
    await expect(price(line)).toHaveValue("80.00");
    await quantity(line).fill("10");
    await quantity(line).press("Tab");
    await expect(price(line)).toHaveValue("65.00");
    await expect(line.getByText(/Customer price · from 10/)).toBeVisible();
    await quantity(line).fill("1");
    await line
      .getByRole("combobox", { name: "Sales unit", exact: true })
      .selectOption("carton");
    await expect(price(line)).toHaveValue("650.00");
    await openPositionDetails(line);
    await line.getByLabel("Tax rate (%)", { exact: true }).fill("19");
    await expect(
      draft
        .getByTestId("sales-position-editor")
        .getByText("773.50 USD", { exact: true }),
    ).toBeVisible();
    const saved = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === drafts &&
        response.request().method() === "POST",
    );
    await draft
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    const original = await body<SalesOrderDraftView>(await saved);
    expect(original.lines[0]).toMatchObject({
      articleId: article.id,
      quantity: 1,
      unitCode: "carton",
      unitNet: "650.00",
      taxBasisPoints: 1900,
      appliedPrice: { source: "price_book", scope: "customer" },
    });
    expect(
      await body(
        await page.request.get(
          `${fixture().api}/finance/sales/records/order/${original.id}`,
        ),
      ),
    ).toMatchObject({
      orderTotals: {
        net: "650.00",
        tax: "123.50",
        gross: "773.50",
        currency: "USD",
      },
    });
    const initial = await body<SalesOrderDraftView>(
      await page.request.get(`${drafts}/${original.id}`),
    );
    const revised = await publishRule(
      page,
      article,
      "customer",
      "90",
      [{ minimum: "10", net: "70" }],
      special,
    );
    try {
      await page.goto(draftUrl(original.id));
      await expect(price(position(editor(page)))).toHaveValue("650.00");
      const reloaded = await body<SalesOrderDraftView>(
        await page.request.get(`${drafts}/${original.id}`),
      );
      expect(reloaded.lines).toEqual(initial.lines);
      const frozen = position(editor(page));
      await openPositionDetails(frozen);
      await frozen
        .getByRole("button", { name: "Review current price", exact: true })
        .click();
      await expect(frozen.getByText(/700.00 USD/)).toBeVisible();
      await expect(
        frozen.getByText("Net per base unit 70.00 USD / piece", { exact: true }),
      ).toBeVisible();
      await expect(price(frozen)).toHaveValue("650.00");
      await page.goto(fixture().orders);
      const followup = await newDraft(page);
      await selectCustomer(followup, "customer");
      await selectArticle(position(followup), article);
      await expect(price(position(followup))).toHaveValue("90.00");
    } finally {
      await publishRule(page, article, "customer", "80", tier, revised);
    }
  });
});

test("requires a Sales owner review for an explicit managed price and discount", async ({
  page,
  browser,
}) => {
  test.skip(
    Boolean(phase),
    "functional checks run separately from visual captures",
  );
  const { articles, orders, drafts, draftUrl, customers, billing } = fixture();
  const [article] = articles;
  const buyer = customers.find(({ kind }) => kind === "customer")!;
  await signIn(page);
  await page.goto(orders);
  await publishRule(page, article, "customer", "80", [
    { minimum: "10", net: "65" },
  ]);
  const line = {
    id: randomUUID(),
    articleId: article.id,
    unit: "piece",
    unitCode: "piece",
    quantity: 2,
    taxBasisPoints: 1900,
    discountBasisPoints: 500,
  } as const;
  const quoteInput = {
    customerId: buyer.id,
    currency: "USD",
    lines: [{ ...line, manualUnitNet: "40.00" }],
  };
  const orderInput = {
    id: randomUUID(),
    customerId: buyer.id,
    currency: "USD",
    address: billing,
    lines: [
      {
        ...line,
        description: article.name,
        unitNet: "40.00",
        priceSource: "manual",
      },
    ],
  };
  const proposed = await body<OrderDraftPricePreviewView>(
    await mutate(page, `${drafts}/price-preview`, quoteInput),
  );
  const quote = proposed.lines[0];
  expect(quote).toMatchObject({
    status: "resolved",
    source: "manual",
    requiresOverride: true,
    unitNet: "40.00",
  });
  if (quote?.status !== "resolved")
    throw new Error("Owner did not receive a reviewable manual quote");
  const { editor: editorUser } = JSON.parse(readFileSync(SEED, "utf8")) as {
    editor: { email: string; password: string };
  };
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const editorPage = await context.newPage();
    await signIn(editorPage, editorUser);
    await editorPage.goto(orders);
    expect(
      await body(
        await mutate(editorPage, `${drafts}/price-preview`, quoteInput),
      ),
    ).toMatchObject({
      lines: [
        {
          status: "approval_required",
          reason: "ORDER_PRICE_OVERRIDE_REQUIRED",
        },
      ],
    });
    const forbidden = await mutate(editorPage, drafts, {
      ...orderInput,
      lines: [
        {
          ...orderInput.lines[0],
          pricing: {
            source: "manual",
            fingerprint: quote.fingerprint,
            overrideReason: "Synthetic reviewed browser adjustment",
          },
        },
      ],
    });
    expect(forbidden.status(), await forbidden.text()).toBe(403);
  } finally {
    await context.close();
  }
  const unreviewed = await mutate(page, drafts, orderInput);
  expect(unreviewed.status(), await unreviewed.text()).toBe(409);
  const missingReason = await mutate(page, drafts, {
    ...orderInput,
    lines: [
      {
        ...orderInput.lines[0],
        pricing: { source: "manual", fingerprint: quote.fingerprint },
      },
    ],
  });
  expect(missingReason.status(), await missingReason.text()).toBe(422);
  const draft = await newDraft(page);
  await selectCustomer(draft, "customer");
  const priced = position(draft);
  await selectArticle(priced, article);
  await expect(price(priced)).toHaveValue("80.00");
  await price(priced).fill("40.00");
  await priced.getByLabel("Discount (%)", { exact: true }).fill("5");
  await quantity(priced).fill("2");
  await openPositionDetails(priced);
  await priced.getByLabel("Tax rate (%)", { exact: true }).fill("19");
  await priced
    .getByRole("button", { name: "Review manual price", exact: true })
    .click();
  const apply = priced.getByRole("button", {
    name: "Apply reviewed manual price",
    exact: true,
  });
  await expect(apply).toBeDisabled();
  await priced
    .getByLabel("Reason for price override", { exact: true })
    .fill("Synthetic reviewed browser adjustment");
  await apply.click();
  await expect(
    draft
      .getByTestId("sales-position-editor")
      .getByText("90.44 USD", { exact: true }),
  ).toBeVisible();
  const savedResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === drafts &&
      response.request().method() === "POST",
  );
  await draft.getByRole("button", { name: "Save draft", exact: true }).click();
  const saved = await body<SalesOrderDraftView>(await savedResponse);
  expect(saved.lines[0]).toMatchObject({
    unitNet: "40.00",
    discountBasisPoints: 500,
    appliedPrice: { source: "manual", requiresOverride: true },
  });
  await page.goto(draftUrl(saved.id));
  const reloaded = editor(page);
  await expect(price(position(reloaded))).toHaveValue("40.00");
  await expect(
    position(reloaded).getByLabel("Discount (%)", { exact: true }),
  ).toHaveValue("5");
});

test("shows the native standard list and private rules in Sales price management", async ({
  page,
}) => {
  test.skip(
    Boolean(phase),
    "functional checks run separately from visual captures",
  );
  const { articles, orders, projectId } = fixture();
  const [, article] = articles;
  await signIn(page);
  await page.goto(orders);
  await publishRule(page, article, "standard", "100");
  await publishRule(page, article, "group", "85");
  await publishRule(page, article, "customer", "80", [
    { minimum: "10", net: "65" },
  ]);
  await page.goto(`/p/${projectId}/sales/pricing`);
  const list = page.getByRole("combobox", { name: "Price list", exact: true });
  await expect(
    list.getByRole("option", { name: /UX13-PRICING-USD/ }),
  ).toHaveCount(1);
  await list.selectOption(fixtureUuid(projectId, "standard-price-list"));
  await expect(
    page.getByRole("row").filter({ hasText: article.sku }),
  ).toContainText("100.000000");
  await page
    .getByRole("button", { name: "Customer conditions", exact: true })
    .click();
  const rules = page.getByRole("row").filter({ hasText: article.sku });
  await expect(rules).toHaveCount(2);
  await expect(rules.filter({ hasText: "85.000000" })).toBeVisible();
  await expect(rules.filter({ hasText: "80.000000" })).toBeVisible();
});
