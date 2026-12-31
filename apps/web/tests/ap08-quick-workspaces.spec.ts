import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  StudioTableLayout,
  StudioTablePreferences,
} from "../../../packages/studio/src/table";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { body, fixture, mutate } from "./ap08-invoice-helpers";
import { revealDraftBillingAddress } from "./ap08-order-workspace-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  !process.env.E2E_AP08_MODE || !existsSync(SEED),
  "needs the isolated AP08 order fixture",
);

function chain() {
  const { projectId, orderRecord } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    orderRecord: {
      id: string;
      number: string;
      offerId: string;
      deliveryId: string;
      invoiceId: string;
    };
  };
  return { sales: `/p/${projectId}/sales`, orderRecord };
}

const documents = [
  {
    kind: "offer",
    list: "offers",
    label: "Offer",
    back: "Back to offers",
    primary: "Open order",
  },
  {
    kind: "order",
    list: "orders",
    label: "Order",
    back: "Back to orders",
  },
  {
    kind: "delivery",
    list: "deliveries",
    label: "Delivery note",
    back: "Back to delivery notes",
    reference: "AP08-SYNTHETIC-DELIVERY",
    blocker: "Historical invoice quantities are uncertain.",
  },
  {
    kind: "invoice",
    list: "invoices",
    label: "Invoice",
    back: "Back to invoices",
    reference: "AP08-SYNTHETIC-INVOICE",
    primary: "View PDF",
  },
] as const;

