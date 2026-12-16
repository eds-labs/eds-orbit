import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 Sales fixtures",
);

test("creates a native customer and immediately uses their defaults in an offer", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const customerName = `Musterhandel ${randomUUID().slice(0, 8)} GmbH`;
  const api = `/api/projects/${projectId}`;
  const project = `/p/${projectId}`;
  await signIn(page);
  await page.goto(`${project}/sales/customers`);
  await page
    .getByRole("button", { name: "Create customer", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Create customer",
    exact: true,
  });
  await dialog
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(customerName);
  const createdProfile = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/sales/customers"),
  );
  await dialog
    .getByRole("button", { name: "Create customer", exact: true })
    .click();
  const response = await createdProfile;
  expect(response.status(), await response.text()).toBe(200);
  const customer = await response.json();
  expect(customer).toMatchObject({
    name: customerName,
    partnerId: expect.any(String),
    number: expect.any(Number),
  });
  await expect(dialog).toBeHidden();

  await expect(
    page.getByRole("heading", { name: customerName, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      new RegExp(
        `Customer number ${customer.formattedNumber ?? customer.number}( |$)`,
      ),
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Terms", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Default currency", exact: true })
    .selectOption("CHF");
  await page
    .getByRole("combobox", { name: "Default business type", exact: true })
    .selectOption("B2C");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("native-customer-terms-1280.png"),
  });

  await page.getByRole("link", { name: "Create offer", exact: true }).click();
  const form = page.getByRole("form", { name: "offer", exact: true });
  const choice = form.getByRole("combobox", { name: "Customer", exact: true });
  await expect(
    choice.locator("option").filter({ hasText: customerName }),
  ).toHaveCount(1);
  await expect(choice).toHaveValue(`customer:${customer.id}`);
  await expect(
    form.getByRole("option", { name: "B2C · Customer default" }),
  ).toHaveCount(1);
  await expect(
    form.getByRole("option", { name: "CHF · Customer default" }),
  ).toHaveCount(1);
  await expect(form.getByLabel("Recipient name", { exact: true })).toHaveValue(
    customerName,
  );
  await form
    .getByLabel("Billing address", { exact: true })
    .fill("1 Synthetic Lane");
  await form.getByLabel("Country code", { exact: true }).fill("CH");
  await form
    .getByLabel("Service / description", { exact: true })
    .fill("Synthetic sales service");
  await openPositionDetails(positionLine(form));
  await form.getByLabel("Tax rate (%)", { exact: true }).fill("0");
  const createdOffer = page.waitForResponse(
    (result) =>
      result.request().method() === "POST" &&
      result.url().endsWith("/finance/sales/offers"),
  );
  await form.getByRole("button", { name: "Save offer", exact: true }).click();
  const offerResponse = await createdOffer;
  expect(offerResponse.status(), await offerResponse.text()).toBe(200);
  const offer = await offerResponse.json();
  expect(offer).toMatchObject({
    companyId: expect.any(String),
    snapshot: {
      businessType: "B2C",
      currency: "CHF",
      recipient: { name: customerName },
    },
  });
  await expect(
    page.getByRole("heading", { name: `${customerName} · B2C · CHF` }),
  ).toBeVisible();

  const history = await page.request.get(
    `${api}/finance/sales/partners/${customer.partnerId}/history?kind=offer`,
  );
  expect(history.status(), await history.text()).toBe(200);
  expect((await history.json()).items).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: offer.id })]),
  );
  await page.screenshot({
    path: testInfo.outputPath("native-customer-offer-1280.png"),
  });

  await test.step("a later CRM import keeps the saved offer reference", async () => {
    const headers = { origin: new URL(page.url()).origin };
    const externalKey = `CRM-${customer.id}`;
    const importContact = (key: string, confirm: boolean) =>
      page.request.post(`${api}/crm/clients/import`, {
        headers,
        data: {
          confirm,
          csv: [
            "externalKey,company,counterpartyId,contact,email",
            `${key},${customerName} CRM,${customer.partnerId},Synthetic Contact,synthetic@example.invalid`,
          ].join("\n"),
        },
      });
    const preview = await importContact(externalKey, false);
    expect(preview.status(), await preview.text()).toBe(200);
    expect((await preview.json()).items[0]).toMatchObject({
      companyId: offer.companyId,
      existingContact: false,
    });
    const confirmed = await importContact(externalKey, true);
    expect(confirmed.status(), await confirmed.text()).toBe(200);
    expect((await confirmed.json()).items[0]).toMatchObject({
      companyId: offer.companyId,
      counterpartyId: customer.partnerId,
    });
    const replay = await importContact(externalKey, true);
    expect(replay.status(), await replay.text()).toBe(200);
    expect((await replay.json()).items[0]).toMatchObject({
      companyId: offer.companyId,
      existingContact: true,
    });
    expect(
      (await importContact(`${externalKey}-conflict`, true)).status(),
    ).toBe(409);
    const saved = await page.request.get(`${api}/finance/sales`);
    expect(saved.status(), await saved.text()).toBe(200);
    expect((await saved.json()).offers).toContainEqual({
      ...offer,
      isCurrentRevision: true,
      status: "draft",
    });
  });
});
