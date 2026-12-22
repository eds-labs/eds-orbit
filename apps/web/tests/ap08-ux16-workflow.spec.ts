import { randomUUID } from "node:crypto";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { saveAndCloseOrderDraft } from "./ap08-order-workspace-helpers";
import { body, mutate } from "./ap08-invoice-helpers";
import { chooseSalesCustomer } from "./ap08-search-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const output = ".runtime/ap08-ux16";
const dataFile = `${output}/workflows.json`;
const masterFile =
  process.env.E2E_AP08_UX16_CUSTOMER ?? ".runtime/ap08-ux14/fixture.json";
const phase = process.env.E2E_AP08_UX16_PHASE;
const legacy = phase === "before";

test.skip(
  !["before", "after"].includes(phase ?? "") ||
    !existsSync(SEED) ||
    !existsSync(masterFile),
  "requires the isolated Sales fixture and a before/after build selection",
);

const sizes = [
  [320, 740],
  [390, 844],
  [760, 900],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
] as const;
const order = (page: Page) => page.getByTestId("sales-order-draft");
const rows = (page: Page) => order(page).locator("[data-position-row]");
const qty = (line: Locator) => line.getByLabel("Quantity", { exact: true });
const description = (line: Locator) =>
  line.getByLabel("Description", { exact: true });
const grid = (page: Page) => order(page).getByTestId("sales-position-editor");
const table = (page: Page) => page.getByTestId("sales-orders-table");
const search = (page: Page) =>
  order(page).locator("[data-position-intake-search]");

type Master = {
  projectId: string;
  customer: { id: string; name: string };
  billing: {
    street: string;
    houseNumber: string;
    postalCode: string;
    city: string;
    countryCode: string;
  };
};
type Article = {
  id: string;
  sku: string;
  name: string;
  positions: { id: string }[];
};
type Reference = { id: string; reference: string };
type Seeded = { catalogue: Article[]; visual: Reference[] };

function environment() {
  const master = JSON.parse(readFileSync(masterFile, "utf8")) as Master;
  const api = `/api/projects/${master.projectId}`;
  const sales = `/p/${master.projectId}/sales`;
  return {
    ...master,
    inventory: `${api}/inventory`,
    drafts: `${api}/finance/sales/order-drafts`,
    sales,
    list: `${sales}/orders`,
  };
}

let session: Awaited<ReturnType<ReturnType<Page["context"]>["cookies"]>>;
async function authenticate(page: Page) {
  if (!session) {
    await signIn(page);
    session = await page.context().cookies();
  } else {
    await page.context().addCookies(session);
  }
}

async function seedDraft(page: Page, count: number): Promise<Reference> {
  const env = environment();
  const result = await body<SalesOrderDraftView>(
    await mutate(page, env.drafts, {
      id: randomUUID(),
      customerId: env.customer.id,
      currency: "EUR",
      address: env.billing,
      lines: Array.from({ length: count }, (_, index) => ({
        id: randomUUID(),
        description: `Synthetic workshop position ${index + 1}`,
        quantity: 2,
        unit: "h",
        unitNet: "30.00",
        taxBasisPoints: 1900,
      })),
    }),
  );
  expect(result.lines).toHaveLength(count);
  expect(result.amounts.totals).toMatchObject(
    count === 20
      ? { net: "1200.00", tax: "228.00", gross: "1428.00" }
      : { net: "3000.00", tax: "570.00", gross: "3570.00" },
  );
  return { id: result.id, reference: result.reference };
}

async function setup(page: Page): Promise<Seeded> {
  const env = environment();
  mkdirSync(output, { recursive: true });
  if (existsSync(dataFile)) return JSON.parse(readFileSync(dataFile, "utf8"));
  const catalogue = [];
  for (const [label, name] of [
    ["STOCK", "Synthetic in-stock washer"],
    ["ZERO", "Synthetic zero-stock plate"],
  ]) {
    const sku = `${label}-UX16-${randomUUID().slice(0, 8)}`;
    const article = await body<Article>(
      await mutate(page, `${env.inventory}/articles`, {
        sku,
        name,
        baseUnitCode: "piece",
        activate: true,
        location: "UX16 exercise shelf",
      }),
    );
    catalogue.push({ ...article, sku, name });
  }
  await body(
    await mutate(
      page,
      `${env.inventory}/items/${catalogue[0]!.positions[0]!.id}/movements`,
      {
        externalKey: randomUUID(),
        kind: "receipt",
        delta: 12,
        reason: "Synthetic UX16 local stock",
      },
    ),
  );
  const visual = [await seedDraft(page, 20), await seedDraft(page, 50)];
  const data = { catalogue, visual };
  writeFileSync(dataFile, JSON.stringify(data));
  return data;
}