for (const document of documents) {
  test(`keeps ${document.kind} selection and tabs across pane controls and the full record`, async ({
    page,
  }) => {
    const { sales, orderRecord } = chain();
    const reference =
      "reference" in document ? document.reference : orderRecord.number;
    const id = {
      order: orderRecord.id,
      offer: orderRecord.offerId,
      delivery: orderRecord.deliveryId,
      invoice: orderRecord.invoiceId,
    }[document.kind];
    const customer =
      "AP08 Orders Customer With a Long Synthetic Company Name GmbH";
    const listUrl = sales + "/" + document.list;
    const quickLabel = document.label + " quick view";
    const width = document.kind === "delivery" ? 390 : 1440;
    await page.setViewportSize({ width, height: 900 });
    await signIn(page);
    await page.goto(listUrl);

    const search = page.getByRole("searchbox");
    await search.fill(reference);
    await search.press("Enter");
    const row = page.getByRole("button", { name: reference, exact: true });
    await row.press("Enter");
    await expect(row).toHaveAttribute("aria-current", "true");
    const pane = page.getByRole("region", { name: quickLabel, exact: true });
    const header = pane.getByTestId("sales-document-header");
    await expect(
      header.getByRole("heading", { name: reference, exact: true }),
    ).toBeVisible();
    if (document.kind !== "invoice")
      await expect(header).toContainText(customer);
    if ("primary" in document) {
      const primary = header.getByTestId("sales-document-primary");
      await expect(primary.getByRole(document.kind === "offer" ? "link" : "button", {
        name: document.primary,
        exact: true,
      })).toBeVisible();
    }
    if ("blocker" in document) {
      await expect(header.getByTestId("sales-document-blocker")).toContainText(
        document.blocker,
      );
    }

    if (document.kind === "invoice") {
      await expect(
        pane.getByRole("tab", { name: "Source allocations", exact: true }),
      ).toHaveCount(0);
    }
    const overview = pane.getByRole("tab", { name: "Overview", exact: true });
    await overview.press("Enter");
    await expect(overview).toHaveAttribute("aria-selected", "true");
    if (document.kind !== "invoice") {
      const tabs = pane.getByRole("tab");
      const first = tabs.first();
      const last = tabs.last();
      await overview.press("Home");
      await expect(first).toBeFocused();
      await first.press("ArrowLeft");
      await expect(last).toBeFocused();
      await overview.press("Enter");
    }

    const grip = page.getByRole("separator", {
      name: "Resize " + quickLabel.toLowerCase(),
      exact: true,
    });
    const originalHeight = Number(await grip.getAttribute("aria-valuenow"));
    expect(originalHeight).toBe(width <= 760 ? 450 : 330);
    await grip.press("ArrowUp");
    await expect
      .poll(async () => Number(await grip.getAttribute("aria-valuenow")))
      .toBeGreaterThan(originalHeight);

    const collapse = pane.getByRole("button", {
      name: "Collapse quick details",
    });
    const expand = pane.getByRole("button", { name: "Expand quick details" });
    await collapse.press("Enter");
    await expect(expand).toBeFocused();
    await expect(header).toBeHidden();
    if (document.kind === "order")
      await expect(
        pane.getByRole("link", { name: "Open order", exact: true }),
      ).toBeVisible();
    await expect(pane).toContainText(reference);
    if (document.kind !== "invoice") await expect(pane).toContainText(customer);
    await expect(row).toBeVisible();
    await expand.press("Enter");
    await expect(collapse).toBeFocused();
    await expect(overview).toHaveAttribute("aria-selected", "true");
    await expect(grip).toHaveAttribute(
      "aria-valuenow",
      String(originalHeight + 24),
    );

    await pane
      .getByRole("button", { name: "Maximize quick details" })
      .press("Enter");
    await expect(row).toBeHidden();
    await expect(overview).toBeVisible();
    await pane
      .getByRole("button", { name: "Restore split view" })
      .press("Enter");
    await expect(row).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const root = window.document.documentElement;
          return root.scrollWidth - root.clientWidth;
        }),
      )
      .toBeLessThanOrEqual(1);

    await pane
      .getByRole("link", {
        name: "Open " + document.label.toLowerCase(),
        exact: true,
      })
      .click();
    await expect
      .poll(() => {
        const url = new URL(page.url());
        return [
          url.pathname,
          url.searchParams.get("kind"),
          url.searchParams.get("id"),
        ];
      })
      .toEqual([sales + "/record", document.kind, id]);
    await expect(
      page.getByTestId("sales-document-header").getByRole("heading", {
        name: reference,
        exact: true,
      }),
    ).toBeFocused();
    await page.getByRole("link", { name: document.back, exact: true }).click();
    await expect(search).toHaveValue(reference);
    await expect(row).toBeFocused();
    await expect(grip).toHaveAttribute(
      "aria-valuenow",
      String(originalHeight + 24),
    );
    await expect(row).toHaveAttribute("aria-current", "true");
    await expect(
      header.getByRole("heading", { name: reference, exact: true }),
    ).toBeVisible();
  });
}

