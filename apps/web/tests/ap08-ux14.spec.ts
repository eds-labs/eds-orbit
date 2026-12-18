import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import type { SalesPriceRuleInput } from "../../../packages/schemas/src/sales-pricing";
import {
  salesOrderDraftStandardLayout,
  salesOrderDraftStudioFieldIds,
} from "../../../packages/studio/src/sales-order-record";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import { body, mutate } from "./ap08-invoice-helpers";
import { revealDraftPositions } from "./ap08-order-workspace-helpers";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const artifacts = ".runtime/ap08-ux14";
const fixtureFile = `${artifacts}/fixture.json`;
const draftIdsFile = `${artifacts}/comparison-drafts.json`;
const phase = process.env.E2E_AP08_FAST_ENTRY_VISUAL;
const mode = process.env.E2E_AP08_MODE ?? "studio";
const sizes = [
  [1366, 768],
  [1440, 900],
  [1920, 1080],
  [760, 900],
  [390, 844],
  [320, 740],
] as const;

type Article = { id: string; sku: string; name: string; unit: string };
function fixture() {
  const data = JSON.parse(readFileSync(fixtureFile, "utf8")) as {
    projectId: string;
    customer: { id: string; name: string };
    articles: Article[];
    billing: {
      street: string;
      houseNumber: string;
      postalCode: string;
      city: string;
      countryCode: string;
    };
  };
  const api = `/api/projects/${data.projectId}`;
  const sales = `/p/${data.projectId}/sales`;
  return {
    ...data,
    api,
    drafts: `${api}/finance/sales/order-drafts`,
    orders: `${sales}/orders`,
    draftUrl: (id: string) => `${sales}/record?kind=order&mode=edit&id=${id}`,
  };
}

test.skip(
  process.env.E2E_AP08_FAST_ENTRY !== "1" ||
    !existsSync(SEED) ||
    !existsSync(fixtureFile),
  "requires the isolated AP08 telephone order browser fixture",
);

const editor = (page: Page) => page.getByTestId("sales-order-draft");
const positions = (page: Page) =>
  editor(page).getByTestId("sales-position-editor");
const rows = (page: Page) => positions(page).locator("[data-position-row]");
const intake = (page: Page) =>
  positions(page).getByTestId("sales-position-intake");
const search = (page: Page) =>
  intake(page).locator("[data-position-intake-search]");
const quantity = (row: Locator) => row.getByLabel("Quantity", { exact: true });
const price = (row: Locator) =>
  row.getByLabel("Net unit price", { exact: true });
const description = (row: Locator) =>
  row.getByLabel("Description", { exact: true });
const articleOption = (page: Page, article: Article) =>
  page.locator(`[role="option"][data-choice-id$=":${article.id}"]`);

let cookies: Awaited<ReturnType<ReturnType<Page["context"]>["cookies"]>>;
async function signInOnce(page: Page) {
  if (cookies) await page.context().addCookies(cookies);
  else {
    await signIn(page);
    cookies = await page.context().cookies();
  }
}

async function draftWithLines(page: Page, count: number) {
  const { customer, drafts, billing, articles } = fixture();
  return body<SalesOrderDraftView>(
    await mutate(page, drafts, {
      id: randomUUID(),
      customerId: customer.id,
      currency: "EUR",
      address: billing,
      lines: Array.from({ length: count }, (_, index) => ({
        id: randomUUID(),
        description: `${articles[index % 10]!.name} · ${String(index + 1).padStart(2, "0")}`,
        unit: "piece",
        quantity: index === 0 ? "2.5" : (index % 4) + 1,
        unitNet: `${12 + index}.50`,
        taxBasisPoints: 1900,
      })),
    }),
  );
}

async function openDraft(page: Page, id: string) {
  await page.goto(fixture().draftUrl(id));
  await revealDraftPositions(page);
  await expect(rows(page).first()).toBeVisible();
}

