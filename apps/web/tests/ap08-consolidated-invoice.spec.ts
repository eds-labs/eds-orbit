import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type {
  SalesInvoiceDraft,
  SalesInvoiceDraftGroups,
  SalesInvoiceDraftPreview,
} from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesInvoiceList } from "../../../packages/schemas/src/sales-invoice-list";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesInvoiceDetailDraftStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceQuickDraftStandardLayout,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import {
  body,
  createDeliveries,
  fixture,
  mutate,
  responseFor,
} from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || !existsSync(SEED),
  "needs the isolated Sales browser fixture",
);

const issueDates = { issueDate: "2026-12-12", dueDate: "2027-01-11" };

function editor(page: Page) {
  return page.getByTestId("sales-invoice-draft");
}

function quantity(page: Page, article: string, deliveryId: string) {
  return editor(page)
    .locator(`[data-invoice-source-delivery="${deliveryId}"]`)
    .getByRole("textbox", {
      name: new RegExp(`^Invoice quantity for ${article}`),
    });
}

async function seedGroupedDraft(page: Page, quantity = 6) {
  const { api } = fixture();
  const { deliveries, article, lineId } = await createDeliveries(page, [6, 4]);
  const [first, second] = deliveries;
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, `${api}/invoice-drafts`, {
      requestId: randomUUID(),
      deliveryId: first!.id,
      deliveryIds: deliveries.map(({ id }) => id),
      currency: "EUR",
      lines: [
        { deliveryId: first!.id, lineId, quantity },
        { deliveryId: second!.id, lineId, quantity: 4 },
      ],
    }),
  );
  return { deliveries, draft, article, lineId };
}

async function apiIssue(page: Page, draft: SalesInvoiceDraft) {
  const { api, issuerId } = fixture();
  const issue = `${api}/invoice-drafts/${draft.id}`;
  const input = {
    ...issueDates,
    expectedVersion: draft.version,
    issuerReleaseId: issuerId,
  };
  const reviewed = await body<SalesInvoiceIssuePreview>(
    await mutate(page, issue + "/issue-preview", input),
  );
  return body<SalesInvoiceIssueReceipt>(
    await mutate(page, issue + "/issue", {
      ...input,
      requestId: randomUUID(),
      approvalHash: reviewed.approvalHash,
      confirmed: true,
    }),
  );
}