type Step = {
  action: string;
  kind: "click" | "key" | "field" | "select";
  category?: "section" | "edit" | "disclosure";
  elapsedMs: number;
};
function measure() {
  const steps: Step[] = [];
  const start = performance.now();
  return {
    async step(
      action: string,
      kind: Step["kind"],
      operation: () => Promise<unknown>,
      category?: Step["category"],
    ) {
      await operation();
      steps.push({
        action,
        kind,
        category,
        elapsedMs: Math.round(performance.now() - start),
      });
    },
    result(dialogs: string[]) {
      return {
        elapsedMs: Math.round(performance.now() - start),
        clicks: steps.filter(({ kind }) => kind === "click").length,
        keys: steps.filter(({ kind }) => kind === "key").length,
        fields: steps.filter(({ kind }) => kind === "field").length,
        nativeSelections: steps.filter(({ kind }) => kind === "select").length,
        mandatorySections: steps.filter(
          ({ category }) => category === "section",
        ).length,
        editOpeners: steps.filter(({ category }) => category === "edit").length,
        disclosures: steps.filter(({ category }) => category === "disclosure")
          .length,
        dialogs,
        steps,
      };
    },
  };
}

async function positions(page: Page, measureRun?: ReturnType<typeof measure>) {
  const nav = page.getByRole("navigation", { name: "Layout sections" });
  const control =
    page.viewportSize()!.width > 760
      ? nav.getByRole("button", { name: "Line items", exact: true })
      : nav.getByRole("combobox");
  await expect(
    grid(page).or(control).filter({ visible: true }).first(),
  ).toBeVisible();
  if (!(await grid(page).isVisible())) {
    const activate = () =>
      page.viewportSize()!.width > 760
        ? control.click()
        : control.selectOption({ label: "Line items" });
    if (measureRun)
      await measureRun.step("Open Line items", "click", activate, "section");
    else await activate();
  }
  await expect(grid(page)).toBeVisible();
}

async function centerHit(control: Locator) {
  return control.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    return { x, y, hit: element.contains(document.elementFromPoint(x, y)) };
  });
}

async function clickCenter(page: Page, control: Locator) {
  await expect(control).toBeVisible();
  await expect.poll(async () => (await centerHit(control)).hit).toBe(true);
  const { x, y } = await centerHit(control);
  await page.mouse.click(x, y);
}

function response(page: Page, path: string, method: "POST" | "PATCH") {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
}

async function observer(page: Page) {
  await page.evaluate(() => {
    const observed = new Set<string>();
    const observer = new MutationObserver(() => {
      for (const element of document.querySelectorAll(
        "dialog[open], [role=dialog][aria-modal=true]",
      )) {
        const label =
          element.getAttribute("aria-label") ??
          element.querySelector("h1,h2,h3")?.textContent ??
          "dialog";
        observed.add(label.trim());
      }
      document.documentElement.dataset.ux16Dialogs = JSON.stringify([
        ...observed,
      ]);
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
    });
  });
  return {
    async dialogs() {
      return page
        .locator("html")
        .evaluate(
          (root) => JSON.parse(root.dataset.ux16Dialogs ?? "[]") as string[],
        );
    },
  };
}

