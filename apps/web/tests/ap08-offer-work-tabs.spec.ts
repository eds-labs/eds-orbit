import { closeDraftBillingAddress, revealDraftBillingAddress } from "./ap08-order-workspace-helpers";
import { chooseSalesCustomer } from "./ap08-search-helpers";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  !process.env.E2E_AP08_MODE || !existsSync(SEED),
  "needs the isolated AP08 Sales fixture",
);

function fixture() {
  const { positionProjectId, positions } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    positionProjectId: string;
    positions: { customerId: string };
  };
  return {
    root: `/p/${positionProjectId}/sales`,
    base: `/api/projects/${positionProjectId}/finance/sales`,
    ...positions,
  };
}

const tabs = (page: Page) =>
  page.getByRole("navigation", { name: "Open sales documents" });

async function switchToNewOrder(page: Page) {
  await tabs(page)
    .getByRole("button", { name: "New order", exact: true })
    .press("Enter");
  await expect(page.getByTestId("sales-order-draft")).toBeVisible();
  await expect(page).toHaveURL(/[?&]work=[a-f0-9-]{36}/u);
}

test("resumes the native offer header and positions after switching to an order tab", async ({
  page,
}) => {
  const { root, base, customerId } = fixture();
  const writes: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (
      request.method() === "POST" &&
      [`${base}/offers`, `${base}/order-drafts`].includes(path)
    ) {
      writes.push(path);
    }
  });
  await signIn(page);
  await page.goto(`${root}?erpView=sales-operations`);

  await page.getByText("Create offer", { exact: true }).press("Enter");
  await expect(page).toHaveURL(/[?&]offerDraft=[a-f0-9-]{36}/u);
  const offerUrl = page.url();
  const form = page.getByRole("form", { name: "offer", exact: true });
  const customer = form.getByRole("combobox", {
    name: "Customer",
    exact: true,
  });
  const currency = form.getByRole("combobox", {
    name: "Currency",
    exact: true,
  });
  const deliveryTerms = form.getByRole("combobox", {
    name: "Delivery terms",
    exact: true,
  });
  const termsText = form.getByRole("textbox", {
    name: "Delivery terms text",
    exact: true,
  });
  const line = form.getByRole("group", { name: "Line 1", exact: true });
  const lineText = line.getByLabel("Service / description", { exact: true });
  const price = line.getByLabel("Net unit price", { exact: true });
  const row = form.locator("[data-position-row]").first();

  await chooseSalesCustomer(customer, `customer:${customerId}`);
  await currency.selectOption("CHF");
  await deliveryTerms.selectOption("custom");
  await termsText.fill("Deliver to the rear entrance");
  await lineText.fill("Remote system commissioning");
  await price.fill("87.45");
  const originalRowId = await row.getAttribute("data-position-row");
  expect(originalRowId).toMatch(/^[a-f0-9-]{36}$/u);

  await switchToNewOrder(page);
  await revealDraftBillingAddress(page.getByTestId("sales-order-draft"));
  await page
    .getByTestId("sales-order-draft")
    .getByLabel("Street", { exact: true })
    .fill("Order address");
  await closeDraftBillingAddress(page.getByTestId("sales-order-draft"));
  await tabs(page)
    .getByRole("button", { name: "New offer, unsaved", exact: true })
    .press("Enter");

  await expect(page).toHaveURL(offerUrl);
  await expect(customer).toHaveValue(/AP08 Position Customer/);
  await expect(currency).toHaveValue("CHF");
  await expect(deliveryTerms).toHaveValue("custom");
  await expect(termsText).toHaveValue("Deliver to the rear entrance");
  await expect(lineText).toHaveValue("Remote system commissioning");
  await expect(price).toHaveValue("87.45");
  await expect(row).toHaveAttribute("data-position-row", originalRowId!);

  await tabs(page)
    .getByRole("button", { name: "Close New offer", exact: true })
    .press("Enter");
  const confirm = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(
    confirm.getByRole("button", { name: "Save and continue", exact: true }),
  ).toBeEnabled();
  await confirm
    .getByRole("button", { name: "Keep editing", exact: true })
    .press("Enter");
  await expect(lineText).toHaveValue("Remote system commissioning");
  expect(writes).toEqual([]);
});

test("recovers unsaved input when a newer offer revision already exists", async ({
  page,
}) => {
  const { root, base, customerId } = fixture();
  const reference = `AP08-RECOVERY-${randomUUID().slice(0, 8)}`;
  const lineId = randomUUID();
  const originalText = `Original recovery line ${reference}`;
  const revisedText = `New server revision line ${reference}`;
  const createRevision = (revision: number, description: string) =>
    page.request.post(`${base}/offers`, {
      headers: { origin: new URL(page.url()).origin },
      data: {
        customerId,
        externalKey: reference,
        revision,
        snapshot: {
          businessType: "B2B",
          currency: "EUR",
          recipient: {
            name: "Recovery fixture",
            address: "Revision Street",
            country: "DE",
          },
          lines: [
            {
              id: lineId,
              description,
              quantity: 1,
              unitNet: "30.00",
              taxBasisPoints: 1900,
              unit: "h",
            },
          ],
        },
      },
    });

  await signIn(page);
  const original = await createRevision(1, originalText);
  expect(original.status(), await original.text()).toBe(200);
  const { id } = (await original.json()) as { id: string };
  await page.goto(`${root}?erpView=sales-operations`);
  await page
    .locator("article")
    .filter({ hasText: originalText })
    .getByText("Edit offer draft", { exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`offerRevision=${id}`, "u"));
  const form = page.getByRole("form", {
    name: "Edit offer draft",
    exact: true,
  });
  const description = form.getByLabel("Service / description", { exact: true });
  await description.fill("Unsaved offer line kept for review");
  await switchToNewOrder(page);

  const revised = await createRevision(2, revisedText);
  expect(revised.status(), await revised.text()).toBe(200);
  await tabs(page)
    .getByRole("button", { name: `${reference}, unsaved`, exact: true })
    .press("Enter");

  await expect(form).toBeVisible();
  await expect(description).toHaveValue("Unsaved offer line kept for review");
  await expect(
    form.getByRole("button", { name: "Save new offer revision" }),
  ).toBeDisabled();
  await expect(
    page.getByText("This offer revision can no longer be saved.", {
      exact: false,
    }),
  ).toBeVisible();
  const latest = page.locator("article").filter({ hasText: revisedText });
  await expect(
    latest.getByText("Edit offer draft", { exact: true }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Discard recovered draft", exact: true })
    .click();
  const confirm = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(
    confirm.getByRole("button", { name: "Save and continue" }),
  ).toBeDisabled();
  await confirm.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(
    tabs(page).getByRole("button", { name: `${reference}, unsaved` }),
  ).toHaveCount(0);
  await expect(
    latest.getByText("Edit offer draft", { exact: true }),
  ).toBeVisible();
});
