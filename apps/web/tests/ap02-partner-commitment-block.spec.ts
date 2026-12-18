import { chooseSalesCustomerByName } from "./ap08-search-helpers";
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 CRM and Sales fixtures",
);

test("keeps an offer draft editable when the CRM partner blocks new sales", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8).toUpperCase();
  const customerName = `AP02 Blocked Customer ${id}`;
  const api = `/api/projects/${projectId}`;
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const created = await page.request.post(`${api}/crm/partners`, {
    headers,
    data: { name: customerName, kind: "business" },
  });
  expect(created.status(), await created.text()).toBe(200);
  const { id: partnerId } = (await created.json()) as { id: string };
  const imported = await page.request.post(`${api}/crm/clients/import`, {
    headers,
    data: {
      csv: [
        "externalKey,company,counterpartyId,contact,email",
        `AP02-BLOCK-${id},${customerName},${partnerId},AP02 Contact,ap02-${id}@example.invalid`,
      ].join("\n"),
      confirm: true,
    },
  });
  expect(imported.status(), await imported.text()).toBe(200);
  const partnerPath = `${api}/crm/partners/${partnerId}`;
  async function setBlock(blocked: boolean) {
    const current = await page.request.get(partnerPath);
    expect(current.status()).toBe(200);
    const { version } = await current.json();
    const response = await page.request.patch(partnerPath, {
      headers,
      data: { operation: "update_identity", version, blocked },
    });
    expect(response.status(), await response.text()).toBe(200);
  }

  await setBlock(true);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/p/${projectId}/sales?erpView=sales-operations`);
    await page.getByText("Create offer", { exact: true }).click();
    const form = page.getByRole("form", { name: "offer", exact: true });
    await chooseSalesCustomerByName(
      form.getByRole("combobox", { name: "Customer", exact: true }),
      customerName,
    );
    await form.getByLabel("Recipient name", { exact: true }).fill(customerName);
    await form
      .getByLabel("Billing address", { exact: true })
      .fill("8 Example Avenue");
    await form.getByLabel("Country code", { exact: true }).fill("US");
    const description = form.getByLabel("Service / description", {
      exact: true,
    });
    await description.fill("Synthetic partner block evidence");
    await openPositionDetails(positionLine(form));
    await form.getByLabel("Tax rate (%)", { exact: true }).fill("0");

    const save = form.getByRole("button", { name: "Save offer", exact: true });
    const attempted = () =>
      page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          response.url().endsWith("/finance/sales/offers"),
      );
    const rejected = attempted();
    await save.click();
    expect((await rejected).status()).toBe(409);
    const warning = page.getByText(
      "This business partner is blocked from new offers and acceptances.",
      { exact: true },
    );
    await expect(warning).toBeVisible();
    await expect(description).toHaveValue("Synthetic partner block evidence");
    for (const width of [1440, 761, 760, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(warning).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
      if (width === 390) {
        await warning.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: testInfo.outputPath("ap02-partner-commitment-block-390.png"),
        });
      }
    }

    await setBlock(false);
    const retry = attempted();
    await save.click();
    const saved = await retry;
    expect(saved.status(), await saved.text()).toBe(200);
  } finally {
    await setBlock(false);
  }
});
