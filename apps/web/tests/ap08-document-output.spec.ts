import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOutput } from "../../../packages/schemas/src/sales-document-output";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesOrderConfirmation } from "../../../packages/schemas/src/sales-order-confirmation";
import {
  walkStudioNodes,
  type StudioView,
} from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesDeliveryDetailStudioView,
  salesDeliveryQuickStudioView,
} from "../../../packages/studio/src/sales-deliveries";
import {
  salesInvoiceDetailStudioView,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import {
  salesOfferDetailStudioView,
  salesOfferQuickStudioView,
} from "../../../packages/studio/src/sales-offer-editor";
import { salesOrderConfirmationStudioView } from "../../../packages/studio/src/sales-order-confirmation";
import { revealDocumentActions } from "./ap08-header-helpers";
import { body, createDelivery, fixture, mutate } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_OUTPUT !== "1" || !existsSync(SEED),
  "needs the isolated AP08.36 fixture",
);

const opener = (page: Page) =>
  page.getByRole("button", {
    name: "Send by email",
    exact: true,
  });
const status = (page: Page) =>
  page.getByTestId("sales-document-dispatch-status");
const projectApi = () => fixture().api.replace(/\/finance\/sales$/u, "");

async function issuedDocuments(page: Page) {
  const { api, issuerId } = fixture();
  const { delivery, order, lineId } = await createDelivery(page, 4);
  const orderPath = api + "/orders/" + order.id;
  const { orderRevision } = await body<{ orderRevision: number }>(
    await page.request.get(orderPath),
  );
  expect(orderRevision).toBeTruthy();
  const confirmation = await body<SalesOrderConfirmation>(
    await mutate(page, orderPath + "/confirmations", {
      expectedRevision: orderRevision,
      issuerReleaseId: issuerId,
      confirmed: true,
    }),
  );
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, api + "/invoice-drafts", {
      requestId: randomUUID(),
      deliveryId: delivery.id,
      currency: "EUR",
      lines: [{ lineId, quantity: 4 }],
    }),
  );
  const draftPath = api + "/invoice-drafts/" + draft.id;
  const issue = {
    expectedVersion: draft.version,
    issuerReleaseId: issuerId,
    issueDate: "2026-12-12",
    dueDate: "2027-01-11",
  };
  const reviewed = await body<SalesInvoiceIssuePreview>(
    await mutate(page, draftPath + "/issue-preview", issue),
  );
  const invoice = await body<SalesInvoiceIssueReceipt>(
    await mutate(page, draftPath + "/issue", {
      ...issue,
      requestId: randomUUID(),
      confirmed: true,
      approvalHash: reviewed.approvalHash,
    }),
  );
  return { confirmation, delivery, invoice, order };
}

