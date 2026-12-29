import AxeBuilder from "@axe-core/playwright";
import { customerDetailStandardLayout } from "../../../packages/studio/src/sales-customer";
import { expect, test, type Page } from "./fixtures";

const projectId = "030e948b-2689-418e-a4a6-66c463a95c50";
const workspaceId = "f1b1d07c-203a-4884-8e3c-f86322fffafb";
const partnerId = "ac6e8df4-5c0b-4627-89d9-3624ddb16935";
const customerId = "d1f6c6d6-69ca-4c5c-bb43-e9a2c2d0273b";
const orderId = "b9c9b9d1-1b9f-4504-9bc5-3bbe86786f68";
const account = {
  id: "abe057f1-38f5-4c32-8cab-0be0ce97a4e7",
  name: "Synthetic marketplace account",
  platformType: "Synthetic platform",
  status: "active",
};
const channel = {
  id: "20dbdfda-a511-44c8-94d3-83fd3d6b79bb",
  name: "Synthetic storefront",
  kind: "marketplace",
  status: "archived",
  account,
};
const identity = {
  id: "d3ac1f85-0694-47b6-8797-000baa96c02e",
  externalCustomerId: "EXT-CUSTOMER-100",
  account,
};
const commerce = {
  origin: "marketplace",
  externalOrderNumber: "MARKET-499",
  channelId: channel.id,
  channelName: channel.name,
};
const order = {
  id: orderId,
  kind: "order",
  reference: "SO-2026-001",
  createdAt: "2026-12-29T10:00:00.000Z",
  state: "open",
  revision: null,
  commerce,
};
const customer = {
  id: customerId,
  partnerId,
  name: "Synthetic customer",
  number: 10001,
  active: true,
  blocked: false,
  version: 1,
  assignedEmployee: null,
};

const root = "/p/" + projectId;
const api = "/api/projects/" + projectId;
const context = api + "/commerce/partners/" + partnerId + "/customer-context";
const history = api + "/finance/sales/partners/" + partnerId + "/history";
const customerPath = api + "/sales/customers";
const partnerPath = api + "/crm/partners";
const partner = {
  id: partnerId,
  name: customer.name,
  kind: "business",
  roles: ["customer"],
  blockedAt: null,
  version: 1,
  updatedAt: order.createdAt,
  addresses: [],
  contacts: [],
};

async function mockCustomer(
  page: Page,
  {
    locale = "en",
    studio = true,
    published = false,
    canReadCommerce = true,
    numberPending = false,
  }: {
    locale?: "de" | "en";
    studio?: boolean;
    published?: boolean;
    canReadCommerce?: boolean;
    numberPending?: boolean;
  } = {},
) {
  let sourceAllowed = canReadCommerce;
  const visibleOrder = numberPending
    ? { ...order, commerce: { ...commerce, externalOrderNumber: null } }
    : order;
  const calls = {
    context: [] as string[],
    history: [] as URLSearchParams[],
    revokeCommerce: () => {
      sourceAllowed = false;
    },
  };
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      switch (pathname) {
        case "/api/setup":
          return route.fulfill({ json: { configured: true } });
        case "/api/me":
          return route.fulfill({
            json: {
              user: {
                id: "c04ee19b-1648-4378-a824-e33012e185d8",
                name: "Synthetic owner",
                email: "owner@example.test",
                locale,
              },
              workspaces: [{ id: workspaceId, name: "Test", role: "owner" }],
              projects: [
                {
                  id: projectId,
                  workspaceId,
                  name: "Synthetic ERP",
                  timezone: "UTC",
                  language: "en",
                  mode: "active",
                  paused: false,
                  generation: 1,
                  role: "owner",
                },
              ],
            },
          });
        case api + "/modules":
          return route.fulfill({
            json: {
              features: { studioCustomers: studio, studioPartnerFull: studio },
              modules: ["crm", "sales", "commerce"].map((id) => ({
                id,
                enabled: true,
                effectiveEnabled: true,
                access:
                  id === "commerce" && !canReadCommerce ? "viewer" : "owner",
              })),
            },
          });
        case api + "/erp-favorites":
          return route.fulfill({
            json: { revision: 1, items: [], availableTargetIds: [] },
          });
        case api + "/crm/clients":
          return route.fulfill({
            json: {
              companies: [
                {
                  id: customerId,
                  name: customer.name,
                  counterpartyId: partnerId,
                },
              ],
              contacts: [],
              documents: [],
            },
          });
        case partnerPath:
          return route.fulfill({
            json: { items: [partner], total: 1, pageSize: 25 },
          });
        case partnerPath + "/" + partnerId:
          return route.fulfill({ json: partner });
        case api + "/studio/views/crm.partner.quick-edit/active":
        case api + "/studio/views/crm.partner.detail/active":
          return route.fulfill({
            json: { source: "standard", canEdit: false },
          });
        case customerPath:
          return route.fulfill({
            json: { items: [customer], total: 1, pageSize: 25 },
          });
        case customerPath + "/" + customerId:
          return route.fulfill({ json: customer });
        case api + "/sales/customer-groups":
          return route.fulfill({ json: { items: [], total: 0, pageSize: 25 } });
        case api + "/studio/views/sales.customer.quick/active":
          return route.fulfill({
            json: { source: "standard", canEdit: false },
          });
        case api + "/studio/views/sales.customer.detail/active":
          return route.fulfill({
            json: published
              ? {
                  source: "published",
                  layout: customerDetailStandardLayout(locale),
                  canEdit: false,
                }
              : { source: "standard", canEdit: false },
          });
        case context: {
          const kind = searchParams.get("kind") ?? "";
          calls.context.push(kind);
          return route.fulfill({
            json: {
              items: kind === "identities" ? [identity] : [channel],
              next: null,
            },
          });
        }
        case history:
          calls.history.push(searchParams);
          if (
            !sourceAllowed &&
            ["origin", "channelId", "externalOrderNumber"].some((key) =>
              searchParams.has(key),
            )
          )
            return route.fulfill({
              status: 403,
              json: { error: { code: "SALES_ORDER_SOURCE_UNAVAILABLE" } },
            });
          return route.fulfill({
            json: {
              items: [
                sourceAllowed
                  ? visibleOrder
                  : { ...visibleOrder, commerce: undefined },
              ],
              next: null,
            },
          });
        case api + "/finance/sales/partners/" + partnerId + "/metrics":
          return route.fulfill({ json: { orderVolume: [] } });
        case api + "/finance/sales/records/order/" + orderId:
          return route.fulfill({
            json: {
              ...visibleOrder,
              revision: 1,
              customerName: customer.name,
              lines: [],
            },
          });
        default:
          return route.fulfill({
            status: 404,
            json: { error: { code: "NOT_FOUND" } },
          });
      }
    },
  );
  return calls;
}

