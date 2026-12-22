import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import {
  salesOrderDraftStandardLayout,
  salesOrderDraftStudioFieldIds,
} from "../../../packages/studio/src/sales-order-record";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { body, mutate } from "./ap08-invoice-helpers";
import { closeDraftBillingAddress, revealDraftBillingAddress } from "./ap08-order-workspace-helpers";
import { openPositionDetails } from "./ap08-position-helpers";
import { chooseSalesCustomer } from "./ap08-search-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const phase = process.env.E2E_AP08_TERMS_VISUAL;
const recordedOnly = process.env.E2E_AP08_TERMS_VISUAL_RECORD_ONLY === "1";
const mode = process.env.E2E_AP08_MODE;
const artifacts = ".runtime/ap08-ux13";
const visualRecordPath = `${artifacts}/visual-record.json`;

type Address = {
  street: string;
  houseNumber: string;
  postalCode: string;
  city: string;
  countryCode: string;
};
type Buyer = { id: string; email: string; password: string };

function fixture() {
  const seed = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    positionProjectId: string;
    siblingProjectId: string;
    terms?: {
      name: string;
      customerId: string;
      billing: Address;
      shipping: Address;
      methodId: string;
      termId: string;
      noPrice: { id: string; sku: string; name: string };
    };
    positions: { customerId: string };
    viewer?: Buyer;
  };
  const base = `/api/projects/${seed.positionProjectId}/finance/sales`;
  const sales = `/p/${seed.positionProjectId}/sales`;
  return {
    ...seed,
    base,
    drafts: `${base}/order-drafts`,
    sales,
    orders: `${sales}/orders`,
    studio: `/api/projects/${seed.positionProjectId}/studio/views/sales.order.detail`,
  };
}

test.skip(
  !mode || !existsSync(SEED) || !fixture().terms,
  "requires AP08 terms fixture",
);

const editor = (page: Page) => page.getByTestId("sales-order-draft");
const customer = (draft: Locator) =>
  draft.getByRole("combobox", { name: "Customer", exact: true });
const currency = (draft: Locator) =>
  draft.getByRole("combobox", { name: "Currency", exact: true });
const row = (draft: Locator) => draft.locator("[data-position-row]").first();
const price = (line: Locator) =>
  line.getByLabel("Net unit price", { exact: true });