async function newOrder(page: Page, data: Seeded) {
  const env = environment();
  const watches = await observer(page);
  const run = measure();
  await run.step("Start New order from list", "click", () =>
    page.getByRole("link", { name: "New order", exact: true }).click(),
  );
  const customer = order(page).getByRole("combobox", {
    name: "Customer",
    exact: true,
  });
  await expect(customer).toBeVisible();
  if (legacy) {
    await run.step("Select synthetic customer", "select", () =>
      customer.selectOption(env.customer.id),
    );
  } else {
    await run.step("Type customer name", "field", () =>
      customer.fill(env.customer.name),
    );
    await run.step("Choose customer result", "click", () =>
      page
        .locator(`[role=option][data-choice-id="customer:${env.customer.id}"]`)
        .click(),
    );
  }
  const street = order(page).getByLabel("Street", { exact: true });
  const billing = order(page)
    .locator("summary")
    .filter({ hasText: "Billing address" });
  if (legacy && !(await street.isVisible())) {
    const overview = page
      .getByRole("navigation", { name: "Layout sections" })
      .getByRole("button", { name: "Overview", exact: true });
    await run.step("Open Overview", "click", () => overview.click(), "section");
  }
  if (legacy || (await street.isVisible())) {
    if ((await billing.isVisible()) && !(await street.isVisible()))
      await run.step(
        "Open billing fields",
        "click",
        () => billing.click(),
        "disclosure",
      );
    if (await street.isVisible()) {
      for (const [label, value] of [
        ["Street", env.billing.street],
        ["House number", env.billing.houseNumber],
        ["Postal code", env.billing.postalCode],
        ["City", env.billing.city],
        ["Country code", env.billing.countryCode],
      ] as const) {
        const field = order(page).getByLabel(label, { exact: true });
        if ((await field.count()) && (await field.inputValue()) !== value)
          await run.step(`Enter ${label}`, "field", () => field.fill(value));
      }
    }
  }
  await positions(page, run);
  if (!legacy) await expect(search(page)).toBeVisible();
  for (const [index, article] of data.catalogue.entries()) {
    const row = rows(page).nth(index);
    if (legacy) {
      if (index) {
        await run.step("Insert next position", "click", () =>
          grid(page)
            .getByRole("button", { name: "Add line", exact: true })
            .click(),
        );
      }
      await run.step(
        `Find ${article.sku}`,
        "click",
        () => row.getByLabel("Find item (F2)", { exact: true }).click(),
        "disclosure",
      );
      await run.step("Type SKU", "field", () =>
        row
          .getByRole("searchbox", { name: "Search items", exact: true })
          .fill(article.sku),
      );
      await run.step("Choose exact article master", "select", () =>
        row
          .getByRole("combobox", { name: "Item or service", exact: true })
          .selectOption(`article:${article.id}`),
      );
    } else {
      await run.step("Type SKU", "field", () => search(page).fill(article.sku));
      await run.step("Choose exact article result", "click", () =>
        page
          .locator(`[role=option][data-choice-id="article:${article.id}"]`)
          .click(),
      );
      await expect(qty(row)).toBeFocused();
    }
    await run.step("Enter quantity", "field", () => qty(row).fill("2"));
    await run.step("Enter net unit price", "field", () =>
      row
        .getByLabel("Net unit price", { exact: true })
        .fill(index ? "10.00" : "25.00"),
    );
  }
  await expect(grid(page).locator("[data-position-summary]")).toContainText(
    "70.00 EUR",
  );
  const save = response(page, env.drafts, "POST");
  await run.step("Save draft", "click", () =>
    order(page)
      .getByRole("button", { name: "Save draft", exact: true })
      .click(),
  );
  const saved = await body<SalesOrderDraftView>(await save);
  const result = run.result(await watches.dialogs());
  const persisted = await body<SalesOrderDraftView>(
    await page.request.get(`${env.drafts}/${saved.id}`),
  );
  expect(persisted.status).toBe("draft");
  expect(persisted.customerId).toBe(env.customer.id);
  expect(persisted.amounts.totals).toMatchObject({
    net: "70.00",
    tax: "0.00",
    gross: "70.00",
  });
  expect(persisted.lines.map(({ articleId }) => articleId)).toEqual(
    data.catalogue.map(({ id }) => id),
  );
  expect(
    persisted.lines.map(({ quantity, unitNet }) => [String(quantity), unitNet]),
  ).toEqual([
    ["2", "25.00"],
    ["2", "10.00"],
  ]);
  expect(persisted.lines.map(({ id }) => id)).toEqual(
    saved.lines.map(({ id }) => id),
  );
  return {
    ...result,
    draftId: saved.id,
    lineIds: saved.lines.map(({ id }) => id),
    totals: saved.amounts.totals,
  };
}

async function findOrder(page: Page, reference: string, displayedReference: string) {
  const input = page.getByRole("searchbox", { name: "Search orders" });
  await input.fill(reference);
  await input.press("Enter");
  await expect(
    table(page).getByRole("row").filter({ hasText: displayedReference }),
  ).toHaveCount(1);
}