test("captures the same persisted order drafts at six widths in both themes", async ({
  page,
}) => {
  test.skip(
    phase !== "before" && phase !== "after",
    "opt-in visual comparison",
  );
  test.setTimeout(300_000);
  await signInOnce(page);
  await page.goto(fixture().orders);
  const counts = [20, 50] as const;
  if (!existsSync(draftIdsFile)) {
    expect(phase).toBe("before");
    const drafts = [];
    for (const count of counts)
      drafts.push((await draftWithLines(page, count)).id);
    writeFileSync(draftIdsFile, JSON.stringify(drafts));
  }
  const draftIds = JSON.parse(readFileSync(draftIdsFile, "utf8")) as string[];
  const onlyWidth = process.env.E2E_AP08_FAST_ENTRY_VISUAL_WIDTH;
  mkdirSync(`${artifacts}/browser`, { recursive: true });
  for (const [width, height] of sizes) {
    if (onlyWidth && Number(onlyWidth) !== width) continue;
    for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme });
      async function capture(scene: string) {
        await expect
          .poll(() =>
            page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          )
          .toBe(true);
        await page.screenshot({
          path: `${artifacts}/browser/${phase}-${scene}-${width}x${height}-${colorScheme}.png`,
          animations: "disabled",
        });
      }
      for (const [index, count] of counts.entries()) {
        await openDraft(page, draftIds[index]!);
        await expect(rows(page)).toHaveCount(count);
        await quantity(rows(page).first()).scrollIntoViewIfNeeded();
        await capture(`grid-${count}`);
        if (count === 20) {
          const find =
            phase === "before"
              ? rows(page)
                  .first()
                  .getByRole("combobox", { name: "Item or service" })
              : search(page);
          const article = fixture().articles[0]!;
          await find.fill(article.sku);
          await expect(articleOption(page, article)).toBeVisible();
          await capture("search");
          await find.press("Escape");
        }
      }
    }
  }
});