test("guards dirty order row switches and persists only explicit saves", async ({
  page,
}) => {
  const { api, sales, customerId } = fixture();
  const drafts = api + "/order-drafts";
  const prefix = "Quick row switch " + randomUUID().slice(0, 8);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  async function createDraft(suffix: string) {
    return body<SalesOrderDraftView>(
      await mutate(page, drafts, {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        address: {
          street: "Original " + suffix,
          postalCode: "10115",
          city: "Berlin",
          countryCode: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            description: `${prefix} ${suffix}`,
            quantity: 1,
            unit: "hour",
            unitNet: "30.00",
            taxBasisPoints: 1900,
          },
        ],
      }),
    );
  }
  async function read(id: string) {
    return body<SalesOrderDraftView>(await page.request.get(drafts + "/" + id));
  }

  const first = await createDraft("first");
  const second = await createDraft("second");
  const tableApi =
    api.replace(/\/finance\/sales$/u, "") + "/studio/tables/sales.orders";
  const preferenceEndpoint = tableApi + "/preferences";
  const studio = process.env.E2E_AP08_MODE === "studio";
  let personalRevision: number | undefined;
  if (studio) {
    const { layout } = await body<{ layout: StudioTableLayout }>(
      await page.request.get(tableApi + "/active"),
    );
    const previous = await body<{
      revision: number;
      context: unknown;
      preferences: StudioTablePreferences;
    }>(await page.request.get(preferenceEndpoint));
    const updated = await body<{ revision: number }>(
      await mutate(
        page,
        preferenceEndpoint,
        {
          expectedRevision: previous.revision,
          context: previous.context,
          preferences: {
            ...previous.preferences,
            quick: {
              ...layout,
              columns: layout.columns.map((column) =>
                column.id === "orderNumber"
                  ? { ...column, width: 150 }
                  : column,
              ),
            },
          },
        },
        "PUT",
      ),
    );
    personalRevision = updated.revision;
  }
  await page.goto(sales + "/orders");
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(prefix);
  await search.press("Enter");

  const table = page.getByTestId("sales-orders-table");
  const firstRow = table.getByRole("button", {
    name: first.draftReference ?? first.reference,
    exact: true,
  });
  const secondRow = table.getByRole("button", {
    name: second.draftReference ?? second.reference,
    exact: true,
  });
  const pane = page.getByRole("region", {
    name: "Order quick view",
    exact: true,
  });
  const editor = pane.getByTestId("sales-order-draft");
  const street = editor.getByLabel("Street", { exact: true });
  const guard = page.getByRole("dialog", {
    name: "Unsaved changes",
    exact: true,
  });
  const edit = pane.getByRole("button", {
    name: "Edit draft in quick view",
    exact: true,
  });

  await firstRow.press("Enter");
  await expect(firstRow).toHaveAttribute("aria-current", "true");
  await expect(edit).toBeVisible();
  await edit.click();
  await editor.getByRole("tab", { name: "Overview", exact: true }).click();
  await revealDraftBillingAddress(editor);
  await expect(street).toHaveValue("Original first");
  await street.fill("Saved from the switch guard");
  const orderHeading = table.getByRole("columnheader", { name: "Order", exact: true });
  const previousSort = await orderHeading.getAttribute("aria-sort");
  await orderHeading.getByRole("button").click();
  await guard.getByRole("button", { name: "Keep editing", exact: true }).click();
  expect(await orderHeading.getAttribute("aria-sort")).toBe(previousSort);
  await expect(firstRow).toHaveAttribute("aria-current", "true");
  await expect(street).toHaveValue("Saved from the switch guard");
  if (studio) {
    await page
      .getByRole("button", { name: "Reset personal table", exact: true })
      .click();
    await guard
      .getByRole("button", { name: "Keep editing", exact: true })
      .click();
    const current = await body<{
      revision: number;
      preferences: StudioTablePreferences;
    }>(await page.request.get(preferenceEndpoint));
    expect(current.revision).toBe(personalRevision);
    expect(
      current.preferences.quick?.columns.find(({ id }) => id === "orderNumber")
        ?.width,
    ).toBe(150);
  }
  await page
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await guard
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await expect(search).toHaveValue(prefix);
  await expect(street).toHaveValue("Saved from the switch guard");
  await secondRow.press("Enter");
  await expect(guard).toBeVisible();
  await guard
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await expect(firstRow).toHaveAttribute("aria-current", "true");
  await expect(street).toHaveValue("Saved from the switch guard");
  expect(await read(first.id)).toMatchObject({
    version: first.version,
    address: { street: "Original first" },
  });

  await secondRow.press("Enter");
  await guard
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(secondRow).toHaveAttribute("aria-current", "true");
  await expect(editor).toBeHidden();
  expect(await read(first.id)).toMatchObject({
    version: first.version + 1,
    address: { street: "Saved from the switch guard" },
  });

  await edit.click();
  await editor.getByRole("tab", { name: "Overview", exact: true }).click();
  await revealDraftBillingAddress(editor);
  await expect(street).toHaveValue("Original second");
  await street.fill("Discarded from the switch guard");
  await firstRow.press("Enter");
  await guard.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(firstRow).toHaveAttribute("aria-current", "true");
  await expect(editor).toBeHidden();
  expect(await read(second.id)).toMatchObject({
    version: second.version,
    address: { street: "Original second" },
  });
});
