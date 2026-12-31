import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  SalesDiscountApproval,
  SalesDiscountRuleSettings,
} from "../../../packages/schemas/src/sales-discount-approval";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import type { SalesOrderReleasePreview } from "../../../packages/schemas/src/sales-order-release";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import type { StudioLayout } from "../../../packages/studio/src/layout";
import { revealDocumentActions } from "./ap08-header-helpers";
import { body, mutate, responseFor } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_ADVANCES !== "1" || !existsSync(SEED),
  "needs the isolated AP08 browser fixture",
);

const status = "sales-discount-approval-status";
const releaseName = "Release order";
const confirmName = "Confirm release";

function fixture() {
  const seed = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    positions: { customerId: string; cartonItemId: string };
    siblingProjectId: string;
    editor: { email: string; password: string };
  };
  const id = seed.positionProjectId;
  const project = `/api/projects/${id}`;
  const sales = `/p/${id}/sales`;
  const api = `${project}/finance/sales`;
  return {
    ...seed,
    project,
    sales,
    api,
    settings: `${api}/discount-approval-rule`,
    settingsPage: `/manage/p/${id}/modules/sales/discount-approvals`,
    requests: `${api}/discount-approvals`,
    decisions: `/p/${id}/decisions`,
    record: (id: string) => `${api}/records/order/${id}`,
  };
}

async function setRule(page: Page) {
  const { settings } = fixture();
  const rule = await body<SalesDiscountRuleSettings>(
    await page.request.get(settings),
  );
  if (rule.thresholdBasisPoints !== 1000)
    await body(
      await mutate(
        page,
        settings,
        {
          expectedVersion: rule.version,
          thresholdBasisPoints: 1000,
        },
        "PUT",
      ),
    );
}