function fixtureUuid(id: string, purpose: string) {
  const hash = createHash("sha256").update(`${id}:${purpose}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

let pricesPublished = false;
async function publishArticlePrices(page: Page) {
  if (pricesPublished) return;
  const { api, customer, articles } = fixture();
  for (const [index, article] of articles.entries()) {
    const rule = {
      ruleId: fixtureUuid(article.id, "customer-rule"),
      requestId: fixtureUuid(article.id, "publish"),
      expectedVersion: null,
      scope: "customer",
      articleId: article.id,
      currency: "EUR",
      unitCode: article.unit,
      customerId: customer.id,
      groupId: null,
      listId: null,
      validFrom: "2026-01-01",
      validUntil: null,
      archived: false,
      priority: 0,
      value: {
        kind: "price",
        net: "12.50",
        ...(index === 0 && { tiers: [{ minimum: "10", net: "8.00" }] }),
        campaign: false,
        combinable: true,
        convert: true,
      },
    } satisfies SalesPriceRuleInput;
    await body(
      await mutate(page, `${api}/sales/pricing/conditions/publish`, rule),
    );
  }
  pricesPublished = true;
}

async function newDraft(page: Page) {
  await page.goto(fixture().orders);
  await page
    .getByRole("link", { name: "New order", exact: true })
    .press("Enter");
  await expect(editor(page)).toBeVisible();
  await revealDraftPositions(page);
  return editor(page);
}

async function chooseCustomerWithKeyboard(page: Page) {
  const { customer } = fixture();
  const input = editor(page).getByRole("combobox", {
    name: "Customer",
    exact: true,
  });
  await input.pressSequentially(customer.name);
  await expect(
    page.locator(`[role="option"][data-choice-id="customer:${customer.id}"]`),
  ).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue(new RegExp(customer.name));
}

async function selectSearchedArticle(page: Page, article: Article) {
  await expect(search(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(article.sku);
  await expect(articleOption(page, article)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
}

function observeSalesWrites(page: Page) {
  const writes: string[] = [];
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (
      /\/finance\/sales\/|\/finance\/ledger\//u.test(pathname) &&
      ["POST", "PATCH", "PUT", "DELETE"].includes(request.method()) &&
      !pathname.endsWith("/price-preview") &&
      !pathname.endsWith("/line-totals")
    )
      writes.push(`${request.method()} ${pathname}`);
  });
  return writes;
}

function draftResponse(page: Page, path: string, method: "POST" | "PATCH") {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
}

async function tabToIntake(page: Page) {
  for (let count = 0; count < 35; count++) {
    if (
      await search(page).evaluate((input) => input === document.activeElement)
    )
      return;
    await page.keyboard.press("Tab");
  }
  await expect(search(page)).toBeFocused();
}

test("enters ten catalog items without a mouse and saves only one unbooked draft", async ({
  page,
}) => {
  test.skip(Boolean(phase));
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInOnce(page);
  await page.goto(fixture().orders);
  await publishArticlePrices(page);
  const draft = await newDraft(page);
  await chooseCustomerWithKeyboard(page);
  await expect(draft.getByText(/Workshop Lane/).first()).toBeVisible();
  await tabToIntake(page);
  const writes = observeSalesWrites(page);
  const catalog = fixture().articles;
  const articles = [...catalog.slice(0, 9), catalog[10]!];
  for (const [index, article] of articles.entries()) {
    await selectSearchedArticle(page, article);
    const row = rows(page).nth(index);
    await expect(rows(page)).toHaveCount(index + 1);
    await expect(quantity(row)).toBeFocused();
    await expect(description(row)).toHaveValue(article.name);
    if (index === 0) {
      await page.keyboard.type("12");
      await expect(quantity(row)).toHaveValue("12");
      await page.keyboard.press("Enter");
      const unit = row.getByRole("combobox", { name: "Sales unit" });
      await expect(unit).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(price(row)).toBeFocused();
    } else if (index === 1) {
      await page.keyboard.press("Enter");
      await expect(price(row)).toBeFocused();
      await expect(
        row.getByText("Available: 32 piece", { exact: true }),
      ).toBeVisible();
    } else if (index === articles.length - 1) {
      await page.keyboard.type("2.5");
      await expect(quantity(row)).toHaveValue("2.5");
    }
    if (index + 1 < articles.length) {
      await page.keyboard.press("F2");
      await expect(search(page)).toBeFocused();
    }
  }
  await expect(price(rows(page).last())).toHaveValue("12.50");
  await expect(
    draft.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeEnabled();
  expect(writes).toEqual([]);
  await expect(
    positions(page).locator("[data-position-summary]"),
  ).toContainText("227.25 EUR");
  mkdirSync(`${artifacts}/browser`, { recursive: true });
  await page.screenshot({
    path: `${artifacts}/browser/after-ten-keyboard-lines-1440x900-light.png`,
    animations: "disabled",
  });
  const save = draftResponse(page, fixture().drafts, "POST");
  await page.keyboard.down("Control");
  await page.keyboard.down("s");
  await page.keyboard.down("s");
  await page.keyboard.up("s");
  await page.keyboard.up("Control");
  const saved = await body<SalesOrderDraftView>(await save);
  expect(saved).toMatchObject({ status: "draft", version: 1 });
  expect(saved.lines.map(({ articleId }) => articleId)).toEqual(
    articles.map(({ id }) => id),
  );
  expect(saved.lines[0]).toMatchObject({ quantity: 12, unitNet: "8.00" });
  expect(saved.lines.at(-1)).toMatchObject({
    quantity: "2.5",
    unitNet: "12.50",
  });
  await expect
    .poll(() => new URL(page.url()).searchParams.get("id"))
    .toBe(saved.id);
  await expect(
    draft.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeDisabled();
  expect(writes).toEqual([`POST ${fixture().drafts}`]);
  const persisted = await body<SalesOrderDraftView>(
    await page.request.get(`${fixture().drafts}/${saved.id}`),
  );
  expect(persisted).toMatchObject({
    status: "draft",
    version: 1,
    lines: saved.lines,
  });
});

test("stages a unit and a bundle explicitly, then handles Escape, duplicate, delete and invalid focus", async ({
  page,
}) => {
  test.skip(Boolean(phase));
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInOnce(page);
  await page.goto(fixture().orders);
  await publishArticlePrices(page);
  const draft = await newDraft(page);
  await chooseCustomerWithKeyboard(page);
  const [cartonArticle] = fixture().articles;
  const bundle = fixture().articles.at(-1)!;
  const writes = observeSalesWrites(page);
  await tabToIntake(page);
  await page.keyboard.type("UX14-no-matching-item");
  await expect(
    page.getByText("No matching items.", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(search(page)).toHaveAttribute("aria-expanded", "false");
  await expect(draft).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  const multi = intake(page).getByRole("button", {
    name: "Select multiple items",
  });
  await multi.press("Enter");
  await selectSearchedArticle(page, cartonArticle!);
  await selectSearchedArticle(page, cartonArticle!);
  await selectSearchedArticle(page, cartonArticle!);
  await selectSearchedArticle(page, bundle);
  await page.keyboard.press("Escape");
  await expect(search(page)).toHaveAttribute("aria-expanded", "false");
  await expect(
    intake(page)
      .getByRole("list", { name: "Selected items" })
      .getByRole("listitem"),
  ).toHaveCount(2);
  await expect(rows(page)).toHaveCount(1);
  const commit = intake(page).getByRole("button", {
    name: "Insert selected items",
  });
  await commit.press("Enter");
  await expect(rows(page)).toHaveCount(2);
  const first = rows(page).nth(0);
  const second = rows(page).nth(1);
  await expect(description(first)).toHaveValue(cartonArticle!.name);
  await expect(description(second)).toHaveValue(bundle.name);
  await expect(quantity(first)).toBeFocused();
  await page.keyboard.type("1.2");
  await page.keyboard.press("Enter");
  const unit = first.getByRole("combobox", { name: "Sales unit" });
  await expect(unit).toBeFocused();
  await unit.selectOption("carton");
  await expect(unit).toHaveValue("carton");
  await expect(quantity(first)).toHaveValue("1.2");
  const details = second.locator("[data-position-details-toggle]");
  await details.press("Enter");
  const disclosure = second.locator("details[data-position-details]");
  await expect(disclosure).toHaveAttribute("open", "");
  await details.press("Escape");
  await expect(disclosure).not.toHaveAttribute("open", "");
  await expect(details).toBeFocused();
  await expect(draft).toBeVisible();
  await first.locator("[data-position-details-toggle]").press("Enter");
  await first.getByRole("button", { name: "Duplicate line 1" }).press("Enter");
  await expect(rows(page)).toHaveCount(3);
  const clone = rows(page).nth(1);
  const ids = await rows(page).evaluateAll((lines) =>
    lines.map((row) => row.getAttribute("data-position-row")),
  );
  expect(new Set(ids).size).toBe(3);
  await expect(quantity(clone)).toBeFocused();
  await expect(quantity(clone)).toHaveValue("1.2");
  await clone.locator("[data-position-details-toggle]").press("Enter");
  await clone.getByRole("button", { name: "Remove line 2" }).press("Enter");
  await expect(rows(page)).toHaveCount(2);
  await expect(description(rows(page).last())).toHaveValue(bundle.name);
  await expect(quantity(rows(page).last())).toBeFocused();
  await positions(page)
    .getByRole("button", { name: "Add manual line" })
    .press("Enter");
  const manual = rows(page).last();
  await expect(description(manual)).toBeFocused();
  await expect(rows(page)).toHaveCount(3);
  await page.keyboard.type("Hand-entered handling");
  await quantity(manual).fill("0");
  await expect(
    draft.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Meta+s");
  await expect(quantity(manual)).toBeFocused();
  await expect(quantity(manual)).toHaveAttribute("aria-invalid", "true");
  await expect(manual.getByText(/enter a positive quantity/i)).toBeVisible();
  expect(writes).toEqual([]);
});

test("keeps cells, cursor, scroll controls and Shell navigation usable with 20 and 50 lines", async ({
  page,
}) => {
  test.skip(Boolean(phase));
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInOnce(page);
  await page.goto(fixture().orders);
  const small = await draftWithLines(page, 20);
  const large = await draftWithLines(page, 50);
  const writes = observeSalesWrites(page);
  for (const [saved, count] of [
    [small, 20],
    [large, 50],
  ] as const) {
    await openDraft(page, saved.id);
    await expect(rows(page)).toHaveCount(count);
    const last = rows(page).last();
    const penultimate = rows(page).nth(count - 2);
    await quantity(last).scrollIntoViewIfNeeded();
    await expect(
      positions(page).locator("[data-position-columns]"),
    ).toBeInViewport();
    await expect(
      positions(page).locator("[data-position-summary]"),
    ).toBeInViewport();
    const saveButton = editor(page).getByRole("button", {
      name: "Save draft",
      exact: true,
    });
    await expect(saveButton).toBeInViewport();
    await expect(quantity(last)).toBeInViewport();
    await expect(
      rows(page).first().locator("[data-position-secondary]"),
    ).toContainText("Tax:");
    const input = quantity(last);
    await input.fill("12.50");
    await input.press("Home");
    await input.press("ArrowRight");
    await page.keyboard.press("Alt+ArrowUp");
    await expect(quantity(penultimate)).toBeFocused();
    expect(
      await quantity(penultimate).evaluate((element: HTMLInputElement) => [
        element.selectionStart,
        element.selectionEnd,
      ]),
    ).toEqual([1, 1]);
    await page.keyboard.press("Alt+ArrowDown");
    await expect(input).toBeFocused();
    expect(
      await input.evaluate((element: HTMLInputElement) => [
        element.selectionStart,
        element.selectionEnd,
      ]),
    ).toEqual([1, 1]);
    await expect(saveButton).toBeEnabled();
    const back = page.getByRole("link", {
      name: "Sales overview",
      exact: true,
    });
    await back.focus();
    await page.keyboard.press("Control+s");
    expect(writes).toHaveLength(count === 20 ? 0 : 1);
    await page.keyboard.press("Enter");
    const guard = page.getByRole("dialog", { name: "Unsaved changes" });
    await expect(guard).toBeVisible();
    await guard
      .getByRole("button", { name: "Keep editing", exact: true })
      .press("Enter");
    await expect(input).toHaveValue("12.50");
    const save = draftResponse(
      page,
      `${fixture().drafts}/${saved.id}`,
      "PATCH",
    );
    await input.focus();
    await page.keyboard.press("Meta+s");
    const updated = await body<SalesOrderDraftView>(await save);
    expect(updated).toMatchObject({
      status: "draft",
      version: saved.version + 1,
    });
    expect(updated.lines).toHaveLength(count);
    expect(updated.lines.at(-1)?.quantity).toBe("12.5");
  }
  expect(writes).toEqual([
    `PATCH ${fixture().drafts}/${small.id}`,
    `PATCH ${fixture().drafts}/${large.id}`,
  ]);
});

test("provides top intake in Studio standard and published layouts, and in the native fallback", async ({
  page,
}) => {
  test.skip(Boolean(phase));
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInOnce(page);
  const studio = `${fixture().api}/studio/views/sales.order.detail`;
  const draft = await newDraft(page);
  const more = draft.getByRole("button", { name: "More actions", exact: true });
  await more.click();
  const edit = draft.getByRole("link", { name: "Edit layout", exact: true });
  if (mode === "native") await expect(edit).toHaveCount(0);
  else await expect(edit).toBeVisible();
  await more.press("Escape");
  await chooseCustomerWithKeyboard(page);
  await tabToIntake(page);
  await selectSearchedArticle(page, fixture().articles[1]!);
  await expect(quantity(rows(page).first())).toBeFocused();
  if (mode === "native") return;

  const standard = await body<{ revision: number }>(
    await page.request.get(studio),
  );
  const layout = salesOrderDraftStandardLayout("en");
  const publishedLabel = "Published order currency";
  const currency = [...walkStudioNodes(layout.nodes)].find(
    ({ node }) =>
      node.kind === "field" &&
      node.fieldId === salesOrderDraftStudioFieldIds.currency,
  )?.node;
  if (currency?.kind !== "field")
    throw new Error("Missing registered order currency field");
  currency.label = publishedLabel;
  let revision = standard.revision;
  try {
    const saved = await body<{ revision: number }>(
      await mutate(
        page,
        `${studio}/draft`,
        { expectedRevision: revision, layout },
        "PUT",
      ),
    );
    revision = saved.revision;
    const published = await body<{ revision: number }>(
      await mutate(page, `${studio}/publish`, { expectedRevision: revision }),
    );
    revision = published.revision;
    await openDraft(page, (await draftWithLines(page, 20)).id);
    await expect(
      draft.getByRole("combobox", { name: publishedLabel, exact: true }),
    ).toBeVisible();
    await search(page).focus();
    await selectSearchedArticle(page, fixture().articles[2]!);
    await expect(rows(page)).toHaveCount(21);
    await expect(quantity(rows(page).last())).toBeFocused();
  } finally {
    if (revision !== standard.revision)
      await body(
        await mutate(page, `${studio}/restore-standard`, {
          expectedRevision: revision,
        }),
      );
  }
});

async function checkScrolledView(
  page: Page,
  artifact: string,
  alignment: ScrollLogicalPosition = "center",
) {
  const grid = positions(page).locator("[data-position-scroll]");
  await grid.evaluate((element, block) => {
    element.scrollIntoView({ block });
    element.scrollTop = element.scrollHeight;
  }, alignment);
  await expect
    .poll(() => grid.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  const save = editor(page).getByRole("button", {
    name: "Save draft",
    exact: true,
  });
  const searchLabel = intake(page).getByText("Search and add item", {
    exact: true,
  });
  for (const control of [
    save,
    searchLabel,
    search(page),
    positions(page).locator("[data-position-summary]"),
    quantity(rows(page).last()),
  ]) {
    await expect(control).toBeInViewport();
    await expect
      .poll(() =>
        control.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return element.contains(
            document.elementFromPoint(
              box.x + box.width / 2,
              box.y + box.height / 2,
            ),
          );
        }),
      )
      .toBe(true);
  }
  const saveBox = await save.boundingBox();
  const labelBox = await searchLabel.boundingBox();
  expect(labelBox!.y).toBeGreaterThanOrEqual(saveBox!.y + saveBox!.height);
  mkdirSync(`${artifacts}/browser`, { recursive: true });
  await page.screenshot({
    path: `${artifacts}/browser/${artifact}.png`,
    animations: "disabled",
  });
}

test("keeps Save available while editing 50 lines in the quick view", async ({
  page,
}) => {
  test.skip(
    Boolean(phase) || mode !== "studio",
    "quick view requires the Studio fixture",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInOnce(page);
  await page.goto(fixture().orders);
  const saved = await draftWithLines(page, 50);
  const listSearch = page.getByRole("searchbox", { name: "Search orders" });
  await listSearch.fill(saved.reference);
  await listSearch.press("Enter");
  const listRow = page.getByRole("row").filter({
    has: page.getByRole("link", { name: saved.draftReference, exact: true }),
  });
  await listRow
    .getByRole("cell")
    .filter({ hasText: fixture().customer.name })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Edit draft in quick view", exact: true })
    .click();
  await expect(rows(page)).toHaveCount(50);
  await expect(search(page)).toBeVisible();
  await checkScrolledView(page, "after-scrolled-quick-1440x900-light", "end");
});

test("keeps Save available while editing 50 lines on mobile", async ({
  page,
}) => {
  test.skip(Boolean(phase));
  await page.setViewportSize({ width: 390, height: 844 });
  await signInOnce(page);
  await page.goto(fixture().orders);
  const saved = await draftWithLines(page, 50);
  await openDraft(page, saved.id);
  await checkScrolledView(page, "after-scrolled-mobile-390x844-light");
});
