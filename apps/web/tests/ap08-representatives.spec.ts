import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  walkStudioNodes,
  type StudioLayout,
} from "../../../packages/studio/src/layout";
import { salesOrderStudioFieldIds } from "../../../packages/studio/src/sales-order-record";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_REPRESENTATIVES !== "1" || !existsSync(SEED),
  "needs the isolated AP08 Representatives fixture",
);

function fixture() {
  const {
    positionProjectId: id,
    positions,
    editor,
    siblingProjectId,
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    positions: {
      customerId: string;
      customerPartnerId: string;
      cartonItemId: string;
      representativePartners: [
        first: { id: string; name: string },
        second: { id: string; name: string },
      ];
    };
    editor: { email: string; password: string };
    siblingProjectId: string;
  };
  return {
    api: `/api/projects/${id}`,
    sales: `/p/${id}/sales`,
    siblingProjectId,
    editor,
    ...positions,
  };
}

async function request<T>(
  page: Page,
  method: "GET" | "POST" | "PUT",
  path: string,
  data?: object,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    headers: { origin: new URL(page.url()).origin },
    ...(data && { data }),
  });
  expect(response.status(), `${method} ${path}: ${await response.text()}`).toBe(
    200,
  );
  return response.json();
}

const referenceLocator = "sales-order-representative-reference";
const referenceField = salesOrderStudioFieldIds.representativeReference;
const orderPath = (sales: string, id: string) =>
  `${sales}/record?kind=order&id=${id}`;

const assignmentPath = ({
  api,
  customerPartnerId,
}: ReturnType<typeof fixture>) =>
  `${api}/representatives/customers/${customerPartnerId}/assignment`;

async function createOrder(page: Page) {
  const state = fixture();
  const path = assignmentPath(state);
  const [first, second] = state.representativePartners;
  const revision = await request<
    | {
        status: "assigned";
        assignment: { revision: number; representativeId: string };
      }
    | { status: "unassigned"; revision: number }
  >(page, "GET", path);
  const assigned = await request<{ assignment: { revision: number } }>(
    page,
    "POST",
    path,
    {
      expectedRevision:
        revision.status === "assigned"
          ? revision.assignment.revision
          : revision.revision,
      assignment: {
        representativeId: first.id,
        ruleKey: "SYNTHETIC-EU",
        ruleVersion: 3,
      },
    },
  );
  const released = await releaseOrder(page, state);
  await request(page, "POST", path, {
    expectedRevision: assigned.assignment.revision,
    assignment: {
      representativeId: second.id,
      ruleKey: "SYNTHETIC-NEXT",
      ruleVersion: 4,
    },
  });
  return { ...released, first, second };
}

