import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  salesOfferDraftStandardLayout,
} from "../../../packages/studio/src/sales-offer-editor";
import type { StudioLayout } from "../../../packages/studio/src/layout";
import { body, mutate } from "./ap08-invoice-helpers";
import { openPositionDetails } from "./ap08-position-helpers";
import { chooseSalesCustomer } from "./ap08-search-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const artifacts = ".runtime/ap08-ux15";
const idsFile = `${artifacts}/comparison-offers.json`;
const phase = process.env.E2E_AP08_OFFER_VISUAL;
const mode = process.env.E2E_AP08_MODE ?? "studio";
const sizes = [
  [1366, 768],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
  [760, 900],
  [390, 844],
  [320, 740],
] as const;

test.skip(
  process.env.E2E_AP08_OFFER_PARITY !== "1" || !existsSync(SEED),
  "requires the isolated Sales browser fixture",
);

function fixture() {
  const {
    positionProjectId: projectId,
    positions: { customerId },
    viewer,
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    positions: { customerId: string };
    viewer?: { email: string; password: string };
  };
  const path = `/p/${projectId}/sales`;
  const api = `/api/projects/${projectId}`;
  return {
    api,
    offers: `${api}/finance/sales/offers`,
    list: `${path}/offers`,
    record: `${path}/record?kind=offer`,
    customerId,
    viewer,
  };
}

const editor = (page: Page) =>
  page.getByRole("form", { name: /^(offer|Edit offer draft)$/u });
const positions = (page: Page) =>
  editor(page).getByTestId("sales-position-editor");
const rows = (page: Page) => positions(page).locator("[data-position-row]");
const quantity = (page: Page) =>
  rows(page).first().getByLabel("Quantity", { exact: true });
const description = (page: Page) =>
  rows(page).first().getByLabel("Service / description", { exact: true });
const search = (page: Page) =>
  positions(page).locator("[data-position-intake-search]");

type Offer = {
  id: string;
  externalKey: string;
  revision: number;
  validThrough?: string;
  snapshot: {
    lines: Array<{ id: string; description: string }>;
  };
};

let cookies: Awaited<ReturnType<ReturnType<Page["context"]>["cookies"]>>;
async function signInOnce(page: Page) {
  if (cookies) await page.context().addCookies(cookies);
  else {
    await signIn(page);
    cookies = await page.context().cookies();
  }
}

function validThrough() {
  return new Date(Date.now() + 60 * 86400_000).toISOString().slice(0, 10);
}

async function offerWithLines(page: Page, count: number) {
  const { customerId, offers } = fixture();
  return body<Offer>(
    await mutate(page, offers, {
      lifecycle: "draft",
      customerId,
      externalKey: `UX15-${randomUUID().slice(0, 7).toUpperCase()}`,
      revision: 1,
      validThrough: validThrough(),
      snapshot: {
        businessType: "B2B",
        currency: "EUR",
        recipient: {
          name: "Synthetic offer · Workshop and maintenance",
          address: "9 Offer Road, 10115 Berlin",
          country: "DE",
        },
        lines: Array.from({ length: count }, (_, index) => ({
          description: `Workshop service ${index + 1}`,
          quantity: index === 0 ? "1.5" : "2",
          unit: "hour",
          unitNet: `${20 + index}.50`,
          taxBasisPoints: 1900,
        })),
      },
    }),
  );
}

async function showPositions(page: Page) {
  const navigation = page.getByRole("navigation", { name: "Layout sections" });
  const button = navigation.getByRole("button", {
    name: "Line items",
    exact: true,
  });
  const select = page.getByRole("combobox", {
    name: "Layout sections",
    exact: true,
  });
  if (await quantity(page).isVisible()) return;
  if (await button.isVisible()) await button.click();
  else if (await select.isVisible())
    await select.selectOption({ label: "Line items" });
  await expect(quantity(page)).toBeVisible();
}