async function editAndReturn(page: Page, sample: Reference) {
  const env = environment();
  const original = await body<SalesOrderDraftView>(
    await page.request.get(`${env.drafts}/${sample.id}`),
  );
  const displayedReference = original.draftReference ?? sample.reference;
  await findOrder(page, sample.reference, displayedReference);
  const watches = await observer(page);
  const run = measure();
  if (legacy) {
    await run.step("Select result in the order list", "click", () =>
      table(page)
        .getByRole("button", { name: sample.reference, exact: true })
        .click(),
    );
    const quick = page.getByRole("region", {
      name: "Order quick view",
      exact: true,
    });
    const quickPositions = quick.getByRole("table", {
      name: "Order line items",
      exact: true,
    });
    await expect(quickPositions.locator("tbody tr")).toHaveCount(20);
    const open = quick.getByRole("link", { name: "Open order", exact: true });
    await run.step("Open full order", "click", () => clickCenter(page, open));
    const record = page.getByTestId("sales-order-detail");
    await expect(
      record.getByRole("heading", { name: sample.reference, exact: true }),
    ).toBeVisible();
    const edit = record.getByRole("link", { name: "Edit draft", exact: true });
    const details = record.getByRole("button", {
      name: "More actions",
      exact: true,
    });
    if ((await details.isVisible()) && !(await edit.isVisible()))
      await run.step(
        "Reveal draft actions",
        "click",
        () => details.click(),
        "disclosure",
      );
    await run.step("Enter draft editing", "click", () => edit.click(), "edit");
  } else {
    await run.step("Open order reference", "click", () =>
      table(page)
        .getByRole("link", { name: displayedReference, exact: true })
        .click(),
    );
  }
  await expect(order(page)).toBeVisible();
  await positions(page, run);
  await expect(rows(page)).toHaveCount(20);
  await run.step("Edit last quantity", "field", () =>
    qty(rows(page).last()).fill("3"),
  );
  await expect(grid(page).locator("[data-position-summary]")).toContainText(
    "1230.00 EUR",
  );
  const save = response(page, `${env.drafts}/${sample.id}`, "PATCH");
  if (legacy) {
    await run.step("Save draft", "click", () =>
      order(page)
        .getByRole("button", { name: "Save draft", exact: true })
        .click(),
    );
    await body(await save);
    const back = page.getByRole("link", {
      name: "Back to orders",
      exact: true,
    });
    const fallback = page.getByRole("link", {
      name: "Back to backlog",
      exact: true,
    });
    if (await back.isVisible())
      await run.step("Return to order list", "click", () => back.click());
    else if (await fallback.isVisible())
      await run.step("Return to Sales list", "click", () => fallback.click());
    else
      await run.step("Return via Orders navigation", "click", () =>
        page.getByRole("link", { name: "Orders", exact: true }).first().click(),
      );
  } else {
    await run.step("Save and close", "click", () =>
      saveAndCloseOrderDraft(order(page)),
    );
    await body(await save);
  }
  await expect(table(page)).toBeVisible();
  const result = run.result(await watches.dialogs());
  const restored = await page
    .getByRole("searchbox", { name: "Search orders" })
    .inputValue();
  const persisted = await body<SalesOrderDraftView>(
    await page.request.get(`${env.drafts}/${sample.id}`),
  );
  expect(persisted.lines).toHaveLength(20);
  expect(persisted.lines.map(({ id }) => id)).toEqual(
    original.lines.map(({ id }) => id),
  );
  expect(String(persisted.lines.at(-1)?.quantity)).toBe("3");
  expect(persisted.amounts.totals).toMatchObject({
    net: "1230.00",
    tax: "233.70",
    gross: "1463.70",
  });
  if (!legacy) expect(restored).toBe(sample.reference);
  return {
    ...result,
    draftId: sample.id,
    filterRestored: restored === sample.reference,
    lineIds: persisted.lines.map(({ id }) => id),
    totals: persisted.amounts.totals,
  };
}