test("reviews the exact PDF and checks a lost send response without a duplicate", async ({
  page,
}, testInfo) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales, customerId } = fixture();
  const { invoice } = await issuedDocuments(page);
  const base = api + "/output/invoice/" + invoice.id;
  const route = sales + "/record?kind=invoice&id=" + invoice.id;
  await page.goto(route);

  const first = await body<SalesOutput>(await page.request.get(base));
  const original = await page.request.get(base + "/pdf");
  expect(original.status()).toBe(200);
  expect(original.headers()["content-disposition"]).toMatch(/^inline;/u);
  expect(
    createHash("sha256")
      .update(await original.body())
      .digest("hex"),
  ).toBe(first.document.sha256);
  const customer = await body<{ name: string }>(
    await page.request.get(projectApi() + "/sales/customers/" + customerId),
  );
  expect(first.document.recipient).toBe(customer.name);

  await revealDocumentActions(page);
  await opener(page).click();
  const dialog = page.getByRole("dialog", {
    name: "Send by email",
  });
  const preview = dialog.getByTestId("sales-document-output-preview");
  await expect(preview).toContainText(first.document.filename);
  await expect(preview).toContainText(first.document.language);
  await expect(
    preview.getByRole("link", { name: "Open PDF preview" }),
  ).toHaveAttribute("href", base + "/pdf?sha256=" + first.document.sha256);
  for (const width of [320, 390, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(preview).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("document-dispatch-mobile.png"),
      });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await dialog
    .getByRole("textbox", { name: "Email recipient", exact: true })
    .fill("dispatch@example.invalid");
  await dialog.getByRole("button", { name: "Review email" }).click();
  await expect(dialog.getByTestId("sales-document-email-review")).toContainText("dispatch@example.invalid");
  let confirmations = 0;
  let attemptKey: string | undefined;
  await page.route(
    (url) => url.pathname === base + "/sends",
    async (intercepted) => {
      confirmations++;
      attemptKey = intercepted.request().postDataJSON().idempotencyKey;
      const response = await intercepted.fetch();
      expect(response.status(), await response.text()).toBe(200);
      await intercepted.abort("failed");
    },
  );
  await dialog.getByRole("button", { name: "Send email now", exact: true }).click();
  const statusCheck = dialog.getByRole("button", { name: "Check email status", exact: true });
  await expect(statusCheck).toBeVisible();
  expect(attemptKey).toBeTruthy();
  const storageContainsRecipient = await page.evaluate(() =>
    [sessionStorage, localStorage].some((storage) =>
      Array.from({ length: storage.length }, (_, index) => storage.key(index))
        .some((key) => key && storage.getItem(key)?.includes("dispatch@example.invalid")),
    ),
  );
  expect(storageContainsRecipient).toBe(false);
  await page.reload();
  await revealDocumentActions(page);
  await opener(page).click();
  await expect(statusCheck).toBeVisible();
  const reconciled = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `${base}/sends/${attemptKey}/reconcile` &&
      response.request().method() === "POST",
  );
  await statusCheck.click();
  expect((await reconciled).status()).toBe(200);
  expect(confirmations).toBe(1);
  const after = await body<SalesOutput>(await page.request.get(base));
  expect(after.sends).toMatchObject([
    {
      id: attemptKey,
      recipient: "dispatch@example.invalid",
      status: expect.stringMatching(/^(planned|test)$/u),
      resultRef: expect.any(String),
      reconciledAt: expect.any(String),
    },
  ]);
  if (mode !== "studio") {
    await expect(
      page.getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
  }
});

