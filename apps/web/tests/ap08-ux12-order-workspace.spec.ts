import {
  closeDraftBillingAddress,
  revealDraftBillingAddress,
  saveAndCloseOrderDraft,
} from "./ap08-order-workspace-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import {
  walkStudioNodes,
  type StudioNode,
} from "../../../packages/studio/src/layout";
import {
  salesOrderDraftStandardLayout,
  salesOrderDraftStudioFieldIds,
} from "../../../packages/studio/src/sales-order-record";
import { body, mutate } from "./ap08-invoice-helpers";
import { chooseSalesCustomer } from "./ap08-search-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const phase = process.env.E2E_AP08_WORKSPACE_VISUAL;
const mode = process.env.E2E_AP08_MODE;
const artifacts = ".runtime/ap08-ux12";
const visualDraftPath = `${artifacts}/visual-record.json`;
type OrderRef = { id: string; number: string };

function fixture() {
  const seed = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    draftProjectId: string;
    draftCustomer: { id: string; name: string };
    viewer?: { id: string; email: string; password: string };
    orderRecord: OrderRef & {
      invoiceId: string;
      samples: Record<"open" | "partlyDelivered" | "cancelled", OrderRef>;
    };
  };
  return {
    ...seed,
    drafts: `/api/projects/${seed.draftProjectId}/finance/sales/order-drafts`,
    draftList: `/p/${seed.draftProjectId}/sales/orders`,
    draftRoot: `/p/${seed.draftProjectId}/sales/record`,
    list: `/p/${seed.projectId}/sales/orders`,
    records: `/api/projects/${seed.projectId}/finance/sales/records/order`,
    studio: `/api/projects/${seed.draftProjectId}/studio/views/sales.order.detail`,
  };
}

test.skip(
  !mode || !existsSync(SEED) || !fixture().viewer,
  "requires the isolated AP08 order-workspace fixture",
);

const draft = (page: Page) => page.getByTestId("sales-order-draft");
const orderTable = (page: Page) => page.getByTestId("sales-orders-table");
const editorLine = (editor: Locator, index: number) =>
  editor.locator("[data-position-row]").nth(index);
const positionEditor = (editor: Locator) =>
  editor.getByTestId("sales-position-editor");

function responseAt(page: Page, path: string, method: "POST" | "PATCH") {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
}

function lines(prefix: string, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: randomUUID(),
    description: `${prefix} ${String(index + 1).padStart(2, "0")}`,
    quantity: 2,
    unit: "h",
    unitNet: "30.00",
    taxBasisPoints: 1900,
  }));
}

const address = {
  street: "Synthetic Workshop Lane",
  houseNumber: "16",
  postalCode: "10115",
  city: "Berlin",
  countryCode: "DE",
};

async function createNativeDraft(page: Page, prefix: string, size = 1) {
  const { drafts, draftCustomer } = fixture();
  return body<SalesOrderDraftView>(
    await mutate(page, drafts, {
      id: randomUUID(),
      customerId: draftCustomer.id,
      currency: "EUR",
      promisedDeliveryOn: "2026-12-29",
      address,
      lines: lines(prefix, size),
    }),
  );
}

async function commitSearch(page: Page, value: string) {
  const input = page.getByRole("searchbox", { name: "Search orders" });
  await input.fill(value);
  await input.press("Enter");
}

async function openLegacySection(page: Page, name: string) {
  const sections = page.getByRole("navigation", { name: "Layout sections" });
  if (page.viewportSize()!.width <= 760)
    await sections.getByRole("combobox").selectOption({ label: name });
  else await sections.getByRole("button", { name, exact: true }).click();
}

async function assertNoPageOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
}

