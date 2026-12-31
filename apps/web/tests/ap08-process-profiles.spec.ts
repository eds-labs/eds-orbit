import { chooseSalesCustomer } from "./ap08-search-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import type { SalesOrderReleasePreview } from "../../../packages/schemas/src/sales-order-release";
import type {
  SalesProcessKind,
  SalesProcessSettingsView,
} from "../../../packages/schemas/src/sales-process-profiles";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import type { StudioLayout } from "../../../packages/studio/src/layout";
import { salesOrderStudioComponentIds } from "../../../packages/studio/src/sales-order-record";
import { revealDocumentActions } from "./ap08-header-helpers";
import { body, mutate, responseFor } from "./ap08-invoice-helpers";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import {
  revealDraftBillingAddress,
  revealDraftPositions,
} from "./ap08-order-workspace-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_ADVANCES !== "1" || !existsSync(SEED),
  "needs the isolated AP08 process and F06 fixture",
);

const title = "Sales process";
const status = "sales-order-process-status";

function fixture() {
  const seed = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    positions: { customerId: string; cartonItemId: string };
    draftProjectId: string;
    draftCustomer: { id: string };
    siblingProjectId: string;
    editor: { email: string; password: string };
  };
  const projectId = seed.positionProjectId;
  const project = `/api/projects/${projectId}`;
  const sales = `/p/${projectId}/sales`;
  const api = `${project}/finance/sales`;
  return {
    ...seed,
    project,
    sales,
    api,
    settings: `${api}/process-profiles`,
    settingsPage: `/manage/p/${projectId}/modules/sales/process-profiles`,
    record: (id: string) => `${api}/records/order/${id}`,
  };
}