async function selectArticle(
  line: Locator,
  article: { id: string; sku: string; name: string },
) {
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

async function newDraft(page: Page) {
  await page.goto(fixture().orders);
  await page.getByRole("link", { name: "New order", exact: true }).click();
  const draft = editor(page);
  await expect(customer(draft)).toBeVisible();
  return draft;
}

function draftURL(id: string) {
  return `${fixture().sales}/record?kind=order&id=${id}`;
}

async function createRecordedDraft(page: Page) {
  const { drafts, terms } = fixture();
  const fixtureTerms = terms!;
  return body<SalesOrderDraftView>(
    await mutate(page, drafts, {
      id: randomUUID(),
      customerId: fixtureTerms.customerId,
      currency: "EUR",
      address: fixtureTerms.billing,
      lines: [
        {
          id: randomUUID(),
          description: "Previously recorded installation service",
          quantity: 2,
          unit: "h",
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
}

test("captures matching order defaults and recorded price at desktop and mobile widths", async ({
  page,
}) => {
  test.skip(
    phase !== "before" && phase !== "after",
    "opt-in visual comparison",
  );
  test.setTimeout(280_000);
  const { drafts, orders, terms } = fixture();
  const fixtureTerms = terms!;
  await signIn(page);
  await page.goto(orders);
  mkdirSync(`${artifacts}/browser`, { recursive: true });
  if (phase === "before" && !existsSync(visualRecordPath)) {
    const record = await createRecordedDraft(page);
    writeFileSync(
      visualRecordPath,
      JSON.stringify({ id: record.id, version: record.version }),
    );
  }
  const visual = JSON.parse(readFileSync(visualRecordPath, "utf8")) as {
    id: string;
    version: number;
  };
  const record = await body<SalesOrderDraftView>(
    await page.request.get(`${drafts}/${visual.id}`),
  );
  expect(record.version).toBe(visual.version);
  expect(record.customerId).toBe(fixtureTerms.customerId);

  for (const [width, height] of [
    [1366, 768],
    [1440, 900],
    [1920, 1080],
    [390, 844],
    [320, 740],
    [760, 900],
  ] as const) {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme });
      const capture = async (scene: string) => {
        await expect
          .poll(() =>
            page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          )
          .toBe(true);
        await page.screenshot({
          path: `${artifacts}/browser/${phase}-${scene}-${width}x${height}-${colorScheme}.png`,
          animations: "disabled",
        });
      };

      if (!recordedOnly) {
        const draft = await newDraft(page);
        await chooseSalesCustomer(customer(draft), fixtureTerms.customerId);
        if (phase === "after") await expect(currency(draft)).toHaveValue("USD");
        await expect(customer(draft)).toHaveValue(/UX13 Workshop Distribution/);
        if (phase === "after" && width >= 1366) {
          await expect(customer(draft)).toBeInViewport();
          await expect(
            row(draft).getByLabel("Description", { exact: true }),
          ).toBeInViewport({ ratio: 0.95 });
          await expect(
            draft.getByRole("button", { name: "Save & release", exact: true }),
          ).toBeInViewport();
          await expect(
            draft
              .getByTestId("sales-position-editor")
              .getByText("Gross total", { exact: true }),
          ).toBeInViewport();
        }
        if (width <= 760) await customer(draft).scrollIntoViewIfNeeded();
        await capture("customer-defaults");

        await selectArticle(row(draft), fixtureTerms.noPrice);
        if (phase === "after") {
          await expect(
            row(draft).locator('[data-price-source="missing"]'),
          ).toBeVisible();
          await expect(price(row(draft))).toHaveValue("");
        }
        if (width <= 760) await row(draft).scrollIntoViewIfNeeded();
        await capture("missing-price");
      }

      await page.goto(draftURL(visual.id));
      await expect(price(row(editor(page)))).toHaveValue("30.00");
      await expect(
        editor(page)
          .getByTestId("sales-position-editor")
          .getByText("71.40 EUR", { exact: true }),
      ).toBeVisible();
      if (phase === "after") {
        await expect(
          row(editor(page)).locator('[data-price-source="recorded"]'),
        ).toBeVisible();
        await expect(currency(editor(page))).toHaveValue("EUR");
      }
      if (width <= 760) await row(editor(page)).scrollIntoViewIfNeeded();
      await capture("recorded-order");
    }
  }
});

function waitForSave(page: Page, method: "POST" | "PATCH", id?: string) {
  const path = `${fixture().drafts}${id ? `/${id}` : ""}`;
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
}

const saveButton = (draft: Locator) =>
  draft.getByRole("button", { name: "Save draft", exact: true });

async function manualLine(draft: Locator) {
  const line = row(draft);
  await line
    .getByLabel("Description", { exact: true })
    .fill("Synthetic installation service");
  await line.getByLabel("Quantity", { exact: true }).fill("2");
  await line.getByLabel("Unit", { exact: true }).fill("h");
  await price(line).fill("20.00");
  await openPositionDetails(line);
  await line.getByLabel("Tax rate (%)", { exact: true }).fill("19");
  return line;
}

async function readProfile(page: Page) {
  const { positionProjectId, terms } = fixture();
  const id = terms!.customerId;
  const [master, projection] = await Promise.all([
    page.request
      .get(`/api/projects/${positionProjectId}/sales/customers/${id}`)
      .then(body<{ version: number; defaultCurrency: string }>),
    defaults(page, id).then(
      body<{ terms: { deliveryDetails: { deliveryTerms: string } } }>,
    ),
  ]);
  return {
    ...master,
    deliveryTerms: projection.terms.deliveryDetails.deliveryTerms,
  };
}

async function patchProfile(
  page: Page,
  fields: { version: number; defaultCurrency: string; deliveryTerms: string },
) {
  const { positionProjectId, terms } = fixture();
  return body<{ version: number }>(
    await page.request.patch(
      `/api/projects/${positionProjectId}/sales/customers/${terms!.customerId}`,
      {
        headers: { origin: new URL(page.url()).origin },
        data: fields,
      },
    ),
  );
}

async function defaults(
  page: Page,
  id: string,
  projectId = fixture().positionProjectId,
) {
  return page.request.get(
    `/api/projects/${projectId}/finance/sales/order-drafts/customer-defaults/${id}`,
  );
}

test.describe("real order defaults and commercial snapshots", () => {
  test.skip(Boolean(phase), "functional checks run separately from captures");
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("adopts scoped customer terms, validates an absent price and saves exact manual amounts", async ({
    page,
  }) => {
    const { terms, drafts, base } = fixture();
    const fixtureTerms = terms!;
    const draft = await newDraft(page);
    await chooseSalesCustomer(customer(draft), fixtureTerms.customerId);
    await expect(currency(draft)).toHaveValue("USD");
    await expect(draft.getByText(/Workshop Accounts Avenue/)).toBeVisible();
    await expect(draft.getByText(/Receiving Park Lane/)).toBeVisible();
    const paymentTerm = draft.getByRole("combobox", { name: "Payment terms", exact: true });
    await expect(paymentTerm).toHaveValue(fixtureTerms.termId);
    await expect(paymentTerm.locator("option:checked")).toHaveText(/Net 30 days/);
    const projection = await body<Record<string, unknown>>(
      await defaults(page, fixtureTerms.customerId),
    );
    expect(projection).toMatchObject({
      address: fixtureTerms.billing,
      currency: "USD",
      terms: {
        contentLanguage: "en",
        shippingAddress: fixtureTerms.shipping,
        paymentConditions: {
          method: { id: fixtureTerms.methodId },
          term: { id: fixtureTerms.termId },
        },
        deliveryDetails: {
          deliveryTerms: "Delivery by appointment",
          dispatchInstructions: "Use receiving entrance B",
        },
      },
    });
    expect(JSON.stringify(projection)).not.toContain(
      "Restricted stock location",
    );

    const line = row(draft);
    await selectArticle(line, fixtureTerms.noPrice);
    await expect(line.locator('[data-price-source="missing"]')).toBeVisible();
    await expect(price(line)).toHaveValue("");
    await saveButton(draft).click();
    await expect(price(line)).toBeFocused();
    await expect(
      page.getByRole("alert").filter({ hasText: /price/i }).first(),
    ).toBeVisible();

    await price(line).fill("20.00");
    await line.getByLabel("Discount (%)", { exact: true }).fill("5");
    await line.getByLabel("Quantity", { exact: true }).fill("2");
    await line
      .getByRole("combobox", { name: "Sales unit", exact: true })
      .selectOption("carton");
    await expect(price(line)).toHaveValue("20.00");
    await expect(line.getByLabel("Discount (%)", { exact: true })).toHaveValue(
      "5",
    );
    await openPositionDetails(line);
    await line.getByLabel("Tax rate (%)", { exact: true }).fill("19");
    await expect(line.locator('[data-price-source="manual"]')).toBeVisible();
    await expect(
      draft
        .getByTestId("sales-position-editor")
        .getByText("45.22 USD", { exact: true }),
    ).toBeVisible();
    const saved = waitForSave(page, "POST");
    await saveButton(draft).click();
    const result = await body<SalesOrderDraftView>(await saved);
    const stored = await body<SalesOrderDraftView>(
      await page.request.get(`${drafts}/${result.id}`),
    );
    expect(stored).toMatchObject({
      address: fixtureTerms.billing,
      currency: "USD",
      terms: projection.terms,
      lines: [
        {
          articleId: fixtureTerms.noPrice.id,
          quantity: 2,
          unitCode: "carton",
          unitNet: "20.00",
          discountBasisPoints: 500,
          taxBasisPoints: 1900,
          priceSource: "manual",
        },
      ],
    });
    expect(
      await body(await page.request.get(`${base}/records/order/${result.id}`)),
    ).toMatchObject({
      orderTotals: {
        net: "38.00",
        tax: "7.22",
        gross: "45.22",
        currency: "USD",
      },
    });
    await page.goto(draftURL(result.id));
    await expect(price(row(editor(page)))).toHaveValue("20.00");
    await expect(
      row(editor(page)).locator('[data-price-source="manual"]'),
    ).toBeVisible();
    if (mode !== "studio") {
      await editor(page).getByRole("button", { name: "More actions", exact: true }).click();
      await expect(
        editor(page).getByRole("link", { name: "Edit layout", exact: true }),
      ).toHaveCount(0);
    }
  });

  test("keeps missing defaults empty and retains manual fields after a customer change", async ({
    page,
  }) => {
    const { terms, positions } = fixture();
    const draft = await newDraft(page);
    await chooseSalesCustomer(customer(draft), positions.customerId);
    await expect(currency(draft)).toHaveValue("EUR");
    expect(
      await body(await defaults(page, positions.customerId)),
    ).not.toHaveProperty("address");
    await revealDraftBillingAddress(draft);
    await draft
      .getByLabel("Street", { exact: true })
      .fill("Independent billing address");
    await closeDraftBillingAddress(draft);
    const line = await manualLine(draft);
    await line.getByLabel("Discount (%)", { exact: true }).fill("12");
    await chooseSalesCustomer(customer(draft), terms!.customerId);
    await expect(
      draft
        .getByLabel("Street", { exact: true })
        .or(draft.getByText("Independent billing address", { exact: false }))
        .first(),
    ).toBeVisible();
    await revealDraftBillingAddress(draft);
    await expect(draft.getByLabel("Street", { exact: true })).toHaveValue(
      "Independent billing address",
    );
    await closeDraftBillingAddress(draft);
    await expect(price(line)).toHaveValue("20.00");
    await expect(line.getByLabel("Discount (%)", { exact: true })).toHaveValue(
      "12",
    );
  });

  test("keeps saved terms after a native master update until defaults are applied explicitly", async ({
    page,
  }) => {
    const { terms, drafts } = fixture();
    const fixtureTerms = terms!;
    const draft = await newDraft(page);
    await chooseSalesCustomer(customer(draft), fixtureTerms.customerId);
    await expect(currency(draft)).toHaveValue("USD");
    await manualLine(draft);
    const saved = waitForSave(page, "POST");
    await saveButton(draft).click();
    const old = await body<SalesOrderDraftView>(await saved);
    const master = await readProfile(page);
    const revisedNote = `Master delivery note ${randomUUID()}`;
    expect(old.terms?.deliveryDetails?.deliveryTerms).toBe(
      master.deliveryTerms,
    );
    expect(master.deliveryTerms).not.toBe(revisedNote);
    const changed = await patchProfile(page, {
      version: master.version,
      defaultCurrency: "GBP",
      deliveryTerms: revisedNote,
    });
    try {
      await page.goto(draftURL(old.id));
      const reopened = editor(page);
      await expect(currency(reopened)).toHaveValue("USD");
      await expect(price(row(reopened))).toHaveValue("20.00");
      expect(
        await body<SalesOrderDraftView>(
          await page.request.get(`${drafts}/${old.id}`),
        ),
      ).toMatchObject({
        address: old.address,
        terms: old.terms,
        version: old.version,
      });
      await reopened.getByRole("button", { name: "More terms", exact: true }).click();
      const termsDialog = reopened.getByRole("dialog", { name: "More terms", exact: true });
      await termsDialog
        .getByRole("button", { name: "Use customer defaults", exact: true })
        .click();
      await expect(
        reopened.getByRole("textbox", { name: "Delivery terms", exact: true }),
      ).toHaveValue(revisedNote);
      await termsDialog.getByRole("button", { name: "Close dialog", exact: true }).click();
      await expect(currency(reopened)).toHaveValue("USD");
      await expect(price(row(reopened))).toHaveValue("20.00");
      const updated = waitForSave(page, "PATCH", old.id);
      await saveButton(reopened).click();
      expect(await body<SalesOrderDraftView>(await updated)).toMatchObject({
        currency: "USD",
        terms: {
          deliveryDetails: {
            deliveryTerms: revisedNote,
          },
        },
      });
      expect(await readProfile(page)).toMatchObject({
        defaultCurrency: "GBP",
        version: changed.version,
      });
    } finally {
      await patchProfile(page, {
        version: changed.version,
        defaultCurrency: master.defaultCurrency,
        deliveryTerms: master.deliveryTerms,
      });
    }
  });

  test("stores same-as-billing for this order while leaving the customer delivery address intact", async ({
    page,
  }) => {
    const { terms } = fixture();
    const fixtureTerms = terms!;
    const draft = await newDraft(page);
    await chooseSalesCustomer(customer(draft), fixtureTerms.customerId);
    const delivery = draft.getByRole("button", { name: /^Delivery address/ });
    await expect(delivery).toContainText(fixtureTerms.shipping.street);
    await delivery.click();
    await draft
      .getByRole("combobox", { name: "Address for delivery", exact: true })
      .selectOption({ label: "Same as billing" });
    await draft.getByRole("dialog", { name: "Delivery address", exact: true })
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await expect(delivery).toContainText("Same as billing");
    await manualLine(draft);
    const saving = waitForSave(page, "POST");
    await saveButton(draft).click();
    const saved = await body<SalesOrderDraftView>(await saving);
    expect(saved).toMatchObject({
      address: fixtureTerms.billing,
      terms: { shippingAddress: "billing" },
    });
    await page.goto(draftURL(saved.id));
    await expect(
      editor(page).getByRole("button", { name: /^Delivery address/ }),
    ).toContainText("Same as billing");
    expect(
      await body(await defaults(page, fixtureTerms.customerId)),
    ).toMatchObject({
      terms: { shippingAddress: fixtureTerms.shipping },
    });
  });

  test("retains customer defaults in a published Studio draft layout", async ({
    page,
  }) => {
    test.skip(mode !== "studio", "publication requires the Designer fixture");
    const { studio, terms } = fixture();
    await newDraft(page);
    const initial = await body<{ revision: number }>(
      await page.request.get(studio),
    );
    const layout = salesOrderDraftStandardLayout("en");
    const customCurrency = "Published commercial currency";
    const field = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) =>
        node.kind === "field" &&
        node.fieldId === salesOrderDraftStudioFieldIds.currency,
    )?.node;
    if (field?.kind !== "field")
      throw new Error("Missing registered currency field");
    field.label = customCurrency;
    let revision = initial.revision;
    try {
      const saved = await body<{ revision: number }>(
        await mutate(
          page,
          `${studio}/draft`,
          {
            expectedRevision: revision,
            layout,
          },
          "PUT",
        ),
      );
      revision = saved.revision;
      const published = await body<{ revision: number }>(
        await mutate(page, `${studio}/publish`, {
          expectedRevision: revision,
        }),
      );
      revision = published.revision;
      const draft = await newDraft(page);
      const publishedCurrency = draft.getByRole("combobox", {
        name: customCurrency,
        exact: true,
      });
      await expect(publishedCurrency).toBeVisible();
      await chooseSalesCustomer(customer(draft), terms!.customerId);
      await expect(publishedCurrency).toHaveValue("USD");
      await expect(draft.getByText(/Receiving Park Lane/)).toBeVisible();
      await expect(draft.getByText(/Net 30 days/)).toBeVisible();
    } finally {
      if (revision !== initial.revision) {
        await body(
          await mutate(page, `${studio}/restore-standard`, {
            expectedRevision: revision,
          }),
        );
      }
    }
  });

  test("denies cross-project and viewer access to customer defaults", async ({
    page,
    browser,
  }) => {
    const { terms, siblingProjectId, viewer } = fixture();
    const customerId = terms!.customerId;
    expect((await defaults(page, customerId, siblingProjectId)).status()).toBe(
      404,
    );
    const context = await browser.newContext({
      baseURL: new URL(page.url()).origin,
    });
    try {
      const viewerPage = await context.newPage();
      await signIn(viewerPage, viewer!);
      const response = await defaults(viewerPage, customerId);
      expect([403, 404]).toContain(response.status());
      expect(await response.text()).not.toContain("Workshop Accounts Avenue");
    } finally {
      await context.close();
    }
  });
});
