import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import PDFDocument from "pdfkit";
import type { SalesDeliveryBooking } from "../../../packages/schemas/src/sales-delivery-assistant";
import type { SalesDispatchDetail } from "../../../packages/schemas/src/sales-dispatch-workspace";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type { SalesInvoiceIssueReceipt } from "../../../packages/schemas/src/sales-invoice-issue";
import type { CustomerReplacement, CustomerReplacementContext, CustomerReplacementPreview } from
  "../../../packages/schemas/src/customer-return-replacement";
import type { FinanceRefundActionReceipt } from "../../../packages/schemas/src/finance-refunds";
import type { SalesInvoiceCorrection, SalesInvoiceCorrectionContext, SalesInvoiceCorrectionPreview } from
  "../../../packages/schemas/src/sales-invoice-correction";
import type { SalesShippingReadiness } from "../../../packages/schemas/src/sales-shipping-readiness";
import type { OrderReviewView } from "../../../packages/schemas/src/sales-order-review";
import type { StudioTableLayout } from "../../../packages/studio/src/table";
import { commerceFixture, result } from "./ap08-wf09-commerce-helpers";
import { expect, test, type Page } from "./fixtures";
import { recordReceipt } from "./ap08-return-helpers";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(process.env.E2E_AP08_WF09_1 !== "1" || !existsSync(SEED),
  "requires the isolated AP08-WF.09.1 Commerce fixture");

type Fixture = Awaited<ReturnType<typeof commerceFixture>>;

async function book(page: Page, scope: Fixture, orderId: string, quantity: number) {
  const { sales, root, member } = scope;
  const path = sales + "/orders/" + orderId;
  const readiness = await result<SalesShippingReadiness>(await member(path + "/shipping-readiness"));
  expect(readiness.state, readiness.reasons.join(", ")).toBe("ready");
  expect(readiness.lines.map(line => Number(line.ready))).toEqual([quantity]);
  await result(await member(path + "/shipping-readiness/confirm-pick", "POST", {
    requestId: randomUUID(), readinessToken: readiness.readinessToken,
  }));
  const { row } = await result<SalesDispatchDetail>(await member(sales + "/dispatch-workspace/" + orderId));
  await page.goto(root + "/logistics?view=dispatch&q=" + encodeURIComponent(row.orderReference) + "&dispatchFilters=1");
  await page.getByTestId("dispatch-list").getByRole("button", { name: row.orderReference, exact: true }).click();
  await page.getByTestId("dispatch-quick").getByRole("button", { name: "Continue picking", exact: true }).click();
  const response = page.waitForResponse(r => r.url().endsWith(path + "/dispatch-delivery-assistant/book") &&
    r.request().method() === "POST");
  await page.getByTestId("sales-delivery-assistant").getByRole("button", { name: "Book delivery", exact: true }).click();
  const saved = await response;
  const delivery = await result<SalesDeliveryBooking>(saved);
  expect(delivery.lines.map(line => Number(line.quantity))).toEqual([quantity]);
  expect(await result(await member(path + "/dispatch-delivery-assistant/book", "POST", saved.request().postDataJSON())))
    .toEqual(delivery);
  return delivery;
}

async function balance(scope: Fixture, itemId: string) {
  const { api, member } = scope;
  const { items } = await result<{ items: { id: string; onHand: number; reserved: number }[] }>(
    await member(api + "/inventory/items"),
  );
  return items.find(item => item.id === itemId);
}

