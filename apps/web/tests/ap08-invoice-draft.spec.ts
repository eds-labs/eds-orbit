import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  SalesInvoiceDraft,
  SalesInvoiceDraftContext,
  SalesInvoiceDraftPreview,
} from "../../../packages/schemas/src/sales-invoice-draft";
import type { SalesInvoiceList } from "../../../packages/schemas/src/sales-invoice-list";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesInvoiceDetailDraftStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceListTable,
  salesInvoiceQuickDraftStandardLayout,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 order fixture");

function fixture() {
  const {
    positionProjectId: id,
    positions: { customerId },
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    positions: { customerId: string };
  };
  return {
    api: `/api/projects/${id}/finance/sales`,
    sales: `/p/${id}/sales`,
    customerId,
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

async function createDelivery(page: Page) {
  const { api, customerId } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const article = "Invoice draft position " + randomUUID().slice(0, 8);
  const { id: itemId } = await body<{ id: string }>(
    await mutate(page, `${projectApi}/inventory/items`, {
      sku: randomUUID(),
      variant: article,
      unit: "piece",
      location: "AP08 Invoice Store",
    }),
  );
  await body(
    await mutate(page, `${projectApi}/inventory/items/${itemId}/movements`, {
      externalKey: randomUUID(),
      kind: "receipt",
      delta: 6,
      reason: "Synthetic sale stock",
    }),
  );
  const draft = await body<{ id: string; version: number }>(
    await mutate(page, `${api}/order-drafts`, {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "18 Draft Lane",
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
          quantity: 6,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const orderPath = `${api}/orders/${draft.id}`;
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
  const lineId = order.lines[0].id;
  const lines = [{ lineId, quantity: 6 }];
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
  return { delivery, article, lineId };
}

function responseFor(page: Page, path: string, method: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
}

function draftEditor(page: Page) {
  return page.getByTestId("sales-invoice-draft");
}

function quantity(page: Page, article: string) {
  return draftEditor(page).getByLabel(`Invoice quantity for ${article}`, {
    exact: true,
  });
}

test("edits a six-unit delivery as a four-unit draft then discards it without billing", async ({
  page,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const { delivery, article, lineId } = await createDelivery(page);
  const source = `${api}/deliveries/${delivery.id}`;
  const drafts = `${api}/invoice-drafts`;
  const editor = draftEditor(page);
  await page.goto(`${sales}/record?kind=delivery&id=${delivery.id}`);
  await page
    .getByRole("link", { name: "Create invoice draft", exact: true })
    .click();
  await expect(editor).toBeVisible();

  const quote = responseFor(page, `${source}/invoice-draft-preview`, "POST");
  await quantity(page, article).fill("4");
  const proposed = await body<SalesInvoiceDraftPreview>(await quote);
  expect(proposed).toMatchObject({
    context: { lines: [{ lineId, delivered: 6, invoiced: 0, available: 6 }] },
    lines: [{ lineId, quantity: 4, remaining: 2 }],
    totals: { net: "120.00", tax: "22.80", gross: "142.80" },
  });
  const create = responseFor(page, drafts, "POST");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  const created = await body<SalesInvoiceDraft>(await create);
  expect(created).toMatchObject({
    version: 1,
    status: "draft",
    lines: [{ lineId, quantity: 4 }],
  });

  const registered = await body<SalesInvoiceList>(
    await page.request.get(`${api}/invoices`, {
      params: { q: delivery.externalKey, documentStatus: "draft" },
    }),
  );
  expect(registered.items).toMatchObject([
    {
      id: created.id,
      documentStatus: "draft",
      issuedOn: null,
      deliveryReferences: [delivery.externalKey],
    },
  ]);
  const issued = await body<SalesInvoiceList>(
    await page.request.get(`${api}/invoices`, {
      params: { q: delivery.externalKey, documentStatus: "issued" },
    }),
  );
  expect(issued).toMatchObject({ total: 0, items: [] });

  await page.goto(`${sales}/invoices`);
  await page
    .getByRole("searchbox", { name: "Search invoices" })
    .fill(delivery.externalKey);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page
    .getByTestId("sales-invoices-table")
    .getByRole("button", { name: registered.items[0]!.reference, exact: true })
    .click();
  await expect(quantity(page, article)).toHaveValue("4");
  await editor
    .getByRole("link", { name: "Open full editor", exact: true })
    .click();
  await expect(quantity(page, article)).toHaveValue("4");
  const revisedQuote = responseFor(
    page,
    `${source}/invoice-draft-preview`,
    "POST",
  );
  await quantity(page, article).fill("5");
  expect(
    await body<SalesInvoiceDraftPreview>(await revisedQuote),
  ).toMatchObject({
    lines: [{ quantity: 5, remaining: 1 }],
  });
  const update = responseFor(page, `${drafts}/${created.id}`, "PATCH");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  expect(await body<SalesInvoiceDraft>(await update)).toMatchObject({
    version: 2,
    lines: [{ quantity: 5 }],
  });
  for (const width of [320, 390, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await editor
    .getByRole("button", { name: "Discard draft", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Discard draft",
    exact: true,
  });
  const discard = responseFor(page, `${drafts}/${created.id}/discard`, "POST");
  await dialog
    .getByRole("button", { name: "Confirm discard", exact: true })
    .click();
  expect(await body<SalesInvoiceDraft>(await discard)).toMatchObject({
    version: 3,
    status: "discarded",
  });

  const context = await body<SalesInvoiceDraftContext>(
    await page.request.get(`${source}/invoice-draft-context`),
  );
  expect(context.lines).toMatchObject([
    { lineId, delivered: 6, invoiced: 0, available: 6 },
  ]);
  const after = await body<SalesInvoiceList>(
    await page.request.get(`${api}/invoices`, {
      params: { q: delivery.externalKey },
    }),
  );
  expect(after.total).toBe(0);
});

test("uses the registered draft editor in published and profiled invoice layouts", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, sales } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const { delivery, article, lineId } = await createDelivery(page);
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, `${api}/invoice-drafts`, {
      requestId: randomUUID(),
      deliveryId: delivery.id,
      currency: "EUR",
      lines: [{ lineId, quantity: 4 }],
    }),
  );
  const reference = "Draft " + draft.id.slice(0, 8).toUpperCase();
  const table = page.getByTestId("sales-invoices-table");
  const publications: { path: string; revision: number }[] = [];
  const views: StudioProfileView[] = [];
  let profile: { path: string; revision: number } | undefined;

  const verify = async (label: string, statusVisible: boolean) => {
    await page.goto(`${sales}/invoices`);
    await page
      .getByRole("searchbox", { name: "Search invoices" })
      .fill(delivery.externalKey);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await table.getByRole("button", { name: reference, exact: true }).click();
    await expect(
      table.getByRole("columnheader", { name: "Document status", exact: true }),
    ).toHaveCount(statusVisible ? 1 : 0);
    await draftEditor(page)
      .getByRole("tab", { name: label, exact: true })
      .click();
    await expect(quantity(page, article)).toHaveValue("4");
    await page.goto(`${sales}/record?kind=invoice&mode=draft&id=${draft.id}`);
    await page
      .getByRole("navigation", { name: "Layout sections", exact: true })
      .getByRole("button", { name: label, exact: true })
      .click();
    await expect(quantity(page, article)).toHaveValue("4");
  };

  const defaultLabel = "Line items";
  await verify(defaultLabel, true);
  try {
    const tablePath = `${projectApi}/studio/tables/${salesInvoiceListTable.id}`;
    const initial = await body<{ revision: number }>(
      await page.request.get(tablePath),
    );
    const configuration = structuredClone(salesInvoiceListTable.standardLayout);
    const status = configuration.columns.find(
      ({ id }) => id === "documentStatus",
    );
    if (!status) throw new Error("Missing registered document status column");
    status.visible = false;
    const tableDraft = await body<{ revision: number }>(
      await mutate(
        page,
        `${tablePath}/draft`,
        {
          expectedRevision: initial.revision,
          layout: configuration,
          name: "Synthetic draft register",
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
    views.push({
      viewKey: salesInvoiceListTable.viewKey,
      kind: "table",
      source: "standard",
    });

    for (const [definition, standard] of [
      [salesInvoiceQuickStudioView, salesInvoiceQuickDraftStandardLayout],
      [salesInvoiceDetailStudioView, salesInvoiceDetailDraftStandardLayout],
    ] as const) {
      const configuration = standard("en");
      const section = [...walkStudioNodes(configuration.nodes)].find(
        ({ node }) => node.id === "positions",
      )?.node;
      if (!section || (section.kind !== "tab" && section.kind !== "navItem"))
        throw new Error("Missing registered draft editor section");
      const path = `${projectApi}/studio/views/${definition.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      section.title = "Editable invoice lines";
      const changed = await body<{ revision: number }>(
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
          expectedRevision: changed.revision,
        }),
      );
      publications.push({ path, revision: active.revision });
      section.title = "Profile invoice quantities";
      views.push({
        viewKey: definition.key,
        kind: "form",
        source: "configuration",
        configuration,
      });
    }

    await verify("Editable invoice lines", false);
    const profiles = `${projectApi}/studio/profiles`;
    const created = await body<{ id: string; revision: number }>(
      await mutate(page, profiles, {
        document: {
          schemaVersion: 1,
          name: "Synthetic invoice draft editor",
          defaultForProject: true,
          views,
        },
      }),
    );
    const path = `${profiles}/${created.id}`;
    const active = await body<{ revision: number }>(
      await mutate(page, `${path}/publish`, {
        expectedRevision: created.revision,
      }),
    );
    profile = { path, revision: active.revision };
    await verify("Profile invoice quantities", true);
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