test("captures matching native Offer data in both themes at every reference width", async ({
  page,
}) => {
  test.skip(
    phase !== "before" && phase !== "after",
    "opt-in visual comparison",
  );
  test.setTimeout(300_000);
  const { record, list } = fixture();
  await signInOnce(page);
  await page.goto(list);
  if (!existsSync(idsFile)) {
    expect(phase).toBe("before");
    writeFileSync(
      idsFile,
      JSON.stringify({
        small: (await offerWithLines(page, 4)).id,
        large: (await offerWithLines(page, 25)).id,
      }),
    );
  }
  const ids = JSON.parse(readFileSync(idsFile, "utf8")) as {
    small: string;
    large: string;
  };
  mkdirSync(`${artifacts}/browser`, { recursive: true });
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const [scene, id] of Object.entries(ids)) {
        if (
          process.env.E2E_AP08_OFFER_VISUAL_SCENE &&
          process.env.E2E_AP08_OFFER_VISUAL_SCENE !== scene
        )
          continue;
        await page.goto(`${record}&id=${id}&mode=edit`);
        await expect(editor(page)).toBeVisible();
        await expect(
          editor(page).getByText("Loading customer addresses…", {
            exact: true,
          }),
        ).toBeHidden();
        await expect(search(page)).toHaveCount(phase === "before" ? 0 : 1);
        const scenePath = `${artifacts}/browser/${phase}-${scene}-${width}x${height}-${theme}.png`;
        if (scene === "large") {
          await showPositions(page);
          await expect(
            editor(page).getByTestId("sales-total-net").first(),
          ).toHaveText("1614.75 EUR");
          await quantity(page).scrollIntoViewIfNeeded();
        } else {
          await expect(
            editor(page).getByLabel("Valid through", { exact: true }),
          ).toBeVisible();
          await expect(
            editor(page).getByTestId("sales-total-net").first(),
          ).toHaveText("165.75 EUR");
        }
        await expect
          .poll(() =>
            page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          )
          .toBe(true);
        await page.screenshot({ path: scenePath, animations: "disabled" });
      }
    }
  }
});

function offerWrite(page: Page) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === fixture().offers &&
      response.request().method() === "POST",
  );
}

