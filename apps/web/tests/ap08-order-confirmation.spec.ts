import {
  chooseSalesCustomer,
  chooseSalesStockPosition,
} from "./ap08-search-helpers";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderConfirmation } from "../../../packages/schemas/src/sales-order-confirmation";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import {
  salesOrderConfirmationFields,
  salesOrderConfirmationStandardLayout,
  salesOrderConfirmationStudioKey,
  salesOrderConfirmationTable,
  salesOrderConfirmationTableId,
} from "../../../packages/studio/src/sales-order-confirmation";
import { revealDocumentActions } from "./ap08-header-helpers";
import { openPdfPreview } from "./ap08-pdf-helpers";
import { positionLine } from "./ap08-position-helpers";
import {
  revealDraftBillingAddress,
  revealDraftPositions,
} from "./ap08-order-workspace-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 Sales fixture");

function fixture() {
  const {
    positionProjectId: id,
    projectId,
    positions,
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    projectId: string;
    positions: { customerId: string; cartonItemId: string; issuerId: string };
  };
  return {
    root: `/p/${id}/sales`,
    api: `/api/projects/${id}`,
    other: `/api/projects/${projectId}`,
    ...positions,
  };
}

const headers = (page: Page) => ({ origin: new URL(page.url()).origin });
const orderRecord = (page: Page) => page.getByTestId("sales-order-detail");
const confirmationRecord = (page: Page) =>
  page.getByTestId("sales-order-confirmation-detail");
const history = (page: Page) => page.getByTestId("sales-order-confirmations");

function postResponse(page: Page, path: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === "POST",
  );
}

