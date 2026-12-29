import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  SalesOrderReservationInput,
  SalesOrderReservationReceipt,
  SalesOrderReservationRequest,
  SalesOrderReservations,
} from "../../../packages/schemas/src/sales-order-reservation";
import {
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioView,
} from "../../../packages/studio/src/sales-order-record";
import { revealDocumentActions } from "./ap08-header-helpers";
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
    positions: { customerId: string; cartonItemId: string };
  };
  return {
    root: `/p/${id}/sales`,
    api: `/api/projects/${id}`,
    other: `/api/projects/${projectId}`,
    ...positions,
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

const headers = (page: Page) => ({ origin: new URL(page.url()).origin });
const detail = (page: Page) => page.getByTestId("sales-order-detail");
const projection = (page: Page) => page.getByTestId("sales-order-reservations");
const editor = (page: Page) =>
  page.getByTestId("sales-order-reservation-editor");

function responseFor(
  page: Page,
  path: string,
  method: "GET" | "POST" = "POST",
) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
}

async function seedOrder(page: Page) {
  const { root, api, customerId, cartonItemId } = fixture();
  const sales = `${api}/finance/sales`;
  const draft = await body<{ id: string; version: number }>(
    await page.request.post(`${sales}/order-drafts`, {
      headers: headers(page),
      data: {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        address: {
          street: "11 Synthetic Reservation Way",
          postalCode: "10115",
          city: "Berlin",
          countryCode: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            description: "Synthetic adjustable allocation",
            itemId: cartonItemId,
            unit: "piece",
            quantity: 10,
            unitNet: "30.00",
            taxBasisPoints: 1900,
          },
        ],
      },
    }),
  );
  const path = `${sales}/orders/${draft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(`${path}/release-preview`),
  );
  const order = await body<{
    id: string;
    externalKey: string;
    lines: [{ id: string }];
  }>(
    await page.request.post(`${path}/release`, {
      headers: headers(page),
      data: { expectedVersion: draft.version, approvalHash, confirmed: true },
    }),
  );
  return {
    order,
    path,
    lineId: order.lines[0].id,
    reservations: `${path}/reservations`,
    url: `${root}/record?kind=order&id=${draft.id}`,
  };
}

async function getReservations(page: Page, path: string) {
  return body<SalesOrderReservations>(await page.request.get(path));
}

async function openDetailReservations(page: Page) {
  await page
    .getByRole("navigation", { name: "Layout sections" })
    .getByRole("button", { name: "Reservations", exact: true })
    .click();
}

test("changes a target reservation in Quick, reconciles a lost response and refreshes a stale full-record booking", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { root, other, cartonItemId } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { order, path, lineId, reservations } = await seedOrder(page);
  await body(
    await page.request.post(`${path}/reserve`, {
      headers: headers(page),
      data: { externalKey: randomUUID(), lines: [{ lineId, quantity: 6 }] },
    }),
  );
  const initial = await getReservations(page, reservations);
  expect(initial.lines[0]).toMatchObject({
    lineId,
    open: 10,
    bound: 6,
    consumed: 0,
    positions: [{ itemId: cartonItemId, unit: "piece" }],
  });

  await page.goto(`${root}/orders`);
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(order.externalKey);
  await search.press("Enter");
  await page
    .getByTestId("sales-orders-table")
    .getByRole("button", { name: order.externalKey, exact: true })
    .click();
  const quick = page.getByTestId("sales-order-quick");
  await quick.getByRole("tab", { name: "Reservations", exact: true }).click();
  await expect(
    projection(page).getByText("Currently reserved", { exact: true }),
  ).toBeVisible();
  await expect(
    projection(page).getByText("Consumed by deliveries", { exact: true }),
  ).toBeVisible();

  await revealDocumentActions(quick, "Manage reservations");
  await quick
    .getByRole("button", { name: "Manage reservations", exact: true })
    .click();
  await expect(editor(page)).toBeVisible();
  await editor(page)
    .getByRole("combobox", { name: "Order line", exact: true })
    .selectOption(lineId);
  const target = editor(page).getByRole("textbox", {
    name: "Target reservation",
    exact: true,
  });
  await target.fill("4");

  const observed: {
    sent?: SalesOrderReservationInput;
    committed?: SalesOrderReservationReceipt;
  } = {};
  await page.route(
    (url) => url.pathname === reservations,
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      observed.sent = route
        .request()
        .postDataJSON() as SalesOrderReservationInput;
      observed.committed = await body<SalesOrderReservationReceipt>(
        await route.fetch(),
      );
      await route.abort("failed");
    },
  );
  await editor(page)
    .getByRole("button", { name: "Save reservation", exact: true })
    .click();
  const recovery = editor(page).getByRole("button", {
    name: "Check booking status",
    exact: true,
  });
  await expect(recovery).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  const { sent, committed } = observed;
  if (!sent || !committed)
    throw new Error("Missing durable reservation booking");
  expect(sent).toMatchObject({ lineId, version: initial.lines[0]!.version });
  expect(committed).toMatchObject({
    lineId,
    before: 6,
    target: 4,
    consumed: 0,
    positions: [{ itemId: cartonItemId, reservedDelta: -2 }],
  });
  await page
    .getByRole("dialog", { name: "Manage reservations", exact: true })
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Order quick view" })
    .getByRole("link", { name: "Open order", exact: true })
    .click();
  await openDetailReservations(page);
  await expect(
    detail(page).getByText("Booking result unresolved", { exact: true }),
  ).toBeVisible();
  await revealDocumentActions(detail(page), "Manage reservations");
  await detail(page)
    .getByRole("button", { name: "Manage reservations", exact: true })
    .click();
  const recovering = responseFor(
    page,
    `${reservations}/requests/${sent.externalKey}`,
    "GET",
  );
  await recovery.click();
  const recovered = await body<SalesOrderReservationRequest>(await recovering);
  expect(recovered.receipt).toEqual(committed);
  const receipt = page.getByTestId("sales-order-reservation-receipt");
  await expect(
    receipt.getByText("Booking recorded", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("dialog", { name: "Manage reservations", exact: true })
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();

  await expect(
    projection(page).getByText("Currently reserved", { exact: true }),
  ).toBeVisible();
  await revealDocumentActions(detail(page), "Manage reservations");
  await detail(page)
    .getByRole("button", { name: "Manage reservations", exact: true })
    .click();
  await editor(page)
    .getByRole("combobox", { name: "Order line", exact: true })
    .selectOption(lineId);
  await target.fill("1");

  const current = await getReservations(page, reservations);
  await body(
    await page.request.post(reservations, {
      headers: headers(page),
      data: {
        lineId,
        version: current.lines[0]!.version,
        quantity: 3,
        externalKey: randomUUID(),
      },
    }),
  );
  const conflicting = responseFor(page, reservations);
  await editor(page)
    .getByRole("button", { name: "Save reservation", exact: true })
    .click();
  const conflict = await conflicting;
  expect(conflict.status()).toBe(409);
  expect(await conflict.json()).toMatchObject({
    error: { code: "ORDER_RESERVATION_CHANGED" },
  });
  await editor(page)
    .getByRole("button", { name: "Refresh availability", exact: true })
    .click();
  await target.fill("2");
  const rejected: { input?: SalesOrderReservationInput } = {};
  await page.route(
    (url) => url.pathname === reservations,
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      rejected.input = route
        .request()
        .postDataJSON() as SalesOrderReservationInput;
      await route.fulfill({
        status: 503,
        json: {
          error: {
            code: "STOCK_UNAVAILABLE",
            message: "Synthetic gateway failure",
          },
        },
      });
    },
  );
  await editor(page)
    .getByRole("button", { name: "Save reservation", exact: true })
    .click();
  await expect(recovery).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  if (!rejected.input) throw new Error("Missing failed booking attempt");
  const checking = responseFor(
    page,
    `${reservations}/requests/${rejected.input.externalKey}`,
    "GET",
  );
  await recovery.click();
  expect(await body<SalesOrderReservationRequest>(await checking)).toEqual({
    receipt: null,
  });
  await expect(
    editor(page).getByText("No booking was found for this reference yet.", {
      exact: true,
    }),
  ).toBeVisible();

  const resubmitting = responseFor(page, reservations);
  await editor(page)
    .getByRole("button", { name: "Retry same reservation", exact: true })
    .click();
  const submitted = await resubmitting;
  expect(submitted.request().postDataJSON()).toEqual(rejected.input);
  const updated = await body<SalesOrderReservationReceipt>(submitted);
  expect(updated).toMatchObject({ before: 3, target: 2 });
  await expect(
    receipt.getByText("Booking recorded", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("dialog", { name: "Manage reservations", exact: true })
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();

  await body(
    await page.request.post(`${path}/deliver`, {
      headers: headers(page),
      data: {
        deliveredOn: new Date().toISOString().slice(0, 10),
        externalKey: randomUUID(),
        lines: [{ lineId, quantity: 1 }],
      },
    }),
  );
  const final = await getReservations(page, reservations);
  expect(final.lines[0]).toMatchObject({ open: 9, bound: 1, consumed: 1 });
  expect(final.lines[0]?.positions[0]?.available).toBe(
    final.lines[0]!.positions[0]!.onHand -
      final.lines[0]!.positions[0]!.reserved,
  );
  expect(
    (
      await page.request.get(
        `${other}/finance/sales/orders/${order.id}/reservations`,
      )
    ).status(),
  ).toBe(404);
  const replay = await body<SalesOrderReservationReceipt>(
    await page.request.post(reservations, {
      headers: headers(page),
      data: sent,
    }),
  );
  expect(replay).toEqual(committed);
  await page.reload();
  await openDetailReservations(page);
  const consumed = projection(page).getByText("Consumed by deliveries", {
    exact: true,
  });
  await expect(consumed.locator("..")).toContainText("1 piece");
  expect((await getReservations(page, reservations)).lines[0]).toMatchObject({
    open: 9,
    bound: 1,
    consumed: 1,
  });
});

test("keeps the authorized stock projection and protected editor reachable after Studio publication and profile activation", async ({
  page,
}, testInfo) => {
  test.skip(mode !== "studio");
  test.setTimeout(120_000);
  const { api } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { url, reservations } = await seedOrder(page);
  const before = await getReservations(page, reservations);
  const viewKey = salesOrderDetailStudioView.key;
  const view = `${api}/studio/views/${viewKey}`;
  const layout = salesOrderDetailStandardLayout("en");
  const navigation = layout.nodes[0];
  if (navigation?.kind !== "navigation")
    throw new Error("Missing order layout navigation");
  expect(navigation.children.some(({ id }) => id === "reservations")).toBe(
    true,
  );
  navigation.children = navigation.children.filter(
    ({ id }) => id !== "reservations",
  );

  await page.goto(url);
  await openDetailReservations(page);
  await expect(projection(page)).toBeVisible();
  const initial = await body<{ revision: number }>(
    await page.request.get(view),
  );
  const draft = await body<{ revision: number }>(
    await page.request.put(`${view}/draft`, {
      headers: headers(page),
      data: { expectedRevision: initial.revision, layout },
    }),
  );
  const published = await body<{ revision: number }>(
    await page.request.post(`${view}/publish`, {
      headers: headers(page),
      data: { expectedRevision: draft.revision },
    }),
  );

  async function fallback() {
    await expect(projection(page)).toHaveCount(0);
    await detail(page)
      .locator("summary")
      .getByText("Reservations", { exact: true })
      .click();
    await expect(projection(page)).toBeVisible();
  }

  try {
    await page.goto(url);
    await fallback();
    await revealDocumentActions(detail(page), "Manage reservations");
    for (const width of [320, 390, 760, 761, 2560]) {
      await page.setViewportSize({ width, height: 960 });
      await expect(
        detail(page).getByRole("button", {
          name: "Manage reservations",
          exact: true,
        }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width + 1);
      if (width === 390 || width === 2560) {
        await page.screenshot({
          path: testInfo.outputPath(`order-reservations-${width}.png`),
          animations: "disabled",
        });
      }
    }
  } finally {
    await body(
      await page.request.post(`${view}/restore-standard`, {
        headers: headers(page),
        data: { expectedRevision: published.revision },
      }),
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  await openDetailReservations(page);
  await expect(projection(page)).toBeVisible();

  const profiles = `${api}/studio/profiles`;
  const profile = await body<{ id: string; revision: number }>(
    await page.request.post(profiles, {
      headers: headers(page),
      data: {
        document: {
          schemaVersion: 1,
          name: "Synthetic reservation profile",
          defaultForProject: true,
          views: [
            {
              viewKey,
              kind: "form",
              source: "configuration",
              configuration: layout,
            },
          ],
        },
      },
    }),
  );
  const live = await body<{ revision: number }>(
    await page.request.post(`${profiles}/${profile.id}/publish`, {
      headers: headers(page),
      data: { expectedRevision: profile.revision },
    }),
  );
  try {
    await page.goto(url);
    await expect(
      detail(page).getByLabel("Layout source", { exact: true }),
    ).toContainText("Synthetic reservation profile");
    await fallback();
    expect(await getReservations(page, reservations)).toEqual(before);
  } finally {
    await body(
      await page.request.post(`${profiles}/${profile.id}/archive`, {
        headers: headers(page),
        data: { expectedRevision: live.revision },
      }),
    );
  }
});

test("shows the policy deadline and saves a deliberate extension in the order record", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  if (process.env.E2E_AP0413_DE === "1") {
    await body(await page.request.patch("/api/account", { headers: headers(page), data: { locale: "de" } }));
  }
  const { api, root } = fixture();
  const policies = `${api}/finance/sales/reservation-policies`;
  const settings = await body<{ rules: Array<{ definition: { name: string } }> }>(await page.request.get(policies));
  if (!settings.rules.some(({ definition }) => definition.name === "Browser expiry policy"))
    await body(await page.request.post(policies, {
    headers: headers(page),
    data: {
      revision: 0, priority: 1000000, active: true,
      definition: { name: "Browser expiry policy", mode: "duration", hours: 24, match: { origin: "native" } },
    },
  }));
  const { path, lineId, url, reservations } = await seedOrder(page);
  await body(await page.request.post(`${path}/reserve`, {
    headers: headers(page),
    data: { externalKey: randomUUID(), lines: [{ lineId, quantity: 3 }] },
  }));
  const previous = (await getReservations(page, reservations)).lifecycle?.[0];
  expect(previous?.rule?.name).toBe("Browser expiry policy");
  expect(previous?.expiresAt).toBeTruthy();
  await page.goto(url);
  await expect(detail(page)).toBeVisible();
  const section = page.getByRole("navigation", { name: /Layout sections|Layoutbereiche/ })
    .getByRole("button", { name: /^(Reservations|Reservierungen)$/ });
  const disclosure = detail(page).locator("summary").filter({ hasText: /^(Reservations|Reservierungen)$/ });
  await section.or(disclosure).first().click();
  const edit = projection(page).getByRole("button", { name: /Change or extend deadline|Frist ändern oder verlängern/ });
  await expect(edit).toBeVisible();
  await edit.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  expect((await new AxeBuilder({ page }).include("dialog[open]").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
  await edit.click();
  const deadline = dialog.locator('input[name="deadline"]');
  const old = await deadline.inputValue();
  const later = new Date(Date.parse(old + "Z") + 3 * 86_400_000).toISOString().slice(0, 16);
  await deadline.fill(later);
  await dialog.getByLabel(/Reason|Grund/).fill("Synthetic browser extension");
  const changed = page.waitForResponse((response) =>
    new URL(response.url()).pathname.includes(reservations + "/lifecycle/") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: /Save|Speichern/ }).click();
  expect((await changed).ok()).toBe(true);
  await expect(dialog).toBeHidden();
  const updated = (await getReservations(page, reservations)).lifecycle?.[0];
  expect(Date.parse(updated?.expiresAt ?? "")).toBeGreaterThan(Date.parse(previous!.expiresAt!));
  expect(updated?.quantity).toBe(3);

  if (process.env.E2E_AP0413_WORKER === "1") {
    const current = await body<{ enabled: boolean; version: number }>(await page.request.get(policies));
    if (!current.enabled) await body(await page.request.put(policies, {
      headers: headers(page), data: { version: current.version, enabled: true },
    }));
    await body(await page.request.post(reservations + "/lifecycle/" + updated!.id, {
      headers: headers(page), data: { action: "deadline", version: updated!.version,
        requestId: randomUUID(), reason: "Synthetic worker acceptance",
        confirmShorter: true, expiresAt: new Date(Date.now() + 5_000).toISOString(),
      },
    }));
    await expect.poll(async () => (await getReservations(page, reservations)).lifecycle?.[0]?.status, {
      timeout: 45_000,
    }).toBe("expired");
    const final = await getReservations(page, reservations);
    expect(final.lines[0]).toMatchObject({ open: 10, bound: 0 });
  }
  await page.goto(root.replace(/^\/p\//, "/manage/p/").replace(/\/sales$/, "/modules/sales") + "/process-profiles");
  await expect(page.getByRole("heading", { name: /Reservation policies|Reservierungsrichtlinien/ })).toBeVisible();
});