test("WF.09.1 follows a simulator order through Commerce, Sales and native dispatch", async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  const scope = await commerceFixture(page);
  try {
    const { api, root, sales, member } = scope;
    const stock = await scope.stock(6);
    const channelId = scope.commerceOrigin.channels.find(row => row.type === "b2c")!.channelId;
    const pricing = api + "/sales/pricing";
    const channelPricing = api + "/commerce/pricing";
    const listId = randomUUID();
    const dates = { validFrom: new Date().toISOString().slice(0, 10), validUntil: null, archived: false };
    await result(await member(pricing + "/lists/publish", "POST", {
      ...dates, listId, requestId: randomUUID(), code: "WF091-B2C", name: "Synthetic approved channel price",
      currency: "EUR", standard: false, expectedVersion: null,
    }));
    await result(await member(pricing + "/rules/publish", "POST", {
      ...dates, ruleId: randomUUID(), requestId: randomUUID(), expectedVersion: null,
      scope: "list", articleId: stock.articleId, listId, currency: "EUR", unitCode: "piece", customerId: null,
      groupId: null, priority: 0, value: {
        kind: "price", net: "11.00", campaign: false, combinable: false, convert: false, channelId,
      },
    }));
    const profile = await result<{ id: string }>(await member(channelPricing + "/channels/" + channelId + "/profile", "PUT", {
      expectedRevision: null, audience: "B2C", currency: "EUR", listId, allowStandardPrice: false,
      destinationCountry: null, requireGross: false, enabled: true,
    }));
    const listingId = stock.listings.b2c!;
    const quote = await result<{ digest: string; profileRevision: number; releaseVersion: number; draft: { unitNet: string } }>(
      await member(channelPricing + "/listings/" + listingId + "/preview?profileId=" + profile.id),
    );
    expect(quote.draft.unitNet).toBe("11.00");
    await result(await member(channelPricing + "/approve", "POST", { items: [{
      listingId, profileId: profile.id, digest: quote.digest, expectedProfileRevision: quote.profileRevision,
      expectedReleaseVersion: quote.releaseVersion,
    }] }));
    const input = scope.order(listingId, 6);
    const voucher = { kind: "voucher" as const, reference: "SYNTHETIC20", net: "15.00" };
    input.discounts = input.lines[0]!.discounts = [voucher];
    input.lines[0]!.unitNet = "12.50";
    input.lines[0]!.taxBasisPoints = 1800;
    input.lines[0]!.amounts = input.totals = { net: "60.00", tax: "10.80", gross: "70.80" };

    const received = await scope.settled("b2c", await scope.submit("b2c", input));
    const rejectedPath = sales + "/order-reviews/" + received.reviewId;
    await test.step("I3 rejects source VAT and exposes the released channel price variance", async () => {
      const review = () => member(rejectedPath).then(response => result<OrderReviewView>(response));
      const initial = await review();
      await result(await member(rejectedPath + "/recheck", "POST", { expectedVersion: initial.version }));
      await expect.poll(async () => (await review()).reasons.map(reason => reason.code)).toContain("SALES_TAX_REVIEW_REQUIRED");
      const checked = await review();
      expect(checked.reasons).toContainEqual(expect.objectContaining({
        code: "COMMERCE_ORDER_CHANNEL_PRICE_MISMATCH",
        amounts: { field: "unitNet", currency: "EUR", expected: "11.00", actual: "10.00" },
      }));
      const denied = await result<{ error: { code: string } }>(await member(rejectedPath + "/release", "POST", {
        expectedVersion: checked.version, reason: "Synthetic mismatched fiscal evidence",
      }), 409);
      expect(denied.error.code).toBe("SALES_TAX_REVIEW_REQUIRED");
      expect(await balance(scope, stock.itemId)).toMatchObject({ onHand: 6, reserved: 0 });
    });

    input.sourceRevision = "r2";
    input.sequence = 2;
    input.lines[0]!.taxBasisPoints = 1900;
    input.lines[0]!.amounts = input.totals = { net: "60.00", tax: "11.40", gross: "71.40" };
    const importReceipt = await scope.submit("b2c", input);
    const duplicate = await scope.submit("b2c", input);
    expect(duplicate.id).toBe(importReceipt.id);
    const imported = await scope.settled("b2c", importReceipt);
    expect(imported.orderId).toBeTruthy();
    expect(imported.orderId).toBe(received.orderId);
    expect(imported.reviewId).toBeTruthy();
    const reviewPath = sales + "/order-reviews/" + imported.reviewId;
    const importView = root + "/commerce/order-imports?receipt=" + imported.id;

    await test.step("I1–I4 and U1 display the same real import across locales and a narrow viewport", async () => {
      for (const language of ["de", "en"]) {
        await page.evaluate(locale => localStorage.setItem("orbit.locale", locale), language);
        await page.setViewportSize(language === "de" ? { width: 390, height: 844 } : { width: 1440, height: 900 });
        await page.goto(importView);
        await expect(page.getByRole("heading", { name: input.externalOrderNumber, exact: true })).toBeVisible();
        const open = page.getByRole("link", { name: /In Vertrieb öffnen|Open in Sales/ });
        await expect(open).toHaveAttribute("href", new RegExp("id=" + imported.orderId));
        await open.click();
        await expect(page).toHaveURL(new RegExp("id=" + imported.orderId));
        await expect(page.getByRole("link", { name: /Prüfvorgang öffnen|Open review/ })).toBeVisible();
      }
      const wrongMethod = scope.order(stock.listings.b2c!, 1);
      wrongMethod.shippingMethodRef = "unmapped-delivery";
      const blocked = await scope.settled("b2c", await scope.submit("b2c", wrongMethod), "needs_review");
      expect(blocked.orderId).toBeNull();
      expect(blocked.issues.map(issue => issue.code)).toContain("COMMERCE_ORDER_SHIPPING_UNMAPPED");
      await page.goto(root + "/commerce/clarifications");
      const clarifications = page.getByRole("table", { name: /Clarifications|Klärfälle/ });
      await expect(clarifications.getByText(wrongMethod.externalOrderNumber)).toBeVisible();
      const pickup = scope.order(stock.listings.b2c!, 1);
      pickup.destination = "pickup";
      const ineligible = await scope.settled("b2c", await scope.submit("b2c", pickup), "needs_review");
      expect(ineligible.orderId).toBeNull();
      expect(ineligible.issues.map(issue => issue.code)).toContain("ORDER_REVIEW_INELIGIBLE");
      await page.reload();
      await expect(clarifications.getByText(pickup.externalOrderNumber)).toBeVisible();

      // The owner belongs to the sibling project, where this receipt must still be inaccessible.
      await result(await member(api.replace(scope.positionProjectId, scope.siblingProjectId) +
        "/commerce/order-imports/" + imported.orderRef + "/native-records"), 404);
    });

    await test.step("W1 and B1 manually release exactly one native reservation", async () => {
      const current = await result<OrderReviewView>(await member(reviewPath));
      expect(current.status).not.toBe("released");
      await page.goto(importView);
      await page.getByRole("link", { name: /In Vertrieb öffnen|Open in Sales/ }).click();
      await page.getByRole("link", { name: /Prüfvorgang öffnen|Open review/ }).click();
      const detail = page.getByRole("region", { name: /Review details|Details zum Prüfvorgang/ });
      const guard = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Unsaved changes" }) });
      await expect(detail.or(guard)).toBeVisible();
      if (await guard.isVisible()) await guard.getByRole("button", { name: "Discard", exact: true }).click();
      if (!current.canRelease) {
        await detail.getByRole("button", { name: "Recheck", exact: true }).click();
        await expect.poll(async () => (await result<OrderReviewView>(await member(reviewPath))).canRelease,
          { timeout: 45_000 }).toBe(true);
        await page.getByTestId("sales-order-review-queue").getByRole("button", { name: "Refresh", exact: true }).click();
      }
      const checked = await result<OrderReviewView>(await member(reviewPath));
      expect(checked.reasons).toContainEqual(expect.objectContaining({
        code: "COMMERCE_ORDER_CHANNEL_PRICE_MISMATCH",
        amounts: { field: "unitNet", currency: "EUR", expected: "11.00", actual: "10.00" },
      }));
      const unapproved = await result<{ error: { code: string } }>(await member(reviewPath + "/release", "POST", {
        expectedVersion: checked.version,
      }), 409);
      expect(unapproved.error.code).toBe("ORDER_REVIEW_REASON_REQUIRED");
      const accepted = page.waitForResponse(response => response.url().endsWith(reviewPath + "/release") &&
        response.request().method() === "POST");
      await detail.getByRole("button", { name: "Release manually" }).click();
      const confirmation = detail.getByLabel("Reason for manual release");
      if (await confirmation.isVisible()) {
        await confirmation.fill("Synthetic operator reviewed the external source.");
        await detail.getByRole("button", { name: "Release order", exact: true }).click();
      }
      const release = await accepted;
      expect(await result<OrderReviewView>(release)).toMatchObject({ status: "released", orderId: imported.orderId });
      expect(await result<OrderReviewView>(await member(reviewPath + "/release", "POST", release.request().postDataJSON())))
        .toMatchObject({ status: "released", orderId: imported.orderId });
      const dispatch = await result<SalesDispatchDetail>(await member(sales + "/dispatch-workspace/" + imported.orderId));
      expect(dispatch.lines.map(line => Number(line.reserved))).toEqual([6]);
      await page.goto(root + "/sales/orders");
      const search = page.getByRole("searchbox", { name: "Search orders", exact: true });
      await search.fill(dispatch.row.orderReference);
      await search.press("Enter");
      const listed = page.getByTestId("sales-orders-table").getByRole("link", {
        name: dispatch.row.orderReference, exact: true,
      });
      await expect(listed).toHaveAttribute("href", new RegExp("id=" + imported.orderId));
      await listed.click();
      await expect(page.getByTestId("sales-order-detail")
        .getByRole("link", { name: input.externalOrderNumber, exact: true })).toBeVisible();
    });

    const booked = await test.step("L1 books one native delivery against the imported order", async () => {
      const delivery = await book(page, scope, imported.orderId!, 6);
      expect(await balance(scope, stock.itemId)).toMatchObject({ onHand: 0, reserved: 0 });
      return delivery;
    });

    const parcels = await test.step("L1 books two parcels and projects tracking after physical handover", async () => {
      const panel = page.getByTestId("delivery-shipment-workflow");
      const label = await new Promise<Buffer>((resolve, reject) => {
        const document = new PDFDocument({ size: [288, 432] });
        const chunks: Buffer[] = [];
        document.on("data", chunk => chunks.push(chunk));
        document.on("end", () => resolve(Buffer.concat(chunks)));
        document.on("error", reject);
        document.text("WF.09.1 synthetic label");
        document.end();
      });
      const publicShipments = () => scope.connectors.b2c.read("followUp", "/orders/" + imported.orderRef + "/shipments");
      const parcelIds = [];
      for (const number of [1, 2]) {
        await panel.getByText("Add parcel", { exact: true }).click();
        const form = panel.getByRole("form", { name: "Prepare shipment" });
        await expect(panel.getByRole("combobox", { name: "Shipping method", exact: true })).toHaveValue(scope.method.id);
        for (const [field, value] of [["Weight (g)", "350"], ["Length (mm)", "180"], ["Width (mm)", "120"], ["Height (mm)", "100"]])
          await form.getByLabel(field!, { exact: true }).fill(value!);
        await form.getByRole("spinbutton", { name: /^Parcel quantity/ }).fill("3");
        const response = page.waitForResponse(r => r.url().endsWith(scope.shipping + "/managed") && r.request().method() === "POST");
        await form.getByRole("button", { name: "Save parcel", exact: true }).click();
        const { shipmentId } = await result<{ shipmentId: string }>(await response);
        parcelIds.push(shipmentId);
        const card = panel.locator('[data-parcel-id="' + shipmentId + '"]');
        await card.getByRole("button", { name: "Store PDF label", exact: true }).click();
        const upload = card.getByRole("form", { name: "Store shipping label" });
        await upload.getByLabel("Label file (PDF)").setInputFiles({ name: "wf091.pdf", mimeType: "application/pdf", buffer: label });
        await upload.getByRole("button", { name: "Save PDF label", exact: true }).click();
        await expect(card.getByText("PDF stored", { exact: true })).toBeVisible();
        expect(await publicShipments()).toMatchObject({ fulfillment: number === 1 ? "none" : "partial" });
        const handover = card.getByRole("form", { name: "Confirm handover" });
        await card.getByRole("button", { name: "Record handover", exact: true }).click();
        await handover.getByLabel("Tracking number", { exact: true }).fill(input.externalOrderId + "-" + number);
        await handover.getByRole("checkbox", { name: "The parcel was handed over." }).check();
        await handover.getByRole("button", { name: "Confirm handover", exact: true }).click();
        await expect.poll(publicShipments).toMatchObject({
          fulfillment: number === 1 ? "partial" : "complete",
          items: expect.arrayContaining([expect.objectContaining({ shipmentRef: shipmentId, deliveryRef: booked.id,
            state: "shipped", trackingNumber: input.externalOrderId + "-" + number })]),
        });
      }
      expect(await balance(scope, stock.itemId)).toMatchObject({ onHand: 0, reserved: 0 });
      return parcelIds;
    });

    const invoice = await test.step("F1 issues the native invoice from the imported order delivery", async () => {
      await page.goto(root + "/sales/record?kind=order&id=" + imported.orderId);
      const record = page.getByTestId("sales-order-detail");
      await expect(record.getByRole("link", { name: input.externalOrderNumber, exact: true })).toBeVisible();
      const create = record.getByRole("link", { name: "Create invoice draft", exact: true });
      await expect(create).toHaveAttribute("href", new RegExp("delivery=" + booked.id));
      await create.click();
      const editor = page.getByTestId("sales-invoice-draft");
      const save = page.waitForResponse(r => r.url().endsWith(sales + "/invoice-drafts") && r.request().method() === "POST");
      await editor.getByRole("button", { name: "Save draft", exact: true }).click();
      const draft = await result<SalesInvoiceDraft>(await save);
      expect(draft).toMatchObject({ deliveryId: booked.id, lines: [{ lineId: booked.lines[0]!.lineId, quantity: 6 }] });
      await editor.getByRole("button", { name: "Issue invoice", exact: true }).click();
      const approval = page.getByRole("dialog", { name: "Issue invoice", exact: true });
      await approval.getByRole("combobox", { name: /issuer/i }).selectOption(scope.positions.issuerId);
      await approval.getByLabel("Issue date", { exact: true }).fill(new Date().toISOString().slice(0, 10));
      await approval.getByLabel(/^Due date/).fill(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
      await approval.getByRole("button", { name: "Preview issuance", exact: true }).click();
      const issue = page.waitForResponse(r => r.url().endsWith(sales + "/invoice-drafts/" + draft.id + "/issue") &&
        r.request().method() === "POST");
      await approval.getByRole("button", { name: "Confirm issue", exact: true }).click();
      const invoice = await result<SalesInvoiceIssueReceipt>(await issue);
      const pdf = await member(sales + "/invoices/" + invoice.id + "/pdf");
      expect(pdf.ok()).toBe(true);
      expect(createHash("sha256").update(await pdf.body()).digest("hex")).toBe(invoice.sha256);
      return invoice;
    });

    const payment = await test.step("F2 matches external payments to posted amounts and preserves the exact open balance", async () => {
      const finance = api + "/finance";
      const channel = scope.commerceOrigin.channels.find(row => row.type === "b2c")!;
      const post = async <T>(path: string, input: object) => result<T>(await member(path, "POST", input));
      await post(finance + "/setup", {});
      const { items: categories } = await result<{ items: { id: string; kind: string; name: string }[] }>(await member(finance + "/categories"));
      const revenue = categories.find(row => row.kind === "income" && row.name === "Revenue")!;
      const record = await result<{ invoiceFinanceCategoryNeeds: { id: string }[] }>(await member(sales + "/records/invoice/" + invoice.id));
      const { invoiceId } = await post<{ invoiceId: string }>(sales + "/invoices/" + invoice.id + "/accounting", {
        categories: Object.fromEntries(record.invoiceFinanceCategoryNeeds.map(({ id }) => [id, revenue.id])),
      });
      const records = await result<{ items: { kind: string; id: string }[] }>(
        await member(api + "/commerce/order-imports/" + imported.orderRef + "/native-records"),
      );
      expect(records.items).toContainEqual(expect.objectContaining({ kind: "invoice", id: invoiceId }));
      const source = await result(await member(api + "/commerce/lifecycle-context/invoice/" + invoiceId));
      expect(source).toMatchObject({ items: [{ id: imported.orderRef, externalOrderNumber: input.externalOrderNumber }] });
      const { items } = await result<{ items: { id: string; code: string }[] }>(await member(finance + "/accounts"));
      const accountId = items.find(row => row.code === "1000")!.id;
      const settlement = async () => result<{ openAmountMicros: string; allocations: { paymentId: string; amountMicros: string }[] }>(
        await member(finance + "/invoices/" + invoiceId),
      );
      const bookedPayment = (amountMicros: string) => post<{ paymentId: string }>(finance + "/payments", {
        direction: "incoming", accountId, date: new Date().toISOString().slice(0, 10), currency: "EUR", amountMicros,
        allocations: [{ invoiceId, amountMicros }],
      });
      const report = async (amount: string) => await scope.send(scope.connectors.b2c, "followUp", "/payment-evidence", {
        externalRef: "payment-" + randomUUID(), sourceRevision: "p1", sequence: 1, occurredAt: new Date().toISOString(),
        orderRef: imported.orderRef, status: "paid", amount, currency: "EUR", methodRef: input.paymentMethodRef,
      }) as { id: string; version: number; externalRef: string };
      const decide = (receipt: { id: string; version: number }, nativeRef: string) => member(
        api + "/commerce/channels/" + channel.channelId + "/lifecycle/receipts/" + receipt.id + "/decision", "POST",
        { expectedVersion: receipt.version, confirmed: true, reason: "Synthetic Finance reconciliation", outcome: "confirm", nativeRef },
      );
      const partial = await report("40.00");
      expect(await settlement()).toMatchObject({ openAmountMicros: "71400000", allocations: [] });
      const { paymentId } = await bookedPayment("40000000");
      const wrong = await report("40.01");
      await result(await decide(wrong, paymentId), 409);
      const matched = await result(await decide(partial, paymentId));
      expect(await result(await decide(partial, paymentId))).toEqual(matched);
      expect(await settlement()).toMatchObject({ openAmountMicros: "31400000", allocations: [{ paymentId, amountMicros: "40000000" }] });
      const remainder = await report("31.40");
      const final = await bookedPayment("31400000");
      await result(await decide(remainder, final.paymentId));
      const paid = await settlement();
      expect(paid.openAmountMicros).toBe("0");
      expect(paid.allocations).toHaveLength(2);
      expect(paid.allocations).toEqual(expect.arrayContaining([
        expect.objectContaining({ paymentId, amountMicros: "40000000" }),
        expect.objectContaining({ paymentId: final.paymentId, amountMicros: "31400000" }),
      ]));
      return { finance, accountId, paymentRef: partial.externalRef };
    });

    const returned = await test.step("R1 ties a partial return to the shipped parcel and quarantines the receipt", async () => {
      const channel = scope.commerceOrigin.channels.find(row => row.type === "b2c")!;
      const external = await scope.send(scope.connectors.b2c, "followUp", "/return-requests", {
        externalRef: input.externalOrderId + "-return", sourceRevision: "ret-1", sequence: 1,
        occurredAt: new Date().toISOString(), orderRef: imported.orderRef, reason: "Synthetic carrier return", handling: "replacement_requested",
        lines: [{ externalLineId: "line-1", quantity: "2", shipmentRef: parcels[0] }],
      }) as { id: string; version: number; objectRef: string };
      expect(await balance(scope, stock.itemId)).toMatchObject({ onHand: 0 });
      const path = api + "/commerce/channels/" + channel.channelId + "/lifecycle/receipts/" + external.id + "/decision";
      const decision = {
        expectedVersion: external.version, outcome: "confirm", confirmed: true, reason: "Synthetic Logistics approval",
        returnTransport: { carrier: "manual", service: "standard", mode: "road", packaging: "box",
          condition: "normal", weightGrams: 250, lengthMm: 200, widthMm: 100, heightMm: 80 },
      };
      const approved = await result(await member(path, "POST", decision));
      expect(await result(await member(path, "POST", decision))).toEqual(approved);
      const readReturn = async () => await scope.connectors.b2c.read("followUp", "/returns/" + external.objectRef) as
        { returns: { returnRef: string; state: string; received: number; disposed: number }[] };
      const before = await readReturn();
      expect(before.returns).toMatchObject([{ state: "requested", received: 0, disposed: 0 }]);
      const returnId = before.returns[0]!.returnRef;
      const arrival = await recordReceipt(page, {
        finance: api + "/finance", logistics: root + "/logistics", article: stock.sku,
      }, returnId, 2);
      expect(await balance(scope, stock.itemId)).toMatchObject({ onHand: 0, inspectionOnHand: 2 });
      const disposition = { requestId: randomUUID(), confirmed: true, lines: [
        { receiptId: arrival.id, lineId: arrival.lines[0]!.lineId, quantity: 1, result: "good", decision: "restock", reason: "Synthetic inspection passed" },
        { receiptId: arrival.id, lineId: arrival.lines[0]!.lineId, quantity: 1, result: "defective", decision: "keep_blocked", reason: "Synthetic defect" },
      ] };
      const dispositionPath = api + "/finance/returns/" + returnId + "/dispositions";
      const posted = await result(await member(dispositionPath, "POST", disposition));
      expect(await result(await member(dispositionPath, "POST", disposition))).toEqual(posted);
      expect(await balance(scope, stock.itemId)).toMatchObject({ onHand: 1, inspectionOnHand: 1 });
      expect((await readReturn()).returns).toMatchObject([{ received: 2, disposed: 2 }]);
      return { external, returnId };
    });

    await test.step("F3 links the correction and executed refund to the original Commerce order", async () => {
      const channel = scope.commerceOrigin.channels.find(row => row.type === "b2c")!;
      const post = async <T>(path: string, input: object) => result<T>(await member(path, "POST", input));
      const corrections = sales + "/invoices/" + invoice.id + "/corrections";
      const { lines } = await result<SalesInvoiceCorrectionContext>(await member(corrections));
      const issueDate = new Date().toISOString().slice(0, 10);
      const proposal = { kind: "value", taxTreatment: "original_tax", issueDate,
        reason: "Synthetic approved Commerce credit", lines: [{ positionId: lines[0]!.positionId, netAmount: "10.00" }] };
      const checked = await post<SalesInvoiceCorrectionPreview>(corrections + "/preview", proposal);
      expect(checked).toMatchObject({ netMicros: "10000000", taxMicros: "1900000", totalMicros: "11900000" });
      const correctionInput = { ...proposal, requestId: randomUUID(), approvalHash: checked.approvalHash, confirmed: true };
      const correction = await post<SalesInvoiceCorrection>(corrections, correctionInput);
      expect(correction).toMatchObject({ originalInvoiceId: invoice.id, customerCreditAmountMicros: "11900000",
        appliedAmountMicros: "0", customerCreditInvoiceId: expect.any(String) });
      expect(await post(corrections, correctionInput)).toEqual(correction);
      const creditPath = payment.finance + "/invoices/" + correction.customerCreditInvoiceId;
      const refunds = creditPath + "/refunds";
      const prepared = await post<FinanceRefundActionReceipt>(refunds, { requestId: randomUUID(),
        amountMicros: "11900000", reason: "Synthetic Commerce disbursement" });
      const refundPath = refunds + "/" + prepared.refundIntentId;
      await post(refundPath + "/approve", { requestId: randomUUID(), confirmed: true });

      const reported = await scope.send(scope.connectors.b2c, "followUp", "/refund-evidence", {
        externalRef: input.externalOrderId + "-refund", sourceRevision: "refund-1", sequence: 1,
        occurredAt: new Date().toISOString(), orderRef: imported.orderRef,
        returnRef: returned.external.objectRef, paymentRef: payment.paymentRef, amount: "11.90", currency: "EUR", status: "refunded",
      }) as { id: string; version: number };
      const decision = { expectedVersion: reported.version, confirmed: true, reason: "Synthetic Finance operator verified the payout",
        outcome: "confirm", nativeRef: prepared.refundIntentId };
      const evidencePath = api + "/commerce/channels/" + channel.channelId + "/lifecycle/receipts/" + reported.id + "/decision";
      await result(await member(evidencePath, "POST", decision), 409);
      const execution = { requestId: randomUUID(), confirmed: true, outcome: "executed",
        externalReference: input.externalOrderId + "-payout", accountId: payment.accountId, paidOn: issueDate };
      const paid = await post<FinanceRefundActionReceipt>(refundPath + "/outcome", execution);
      expect(paid).toMatchObject({ status: "executed", paymentId: expect.any(String) });
      expect(await post(refundPath + "/outcome", execution)).toEqual(paid);
      const matched = await post(evidencePath, decision);
      expect(await post(evidencePath, decision)).toEqual(matched);
      expect(await result(await member(creditPath))).toMatchObject({
        openAmountMicros: "0", allocations: [{ paymentId: paid.paymentId, amountMicros: "11900000" }],
      });
      const original = await member(sales + "/invoices/" + invoice.id + "/pdf");
      expect(createHash("sha256").update(await original.body()).digest("hex")).toBe(invoice.sha256);
    });

    await test.step("R1 accepts the remainder across both original parcels without double restocking", async () => {
      const channel = scope.commerceOrigin.channels.find(row => row.type === "b2c")!;
      const external = await scope.send(scope.connectors.b2c, "followUp", "/return-requests", {
        externalRef: input.externalOrderId + "-remaining-return", sourceRevision: "ret-1", sequence: 1,
        occurredAt: new Date().toISOString(), orderRef: imported.orderRef, reason: "Synthetic remaining quantities",
        lines: [{ externalLineId: "line-1", quantity: "1", shipmentRef: parcels[0] },
          { externalLineId: "line-1", quantity: "3", shipmentRef: parcels[1] }],
      }) as { id: string; version: number; objectRef: string };
      const path = api + "/commerce/channels/" + channel.channelId + "/lifecycle/receipts/" + external.id + "/decision";
      await result(await member(path, "POST", {
        expectedVersion: external.version, outcome: "confirm", confirmed: true, reason: "Synthetic Logistics approved remaining quantities",
        returnTransport: { carrier: "manual", service: "standard", mode: "road", packaging: "box",
          condition: "normal", weightGrams: 250, lengthMm: 200, widthMm: 100, heightMm: 80 },
      }));
      const projection = await scope.connectors.b2c.read("followUp", "/returns/" + external.objectRef) as
        { returns: { returnRef: string; received: number }[] };
      expect(projection.returns).toHaveLength(2);
      for (const { returnRef } of projection.returns) {
        const { lines } = await result<{ lines: [{ lineId: string; requestedQuantity: number }] }>(
          await member(api + "/finance/returns/" + returnRef),
        );
        await result(await member(api + "/finance/returns/" + returnRef + "/receipts", "POST", {
          requestId: randomUUID(), confirmed: true, lines: [{ lineId: lines[0].lineId, quantity: lines[0].requestedQuantity }],
        }));
      }
      const received = await scope.connectors.b2c.read("followUp", "/returns/" + external.objectRef) as
        { returns: { received: number }[] };
      expect(received.returns.map(row => row.received).sort()).toEqual([1, 3]);
      expect(await balance(scope, stock.itemId)).toMatchObject({ onHand: 1, inspectionOnHand: 5 });
    });

    await test.step("S1 closes an imported draft through the native cancellation decision", async () => {
      const pending = scope.order(stock.listings.marketplace!, 1, "guest");
      const draft = await scope.settled("marketplace", await scope.submit("marketplace", pending));
      const channel = scope.commerceOrigin.channels.find(row => row.type === "marketplace")!;
      const external = await scope.send(scope.connectors.marketplace, "followUp", "/cancellation-requests", {
        externalRef: pending.externalOrderId + "-cancel", sourceRevision: "cancel-1",
        sequence: 1, occurredAt: new Date().toISOString(), orderRef: draft.orderRef, reason: "Synthetic buyer cancellation",
      }) as { id: string; version: number };
      const review = await result<OrderReviewView>(await member(sales + "/order-reviews/" + draft.reviewId));
      const decision = api + "/commerce/channels/" + channel.channelId + "/lifecycle/receipts/" + external.id + "/decision";
      const request = { expectedVersion: external.version, expectedOrderVersion: review.orderVersion,
        confirmed: true, reason: "Synthetic operator confirmed the cancellation", outcome: "confirm" };
      const applied = await result(await member(decision, "POST", request));
      expect(await result(await member(decision, "POST", request))).toEqual(applied);
    });
    await test.step("R2 authorizes a no-charge replacement on the inspected Commerce return", async () => {
      const replacementPath = api + "/finance/returns/" + returned.returnId + "/replacements";
      const available = await result<CustomerReplacementContext>(await member(replacementPath));
      const eligible = available.eligible.find(line => line.inspectionResult === "defective");
      expect(eligible).toBeTruthy();
      const proposal = { dispositionLineId: eligible!.dispositionLineId, quantity: 1,
        reason: "Synthetic operator approves replacement alongside the recorded credit", resolution: "replacement_and_correction" };
      const checked = await result<CustomerReplacementPreview>(await member(replacementPath + "/preview", "POST", proposal));
      const input = { ...proposal, requestId: randomUUID(), confirmed: true, approvalHash: checked.approvalHash };
      const replacement = await result<CustomerReplacement>(await member(replacementPath, "POST", input));
      expect(replacement).toMatchObject({ originalOrderId: imported.orderId, originalDeliveryId: booked.id,
        returnCaseId: returned.returnId, quantity: 1 });
      expect(await result(await member(replacementPath, "POST", input))).toEqual(replacement);

      await page.goto(root + "/sales/record?kind=order&id=" + replacement.replacementOrderId);
      const record = page.getByTestId("sales-order-detail");
      await expect(record.getByText("No-charge replacement", { exact: true })).toBeVisible();
      await record.getByRole("button", { name: "Prepare delivery", exact: true }).click();
      const bookingPath = sales + "/orders/" + replacement.replacementOrderId + "/delivery-assistant/book";
      const delivered = page.waitForResponse(r => r.url().endsWith(bookingPath) && r.request().method() === "POST");
      await page.getByTestId("sales-delivery-assistant").getByRole("button", { name: "Book delivery", exact: true }).click();
      const saved = await delivered;
      const booking = await result<SalesDeliveryBooking>(saved);
      expect(booking.lines.map(line => Number(line.quantity))).toEqual([1]);
      expect(await result(await member(bookingPath, "POST", saved.request().postDataJSON()))).toEqual(booking);
      expect(await balance(scope, stock.itemId)).toMatchObject({ onHand: 0, reserved: 0, inspectionOnHand: 5 });
      const confirmed = await result<CustomerReplacementContext>(await member(replacementPath));
      expect(confirmed.approvals).toMatchObject([{ id: replacement.id, fulfillment: {
        deliveredQuantity: 1, openQuantity: 0, deliveries: [{ id: booking.id }],
      } }]);
      const overage = await result<{ error: { code: string } }>(
        await member(replacementPath, "POST", { ...input, requestId: randomUUID() }), 409,
      );
      expect(overage.error.code).toBe("RETURN_REPLACEMENT_QUANTITY_EXCEEDED");
    });

  } finally {
    scope.close();
  }
});