async function releaseOrder(page: Page, state: ReturnType<typeof fixture>) {
  const base = `${state.api}/finance/sales`;
  const saved = await request<{ id: string; version: number }>(
    page,
    "POST",
    `${base}/order-drafts`,
    {
      id: randomUUID(),
      customerId: state.customerId,
      address: {
        street: "1 Synthetic Road",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      currency: "EUR",
      lines: [
        {
          id: randomUUID(),
          itemId: state.cartonItemId,
          description: "Synthetic representative order",
          unit: "carton",
          unitCode: "carton",
          quantity: 1,
          unitNet: "100.00",
          taxBasisPoints: 1900,
        },
      ],
    },
  );
  const preview = await request<{ approvalHash: string }>(
    page,
    "GET",
    `${base}/orders/${saved.id}/release-preview?destinationKind=delivery`,
  );
  return request<{ id: string; externalKey: string }>(
    page,
    "POST",
    `${base}/orders/${saved.id}/release`,
    {
      destinationKind: "delivery",
      expectedVersion: saved.version,
      approvalHash: preview.approvalHash,
      confirmed: true,
    },
  );
}

async function openQuick(page: Page, sales: string, number: string) {
  await page.goto(`${sales}/orders`);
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

async function openDetails(
  page: Page,
  sales: string,
  id: string,
  section = "Overview",
) {
  await page.goto(orderPath(sales, id));
  const full = page.getByTestId("sales-order-detail");
  const sectionName = new RegExp(`^${section}$`);
  const navigation = page.getByRole("navigation", { name: "Layout sections" });
  const desktop = navigation.getByRole("button", { name: sectionName });
  const mobile = page.getByRole("combobox", { name: "Layout sections" });
  if ((page.viewportSize()?.width ?? 1280) <= 760) {
    await mobile.selectOption({ label: section });
  } else {
    await desktop.click();
  }
  return full;
}

test("renders the frozen authorized assignment in Quick and detail without recalculating it", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(150_000);
  const { api, sales, editor, siblingProjectId } = fixture();
  await signIn(page);
  const order = await createOrder(page);
  const projection = await request<{ representativeReference: object }>(
    page,
    "GET",
    `${api}/finance/sales/records/order/${order.id}`,
  );
  expect(projection.representativeReference).toMatchObject({
    status: "assigned",
    representativeId: order.first.id,
    representativeName: order.first.name,
    ruleKey: "SYNTHETIC-EU",
    ruleVersion: 3,
  });
  const quick = await openQuick(page, sales, order.externalKey);
  await quick.getByRole("tab", { name: "Overview", exact: true }).click();
  const field = quick.getByTestId(referenceLocator);
  await expect(field).toContainText(order.first.name);
  await expect(field).toContainText("Commission rule SYNTHETIC-EU · version 3");
  await expect(field).not.toContainText(order.second.name);
  await expect(field.locator("input, select, textarea")).toHaveCount(0);

  const full = await openDetails(page, sales, order.id);
  await expect(full.getByTestId(referenceLocator)).toContainText(
    order.first.name,
  );
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const panel = await openDetails(page, sales, order.id);
    await expect(panel.getByTestId(referenceLocator)).toContainText(
      order.first.name,
    );
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
  if (mode === "studio") {
    await full.getByTestId(referenceLocator).screenshot({
      path: testInfo.outputPath("mobile-representative-reference.png"),
    });
  } else {
    await expect(full.getByRole("link", { name: "Edit layout" })).toHaveCount(
      0,
    );
  }

  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const member = await context.newPage();
    await signIn(member, editor);
    const denied = await request<object>(
      member,
      "GET",
      `${api}/finance/sales/records/order/${order.id}`,
    );
    expect(denied).not.toHaveProperty("representativeReference");
    const deniedDetail = await openDetails(member, sales, order.id);
    await expect(deniedDetail.getByTestId(referenceLocator)).toHaveCount(0);
    const deniedQuick = await openQuick(member, sales, order.externalKey);
    await deniedQuick
      .getByRole("tab", { name: "Overview", exact: true })
      .click();
    await expect(deniedQuick.getByTestId(referenceLocator)).toHaveCount(0);
  } finally {
    await context.close();
  }
  const outside = await page.request.get(
    `/api/projects/${siblingProjectId}/finance/sales/records/order/${order.id}`,
  );
  expect(outside.status()).toBe(404);
  expect(await outside.text()).not.toContain("SYNTHETIC-EU");
});

