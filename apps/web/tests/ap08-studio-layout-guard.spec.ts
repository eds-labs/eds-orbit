import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { body, fixture, mutate } from "./ap08-invoice-helpers";
import { revealDraftBillingAddress } from "./ap08-order-workspace-helpers";
import { expect, test, type Locator } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(!mode || !existsSync(SEED), "needs the isolated AP08 Sales fixture");

async function revealQuickBillingAddress(editor: Locator) {
  const overview = editor.getByRole("tab", {
    name: "Overview",
    exact: true,
  });
  const billing = editor
    .locator("summary")
    .filter({ hasText: "Billing address" });
  const street = editor.getByLabel("Street", { exact: true });
  await expect(
    overview.or(billing).or(street).filter({ visible: true }).first(),
  ).toBeVisible();
  if (await overview.isVisible()) await overview.click();
  await revealDraftBillingAddress(editor);
}

test("uses one project profile picker and guards a Quick order draft before selection", async ({
  page,
}) => {
  const { api, customerId, sales } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const profiles = projectApi + "/studio/profiles";
  const selection = profiles + "/selection";
  const drafts = api + "/order-drafts";
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const draft = await body<SalesOrderDraftView>(
    await mutate(page, drafts, {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "Original Profile Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic profile guard service",
          quantity: 1,
          unit: "hour",
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );

  await page.goto(sales + "/orders");
  const search = page.getByRole("searchbox", { name: "Search orders" });
  await search.fill(draft.reference);
  await search.press("Enter");
  await page
    .getByTestId("sales-orders-table")
    .getByRole("button", { name: draft.draftReference, exact: true })
    .click();
  const quick = page.getByRole("region", {
    name: "Order quick view",
    exact: true,
  });
  const pickerButton = page.getByRole("button", {
    name: "Layout profile",
    exact: true,
  });
  await quick
    .getByRole("button", { name: "Edit draft in quick view", exact: true })
    .click();
  const editor = quick.getByTestId("sales-order-draft");
  await revealQuickBillingAddress(editor);
  const street = editor.getByLabel("Street", { exact: true });
  await expect(street).toHaveValue("Original Profile Lane");
  if (mode !== "studio") {
    await expect(pickerButton).toHaveCount(0);
    await expect(
      editor.getByRole("button", { name: "Save draft", exact: true }),
    ).toBeVisible();
    await expect(
      editor.getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
    await street.fill("Still editable with the standard");
    await expect(street).toHaveValue("Still editable with the standard");
    return;
  }

  await expect(pickerButton).toHaveCount(1);
  await expect(
    quick.getByRole("button", { name: "Layout profile" }),
  ).toHaveCount(0);
  const profile = await body<{ id: string; revision: number }>(
    await mutate(page, profiles, {
      document: {
        schemaVersion: 1,
        name: "Synthetic Quick profile guard",
        selectable: true,
        views: [
          { viewKey: "sales.order.list", kind: "table", source: "standard" },
        ],
      },
    }),
  );
  const published = await body<{ revision: number }>(
    await mutate(page, `${profiles}/${profile.id}/publish`, {
      expectedRevision: profile.revision,
    }),
  );

  try {
    let choiceWrites = 0;
    let draftWrites = 0;
    page.on("request", (request) => {
      const current = new URL(request.url()).pathname;
      if (current === selection && request.method() === "PUT") choiceWrites++;
      if (
        current.startsWith(drafts) &&
        ["POST", "PATCH"].includes(request.method())
      )
        draftWrites++;
    });

    await street.fill("Keep during profile review");
    await pickerButton.click();
    const picker = page.getByRole("dialog", {
      name: "Layout profile",
      exact: true,
    });
    const guard = page.getByRole("dialog", {
      name: "Unsaved changes",
      exact: true,
    });
    const apply = picker.getByRole("button", {
      name: "Apply profile",
      exact: true,
    });
    await picker
      .getByLabel("Available profiles", { exact: true })
      .selectOption(profile.id);
    await apply.click();
    await guard
      .getByRole("button", { name: "Keep editing", exact: true })
      .click();
    await expect(street).toHaveValue("Keep during profile review");
    expect(await body(await page.request.get(selection))).toMatchObject({
      selected: null,
    });
    expect(choiceWrites).toBe(0);
    expect(draftWrites).toBe(0);

    await apply.click();
    const applied = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === selection &&
        response.request().method() === "PUT",
    );
    await guard.getByRole("button", { name: "Discard", exact: true }).click();
    expect(await body(await applied)).toMatchObject({ selected: profile.id });
    await expect(picker).toHaveCount(0);
    expect(choiceWrites).toBe(1);
    expect(draftWrites).toBe(0);
    expect(
      await body(await page.request.get(drafts + "/" + draft.id)),
    ).toMatchObject({
      version: draft.version,
      address: { street: "Original Profile Lane" },
    });

    await page.goto(`${sales}/orders?quickDraft=${draft.id}&resumeOrders=1`);
    await revealQuickBillingAddress(editor);
    await expect(street).toHaveValue("Original Profile Lane");
  } finally {
    await mutate(page, selection, { profileId: null }, "PUT");
    await mutate(page, `${profiles}/${profile.id}/archive`, {
      expectedRevision: published.revision,
    });
  }
});

test("shows the profile picker in a full authorized order only with its active Studio view", async ({
  page,
  browser,
}) => {
  const { projectId, orderRecord, editor } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    projectId: string;
    orderRecord: { id: string; number: string };
    editor: { id: string; email: string; password: string };
  };
  const path = `/p/${projectId}/sales/record?kind=order&id=${orderRecord.id}`;
  await signIn(page);
  await page.goto(path);
  const order = page.getByTestId("sales-document-header");
  await expect(
    order.getByRole("heading", { name: orderRecord.number }),
  ).toBeVisible();
  const picker = order.getByRole("button", {
    name: "Layout profile",
    exact: true,
  });
  if (mode === "studio") {
    await expect(picker).toHaveCount(1);
    await picker.click();
    await expect(
      page.getByRole("dialog", { name: "Layout profile", exact: true }),
    ).toBeVisible();
    const membership = `/api/projects/${projectId}/members/${editor.id}`;
    const context = await browser.newContext({
      baseURL: new URL(page.url()).origin,
    });
    try {
      await body(
        await mutate(
          page,
          membership,
          {
            role: "editor",
            moduleRoles: { sales: "none" },
          },
          "PUT",
        ),
      );
      const user = await context.newPage();
      await signIn(user, editor);
      const record = await user.request.get(
        `/api/projects/${projectId}/finance/sales/records/order/${orderRecord.id}`,
      );
      expect([403, 404]).toContain(record.status());
      await user.goto(path);
      await expect(user.getByTestId("sales-document-header")).toHaveCount(0);
      await expect(
        user.getByRole("button", { name: "Layout profile", exact: true }),
      ).toHaveCount(0);
    } finally {
      await context.close();
      await body(
        await mutate(
          page,
          membership,
          {
            role: "editor",
            moduleRoles: { sales: null },
          },
          "PUT",
        ),
      );
    }
  } else {
    await expect(picker).toHaveCount(0);
    await expect(
      order.getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
  }
});