test("measures matched draft entry and list-to-draft editing", async ({
  browser,
  baseURL,
  page,
}) => {
  test.skip(
    ["visual", "position-50"].includes(process.env.E2E_AP08_UX16_RUN ?? ""),
  );
  test.setTimeout(300_000);
  const env = environment();
  await page.setViewportSize({ width: 1440, height: 900 });
  await authenticate(page);
  await page.goto(env.list);
  await expect(table(page)).toBeVisible();
  const data = await setup(page);
  const samples = [];
  const storageState = await page.context().storageState();
  for (let repetition = 0; repetition < 3; repetition++) {
    const sample = await seedDraft(page, 20);
    const run = await browser.newContext({
      baseURL,
      storageState,
      viewport: { width: 1440, height: 900 },
    });
    try {
      const entryPage = await run.newPage();
      await entryPage.goto(env.list);
      await expect(table(entryPage)).toBeVisible();
      const entry = await newOrder(entryPage, data);
      await entryPage.close();
      const editPage = await run.newPage();
      await editPage.goto(env.list);
      await expect(table(editPage)).toBeVisible();
      const edit = await editAndReturn(editPage, sample);
      if (!legacy) {
        expect(entry).toMatchObject({
          mandatorySections: 0,
          editOpeners: 0,
          dialogs: [],
        });
        expect(edit).toMatchObject({
          mandatorySections: 0,
          editOpeners: 0,
          dialogs: [],
        });
      }
      samples.push({ entry, edit });
    } finally {
      await run.close();
    }
  }
  const stock = await body<{
    items: { id: string; onHand: number; reserved: number }[];
  }>(await page.request.get(`${env.inventory}/items`));
  expect(
    data.catalogue.map(({ positions }) =>
      stock.items.find(({ id }) => id === positions[0]!.id),
    ),
  ).toMatchObject([
    { onHand: 12, reserved: 0 },
    { onHand: 0, reserved: 0 },
  ]);
  writeFileSync(
    `${output}/${phase}-steps.json`,
    JSON.stringify(samples, null, 2),
  );
});

test("persists a correction to position 50 from the narrow editor", async ({
  page,
}) => {
  test.skip(
    ["visual", "workflow"].includes(process.env.E2E_AP08_UX16_RUN ?? ""),
  );
  const env = environment();
  const width = Number(process.env.E2E_AP08_UX16_WIDTH ?? 320);
  await page.setViewportSize({ width, height: 740 });
  await authenticate(page);
  await page.goto(env.list);
  const sample = await seedDraft(page, 50);
  const before = await body<SalesOrderDraftView>(
    await page.request.get(`${env.drafts}/${sample.id}`),
  );
  await page.goto(
    `${env.sales}/record?kind=order&id=${sample.id}${legacy ? "&mode=edit" : ""}`,
  );
  await positions(page);
  const last = rows(page).last();
  const quantity = qty(last);
  await expect(rows(page)).toHaveCount(50);
  await expect(quantity).toHaveValue("2");
  if (legacy) {
    await quantity.scrollIntoViewIfNeeded();
  } else {
    await grid(page)
      .locator("[data-position-scroll]")
      .evaluate((element) => {
        element.scrollIntoView({ block: "end" });
        element.scrollTop = element.scrollHeight;
      });
  }
  await clickCenter(page, quantity);
  await expect(quantity).toBeFocused();
  await quantity.fill("3");
  await expect(grid(page).locator("[data-position-summary]")).toContainText(
    "3605.70 EUR",
  );
  const save = response(page, `${env.drafts}/${sample.id}`, "PATCH");
  await order(page)
    .getByRole("button", { name: "Save draft", exact: true })
    .click();
  await body(await save);
  const after = await body<SalesOrderDraftView>(
    await page.request.get(`${env.drafts}/${sample.id}`),
  );
  expect(after.status).toBe("draft");
  expect(after.lines.map(({ id }) => id)).toEqual(
    before.lines.map(({ id }) => id),
  );
  expect(after.lines.map(({ quantity }) => String(quantity))).toEqual([
    ...Array(49).fill("2"),
    "3",
  ]);
  expect(after.amounts.totals).toMatchObject({
    net: "3030.00",
    tax: "575.70",
    gross: "3605.70",
  });
  writeFileSync(
    `${output}/${phase}-position-50-${width}.json`,
    JSON.stringify(
      {
        draftId: sample.id,
        lineIds: after.lines.map(({ id }) => id),
        totals: after.amounts.totals,
      },
      null,
      2,
    ),
  );
});