test("opens Commerce context on demand in the CRM customer record", async ({
  page,
}) => {
  const calls = await mockCustomer(page, { studio: false });
  await page.goto(root + "/crm");
  const company = page.getByRole("region", {
    name: customer.name,
    exact: true,
  });
  const disclosure = company.getByText("E-commerce", { exact: true });
  await expect(disclosure).toBeVisible();
  expect(calls.context).toEqual([]);
  await disclosure.click();
  const panel = company.getByTestId("commerce-partner-context");
  await expect(panel.getByText(identity.externalCustomerId)).toBeVisible();
  await expect(panel.getByText(channel.name, { exact: true })).toBeVisible();
  await expect(panel.getByText("Archived", { exact: true })).toBeVisible();
  expect(new Set(calls.context)).toEqual(new Set(["identities", "channels"]));
});

test("opens Commerce context in both CRM Studio partner views", async ({
  page,
}) => {
  const calls = await mockCustomer(page);
  const partnerView = root + "/crm/partners?partner=" + partnerId;
  await page.goto(partnerView + "&quick=1");
  const commerceTab = page.getByRole("tab", {
    name: "E-commerce",
    exact: true,
  });
  await expect(commerceTab).toBeVisible();
  expect(calls.context).toEqual([]);
  await commerceTab.press("Enter");
  const panel = page.getByTestId("commerce-partner-context");
  await expect(panel.getByText(identity.externalCustomerId)).toBeVisible();
  await page.goto(partnerView + "&section=commerce");
  await expect(panel.getByText(channel.name, { exact: true })).toBeVisible();
});