test("captures the AP08-UX.20 read-only browser baseline for all Sales workspaces", async ({
  page,
}, testInfo) => {
  test.skip(mode !== "studio", "captures the Studio reference layout");
  test.setTimeout(180_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const { confirmation, delivery, invoice, order } =
    await issuedDocuments(page);
  const { projectId, orderRecord } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    orderRecord: { offerId: string };
  };
  const offerSales = `/p/${projectId}/sales`;
  const offerApi = `/api/projects/${projectId}/finance/sales`;
  const save = async (label: string) => {
    await page.screenshot({ path: testInfo.outputPath(`${label}.png`) });
  };
  // Setup above uses the real local writers. Navigation and output below are reads.
  const writes: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.includes("/finance/sales/") && request.method() !== "GET")
      writes.push(path);
  });
  const variants = [
    {
      list: "offers",
      kind: "offer",
      id: orderRecord.offerId,
      root: offerSales,
      output: offerApi,
    },
    {
      list: "orders",
      kind: "order",
      id: order.id,
      root: sales,
      reference: order.externalKey,
    },
    {
      list: "deliveries",
      kind: "delivery",
      id: delivery.id,
      root: sales,
      reference: delivery.externalKey,
      output: api,
    },
    {
      list: "invoices",
      kind: "invoice",
      id: invoice.id,
      root: sales,
      reference: invoice.number,
      output: api,
    },
  ];
  for (const variant of variants) {
    const { list, kind, id, root, reference, output } = variant;
    await page.goto(`${root}/${list}`);
    const table = page.getByTestId(`sales-${list}-table`);
    await expect(table.getByRole("row").nth(1)).toBeVisible();
    await save(`${list}-list`);
    if (reference) {
      if (kind === "order") {
        const search = page.getByRole("searchbox", { name: "Search orders" });
        await search.fill(reference);
        await search.press("Enter");
      }
      await table
        .getByRole("button", { name: reference, exact: true })
        .press("Enter");
    } else {
      await page.goto(`${root}/${list}?quickOffer=${id}`);
    }
    const header = page.getByTestId("sales-document-header");
    await expect(header).toBeVisible();
    if (output) {
      await page
        .getByRole("tab", { name: "Overview", exact: true })
        .press("Enter");
      await expect(status(page)).toBeVisible();
    }
    await header.scrollIntoViewIfNeeded();
    await save(`${kind}-quick`);
    if (kind === "order") {
      await page
        .getByRole("tab", { name: "Document flow", exact: true })
        .press("Enter");
      const graph = page.getByTestId("sales-order-document-flow");
      await expect(
        graph.getByTestId("sales-document-flow-node").first(),
      ).toBeVisible();
      await graph.scrollIntoViewIfNeeded();
      await save("order-document-flow");
    }
    await page.goto(`${root}/record?kind=${kind}&id=${id}`);
    await expect(header).toBeVisible();
    if (output) await expect(status(page)).toBeVisible();
    await save(`${kind}-full`);
    if (output) await inspectOutput(output, kind, id);
  }
  await page.goto(`${sales}/record?kind=confirmation&id=${confirmation.id}`);
  await expect(
    page.getByRole("button", { name: "View PDF" }),
  ).toBeVisible();
  await expect(status(page)).toBeVisible();
  await save("confirmation-full");
  await inspectOutput(api, "confirmation", confirmation.id);
  expect(writes).toEqual([]);

  async function inspectOutput(base: string, kind: string, id: string) {
    const path = `${base}/output/${kind}/${id}`;
    const model = await body<SalesOutput>(await page.request.get(path));
    expect(model.canSend).toBe(kind !== "offer");
    const pdf = await page.request.get(`${path}/pdf`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
    expect(pdf.headers()["content-disposition"]).toMatch(/^inline;/u);
    const bytes = await pdf.body();
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      model.document.sha256,
    );
    const output = page
      .getByTestId("sales-document-header")
      .getByRole("button", {
        name: "Output",
        exact: true,
      });
    await expect(output).toHaveAttribute("aria-expanded", "false");
    await output.press("Enter");
    await expect(output).toHaveAttribute("aria-expanded", "true");
    await opener(page).click();
    const preview = page.getByTestId("sales-document-output-preview");
    await expect(preview).toContainText(model.document.filename);
    await expect(
      preview.getByRole("link", { name: "Open PDF preview" }),
    ).toHaveAttribute("href", `${path}/pdf?sha256=${model.document.sha256}`);
    if (kind === "offer")
      await expect(
        page.getByText("Connect an authorized mailbox to send email.", { exact: true }),
      ).toBeVisible();
    await save(`${kind}-output`);
    await page.keyboard.press("Escape");
  }
});

type Variant = { view: StudioView; api: string; open: () => Promise<void> };