async function seedDraft(page: Page, immediateSale = false) {
  const { api, positions } = fixture();
  const line = {
    id: randomUUID(),
    itemId: positions.cartonItemId,
    description: "Synthetic discounted cartons",
    unit: "carton",
    unitCode: "carton",
    quantity: 3,
    unitNet: "100.00",
    taxBasisPoints: 1900,
    discountBasisPoints: 1500,
  };
  const draft = await body<SalesOrderDraftView>(
    await mutate(page, `${api}/order-drafts`, {
      id: randomUUID(),
      customerId: positions.customerId,
      currency: "EUR",
      ...(immediateSale && { immediateSale: true }),
      address: {
        street: "1 Synthetic Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [line],
    }),
  );
  return { draft, line };
}

async function openOrder(page: Page, id: string) {
  await page.goto(`${fixture().sales}/record?kind=order&id=${id}&mode=review`);
  const record = page.getByTestId("sales-order-detail");
  await expect(record.getByRole("heading", { level: 2 }).first()).toBeVisible();
  return record;
}

async function openRelease(page: Page, id: string) {
  const order = await openOrder(page, id);
  await revealDocumentActions(order, releaseName);
  await order.getByRole("button", { name: releaseName, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: releaseName, exact: true });
  await expect(dialog.getByTestId("sales-order-release-preview")).toBeVisible();
  return dialog;
}

async function requestApproval(
  page: Page,
  dialog: ReturnType<Page["getByRole"]>,
) {
  const created = responseFor(page, fixture().requests, "POST");
  await dialog
    .getByRole("button", { name: "Request discount approval", exact: true })
    .click();
  const approval = await body<SalesDiscountApproval>(await created);
  if (!approval.request) throw new Error("Missing decision request");
  await expect(dialog.getByTestId(status)).toContainText("Decision pending");
  await expect(
    dialog.getByRole("button", { name: confirmName, exact: true }),
  ).toBeDisabled();
  return { ...approval, request: approval.request };
}

async function decide(
  owner: Page,
  requestId: string,
  decision: "approve" | "reject",
  reason: string,
) {
  const { decisions, project } = fixture();
  await owner.goto(`${decisions}?request=${requestId}`);
  const card = owner.getByTestId("sales-discount-decision").first();
  await expect(card).toContainText("Synthetic discounted cartons");
  const button = card.getByRole("button", {
    name: decision === "approve" ? "Approve discount" : "Reject discount",
    exact: true,
  });
  await expect(button).toBeDisabled();
  await card.getByLabel("Decision reason", { exact: true }).fill(reason);
  const decided = responseFor(
    owner,
    `${project}/action-requests/${requestId}/decide`,
    "POST",
  );
  await button.click();
  const response = await decided;
  expect(response.request().postDataJSON()).toMatchObject({ decision, reason });
  await body(response);
  await expect(owner.getByTestId("sales-discount-decision")).toHaveCount(0);
}

async function selectProcess(page: Page, title = "Sales process") {
  const rail = page.getByRole("navigation", { name: "Layout sections" });
  if ((page.viewportSize()?.width ?? 1280) <= 760) {
    await rail
      .getByRole("combobox", { name: "Layout sections" })
      .selectOption({ label: title });
  } else {
    await rail.getByRole("button", { name: title, exact: true }).click();
  }
}

async function openQuick(page: Page, number: string) {
  await page.goto(`${fixture().sales}/orders`);
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(number);
  await search.press("Enter");
  await page.getByRole("button", { name: number, exact: true }).click();
  return page.getByTestId("sales-order-quick");
}

test("requests and decides a native discount approval, invalidates a reviewed price change and releases separately", async ({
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
    requests,
    record,
    sales,
    siblingProjectId,
  } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(settingsPage);
  const rule = page.getByTestId("sales-discount-rule-settings");
  const enable = rule.getByRole("checkbox", {
    name: "Enable discount threshold",
    exact: true,
  });
  await expect(enable).not.toBeChecked();
  await enable.check();
  await rule.getByLabel("Discount threshold (%)", { exact: true }).fill("10");
  const save = responseFor(page, settings, "PUT");
  await rule
    .getByRole("button", { name: "Save discount rule", exact: true })
    .click();
  expect(await body(await save)).toMatchObject({
    version: 1,
    thresholdBasisPoints: 1000,
  });

  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: { width: 1440, height: 900 },
  });
  try {
    const member = await context.newPage();
    await signIn(member, editor);
    const { draft, line } = await seedDraft(member);
    const savedOrder = `${api}/order-drafts/${draft.id}`;
    const nativeOrder = `${api}/orders/${draft.id}`;
    const locked = await openOrder(member, draft.id);
    await expect(
      locked
        .getByTestId("sales-document-primary")
        .getByRole("button", { name: "Request discount approval" }),
    ).toBeVisible();
    await expect(locked.getByTestId("sales-document-blocker")).toContainText(
      "discount",
    );
    let release = await openRelease(member, draft.id);
    await expect(release.getByTestId(status)).toContainText(
      "Approval required",
    );
    await expect(
      release.getByRole("button", { name: confirmName, exact: true }),
    ).toBeDisabled();
    const first = await requestApproval(member, release);
    await expect(
      release.getByRole("link", { name: "Review approval request" }),
    ).toHaveCount(0);
    const repeated = await body<SalesDiscountApproval>(
      await mutate(member, requests, first.selector),
    );
    expect(repeated.request?.id).toBe(first.request.id);
    const forbidden = await mutate(
      member,
      `${project}/action-requests/${first.request.id}/decide`,
      {
        version: first.request.version,
        packageHash: first.request.packageHash,
        decision: "approve",
        reason: "Synthetic unauthorized approval",
      },
    );
    expect([403, 404]).toContain(forbidden.status());

    await page.goto(sales);
    const cockpit = page.getByTestId("sales-cockpit");
    await expect(
      cockpit.getByRole("row", {
        name: /Commercial discount approval pending/u,
      }),
    ).toBeVisible();
    await decide(
      page,
      first.request.id,
      "reject",
      "Synthetic price needs correction",
    );
    release = await openRelease(member, draft.id);
    await expect(release.getByTestId(status)).toContainText(
      "Synthetic price needs correction",
    );
    await expect(
      release.getByRole("button", { name: confirmName, exact: true }),
    ).toBeDisabled();

    const changed = await body<SalesOrderDraftView>(
      await member.request.fetch(savedOrder, {
        method: "PATCH",
        headers: { origin: new URL(member.url()).origin },
        data: {
          expectedVersion: draft.version,
          lines: [{ ...line, unitNet: "110.00" }],
        },
      }),
    );
    release = await openRelease(member, draft.id);
    const second = await requestApproval(member, release);
    expect(second.request.id).not.toBe(first.request.id);
    await decide(
      page,
      second.request.id,
      "approve",
      "Synthetic corrected price reviewed",
    );
    expect(
      (await body<SalesRecord>(await member.request.get(record(draft.id))))
        .state,
    ).toBe("draft");

    const latest = await body<SalesOrderDraftView>(
      await member.request.fetch(savedOrder, {
        method: "PATCH",
        headers: { origin: new URL(member.url()).origin },
        data: {
          expectedVersion: changed.version,
          lines: [{ ...line, unitNet: "120.00" }],
        },
      }),
    );
    const preview = await body<SalesOrderReleasePreview>(
      await member.request.get(`${nativeOrder}/release-preview`),
    );
    expect(preview.discountApproval?.status).toBe("stale");
    const stale = await mutate(member, `${nativeOrder}/release`, {
      expectedVersion: latest.version,
      approvalHash: preview.approvalHash,
      confirmed: true,
    });
    expect(stale.status()).toBe(409);
    release = await openRelease(member, draft.id);
    const third = await requestApproval(member, release);
    await body(
      await mutate(page, `${project}/modules/sales`, { enabled: false }, "PUT"),
    );
    try {
      const disabled = await mutate(
        page,
        `${project}/action-requests/${third.request.id}/decide`,
        {
          version: third.request.version,
          packageHash: third.request.packageHash,
          decision: "approve",
          reason: "Synthetic disabled-module attempt",
        },
      );
      expect([403, 404]).toContain(disabled.status());
    } finally {
      await body(
        await mutate(
          page,
          `${project}/modules/sales`,
          { enabled: true },
          "PUT",
        ),
      );
    }
    await decide(
      page,
      third.request.id,
      "approve",
      "Synthetic final revision checked",
    );
    for (const width of [320, 390, 1280]) {
      await member.setViewportSize({ width, height: 900 });
      const opened = await openOrder(member, draft.id);
      await selectProcess(member);
      await expect(opened.getByTestId(status)).toContainText(
        "Discount approved",
      );
      await expect
        .poll(() => member.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      if (mode === "studio" && width === 390)
        await opened.getByTestId(status).screenshot({
          path: testInfo.outputPath("discount-approval-mobile.png"),
        });
    }
    const approvedOrder = await openOrder(member, draft.id);
    await revealDocumentActions(approvedOrder, releaseName);
    const released = responseFor(
      member,
      `${api}/order-drafts/save-and-release`,
      "POST",
    );
    await approvedOrder.getByRole("button", { name: releaseName, exact: true }).click();
    await body(await released);
    expect(
      (await body<SalesRecord>(await member.request.get(record(draft.id))))
        .state,
    ).toBe("open");
    expect(
      (
        await member.request.get(
          `/api/projects/${siblingProjectId}/finance/sales/records/order/${draft.id}`,
        )
      ).status(),
    ).toBe(404);
  } finally {
    await context.close();
  }
});

