import { randomUUID } from "node:crypto";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, type Locator, type Page } from "./fixtures";

export function positionLine(scope: Page | Locator, number = 1) {
  return scope.getByRole("group", { name: `Line ${number}`, exact: true });
}

export async function openPositionDetails(line: Locator) {
  const panel = line.locator("details:has(> [data-position-details-toggle])");
  await expect(panel).toBeAttached();
  if ((await panel.getAttribute("open")) === null) {
    await panel.locator("[data-position-details-toggle]").click();
    await expect(panel).toHaveAttribute("open", "");
  }
}

export async function fillDomesticOfferService(
  page: Page,
  api: string,
  offer: Locator,
  description: string,
) {
  const sales = api + "/finance/sales";
  const issuers = await body<{ items: { id: string }[] }>(
    await page.request.get(sales + "/confirmation-issuers"),
  );
  if (!issuers.items.length) {
    const companyData = api.replace("/api/projects/", "/api/management/projects/") + "/company-data";
    const { version } = await body<{ version: number }>(await page.request.get(companyData));
    await body(await mutate(page, companyData, {
      version,
      profile: {
        ...emptyCompanyProfile,
        legalName: "Synthetic AP02 seller",
        address: {
          ...emptyCompanyProfile.address,
          street: "1 Synthetic Lane",
          city: "Berlin",
          postalCode: "10115",
          country: "DE",
        },
      },
    }, "PUT"));
    await body(await mutate(page, sales + "/issuer-releases", {
      profileVersion: version + 1,
      confirmed: true,
      fields: ["legalName", "address"],
    }));
  }
  const { items } = await body<{ items: { id: string; managedKind?: string }[] }>(
    await page.request.get(api + "/inventory/tax-classes"),
  );
  const taxClassId = items.find(({ managedKind }) => managedKind === "standard")?.id;
  expect(taxClassId).toBeTruthy();
  const sku = "AP02-SERVICE-" + randomUUID().slice(0, 8).toUpperCase();
  const { id } = await body<{ id: string }>(
    await mutate(page, api + "/inventory/articles", {
      sku,
      name: description,
      baseUnitCode: "h",
      activate: true,
      master: { articleType: "service", stockMode: "none", taxClassId },
    }),
  );
  const destination = offer.getByRole("group", { name: "Fulfilment destination" });
  await destination
    .getByRole("combobox", { name: "Fulfilment method", exact: true })
    .selectOption("service");
  await destination
    .getByRole("textbox", { name: "Destination country (ISO code)", exact: true })
    .fill("DE");
  const line = positionLine(offer);
  await line.getByRole("combobox", { name: "Item or service", exact: true }).fill(sku);
  await page.locator(`[role="option"][data-choice-id="article:${id}"]`).click();
  await line.getByLabel("Quantity", { exact: true }).fill("1");
  await line.getByLabel("Net unit price", { exact: true }).fill("100.00");
  await openPositionDetails(line);
  await expect(line.getByLabel("Tax rate (%)", { exact: true })).toHaveValue("19");
}