test("reviews the matched desktop and mobile 20/50 line drafts", async ({
  page,
}) => {
  test.skip(
    ["workflow", "position-50"].includes(process.env.E2E_AP08_UX16_RUN ?? ""),
  );
  test.setTimeout(360_000);
  const env = environment();
  await authenticate(page);
  await page.goto(env.list);
  const data = await setup(page);
  const directory = `${output}/browser`;
  mkdirSync(directory, { recursive: true });
  type BrowserCapture = {
    scene: string;
    viewport: string;
    scheme: string;
    overflow: number;
    mountedQuantities: number;
    visibleQuantities: number;
    scrollViewportHeight: number;
    scrollTop: number;
    lastQuantity: boolean;
  };
  const captures: BrowserCapture[] = [];
  async function capture(
    scene: string,
    viewport: string,
    scheme: "light" | "dark",
  ) {
    const { renderedScheme, ...dom } = await page.evaluate(() => {
      const inside = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return element.contains(
          document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          ),
        );
      };
      const quantities = [
        ...document.querySelectorAll(
          "[data-position-row] [data-position-cell=quantity]",
        ),
      ];
      const scroll = document.querySelector("[data-position-scroll]");
      return {
        renderedScheme: matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light",
        overflow: Math.max(
          0,
          document.documentElement.scrollWidth - innerWidth,
        ),
        mountedQuantities: quantities.length,
        visibleQuantities: quantities.filter(inside).length,
        scrollViewportHeight: scroll?.clientHeight ?? 0,
        scrollTop: scroll?.scrollTop ?? 0,
        lastQuantity: quantities.at(-1) ? inside(quantities.at(-1)!) : false,
      };
    });
    expect(renderedScheme).toBe(scheme);
    expect(dom.overflow).toBe(0);
    captures.push({ scene, viewport, scheme, ...dom });
    await page.screenshot({
      path: `${directory}/${phase}-${scene}-${viewport}-${scheme}.png`,
      animations: "disabled",
    });
  }
  for (const [width, height] of sizes) {
    if (
      process.env.E2E_AP08_UX16_WIDTH &&
      Number(process.env.E2E_AP08_UX16_WIDTH) !== width
    )
      continue;
    await page.setViewportSize({ width, height });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const [index, count] of [20, 50].entries()) {
        const sample = data.visual[index]!;
        await page.goto(
          `${env.sales}/record?kind=order&id=${sample.id}${legacy ? "&mode=edit" : ""}`,
        );
        await expect(order(page)).toBeVisible();
        const customer = order(page).getByRole("combobox", {
          name: "Customer",
          exact: true,
        });
        await expect(customer).toBeVisible();
        if (count === 20) {
          if (!legacy) {
            await expect(search(page)).toHaveCount(1);
            await expect(
              grid(page).locator("[data-position-summary]"),
            ).toContainText("1428.00 EUR");
          } else {
            await expect(search(page)).toHaveCount(0);
          }
          await capture("initial", `${width}x${height}`, colorScheme);
        }
        await positions(page);
        await expect(search(page)).toHaveCount(legacy ? 0 : 1);
        await expect(rows(page)).toHaveCount(count);
        await expect(
          grid(page).locator("[data-position-summary]"),
        ).toContainText(count === 20 ? "1428.00 EUR" : "3570.00 EUR");
        const last = rows(page).last();
        await expect(description(last)).toHaveValue(
          `Synthetic workshop position ${count}`,
        );
        const scroll = grid(page).locator("[data-position-scroll]");
        if (legacy) await qty(last).scrollIntoViewIfNeeded();
        else {
          await scroll.evaluate((element) => {
            element.scrollIntoView({ block: "end" });
            element.scrollTop = element.scrollHeight;
          });
          await expect(qty(last)).toBeInViewport();
          await expect
            .poll(async () => (await centerHit(qty(last))).hit)
            .toBe(true);
          const save = order(page).getByRole("button", {
            name: "Save draft",
            exact: true,
          });
          await expect(save).toBeInViewport();
          if (width === 320) {
            await expect
              .poll(async () => (await centerHit(save)).hit)
              .toBe(true);
            await expect
              .poll(async () => (await centerHit(search(page))).hit)
              .toBe(true);
            await expect
              .poll(() =>
                qty(last).evaluate((element: HTMLInputElement) => {
                  const label = element.labels?.[0];
                  if (!label) return false;
                  const bounds = label.getBoundingClientRect();
                  return label.contains(
                    document.elementFromPoint(bounds.left + 5, bounds.top + 6),
                  );
                }),
              )
              .toBe(true);
          }
        }
        await capture(`rows${count}`, `${width}x${height}`, colorScheme);
      }
    }
  }
  if (!process.env.E2E_AP08_UX16_WIDTH) {
    writeFileSync(
      `${output}/${phase}-visual-dom.json`,
      JSON.stringify(captures, null, 2),
    );
  }
});