test("captures matched order workspaces at desktop and mobile widths", async ({
  page,
}) => {
  test.skip(
    phase !== "before" && phase !== "after",
    "opt-in visual comparison",
  );
  test.setTimeout(240_000);
  const { draftRoot, orderRecord, list, drafts } = fixture();
  await signIn(page);
  mkdirSync(`${artifacts}/browser`, { recursive: true });

  if (phase === "before" && !existsSync(visualDraftPath)) {
    const created = await createNativeDraft(
      page,
      "Visual installation line",
      50,
    );
    writeFileSync(
      visualDraftPath,
      JSON.stringify({ id: created.id, version: created.version }),
    );
  }
  const visual = JSON.parse(readFileSync(visualDraftPath, "utf8")) as {
    id: string;
    version: number;
  };
  const existing = await body<SalesOrderDraftView>(
    await page.request.get(`${drafts}/${visual.id}`),
  );
  expect(existing.version).toBe(visual.version);
  expect(existing.lines).toHaveLength(50);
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
      const suffix = `${width}x${height}-${colorScheme}`;
      const capture = async (scene: string) => {
        await assertNoPageOverflow(page);
        await page.screenshot({
          path: `${artifacts}/browser/${phase}-${scene}-${suffix}.png`,
          animations: "disabled",
        });
      };

      await page.goto(
        `${draftRoot}?kind=order&id=${visual.id}${phase === "before" ? "&mode=edit" : ""}`,
      );
      await expect(
        draft(page).getByRole("combobox", { name: "Customer", exact: true }),
      ).toHaveValue(/AP08 Direct Draft Customer/);
      if (phase === "after") {
        await expect(positionEditor(draft(page))).toBeVisible();
        if (width >= 1366) {
          expect(
            await draft(page)
              .getByRole("combobox", { name: "Customer", exact: true })
              .boundingBox(),
          ).not.toBeNull();
          await expect(
            draft(page).getByRole("combobox", {
              name: "Customer",
              exact: true,
            }),
          ).toBeInViewport();
          await expect(
            editorLine(draft(page), 0).getByLabel("Description", {
              exact: true,
            }),
          ).toBeInViewport({ ratio: 0.95 });
          await expect(
            positionEditor(draft(page)).getByText("3570.00 EUR", {
              exact: true,
            }),
          ).toBeInViewport();
          await expect(
            draft(page).getByRole("button", {
              name: "Save & release", exact: true,
            }),
          ).toBeInViewport();
        }
      }
      await capture("draft");
      if (phase === "before") await openLegacySection(page, "Line items");
      await expect(
        editorLine(draft(page), 0).getByLabel("Description", { exact: true }),
      ).toHaveValue("Visual installation line 01");
      await expect(
        positionEditor(draft(page)).locator("[data-position-row]"),
      ).toHaveCount(50);
      if (width < 1366)
        await editorLine(draft(page), 0).scrollIntoViewIfNeeded();
      await capture("positions");

      await page.goto(
        `${list.replace(/\/orders$/u, "/record")}?kind=order&id=${orderRecord.id}`,
      );
      const detail = page.getByTestId("sales-order-detail");
      await expect(
        detail.getByRole("heading", { name: orderRecord.number, exact: true }),
      ).toBeVisible();
      if (phase === "after" && width >= 1366)
        await expect(
          detail.getByRole("table", { name: "Order line items" }),
        ).toBeInViewport();
      await capture("posted-order");
    }
  }
});

async function newDraft(page: Page) {
  await page.goto(fixture().draftList);
  await page.getByRole("link", { name: "New order", exact: true }).click();
  const editor = draft(page);
  await expect(positionEditor(editor)).toBeVisible();
  return editor;
}

async function createTaxedService(page: Page) {
  const { draftProjectId } = fixture();
  const project = `/api/projects/${draftProjectId}`;
  await body(await mutate(page, `${project}/modules/inventory`, { enabled: true }, "PUT"));

  const sales = `${project}/finance/sales`;
  const issuers = await body<{ items: { id: string }[] }>(
    await page.request.get(`${sales}/confirmation-issuers`),
  );
  if (!issuers.items.length) {
    const companyData = `/api/management/projects/${draftProjectId}/company-data`;
    const { version } = await body<{ version: number }>(await page.request.get(companyData));
    await body(await mutate(page, companyData, {
      version,
      profile: {
        ...emptyCompanyProfile,
        legalName: "Synthetic workspace seller",
        address: {
          ...emptyCompanyProfile.address,
          street: address.street,
          postalCode: address.postalCode,
          city: address.city,
          country: address.countryCode,
        },
      },
    }, "PUT"));
    await body(await mutate(page, `${sales}/issuer-releases`, {
      profileVersion: version + 1,
      confirmed: true,
      fields: ["legalName", "address"],
    }));
  }

  const { items } = await body<{ items: { id: string; managedKind?: string | null }[] }>(
    await page.request.get(`${project}/inventory/tax-classes`),
  );
  const taxClassId = items.find(({ managedKind }) => managedKind === "standard")?.id;
  expect(taxClassId).toBeTruthy();
  const sku = `UX12-SERVICE-${randomUUID().slice(0, 8).toUpperCase()}`;
  const { id } = await body<{ id: string }>(await mutate(page, `${project}/inventory/articles`, {
    sku, name: "Synthetic installation service", baseUnitCode: "h", activate: true,
    master: { articleType: "service", stockMode: "none", taxClassId },
  }));
  return { id, sku };
}

