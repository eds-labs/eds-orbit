import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SourcePrice } from "../../../packages/schemas/src/purchasing";
import type { ArticleCalculationView } from "../../../packages/schemas/src/sales-article-calculation";
import type {
  OrderDraftPricePreviewView,
  SalesOrderDraftView,
} from "../../../packages/schemas/src/sales-order-draft";
import type {
  SalesPriceListRevision,
  SalesPriceRuleRevision,
} from "../../../packages/schemas/src/sales-pricing";
import type {
  SalesPricingDraftRevision,
  SalesPricingDraftValue,
} from "../../../packages/schemas/src/sales-pricing-drafts";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const roleSeed = resolve(".runtime/business-sidebar-browser.json");
const localBrowserFixture =
  /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/?$/.test(
    process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:4310",
  );
test.skip(
  process.env.E2E_PR07_8 !== "1" ||
    !localBrowserFixture ||
    !existsSync(SEED) ||
    !existsSync(roleSeed),
  "requires the isolated local Business Sidebar browser fixture",
);

const sku = "TEST-PR078";
const name = "Preismanagement Testartikel";
const unit = "piece";
const taxBasisPoints = 1900;
const A = "Testlieferant A";
const B = "Testlieferant B";
const address = {
  street: "1 Teststraße",
  postalCode: "10115",
  city: "Berlin",
  countryCode: "DE",
};
const asOf = new Date().toISOString().slice(0, 10);
const interval = { validFrom: asOf, validUntil: null, archived: false };
type Id = { id: string };
type Customer = Id & { partnerId: string };

function releaseBase() {
  return { ...interval, requestId: randomUUID(), expectedVersion: null };
}

function fixture(page: Page) {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = "/api/projects/" + projectId;
  return {
    project: "/p/" + projectId,
    read<T>(route: string) {
      return page.request.get(path + route).then(body<T>);
    },
    write<T>(route: string, value: object) {
      return mutate(page, path + route, value).then(body<T>);
    },
  };
}

async function publish(form: Locator) {
  await form
    .getByRole("button", { name: "Review change", exact: true })
    .click();
  await form
    .getByRole("button", { name: "Publish price revision", exact: true })
    .click();
  await expect(
    form.getByRole("button", { name: "Discard change", exact: true }),
  ).toBeHidden();
}

async function assignSupplier(
  page: Page,
  panel: Locator,
  supplier: string,
  net: string,
  preferred: boolean,
) {
  await panel
    .getByRole("button", { name: "Add supplier", exact: true })
    .click();
  const chooser = page.getByRole("dialog", {
    name: "Add supplier",
    exact: true,
  });
  await chooser.getByLabel("Name", { exact: true }).fill(supplier);
  await chooser
    .getByRole("button", {
      name: preferred ? "Select supplier" : "Create supplier",
      exact: true,
    })
    .click();
  const source = page.getByRole("dialog", {
    name: "Add supplier source",
    exact: true,
  });
  await source
    .getByLabel("Supplier item number", { exact: true })
    .fill(preferred ? "A-PR078" : "B-PR078");
  await source.getByLabel("Net price", { exact: true }).fill(net);
  await source
    .getByRole("combobox", { name: "Currency", exact: true })
    .selectOption("EUR");
  await expect(
    source.getByRole("combobox", { name: "Purchasing unit", exact: true }),
  ).toHaveValue(unit);
  await source.getByLabel("Minimum order quantity", { exact: true }).fill("1");
  if (preferred)
    await source.getByLabel("Set as preferred source", { exact: true }).check();
  await source
    .getByLabel("Reason for change", { exact: true })
    .fill("Synthetic PR07.8 acceptance quote");
  await source
    .getByRole("button", {
      name: "Save assignment and purchase price",
      exact: true,
    })
    .click();
  await expect(source).toBeHidden();
  await expect(
    panel.getByRole("link", { name: supplier, exact: true }),
  ).toBeVisible();
}

