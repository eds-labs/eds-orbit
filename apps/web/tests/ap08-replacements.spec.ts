import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type {
  CustomerReplacement,
  CustomerReplacementApproval,
  CustomerReplacementContext,
  CustomerReplacementPreview,
  CustomerReplacementProposal,
} from "../../../packages/schemas/src/customer-return-replacement";
import type {
  LogisticsReturnDetail,
  LogisticsReturnReceipt,
} from "../../../packages/schemas/src/logistics-return";
import type { SalesRecord } from "../../../packages/schemas/src/sales-record";
import { walkStudioNodes } from "../../../packages/studio/src/layout";
import {
  logisticsReturnDetailStudioView,
  logisticsReturnQuickStudioView,
} from "../../../packages/studio/src/logistics-returns";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesOrderDetailStudioView,
  salesOrderQuickStudioView,
} from "../../../packages/studio/src/sales-order-record";
import { revealDocumentActions } from "./ap08-header-helpers";
import {
  body,
  createDeliveries,
  fixture,
  mutate,
  responseFor,
} from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_RETURNS !== "1" || !existsSync(SEED),
  "needs the isolated AP08 returns fixture",
);

function orderUrl(sales: string, id: string) {
  return `${sales}/record?kind=order&id=${id}`;
}

function section(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Layout sections", exact: true })
    .getByRole("button", { name, exact: true });
}

async function checkedReturn(page: Page) {
  const { api, sales } = fixture();
  const finance = api.replace(/\/sales$/u, "");
  const logistics = sales.replace(/\/sales$/u, "/logistics");
  const projectApi = finance.replace(/\/finance$/u, "");
  const { deliveries, lineId, article, itemId, order } = await createDeliveries(
    page,
    [1],
  );
  const delivery = deliveries[0]!;
  const shipment = await body<{ id: string }>(
    await mutate(page, finance + "/shipping", {
      externalKey: "Replacement origin " + randomUUID(),
      deliveryId: delivery.id,
      carrier: "fixture-carrier",
      service: "Synthetic parcel",
      parcel: {
        sender: {
          name: "Synthetic dispatch",
          street: "1 Test Lane",
          postalCode: "10115",
          city: "Berlin",
          country: "DE",
        },
        recipient: {
          name: "AP08 Position Customer",
          street: "18 Draft Lane",
          postalCode: "10115",
          city: "Berlin",
          country: "DE",
        },
        weightGrams: 500,
        lengthMm: 180,
        widthMm: 120,
        heightMm: 80,
      },
      lines: [{ lineId, quantity: 1 }],
    }),
  );
  expect(
    await body(
      await mutate(page, `${finance}/shipping/${shipment.id}/book`, {}),
    ),
  ).toMatchObject({ bookingState: "booked" });
  const returned = await body<LogisticsReturnDetail>(
    await mutate(page, finance + "/returns", {
      externalKey: "REPLACEMENT-" + randomUUID().slice(0, 8),
      originShipmentId: shipment.id,
      reason: "Synthetic defect",
      customerMessage: "Customer requests replacement",
      lines: [
        {
          lineId,
          quantity: 1,
          reason: "Damaged in transit",
          handling: "replacement_requested",
        },
      ],
    }),
  );
  const path = `${finance}/returns/${returned.id}`;
  const receipt = await body<LogisticsReturnReceipt>(
    await mutate(page, path + "/receipts", {
      requestId: randomUUID(),
      confirmed: true,
      lines: [{ lineId, quantity: 1 }],
    }),
  );
  await body(
    await mutate(page, path + "/dispositions", {
      requestId: randomUUID(),
      confirmed: true,
      lines: [
        {
          receiptId: receipt.id,
          lineId,
          quantity: 1,
          result: "defective",
          decision: "keep_blocked",
          reason: "Inspecting staff confirmed the defect",
        },
      ],
    }),
  );
  const endpoint = path + "/replacements";
  const replacement = await body<CustomerReplacementContext>(
    await page.request.get(endpoint),
  );
  const proposal: CustomerReplacementProposal = {
    dispositionLineId: replacement.eligible[0]!.dispositionLineId,
    quantity: 1,
    reason: "Synthetic replacement approved after inspection",
    resolution: "replacement_only",
  };
  return {
    api,
    projectApi,
    sales,
    logistics,
    order,
    delivery,
    returned,
    endpoint,
    itemId,
    article,
    proposal,
    returnUrl: `${logistics}?view=returns&return=${returned.id}`,
  };
}