async function fillNewDraft(editor: Locator, description: string, article: { id: string; sku: string }) {
  await chooseSalesCustomer(
    editor.getByRole("combobox", { name: "Customer", exact: true }),
    fixture().draftCustomer.id,
  );
  await revealDraftBillingAddress(editor);
  for (const [label, value] of [
    ["Street", address.street],
    ["House number", address.houseNumber],
    ["Postal code", address.postalCode],
    ["City", address.city],
    ["Country code", address.countryCode],
  ] as const)
    await editor.getByLabel(label, { exact: true }).fill(value);
  await closeDraftBillingAddress(editor);
  await editorLine(editor, 0).getByRole("combobox", { name: "Item or service", exact: true })
    .fill(article.sku);
  await editor.page().locator(`[role="option"][data-choice-id="article:${article.id}"]`).click();
  await editor.getByLabel("Description", { exact: true }).fill(description);
  const price = editor.getByLabel("Net unit price", { exact: true });
  await price.press("ControlOrMeta+a");
  await price.pressSequentially("30.00");
  await expect(price).toHaveValue("30.00");
}

test.describe("live order workspace", () => {
  test.skip(Boolean(phase), "separate from the screenshot matrix");

  let cookies: Awaited<
    ReturnType<import("@playwright/test").BrowserContext["cookies"]>
  >;
  test.beforeAll(async ({ browser, baseURL }) => {
    const owner = await browser.newPage({ baseURL });
    try {
      await signIn(owner);
      cookies = await owner.context().cookies();
    } finally {
      await owner.close();
    }
  });
  test.beforeEach(async ({ context }) => context.addCookies(cookies));

  test("opens and saves a draft directly, then saves and closes into the same order list", async ({
    page,
  }) => {
    const { drafts, draftList } = fixture();
    await page.setViewportSize({ width: 1440, height: 900 });
    const editor = await newDraft(page);
    const contextToggle = page.getByRole("button", {
      name: /^(?:Hide workspace context|Workspace context)$/,
    });
    const orderSections = page.getByRole("navigation", {
      name: "Order sections",
      exact: true,
    });
    await expect(contextToggle).toHaveAttribute("aria-expanded", "false");
    await expect(orderSections).toBeHidden();
    await expect(
      page.getByRole("navigation", { name: "ERP navigation", exact: true }),
    ).toHaveCount(1);
    await contextToggle.press("Enter");
    await expect(contextToggle).toHaveAttribute("aria-expanded", "true");
    await expect(orderSections).toHaveCount(1);
    await orderSections
      .getByRole("link", { name: "Line items", exact: true })
      .press("Enter");
    await expect(page).toHaveURL(/#sales-order-lines$/);
    await contextToggle.press("Enter");
    await expect(orderSections).toBeHidden();

    const article = await createTaxedService(page);
    await fillNewDraft(editor, "New integrated service", article);
    const save = responseAt(page, drafts, "POST");
    await editor
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    const created = await body<SalesOrderDraftView>(await save);
    expect(created.lines[0]).toMatchObject({
      description: "New integrated service",
      unit: "h",
      unitNet: "30.00",
    });
    await expect
      .poll(() => new URL(page.url()).searchParams.get("id"))
      .toBe(created.id);
    await expect(
      editor.getByRole("button", { name: "Save & release", exact: true }),
    ).toBeVisible();
    expect(
      (
        await body<SalesOrderDraftView>(
          await page.request.get(`${drafts}/${created.id}`),
        )
      ).status,
    ).toBe("draft");

    await page.goto(draftList);
    const sort = orderTable(page).getByRole("columnheader", {
      name: "Order",
      exact: true,
    });
    if ((await sort.getAttribute("aria-sort")) !== "ascending")
      await sort.getByRole("button").click();
    await expect(sort).toHaveAttribute("aria-sort", "ascending");
    await commitSearch(page, created.reference);
    await orderTable(page)
      .getByRole("link", { name: created.draftReference, exact: true })
      .click();
    await expect(editor.getByLabel("Description", { exact: true })).toHaveValue(
      "New integrated service",
    );
    await editor
      .getByLabel("Description", { exact: true })
      .fill("Updated integrated service");
    const update = responseAt(page, `${drafts}/${created.id}`, "PATCH");
    await saveAndCloseOrderDraft(editor);
    const saved = await body<SalesOrderDraftView>(await update);
    expect(saved.version).toBe(created.version + 1);
    expect(saved.lines[0]?.description).toBe("Updated integrated service");
    await expect(
      page.getByRole("searchbox", { name: "Search orders" }),
    ).toHaveValue(created.reference);
    await expect(sort).toHaveAttribute("aria-sort", "ascending");
    const opener = orderTable(page).getByRole("link", {
      name: created.draftReference,
      exact: true,
    });
    const quickSelect = orderTable(page).getByRole("button", {
      name: created.draftReference,
      exact: true,
    });
    await expect(
      opener.or(quickSelect).filter({ visible: true }),
    ).not.toHaveCount(0);
    await expect
      .poll(
        async () =>
          (await opener.evaluateAll((elements) =>
            elements.some((el) => el === document.activeElement),
          )) ||
          (await quickSelect.evaluateAll((elements) =>
            elements.some((el) => el === document.activeElement),
          )),
      )
      .toBe(true);
    await opener.click();
    await expect(editor.getByLabel("Description", { exact: true })).toHaveValue(
      "Updated integrated service",
    );
    await editor
      .getByLabel("Description", { exact: true })
      .fill("Discard this text");
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    const guard = page.getByRole("dialog", { name: "Unsaved changes" });
    await expect(guard).toBeVisible();
    await guard
      .getByRole("button", { name: "Keep editing", exact: true })
      .click();
    await expect(editor.getByLabel("Description", { exact: true })).toHaveValue(
      "Discard this text",
    );
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    await guard.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(draftList + "(?:\\?|$)"));
    expect(
      (
        await body<SalesOrderDraftView>(
          await page.request.get(`${drafts}/${created.id}`),
        )
      ).lines[0]?.description,
    ).toBe("Updated integrated service");
  });

  test("opens Quick with lines, uses both direct full actions and restores the list scroll, sort, filter and selection", async ({
    page,
  }) => {
    const { list, orderRecord } = fixture();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(list);
    const table = orderTable(page);
    const sort = table.getByRole("columnheader", {
      name: "Order",
      exact: true,
    });
    if ((await sort.getAttribute("aria-sort")) !== "ascending")
      await sort.getByRole("button").click();
    await commitSearch(page, "Orders Customer");
    await page.getByRole("button", { name: "Next page", exact: true }).click();
    await expect(
      page.getByText("26–50 of 126 orders", { exact: true }),
    ).toBeVisible();
    const row = table.getByRole("row").filter({
      has: page.getByRole("link", { name: orderRecord.number, exact: true }),
    });
    const cell = row
      .getByRole("cell")
      .filter({ hasText: "Orders Customer" })
      .first();
    await cell.click();
    const quick = page.getByTestId("sales-order-quick");
    await expect(
      quick.getByRole("table", { name: "Order line items" }),
    ).toContainText("Synthetic consulting service");
    const marked = table.getByRole("checkbox", {
      name: "Select order AP08-ORDER-028",
    });
    await marked.check();
    const scrollport = table.locator(".table-wrap").first();
    const offset = await scrollport.evaluate((element) => {
      element.scrollTop = 90;
      return element.scrollTop;
    });
    expect(offset).toBeGreaterThan(0);
    await quick.getByRole("link", { name: "Open order", exact: true }).click();
    const detail = page.getByTestId("sales-order-detail");
    await expect(
      detail.getByRole("heading", { name: orderRecord.number, exact: true }),
    ).toBeVisible();
    await expect(
      detail.getByRole("table", { name: "Order line items" }),
    ).toContainText("Synthetic consulting service");
    expect(new URL(page.url()).searchParams.get("mode")).not.toBe("edit");
    await page
      .getByRole("link", { name: "Back to orders", exact: true })
      .click();
    await expect(
      page.getByRole("searchbox", { name: "Search orders" }),
    ).toHaveValue("Orders Customer");
    await expect(sort).toHaveAttribute("aria-sort", "ascending");
    await expect(marked).toBeChecked();
    await expect
      .poll(() => scrollport.evaluate((element) => element.scrollTop))
      .toBe(offset);
    await expect(
      quick.getByRole("heading", { name: orderRecord.number, exact: true }),
    ).toBeVisible();
    await cell.dblclick();
    await expect(
      detail.getByRole("heading", { name: orderRecord.number, exact: true }),
    ).toBeVisible();
  });

  test("remembers a separate list visit for each open draft tab", async ({
    page,
  }) => {
    const { drafts, draftList } = fixture();
    await page.goto(draftList);
    const first = await createNativeDraft(
      page,
      "First independently restored draft",
    );
    const second = await createNativeDraft(
      page,
      "Second independently restored draft",
    );
    const search = page.getByRole("searchbox", { name: "Search orders" });
    const opener = (order: SalesOrderDraftView) =>
      orderTable(page).getByRole("link", {
        name: order.draftReference,
        exact: true,
      });
    const tabs = page.getByRole("navigation", { name: "Open sales documents" });

    await commitSearch(page, first.reference);
    await opener(first).click();
    await expect(
      draft(page).getByLabel("Description", { exact: true }),
    ).toHaveValue("First independently restored draft 01");
    const firstVisit = new URL(page.url()).searchParams.get("ordersVisit");
    expect(firstVisit).toBeTruthy();

    await page
      .getByRole("link", { name: "Back to orders", exact: true })
      .click();
    await expect(search).toHaveValue(first.reference);
    await commitSearch(page, second.reference);
    await opener(second).click();
    await expect(
      draft(page).getByLabel("Description", { exact: true }),
    ).toHaveValue("Second independently restored draft 01");
    const secondVisit = new URL(page.url()).searchParams.get("ordersVisit");
    expect(secondVisit).toBeTruthy();
    expect(secondVisit).not.toBe(firstVisit);

    await tabs
      .getByRole("button", { name: first.draftReference, exact: true })
      .click();
    await expect(
      draft(page).getByLabel("Description", { exact: true }),
    ).toHaveValue("First independently restored draft 01");
    expect(new URL(page.url()).searchParams.get("ordersVisit")).toBe(
      firstVisit,
    );
    await draft(page)
      .getByLabel("Description", { exact: true })
      .fill("Save first independent visit");
    const update = responseAt(page, `${drafts}/${first.id}`, "PATCH");
    await saveAndCloseOrderDraft(draft(page));
    expect(
      (await body<SalesOrderDraftView>(await update)).lines[0]?.description,
    ).toBe("Save first independent visit");
    await expect(search).toHaveValue(first.reference);
    await expect(opener(first)).toBeVisible();
    await expect(
      tabs.getByRole("button", { name: second.draftReference, exact: true }),
    ).toBeVisible();
  });

  test("opens existing order stages readably, preserves native actions and applies viewer locks", async ({
    page,
    browser,
  }) => {
    const { list, records, orderRecord, viewer } = fixture();
    const expected = [
      {
        ref: orderRecord.samples.open,
        state: "open",
        field: "delivered",
        quantity: 0,
      },
      {
        ref: orderRecord.samples.partlyDelivered,
        state: "open",
        field: "delivered",
        quantity: 1,
      },
      { ref: orderRecord, state: "open", field: "delivered", quantity: 1 },
      {
        ref: orderRecord.samples.cancelled,
        state: "closed",
        field: "canceled",
        quantity: 1,
      },
    ] as const;
    for (const { ref, state, field, quantity } of expected) {
      await page.goto(list);
      await commitSearch(page, ref.number);
      await orderTable(page)
        .getByRole("link", { name: ref.number, exact: true })
        .click();
      const detail = page.getByTestId("sales-order-detail");
      await expect(
        detail.getByRole("heading", { name: ref.number, exact: true }),
      ).toBeVisible();
      await expect(
        detail.getByRole("table", { name: "Order line items" }),
      ).toBeVisible();
      await expect(
        detail.getByRole("button", { name: "Save draft", exact: true }),
      ).toHaveCount(0);
      expect(new URL(page.url()).searchParams.get("mode")).not.toBe("edit");
      const domain = await body<SalesRecord>(
        await page.request.get(`${records}/${ref.id}`),
      );
      expect(domain.state).toBe(state);
      expect(Number(domain.lines[0]?.[field])).toBe(quantity);
      await expect(
        detail.getByTestId("sales-order-editing-status"),
      ).toContainText(
        ref.id === orderRecord.samples.cancelled.id
          ? /Cancelled/i
          : /Released|Closed/i,
      );
      if (ref.id === orderRecord.id) {
        expect(domain.orderTotals).toEqual({
          currency: "EUR",
          net: "30.00",
          tax: "5.70",
          gross: "35.70",
        });
        await expect(detail.getByTestId("sales-document-header")).toContainText(
          /35[.,]70/,
        );
        expect(domain.relatedDocuments).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: orderRecord.invoiceId }),
          ]),
        );
      }
    }

    expect(viewer).toBeDefined();
    const viewerPage = await browser.newPage({
      baseURL: new URL(page.url()).origin,
    });
    try {
      await signIn(viewerPage, viewer);
      await viewerPage.goto(
        list.replace(/\/orders$/u, "/record") +
          `?kind=order&id=${orderRecord.samples.open.id}`,
      );
      await expect(
        viewerPage.getByText("No access", { exact: true }),
      ).toBeVisible();
      await expect(viewerPage.getByTestId("sales-order-detail")).toHaveCount(0);
      await expect(viewerPage.getByTestId("sales-order-draft")).toHaveCount(0);
      expect(new URL(viewerPage.url()).searchParams.get("mode")).not.toBe(
        "edit",
      );
    } finally {
      await viewerPage.close();
    }
  });

  test("preserves fifty lines and keeps conflicted drafts open without closing their editor", async ({
    page,
  }) => {
    const { drafts, draftList } = fixture();
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto(draftList);
    const created = await createNativeDraft(
      page,
      "Persisted workspace line",
      50,
    );
    await commitSearch(page, created.reference);
    await orderTable(page)
      .getByRole("link", { name: created.draftReference, exact: true })
      .click();
    const editor = draft(page);
    await expect(
      positionEditor(editor).locator("[data-position-row]"),
    ).toHaveCount(50);
    const last = editorLine(editor, 49).getByLabel("Description", {
      exact: true,
    });
    await last.scrollIntoViewIfNeeded();
    await expect(
      editor.getByRole("button", { name: "Save draft", exact: true }),
    ).toBeInViewport();
    await last.fill("Unsaved last line from first session");
    const stale = await page.request.fetch(`${drafts}/${created.id}`, {
      method: "PATCH",
      headers: { origin: new URL(page.url()).origin },
      data: {
        expectedVersion: created.version,
        promisedDeliveryOn: "2026-12-30",
      },
    });
    const nextVersion = await body<SalesOrderDraftView>(stale);
    expect(nextVersion.version).toBe(created.version + 1);
    const conflict = responseAt(page, `${drafts}/${created.id}`, "PATCH");
    await saveAndCloseOrderDraft(editor);
    expect((await conflict).status()).toBe(409);
    await expect(last).toHaveValue("Unsaved last line from first session");
    expect(new URL(page.url()).searchParams.get("id")).toBe(created.id);
    const saved = await body<SalesOrderDraftView>(
      await page.request.get(`${drafts}/${created.id}`),
    );
    expect(saved.lines.map(({ id }) => id)).toEqual(
      created.lines.map(({ id }) => id),
    );
    expect(saved.lines.at(-1)?.description).toBe("Persisted workspace line 50");
  });

  test("uses Studio publication and safely falls back to the integrated standard", async ({
    page,
  }) => {
    const { studio } = fixture();
    const standard = await newDraft(page);
    await expect(
      standard.getByRole("combobox", { name: "Currency", exact: true }),
    ).toBeVisible();
    await expect(positionEditor(standard)).toBeVisible();
    if (mode !== "studio") {
      await standard.getByRole("button", { name: "More actions", exact: true }).click();
      await expect(
        standard.getByRole("link", { name: "Edit layout", exact: true }),
      ).toHaveCount(0);
      return;
    }
    const source = await body<{ revision: number }>(
      await page.request.get(studio),
    );
    let revision = source.revision;
    const layout = salesOrderDraftStandardLayout("en");
    async function publish(document: typeof layout) {
      const next = await body<{ revision: number }>(
        await mutate(
          page,
          studio + "/draft",
          { expectedRevision: revision, layout: document },
          "PUT",
        ),
      );
      revision = next.revision;
      const published = await body<{ revision: number }>(
        await mutate(page, studio + "/publish", { expectedRevision: revision }),
      );
      revision = published.revision;
    }

    try {
      const field = [...walkStudioNodes(layout.nodes)].find(
        ({ node }) =>
          node.kind === "field" &&
          node.fieldId === salesOrderDraftStudioFieldIds.currency,
      )?.node;
      if (field?.kind !== "field")
        throw new Error("Missing registered currency field");
      field.label = "Custom sales currency";
      await publish(layout);
      const published = await newDraft(page);
      await expect(
        published.getByRole("combobox", {
          name: "Custom sales currency",
          exact: true,
        }),
      ).toBeVisible();
      await expect(positionEditor(published)).toBeVisible();
      await expect(
        published.getByRole("button", { name: "Save & release", exact: true }),
      ).toBeVisible();

      const lineIds = ["panel-draft-lines", "panel-draft-totals"];
      await publish({
        ...layout,
        layoutType: "tree",
        nodes: [
          {
            id: "acceptance-order-navigation",
            kind: "navigation",
            span: 12,
            children: [
              {
                id: "acceptance-order-overview",
                kind: "navItem",
                title: "Order details",
                isDefault: true,
                span: 12,
                children: layout.nodes.filter(
                  ({ id }) => !lineIds.includes(id),
                ),
              },
              {
                id: "acceptance-order-positions",
                kind: "navItem",
                title: "Line items",
                span: 12,
                children: layout.nodes.filter(({ id }) => lineIds.includes(id)),
              },
            ],
          },
        ],
      });
      await page.goto(fixture().draftList);
      await page.getByRole("link", { name: "New order", exact: true }).click();
      const studioRail = page.getByRole("navigation", {
        name: "Layout sections",
        exact: true,
      });
      await expect(
        page.getByRole("button", {
          name: "Hide workspace context",
          exact: true,
        }),
      ).toHaveAttribute("aria-expanded", "true");
      await expect(studioRail).toHaveCount(1);
      await studioRail
        .getByRole("button", { name: "Line items", exact: true })
        .press("Enter");
      await expect(positionEditor(draft(page))).toBeVisible();

      // A publication can remain well-formed while omitting required draft fields.
      const incompatible = structuredClone(layout);
      const removeField = (nodes: typeof layout.nodes): typeof layout.nodes =>
        nodes.flatMap<StudioNode>((node) => {
          if (
            node.kind === "field" &&
            node.fieldId === salesOrderDraftStudioFieldIds.customerId
          )
            return [];
          return "children" in node
            ? [{ ...node, children: removeField(node.children) }]
            : [node];
        });
      incompatible.nodes = removeField(incompatible.nodes);
      await publish(incompatible);
      const fallback = await newDraft(page);
      await expect(
        fallback.getByRole("combobox", { name: "Customer", exact: true }),
      ).toBeVisible();
      await expect(
        fallback.getByRole("combobox", { name: "Currency", exact: true }),
      ).toBeVisible();
      await expect(positionEditor(fallback)).toBeVisible();
    } finally {
      if (revision !== source.revision)
        await body(
          await mutate(page, studio + "/restore-standard", {
            expectedRevision: revision,
          }),
        );
    }
  });
});