function summary(panel: Locator, locale: "en" | "de" = "en") {
  return panel.getByRole("region", {
    name: locale === "de" ? "Preiszusammenfassung" : "Price summary",
    exact: true,
  });
}

function fact(panel: Locator, label: string) {
  return panel.locator("dl > div").filter({ hasText: label }).locator("dd");
}

test("TEST-PR078 flows from article prices and supplier quotes to native sales and purchasing documents", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { project, read, write } = fixture(page);
  const pricing = "/sales/pricing";
  const purchasing = "/purchasing";
  const pricingArticle = (id: string) => pricing + "/articles/" + id;
  const listPath = pricing + "/lists?currency=EUR";
  const standardLists = async () =>
    (await read<{ items: SalesPriceListRevision[] }>(listPath)).items.filter(
      ({ standard }) => standard,
    );
  const tax = await write<Id & { version: number }>("/inventory/tax-classes", {
    code: "PR078-VAT",
    name: "Test 19 %",
    pricePreviewTaxBasisPoints: taxBasisPoints,
  });
  await write(`/inventory/tax-classes/${tax.id}/rates`, {
    version: tax.version, countryCode: "DE", basisPoints: taxBasisPoints, effectiveFrom: asOf,
  });
  const article = await write<Id & { positions: Id[] }>("/inventory/articles", {
    sku,
    name,
    baseUnitCode: unit,
    location: "PR078 fixture stock",
    activate: true,
    master: { taxClassId: tax.id },
  });
  const position = article.positions[0]!;
  await write("/inventory/items/" + position.id + "/movements", {
    externalKey: randomUUID(),
    kind: "receipt",
    delta: 5,
    reason: "Synthetic PR078 stock for order conversion",
  });
  const dealer = await write<Id>("/sales/customer-groups", {
    code: "PR078-DEALER",
    name: "Händler",
  });
  const wholesale = await write<Id>("/sales/customer-groups", {
    code: "PR078-WHOLESALE",
    name: "Großhandel",
  });
  const dealerCustomer = await write<Customer>("/sales/customers", {
    partnerName: "PR078 Händler",
    groupId: dealer.id,
  });
  const wholesaleCustomer = await write<Customer>("/sales/customers", {
    partnerName: "PR078 Großhandel",
    groupId: wholesale.id,
  });
  const supplierA = await write<Id>(purchasing + "/suppliers", {
    partnerName: A,
  });

  await test.step("set up EUR Standard in Quick Edit and safely replay the setup", async () => {
    await page.goto(project + "/inventory?erpView=articles");
    const search = page.getByLabel("Search articles", { exact: true });
    await search.fill(sku);
    await search.press("Enter");
    await page
      .getByRole("button", { name: sku + " · " + name, exact: true })
      .click();
    const quick = page.getByRole("region", {
      name: "Article quick details",
      exact: true,
    });
    await quick.getByRole("tab", { name: "Prices", exact: true }).click();
    await quick.getByRole("combobox", { name: "Tax country", exact: true }).selectOption("DE");
    await expect(
      quick.getByRole("combobox", { name: "Price currency", exact: true }),
    ).toHaveValue("EUR");
    expect(await standardLists()).toHaveLength(0);
    const standard = quick.getByRole("form", {
      name: "Standard selling price",
      exact: true,
    });
    await standard
      .getByLabel("Standard selling price (net)", { exact: true })
      .fill("100");
    await expect(
      standard.getByLabel("Standard selling price (gross)", { exact: true }),
    ).toHaveValue("119.00");
    await standard
      .getByRole("button", { name: "Set up first standard price", exact: true })
      .click();
    expect(await standardLists()).toHaveLength(0);
    await standard
      .getByRole("button", {
        name: "Confirm default price list and review price",
        exact: true,
      })
      .click();
    await standard
      .getByRole("button", { name: "Publish price revision", exact: true })
      .click();
    await expect(fact(summary(quick), "Standard sales net")).toHaveText(
      "100.00 EUR",
    );
    await expect(fact(summary(quick), "Standard sales gross")).toHaveText(
      /119\.00 EUR/,
    );
    expect(await standardLists()).toHaveLength(1);
    const original = (await standardLists())[0]!;
    const reused = await write<{
      list: SalesPriceListRevision;
      created: boolean;
    }>(pricingArticle(article.id) + "/standard-list", {
      currency: "EUR",
      confirmed: true,
    });
    expect(reused).toMatchObject({
      created: false,
      list: { listId: original.listId },
    });
    expect(await standardLists()).toHaveLength(1);
    await expect(
      quick.getByRole("form", { name: /^(Standard selling price|Standard)$/ }),
    ).toHaveCount(1);

    const retail = quick.getByRole("form", {
      name: "Recommended retail price",
      exact: true,
    });
    await retail
      .getByLabel("Recommended retail price (net)", { exact: true })
      .fill("120");
    await publish(retail);
    await expect(
      retail.getByLabel("Recommended retail price (net)", { exact: true }),
    ).toHaveValue("120.00");
    const dealerEditor = quick.getByRole("form", {
      name: "Händler",
      exact: true,
    });
    await dealerEditor
      .getByLabel("Selling price (net)", { exact: true })
      .fill("80");
    await publish(dealerEditor);
    await assignSupplier(page, quick, A, "45", true);
    await expect(fact(summary(quick), "Preferred supplier")).toHaveText(A);
    await expect(fact(summary(quick), "Preferred purchase price")).toHaveText(
      "45.00 EUR",
    );
    await expect(fact(summary(quick), "Gross profit")).toHaveText("55.00 EUR");
    await expect(fact(summary(quick), "Margin")).toHaveText("55.00 %");
  });

  async function draft(value: SalesPricingDraftValue) {
    return write<SalesPricingDraftRevision>(pricing + "/drafts", {
      draftId: randomUUID(),
      requestId: randomUUID(),
      expectedVersion: null,
      archived: false,
      reason: "Synthetic PR07.8 condition",
      value,
    });
  }
  async function publishPricingDrafts(...drafts: SalesPricingDraftRevision[]) {
    const route = pricing + "/publications";
    const { version } = await read<{ version: number | null }>(route);
    const input = {
      expectedVersion: version,
      entries: drafts.map(({ draftId, version }) => ({
        draftId,
        expectedDraftVersion: version,
        active: true,
      })),
      reason: "Reviewed PR07.8 acceptance conditions",
    };
    const { fingerprint } = await write<{ fingerprint: string }>(
      route + "/preview",
      input,
    );
    await write(route, { ...input, requestId: randomUUID(), fingerprint });
  }

  const defaultList = (await standardLists())[0]!;
  const wholesaleList = await write<SalesPriceListRevision>(
    pricing + "/lists/publish",
    {
      ...releaseBase(),
      listId: randomUUID(),
      code: "PR078-WHOLESALE",
      name: "Großhandel-Preisliste",
      currency: "EUR",
      standard: false,
    },
  );
  await publishPricingDrafts(
    await draft({
      kind: "derivation",
      validFrom: asOf,
      validUntil: null,
      listId: wholesaleList.listId,
      referenceListId: defaultList.listId,
      adjustment: { type: "percent", basisPoints: -3000 },
    }),
  );
  await write(pricing + "/conditions/publish", {
    ...releaseBase(),
    ruleId: randomUUID(),
    scope: "group",
    currency: "EUR",
    articleId: null,
    unitCode: null,
    customerId: null,
    groupId: wholesale.id,
    listId: wholesaleList.listId,
    priority: 0,
    value: { kind: "assignment", exclusive: true },
  });

  const panel = page.getByTestId("article-pricing").filter({ visible: true });
  const articlePath =
    project +
    "/inventory/articles/" +
    article.id +
    "?articleSection=pricing-overview";
  const saleFields = {
    currency: "EUR",
    on: asOf,
    unit,
    quantity: "1",
    costBasis: "preferred",
  };
  const calculate = (partnerId?: string) =>
    write<ArticleCalculationView>(
      pricingArticle(article.id) + "/calculation/preview",
      { ...saleFields, ...(partnerId && { partnerId }) },
    );

  await test.step("check full view, change preference, restore it, and verify de/en amounts", async () => {
    await page.goto(articlePath);
    await panel
      .getByRole("combobox", { name: "Tax country", exact: true })
      .selectOption("DE");
    await panel
      .getByRole("combobox", { name: "Tax country", exact: true })
      .selectOption("DE");
    await expect(
      panel.getByRole("form", { name: /^(Standard selling price|Standard)$/ }),
    ).toHaveCount(1);
    await expect(
      panel.getByRole("form", { name: "Großhandel-Preisliste", exact: true }),
    ).toBeVisible();
    await expect(
      panel
        .getByRole("form", { name: "Großhandel", exact: true })
        .getByText(/70\.00 EUR/),
    ).toBeVisible();
    await assignSupplier(page, panel, B, "49", false);
    await expect(fact(summary(panel), "Preferred purchase price")).toHaveText(
      "45.00 EUR",
    );
    const sourcePath = purchasing + "/articles/" + article.id + "/sources";
    const sourceList = await read<{
      items: {
        supplierId: string;
        supplierName: string;
        supplierSku: string;
      }[];
    }>(sourcePath);
    expect(sourceList.items).toMatchObject([
      { supplierName: A, supplierSku: "A-PR078", supplierId: supplierA.id },
      { supplierName: B, supplierSku: "B-PR078" },
    ]);

    for (const [supplier, cost, profit] of [
      [B, "49.00", "51.00"],
      [A, "45.00", "55.00"],
    ] as const) {
      await panel
        .getByRole("button", { name: "Prefer " + supplier, exact: true })
        .click();
      await page
        .getByRole("dialog", { name: "Set preferred source" })
        .getByRole("button", { name: "Save", exact: true })
        .click();
      await expect(fact(summary(panel), "Preferred supplier")).toHaveText(
        supplier,
      );
      await expect(fact(summary(panel), "Preferred purchase price")).toHaveText(
        cost + " EUR",
      );
      await expect(fact(summary(panel), "Gross profit")).toHaveText(
        profit + " EUR",
      );
    }

    const metrics = {
      standard: await calculate(),
      dealer: await calculate(dealerCustomer.partnerId),
      wholesale: await calculate(wholesaleCustomer.partnerId),
    };
    expect(metrics.standard).toMatchObject({
      sale: {
        net: "100.00",
        gross: "119.00",
        tax: { basisPoints: taxBasisPoints },
      },
      cost: { status: "available", net: "45.000000" },
      metrics: {
        grossProfitNet: "55.00",
        marginPercent: "55.00",
        contributionNet: null,
      },
    });
    expect(metrics.dealer).toMatchObject({
      sale: { net: "80.00", gross: "95.20" },
      metrics: { grossProfitNet: "35.00" },
    });
    expect(metrics.wholesale).toMatchObject({
      sale: { net: "70.00", gross: "83.30" },
      metrics: { grossProfitNet: "25.00" },
    });
    await test.info().attach("TEST-PR078 actual calculation", {
      body: JSON.stringify(
        Object.fromEntries(
          Object.entries(metrics).map(([label, value]) => [
            label,
            { sale: value.sale, cost: value.cost, metrics: value.metrics },
          ]),
        ),
        null,
        2,
      ),
      contentType: "application/json",
    });

    await page.getByRole("button", { name: "DE", exact: true }).click();
    const de = summary(panel, "de");
    await expect(fact(de, "Standard-VK netto")).toHaveText("100,00 EUR");
    await expect(fact(de, "Standard-VK brutto")).toHaveText(/119,00 EUR/);
    await expect(fact(de, "Bevorzugter Einkaufspreis")).toHaveText("45,00 EUR");
    await expect(fact(de, "Bevorzugter Lieferant")).toHaveText(A);
    await expect(fact(de, "Rohertrag")).toHaveText("55,00 EUR");
    await expect(fact(de, "Marge")).toHaveText("55,00 %");
    await expect(panel.getByText(/Stück/).first()).toBeVisible();
    await expect(
      panel.getByRole("heading", { name: "Einkaufspreise", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expect(fact(summary(panel), "Gross profit")).toHaveText("55.00 EUR");
  });

  await test.step("use the resolved prices in a native offer, sales order draft and issued purchase order", async () => {
    const sales = "/finance/sales";
    const offerLine = {
      id: randomUUID(),
      articleId: article.id,
      unit,
      unitCode: unit,
      quantity: "1",
      taxBasisPoints,
    };
    const offerReview = (
      await write<OrderDraftPricePreviewView>(sales + "/offers/price-preview", {
        customerId: wholesaleCustomer.id,
        currency: "EUR",
        lines: [offerLine],
      })
    ).lines[0];
    expect(offerReview).toMatchObject({
      status: "resolved",
      unitNet: "70.00",
      source: "price_book",
    });
    if (offerReview?.status !== "resolved")
      throw new Error("Expected the wholesale offer price");
    const offer = await write<{ id: string; snapshot: unknown }>(
      sales + "/offers",
      {
        customerId: wholesaleCustomer.id,
        externalKey: randomUUID(),
        revision: 1,
        lifecycle: "draft",
        snapshot: {
          businessType: "B2B",
          currency: "EUR",
          destination: { kind: "delivery", country: "DE" },
          recipient: {
            name: "PR078 Großhandel",
            address: "1 Teststraße\n10115 Berlin",
            country: "DE",
          },
          lines: [
            {
              ...offerLine,
              unitNet: offerReview.unitNet,
              pricing: {
                fingerprint: offerReview.fingerprint,
                source: "price_book",
              },
            },
          ],
        },
      },
    );
    expect(offer.snapshot).toMatchObject({
      lines: [{ articleId: article.id, unitNet: "70.00" }],
    });
    await write(sales + "/offers/" + offer.id + "/release", {
      confirmed: true,
    });
    await write(sales + "/offers/" + offer.id + "/accept", { confirmed: true });
    const salesOrder = await write<{ lines: unknown[] }>(
      sales + "/offers/" + offer.id + "/order",
      {},
    );
    expect(salesOrder.lines).toMatchObject([
      { sourceOfferLineId: offerLine.id, unitNet: "70.00" },
    ]);

    const salesLine = { ...offerLine, id: randomUUID() };
    const orderDrafts = sales + "/order-drafts";
    const reviewed = (
      await write<OrderDraftPricePreviewView>(orderDrafts + "/price-preview", {
        customerId: dealerCustomer.id,
        currency: "EUR",
        lines: [salesLine],
      })
    ).lines[0];
    expect(reviewed).toMatchObject({
      status: "resolved",
      unitNet: "80.00",
      scope: "group",
    });
    if (reviewed?.status !== "resolved")
      throw new Error("Expected the dealer order price");
    const saved = await write<SalesOrderDraftView>(orderDrafts, {
      id: randomUUID(),
      customerId: dealerCustomer.id,
      currency: "EUR",
      address,
      lines: [
        {
          ...salesLine,
          description: name,
          unitNet: reviewed.unitNet,
          pricing: { fingerprint: reviewed.fingerprint },
        },
      ],
    });
    expect(saved).toMatchObject({
      amounts: { totals: { net: "80.00", tax: "15.20", gross: "95.20" } },
      lines: [
        {
          appliedPrice: {
            scope: "group",
            unitNet: "80.00",
            fingerprint: reviewed.fingerprint,
          },
        },
      ],
    });

    const { preferredSourceId, items } = await read<{
      preferredSourceId: string;
      items: (Id & { version: number })[];
    }>(purchasing + "/articles/" + article.id + "/sources");
    const source = items.find(({ id }) => id === preferredSourceId)!;
    const pricePath =
      purchasing +
      "/suppliers/" +
      supplierA.id +
      "/sources/" +
      preferredSourceId +
      "/prices/effective";
    const effective = await read<{ price: SourcePrice }>(
      pricePath + "?currency=EUR&unitCode=piece&quantity=1&asOf=" + asOf,
    );
    expect(effective.price).toMatchObject({
      net: "45.000000",
      conditions: { minOrderQuantity: "1.000000" },
    });
    const drafts = purchasing + "/order-drafts";
    const purchase = await write<{ id: string; lines: unknown[] }>(drafts, {
      requestId: randomUUID(),
      supplierId: supplierA.id,
      currency: "EUR",
      priceOn: asOf,
      language: "en",
      lines: [
        {
          sourceId: preferredSourceId,
          expectedSourceVersion: source.version,
          expectedPriceId: effective.price.id,
          unitCode: unit,
          quantity: "1",
        },
      ],
    });
    expect(purchase.lines).toMatchObject([
      { articleId: article.id, price: { net: "45.000000" } },
    ]);
    const issued = await write<{ lines: unknown[] }>(
      drafts + "/" + purchase.id + "/issue",
      {
        requestId: randomUUID(),
        shipTo: {
          name: "Synthetic PR078 consignee",
          street: address.street,
          city: address.city,
          postalCode: address.postalCode,
          country: "DE",
        },
      },
    );
    expect(issued.lines).toMatchObject([
      {
        articleId: article.id,
        orderedBaseQuantity: 1,
        price: { net: "45.000000" },
      },
    ]);
  });

  await test.step("save a change through its own revision and retain native history", async () => {
    await expect(
      panel.getByRole("form", { name: "Standard selling price", exact: true }),
    ).toBeVisible();
    const form = panel.getByRole("form", {
      name: "Standard selling price",
      exact: true,
    });
    await form
      .getByLabel("Standard selling price (net)", { exact: true })
      .fill("101.123456");
    await publish(form);
    await expect(fact(summary(panel), "Standard sales net")).toHaveText(
      "101.12 EUR",
    );
    const precise = panel.getByRole("button", { name: "More decimal places", exact: true });
    const standardNet = form.getByLabel("Standard selling price (net)", { exact: true });
    await expect(standardNet).toHaveValue("101.12");
    await precise.click();
    await expect(standardNet).toHaveValue("101.123456");
    await precise.click();
    await standardNet.fill("100");
    await expect(standardNet).toHaveValue("100");
    await publish(form);
    await expect(fact(summary(panel), "Standard sales net")).toHaveText(
      "100.00 EUR",
    );
    const { items } = await read<{ items: SalesPriceRuleRevision[] }>(
      pricing + "/rules?articleId=" + article.id + "&currency=EUR",
    );
    const standardRules = items.filter(
      ({ listId }) => listId === defaultList.listId,
    );
    expect(standardRules).toMatchObject([
      { version: 3, value: { kind: "price", net: "100.000000" } },
    ]);
    const history = await read<{ items: SalesPriceRuleRevision[] }>(
      pricing + "/rules/" + standardRules[0]!.ruleId + "/history",
    );
    expect(history.items).toMatchObject([
      { version: 3, value: { net: "100.000000" } },
      { version: 2, value: { net: "101.123456" } },
      { version: 1, value: { net: "100.000000" } },
    ]);
  });

  await test.step("resolve a separate discount matrix and let the individual customer price take priority", async () => {
    const matrixArticle = await write<Id>("/inventory/articles", {
      sku: sku + "-MATRIX",
      name: "Synthetic PR078 discount matrix article",
      baseUnitCode: unit,
      activate: true,
    });
    const buyer = await write<Customer>("/sales/customers", {
      partnerName: "Synthetic PR078 matrix buyer",
    });
    const baseRule = {
      ...releaseBase(),
      articleId: matrixArticle.id,
      unitCode: unit,
      currency: "EUR",
      priority: 0,
      ruleId: randomUUID(),
      customerId: null,
      groupId: null,
      scope: "list",
      listId: defaultList.listId,
      value: {
        kind: "price",
        net: "100",
        combinable: true,
        campaign: false,
        convert: false,
      },
    };
    await write(pricing + "/rules/publish", baseRule);
    const group = await draft({
      kind: "customerDiscountGroup",
      code: "PR078-MATRIX-CUSTOMER",
      name: "PR078 matrix customers",
    });
    const product = await draft({
      kind: "articleDiscountGroup",
      code: "PR078-MATRIX-ARTICLE",
      name: "PR078 matrix articles",
    });
    const buyerMembership = await draft({
      kind: "customerDiscountMembership",
      customerId: buyer.id,
      groupId: group.draftId,
    });
    const productMembership = await draft({
      kind: "articleDiscountMembership",
      articleId: matrixArticle.id,
      groupId: product.draftId,
    });
    const matrix = await draft({
      kind: "matrix",
      customerGroupId: group.draftId,
      articleGroupId: product.draftId,
      currency: "EUR",
      unitCode: unit,
      validFrom: asOf,
      validUntil: null,
      priority: 0,
      combinable: false,
      discount: { type: "percent", basisPoints: 1000 },
    });
    await publishPricingDrafts(
      group,
      product,
      buyerMembership,
      productMembership,
      matrix,
    );
    const resolve = () =>
      write(pricing + "/quote", {
        articleId: matrixArticle.id,
        partnerId: buyer.partnerId,
        on: asOf,
        currency: "EUR",
        quantity: "1",
      });
    expect(await resolve()).toMatchObject({
      status: "resolved",
      unitNet: "90.00",
      evidence: { matrix: { rule: { version: 1 } } },
    });
    await write(pricing + "/conditions/publish", {
      ...baseRule,
      ...releaseBase(),
      ruleId: randomUUID(),
      scope: "customer",
      listId: null,
      customerId: buyer.id,
      value: { ...baseRule.value, net: "75", combinable: false },
    });
    expect(await resolve()).toMatchObject({
      status: "resolved",
      unitNet: "75.00",
    });
    expect(await calculate()).toMatchObject({
      sale: { net: "100.00", gross: "119.00" },
      metrics: { grossProfitNet: "55.00" },
    });
  });
  await test.step("deny publication without approve permission and reject the same article in other scopes", async () => {
    const { projectId, independentProjectId, secondProjectId, viewer } =
      JSON.parse(readFileSync(roleSeed, "utf8")) as {
        projectId: string;
        independentProjectId: string;
        secondProjectId: string;
        viewer: { userId: string; email: string; password: string };
      };
    const route = pricingArticle(article.id);
    for (const foreign of [independentProjectId, secondProjectId]) {
      const result = await page.request.get(
        "/api/projects/" + foreign + route + "/overview?currency=EUR",
      );
      expect(result.status()).toBe(404);
    }
    await body(
      await mutate(
        page,
        "/api/projects/" + projectId + "/members/" + viewer.userId,
        {
          role: "viewer",
          moduleRoles: {
            inventory: "editor",
            sales: "editor",
            purchasing: "viewer",
          },
        },
        "PUT",
      ),
    );
    const context = await browser.newContext({
      baseURL: new URL(page.url()).origin,
    });
    try {
      const member = await context.newPage();
      await signIn(member, viewer);
      const source = "/api/projects/" + projectId + route;
      const overview = await body<{ standard: { unitNet: string } }>(
        await member.request.get(source + "/overview?currency=EUR"),
      );
      expect(overview.standard.unitNet).toBe("100.00");
      const denied = await mutate(member, source + "/standard-list", {
        currency: "EUR",
        confirmed: true,
      });
      expect(denied.status()).toBe(403);
      await member.goto(articlePath);
      const editor = member.getByRole("form", {
        name: "Standard selling price",
        exact: true,
      });
      await editor
        .getByLabel("Standard selling price (net)", { exact: true })
        .fill("87");
      await editor
        .getByRole("button", { name: "Review change", exact: true })
        .click();
      await expect(
        editor.getByText(/Publishing requires additional permission/),
      ).toBeVisible();
      await expect(
        editor.getByRole("button", {
          name: "Publish price revision",
          exact: true,
        }),
      ).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
