import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import type { SalesDispatchDetail } from "../../../packages/schemas/src/sales-dispatch-workspace";
import type {
  OrderReviewList,
  OrderReviewRule,
  OrderReviewView,
} from "../../../packages/schemas/src/sales-order-review";
import { expect, test, type APIResponse, type Page } from "./fixtures";
import { SEED } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP08_WF05 !== "1" || !existsSync(SEED),
  "needs the isolated AP08 shipment and order review fixture with a worker",
);

async function checked<T>(
  response: Pick<APIResponse, "ok" | "url" | "text" | "json">,
): Promise<T> {
  expect(response.ok(), response.url() + ": " + (await response.text())).toBe(
    true,
  );
  return response.json();
}

async function orderFixture(page: Page, origin: string) {
  const {
    positionProjectId: projectId,
    email,
    password,
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    email: string;
    password: string;
  };
  const headers = { origin };
  const session = await page.request.post("/api/auth/sign-in/email", {
    headers,
    data: { email, password },
    timeout: 35_000,
  });
  expect(session.status()).toBe(200);
  const api = "/api/projects/" + projectId;
  const finance = api + "/finance";
  const sales = finance + "/sales";
  const shipping = finance + "/shipping/master";
  const token = randomUUID().slice(0, 8).toUpperCase();
  const address = {
    street: "14 Synthetic Lane",
    postalCode: "10115",
    city: "Berlin",
  };
  async function post<T>(path: string, data: unknown) {
    return checked<T>(
      await page.request.post(path, { headers, data, timeout: 35_000 }),
    );
  }
  async function get<T>(path: string) {
    return checked<T>(await page.request.get(path, { timeout: 35_000 }));
  }
  const paymentName = "Synthetic invoice " + token;
  const payment = await post<{ id: string }>(finance + "/payment-conditions", {
    kind: "method",
    code: `INV-${token}`,
    name: paymentName,
    validFrom: null,
    validUntil: null,
  });
  const carrier = await post<{ id: string }>(shipping + "/carriers", {
    code: `CARRIER-${token}`,
    name: "Synthetic carrier",
    logoFileId: null,
    trackingUrlTemplate: null,
  });
  const account = await post<{ id: string }>(shipping + "/accounts", {
    code: `ACCOUNT-${token}`,
    name: "Synthetic account",
    carrierId: carrier.id,
    customerNumber: null,
    contractReference: null,
    connectionId: null,
    environment: "manual",
    productCodes: ["STANDARD"],
    capabilities: { tracking: false, pdfLabel: false, insurance: false },
  });
  const sender = await post<{ id: string }>(shipping + "/senders", {
    code: `SENDER-${token}`,
    name: "Synthetic sender",
    address: { name: "Synthetic sender", ...address, country: "DE" },
  });
  const method = await post<{ id: string }>(shipping + "/methods", {
    code: `SHIP-${token}`,
    name: "Synthetic delivery",
    type: "standard",
    accountId: account.id,
    senderProfileId: sender.id,
    productCode: "STANDARD",
    baseAmount: null,
    baseCurrency: null,
    taxClassId: null,
    transitDays: null,
    insuranceText: null,
    trackingRequired: false,
    mailEnabled: false,
    labelFormat: null,
    defaultPackagingId: null,
  });
  const customer = await post<{ id: string }>(api + "/sales/customers", {
    partnerName: "Synthetic order review " + token,
  });
  const { items: taxClasses } = await get<{ items: { id: string; managedKind: string | null }[] }>(
    api + "/inventory/tax-classes",
  );
  const taxClassId = taxClasses.find(({ managedKind }) => managedKind === "standard")?.id;
  expect(taxClassId).toBeTruthy();
  const article = await post<{ positions: [{ id: string }] }>(api + "/inventory/articles", {
    sku: `REVIEW-${token}`,
    name: "Synthetic order review item",
    baseUnitCode: "piece",
    location: "Synthetic warehouse",
    activate: true,
    master: { taxClassId },
  });
  const item = article.positions[0];
  const receive = () => post(`${api}/inventory/items/${item.id}/movements`, {
    externalKey: randomUUID(),
    kind: "receipt",
    delta: 3,
    reason: "Synthetic receipt",
  });
  await receive();
  const createDraft = () => post<SalesOrderDraftView>(sales + "/order-drafts", {
    id: randomUUID(),
    customerId: customer.id,
    currency: "EUR",
    processProfileKind: "b2b",
    address: { ...address, countryCode: "DE" },
    terms: {
      shippingAddress: "billing",
      paymentMethodId: payment.id,
      shippingMethodId: method.id,
    },
    lines: [
      {
        id: randomUUID(),
        description: "Synthetic order review item",
        itemId: item.id,
        unit: "piece",
        quantity: 3,
        unitNet: "30.00",
        taxBasisPoints: 1900,
      },
    ],
  });
  return {
    draft: await createDraft(),
    createDraft,
    receive,
    sales,
    payment,
    paymentName,
    get,
    post,
    project: `/p/${projectId}`,
    rulePath: sales + "/order-review-rules",
    reviews: sales + "/order-reviews",
    workflow: api + "/finance/sales/dispatch-workspace",
  };
}