async function seedOrder(page: Page, kind?: SalesProcessKind) {
  const { api, positions } = fixture();
  return body<SalesOrderDraftView>(
    await mutate(page, `${api}/order-drafts`, {
      id: randomUUID(),
      customerId: positions.customerId,
      currency: "EUR",
      address: {
        street: "1 Synthetic Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      ...(kind && { processProfileKind: kind }),
      lines: [
        {
          id: randomUUID(),
          itemId: positions.cartonItemId,
          quantity: 10,
          description: "Synthetic process profile cartons",
          unit: "carton",
          unitCode: "carton",
          unitNet: "100.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
}

async function openDetail(page: Page, id: string, reviewDraft = false) {
  await page.goto(
    `${fixture().sales}/record?kind=order&id=${id}${reviewDraft ? "&mode=review" : ""}`,
  );
  const form = page.getByTestId("sales-order-detail");
  await expect(form.getByRole("heading", { level: 2 }).first()).toBeVisible();
  return form;
}

async function openQuick(page: Page, number: string) {
  await page.goto(`${fixture().sales}/orders`);
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(number);
  await search.press("Enter");
  await page.getByRole("button", { name: number, exact: true }).click();
  const quick = page.getByTestId("sales-order-quick");
  await expect(
    quick.getByRole("heading", { name: number, exact: true }),
  ).toBeVisible();
  return quick;
}

async function selectDetailSection(page: Page, label = title) {
  const rail = page.getByRole("navigation", { name: "Layout sections" });
  if ((page.viewportSize()?.width ?? 1280) <= 760) {
    await rail
      .getByRole("combobox", { name: "Layout sections" })
      .selectOption({ label });
  } else {
    await rail.getByRole("button", { name: label, exact: true }).click();
  }
}

test("versions native Sales settings and explicitly reviews a draft process change and F06 hold", async ({
  browser,
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const {
    api,
    editor,
    project,
    settings,
    settingsPage,
    record,
    siblingProjectId,
  } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const original = await seedOrder(page);
  expect(original.processProfile).toMatchObject({
    kind: "b2b",
    label: "B2B",
    configurationVersion: 0,
  });

  await page.goto(settingsPage);
  const manager = page.getByTestId("sales-process-settings");
  const defaultProfile = manager.getByRole("combobox", {
    name: "Project default",
    exact: true,
  });
  await expect(defaultProfile).toHaveValue("b2b");
  const prepayment = manager.getByRole("group", {
    name: "Prepayment",
    exact: true,
  });
  await prepayment
    .getByLabel("Profile name", { exact: true })
    .fill("Pilot prepayment");
  await defaultProfile.selectOption("prepayment");
  const saved = responseFor(page, settings, "PUT");
  await manager
    .getByRole("button", { name: "Save process profiles", exact: true })
    .click();
  const updated = await body<SalesProcessSettingsView>(await saved);
  expect(updated).toMatchObject({ version: 1, defaultKind: "prepayment" });
  await expect(manager).toContainText("Configuration version 1");
  await page.screenshot({
    path: testInfo.outputPath("sales-process-configuration.png"),
  });
  expect(
    (await body<SalesRecord>(await page.request.get(record(original.id))))
      .processProfile,
  ).toEqual(original.processProfile);
  const next = await seedOrder(page);
  expect(next.processProfile).toMatchObject({
    kind: "prepayment",
    label: "Pilot prepayment",
    configurationVersion: 1,
    source: "project_default",
  });

  const detail = await openDetail(page, original.id, true);
  await selectDetailSection(page);
  await expect(detail.getByTestId(status)).toContainText("B2B");
  await revealDocumentActions(detail);
  await detail
    .getByRole("button", { name: "Change process profile", exact: true })
    .click();
  const change = page.getByRole("dialog", {
    name: "Change process profile",
    exact: true,
  });
  await change
    .getByRole("combobox", { name: title, exact: true })
    .selectOption("prepayment");
  await change
    .getByRole("button", { name: "Review process change", exact: true })
    .click();
  const preview = change.getByTestId(status);
  await expect(preview).toContainText("Pilot prepayment");
  await expect(preview).toContainText("357.00 EUR");
  expect(
    (await body<SalesRecord>(await page.request.get(record(original.id))))
      .processProfile,
  ).toEqual(original.processProfile);
  await change
    .getByRole("button", { name: "Confirm process change", exact: true })
    .click();
  await expect(change).toHaveCount(0);
  await selectDetailSection(page);
  await expect(detail.getByTestId(status)).toContainText("Pilot prepayment");
  await expect(detail.getByTestId(status)).toContainText(
    "Selected for this order",
  );

  await revealDocumentActions(detail, "Release order");
  await detail
    .getByRole("button", { name: "Release order", exact: true })
    .click();
  const release = page.getByRole("dialog", {
    name: "Release order",
    exact: true,
  });
  await expect(release.getByTestId(status)).toContainText("Pilot prepayment");
  await release
    .getByRole("button", { name: "Confirm release", exact: true })
    .click();
  await expect(release).toHaveCount(0);
  const released = await body<SalesRecord>(
    await page.request.get(record(original.id)),
  );
  expect(released.processProfile).toMatchObject({
    kind: "prepayment",
    configurationVersion: 1,
    canChange: false,
  });
  const advance = released.orderAdvance?.request;
  if (!advance) throw new Error("Missing release-created F06 request");
  const finance = api.replace(/\/sales$/u, "");
  const receipts = `${finance}/order-advances/${advance.id}/receipts`;
  const receipt = await body<{ id: string }>(
    await mutate(page, receipts, {
      sourceReference: `F06-process-${randomUUID()}`,
      valueDate: "2026-12-11",
      amount: "100.00",
      currency: "EUR",
    }),
  );
  await body(
    await mutate(page, `${receipts}/${receipt.id}/actions`, {
      kind: "allocate",
      requestKey: randomUUID(),
    }),
  );
  const held = await body<SalesRecord>(
    await page.request.get(record(original.id)),
  );
  expect(held.orderAdvance).toMatchObject({
    status: "held",
    effective: "100.00",
    request: { required: "357.00" },
  });
  const delivery = {
    deliveredOn: "2026-12-12",
    lines: [{ lineId: held.lines[0]!.id, quantity: 1 }],
  };
  const deliveryPath = `${api}/orders/${original.id}/delivery-assistant`;
  const deliveryPreview = await body<{ approvalHash: string }>(
    await mutate(page, `${deliveryPath}/preview`, delivery),
  );
  const denied = await mutate(page, `${deliveryPath}/book`, {
    ...delivery,
    approvalHash: deliveryPreview.approvalHash,
    externalKey: randomUUID(),
    confirmed: true,
  });
  expect(denied.status()).toBe(409);
  expect(await denied.json()).toMatchObject({
    error: { code: "SALES_ADVANCE_HELD" },
  });

  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const full = await openDetail(page, original.id);
    await selectDetailSection(page);
    await expect(full.getByTestId(status)).toContainText("Pilot prepayment");
    await expect(
      full.getByRole("button", {
        name: "Change process profile",
        exact: true,
        includeHidden: true,
      }),
    ).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
    if (mode === "studio" && width === 390)
      await full.getByTestId(status).screenshot({
        path: testInfo.outputPath("f06-sales-process-mobile.png"),
      });
  }

  await body(
    await mutate(page, `${project}/modules/finance`, { enabled: false }, "PUT"),
  );
  try {
    const unavailable = await body<SalesProcessSettingsView>(
      await page.request.get(settings),
    );
    expect(
      unavailable.profiles.find(({ kind }) => kind === "prepayment"),
    ).toMatchObject({ available: false });
    expect(
      (await body<SalesRecord>(await page.request.get(record(original.id))))
        .processProfile,
    ).toEqual(released.processProfile);
  } finally {
    await body(
      await mutate(
        page,
        `${project}/modules/finance`,
        { enabled: true },
        "PUT",
      ),
    );
  }

  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const member = await context.newPage();
    await signIn(member, editor);
    expect(await body(await member.request.get(settings))).toMatchObject({
      canManage: false,
    });
    const unauthorized = await mutate(
      member,
      settings,
      {
        expectedVersion: updated.version,
        defaultKind: updated.defaultKind,
        profiles: updated.profiles.map(({ kind, label, enabled }) => ({
          kind,
          label,
          enabled,
        })),
      },
      "PUT",
    );
    expect([403, 404]).toContain(unauthorized.status());
    await member.goto(settingsPage);
    await expect(
      member.getByRole("button", {
        name: "Save process profiles",
        exact: true,
      }),
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
  expect(
    (
      await page.request.get(
        `/api/projects/${siblingProjectId}/finance/sales/records/order/${original.id}`,
      )
    ).status(),
  ).toBe(404);
});

test("selects a native service profile on a new order without Inventory", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { draftProjectId, draftCustomer } = fixture();
  const sales = `/p/${draftProjectId}/sales`;
  const api = `/api/projects/${draftProjectId}/finance/sales`;
  await signIn(page);
  expect(
    (await page.request.get(`/api/projects/${draftProjectId}/inventory/items`)).status(),
  ).toBe(404);
  await page.goto(`${sales}/orders`);
  await page.getByRole("link", { name: "New order", exact: true }).click();
  const draft = page.getByTestId("sales-order-draft");
  await draft
    .locator("summary")
    .filter({ hasText: "Sales process and release options" })
    .click();
  const process = draft.getByRole("combobox", { name: title, exact: true });
  await process.selectOption("service");
  await expect(process.locator("option[value=prepayment]")).toHaveCount(0);
  await chooseSalesCustomer(
    draft.getByRole("combobox", { name: "Customer", exact: true }),
    draftCustomer.id,
  );
  await revealDraftBillingAddress(draft);
  for (const [label, value] of [
    ["Street", "12 Service Avenue"],
    ["Postal code", "10115"],
    ["City", "Berlin"],
    ["Country code", "DE"],
  ]) {
    await draft.getByLabel(label!, { exact: true }).fill(value!);
  }
  await revealDraftPositions(page);
  await openPositionDetails(positionLine(draft));
  for (const [label, value] of [
    ["Description", "Synthetic consulting"],
    ["Quantity", "2"],
    ["Unit", "h"],
    ["Net unit price", "100.00"],
  ]) {
    await draft.getByLabel(label!, { exact: true }).fill(value!);
  }
  await expect(draft.getByLabel("Tax rate (%)", { exact: true })).not.toBeEditable();
  await expect(draft.getByRole("button", { name: "Save draft", exact: true })).toBeDisabled();

  // Exercise an existing manual-tax contract with the selected service profile.
  const created = await body<SalesOrderDraftView>(
    await mutate(page, `${api}/order-drafts`, {
      id: randomUUID(),
      customerId: draftCustomer.id,
      currency: "EUR",
      address: {
        street: "12 Service Avenue",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      processProfileKind: await process.inputValue(),
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic consulting",
          quantity: 2,
          unit: "h",
          unitNet: "100.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  expect(created.processProfile).toMatchObject({
    kind: "service",
    source: "explicit",
  });
  const order = `${api}/orders/${created.id}`;
  const preview = await body<SalesOrderReleasePreview>(
    await page.request.get(`${order}/release-preview?destinationKind=service`),
  );
  expect(preview).toMatchObject({
    destination: { kind: "service" },
    processProfile: { kind: "service", source: "explicit" },
  });
  await body(
    await mutate(page, `${order}/release`, {
      expectedVersion: created.version,
      destinationKind: "service",
      approvalHash: preview.approvalHash,
      confirmed: true,
    }),
  );
  const record = await body<SalesRecord>(
    await page.request.get(`${api}/records/order/${created.id}`),
  );
  expect(record).toMatchObject({
    serviceOnly: true,
    processProfile: { kind: "service", canChange: false },
  });
});

test("preserves native process status through older layouts, Studio profiles and restore", async ({
  page,
}) => {
  test.skip(mode !== "studio", "publication requires the Studio designer");
  test.setTimeout(150_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, project } = fixture();
  const draft = await seedOrder(page, "b2b");
  const path = `${api}/orders/${draft.id}`;
  const ready = await body<SalesOrderReleasePreview>(
    await page.request.get(`${path}/release-preview?destinationKind=delivery`),
  );
  const order = await body<{ id: string; externalKey: string }>(
    await mutate(page, `${path}/release`, {
      expectedVersion: draft.version,
      destinationKind: "delivery",
      approvalHash: ready.approvalHash,
      confirmed: true,
    }),
  );

  const views = ["sales.order.quick", "sales.order.detail"];
  const paths = views.map((view) => `${project}/studio/views/${view}`);
  const component = salesOrderStudioComponentIds.processStatus;
  const profileTitle = "Profile process status";
  type Node = StudioLayout["nodes"][number];
  function editNodes(nodes: Node[], legacy: boolean): Node[] {
    return nodes.flatMap<Node>((node) => {
      if (legacy && node.id === "processStatus") return [];
      if (!("children" in node)) return [node];
      return [
        {
          ...node,
          children: editNodes(node.children, legacy),
          ...(!legacy &&
            node.id === "processStatus" && { title: profileTitle }),
        },
      ];
    });
  }
  const standards = await Promise.all(
    paths.map(async (path) =>
      body<{ layout: StudioLayout }>(await page.request.get(`${path}/active`)),
    ),
  );
  for (const [i, path] of paths.entries()) {
    const { revision } = await body<{ revision: number }>(
      await page.request.get(path),
    );
    const standard = standards[i]!.layout;
    const saved = await body<{ revision: number }>(
      await mutate(
        page,
        `${path}/draft`,
        {
          expectedRevision: revision,
          name: "Earlier order layout",
          layout: { ...standard, nodes: editNodes(standard.nodes, true) },
        },
        "PUT",
      ),
    );
    await body(
      await mutate(page, `${path}/publish`, {
        expectedRevision: saved.revision,
      }),
    );
  }
  for (const open of [
    () => openQuick(page, order.externalKey),
    () => openDetail(page, order.id),
  ]) {
    const view = await open();
    const fallback = view.getByTestId(`${status}-fallback`);
    await fallback.locator("summary").click();
    await expect(fallback.getByTestId(status)).toContainText("B2B");
  }

  const profiles = `${project}/studio/profiles`;
  const profile = await body<{ id: string; revision: number }>(
    await mutate(page, profiles, {
      document: {
        schemaVersion: 1,
        name: "Synthetic process status layout",
        defaultForProject: true,
        views: views.map((viewKey, i) => ({
          viewKey,
          kind: "form",
          source: "configuration",
          configuration: {
            ...standards[i]!.layout,
            nodes: editNodes(standards[i]!.layout.nodes, false),
          },
        })),
      },
    }),
  );
  const published = await body<{ revision: number }>(
    await mutate(page, `${profiles}/${profile.id}/publish`, {
      expectedRevision: profile.revision,
    }),
  );
  const quick = await openQuick(page, order.externalKey);
  await quick.getByRole("tab", { name: profileTitle, exact: true }).click();
  await expect(quick.getByTestId(status)).toContainText("B2B");
  const detail = await openDetail(page, order.id);
  await selectDetailSection(page, profileTitle);
  await expect(detail.getByTestId(status)).toContainText("B2B");
  expect(
    await body(
      await mutate(page, `${paths[0]}/validate`, {
        layout: {
          schemaVersion: 2,
          layoutType: "tabs",
          nodes: [
            {
              id: "forbidden",
              kind: "registered",
              componentId: `${component}.apply`,
              span: 12,
            },
          ],
        },
      }),
    ),
  ).toMatchObject({ valid: false });

  await body(
    await mutate(page, `${profiles}/${profile.id}/archive`, {
      expectedRevision: published.revision,
    }),
  );
  for (const path of paths) {
    const { revision } = await body<{ revision: number }>(
      await page.request.get(path),
    );
    await body(
      await mutate(page, `${path}/restore-standard`, {
        expectedRevision: revision,
      }),
    );
    expect(await body(await page.request.get(`${path}/active`))).toMatchObject({
      source: "standard",
    });
  }
  const restored = await openQuick(page, order.externalKey);
  await restored.getByRole("tab", { name: title, exact: true }).click();
  await expect(restored.getByTestId(status)).toContainText("B2B");
  await openDetail(page, order.id);
  await selectDetailSection(page);
  await expect(detail.getByTestId(status)).toContainText("B2B");
});
