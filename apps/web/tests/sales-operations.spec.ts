import {
  chooseSalesCustomerByName,
  chooseSalesStockPosition,
} from "./ap08-search-helpers";
import { readFileSync, existsSync } from "node:fs";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
test.skip(
  process.env.E2E_OPERATIONS !== "1" || !existsSync(SEED),
  "needs isolated synthetic operations fixture",
);
test("accepts five, delivers and invoices three, repeats Finance handoff and exercises operations in the native shell", async ({
  page,
}, testInfo) => {
  test.setTimeout(240000);
  const fixture = JSON.parse(readFileSync(SEED, "utf8"));
  const { projectId, people } = fixture;
  const failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.message));
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const headers = { origin: new URL(page.url()).origin };
  const languages = await page.request.post(`${api}/actions/project-settings`, {
    headers,
    data: {
      name: "EOP 36 · Synthetic pilot",
      timezone: "Europe/Berlin",
      defaultContentLanguage: "en",
      contentLanguages: ["en", "fr"],
    },
  });
  expect(languages.status()).toBe(200);
  await page.goto(`/p/${projectId}/inventory`);
  await expect(
    page.getByRole("heading", { name: "Inventory", exact: true }),
  ).toBeVisible();
  const suffix = Date.now().toString();
  const sku = `PILOT-${suffix}`,
    description =
      "Synthetic five-piece order with a long inventory description";
  await page.getByRole("button", { name: "Create item", exact: true }).click();
  const item = page.getByRole("dialog", { name: "Create item", exact: true });
  await item.getByLabel("SKU", { exact: true }).fill(sku);
  await item.getByLabel("Name", { exact: true }).fill(description);
  await item
    .getByRole("checkbox", {
      name: "Activate immediately after validation",
      exact: true,
    })
    .check();
  await item
    .getByLabel("Location (optional)", { exact: true })
    .fill("Synthetic warehouse");
  await item.getByRole("button", { name: "Save item", exact: true }).click();
  await page.getByRole("tab", { name: "Stock booking", exact: true }).click();
  await page
    .getByLabel("Booking location", { exact: true })
    .selectOption({ label: "Synthetic warehouse" });
  await page
    .getByLabel("Movement type", { exact: true })
    .selectOption("receipt");
  await page.getByLabel(/^Quantity change/).fill("5");
  await page
    .getByLabel("Reason", { exact: true })
    .fill("Synthetic receipt of five units");
  await page
    .getByRole("button", { name: "Record stock movement", exact: true })
    .click();
  await expect(
    page.getByText("Stock booking confirmed.", { exact: true }),
  ).toBeVisible();
  const lookup = await page.request.get(
    `${api}/inventory/articles/lookup?code=${encodeURIComponent(sku)}`,
  );
  expect(lookup.status()).toBe(200);
  const article = await lookup.json();
  const frenchName = "Pièce de démonstration";
  const frenchText = "Vente de cinq unités — Texte du fabricant.";
  const override = "Vente de cinq unités — Texte convenu avec le client.";
  const updated = await page.request.patch(
    `${api}/inventory/articles/${article.id}`,
    {
      headers,
      data: {
        version: article.version,
        content: [
          {
            locale: "fr",
            fields: { name: frenchName, salesDescription: frenchText },
          },
        ],
      },
    },
  );
  expect(updated.status()).toBe(200);
  await page.goto(`/p/${projectId}/sales`);
  await expect(
    page.getByRole("heading", { name: "Sales", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "ERP navigation" })
    .getByRole("link", { name: "Sales operations", exact: true })
    .click();
  await page.getByText("Create offer", { exact: true }).click();
  const offer = page.getByRole("form", { name: "offer", exact: true });
  await chooseSalesCustomerByName(
    offer.getByRole("combobox", { name: "Customer", exact: true }),
    "Synthetic browser customer",
  );
  await offer
    .getByLabel("Recipient name", { exact: true })
    .fill(`Synthetic B2B ${suffix}`);
  await offer
    .getByLabel("Billing address", { exact: true })
    .fill("5 Example Street, Test City");
  await offer.getByLabel("Country code", { exact: true }).fill("US");
  await chooseSalesStockPosition(positionLine(offer), article.positions[0].id);
  await openPositionDetails(positionLine(offer));
  const documentLanguage = offer.getByRole("combobox", {
    name: "Document language",
    exact: true,
  });
  const documentName = offer.getByLabel("Item name on document", {
    exact: true,
  });
  const documentDescription = offer.getByRole("textbox", {
    name: "Service / description",
    exact: true,
  });
  await expect(documentName).toHaveValue(description);
  await documentLanguage.selectOption("fr");
  await expect(documentName).toHaveValue(frenchName);
  await expect(documentDescription).toHaveValue(frenchText);
  await documentDescription.fill(override);
  await documentLanguage.selectOption("en");
  await expect(documentName).toHaveValue(description);
  await documentLanguage.selectOption("fr");
  await expect(documentName).toHaveValue(frenchName);
  await expect(documentDescription).toHaveValue(override);
  await offer.getByLabel("Quantity", { exact: true }).fill("5");
  await offer.getByLabel("Tax rate (%)", { exact: true }).fill("19");
  await offer.getByRole("button", { name: "Save offer", exact: true }).click();
  await page.getByText("Edit offer draft", { exact: true }).click();
  const revision = page.getByRole("form", {
    name: "Edit offer draft",
    exact: true,
  });
  await openPositionDetails(positionLine(revision));
  const revisedText =
    "Vente de cinq unités — Texte final approuvé par le client.";
  const revisionField = revision.getByRole("textbox", {
    name: "Service / description",
    exact: true,
  });
  await expect(revisionField).toHaveValue(override);
  await revisionField.fill(revisedText);
  await expect(
    revision.getByRole("combobox", {
      name: "Customer billing address",
      exact: true,
    }),
  ).toHaveValue("previous");
  await revision
    .getByRole("button", { name: "Save new offer revision", exact: true })
    .click();
  const previous = page.getByRole("article").filter({ hasText: override });
  await expect(previous.getByText("Superseded", { exact: true })).toBeVisible();
  await expect(previous.getByText("fr", { exact: true })).toBeVisible();
  await page
    .getByRole("article")
    .filter({ hasText: revisedText })
    .getByRole("button", { name: "Release offer", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Release offer", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  const acceptance = page
    .getByRole("form", { name: "accept", exact: true })
    .last();
  await acceptance.getByRole("checkbox").check();
  await acceptance
    .getByRole("button", { name: "Record acceptance", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Create order", exact: true })
    .last()
    .click();
  await page
    .getByRole("dialog", { name: "Create order", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  const order = page
    .getByRole("form", { name: frenchName, exact: true })
    .last();
  await order.getByLabel("Quantity", { exact: true }).fill("5");
  await order.getByRole("button", { name: "Record", exact: true }).click();
  await expect(
    page
      .getByText(
        "Ordered: 5 piece · Delivered: 0 piece · Outstanding: 5 piece · Reserved 5 piece",
        {
          exact: true,
        },
      )
      .last(),
  ).toBeVisible();
  await order
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("deliver");
  await order.getByLabel("Quantity", { exact: true }).fill("3");
  await order.getByRole("button", { name: "Record", exact: true }).click();
  await expect(
    page
      .getByText(
        "Ordered: 5 piece · Delivered: 3 piece · Outstanding: 2 piece · Reserved 2 piece",
        {
          exact: true,
        },
      )
      .last(),
  ).toBeVisible();
  const issue = page.getByRole("form", { name: "issue", exact: true }).last();
  await issue.getByRole("checkbox").check();
  const issued = page.waitForResponse(
    (r) => r.url().endsWith("/issue") && r.request().method() === "POST",
  );
  await issue
    .getByRole("button", { name: "Invoice delivered quantity", exact: true })
    .click();
  const response = await issued;
  expect(response.status()).toBe(200);
  const first = await response.json();
  expect(first.accountingStatus).toBe("pending");
  expect(first.snapshot).toMatchObject({
    contentLanguage: "fr",
    lines: [{ articleName: frenchName, salesDescription: revisedText }],
  });
  const repeat = await page.request.post(response.url(), {
    data: response.request().postDataJSON(),
    headers: { origin: new URL(page.url()).origin },
  });
  expect(repeat.status()).toBe(200);
  expect((await repeat.json()).id).toBe(first.id);
  // Issuance and accounting are separate native actions.
  await page
    .getByRole("link", { name: "Open invoice " + first.number, exact: true })
    .click();
  await page
    .getByRole("button", { name: "Hand off to Finance", exact: true })
    .click();
  const handoff = page.getByRole("dialog", {
    name: "Hand off to Finance",
    exact: true,
  });
  await handoff
    .getByRole("combobox", { name: /^Income category for / })
    .selectOption(fixture.categoryId);
  const posting = page.waitForResponse(
    (r) =>
      r.url().endsWith("/invoices/" + first.id + "/accounting") &&
      r.request().method() === "POST",
  );
  await handoff
    .getByRole("button", { name: "Confirm Finance handoff", exact: true })
    .click();
  const posted = await posting;
  expect(posted.status()).toBe(200);
  const invoice = await posted.json();
  expect(invoice.accountingStatus).toBe("posted");
  expect(invoice.finance.totalMicros).toBe("357000000");
  const repost = await page.request.post(posted.url(), {
    data: posted.request().postDataJSON(),
    headers,
  });
  expect(repost.status()).toBe(200);
  expect((await repost.json()).invoiceId).toBe(invoice.invoiceId);
  await page.goBack();
  const sales = await (
    await page.request.get(`/api/projects/${projectId}/finance/sales`)
  ).json();
  const current = sales.orders.find((o: any) =>
    o.invoices.some((i: any) => i.id === first.id),
  );
  expect(current.lines[0]).toMatchObject({
    quantity: 5,
    delivered: 3,
    outstanding: 2,
    reserved: 2,
  });
  expect(current.invoices).toHaveLength(1);
  await page.getByRole("button", { name: first.number, exact: true }).click();
  await expect(page.getByText(/Open:.*357/)).toBeVisible();
  const pdf = await page.request.get(
    `/api/projects/${projectId}/finance/sales/invoices/${first.id}/pdf`,
  );
  expect(pdf.status()).toBe(200);
  const pdfContents = await pdf.body();
  expect(pdfContents.subarray(0, 8).toString()).toContain("%PDF-1.4");
  expect(pdfContents.includes(Buffer.from("/Lang (fr)"))).toBe(true);
  // A named HR custodian approves a separate employee's original correction.
  await page.goto(`/p/${projectId}/work/personnel`);
  await expect(
    page.getByText("450 → 480 min · pending", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Save decision", exact: true })
    .click();
  await expect(
    page.getByText("450 → 480 min · approved", { exact: true }),
  ).toBeVisible();
  // An equipment assignment and return retain the native history.
  await page.goto(`/p/${projectId}/work/equipment`);
  const device = page.getByRole("form", {
    name: "SYNTHETIC-LAPTOP-001",
    exact: true,
  });
  const equipmentPanel = page.locator("section").filter({ has: device });
  await device
    .getByRole("combobox", { name: "Holder (empty on return)", exact: true })
    .selectOption(people.employee.id);
  await device.getByRole("button", { name: "Save event", exact: true }).click();
  await expect(
    equipmentPanel.getByText(/Synthetic employee · assigned/),
  ).toBeVisible();
  await device
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("return");
  await device
    .getByRole("combobox", { name: "Holder (empty on return)", exact: true })
    .selectOption("");
  await device.getByRole("button", { name: "Save event", exact: true }).click();
  await expect(equipmentPanel.getByText(/No holder · available/)).toBeVisible();
  await equipmentPanel
    .getByRole("button", { name: "History and cutoff", exact: true })
    .click();
  await expect(page.getByText(/· return ·/)).toBeVisible();
  // One failed quality step creates one linked Work corrective task.
  await page.goto(`/p/${projectId}/work/quality`);
  const check = page.getByRole("form", { name: "check", exact: true }).first();
  await check.locator("[name=packaging_pass]").selectOption("false");
  await check
    .locator("[name=packaging_evidence]")
    .fill("Synthetic box is torn.");
  await check
    .locator("[name=packaging_cause]")
    .fill("Synthetic transport damage.");
  await check
    .locator("[name=packaging_action]")
    .fill("Replace synthetic packaging");
  await check
    .locator("[name=function_evidence]")
    .fill("Synthetic function passed.");
  await check.locator("[name=assignee]").selectOption(people.owner.id);
  await check.locator("[name=due]").fill("2026-12-15");
  await check.getByRole("checkbox").check();
  await check
    .getByRole("button", { name: "Complete inspection", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Open Work action", exact: true }),
  ).toHaveCount(1);
  const exportLink = page
    .getByRole("link", { name: "Download audit export", exact: true })
    .first();
  expect(
    (await page.request.get((await exportLink.getAttribute("href"))!)).status(),
  ).toBe(200);
  // Populated views in the real shell, including the mobile breakpoint.
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: width > 1000 ? 1200 : 900 });
    for (const [path, title] of [
      ["inventory", "Inventory"],
      ["sales", "Sales"],
      ["contracts", "Contracts and managed licenses"],
      ["work/personnel", "Attendance"],
      ["work/equipment", "Equipment"],
      ["work/quality", "Quality"],
    ]) {
      await page.goto(`/p/${projectId}/${path}`);
      await expect(
        page.getByRole("heading", { name: title, exact: true }),
      ).toBeVisible();
      const overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(overflow.scroll, `${path} @ ${width}`).toBeLessThanOrEqual(
        overflow.client + 1,
      );
      await page.screenshot({
        path: testInfo.outputPath(`${path.replace("/", "-")}-${width}.png`),
        fullPage: true,
        animations: "disabled",
      });
    }
  }
  expect(failures).toEqual([]);
});