test("simulates a rule, resolves a hold and releases a mixed order batch", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(35_000);
  if (!baseURL) throw new Error("Missing browser fixture URL");
  const origin = new URL(baseURL).origin;
  const fixture = await orderFixture(page, origin);
  await page.goto(fixture.project + "/sales/order-review-rules", {
    waitUntil: "domcontentloaded",
  });
  await expect(
    page.getByRole("heading", { name: "Order review rules", exact: true }),
  ).toBeVisible();
  const editor = page.getByRole("region", { name: "Edit and test rule" });
  await editor.getByRole("combobox", { name: "Scope", exact: true }).selectOption("shop");
  await editor.getByLabel("Source ID (UUID)").fill(randomUUID());
  await editor.getByRole("combobox", { name: "Release mode", exact: true }).selectOption("automatic");
  await editor
    .getByRole("checkbox", { name: "Set payment methods for this rule" })
    .check();
  await editor.getByRole("button", { name: "Add payment method" }).click();
  await editor
    .getByRole("combobox", { name: "Payment method 1", exact: true })
    .selectOption(fixture.payment.id);
  await editor.getByRole("combobox", { name: "Payment check", exact: true }).selectOption("invoice");
  await editor.getByRole("combobox", { name: "Scenario", exact: true }).selectOption("unpaid");
  const rulesBefore = await fixture.get(fixture.rulePath);
  await editor.getByRole("button", { name: "Run test" }).click();
  await expect(editor.getByTestId("sales-review-rule-preview")).toContainText(
    "A verified payment is required.",
  );
  expect(await fixture.get(fixture.rulePath)).toEqual(rulesBefore);
  await editor.getByRole("button", { name: "Save rule draft" }).click();
  await editor.getByRole("button", { name: "Activate rule" }).click();
  await expect(
    page.getByRole("region", { name: "Rule versions" }),
  ).toContainText("Active · Version 1");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    fixture.project +
      "/sales/record?kind=order&mode=edit&id=" +
      fixture.draft.id,
    { waitUntil: "domcontentloaded" },
  );
  const review = page.getByRole("region", {
    name: "Order review",
    exact: true,
  });
  await expect(review).toContainText("Draft evaluated");
  const hold = page
    .locator("details")
    .filter({ has: page.locator("summary").filter({ hasText: "Order release hold" }) });
  await hold.locator("summary").click();
  await hold
    .getByLabel("Reason for the hold")
    .fill("Synthetic operator review");
  await hold.getByRole("button", { name: "Set release hold" }).click();
  await expect(hold).toContainText("Synthetic operator review");
  const submitReview = page.getByRole("button", { name: "Submit for review" });
  await submitReview.click();
  await expect(page.getByText("Order submitted for review.", { exact: true })).toBeVisible();
  await expect(submitReview).toBeEnabled();
  const queue = page.getByTestId("sales-order-review-queue");
  const detail = queue.getByRole("region", { name: "Review details" });
  async function openReview() {
    await review.getByRole("link", { name: "Open review" }).click();
    const guard = page.getByRole("dialog").filter({
      has: page.getByRole("heading", { name: "Unsaved changes" }),
    });
    await expect(queue.or(guard)).toBeVisible();
    // The test changes the separately saved hold and keeps the seeded draft values.
    if (await guard.isVisible())
      await guard.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(detail).toBeVisible();
  }
  await openReview();
  const current = async (): Promise<OrderReviewView | undefined> =>
    (
      await fixture.get<OrderReviewList>(
        `${fixture.reviews}?orderId=${fixture.draft.id}`,
      )
    ).items[0];
  await expect
    .poll(async () => (await current())?.status, { timeout: 45_000 })
    .toBe("needs_review");
  await queue.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(detail).toContainText("The order has a release hold.");
  await expect(
    detail.getByRole("button", { name: "Release manually" }),
  ).toHaveCount(0);
  await detail.getByRole("link", { name: "Open draft" }).click();
  await hold
    .getByLabel("Reason for lifting the hold")
    .fill("Synthetic exception resolved");
  const lifted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `${fixture.sales}/order-review-holds/order/${fixture.draft.id}` &&
    response.request().method() === "PUT",
  );
  await hold.getByRole("button", { name: "Lift hold", exact: true }).press("Enter");
  await checked(await lifted);
  await expect(hold).not.toContainText("Synthetic operator review");
  await openReview();
  await detail.getByRole("button", { name: "Recheck", exact: true }).click();
  await expect
    .poll(async () => (await current())?.canRelease, { timeout: 45_000 })
    .toBe(true);
  await queue.getByRole("button", { name: "Refresh", exact: true }).click();
  await detail.getByRole("button", { name: "Release manually" }).click();
  await detail
    .getByLabel("Reason for manual release")
    .fill("Synthetic invoice approved");
  await detail.getByRole("button", { name: "Release order" }).click();
  await expect(detail).toContainText("Released");
  expect(await current()).toMatchObject({
    orderId: fixture.draft.id,
    status: "released",
  });
  const dispatch = await fixture.get<SalesDispatchDetail>(
    `${fixture.workflow}/${fixture.draft.id}`,
  );
  expect(dispatch.row).toMatchObject({ status: "ready", readiness: "ready" });
  expect(dispatch.lines.map(({ reserved }) => Number(reserved))).toEqual([3]);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }

  await test.step("Release the eligible entry with one confirmation and keep the held draft", async () => {
    const rule = await fixture.post<OrderReviewRule>(fixture.rulePath, {
      scope: { kind: "project" },
      conditions: { mode: "review", payments: [{ methodId: fixture.payment.id, kind: "invoice" }] },
      expectedVersion: 0,
    });
    const active = await fixture.post<OrderReviewRule>(`${fixture.rulePath}/${rule.id}/publish`, {
      expectedVersion: rule.version,
    });
    expect(active).toMatchObject({ state: "active", conditions: { mode: "review" } });
    await fixture.receive();
    const held = await fixture.createDraft();
    const ordinary = await fixture.createDraft();
    await checked(await page.request.put(`${fixture.sales}/order-review-holds/order/${held.id}`, {
      headers: { origin },
      data: { active: true, reason: "Synthetic batch review exception", expectedVersion: 0 },
    }));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(fixture.project + "/sales/orders");
    for (const draft of [ordinary, held]) {
      expect(draft.draftReference).toBeTruthy();
      const search = page.getByRole("searchbox", { name: "Search orders" });
      await search.fill(draft.draftReference!);
      await search.press("Enter");
      await page.getByRole("checkbox", { name: `Select order ${draft.draftReference}`, exact: true }).check();
    }

    const previewResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === fixture.sales + "/order-batches" &&
      response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Release orders", exact: true }).click();
    const preview = await checked<{ entries: unknown[] }>(await previewResponse);
    expect(preview.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ orderId: ordinary.id, state: "ready" }),
      expect.objectContaining({ orderId: held.id, state: "skipped", code: "SALES_ORDER_REVIEW_HOLD" }),
    ]));
    const dialog = page.getByRole("dialog", { name: "Release orders", exact: true });
    await expect(dialog.getByText("Ineligible", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Confirm 1 item", exact: true }).click();
    await expect(dialog.getByText("Done", { exact: true })).toBeVisible();
    await expect.poll(async () => (await fixture.get<{ status: string }>(
      `${fixture.sales}/orders/${ordinary.id}`,
    )).status).toBe("open");
    expect(await fixture.get(`${fixture.sales}/order-drafts/${held.id}`)).toMatchObject({
      id: held.id,
      status: "draft",
    });
  });
});