test("WF.09.1 B3, L2 and S2 observe the partial shipment and open-quantity rules", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  const scope = await commerceFixture(page);
  try {
    const { api, sales, member } = scope;
    const channel = scope.commerceOrigin.channels.find(row => row.type === "b2b")!;
    await scope.publishReviewRule({ kind: "source", key: channel.channelId }, { stock: "backorder", partialDelivery: false });
    const stock = await scope.stock(6);
    const input = scope.order(stock.listings.b2b!, 10, "business");
    const imported = await scope.settled("b2b", await scope.submit("b2b", input));
    const orderPath = sales + "/orders/" + imported.orderId;
    const reviewPath = sales + "/order-reviews/" + imported.reviewId;
    const review = () => member(reviewPath).then(result<OrderReviewView>);
    const initial = await review();
    await result(await member(reviewPath + "/recheck", "POST", { expectedVersion: initial.version }));
    await expect.poll(async () => (await review()).canRelease, { timeout: 45_000 }).toBe(true);
    await result(await member(reviewPath + "/release", "POST", {
      expectedVersion: (await review()).version, reason: "Synthetic operator accepted an explicit backorder",
    }));
    const readiness = () => member(orderPath + "/shipping-readiness").then(result<SalesShippingReadiness>);
    const blocked = await readiness();
    expect(blocked).toMatchObject({ state: "blocked", partialDeliveryAllowed: false,
      reasons: expect.arrayContaining(["PARTIAL_DELIVERY_DISABLED"]) });
    expect(await balance(scope, stock.itemId)).toMatchObject({ onHand: 6, reserved: 6 });
    await result(await member(orderPath + "/shipping-readiness/policy", "PUT", {
      expectedPolicyVersion: blocked.policyVersion, partialDeliveryAllowed: true,
    }));
    const first = await book(page, scope, imported.orderId!, 6);
    expect(await balance(scope, stock.itemId)).toMatchObject({ onHand: 0, reserved: 0 });

    const current = await readiness();
    expect(current.lines.map(line => Number(line.outstanding))).toEqual([4]);
    await stock.receive(4);
    await expect.poll(async () => (await readiness()).lines.map(line => Number(line.ready)), { timeout: 45_000 }).toEqual([4]);
    const rest = await book(page, scope, imported.orderId!, 4);
    expect(rest.id).not.toBe(first.id);
    expect(await balance(scope, stock.itemId)).toMatchObject({ onHand: 0, reserved: 0 });
    const after = await result<SalesDispatchDetail>(await member(sales + "/dispatch-workspace/" + imported.orderId));
    expect(after.lines).toMatchObject([{ outstanding: 0, delivered: 10 }]);
    expect(after.lines).toHaveLength(1);

    // A second Commerce order retains its already booked delivery after a partial cancellation.
    const short = await scope.stock(3);
    const candidate = scope.order(short.listings.b2b!, 5, "business");
    const pending = await scope.settled("b2b", await scope.submit("b2b", candidate));
    const pendingReviewPath = sales + "/order-reviews/" + pending.reviewId;
    const pendingReview = () => member(pendingReviewPath).then(result<OrderReviewView>);
    await result(await member(pendingReviewPath + "/recheck", "POST", { expectedVersion: (await pendingReview()).version }));
    await expect.poll(async () => (await pendingReview()).canRelease, { timeout: 45_000 }).toBe(true);
    await result(await member(pendingReviewPath + "/release", "POST", {
      expectedVersion: (await pendingReview()).version, reason: "Synthetic split fulfillment",
    }));
    const partialPath = sales + "/orders/" + pending.orderId + "/shipping-readiness";
    const policy = await member(partialPath).then(result<SalesShippingReadiness>);
    await result(await member(partialPath + "/policy", "PUT", {
      expectedPolicyVersion: policy.policyVersion, partialDeliveryAllowed: true,
    }));
    await book(page, scope, pending.orderId!, 3);
    const before = await member(partialPath).then(result<SalesShippingReadiness>);
    const cancellation = await scope.send(scope.connectors.b2b, "followUp", "/cancellation-requests", {
      externalRef: candidate.externalOrderId + "-cancel", sourceRevision: "cancel-1",
      sequence: 1, occurredAt: new Date().toISOString(), orderRef: pending.orderRef,
      reason: "Synthetic buyer cancels one undelivered unit", lines: [{ externalLineId: "line-1", quantity: "1" }],
    }) as { id: string; version: number };
    const path = api + "/commerce/channels/" + channel.channelId + "/lifecycle/receipts/" + cancellation.id + "/decision";
    const decision = { expectedVersion: cancellation.version, expectedOrderVersion: before.orderVersion,
      confirmed: true, reason: "Synthetic Sales approves only the open quantity", outcome: "confirm" };
    const confirmed = await result(await member(path, "POST", decision));
    expect(await result(await member(path, "POST", decision))).toEqual(confirmed);
    const order = await result<SalesDispatchDetail>(await member(sales + "/dispatch-workspace/" + pending.orderId));
    expect(order.lines).toMatchObject([{ outstanding: 1, delivered: 3 }]);
    expect(await balance(scope, short.itemId)).toMatchObject({ onHand: 0, reserved: 0 });
  } finally {
    scope.close();
  }
});

