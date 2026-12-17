import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { PurchaseOrder } from "../../../packages/schemas/src/purchasing-orders";
import type {
  SalesProcurementReference,
  SalesProcurementView,
} from "../../../packages/schemas/src/sales-procurement";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesOrderDetailStudioView,
  salesOrderQuickStudioView,
} from "../../../packages/studio/src/sales-order-record";
import { revealDocumentActions } from "./ap08-header-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_PROCUREMENT !== "1" || !existsSync(SEED),
  "needs the isolated AP08.16 procurement fixture",
);

function fixture() {
  const {
    positionProjectId: id,
    positions: { customerId },
    procurement: { label, articleId, itemId, partnerId },
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    positions: { customerId: string };
    procurement: {
      label: string;
      articleId: string;
      itemId: string;
      partnerId: string;
    };
  };
  return {
    api: `/api/projects/${id}`,
    project: `/p/${id}`,
    customerId,
    label,
    articleId,
    itemId,
    partnerId,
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

async function releasedOrder(page: Page, label: string) {
  const { api, customerId, itemId } = fixture();
  const sales = `${api}/finance/sales`;
  const draft = await body<{ id: string; version: number }>(
    await mutate(page, `${sales}/order-drafts`, {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "16 Test Receiving Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          itemId,
          description: label,
          unit: "piece",
          quantity: 6,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const path = `${sales}/orders/${draft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(`${path}/release-preview`),
  );
  return await body<{
    id: string;
    externalKey: string;
    lines: [{ id: string }];
  }>(
    await mutate(page, `${path}/release`, {
      expectedVersion: draft.version,
      approvalHash,
      confirmed: true,
    }),
  );
}

test("hands an exact backlog line to the native purchase draft and reads the real order", async ({
  page,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, project, label, articleId, itemId, partnerId } = fixture();
  const { id: supplierId } = await body<{ id: string }>(
    await mutate(page, `${api}/purchasing/suppliers`, { partnerId }),
  );
  const { id: sourceId, version } = await body<{ id: string; version: number }>(
    await mutate(page, `${api}/purchasing/suppliers/${supplierId}/sources`, {
      articleId,
      supplierSku: "AP08-SUPPLIER-PART",
    }),
  );
  await body(
    await mutate(
      page,
      `${api}/purchasing/suppliers/${supplierId}/sources/${sourceId}/prices`,
      {
        version,
        unitCode: "piece",
        currency: "EUR",
        validFrom: "2026-01-01",
        net: "12.5",
      },
    ),
  );
  const order = await releasedOrder(page, label);
  const lineId = order.lines[0].id;
  const path = `${api}/finance/sales/orders/${order.id}/procurement`;

  await page.goto(`${project}/sales/backlog`);
  await page.getByRole("searchbox", { name: "Search backlog" }).fill(label);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page
    .getByTestId("sales-backlog-table")
    .getByRole("button", { name: new RegExp(order.externalKey) })
    .click();
  await page
    .getByRole("link", { name: "Review purchasing", exact: true })
    .click();
  const view = page.getByTestId("sales-order-fulfillment");
  await expect(
    view.locator(`[data-procurement-line="${lineId}"]`),
  ).toHaveAttribute("aria-current", "true");
  await revealDocumentActions(page, "Prepare purchase order");
  await page
    .getByRole("button", { name: "Prepare purchase order", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Prepare purchase order" });
  await expect(
    dialog.getByText("AP08 Receiving", { exact: true }),
  ).toBeVisible();
  expect(
    (await body<SalesProcurementView>(await page.request.get(path))).lines[0]
      ?.reference,
  ).toBeNull();
  const source = dialog.getByRole("combobox", {
    name: "Purchasing source",
    exact: true,
  });
  await source.selectOption({ index: 1 });
  for (const width of [320, 390, 761, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const posted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `${path}/${lineId}` &&
      response.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Confirm handoff", exact: true })
    .click();
  const ref = await body<SalesProcurementReference>(await posted);
  expect(ref).toMatchObject({
    lineId,
    status: "draft",
    orderId: null,
    quantity: "6.000000",
  });
  await dialog
    .getByRole("link", { name: "Open purchase order draft", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Purchase order draft", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("table", { name: "Draft items" })).toContainText(
    label,
  );
  await expect(
    page.getByRole("button", { name: "Approve order", exact: true }),
  ).toBeVisible();

  const issued = await body<PurchaseOrder>(
    await mutate(page, `${api}/purchasing/order-drafts/${ref.draftId}/issue`, {
      requestId: randomUUID(),
      shipTo: {
        name: "AP08 Receiving",
        street: "9 Warehouse Lane",
        postalCode: "10115",
        city: "Berlin",
        country: "DE",
      },
    }),
  );
  await body(
    await mutate(page, `${api}/purchasing/orders/${issued.id}/receipts`, {
      requestId: randomUUID(),
      lines: [
        {
          orderLineId: issued.lines[0]!.id,
          stockPositionId: itemId,
          quantity: "2",
        },
      ],
    }),
  );
  await page.goto(
    `${project}/sales/record?kind=order&id=${order.id}&procurementLine=${lineId}`,
  );
  const linked = view.getByRole("link", {
    name: `Open purchase order ${issued.number}`,
    exact: true,
  });
  await expect(linked).toBeVisible();
  await expect(view).toContainText("Partially received");
  await expect(
    page.getByRole("button", {
      name: "Request dropshipping",
      exact: true,
      includeHidden: true,
    }),
  ).toHaveCount(0);
  await linked.click();
  await expect(page).toHaveURL(new RegExp(`order=${issued.id}`));
});

test("supports both registered order layouts, their profile and standard restoration", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { api, project } = fixture();
  const order = await releasedOrder(page, "Synthetic Studio procurement");
  const quick = page.getByTestId("sales-order-quick");
  const status = "sales-order-fulfillment";
  const detailPath = `${project}/sales/record?kind=order&id=${order.id}`;
  const publications: { path: string; revision: number }[] = [];
  const profileViews: StudioProfileView[] = [];
  let profile: { path: string; revision: number } | undefined;

  const openQuick = async () => {
    await page.goto(`${project}/sales/orders`);
    const search = page.getByRole("searchbox", { name: "Search orders" });
    await search.fill(order.externalKey);
    await search.press("Enter");
    await page
      .getByRole("button", { name: order.externalKey, exact: true })
      .click();
  };
  const verify = async (label: string) => {
    await openQuick();
    await quick.getByRole("tab", { name: label, exact: true }).click();
    await expect(quick.getByTestId(status)).toContainText("Purchasing");
    await page.goto(detailPath);
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect(page.getByTestId(status)).toContainText("Purchasing");
  };

  const defaultLabel = "Purchasing and dropshipping";
  await verify(defaultLabel);
  try {
    for (const definition of [
      salesOrderQuickStudioView,
      salesOrderDetailStudioView,
    ]) {
      const configuration = structuredClone(definition.standardLayout);
      const section = [...walkStudioNodes(configuration.nodes)].find(
        ({ node }) => node.id === "fulfillmentReferences",
      )?.node;
      if (!section || (section.kind !== "tab" && section.kind !== "navItem"))
        throw new Error(
          "Missing registered Purchasing and dropshipping section",
        );
      const path = `${api}/studio/views/${definition.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      section.title = "Booked sourcing status";
      const draft = await body<{ revision: number }>(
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
      const publication = await body<{ revision: number }>(
        await mutate(page, `${path}/publish`, {
          expectedRevision: draft.revision,
        }),
      );
      publications.push({ path, revision: publication.revision });
      section.title = "Profile sourcing status";
      profileViews.push({
        viewKey: definition.key,
        kind: "form",
        source: "configuration",
        configuration,
      });
    }
    await verify("Booked sourcing status");
    const profiles = `${api}/studio/profiles`;
    const draft = await body<{ id: string; revision: number }>(
      await mutate(page, profiles, {
        document: {
          schemaVersion: 1,
          name: "Synthetic sourcing",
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
    await verify("Profile sourcing status");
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
  await verify(defaultLabel);
});