test("groups compatible deliveries, explains separation and issues a traceable invoice", async ({
  page,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales, issuerId } = fixture();
  const { deliveries, article, lineId, order } = await createDeliveries(
    page,
    [6, 4],
  );
  const [first, second] = deliveries;
  const {
    deliveries: [other],
  } = await createDeliveries(page, [2], { currency: "USD" });
  const selected = [first!, second!, other!];

  await page.goto(`${sales}/deliveries`);
  await page
    .getByRole("button", {
      name: "Select deliveries for invoicing",
      exact: true,
    })
    .click();
  for (const delivery of selected)
    await page
      .getByRole("checkbox", {
        name: `Select delivery ${delivery.externalKey}`,
        exact: true,
      })
      .check();

  const groupResult = responseFor(
    page,
    `${api}/invoice-drafts/group-context`,
    "GET",
  );
  await page
    .getByRole("button", { name: "Review invoice groups", exact: true })
    .click();
  const overview = await body<SalesInvoiceDraftGroups>(await groupResult);
  expect(overview.groups).toHaveLength(2);
  const position = overview.groups.findIndex(
    ({ deliveryIds }) => deliveryIds.length === 2,
  );
  expect(position).toBeGreaterThanOrEqual(0);
  expect(overview.groups[position]?.deliveryIds).toEqual(
    expect.arrayContaining(deliveries.map(({ id }) => id)),
  );
  expect(overview.groups[position]?.reasons).toContain("currency");
  const groups = page.getByRole("dialog", {
    name: "Invoice groups",
    exact: true,
  });
  await expect(groups.getByText(/currency/i).first()).toBeVisible();
  await expect(
    groups.getByText(other!.externalKey, { exact: true }),
  ).toBeVisible();
  const compatible = groups.locator("section").filter({
    has: page.getByRole("heading", {
      name: `Group ${position + 1}`,
      exact: true,
    }),
  });
  const openQuantities = compatible.getByRole("list", {
    name: "Open invoice quantities",
  });
  await expect(openQuantities).toHaveCount(2);
  await expect(openQuantities.filter({ hasText: / · 6 /u })).toHaveCount(1);
  await expect(openQuantities.filter({ hasText: / · 4 /u })).toHaveCount(1);
  const previewResult = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      deliveries.some(
        ({ id }) =>
          new URL(response.url()).pathname ===
          `${api}/deliveries/${id}/invoice-draft-preview`,
      ),
  );
  await groups
    .getByRole("link", {
      name: `Create draft for group ${position + 1}`,
      exact: true,
    })
    .click();
  await expect(editor(page)).toBeVisible();
  const sources = editor(page).getByTestId("sales-invoice-draft-sources");
  for (const delivery of deliveries)
    await expect(
      sources.getByText(delivery.externalKey, { exact: true }),
    ).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sources).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(391);
  await page.setViewportSize({ width: 1440, height: 900 });

  const anchor = new URL(page.url()).searchParams.get("delivery");
  expect(deliveries.some(({ id }) => id === anchor)).toBe(true);
  await expect(quantity(page, article, first!.id)).toHaveValue("6");
  await expect(quantity(page, article, second!.id)).toHaveValue("4");
  const prepared = await body<SalesInvoiceDraftPreview>(await previewResult);
  expect(prepared.lines).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ deliveryId: first!.id, lineId, quantity: 6 }),
      expect.objectContaining({ deliveryId: second!.id, lineId, quantity: 4 }),
    ]),
  );
  expect(prepared.totals).toEqual({
    net: "300.00",
    tax: "57.00",
    gross: "357.00",
  });
  await quantity(page, article, second!.id).fill("");
  await expect(
    editor(page).getByRole("button", { name: "Save draft", exact: true }),
  ).toBeDisabled();
  await editor(page)
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  await expect(quantity(page, article, second!.id)).toHaveValue("4");
  const saveResult = responseFor(page, `${api}/invoice-drafts`, "POST");
  await editor(page)
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  const draft = await body<SalesInvoiceDraft>(await saveResult);
  const registered = await body<SalesInvoiceList>(
    await page.request.get(`${api}/invoices`, {
      params: { q: second!.externalKey, documentStatus: "draft" },
    }),
  );
  expect(registered.items).toMatchObject([
    { id: draft.id, orderReferences: [order.externalKey] },
  ]);
  expect(registered.items[0]?.deliveryReferences).toEqual(
    expect.arrayContaining(deliveries.map(({ externalKey }) => externalKey)),
  );

  const deliveryTab = await page.context().newPage();
  try {
    await deliveryTab.goto(`${sales}/record?kind=delivery&id=${second!.id}`);
    const openDraft = deliveryTab
      .getByTestId("sales-document-primary")
      .getByRole("link", { name: /^Open invoice draft/ });
    await expect(openDraft).toBeVisible();
    await openDraft.click();
    await expect(deliveryTab).toHaveURL(new RegExp(`id=${draft.id}`));
    await expect(editor(deliveryTab)).toBeVisible();
    await editor(deliveryTab)
      .getByRole("link", { name: "Back to delivery note", exact: true })
      .click();
    await expect(deliveryTab).toHaveURL(new RegExp(`kind=delivery&id=${second!.id}`));
  } finally {
    await deliveryTab.close();
  }

  await editor(page)
    .getByRole("button", { name: "Issue invoice", exact: true })
    .click();
  const approval = page.getByRole("dialog", {
    name: "Issue invoice",
    exact: true,
  });
  await approval
    .getByRole("combobox", { name: /issuer/i })
    .selectOption(issuerId);
  await approval
    .getByLabel("Issue date", { exact: true })
    .fill(issueDates.issueDate);
  await approval.getByLabel(/^Due date/).fill(issueDates.dueDate);
  const reviewedResult = responseFor(
    page,
    `${api}/invoice-drafts/${draft.id}/issue-preview`,
    "POST",
  );
  await approval
    .getByRole("button", { name: "Preview issuance", exact: true })
    .click();
  const reviewed = await body<SalesInvoiceIssuePreview>(await reviewedResult);
  expect(reviewed.deliverySources?.map(({ deliveryId }) => deliveryId)).toEqual(
    expect.arrayContaining(deliveries.map(({ id }) => id)),
  );
  const reviewSources = approval.getByRole("list", {
    name: "Source deliveries",
    exact: true,
  });
  await expect(reviewSources).toBeHidden();
  await approval
    .getByText("Review invoice positions (2)", { exact: true })
    .click();
  for (const delivery of deliveries)
    await expect(reviewSources).toContainText(delivery.externalKey);

  const issueResult = responseFor(
    page,
    `${api}/invoice-drafts/${draft.id}/issue`,
    "POST",
  );
  await approval
    .getByRole("button", { name: "Confirm issue", exact: true })
    .click();
  const receipt = await body<SalesInvoiceIssueReceipt>(await issueResult);
  const detail = page.getByTestId("sales-invoice-detail");
  await expect(
    detail.getByRole("heading", { name: receipt.number, exact: true }),
  ).toBeVisible();
  const navigation = page.getByRole("navigation", {
    name: "Layout sections",
    exact: true,
  });
  await navigation
    .getByRole("button", { name: "Source allocations", exact: true })
    .click();
  const allocations = detail.getByTestId("sales-invoice-allocations");
  for (const delivery of deliveries)
    await expect(
      allocations.getByRole("link", {
        name: delivery.externalKey,
        exact: true,
      }),
    ).toBeVisible();
  const record = await body<SalesRecord>(
    await page.request.get(`${api}/records/invoice/${receipt.id}`),
  );
  expect(record.invoiceSourceState).toBe("verified");
  expect(record.invoiceDeliverySources).toHaveLength(2);
  expect(record.invoiceAllocations).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        orderId: order.id,
        orderLineId: lineId,
        deliveryId: first!.id,
        quantity: 6,
      }),
      expect.objectContaining({
        orderId: order.id,
        orderLineId: lineId,
        deliveryId: second!.id,
        quantity: 4,
      }),
    ]),
  );
  expect(
    new Set(
      record.invoiceAllocations?.map(({ invoiceLineId }) => invoiceLineId),
    ).size,
  ).toBe(2);

  const pdf = await page.request.get(`${api}/invoices/${receipt.id}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(
    createHash("sha256")
      .update(await pdf.body())
      .digest("hex"),
  ).toBe(receipt.sha256);
  const remaining = await body<SalesInvoiceDraftGroups>(
    await page.request.get(`${api}/invoice-drafts/group-context`, {
      params: { deliveryIds: selected.map(({ id }) => id).join(",") },
    }),
  );
  expect(remaining.unavailable).toEqual(
    expect.arrayContaining(
      deliveries.map(({ id }) => ({
        deliveryId: id,
        reason: "fully_invoiced",
      })),
    ),
  );
  expect(
    remaining.groups.find(({ deliveryIds }) => deliveryIds.includes(other!.id))
      ?.context.lines[0],
  ).toMatchObject({
    delivered: 2,
    available: 2,
  });
  await detail
    .getByRole("link", { name: "Back to delivery notes", exact: true })
    .click();
  await expect(
    page.getByRole("checkbox", {
      name: `Select delivery ${other!.externalKey}`,
      exact: true,
    }),
  ).toBeChecked();
  const outstandingGroup = responseFor(
    page,
    `${api}/invoice-drafts/group-context`,
    "GET",
  );
  await page
    .getByRole("button", { name: "Review invoice groups", exact: true })
    .click();
  expect(
    (await body<SalesInvoiceDraftGroups>(await outstandingGroup)).unavailable,
  ).toHaveLength(2);
  await expect(
    page
      .getByRole("dialog", { name: "Invoice groups", exact: true })
      .getByRole("link", { name: "Create draft for group 1", exact: true }),
  ).toBeVisible();
});

test("resolves grouped sources in standard, published, profiled and restored draft and issued views", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const draftFixture = await seedGroupedDraft(page, 5);
  const issuedFixture = await seedGroupedDraft(page);
  const issued = await apiIssue(page, issuedFixture.draft);
  const table = page.getByTestId("sales-invoices-table");
  const publications: { path: string; revision: number }[] = [];
  const views: StudioProfileView[] = [];
  let profile: { path: string; revision: number } | undefined;

  const quick = async (term: string, ref: string) => {
    await page.goto(`${sales}/invoices`);
    await page.getByRole("searchbox", { name: "Search invoices" }).fill(term);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await table.getByRole("button", { name: ref, exact: true }).click();
  };
  const detailTab = (name: string) =>
    page
      .getByRole("navigation", { name: "Layout sections", exact: true })
      .getByRole("button", { name, exact: true });

  const verify = async (positions: string, sources: string) => {
    const { deliveries, draft, article } = draftFixture;
    const draftId = "Draft " + draft.id.slice(0, 8).toUpperCase();
    const [first, second] = deliveries;
    await quick(second!.externalKey, draftId);
    await editor(page)
      .getByRole("tab", { name: positions, exact: true })
      .click();
    await expect(quantity(page, article, first!.id)).toHaveValue("5");
    await expect(
      editor(page)
        .getByTestId("sales-invoice-draft-sources")
        .getByText(second!.externalKey, { exact: true }),
    ).toBeVisible();
    await page.goto(`${sales}/record?kind=invoice&mode=draft&id=${draft.id}`);
    await detailTab(positions).click();
    await expect(quantity(page, article, second!.id)).toHaveValue("4");
    await expect(
      editor(page)
        .getByTestId("sales-invoice-draft-sources")
        .getByText(first!.externalKey, { exact: true }),
    ).toBeVisible();

    const [issuedFirst, issuedSecond] = issuedFixture.deliveries;
    await quick(issuedSecond!.externalKey, issued.number);
    const issuedQuick = page.getByTestId("sales-invoice-quick");
    await issuedQuick.getByRole("tab", { name: sources, exact: true }).click();
    await expect(
      issuedQuick
        .getByTestId("sales-invoice-allocations")
        .getByRole("link", { name: issuedSecond!.externalKey, exact: true }),
    ).toBeVisible();
    await page.goto(`${sales}/record?kind=invoice&id=${issued.id}`);
    await detailTab(sources).click();
    const issuedDetail = page.getByTestId("sales-invoice-detail");
    await expect(
      issuedDetail
        .getByTestId("sales-invoice-allocations")
        .getByRole("link", { name: issuedFirst!.externalKey, exact: true }),
    ).toBeVisible();
    await expect(
      issuedDetail.getByRole("link", { name: "Invoice PDF", exact: true }),
    ).toBeVisible();
  };

  const defaultLabels = ["Line items", "Source allocations"] as const;
  await verify(...defaultLabels);
  try {
    for (const [definition, standard] of [
      [salesInvoiceQuickStudioView, salesInvoiceQuickDraftStandardLayout],
      [salesInvoiceDetailStudioView, salesInvoiceDetailDraftStandardLayout],
    ] as const) {
      const configuration = standard("en");
      const sections = [...walkStudioNodes(configuration.nodes)].map(
        ({ node }) => node,
      );
      const positions = sections.find(({ id }) => id === "positions");
      const allocations = sections.find(({ id }) => id === "allocations");
      if (
        !positions ||
        !allocations ||
        (positions.kind !== "tab" && positions.kind !== "navItem") ||
        (allocations.kind !== "tab" && allocations.kind !== "navItem")
      )
        throw new Error("Missing registered invoice source sections");
      positions.title = "Grouped draft lines";
      allocations.title = "Grouped invoice trace";
      const path = `${projectApi}/studio/views/${definition.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      const saved = await body<{ revision: number }>(
        await mutate(
          page,
          `${path}/draft`,
          {
            expectedRevision: revision,
            layout: configuration,
          },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, `${path}/publish`, {
          expectedRevision: saved.revision,
        }),
      );
      publications.push({ path, revision: active.revision });
      positions.title = "Profile draft sources";
      allocations.title = "Profile allocation trace";
      // Emulate an older published template with no grouped draft source node.
      for (const node of sections)
        if ("children" in node && node.children)
          node.children = node.children.filter(
            ({ id }) => id !== "panel-draft-sources",
          );
      views.push({
        viewKey: definition.key,
        kind: "form",
        source: "configuration",
        configuration,
      });
    }
    await verify("Grouped draft lines", "Grouped invoice trace");
    const profiles = `${projectApi}/studio/profiles`;
    const draft = await body<{ id: string; revision: number }>(
      await mutate(page, profiles, {
        document: {
          schemaVersion: 1,
          name: "Synthetic grouped sources",
          defaultForProject: true,
          views,
        },
      }),
    );
    const path = `${profiles}/${draft.id}`;
    const active = await body<{ revision: number }>(
      await mutate(page, `${path}/publish`, {
        expectedRevision: draft.revision,
      }),
    );
    profile = { path, revision: active.revision };
    await verify("Profile draft sources", "Profile allocation trace");
  } finally {
    if (profile)
      await body(
        await mutate(page, `${profile.path}/archive`, {
          expectedRevision: profile.revision,
        }),
      );
    for (const { path, revision } of publications)
      await body(
        await mutate(page, `${path}/restore-standard`, {
          expectedRevision: revision,
        }),
      );
  }
  await verify(...defaultLabels);
});