test("shares keyboard intake and reopens the current offer draft directly from the list", async ({
  page,
}) => {
  test.skip(Boolean(phase));
  const { customerId, list, offers, record } = fixture();
  const addressLoading = editor(page).getByText("Loading customer addresses…", {
    exact: true,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInOnce(page);
  await page.goto(list);
  await page
    .getByRole("link", { name: "New offer", exact: true })
    .press("Enter");
  const contextToggle = page.getByRole("button", {
    name: /^(?:Hide workspace context|Workspace context)$/,
  });
  const offerSections = page.getByRole("navigation", {
    name: "Offer sections",
    exact: true,
  });
  await expect(contextToggle).toHaveAttribute("aria-expanded", "false");
  await expect(offerSections).toBeHidden();
  await contextToggle.press("Enter");
  await expect(contextToggle).toHaveAttribute("aria-expanded", "true");
  await expect(offerSections).toHaveCount(1);
  await expect(
    page.getByRole("navigation", { name: "ERP navigation", exact: true }),
  ).toHaveCount(1);
  await offerSections
    .getByRole("link", { name: "Line items", exact: true })
    .press("Enter");
  await expect(page).toHaveURL(/-lines$/);
  await contextToggle.press("Enter");
  await expect(offerSections).toBeHidden();
  await chooseSalesCustomer(
    editor(page).getByRole("combobox", { name: "Customer", exact: true }),
    `customer:${customerId}`,
  );
  await editor(page)
    .getByLabel("Recipient name", { exact: true })
    .fill("UX15 keyboard offer");
  await editor(page)
    .getByLabel("Billing address", { exact: true })
    .fill("9 Offer Road, Berlin");
  await editor(page).getByLabel("Country code", { exact: true }).fill("DE");
  const validity = validThrough();
  await editor(page)
    .getByLabel("Valid through", { exact: true })
    .fill(validity);
  await showPositions(page);
  await quantity(page).press("F2");
  await expect(search(page)).toBeFocused();
  await page.keyboard.type("AP08-GRID");
  const result = page.getByRole("option", {
    name: /AP08-GRID · Synthetic grid kit/u,
  });
  await expect(result).toBeVisible();
  const catalogId = (await result.getAttribute("data-choice-id"))?.split(
    ":",
  )[1];
  expect(catalogId).toMatch(/^[a-f0-9-]{36}$/u);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(1);
  await expect(quantity(page)).toBeFocused();
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  const price = rows(page)
    .first()
    .getByLabel("Net unit price", { exact: true });
  await expect(price).toBeFocused();
  await price.fill("25.00");
  await openPositionDetails(rows(page).first());
  await rows(page)
    .first()
    .getByLabel("Tax rate (%)", { exact: true })
    .fill("19");
  await expect(editor(page).getByTestId("sales-total-net")).toHaveText(
    "50.00 EUR",
  );

  mkdirSync(`${artifacts}/browser`, { recursive: true });
  await page.screenshot({
    path: `${artifacts}/browser/offer-keyboard-1440x900-light.png`,
    animations: "disabled",
  });
  const writes: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith(offers) && request.method() === "POST")
      writes.push(path);
  });
  const lineId = await rows(page).first().getAttribute("data-position-row");
  await expect(addressLoading).toBeHidden();
  const firstWrite = offerWrite(page);
  await page.keyboard.press("Control+s");
  const saved = await body<Offer>(await firstWrite);
  expect(saved).toMatchObject({
    revision: 1,
    releasedAt: null,
    acceptedAt: null,
    snapshot: {
      lines: [
        { id: lineId, articleId: catalogId, quantity: 2, unitNet: "25.00" },
      ],
    },
  });
  expect(saved.validThrough?.slice(0, 10)).toBe(validity);
  await expect(
    page.getByRole("link", { name: "Review offer", exact: true }),
  ).toBeVisible();

  await page.goto(list);
  const reference = page.getByRole("link", {
    name: saved.externalKey,
    exact: true,
  });
  await expect(reference).toBeVisible();
  await reference.press("Enter");
  await expect(editor(page)).toBeVisible();
  await expect(
    editor(page).getByRole("button", { name: "Save draft", exact: true }),
  ).toBeDisabled();
  const close = editor(page).getByRole("button", {
    name: "Save & close",
    exact: true,
  });
  await expect(close).toBeEnabled();
  await close.press("Enter");
  await expect.poll(() => new URL(page.url()).pathname).toBe(list);
  await expect(page.getByTestId("sales-offer-quick")).toBeVisible();
  expect(writes).toEqual([offers]);
  await reference.press("Enter");
  await expect(editor(page)).toBeVisible();
  await showPositions(page);
  await expect(quantity(page)).toHaveValue("2");
  await expect(
    editor(page).getByLabel("Valid through", { exact: true }),
  ).toHaveValue(validity);
  await quantity(page).fill("3");
  await expect(addressLoading).toBeHidden();
  const secondWrite = offerWrite(page);
  await page.keyboard.press("Meta+s");
  const revised = await body<Offer>(await secondWrite);
  expect(revised).toMatchObject({
    externalKey: saved.externalKey,
    revision: 2,
    snapshot: {
      lines: [
        { id: lineId, articleId: catalogId, quantity: 3, unitNet: "25.00" },
      ],
    },
  });
  expect(revised.id).not.toBe(saved.id);
  await expect
    .poll(() => new URL(page.url()).searchParams.get("id"))
    .toBe(revised.id);
  expect(writes).toEqual([offers, offers]);

  await page.goto(`${record}&mode=open&id=${saved.id}`);
  const detail = page.getByTestId("sales-offer-detail");
  await expect(
    detail.getByText("Superseded", { exact: true }).first(),
  ).toBeVisible();
  await expect(editor(page)).toHaveCount(0);
  await expect(
    detail.getByRole("button", {
      name: "Create revision",
      exact: true,
      includeHidden: true,
    }),
  ).toHaveCount(0);
});