test("previews the approval on accepted-offer conversion and a dated direct sale", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const { api, positions, sales } = fixture();
  await signIn(page);
  await setRule(page);
  const offer = await body<{ id: string }>(
    await mutate(page, `${api}/offers`, {
      customerId: positions.customerId,
      externalKey: randomUUID(),
      revision: 1,
      lifecycle: "draft",
      snapshot: {
        businessType: "B2B",
        currency: "EUR",
        destination: { kind: "delivery", country: "DE" },
        recipient: {
          name: "Synthetic approval customer",
          address: "1 Synthetic Lane, Berlin",
          country: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            itemId: positions.cartonItemId,
            description: "Synthetic discounted offer",
            unit: "piece",
            quantity: 3,
            unitNet: "100.00",
            taxBasisPoints: 1900,
            discountBasisPoints: 1500,
          },
        ],
      },
    }),
  );
  await body(
    await mutate(page, `${api}/offers/${offer.id}/release`, {
      confirmed: true,
    }),
  );
  await body(
    await mutate(page, `${api}/offers/${offer.id}/accept`, { confirmed: true }),
  );
  await page.goto(`${sales}/record?kind=offer&id=${offer.id}`);
  await page
    .getByTestId("sales-offer-detail")
    .getByRole("button", { name: "Create order", exact: true })
    .click();
  const conversion = page.getByRole("dialog", {
    name: "Create order",
    exact: true,
  });
  await expect(conversion.getByTestId(status)).toContainText(
    "Approval required",
  );
  await expect(
    conversion.getByRole("button", { name: "Confirm", exact: true }),
  ).toBeDisabled();
  await conversion
    .getByRole("button", { name: "Request discount approval", exact: true })
    .click();
  await expect(conversion.getByTestId(status)).toContainText(
    "Decision pending",
  );

  const { draft } = await seedDraft(page, true);
  const direct = await openOrder(page, draft.id);
  await revealDocumentActions(direct, "Book direct sale");
  await direct
    .getByRole("button", { name: "Book direct sale", exact: true })
    .click();
  const sale = page.getByTestId("sales-immediate-sale-form");
  await expect(sale.getByTestId(status)).toContainText("Approval required");
  await expect(
    sale.getByRole("button", { name: "Confirm direct sale", exact: true }),
  ).toBeDisabled();
  await sale
    .getByRole("button", { name: "Request discount approval", exact: true })
    .click();
  await expect(sale.getByTestId(status)).toContainText("Decision pending");
});