test("keeps earlier publications compatible and resolves the optional field through a profile and restored standard", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  const { api, sales } = fixture();
  await signIn(page);
  const order = await createOrder(page);
  const views = ["sales.order.quick", "sales.order.detail"] as const;
  const paths = views.map((view) => `${api}/studio/views/${view}`);
  const standards = await Promise.all(
    paths.map((path) =>
      request<{ layout: StudioLayout }>(page, "GET", `${path}/active`),
    ),
  );
  const omitReference = (layout: StudioLayout): StudioLayout => ({
    ...layout,
    nodes: strip(layout.nodes),
  });
  function strip(nodes: StudioLayout["nodes"]): StudioLayout["nodes"] {
    return nodes.flatMap<StudioLayout["nodes"][number]>((node) =>
      node.kind === "field" && node.fieldId === referenceField
        ? []
        : "children" in node
          ? [{ ...node, children: strip(node.children) }]
          : [node],
    );
  }
  for (const [i, path] of paths.entries()) {
    const { revision } = await request<{ revision: number }>(page, "GET", path);
    const draft = await request<{ revision: number }>(
      page,
      "PUT",
      `${path}/draft`,
      {
        expectedRevision: revision,
        name: "Synthetic prior order layout",
        layout: omitReference(standards[i]!.layout),
      },
    );
    await request(page, "POST", `${path}/publish`, {
      expectedRevision: draft.revision,
    });
  }
  const quick = await openQuick(page, sales, order.externalKey);
  await quick.getByRole("tab", { name: "Overview", exact: true }).click();
  await expect(quick.getByTestId(referenceLocator)).toHaveCount(0);
  await expect(
    (await openDetails(page, sales, order.id)).getByTestId(referenceLocator),
  ).toHaveCount(0);

  const profilesPath = `${api}/studio/profiles`;
  const profile = await request<{ id: string; revision: number }>(
    page,
    "POST",
    profilesPath,
    {
      document: {
        schemaVersion: 1,
        name: "Synthetic representative profile",
        defaultForProject: true,
        views: views.map((viewKey, i) => {
          const configuration = structuredClone(standards[i]!.layout);
          const field = [...walkStudioNodes(configuration.nodes)].find(
            ({ node }) =>
              node.kind === "field" && node.fieldId === referenceField,
          )?.node;
          if (field?.kind !== "field")
            throw new Error("Missing registered representative reference");
          field.label = "Profile representative reference";
          return {
            viewKey,
            kind: "form",
            source: "configuration",
            configuration,
          };
        }),
      },
    },
  );
  const published = await request<{ revision: number }>(
    page,
    "POST",
    `${profilesPath}/${profile.id}/publish`,
    {
      expectedRevision: profile.revision,
    },
  );
  const profiledQuick = await openQuick(page, sales, order.externalKey);
  await profiledQuick
    .getByRole("tab", { name: "Overview", exact: true })
    .click();
  await expect(profiledQuick.getByTestId(referenceLocator)).toContainText(
    "Profile representative reference",
  );
  await expect(
    (await openDetails(page, sales, order.id)).getByTestId(referenceLocator),
  ).toContainText(order.first.name);
  await request(page, "POST", `${profilesPath}/${profile.id}/archive`, {
    expectedRevision: published.revision,
  });
  for (const path of paths) {
    const { revision } = await request<{ revision: number }>(page, "GET", path);
    await request(page, "POST", `${path}/restore-standard`, {
      expectedRevision: revision,
    });
    expect(await request(page, "GET", `${path}/active`)).toMatchObject({
      source: "standard",
    });
  }
  const restored = await openQuick(page, sales, order.externalKey);
  await restored.getByRole("tab", { name: "Overview", exact: true }).click();
  await expect(restored.getByTestId(referenceLocator)).toContainText(
    order.first.name,
  );
  await expect(
    (await openDetails(page, sales, order.id)).getByTestId(referenceLocator),
  ).toContainText("Representative reference");
});

test("keeps historical references readable when Representatives is disabled and distinguishes unavailable from unassigned", async ({
  page,
}) => {
  test.skip(mode === "unlicensed");
  test.setTimeout(150_000);
  const state = fixture();
  const { api, sales } = state;
  await signIn(page);
  const historical = await createOrder(page);
  const path = assignmentPath(state);
  const current = await request<{ assignment: { revision: number } }>(
    page,
    "GET",
    path,
  );
  await request(page, "POST", path, {
    expectedRevision: current.assignment.revision,
    assignment: null,
  });
  const unassigned = await releaseOrder(page, state);
  const unassignedView = await openDetails(page, sales, unassigned.id);
  await expect(unassignedView.getByTestId(referenceLocator)).toContainText(
    "Unassigned at release",
  );

  const modulePath = `${api}/modules/representatives`;
  await request(page, "PUT", modulePath, { enabled: false });
  try {
    const historicalView = await openDetails(page, sales, historical.id);
    await expect(historicalView.getByTestId(referenceLocator)).toContainText(
      historical.first.name,
    );
    const unavailable = await releaseOrder(page, state);
    const unavailableView = await openDetails(page, sales, unavailable.id);
    await expect(unavailableView.getByTestId(referenceLocator)).toContainText(
      "Unavailable at release",
    );
  } finally {
    await request(page, "PUT", modulePath, { enabled: true });
  }
});