async function body<T>(response: {
  status(): number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}) {
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

async function navigateDocuments(page: Page) {
  await page
    .getByRole("navigation", { name: "Layout sections" })
    .getByRole("button", { name: "Documents", exact: true })
    .click();
}

test("releases and reserves a saved order in one action and issues its immutable PDF", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const { root, api, other, customerId, cartonItemId, issuerId } = fixture();
  const base = `${api}/finance/sales`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const articlePath = `${api}/inventory/articles`;
  const carton = await body<{ id: string; version: number }>(
    await page.request.get(`${articlePath}/lookup?code=AP08-CARTON`),
  );
  const classes = await body<{ items: { id: string; managedKind?: string | null }[] }>(
    await page.request.get(`${api}/inventory/tax-classes`),
  );
  const taxClassId = classes.items.find(({ managedKind }) => managedKind === "standard")?.id;
  expect(taxClassId).toBeTruthy();
  await body(await page.request.patch(`${articlePath}/${carton.id}`, {
    headers: headers(page),
    data: { version: carton.version, master: { taxClassId } },
  }));
  await page.goto(`${root}/orders`);
  await page.getByRole("link", { name: "New order", exact: true }).click();
  const draft = page.getByTestId("sales-order-draft");
  await chooseSalesCustomer(
    draft.getByRole("combobox", { name: "Customer", exact: true }),
    customerId,
  );
  await revealDraftBillingAddress(draft);
  for (const [label, value] of [
    ["Street", "12 Approval Avenue"],
    ["Postal code", "10115"],
    ["City", "Berlin"],
    ["Country code", "DE"],
  ]) {
    await draft.getByLabel(label!, { exact: true }).fill(value!);
  }
  await revealDraftPositions(page);
  await chooseSalesStockPosition(positionLine(draft), cartonItemId);
  await draft
    .getByRole("combobox", { name: "Sales unit", exact: true })
    .selectOption("carton");
  await draft.getByLabel("Quantity", { exact: true }).fill("1.5");
  await draft.getByLabel("Net unit price", { exact: true }).fill("100.00");
  await expect(draft.getByTestId("sales-total-net")).toHaveText("150.00 EUR");
  await expect(draft.getByTestId("sales-total-tax")).toHaveText("28.50 EUR");
  const writing = postResponse(page, `${base}/order-drafts`);
  await draft.getByRole("button", { name: "Save draft", exact: true }).click();
  const saved = await body<{
    id: string;
    version: number;
    draftReference: string;
    lines: [{ id: string }];
  }>(await writing);

  await expect(page).toHaveURL(new RegExp(`mode=edit.*id=${saved.id}`));
  await page.evaluate(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("mode", "review");
    window.history.pushState(null, "", url);
  });
  const rootOrder = orderRecord(page);
  await expect(rootOrder.getByRole("heading", { name: saved.draftReference, exact: true })).toBeVisible();
  const orderPath = `${base}/orders/${saved.id}`;
  const stockPath = `${api}/inventory/items`;
  const stockBeforeRelease = await body<{
    items: Array<{ id: string; reserved: number }>;
  }>(await page.request.get(stockPath));
  const reservedBeforeRelease = stockBeforeRelease.items.find(
    ({ id }) => id === cartonItemId,
  )?.reserved;
  expect(reservedBeforeRelease).toEqual(expect.any(Number));
  const releasing = postResponse(page, `${base}/order-drafts/save-and-release`);
  await rootOrder.getByRole("button", { name: "Release order", exact: true }).click();
  const releaseResult = await releasing;
  expect(releaseResult.request().postDataJSON()).toMatchObject({
    draftId: saved.id,
    patch: { expectedVersion: saved.version },
  });
  expect(await body(releaseResult)).toEqual({ id: saved.id });
  await expect(page.getByRole("dialog", { name: "Release order", exact: true })).toHaveCount(0);
  const released = await body<{
    id: string;
    releaseVersion: number;
    externalKey: string;
    lines: [{ id: string }];
  }>(await page.request.get(orderPath));
  expect(released).toMatchObject({
    id: saved.id,
    offerId: null,
    status: "open",
    releaseVersion: saved.version + 1,
    destination: { kind: "delivery", country: "DE" },
    lines: [
      { sourceDraftLineId: saved.lines[0].id, quantity: "1.5", reserved: "1.5" },
    ],
  });
  expect(released.externalKey).not.toBe(saved.draftReference);
  await expect(rootOrder.getByRole("heading", { name: released.externalKey, exact: true })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Open sales documents" });
  await expect(tabs.getByRole("button", { name: released.externalKey, exact: true })).toBeVisible();
  await expect(tabs.getByRole("button", { name: saved.draftReference, exact: true })).toHaveCount(0);
  const isolatedStock = await body<{
    items: Array<{ id: string; reserved: number }>;
  }>(await page.request.get(stockPath));
  expect(
    isolatedStock.items.find(({ id }) => id === cartonItemId)?.reserved,
  ).toBe(reservedBeforeRelease! + 15);
  const listing = await body<{ items: unknown[] }>(
    await page.request.get(
      `${base}/orders?q=${encodeURIComponent(released.externalKey)}`,
    ),
  );
  expect(listing.items).toMatchObject([
    { id: saved.id, orderStatus: "open", releaseStatus: "released" },
  ]);

  await page.getByRole("link", { name: "Back to orders", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(released.externalKey);
  await search.press("Enter");
  await page
    .getByTestId("sales-orders-table")
    .getByRole("button", { name: released.externalKey, exact: true })
    .click();
  const quick = page.getByTestId("sales-order-quick");
  await quick.getByRole("button", { name: "Output", exact: true }).press("Enter");
  await quick
    .getByRole("button", { name: "Issue order confirmation", exact: true })
    .click();
  const issue = page.getByRole("dialog", {
    name: "Issue order confirmation",
    exact: true,
  });
  await issue
    .getByRole("combobox", { name: "Released issuer", exact: true })
    .selectOption(issuerId);
  const issuing = postResponse(page, `${orderPath}/confirmations`);
  await issue
    .getByRole("button", { name: "Issue confirmation", exact: true })
    .click();
  const archived = await body<SalesOrderConfirmation>(await issuing);
  expect(archived.snapshot).toMatchObject({
    orderId: saved.id,
    orderReference: released.externalKey,
    orderRevision: released.releaseVersion,
    recipient: {
      address: expect.stringContaining("12 Approval Avenue"),
      country: "DE",
    },
    lines: [
      {
        lineId: released.lines[0].id,
        sourceLineId: saved.lines[0].id,
        quantity: "1.5",
        unitCode: "carton",
        unitNet: "100.00",
      },
    ],
    totals: { net: "150.00", tax: "28.50", gross: "178.50" },
  });
  await expect(issue).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`kind=confirmation.*id=${archived.id}`));
  await confirmationRecord(page).getByRole("link", { name: "Back to order", exact: true }).click();
  await rootOrder.getByRole("button", { name: "Output", exact: true }).press("Enter");
  await rootOrder.getByRole("button", { name: "View confirmation history", exact: true }).click();
  await expect(
    history(page).getByRole("button", { name: archived.number, exact: true }),
  ).toBeVisible();
  await revealDocumentActions(rootOrder);
  await rootOrder
    .getByRole("link", { name: "Open order confirmation", exact: true })
    .click();
  const confirmation = confirmationRecord(page);
  await expect(confirmation).toBeVisible();
  const pdfPath = `${base}/order-confirmations/${archived.id}/pdf`;
  const preview = await openPdfPreview(page, confirmation);
  expect(new URL(preview.url()).searchParams.get("sha256")).toBe(archived.sha256);
  const firstPdf = await page.request.get(pdfPath);
  expect(firstPdf.status()).toBe(200);
  expect(firstPdf.headers()["content-type"]).toContain("application/pdf");
  const bytes = await firstPdf.body();
  expect(preview.status()).toBe(200);
  expect(preview.headers()["content-type"]).toContain("application/pdf");
  const previewFile = await page.request.get(preview.url());
  expect(previewFile.status()).toBe(200);
  expect(await previewFile.body()).toEqual(bytes);
  expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(
    archived.sha256,
  );

  const repeated = await body<SalesOrderConfirmation>(
    await page.request.post(`${orderPath}/confirmations`, {
      headers: headers(page),
      data: {
        expectedRevision: released.releaseVersion,
        issuerReleaseId: issuerId,
        confirmed: true,
      },
    }),
  );
  expect(repeated).toEqual(archived);
  expect(await (await page.request.get(pdfPath)).body()).toEqual(bytes);
  expect(
    (
      await page.request.get(
        `${other}/finance/sales/order-confirmations/${archived.id}/pdf`,
      )
    ).status(),
  ).toBe(404);

  const unchanged = await body<{ lines: unknown[] }>(await page.request.get(orderPath));
  expect(unchanged.lines[0]).toMatchObject({ reserved: "1.5" });
});

