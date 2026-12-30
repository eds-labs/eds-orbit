import { randomUUID } from "node:crypto";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, type Locator, type Page } from "./fixtures";

export async function revealDraftBillingAddress(editor: Locator) {
  const street = editor.getByLabel("Street", { exact: true });
  const trigger = editor.locator("summary").filter({ hasText: "Billing address" })
    .or(editor.getByRole("button", { name: /^Billing address\b/i }));
  await expect(street.or(trigger).filter({ visible: true }).first()).toBeVisible();
  if (!(await street.isVisible())) await trigger.click();
  await expect(street).toBeVisible();
}

export async function closeDraftBillingAddress(editor: Locator) {
  const dialog = editor.getByRole("dialog", { name: "Billing address", exact: true });
  if (await dialog.isVisible()) {
    await dialog.getByRole("button", { name: "Close dialog", exact: true }).click();
    await expect(dialog).toBeHidden();
  }
}

export async function revealDraftPositions(page: Page) {
  const editor = page.getByTestId("sales-order-draft");
  await closeDraftBillingAddress(editor);
  const positions = editor.getByTestId("sales-position-editor");
  const sections = page.getByRole("navigation", { name: "Layout sections" });
  const section =
    page.viewportSize()!.width <= 760
      ? sections.getByRole("combobox")
      : sections.getByRole("button", { name: "Line items", exact: true });
  await expect(
    positions.or(section).filter({ visible: true }).first(),
  ).toBeVisible();
  if ((await section.isVisible()) && !(await positions.isVisible())) {
    if (page.viewportSize()!.width <= 760)
      await section.selectOption({ label: "Line items" });
    else await section.click();
  }
  await expect(positions).toBeVisible();
}

export async function saveAndCloseOrderDraft(editor: Locator) {
  const close = editor.getByRole("button", { name: "Save & close", exact: true });
  if (!(await close.isVisible())) {
    await editor.getByRole("button", { name: "More actions", exact: true }).click();
  }
  await close.click();
}

export async function createTaxedDraftService(
  page: Page, projectId: string, address: { street: string; postalCode: string; city: string; countryCode: string },
) {
  const project = `/api/projects/${projectId}`;
  await body(await mutate(page, `${project}/modules/inventory`, { enabled: true }, "PUT"));

  const sales = `${project}/finance/sales`;
  const issuers = await body<{ items: { id: string }[] }>(
    await page.request.get(`${sales}/confirmation-issuers`),
  );
  if (!issuers.items.length) {
    const companyData = `/api/management/projects/${projectId}/company-data`;
    const { version } = await body<{ version: number }>(await page.request.get(companyData));
    await body(await mutate(page, companyData, {
      version,
      profile: {
        ...emptyCompanyProfile,
        legalName: "Synthetic workspace seller",
        address: {
          ...emptyCompanyProfile.address,
          street: address.street,
          postalCode: address.postalCode,
          city: address.city,
          country: address.countryCode,
        },
      },
    }, "PUT"));
    await body(await mutate(page, `${sales}/issuer-releases`, {
      profileVersion: version + 1,
      confirmed: true,
      fields: ["legalName", "address"],
    }));
  }

  const { items } = await body<{ items: { id: string; managedKind?: string | null }[] }>(
    await page.request.get(`${project}/inventory/tax-classes`),
  );
  const taxClassId = items.find(({ managedKind }) => managedKind === "standard")?.id;
  expect(taxClassId).toBeTruthy();
  const sku = `DRAFT-SERVICE-${randomUUID().slice(0, 8).toUpperCase()}`;
  const { id } = await body<{ id: string }>(await mutate(page, `${project}/inventory/articles`, {
    sku, name: "Synthetic installation service", baseUnitCode: "h", activate: true,
    master: { articleType: "service", stockMode: "none", taxClassId },
  }));
  return { id, sku };
}