test("WF.09.1 I1 and U1 retain the real import under Studio changes and revoke access in an open session", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await signIn(page);
  const scope = await commerceFixture(page);
  try {
    const { api, root, member } = scope;
    const stock = await scope.stock(1);
    const input = scope.order(stock.listings.b2c!, 1);
    const draft = await scope.settled("b2c", await scope.submit("b2c", input));
    const { items } = await result<{ items: { id: string; name: string }[] }>(await member(
      api + "/sales/customers?q=" + encodeURIComponent(input.customer.name),
    ));
    const customer = items.find(row => row.name === input.customer.name);
    expect(customer).toBeTruthy();
    const card = root + "/sales/customers?customer=" + customer!.id + "&studioSection=commerce";
    const native = process.env.E2E_AP08_MODE === "native";
    if (!native) {
      await page.goto(card);
      await expect(page.getByTestId("commerce-partner-context").getByText(input.customer.externalCustomerId!, { exact: true })).toBeVisible();
    }

    const orderView = root + "/commerce/order-imports?receipt=" + draft.id;
    const showOrder = async () => {
      await page.goto(orderView);
      await expect(page.getByRole("heading", { name: input.externalOrderNumber, exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Open in Sales", exact: true }))
        .toHaveAttribute("href", new RegExp("id=" + draft.orderId));
    };
    await showOrder();
    if (!native) {
      const endpoint = api + "/studio/tables/commerce.order-imports";
      type State = { revision: number; published: { revision: number } | null; standardLayout: StudioTableLayout };
      const initial = await result<State>(await member(endpoint));
      const [first, ...rest] = initial.standardLayout.columns;
      expect(first).toBeTruthy();
      const layout = { ...initial.standardLayout, columns: [{ ...first!, width: first!.width + 10 }, ...rest] };
      const edited = await result<State>(await member(endpoint + "/draft", "PUT", { expectedRevision: initial.revision, layout }));
      const active = async () => result(await member(endpoint + "/active"));
      expect(await active()).toMatchObject({ source: "standard" });
      const published = await result<State>(await member(endpoint + "/publish", "POST", { expectedRevision: edited.revision }));
      expect(await active()).toMatchObject({ source: "published", layout });
      await showOrder();
      const standard = await result<State>(await member(endpoint + "/restore-standard", "POST", { expectedRevision: published.revision }));
      expect(await active()).toMatchObject({ source: "standard" });
      await result<State>(await member(endpoint + "/restore", "POST", {
        expectedRevision: standard.revision, revision: published.published!.revision,
      }));
      expect(await active()).toMatchObject({ source: "published", layout });
      await showOrder();
    }

    await test.step("F2 reconciles a reported marketplace commission through the live ERP detail", async () => {
      const marketplace = scope.order(stock.listings.marketplace!, 1, "guest");
      const imported = await scope.settled("marketplace", await scope.submit("marketplace", marketplace));
      const channel = scope.commerceOrigin.channels.find(row => row.type === "marketplace")!;
      const externalRef = marketplace.externalOrderId + "-commission";
      const receipt = await scope.send(scope.connectors.marketplace, "followUp", "/fee-evidence", {
        externalRef, sourceRevision: "fee-1", sequence: 1, occurredAt: new Date().toISOString(),
        orderRef: imported.orderRef, settlementRef: "synthetic-settlement", feeType: "commission",
        effect: "charge", amount: "1.00", tax: "0.19", gross: "1.19", currency: "EUR",
      }) as { id: string };
      expect(await scope.connectors.marketplace.read("followUp", "/fee-evidence/" + receipt.id))
        .toMatchObject({ nativeStatus: null });

      const finance = api + "/finance";
      await result(await member(finance + "/setup", "POST", {}));
      const { items } = await result<{ items: { id: string; code: string }[] }>(await member(finance + "/accounts"));
      const journal = await result<{ entryId: string }>(await member(finance + "/entries", "POST", {
        kind: "adjustment", currency: "EUR", date: new Date().toISOString().slice(0, 10), rateOverride: "1",
        memo: "Synthetic marketplace commission", lines: [
          { accountId: items.find(row => row.code === "6000")!.id, side: "debit", amount: "1.00" },
          { accountId: items.find(row => row.code === "1000")!.id, side: "credit", amount: "1.00" },
        ],
      }));
      await page.goto(root + "/commerce/order-lifecycle?kind=fee&channel=" + channel.channelId + "&receipt=" + receipt.id);
      await expect(page.getByRole("heading", { name: externalRef, exact: true })).toBeVisible();
      await expect(page.getByText("Settlement reference · synthetic-settlement", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Open in Sales", exact: true }))
        .toHaveAttribute("href", new RegExp("id=" + imported.orderId));
      await page.getByLabel("Reference of the checked ERP transaction").fill(journal.entryId);
      await page.getByLabel("Decision notes").fill("Synthetic operator verified existing commission");
      await page.getByLabel("I have checked the request and its ERP references.").check();
      const saved = page.waitForResponse(response => response.url().endsWith("/receipts/" + receipt.id + "/decision") &&
        response.request().method() === "POST");
      await page.getByRole("button", { name: "Save decision", exact: true }).click();
      expect(await result(await saved)).toMatchObject({ status: "applied" });
      await expect.poll(() => scope.connectors.marketplace.read("followUp", "/fee-evidence/" + receipt.id))
        .toMatchObject({ nativeStatus: "posted", receipt: { status: "applied" } });
    });

    const limited = await browser.newContext({ baseURL: new URL(page.url()).origin });
    try {
      const editor = await limited.newPage();
      await signIn(editor, scope.editor);
      await editor.goto(orderView);
      await expect(editor.getByRole("heading", { name: input.externalOrderNumber, exact: true })).toBeVisible();
      const endpoint = api + "/commerce/order-imports?receiptId=" + draft.id;
      expect((await editor.request.get(endpoint)).status()).toBe(200);
      await result(await member(api + "/members/" + scope.editor.id, "PUT", {
        role: "editor", moduleRoles: { commerce: "none" },
      }));
      const denied = await editor.request.get(endpoint);
      expect([403, 404]).toContain(denied.status());
      await editor.reload();
      await expect(editor.getByRole("heading", { name: input.externalOrderNumber, exact: true })).toHaveCount(0);
    } finally {
      await limited.close();
    }
  } finally {
    scope.close();
  }
});