test("publishes and restores confirmation history and document presentation without issuing another version", async ({
  page,
}, testInfo) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  const { root, api, customerId, issuerId } = fixture();
  const base = `${api}/finance/sales`;
  await signIn(page);
  const draft = await body<{ id: string; version: number }>(
    await page.request.post(`${base}/order-drafts`, {
      headers: headers(page),
      data: {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        address: {
          street: "Studio Approval Lane",
          postalCode: "10115",
          city: "Berlin",
          countryCode: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            description: "Synthetic approved consulting",
            unit: "hour",
            quantity: "1.5",
            unitNet: "40.00",
            taxBasisPoints: 1900,
          },
        ],
      },
    }),
  );
  const preview = await body<{ approvalHash: string }>(
    await page.request.get(
      `${base}/orders/${draft.id}/release-preview?destinationKind=service`,
    ),
  );
  const release = await body<{ releaseVersion: number }>(
    await page.request.post(`${base}/orders/${draft.id}/release`, {
      headers: headers(page),
      data: {
        expectedVersion: draft.version,
        approvalHash: preview.approvalHash,
        destinationKind: "service",
        confirmed: true,
      },
    }),
  );
  const path = `${base}/orders/${draft.id}/confirmations`;
  const created = await body<SalesOrderConfirmation>(
    await page.request.post(path, {
      headers: headers(page),
      data: {
        expectedRevision: release.releaseVersion,
        issuerReleaseId: issuerId,
        confirmed: true,
      },
    }),
  );

  const table = `${api}/studio/tables/${salesOrderConfirmationTableId}`;
  const view = `${api}/studio/views/${salesOrderConfirmationStudioKey}`;
  const orderUrl = `${root}/record?kind=order&id=${draft.id}`;
  const recordUrl = `${root}/record?kind=confirmation&id=${created.id}`;
  const initialTable = await body<{ revision: number }>(
    await page.request.get(table),
  );
  const tableLayout = salesOrderConfirmationTable.standardLayout;
  const tableDraft = await body<{ revision: number }>(
    await page.request.put(`${table}/draft`, {
      headers: headers(page),
      data: {
        name: "Synthetic confirmation history layout",
        expectedRevision: initialTable.revision,
        layout: {
          ...tableLayout,
          columns: tableLayout.columns.map((column) =>
            column.id === "issuedAt" ? { ...column, visible: false } : column,
          ),
        },
      },
    }),
  );
  const tableLive = await body<{ revision: number }>(
    await page.request.post(`${table}/publish`, {
      headers: headers(page),
      data: { expectedRevision: tableDraft.revision },
    }),
  );
  try {
    await page.goto(orderUrl);
    await navigateDocuments(page);
    await expect(
      history(page).getByRole("button", { name: created.number, exact: true }),
    ).toBeVisible();
    await expect(
      history(page).getByRole("columnheader", {
        name: "Issued on",
        exact: true,
      }),
    ).toHaveCount(0);
  } finally {
    await body(
      await page.request.post(`${table}/restore-standard`, {
        headers: headers(page),
        data: { expectedRevision: tableLive.revision },
      }),
    );
  }
  await page.goto(orderUrl);
  await navigateDocuments(page);
  await expect(
    history(page).getByRole("columnheader", { name: "Issued on", exact: true }),
  ).toBeVisible();

  const initialView = await body<{ revision: number }>(
    await page.request.get(view),
  );
  const layout = salesOrderConfirmationStandardLayout("en");
  const reference = [...walkStudioNodes(layout.nodes)].find(
    ({ node }) =>
      node.kind === "field" &&
      node.fieldId === salesOrderConfirmationFields.number,
  )?.node;
  if (!reference || reference.kind !== "field")
    throw new Error("Missing registered confirmation reference");
  reference.label = "Archived document reference";
  const editing = await body<{ revision: number }>(
    await page.request.put(`${view}/draft`, {
      headers: headers(page),
      data: { expectedRevision: initialView.revision, layout },
    }),
  );
  const live = await body<{ revision: number }>(
    await page.request.post(`${view}/publish`, {
      headers: headers(page),
      data: { expectedRevision: editing.revision },
    }),
  );
  try {
    await page.goto(recordUrl);
    await expect(
      confirmationRecord(page).getByText("Archived document reference", {
        exact: true,
      }),
    ).toBeVisible();
    for (const width of [320, 390, 760, 761, 2560]) {
      await page.setViewportSize({ width, height: 960 });
      await expect(
        confirmationRecord(page).getByRole("button", {
          name: "View PDF",
          exact: true,
        }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width + 1);
      if (width === 390 || width === 2560)
        await page.screenshot({
          path: testInfo.outputPath(`order-confirmation-${width}.png`),
          animations: "disabled",
        });
    }
  } finally {
    await body(
      await page.request.post(`${view}/restore-standard`, {
        headers: headers(page),
        data: { expectedRevision: live.revision },
      }),
    );
  }
  await page.goto(recordUrl);
  await expect(
    confirmationRecord(page).getByText("Archived document reference", {
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    confirmationRecord(page).getByRole("button", {
      name: "View PDF",
      exact: true,
    }),
  ).toBeVisible();
  expect(await body(await page.request.get(path))).toMatchObject({
    total: 1,
    items: [{ id: created.id, orderRevision: release.releaseVersion }],
  });
  const profiles = `${api}/studio/profiles`;
  const profile = await body<{ id: string; revision: number }>(
    await page.request.post(profiles, {
      headers: headers(page),
      data: {
        document: {
          schemaVersion: 1,
          name: "Synthetic confirmation profile",
          selectable: true,
          views: [
            {
              viewKey: salesOrderConfirmationStudioKey,
              kind: "form",
              source: "configuration",
              configuration: layout,
            },
          ],
        },
      },
    }),
  );
  const profileLive = await body<{ revision: number }>(
    await page.request.post(`${profiles}/${profile.id}/publish`, {
      headers: headers(page),
      data: { expectedRevision: profile.revision },
    }),
  );
  try {
    await confirmationRecord(page)
      .getByRole("button", { name: "Layout profile", exact: true })
      .click();
    const picker = page.getByRole("dialog", {
      name: "Layout profile",
      exact: true,
    });
    await picker
      .getByLabel("Available profiles", { exact: true })
      .selectOption(profile.id);
    await picker
      .getByRole("button", { name: "Apply profile", exact: true })
      .click();
    await expect(
      confirmationRecord(page).getByText("Archived document reference", {
        exact: true,
      }),
    ).toBeVisible();
    expect(await body(await page.request.get(path))).toMatchObject({
      total: 1,
      items: [{ id: created.id }],
    });
  } finally {
    await body(
      await page.request.post(`${profiles}/${profile.id}/archive`, {
        headers: headers(page),
        data: { expectedRevision: profileLive.revision },
      }),
    );
  }
});