test("keeps discount approval status visible in older quick and detail layouts and restored Studio standards", async ({
  page,
}) => {
  test.skip(mode !== "studio", "publication requires the Studio designer");
  test.setTimeout(150_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { project, requests } = fixture();
  await setRule(page);
  const { draft } = await seedDraft(page);
  await body(
    await mutate(page, requests, {
      kind: "draft_release",
      id: draft.id,
      version: draft.version,
    }),
  );
  const views = ["sales.order.quick", "sales.order.detail"];
  const paths = views.map((view) => `${project}/studio/views/${view}`);
  const label = "Profile approval status";
  type Node = StudioLayout["nodes"][number];
  function editNodes(nodes: Node[], legacy: boolean): Node[] {
    return nodes.flatMap<Node>((node) => {
      if (legacy && node.id === "processStatus") return [];
      if (!("children" in node)) return [node];
      return [
        {
          ...node,
          children: editNodes(node.children, legacy),
          ...(!legacy && node.id === "processStatus" && { title: label }),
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
          name: "Earlier approval layout",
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
    () => openQuick(page, draft.draftReference!),
    () => openOrder(page, draft.id),
  ]) {
    const view = await open();
    const fallback = view.getByTestId("sales-order-process-status-fallback");
    await fallback.locator(":scope > summary").click();
    await expect(fallback.getByTestId(status)).toContainText(
      "Decision pending",
    );
    await revealDocumentActions(view, "Review approval request", "link");
    await expect(
      view.getByRole("link", { name: "Review approval request", exact: true }),
    ).toBeVisible();
  }
  const profiles = `${project}/studio/profiles`;
  const profile = await body<{ id: string; revision: number }>(
    await mutate(page, profiles, {
      document: {
        schemaVersion: 1,
        name: "Synthetic approval profile",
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
  const quick = await openQuick(page, draft.draftReference!);
  await quick.getByRole("tab", { name: label, exact: true }).click();
  await expect(quick.getByTestId(status)).toContainText("Decision pending");
  const detail = await openOrder(page, draft.id);
  await selectProcess(page, label);
  await expect(detail.getByTestId(status)).toContainText("Decision pending");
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
              componentId: "sales.discount-approval.decide",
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
  const restored = await openQuick(page, draft.draftReference!);
  await restored
    .getByRole("tab", { name: "Sales process", exact: true })
    .click();
  await expect(restored.getByTestId(status)).toContainText("Decision pending");
});