test("filters Sales Studio history and opens its exact native order", async ({
  page,
}) => {
  const calls = await mockCustomer(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(root + "/sales/customers?quickCustomer=" + customerId);
  const commerceTab = page.getByRole("tab", {
    name: "E-commerce",
    exact: true,
  });
  await expect(commerceTab).toBeVisible();
  expect(calls.context).toEqual([]);
  await commerceTab.press("Enter");
  await expect(
    page
      .getByTestId("commerce-partner-context")
      .getByText(identity.externalCustomerId),
  ).toBeVisible();
  await page
    .getByRole("tab", { name: "Documents", exact: true })
    .press("Enter");
  const historyPanel = page.getByRole("region", {
    name: "Sales history",
    exact: true,
  });
  await historyPanel
    .getByRole("combobox", { name: "Origin", exact: true })
    .selectOption("marketplace");
  await expect(
    historyPanel.getByLabel("Sales channel", { exact: true }),
  ).toBeEnabled();
  await historyPanel
    .getByLabel("Sales channel", { exact: true })
    .selectOption(channel.id);
  await historyPanel
    .getByLabel("External order number", { exact: true })
    .fill("MARKET");
  await historyPanel
    .getByRole("button", { name: "Search", exact: true })
    .click();
  await expect
    .poll(() => calls.history.at(-1)?.get("externalOrderNumber"))
    .toBe("MARKET");
  expect(calls.history.at(-1)?.get("origin")).toBe("marketplace");
  expect(calls.history.at(-1)?.get("channelId")).toBe(channel.id);
  expect(calls.history.at(-1)?.get("afterId")).toBeNull();
  const linkName = "Open order " + order.reference;
  const orderLink = historyPanel.getByRole("link", {
    name: linkName,
    exact: true,
  });
  await expect(orderLink).toHaveAttribute(
    "href",
    new RegExp(`kind=order&id=${orderId}`),
  );
  await expect(
    historyPanel.getByText(commerce.externalOrderNumber),
  ).toBeVisible();
  await orderLink.click();
  const detail = page.getByTestId("sales-order-detail");
  await expect(detail.getByText(commerce.externalOrderNumber)).toBeVisible();
  await page.getByRole("link", { name: "Back to customer sales" }).click();
  await expect(
    historyPanel.getByLabel("External order number", { exact: true }),
  ).toHaveValue("MARKET");
  await expect(
    historyPanel.getByRole("link", { name: linkName, exact: true }),
  ).toBeVisible();

  calls.revokeCommerce();
  const externalNumber = historyPanel.getByRole("searchbox", {
    name: "External order number",
    exact: true,
  });
  await externalNumber.fill("MARKET-499");
  await historyPanel
    .getByRole("button", { name: "Search", exact: true })
    .click();
  await expect(externalNumber).toHaveCount(0);
  await expect(
    historyPanel.getByText(commerce.externalOrderNumber),
  ).toHaveCount(0);
  await expect(
    historyPanel.getByRole("link", { name: linkName, exact: true }),
  ).toBeVisible();
  expect(calls.history.at(-1)?.get("externalOrderNumber")).toBeNull();
});

test("shows German Commerce context in the published mobile customer view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockCustomer(page, { published: true, locale: "de" });
  await page.goto(
    root +
      "/sales/customers?customer=" +
      customerId +
      "&studioSection=commerce",
  );
  const panel = page.getByTestId("commerce-partner-context");
  await expect(
    panel.getByRole("heading", {
      name: "Externe Kunden-IDs und Plattformkonten",
    }),
  ).toBeVisible();
  await expect(
    panel.getByRole("heading", { name: "Verkaufskanäle" }),
  ).toBeVisible();
  await expect(panel.getByText("Archiviert", { exact: true })).toBeVisible();
  await expect(panel.getByText(identity.externalCustomerId)).toBeVisible();
  const geometry = await panel.evaluate((element) => ({
    scrollWidth: document.documentElement.scrollWidth,
    viewportWidth: document.documentElement.clientWidth,
    panelWidth: element.getBoundingClientRect().width,
  }));
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.viewportWidth);
  expect(geometry.panelWidth).toBeGreaterThan(0);
  const axe = await new AxeBuilder({ page })
    .include('[data-testid="commerce-partner-context"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
});

test("keeps the native history available without Commerce access", async ({
  page,
}) => {
  const calls = await mockCustomer(page, {
    canReadCommerce: false,
    studio: false,
  });
  await page.goto(root + "/sales/customers?quickCustomer=" + customerId);
  await expect(
    page.getByRole("tab", { name: "E-commerce", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("tab", { name: "Documents", exact: true })
    .press("Enter");
  const historyPanel = page.getByRole("region", {
    name: "Sales history",
    exact: true,
  });
  await expect(
    historyPanel.getByRole("link", { name: "Open order " + order.reference }),
  ).toBeVisible();
  await expect(
    historyPanel.getByLabel("External order number", { exact: true }),
  ).toHaveCount(0);
  await expect(
    historyPanel.getByText(commerce.externalOrderNumber),
  ).toHaveCount(0);
  expect(calls.context).toEqual([]);
});

test("keeps the native order and channel visible while the external number is pending", async ({
  page,
}) => {
  await mockCustomer(page, { numberPending: true });
  await page.goto(root + "/sales/customers?quickCustomer=" + customerId);
  await page
    .getByRole("tab", { name: "Documents", exact: true })
    .press("Enter");
  const historyPanel = page.getByRole("region", {
    name: "Sales history",
    exact: true,
  });
  const link = historyPanel.getByRole("link", {
    name: "Open order " + order.reference,
  });
  await expect(link).toBeVisible();
  await expect(
    historyPanel.getByText(channel.name, { exact: true }),
  ).toBeVisible();
  await link.click();
  const detail = page.getByTestId("sales-order-detail");
  await expect(detail.getByText(channel.name, { exact: true })).toBeVisible();
  await expect(
    detail.getByText("External order number", { exact: true }),
  ).toHaveCount(0);
});