test("approves one no-charge replacement, shows its shortage and books it through Sales", async ({
  page,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const source = await checkedReturn(page);
  const originalRecordPath = `${source.api}/records/order/${source.order.id}`;
  const original = await body<SalesRecord>(
    await page.request.get(originalRecordPath),
  );
  await page.goto(source.returnUrl);
  const detail = page.getByTestId("logistics-return-detail");
  await section(page, "Line items").click();
  await detail
    .getByRole("link", { name: "Start a paid new order", exact: true })
    .click();
  await expect(page.getByTestId("sales-order-draft")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("mode")).toBe("create");
  expect(
    (
      await body<CustomerReplacementContext>(
        await page.request.get(source.endpoint),
      )
    ).approvals,
  ).toEqual([]);
  await page.goto(source.returnUrl);
  await detail
    .getByRole("button", { name: "Approve replacement", exact: true })
    .click();
  const dialog = page.getByTestId("logistics-return-replacement-approval");
  await expect(
    dialog.getByRole("combobox", { name: "Inspected line", exact: true }),
  ).toHaveValue(source.proposal.dispositionLineId);
  await dialog
    .getByRole("spinbutton", { name: "Replacement quantity", exact: true })
    .fill("1");
  await dialog
    .getByRole("textbox", { name: "Approval reason", exact: true })
    .fill(source.proposal.reason);
  const review = responseFor(page, source.endpoint + "/preview", "POST");
  await dialog
    .getByRole("button", { name: "Review replacement", exact: true })
    .click();
  expect(await body<CustomerReplacementPreview>(await review)).toMatchObject({
    originalOrderId: source.order.id,
    quantity: 1,
    resolution: "replacement_only",
    financialConflict: false,
  });
  await page.setViewportSize({ width: 390, height: 840 });
  await dialog
    .getByRole("checkbox", { name: "Approve this no-charge replacement now." })
    .check();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(391);
  const booking = responseFor(page, source.endpoint, "POST");
  await dialog
    .getByRole("button", { name: "Confirm replacement", exact: true })
    .click();
  const response = await booking;
  const approved = await body<CustomerReplacement>(response);
  expect(approved).toMatchObject({
    returnCaseId: source.returned.id,
    originalOrderId: source.order.id,
    originalDeliveryId: source.delivery.id,
    quantity: 1,
    fulfillment: null,
  });
  expect(approved.replacementOrderId).not.toBe(source.order.id);
  const replay = await body<CustomerReplacement>(
    await mutate(page, source.endpoint, response.request().postDataJSON()),
  );
  expect(replay).toEqual(approved);
  const links = await body<CustomerReplacementContext>(
    await page.request.get(source.endpoint),
  );
  expect(links.approvals).toHaveLength(1);
  const fulfillment = links.approvals[0]?.fulfillment;
  expect(fulfillment).toMatchObject({
    orderedQuantity: 1,
    deliveredQuantity: 0,
    shortageQuantity: 1,
    deliveries: [],
  });
  const replacementReference = fulfillment!.orderReference;
  await page.setViewportSize({ width: 1440, height: 900 });

  await section(page, "Line items").click();
  const returns = detail.getByTestId("logistics-return-replacements");
  await expect(returns).toContainText("Stock shortage");
  for (const width of [320, 759, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(returns).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await returns
    .getByRole("link", { name: replacementReference, exact: true })
    .click();
  const replacement = page.getByTestId("sales-order-detail");
  await expect(replacement).toBeVisible();
  const path = `${source.api}/orders/${approved.replacementOrderId}`;
  const flow = path + "/delivery-assistant";
  await body(
    await mutate(
      page,
      `${source.projectApi}/inventory/items/${source.itemId}/movements`,
      {
        externalKey: randomUUID(),
        kind: "receipt",
        delta: 1,
        reason: "Synthetic replenishment for the approved replacement",
      },
    ),
  );
  await revealDocumentActions(replacement, "Prepare delivery");
  await replacement
    .getByRole("button", { name: "Prepare delivery", exact: true })
    .click();
  const assistant = page.getByTestId("sales-delivery-assistant");
  const preview = responseFor(page, flow + "/preview", "POST");
  await assistant
    .getByRole("button", { name: "Preview delivery", exact: true })
    .click();
  expect(await body(await preview)).toMatchObject({
    lines: [{ quantity: 1, additionalReservation: 1, remaining: 0 }],
  });
  const delivering = responseFor(page, flow + "/book", "POST");
  await assistant
    .getByRole("button", { name: "Book delivery", exact: true })
    .click();
  const delivered = await body<{ id: string }>(await delivering);
  await expect(
    assistant.getByText("Delivery booked", { exact: true }),
  ).toBeVisible();

  await page.goto(orderUrl(source.sales, source.order.id));
  await section(page, "Documents").click();
  const sales = page.getByTestId("sales-order-replacements");
  await expect(sales).toContainText(replacementReference);
  const persisted = await body<SalesRecord>(
    await page.request.get(originalRecordPath),
  );
  expect(persisted.lines).toEqual(original.lines);
  expect(persisted.total).toBe(original.total);
  expect(
    await body<CustomerReplacement>(
      await mutate(page, source.endpoint, response.request().postDataJSON()),
    ),
  ).toEqual(approved);
  expect(persisted.replacements).toMatchObject([
    {
      id: approved.id,
      fulfillment: {
        orderedQuantity: 1,
        deliveredQuantity: 1,
        openQuantity: 0,
        deliveries: [{ id: delivered.id }],
      },
    },
  ]);
});

test("keeps the approved replacement visible through old layouts, profiles and restore", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const source = await checkedReturn(page);
  const preview = await body<CustomerReplacementPreview>(
    await mutate(page, source.endpoint + "/preview", source.proposal),
  );
  const input: CustomerReplacementApproval = {
    ...source.proposal,
    requestId: randomUUID(),
    approvalHash: preview.approvalHash,
    confirmed: true,
  };
  const approval = await body<CustomerReplacement>(
    await mutate(page, source.endpoint, input),
  );
  const { approvals } = await body<CustomerReplacementContext>(
    await page.request.get(source.endpoint),
  );
  const reference = approvals[0]!.fulfillment!.orderReference;
  const targets = [
    {
      definition: logisticsReturnQuickStudioView,
      component: "logistics.return.replacement",
      owner: "logistics",
      quick: true,
    },
    {
      definition: logisticsReturnDetailStudioView,
      component: "logistics.return.replacement",
      owner: "logistics",
      quick: false,
    },
    {
      definition: salesOrderQuickStudioView,
      component: "sales.order.replacements",
      owner: "sales",
      quick: true,
    },
    {
      definition: salesOrderDetailStudioView,
      component: "sales.order.replacements",
      owner: "sales",
      quick: false,
    },
  ] as const;
  const published: { path: string; revision: number }[] = [];
  const views: StudioProfileView[] = [];
  let profile: { path: string; revision: number } | undefined;

  async function verify(title?: string) {
    for (const { owner, quick } of targets) {
      const isLogistics = owner === "logistics";
      const pane = page.getByTestId(
        `${owner}-${isLogistics ? "return" : "order"}-${quick ? "quick" : "detail"}`,
      );
      const projectionId = `${owner}-${isLogistics ? "return" : "order"}-replacements`;
      const projection = pane.getByTestId(projectionId);
      const sectionName = title ?? (isLogistics ? "Line items" : "Documents");
      if (quick && isLogistics) {
        await page.goto(`${source.logistics}?view=returns`);
        await page
          .getByTestId("logistics-returns-list")
          .getByRole("button", { name: source.returned.reference, exact: true })
          .click();
      } else if (quick) {
        await page.goto(`${source.sales}/orders`);
        const search = page.getByRole("searchbox", { name: "Search orders" });
        await search.fill(source.order.externalKey);
        await search.press("Enter");
        await page
          .getByTestId("sales-orders-table")
          .getByRole("button", { name: source.order.externalKey, exact: true })
          .click();
      } else {
        await page.goto(
          isLogistics
            ? source.returnUrl
            : orderUrl(source.sales, source.order.id),
        );
      }
      if (quick)
        await pane.getByRole("tab", { name: sectionName, exact: true }).click();
      else await section(page, sectionName).click();
      const nativeDetails = pane
        .locator("details")
        .filter({ has: page.getByTestId(projectionId) })
        .locator("summary");
      if (await nativeDetails.count()) await nativeDetails.click();
      await expect(
        projection.getByRole("link", { name: reference, exact: true }),
      ).toBeVisible();
    }
  }

  await verify();
  try {
    for (const { definition, component } of targets) {
      const configuration = structuredClone(definition.standardLayout);
      const placement = [...walkStudioNodes(configuration.nodes)].find(
        ({ node }) =>
          node.kind === "registered" && node.componentId === component,
      );
      const sectionNode = placement?.ancestors.find(
        ({ kind }) => kind === "tab" || kind === "navItem",
      );
      const parent = placement?.ancestors.at(-1);
      if (!placement || !sectionNode || !parent || !("children" in parent))
        throw new Error(
          `Missing stable replacement placement for ${definition.key}`,
        );
      sectionNode.title = "Profile replacement";
      views.push({
        viewKey: definition.key,
        kind: "form",
        source: "configuration",
        configuration: structuredClone(configuration),
      });
      sectionNode.title = "Published replacement";
      parent.children = parent.children.filter(
        ({ id }) => id !== placement.node.id,
      );
      const path = `${source.projectApi}/studio/views/${definition.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      const draft = await body<{ revision: number }>(
        await mutate(
          page,
          path + "/draft",
          { expectedRevision: revision, layout: configuration },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, path + "/publish", {
          expectedRevision: draft.revision,
        }),
      );
      published.push({ path, revision: active.revision });
    }
    await verify("Published replacement");

    const saved = await body<{ id: string; revision: number }>(
      await mutate(page, source.projectApi + "/studio/profiles", {
        document: {
          schemaVersion: 1,
          name: "Synthetic replacement profile",
          defaultForProject: true,
          views,
        },
      }),
    );
    const profilePath = `${source.projectApi}/studio/profiles/${saved.id}`;
    const active = await body<{ revision: number }>(
      await mutate(page, profilePath + "/publish", {
        expectedRevision: saved.revision,
      }),
    );
    profile = { path: profilePath, revision: active.revision };
    await verify("Profile replacement");
  } finally {
    if (profile)
      await body(
        await mutate(page, profile.path + "/archive", {
          expectedRevision: profile.revision,
        }),
      );
    for (const { path, revision } of published)
      await body(
        await mutate(page, path + "/restore-standard", {
          expectedRevision: revision,
        }),
      );
  }
  await verify();
  const persisted = await body<CustomerReplacementContext>(
    await page.request.get(source.endpoint),
  );
  expect(persisted.approvals.map(({ id }) => id)).toEqual([approval.id]);
  expect(persisted.approvals[0]?.fulfillment?.deliveries).toEqual([]);
});