test("exposes all seven registered views and preserves native dispatch across publication and profiles", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(240_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const { confirmation, delivery, invoice } = await issuedDocuments(page);
  const archivedInvoice = `${api}/output/invoice/${invoice.id}`;
  const original = await body<SalesOutput>(
    await page.request.get(archivedInvoice),
  );
  expect(original.sends).toEqual([]);
  const originalPdf = await page.request.get(`${archivedInvoice}/pdf`);
  expect(originalPdf.status()).toBe(200);
  const originalBytes = await originalPdf.body();
  const { projectId: offerProjectId, orderRecord } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    projectId: string;
    orderRecord: { offerId: string };
  };
  const offerSales = `/p/${offerProjectId}/sales`;
  const offerApi = `/api/projects/${offerProjectId}`;
  async function overview(quick: boolean) {
    const tab = quick
      ? page.getByRole("tab", { name: "Overview", exact: true })
      : page
          .getByRole("navigation", { name: "Layout sections" })
          .getByRole("button", { name: "Overview", exact: true });
    await tab.press("Enter");
  }
  async function details(kind: string, id: string, parent = sales) {
    await page.goto(`${parent}/record?kind=${kind}&id=${id}`);
    if (kind !== "confirmation") await overview(false);
  }
  async function quick(list: "invoices" | "deliveries", number: string) {
    await page.goto(sales + "/" + list);
    await page
      .getByTestId(`sales-${list}-table`)
      .getByRole("button", { name: number, exact: true })
      .press("Enter");
    await overview(true);
  }
  const variants: Variant[] = [
    {
      view: salesOfferQuickStudioView,
      api: offerApi,
      async open() {
        await page.goto(
          `${offerSales}/offers?quickOffer=${orderRecord.offerId}`,
        );
        await overview(true);
      },
    },
    {
      view: salesOfferDetailStudioView,
      api: offerApi,
      open: () => details("offer", orderRecord.offerId, offerSales),
    },
    {
      view: salesDeliveryQuickStudioView,
      api: projectApi(),
      open: () => quick("deliveries", delivery.externalKey),
    },
    {
      view: salesDeliveryDetailStudioView,
      api: projectApi(),
      open: () => details("delivery", delivery.id),
    },
    {
      view: salesInvoiceQuickStudioView,
      api: projectApi(),
      open: () => quick("invoices", invoice.number),
    },
    {
      view: salesInvoiceDetailStudioView,
      api: projectApi(),
      open: () => details("invoice", invoice.id),
    },
    {
      view: salesOrderConfirmationStudioView,
      api: projectApi(),
      open: () => details("confirmation", confirmation.id),
    },
  ];
  const publishings: { path: string; revision: number }[] = [];
  const profiles: { path: string; revision: number }[] = [];
  async function verify(visible: boolean) {
    for (const variant of variants) {
      await variant.open();
      await revealDocumentActions(page);
      await expect(opener(page)).toBeVisible();
      if (visible) await expect(status(page)).toBeVisible();
      else {
        await expect(status(page)).toHaveCount(0);
        await opener(page).click();
        await expect(
          page.getByTestId("sales-document-output-preview"),
        ).toBeVisible();
        await page.keyboard.press("Escape");
      }
    }
  }

  await verify(true);
  try {
    for (const { view, api } of variants) {
      const layout = structuredClone(view.standardLayout);
      const placement = [...walkStudioNodes(layout.nodes)].find(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId.endsWith(".dispatch-status"),
      );
      if (!placement)
        throw new Error(`Missing dispatch status registration in ${view.key}`);
      const parent = placement.ancestors.at(-1);
      if (parent && "children" in parent)
        parent.children = parent.children.filter(
          ({ id }) => id !== placement.node.id,
        );
      else
        layout.nodes = layout.nodes.filter(
          ({ id }) => id !== placement.node.id,
        );

      const path = `${api}/studio/views/${view.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      const saved = await body<{ revision: number }>(
        await mutate(
          page,
          path + "/draft",
          { expectedRevision: revision, layout },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, path + "/publish", {
          expectedRevision: saved.revision,
        }),
      );
      publishings.push({ path, revision: active.revision });
    }
    await verify(false);
    for (const api of [projectApi(), offerApi]) {
      const views: StudioProfileView[] = variants
        .filter((item) => item.api === api)
        .map(({ view }) => ({
          viewKey: view.key,
          kind: "form",
          source: "configuration",
          configuration: view.standardLayout,
        }));
      const draft = await body<{ id: string; revision: number }>(
        await mutate(page, api + "/studio/profiles", {
          document: {
            schemaVersion: 1,
            name: "Synthetic dispatch profile",
            defaultForProject: true,
            views,
          },
        }),
      );
      const path = api + "/studio/profiles/" + draft.id;
      const active = await body<{ revision: number }>(
        await mutate(page, path + "/publish", {
          expectedRevision: draft.revision,
        }),
      );
      profiles.push({ path, revision: active.revision });
    }
    await verify(true);
  } finally {
    for (const { path, revision } of profiles)
      await body(
        await mutate(page, path + "/archive", { expectedRevision: revision }),
      );
    for (const { path, revision } of publishings)
      await body(
        await mutate(page, path + "/restore-standard", {
          expectedRevision: revision,
        }),
      );
  }
  await verify(true);
  const restored = await body<SalesOutput>(
    await page.request.get(archivedInvoice),
  );
  expect(restored.document).toEqual(original.document);
  expect(restored.sends).toEqual(original.sends);
  const pdf = await page.request.get(`${archivedInvoice}/pdf`);
  expect(pdf.status()).toBe(200);
  const bytes = await pdf.body();
  expect(bytes).toEqual(originalBytes);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(
    original.document.sha256,
  );
});
