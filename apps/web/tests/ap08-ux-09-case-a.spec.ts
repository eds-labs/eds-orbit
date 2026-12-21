import {
  chooseSalesCustomer,
  chooseSalesStockPosition,
} from "./ap08-search-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import type {
  SalesDeliveryBooking,
  SalesDeliveryPreview,
} from "../../../packages/schemas/src/sales-delivery-assistant";
import type { SalesDocumentFlow } from "../../../packages/schemas/src/sales-document-flow";
import type {
  SalesInvoiceDraft,
  SalesInvoiceDraftGroups,
  SalesInvoiceDraftPreview,
} from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesOfferDetailMeta } from "../../../packages/schemas/src/sales-offer-list";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import { revealDocumentActions } from "./ap08-header-helpers";
import { body, fixture, mutate, responseFor } from "./ap08-invoice-helpers";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  !process.env.E2E_AP08_MODE ||
    process.env.E2E_AP08_INVOICE_ISSUANCE !== "1" ||
    !existsSync(SEED),
  "needs the isolated AP08 Sales fixture with invoice issuance",
);

test("A: sells from an accepted offer, delivers 6 plus 4, invoices once and receives payment", async ({
  page,
}, testInfo) => {
  test.setTimeout(155_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { api, sales, customerId, issuerId } = fixture();
  const finance = api.replace(/\/sales$/u, "");
  const inventory = finance.replace(/\/finance$/u, "/inventory/items");
  const totals = { net: "1000.00", tax: "190.00", gross: "1190.00" };
  const article = "Synthetic AP08 UX stocked position";
  const issueDay = new Date().toISOString().slice(0, 10);
  const dueDay = new Date(Date.now() + 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const screenshot = (label: string) =>
    page.screenshot({
      path: testInfo.outputPath(label + ".png"),
      animations: "disabled",
    });
  await body(await mutate(page, finance + "/setup", {}));
  await body(
    await mutate(page, finance + "/fx-rates", {
      date: issueDay,
      currency: "USD",
      perEur: "1.100000",
    }),
  );
  const stock = await body<{ id: string }>(
    await mutate(page, inventory, {
      sku: `UX09-${randomUUID().slice(0, 8).toUpperCase()}`,
      variant: article,
      unit: "piece",
      location: "AP08 UX acceptance stock",
    }),
  );
  async function stockIn(delta: number) {
    await body(
      await mutate(page, `${inventory}/${stock.id}/movements`, {
        externalKey: randomUUID(),
        kind: "receipt",
        delta,
        reason: "Synthetic UX acceptance receipt",
      }),
    );
  }
  await stockIn(6);

  const fullOffer = page.getByTestId("sales-offer-detail");
  const fullOrder = page.getByTestId("sales-order-detail");
  const offer =
    await test.step("Release and accept the offer, then open its order", async () => {
      await page.goto(sales + "/offers");
      await page.getByRole("link", { name: "New offer", exact: true }).click();
      const form = page.getByRole("form", {
        name: /^(offer|Edit offer draft)$/u,
      });
      await chooseSalesCustomer(
        form.getByRole("combobox", { name: "Customer", exact: true }),
        `customer:${customerId}`,
      );
      await form
        .getByLabel("Recipient name", { exact: true })
        .fill("Synthetic AP08 UX Sales");
      await form
        .getByLabel("Billing address", { exact: true })
        .fill("9 Acceptance Lane, 10115 Berlin");
      await form.getByLabel("Country code", { exact: true }).fill("DE");
      await form.getByLabel("Valid through", { exact: true }).fill(dueDay);
      await chooseSalesStockPosition(positionLine(form), stock.id);
      await form.getByLabel("Quantity", { exact: true }).fill("10");
      await form.getByLabel("Net unit price", { exact: true }).fill("100.00");
      await openPositionDetails(positionLine(form));
      await form.getByLabel("Tax rate (%)", { exact: true }).fill("19");
      await expect(
        form.getByLabel("Item name on document", { exact: true }),
      ).toHaveValue(article);
      const saved = responseFor(page, api + "/offers", "POST");
      await form
        .getByRole("button", { name: "Save draft", exact: true })
        .click();
      const offer = await body<{
        id: string;
        revision: number;
        snapshot: { lines: [{ id: string }] };
      }>(await saved);
      const offerPath = `${api}/offers/${offer.id}`;
      const readOffer = () =>
        page.request.get(offerPath).then(body<SalesOfferDetailMeta>);
      expect(await readOffer()).toMatchObject({
        id: offer.id,
        status: "draft",
        orderId: null,
        releasedAt: null,
        acceptedAt: null,
      });
      await page
        .getByRole("link", { name: "Review offer", exact: true })
        .click();
      await expect(fullOffer).toBeVisible();
      async function confirmAction<T>(label: string, suffix: string) {
        await revealDocumentActions(fullOffer, label);
        await fullOffer
          .getByRole("button", { name: label, exact: true })
          .click();
        const confirmation = responseFor(
          page,
          `${api}/offers/${offer.id}/${suffix}`,
          "POST",
        );
        await page
          .getByRole("dialog", { name: label, exact: true })
          .getByRole("button", { name: "Confirm", exact: true })
          .click();
        return body<T>(await confirmation);
      }
      await confirmAction("Release offer", "release");
      expect(await readOffer()).toMatchObject({
        status: "released",
        orderId: null,
        acceptedAt: null,
      });
      await confirmAction("Record acceptance", "accept");
      expect(await readOffer()).toMatchObject({
        status: "accepted",
        orderId: null,
      });
      const order = await confirmAction<{
        id: string;
        offerId: string;
        status: string;
        lines: [{ id: string }];
      }>("Create order", "order");
      expect(order).toMatchObject({
        offerId: offer.id,
        status: "open",
        lines: [{ itemId: stock.id, quantity: 10, delivered: 0 }],
      });
      expect(
        await body(await mutate(page, offerPath + "/order", {})),
      ).toMatchObject({
        id: order.id,
        offerId: offer.id,
      });
      expect(await readOffer()).toMatchObject({ orderId: order.id });
      await expect(page).toHaveURL(new RegExp(`kind=order.*id=${order.id}`));
      await page.goto(`${sales}/record?kind=offer&id=${offer.id}`);
      const openOrder = fullOffer.getByRole("link", {
        name: "Open order",
        exact: true,
      });
      await expect(openOrder).toBeVisible();
      await screenshot("A1-accepted-offer-with-order");
      await openOrder.click();
      const record = await body<SalesRecord>(
        await page.request.get(`${api}/records/order/${order.id}`),
      );
      expect(record).toMatchObject({
        source: { id: offer.id, revision: offer.revision },
        release: { source: "offer", revision: offer.revision },
        lines: [
          { sourceOfferLineId: offer.snapshot.lines[0].id, unitNet: "100.00" },
        ],
      });
      return { ...offer, order };
    });
  const { order } = offer;
  const lineId = order.lines[0].id;
  const orderPath = `${api}/orders/${order.id}`;
  const orderURL = `${sales}/record?kind=order&id=${order.id}`;
  const assistantPath = `${orderPath}/delivery-assistant`;
  async function bookDelivery(quantity: number, outstanding: number) {
    await revealDocumentActions(fullOrder, "Prepare delivery");
    await fullOrder
      .getByRole("button", { name: "Prepare delivery", exact: true })
      .click();
    const assistant = page.getByTestId("sales-delivery-assistant");
    const previewing = responseFor(page, assistantPath + "/preview", "POST");
    await assistant
      .getByRole("button", { name: "Preview delivery", exact: true })
      .click();
    const preview = await body<SalesDeliveryPreview>(await previewing);
    expect(preview.lines).toMatchObject([
      { lineId, quantity, outstanding, remaining: outstanding - quantity },
    ]);
    if (outstanding === 10) await screenshot("A2-partial-delivery-review");
    const booking = responseFor(page, assistantPath + "/book", "POST");
    await assistant
      .getByRole("button", { name: "Book delivery", exact: true })
      .click();
    const booked = await booking;
    const delivery = await body<SalesDeliveryBooking>(booked);
    expect(delivery.lines).toEqual([{ lineId, quantity }]);
    expect(
      await body(
        await mutate(
          page,
          assistantPath + "/book",
          booked.request().postDataJSON(),
        ),
      ),
    ).toEqual(delivery);
    await assistant
      .getByRole("link", { name: "Open delivery note", exact: true })
      .click();
    await expect(
      page.getByTestId("sales-delivery-detail").getByRole("heading", {
        name: delivery.reference,
        exact: true,
      }),
    ).toBeVisible();
    return delivery;
  }
  const deliveries =
    await test.step("Book the available six pieces and the four-piece remainder", async () => {
      const first = await bookDelivery(6, 10);
      expect(await body(await page.request.get(orderPath))).toMatchObject({
        status: "open",
        lines: [{ delivered: 6, outstanding: 4, reserved: 0 }],
      });
      await stockIn(4);
      await page.goto(orderURL);
      const second = await bookDelivery(4, 4);
      expect(await body(await page.request.get(orderPath))).toMatchObject({
        status: "closed",
        lines: [{ delivered: 10, outstanding: 0, reserved: 0 }],
      });
      const record = await body<SalesRecord>(
        await page.request.get(`${api}/records/order/${order.id}`),
      );
      expect(record.shippingStatus).toBeUndefined();
      const { items } = await body<{
        items: { id: string; onHand: number; reserved: number }[];
      }>(await page.request.get(inventory));
      expect(items.find(({ id }) => id === stock.id)).toMatchObject({
        onHand: 0,
        reserved: 0,
      });
      return [first, second];
    });

  const invoice =
    await test.step("Review both deliveries, repair a blank quantity and issue one invoice", async () => {
      await page
        .getByRole("link", { name: "Back to delivery notes", exact: true })
        .click();
      await page
        .getByRole("button", {
          name: "Select deliveries for invoicing",
          exact: true,
        })
        .click();
      for (const delivery of deliveries) {
        await page
          .getByRole("checkbox", {
            name: `Select delivery ${delivery.reference}`,
            exact: true,
          })
          .check();
      }
      const groupResult = responseFor(
        page,
        api + "/invoice-drafts/group-context",
        "GET",
      );
      await page
        .getByRole("button", { name: "Review invoice groups", exact: true })
        .click();
      const grouped = await body<SalesInvoiceDraftGroups>(await groupResult);
      expect(grouped.groups).toHaveLength(1);
      expect(grouped.groups[0]?.deliveryIds).toEqual(
        expect.arrayContaining(deliveries.map(({ id }) => id)),
      );
      const opening = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          deliveries.some(
            ({ id }) =>
              new URL(response.url()).pathname ===
              `${api}/deliveries/${id}/invoice-draft-preview`,
          ),
      );
      await page
        .getByRole("dialog", { name: "Invoice groups", exact: true })
        .getByRole("link", { name: "Create draft for group 1", exact: true })
        .click();
      const prepared = await body<SalesInvoiceDraftPreview>(await opening);
      expect(prepared.totals).toEqual(totals);
      const editor = page.getByTestId("sales-invoice-draft");
      for (const [index, delivery] of deliveries.entries()) {
        await expect(
          editor.getByTestId("sales-invoice-draft-sources"),
        ).toContainText(delivery.reference);
        expect(prepared.lines).toContainEqual(
          expect.objectContaining({
            deliveryId: delivery.id,
            lineId,
            quantity: index === 0 ? 6 : 4,
          }),
        );
      }
      const remainder = editor
        .locator(`[data-invoice-source-delivery="${deliveries[1]!.id}"]`)
        .getByRole("textbox", { name: /^Invoice quantity for /u });
      await expect(remainder).toHaveValue("4");
      await remainder.fill("");
      const save = editor.getByRole("button", {
        name: "Save draft",
        exact: true,
      });
      await expect(save).toBeDisabled();
      await remainder.fill("4");
      const saving = responseFor(page, api + "/invoice-drafts", "POST");
      await save.click();
      const draft = await body<SalesInvoiceDraft>(await saving);
      const issue = `${api}/invoice-drafts/${draft.id}`;
      await editor
        .getByRole("button", { name: "Issue invoice", exact: true })
        .click();
      const approval = page.getByRole("dialog", {
        name: "Issue invoice",
        exact: true,
      });
      await approval
        .getByRole("combobox", { name: /issuer/i })
        .selectOption(issuerId);
      await approval.getByLabel("Issue date", { exact: true }).fill(issueDay);
      await approval.getByLabel(/^Due date/).fill(dueDay);
      const previewing = responseFor(page, issue + "/issue-preview", "POST");
      await approval
        .getByRole("button", { name: "Preview issuance", exact: true })
        .click();
      const reviewed = await body<SalesInvoiceIssuePreview>(await previewing);
      expect(reviewed.totals).toEqual(totals);
      expect(
        reviewed.deliverySources?.map(({ deliveryId }) => deliveryId),
      ).toEqual(expect.arrayContaining(deliveries.map(({ id }) => id)));
      await screenshot("A3-consolidated-invoice-review");
      const issuing = responseFor(page, issue + "/issue", "POST");
      await approval
        .getByRole("button", { name: "Confirm issue", exact: true })
        .click();
      const receipt = await body<SalesInvoiceIssueReceipt>(await issuing);
      await expect(
        page.getByTestId("sales-invoice-detail").getByRole("heading", {
          name: receipt.number,
          exact: true,
        }),
      ).toBeVisible();
      const record = await body<SalesRecord>(
        await page.request.get(`${api}/records/invoice/${receipt.id}`),
      );
      expect(record.invoiceSourceState).toBe("verified");
      for (const [index, delivery] of deliveries.entries()) {
        expect(record.invoiceAllocations).toContainEqual(
          expect.objectContaining({
            orderId: order.id,
            orderLineId: lineId,
            deliveryId: delivery.id,
            quantity: index === 0 ? 6 : 4,
          }),
        );
      }
      return receipt;
    });

  await test.step("Post and pay the linked receivable, then reopen the order document flow", async () => {
    const fullInvoice = page.getByTestId("sales-invoice-detail");
    await revealDocumentActions(fullInvoice, "Hand off to Finance");
    await fullInvoice
      .getByRole("button", { name: "Hand off to Finance", exact: true })
      .click();
    const handoff = page.getByRole("dialog", {
      name: "Hand off to Finance",
      exact: true,
    });
    const needs = await body<SalesRecord>(
      await page.request.get(`${api}/records/invoice/${invoice.id}`),
    );
    expect(needs.invoiceFinanceCategoryNeeds).toHaveLength(2);
    for (const position of [1, 2]) {
      await handoff
        .getByRole("combobox", {
          name: `Income category for ${article} (line ${position})`,
          exact: true,
        })
        .selectOption({ label: "Revenue" });
    }
    await screenshot("A4-finance-handoff-position-labels");
    const posting = responseFor(
      page,
      `${api}/invoices/${invoice.id}/accounting`,
      "POST",
    );
    await handoff
      .getByRole("button", { name: "Confirm Finance handoff", exact: true })
      .click();
    const { invoiceId } = await body<{ invoiceId: string }>(await posting);
    const settlement = page.getByTestId("sales-invoice-settlement");
    const financeLink = settlement.getByRole("link", {
      name: "Record payment in Finance",
      exact: true,
    });
    await expect(financeLink).toHaveAttribute(
      "href",
      new RegExp(`invoice=${invoiceId}$`, "u"),
    );
    await financeLink.click();
    const financeRecord = page.getByTestId("finance-invoice-detail");
    await expect(
      financeRecord.getByRole("heading", { name: invoice.number, exact: true }),
    ).toBeVisible();
    await financeRecord
      .getByRole("button", { name: "Record payment", exact: true })
      .click();
    const payment = financeRecord.getByRole("form", {
      name: "Record payment",
      exact: true,
    });
    const bank = (
      await body<{ items: { id: string; code: string }[] }>(
        await page.request.get(finance + "/accounts"),
      )
    ).items.find(({ code }) => code === "1000")!;
    await payment.locator("#finance-payment-account").selectOption(bank.id);
    await payment.locator("#finance-payment-date").fill(issueDay);
    await payment.locator("#finance-payment-amount").fill(totals.gross);
    await payment.locator("#finance-payment-allocation-0").fill(totals.gross);
    const recording = responseFor(page, finance + "/payments", "POST");
    await payment
      .getByRole("button", { name: "Record payment", exact: true })
      .click();
    const response = await recording;
    const { paymentId } = await body<{ paymentId: string }>(response);
    expect(response.request().postDataJSON()).toMatchObject({
      amountMicros: "1190000000",
      allocations: [{ invoiceId, amountMicros: "1190000000" }],
    });
    await page.goto(`${sales}/record?kind=invoice&id=${invoice.id}`);
    await expect(settlement.getByTestId("sales-open-amount")).toHaveText(
      "0.00 EUR",
    );
    const paid = await body<SalesRecord>(
      await page.request.get(`${api}/records/invoice/${invoice.id}`),
    );
    expect(paid).toMatchObject({
      accountingStatus: "posted",
      settlement: {
        status: "paid",
        totalMicros: "1190000000",
        openAmountMicros: "0",
        payments: [{ amountMicros: "1190000000", voidedAt: null }],
      },
    });
    await page.goto(orderURL);
    await page
      .getByRole("navigation", { name: "Layout sections", exact: true })
      .getByRole("button", { name: "Document flow", exact: true })
      .click();
    const flow = await body<SalesDocumentFlow>(
      await page.request.get(orderPath + "/document-flow"),
    );
    expect(flow).toMatchObject({ deliveryStatus: "delivered", partial: false });
    expect(flow.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: `offer:${offer.id}`,
          to: `order:${order.id}`,
        }),
        ...deliveries.map(({ id }) =>
          expect.objectContaining({
            from: `delivery:${id}`,
            to: `invoice:${invoice.id}`,
          }),
        ),
        expect.objectContaining({
          from: `invoice:${invoice.id}`,
          to: `payment:${paymentId}`,
        }),
      ]),
    );
    const diagram = page.getByTestId("sales-order-document-flow");
    await expect(diagram).toContainText(invoice.number);
    await screenshot("A5-order-flow-from-offer");
    const paymentNode = diagram
      .getByTestId("sales-document-flow-node")
      .and(
        diagram.locator(
          `[data-node-kind="payment"][data-node-id="${paymentId}"]`,
        ),
      );
    await paymentNode.click();
    await expect(paymentNode).toHaveAttribute("aria-pressed", "true");
    await screenshot("A6-order-flow-through-payment");
    writeFileSync(
      testInfo.outputPath("offer-to-payment-evidence.json"),
      JSON.stringify(
        {
          offerId: offer.id,
          revision: offer.revision,
          offerLineId: offer.snapshot.lines[0].id,
          orderId: order.id,
          lineId,
          stockId: stock.id,
          deliveries,
          salesInvoiceId: invoice.id,
          financeInvoiceId: invoiceId,
          paymentId,
          totals,
          settlement: paid.settlement,
          documentFlowEdges: flow.edges,
        },
        null,
        2,
      ) + "\n",
    );
  });
});