test("denies project viewer access to native finance offers and mutations", async ({
  page,
  browser,
}) => {
  test.skip(Boolean(phase));
  const { list, record, viewer, offers } = fixture();
  expect(
    viewer,
    "AP08 workspace acceptance fixture has a Sales reader",
  ).toBeDefined();
  await signInOnce(page);
  await page.goto(list);
  const persisted = await offerWithLines(page, 4);
  const reader = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const read = await reader.newPage();
    await signIn(read, viewer!);
    await read.goto(`${record}&mode=edit&id=${persisted.id}`);
    await expect(read.getByText("No access", { exact: true })).toBeVisible();
    await expect(read.getByTestId("sales-offer-detail")).toHaveCount(0);
    await expect(editor(read)).toHaveCount(0);
    const deniedRead = await read.request.get(`${offers}/${persisted.id}`);
    expect(deniedRead.status()).toBe(403);
    const response = await mutate(read, `${offers}/${persisted.id}/release`, {
      confirmed: true,
    });
    expect(response.status()).toBe(403);
  } finally {
    await reader.close();
  }
});

test("keeps the native Offer intake accessible on mobile with the workspace flag off", async ({
  page,
}) => {
  test.skip(Boolean(phase) || mode !== "native");
  const { record, list } = fixture();
  await page.setViewportSize({ width: 390, height: 844 });
  await signInOnce(page);
  await page.goto(list);
  const persisted = await offerWithLines(page, 4);
  await page.goto(`${record}&mode=open&id=${persisted.id}`);
  await expect(editor(page)).toBeVisible();
  await expect(
    editor(page).getByRole("link", { name: "Edit layout", exact: true }),
  ).toHaveCount(0);
  await showPositions(page);
  await expect(description(page)).toHaveValue("Workshop service 1");
  await quantity(page).press("F2");
  await expect(search(page)).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await search(page).fill("AP08-GRID");
  await expect(
    page.getByRole("option", { name: /AP08-GRID · Synthetic grid kit/u }),
  ).toBeVisible();
  mkdirSync(`${artifacts}/browser`, { recursive: true });
  await page.screenshot({
    path: `${artifacts}/browser/offer-native-mobile-390x844-light.png`,
    animations: "disabled",
  });
});

test("keeps the published Offer sections reachable without a duplicate context", async ({
  page,
}) => {
  test.skip(Boolean(phase) || mode !== "studio");
  const { api, list } = fixture();
  const view = `${api}/studio/views/sales.offer.detail`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInOnce(page);
  await page.goto(list);
  let { revision } = await body<{ revision: number }>(await page.request.get(view));
  const standard = salesOfferDraftStandardLayout("en");
  const layout: StudioLayout = {
    ...standard,
    layoutType: "tree",
    nodes: [
      {
        id: "offer-acceptance-rail",
        kind: "navigation",
        span: 12,
        children: [
          {
            id: "offer-acceptance-details",
            kind: "navItem",
            title: "Offer terms",
            span: 12,
            isDefault: true,
            children: standard.nodes.filter((node) => node.kind === "field"),
          },
          {
            id: "offer-acceptance-positions",
            kind: "navItem",
            title: "Offer positions",
            span: 12,
            children: standard.nodes.filter((node) => node.kind === "registered"),
          },
        ],
      },
    ],
  };

  let changed = false;
  try {
    ({ revision } = await body<{ revision: number }>(
      await mutate(page, view + "/draft", { expectedRevision: revision, layout }, "PUT"),
    ));
    changed = true;
    ({ revision } = await body<{ revision: number }>(
      await mutate(page, view + "/publish", { expectedRevision: revision }),
    ));

    await page.getByRole("link", { name: "New offer", exact: true }).click();
    const rail = page.getByRole("navigation", { name: "Layout sections", exact: true });
    await expect(rail).toHaveCount(1);
    await expect(
      page.getByRole("navigation", { name: "Offer sections", exact: true }),
    ).toHaveCount(0);
    await expect(positions(page)).toHaveCount(0);
    await rail.getByRole("button", { name: "Offer positions", exact: true }).press("Enter");
    await expect(positions(page)).toBeVisible();
  } finally {
    if (changed)
      await body(await mutate(page, view + "/restore-standard", { expectedRevision: revision }));
  }
});
