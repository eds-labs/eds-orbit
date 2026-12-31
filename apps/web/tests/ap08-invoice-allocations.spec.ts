import { openPdfPreview } from "./ap08-pdf-helpers";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesInvoiceList } from "../../../packages/schemas/src/sales-invoice-list";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesInvoiceDetailStudioView,
  salesInvoiceListTable,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 order fixture");

function fixture() {
  const {
    projectId,
    positionProjectId: id,
    positions: { customerId, issuerId },
    orderRecord: { invoiceId: historic },
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    positionProjectId: string;
    positions: { customerId: string; issuerId: string };
    orderRecord: { invoiceId: string };
  };
  return {
    api: `/api/projects/${id}`,
    sales: `/p/${id}/sales`,
    other: `/api/projects/${projectId}`,
    historicUrl: `/p/${projectId}/sales/record?kind=invoice&id=${historic}`,
    historic,
    customerId,
    issuerId,
  };
}

async function body<T>(response: {
  status(): number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}) {
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as T;
}

function mutate(
  page: Page,
  path: string,
  data: object,
  method: "POST" | "PUT" = "POST",
) {
  return page.request.fetch(path, {
    method,
    headers: { origin: new URL(page.url()).origin },
    data,
  });
}

async function issueFromDelivery(page: Page) {
  const { api, customerId, issuerId } = fixture();
  const sales = `${api}/finance/sales`;
  const article = "Synthetic invoice position " + randomUUID().slice(0, 8);
  const { id: itemId } = await body<{ id: string }>(
    await mutate(page, `${api}/inventory/items`, {
      sku: randomUUID(),
      variant: article,
      unit: "piece",
      location: "AP08 Invoice Store",
    }),
  );
  await body(
    await mutate(page, `${api}/inventory/items/${itemId}/movements`, {
      externalKey: randomUUID(),
      kind: "receipt",
      delta: 3,
      reason: "Synthetic sale stock",
    }),
  );
  const draft = await body<{ id: string; version: number }>(
    await mutate(page, `${sales}/order-drafts`, {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "17 Accounting Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: article,
          itemId,
          unit: "piece",
          quantity: 3,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const orderPath = `${sales}/orders/${draft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(`${orderPath}/release-preview`),
  );
  const order = await body<{
    id: string;
    externalKey: string;
    lines: [{ id: string }];
  }>(
    await mutate(page, `${orderPath}/release`, {
      expectedVersion: draft.version,
      approvalHash,
      confirmed: true,
    }),
  );
  const lines = [{ lineId: order.lines[0].id, quantity: 3 }];
  await body(
    await mutate(page, `${orderPath}/reserve`, {
      externalKey: randomUUID(),
      lines,
    }),
  );
  const delivery = await body<{ id: string; externalKey: string }>(
    await mutate(page, `${orderPath}/deliver`, {
      externalKey: randomUUID(),
      deliveredOn: "2026-12-11",
      lines,
    }),
  );
  const request = {
    issuerReleaseId: issuerId,
    issueDate: "2026-12-12",
    dueDate: "2027-01-11",
    confirmed: true,
  };
  const path = `${sales}/deliveries/${delivery.id}/issue`;
  const invoice = await body<{
    id: string;
    number: string;
    sha256: string;
    snapshot: unknown;
  }>(await mutate(page, path, request));
  expect(await body(await mutate(page, path, request))).toEqual(invoice);
  return { order, delivery, invoice };
}

async function openQuick(
  page: Page,
  invoiceNumber: string,
  query = invoiceNumber,
) {
  const { sales } = fixture();
  await page.goto(`${sales}/invoices`);
  await page.getByRole("searchbox", { name: "Search invoices" }).fill(query);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const table = page.getByTestId("sales-invoices-table");
  const row = table.getByRole("button", { name: invoiceNumber, exact: true });
  await row.click();
  return { quick: page.getByTestId("sales-invoice-quick"), row };
}

test("reads exact invoice sources and retained PDF through native and Studio workspaces", async ({
  page,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, other, historic, historicUrl } = fixture();
  const { invoice, order, delivery } = await issueFromDelivery(page);
  const path = `${api}/finance/sales/records/invoice/${invoice.id}`;
  const record = await body<SalesRecord>(await page.request.get(path));
  expect(record).toMatchObject({
    reference: invoice.number,
    invoiceSourceState: "verified",
    invoiceAllocations: [
      {
        orderId: order.id,
        orderLineId: order.lines[0].id,
        deliveryId: delivery.id,
        quantity: 3,
        unitCode: "piece",
        amount: "90.00",
        tax: "17.10",
      },
    ],
  });
  const list = await body<SalesInvoiceList>(
    await page.request.get(`${api}/finance/sales/invoices`, {
      params: { q: order.externalKey, sourceStatus: "verified", pageSize: 1 },
    }),
  );
  expect(list.total).toBe(1);
  expect(list.items).toMatchObject([
    {
      id: invoice.id,
      orderReferences: [order.externalKey],
      deliveryReferences: [delivery.externalKey],
    },
  ]);
  expect(
    (
      await page.request.get(
        `${other}/finance/sales/records/invoice/${invoice.id}`,
      )
    ).status(),
  ).toBe(404);

  const { quick, row } = await openQuick(
    page,
    invoice.number,
    order.externalKey,
  );
  const names = [order.externalKey, delivery.externalKey];
  const quickSources = quick.getByTestId("sales-invoice-allocations");
  for (const reference of names)
    await expect(
      quickSources.getByRole("link", { name: reference, exact: true }),
    ).toBeVisible();
  await quick.getByRole("link", { name: "Open invoice", exact: true }).click();
  const detail = page.getByTestId("sales-invoice-detail");
  await page
    .getByRole("navigation", { name: "Layout sections", exact: true })
    .getByRole("button", { name: "Source allocations", exact: true })
    .click();
  const sources = detail.getByRole("table", {
    name: "Invoice source allocations",
  });
  await expect(sources).toBeVisible();
  await expect(sources).toContainText("3 piece");
  const pdf = await openPdfPreview(page, detail);
  expect(pdf.status()).toBe(200);
  expect(
    createHash("sha256")
      .update(await pdf.body())
      .digest("hex"),
  ).toBe(invoice.sha256);
  for (const width of [320, 390, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page
    .getByRole("link", { name: "Back to invoices", exact: true })
    .click();
  await expect(row).toBeFocused();
  const invoiceSearch = page.getByRole("searchbox", { name: "Search invoices" });
  await expect(invoiceSearch).toHaveValue(order.externalKey);
  await page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(invoiceSearch).toBeFocused();
  await expect(invoiceSearch).toHaveValue("");

  const historicList = await body<SalesInvoiceList>(
    await page.request.get(`${other}/finance/sales/invoices`, {
      params: { sourceStatus: "legacy_unverified" },
    }),
  );
  expect(historicList.items).toMatchObject([
    { id: historic, sourceStatus: "legacy_unverified" },
  ]);
  await page.goto(historicUrl);
  const historical = page.getByTestId("sales-invoice-detail");
  await page
    .getByRole("navigation", { name: "Layout sections", exact: true })
    .getByRole("button", { name: "Source allocations", exact: true })
    .click();
  await expect(historical).toContainText(
    "The historical invoice lines could not be matched reliably to a source.",
  );
  await expect(
    historical.getByRole("button", { name: "View PDF", exact: true }),
  ).toBeVisible();
});

test("applies published and profiled layouts to the register and both invoice records", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const { invoice } = await issueFromDelivery(page);
  const table = page.getByTestId("sales-invoices-table");
  const publications: { path: string; revision: number }[] = [];
  const profileViews: StudioProfileView[] = [];
  let profile: { path: string; revision: number } | undefined;
  const verify = async (label: string, statusVisible: boolean) => {
    const { quick } = await openQuick(page, invoice.number);
    await expect(
      table.getByRole("columnheader", { name: "Source status", exact: true }),
    ).toHaveCount(statusVisible ? 1 : 0);
    await quick.getByRole("tab", { name: label, exact: true }).click();
    await expect(quick.getByTestId("sales-invoice-allocations")).toBeVisible();
    await page.goto(`${sales}/record?kind=invoice&id=${invoice.id}`);
    const detail = page.getByTestId("sales-invoice-detail");
    await page
      .getByRole("navigation", { name: "Layout sections", exact: true })
      .getByRole("button", { name: label, exact: true })
      .click();
    await expect(detail.getByTestId("sales-invoice-allocations")).toBeVisible();
  };

  const defaultLabel = "Source allocations";
  await verify(defaultLabel, true);
  try {
    const tablePath = `${api}/studio/tables/${salesInvoiceListTable.id}`;
    const initial = await body<{ revision: number }>(
      await page.request.get(tablePath),
    );
    const configuration = structuredClone(salesInvoiceListTable.standardLayout);
    const status = configuration.columns.find(
      ({ id }) => id === "sourceStatus",
    );
    if (!status) throw new Error("Missing registered source status column");
    status.visible = false;
    const tableDraft = await body<{ revision: number }>(
      await mutate(
        page,
        `${tablePath}/draft`,
        {
          expectedRevision: initial.revision,
          layout: configuration,
          name: "Synthetic invoice list",
        },
        "PUT",
      ),
    );
    const tablePublished = await body<{ revision: number }>(
      await mutate(page, `${tablePath}/publish`, {
        expectedRevision: tableDraft.revision,
      }),
    );
    publications.push({ path: tablePath, revision: tablePublished.revision });
    profileViews.push({
      viewKey: salesInvoiceListTable.viewKey,
      kind: "table",
      source: "standard",
    });

    for (const definition of [
      salesInvoiceQuickStudioView,
      salesInvoiceDetailStudioView,
    ]) {
      const configuration = structuredClone(definition.standardLayout);
      const section = [...walkStudioNodes(configuration.nodes)].find(
        ({ node }) => node.id === "allocations",
      )?.node;
      if (!section || (section.kind !== "tab" && section.kind !== "navItem"))
        throw new Error("Missing registered invoice source section");
      const path = `${api}/studio/views/${definition.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      section.title = "Booked source positions";
      const draft = await body<{ revision: number }>(
        await mutate(
          page,
          `${path}/draft`,
          { expectedRevision: revision, layout: configuration },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, `${path}/publish`, {
          expectedRevision: draft.revision,
        }),
      );
      publications.push({ path, revision: active.revision });
      section.title = "Profile source positions";
      profileViews.push({
        viewKey: definition.key,
        kind: "form",
        source: "configuration",
        configuration,
      });
    }
    await verify("Booked source positions", false);
    const profiles = `${api}/studio/profiles`;
    const draft = await body<{ id: string; revision: number }>(
      await mutate(page, profiles, {
        document: {
          schemaVersion: 1,
          name: "Synthetic invoice sourcing",
          defaultForProject: true,
          views: profileViews,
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
    await verify("Profile source positions", true);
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
  await verify(defaultLabel, true);
});
