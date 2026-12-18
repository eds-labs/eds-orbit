import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 Purchasing fixtures",
);

test("edits supplier profile fields across quick and full views and maintains supplier groups", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8);
  const api = `/api/projects/${projectId}/purchasing`;
  const supplierName = `AP02 Synthetic Profile ${id}`;
  const groupName = `A AP02 Supplier Group ${id}`;
  const archivedName = `A AP02 Archived Group ${id}`;
  const groupCode = `AP02-${id.toUpperCase()}`;
  const website = "https://supplier-profile.example.invalid/terms";

  await signIn(page);
  const origin = new URL(page.url()).origin;
  const created = await page.request.post(`${api}/suppliers`, {
    headers: { origin },
    data: { partnerName: supplierName },
  });
  expect(created.status(), await created.text()).toBe(200);
  const supplier = (await created.json()) as {
    id: string;
    defaultPurchaseCurrency: string | null;
  };
  expect(supplier.defaultPurchaseCurrency).toBeNull();
  const supplierPath = `${api}/suppliers/${supplier.id}`;
  await page.goto(`/p/${projectId}/purchasing`);

  const groups = page.getByRole("navigation", { name: "Supplier groups" });
  await groups.getByRole("button", { name: "Create group" }).click();
  const createGroup = page.getByRole("dialog", {
    name: "Create supplier group",
  });
  await createGroup
    .getByRole("textbox", { name: "Group code" })
    .fill(groupCode);
  await createGroup
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(groupName);
  const groupWrite = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `${api}/supplier-groups`,
  );
  await createGroup.getByRole("button", { name: "Save", exact: true }).click();
  const createdGroup = await groupWrite;
  expect(createdGroup.status(), await createdGroup.text()).toBe(200);
  const group = (await createdGroup.json()) as { id: string; code: string };
  expect(group.code).toBe(groupCode);
  await expect(createGroup).toBeHidden();

  await page
    .getByRole("textbox", { name: "Find suppliers" })
    .fill(supplierName);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const supplierRow = page.getByRole("button", {
    name: supplierName,
    exact: true,
  });
  await supplierRow.click();

  await page.setViewportSize({ width: 390, height: 900 });
  const customerNumber = page.getByRole("textbox", {
    name: "Your customer number with the supplier",
  });
  const legalForm = page.getByRole("textbox", { name: "Supplier legal form" });
  const websiteInput = page.getByRole("textbox", { name: "Supplier website" });
  const leadTime = page.getByRole("textbox", {
    name: "Standard lead time (calendar days)",
  });
  const defaultCurrency = page.getByRole("combobox", {
    name: "Default purchase currency",
    exact: true,
  });
  await expect(defaultCurrency).toHaveValue("");
  await defaultCurrency.selectOption("CHF");
  await expect(leadTime).toHaveValue("");
  await leadTime.fill("0");
  await customerNumber.fill("000714");
  await legalForm.fill("GmbH");
  await websiteInput.fill("ftp://supplier-profile.example.invalid");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(
    page.getByText("Enter an HTTP or HTTPS address without credentials."),
  ).toBeVisible();
  await expect(customerNumber).toHaveValue("000714");
  await expect(defaultCurrency).toHaveValue("CHF");
  await websiteInput.fill(website);

  await page.getByRole("button", { name: "Open full view" }).click();
  await expect(page.getByRole("heading", { name: supplierName })).toBeFocused();
  await expect(customerNumber).toHaveValue("000714");
  await expect(legalForm).toHaveValue("GmbH");
  await expect(websiteInput).toHaveValue(website);
  await expect(leadTime).toHaveValue("0");
  await expect(defaultCurrency).toHaveValue("CHF");
  await save.click();
  await expect(page.getByText("Supplier saved.")).toBeVisible();
  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(legalForm).toBeVisible();
    await expect(websiteInput).toHaveValue(website);
    await expect(defaultCurrency).toHaveValue("CHF");
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth <= clientWidth;
      }),
    ).toBe(true);
    if (width === 390) {
      await page.screenshot({
        path: testInfo.outputPath("ap02-supplier-profile-390.png"),
      });
      await defaultCurrency.scrollIntoViewIfNeeded();
      await expect(defaultCurrency).toBeInViewport();
      await page.screenshot({
        path: testInfo.outputPath("ap02-supplier-currency-profile-390.png"),
      });
    }
  }
  await page.getByRole("button", { name: "Group", exact: true }).click();
  const groupPicker = page.getByRole("combobox", { name: "Supplier group" });
  await groupPicker.selectOption(group.id);
  const groupUpdate = page.waitForRequest(
    (request) =>
      request.method() === "PATCH" &&
      new URL(request.url()).pathname === supplierPath,
  );
  await save.click();
  expect((await groupUpdate).postDataJSON()).not.toHaveProperty(
    "defaultPurchaseCurrency",
  );
  await expect(page.getByText("Supplier saved.")).toBeVisible();

  await page.getByRole("button", { name: "Back to suppliers" }).click();
  await expect(supplierRow).toBeFocused();
  await groups.getByRole("button", { name: groupName, exact: true }).click();
  await expect(supplierRow).toBeVisible();
  await groups.getByRole("button", { name: "Edit group" }).click();
  const editGroup = page.getByRole("dialog", { name: "Edit group" });
  const code = editGroup.getByRole("textbox", { name: "Group code" });
  await expect(code).toHaveValue(groupCode);
  await expect(code).toHaveAttribute("readonly", "");
  await editGroup
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(archivedName);
  await editGroup.getByRole("checkbox", { name: "Active" }).uncheck();
  await editGroup.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editGroup).toBeHidden();
  await expect(
    groups.getByRole("button", { name: `${archivedName} · archived` }),
  ).toBeVisible();
  await expect(supplierRow).toBeVisible();

  const stored = await page.request.get(supplierPath);
  expect(stored.status(), await stored.text()).toBe(200);
  const savedProfile = await stored.json();
  expect(savedProfile).toMatchObject({
    legalForm: "GmbH",
    website,
    ownCustomerNumber: "000714",
    defaultLeadTimeDays: 0,
    defaultPurchaseCurrency: "CHF",
    groupId: group.id,
    groupName: archivedName,
  });

  await page.goto(`/p/${projectId}/purchasing?supplier=${supplier.id}`);
  await page.getByRole("button", { name: "DE", exact: true }).click();
  const germanCurrency = page.getByRole("combobox", {
    name: "Standard-Einkaufswährung",
    exact: true,
  });
  await expect(germanCurrency).toHaveValue("CHF");
  await germanCurrency.selectOption({ label: "Nicht festgelegt" });

  const competingChange = await page.request.patch(supplierPath, {
    headers: { origin },
    data: { version: savedProfile.version, defaultPurchaseCurrency: "USD" },
  });
  expect(competingChange.status(), await competingChange.text()).toBe(200);
  const germanSave = page.getByRole("button", {
    name: "Speichern",
    exact: true,
  });
  await germanSave.click();
  await expect(
    page.getByText(/Die gespeicherte Version hat sich geändert/),
  ).toBeVisible();
  await expect(germanCurrency).toHaveValue("");
  await page
    .getByRole("button", { name: "Entwurf verwerfen", exact: true })
    .click();
  await expect(germanCurrency).toHaveValue("USD");
  await germanCurrency.selectOption({ label: "Nicht festgelegt" });
  await germanSave.click();
  await expect(page.getByText("Lieferant gespeichert.")).toBeVisible();
  const cleared = await page.request.get(supplierPath);
  expect(cleared.status(), await cleared.text()).toBe(200);
  expect(await cleared.json()).toMatchObject({ defaultPurchaseCurrency: null });
});

test("edits precise freight terms and preserves draft after shared version conflict", async ({
  page,
  playwright,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const path = `/api/projects/${projectId}/purchasing/suppliers`;
  const created = await page.request.post(path, {
    headers,
    data: { partnerName: `Synthetic freight ${randomUUID().slice(0, 8)}` },
  });
  expect(created.status()).toBe(200);
  const { id } = (await created.json()) as { id: string };
  const supplierPath = `${path}/${id}`;
  const freightPath = `${supplierPath}/freight`;
  const view = `/p/${projectId}/purchasing?supplier=${id}`;
  const readFreight = async () => {
    const response = await page.request.get(freightPath);
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    return response.json();
  };
  const openTerms = async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(view);
    await page
      .getByRole("button", { name: "Order conditions", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Freight charges", exact: true }),
    ).toBeVisible();
  };
  const empty = page.getByText("No freight charge configured", { exact: true });
  await openTerms();
  await expect(empty).toBeVisible();
  expect(await readFreight()).toEqual({ version: 1, freight: null });

  await page.setViewportSize({ width: 390, height: 900 });
  const edit = page.getByRole("button", {
    name: "Edit freight charges",
    exact: true,
  });
  await edit.focus();
  await edit.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Freight charges" });
  const net = dialog.getByRole("textbox", { name: "Freight charge (net)" });
  const freeFromNet = dialog.getByRole("textbox", {
    name: "Free freight from (net)",
  });
  const currency = dialog.getByRole("textbox", { name: "Currency code" });
  const enable = dialog.getByRole("checkbox", { name: "Set a freight charge" });
  const waive = dialog.getByRole("checkbox", {
    name: "Waive freight from a minimum order value",
  });
  const save = dialog.getByRole("button", {
    name: "Save freight charges",
    exact: true,
  });
  await enable.check();
  await waive.check();
  await net.fill("17.125001");
  await freeFromNet.fill("100.999999");
  await currency.fill("EUR");
  await page.screenshot({
    path: testInfo.outputPath("ap02-supplier-freight-profile-390.png"),
  });
  await currency.fill("ZZZ");
  await save.click();
  await expect(dialog.getByText("This currency is unsupported.")).toBeVisible();
  await expect(net).toHaveValue("17.125001");
  await expect(freeFromNet).toHaveValue("100.999999");

  const otherChange = await page.request.put(`${supplierPath}/order-minimum`, {
    headers,
    data: {
      version: 1,
      minimumOrder: { minimumNet: "30", currency: "EUR", surchargeNet: null },
    },
  });
  expect(otherChange.status()).toBe(200);
  await currency.fill("eur");
  await save.click();
  await expect(
    dialog.getByText(
      "The supplier profile changed. Load and review the current freight charges before saving.",
    ),
  ).toBeVisible();
  await expect(save).toBeDisabled();
  await dialog
    .getByRole("button", { name: "Load current freight charges", exact: true })
    .click();
  await expect(
    dialog.getByText("Currently saved freight charges"),
  ).toBeVisible();
  await expect(net).toHaveValue("17.125001");
  await expect(freeFromNet).toHaveValue("100.999999");
  await save.click();
  await expect(dialog).toBeHidden();
  const amount = page.getByText("17.125001 EUR", { exact: true });
  const threshold = page.getByText("100.999999 EUR", { exact: true });
  await expect(amount).toBeVisible();
  await expect(threshold).toBeVisible();
  await expect(page.getByText("30.000000 EUR", { exact: true })).toBeVisible();
  const saved = await readFreight();
  expect(saved).toEqual({
    version: 3,
    freight: { currency: "EUR", net: "17.125001", freeFromNet: "100.999999" },
  });
  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(amount).toBeVisible();
    await expect(threshold).toBeVisible();
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth <= clientWidth;
      }),
    ).toBe(true);
  }
  const ordinary = await (await page.request.get(supplierPath)).json();
  expect(ordinary).not.toHaveProperty("freight");
  expect(ordinary).not.toHaveProperty("freightNetMicros");
  const anonymous = await playwright.request.newContext({
    baseURL: headers.origin,
  });
  try {
    expect((await anonymous.get(freightPath)).status()).toBe(401);
  } finally {
    await anonymous.dispose();
  }

  const archived = await page.request.patch(supplierPath, {
    headers,
    data: { version: saved.version, active: false },
  });
  expect(archived.status()).toBe(200);
  await openTerms();
  await expect(amount).toBeVisible();
  await edit.click();
  await expect(net).toBeDisabled();
  await expect(save).toBeDisabled();
  await enable.uncheck();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(empty).toBeVisible();
  await expect(edit).toHaveCount(0);
  expect(await readFreight()).toEqual({ version: 5, freight: null });
});

test("edits localized supplier delivery days, preserves a stale draft and clears an archived schedule", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const path = `/api/projects/${projectId}/purchasing/suppliers`;
  const created = await page.request.post(path, {
    headers,
    data: {
      partnerName: `Synthetic delivery days ${randomUUID().slice(0, 8)}`,
    },
  });
  expect(created.status()).toBe(200);
  const { id } = (await created.json()) as { id: string };
  const supplierPath = `${path}/${id}`;
  const deliveryDaysPath = `${supplierPath}/delivery-days`;
  const view = `/p/${projectId}/purchasing?supplier=${id}`;

  async function readDays() {
    const response = await page.request.get(deliveryDaysPath);
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    return response.json();
  }

  async function openTerms() {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(view);
    await page
      .getByRole("button", { name: "Order conditions", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Delivery days", exact: true }),
    ).toBeVisible();
  }

  const empty = page.getByText("No delivery days configured", { exact: true });
  const edit = page.getByRole("button", {
    name: "Edit delivery days",
    exact: true,
  });
  const dialog = page.getByRole("dialog", { name: "Delivery days" });
  const enable = dialog.getByRole("checkbox", { name: "Set delivery days" });
  const monday = dialog.getByRole("checkbox", { name: "Monday", exact: true });
  const sunday = dialog.getByRole("checkbox", { name: "Sunday", exact: true });
  const save = dialog.getByRole("button", {
    name: "Save delivery days",
    exact: true,
  });

  await openTerms();
  await expect(empty).toBeVisible();
  const initial = await readDays();
  expect(initial.deliveryWeekdays).toBeNull();

  await page.setViewportSize({ width: 390, height: 900 });
  await edit.focus();
  await edit.press("Enter");
  await enable.check();
  await save.click();
  await expect(
    dialog.getByText("Select at least one delivery day."),
  ).toBeVisible();
  await sunday.check();
  await monday.check();

  const competingChange = await page.request.put(deliveryDaysPath, {
    headers,
    data: { version: initial.version, deliveryWeekdays: [3] },
  });
  expect(competingChange.status()).toBe(200);
  await save.click();
  await expect(
    dialog.getByText(
      "The supplier profile changed. Load and review the current delivery days before saving.",
    ),
  ).toBeVisible();
  await expect(save).toBeDisabled();
  await dialog
    .getByRole("button", { name: "Load current delivery days" })
    .click();
  await expect(
    dialog.getByRole("heading", { name: "Currently saved delivery days" }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("paragraph").filter({ hasText: /^Wednesday$/ }),
  ).toBeVisible();
  await expect(monday).toBeChecked();
  await expect(sunday).toBeChecked();
  await save.click();
  await expect(dialog).toBeHidden();
  const summary = page.getByText("Monday and Sunday", { exact: true });
  await expect(summary).toBeVisible();
  const saved = await readDays();
  expect(saved).toEqual({
    version: initial.version + 2,
    deliveryWeekdays: [1, 7],
  });

  await edit.click();
  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(monday).toBeChecked();
    await expect(sunday).toBeChecked();
    await expect(save).toBeInViewport();
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth <= clientWidth;
      }),
    ).toBe(true);
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath(
          "ap02-supplier-delivery-days-profile-390.png",
        ),
      });
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await expect(
    page.getByText("Montag und Sonntag", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Liefertage bearbeiten" }).click();
  const germanDialog = page.getByRole("dialog", { name: "Liefertage" });
  await expect(
    germanDialog.getByRole("checkbox", { name: "Montag", exact: true }),
  ).toBeChecked();
  await expect(
    germanDialog.getByRole("checkbox", { name: "Sonntag", exact: true }),
  ).toBeChecked();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "EN", exact: true }).click();

  const archived = await page.request.patch(supplierPath, {
    headers,
    data: { version: saved.version, active: false },
  });
  expect(archived.status()).toBe(200);
  await openTerms();
  await expect(summary).toBeVisible();
  await edit.click();
  await expect(monday).toBeDisabled();
  await expect(save).toBeDisabled();
  await enable.uncheck();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(empty).toBeVisible();
  await expect(edit).toHaveCount(0);
  expect(await readDays()).toEqual({
    version: saved.version + 2,
    deliveryWeekdays: null,
  });
});

test("stores the supplier default payment term and clears it when Finance is unavailable", async ({
  page,
  playwright,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8).toUpperCase();
  const api = `/api/projects/${projectId}`;
  const purchasing = `${api}/purchasing`;
  const project = `/p/${projectId}`;
  const supplierName = `AP02 Supplier Payment Term ${id}`;
  const termName = `AP02 Supplier Net 30 ${id}`;
  const termCode = `P-NET30-${id}`;
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const created = await page.request.post(`${purchasing}/suppliers`, {
    headers,
    data: { partnerName: supplierName },
  });
  expect(created.status(), await created.text()).toBe(200);
  const supplier = (await created.json()) as {
    id: string;
    defaultPaymentTermId: string | null;
  };
  expect(supplier.defaultPaymentTermId).toBeNull();
  const supplierPath = `${purchasing}/suppliers/${supplier.id}`;
  const optionsPath = `${supplierPath}/payment-term-options`;
  const term = await page.request.post(`${api}/finance/payment-conditions`, {
    headers,
    data: {
      kind: "term",
      code: termCode,
      name: termName,
      validFrom: null,
      validUntil: null,
      dueDays: 30,
      discount: { days: 10, basisPoints: 150 },
    },
  });
  expect(term.status(), await term.text()).toBe(200);
  const { id: termId } = (await term.json()) as { id: string };

  const anonymous = await playwright.request.newContext({
    baseURL: headers.origin,
  });
  try {
    expect((await anonymous.get(optionsPath)).status()).toBe(401);
  } finally {
    await anonymous.dispose();
  }

  await page.goto(`${project}/purchasing`);
  await page
    .getByRole("textbox", { name: "Find suppliers" })
    .fill(supplierName);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name: supplierName, exact: true }).click();
  const choice = page.getByRole("combobox", {
    name: "Default payment term",
    exact: true,
  });
  await expect(choice).toHaveValue("");
  await choice.selectOption({ label: `${termName} (${termCode})` });
  await page.getByRole("button", { name: "Open full view" }).click();
  await expect(page.getByRole("heading", { name: supplierName })).toBeFocused();
  await expect(choice).toHaveValue(termId);
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(page.getByText("Supplier saved.")).toBeVisible();
  expect(await (await page.request.get(supplierPath)).json()).toMatchObject({
    defaultPaymentTermId: termId,
  });
  const options = await page.request.get(optionsPath);
  expect(options.status(), await options.text()).toBe(200);
  expect(options.headers()["cache-control"]).toContain("no-store");
  expect(await options.json()).toMatchObject({
    defaultPaymentTermId: termId,
    payment: { current: { id: termId, name: termName, code: termCode } },
  });
  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(choice).toHaveValue(termId);
    await choice.scrollIntoViewIfNeeded();
    await expect(choice).toBeInViewport();
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth <= clientWidth;
      }),
    ).toBe(true);
    if (width === 390) {
      await choice.evaluate((select) =>
        select.scrollIntoView({ block: "center" }),
      );
      await expect(choice).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: testInfo.outputPath("ap02-supplier-payment-term-profile-390.png"),
      });
    }
  }

  const financeToggle = `${api}/modules/finance`;
  const disableFinance = await page.request.put(financeToggle, {
    headers,
    data: { enabled: false },
  });
  expect(disableFinance.status(), await disableFinance.text()).toBe(200);
  try {
    await page.reload();
    await expect(
      choice.getByRole("option", {
        name: "Saved payment term · Unavailable in Finance",
        exact: true,
      }),
    ).toHaveAttribute("disabled", "");
    await expect(choice).toHaveValue(termId);
    await page
      .getByRole("textbox", { name: "Supplier website" })
      .fill("https://supplier-payment-term.example.invalid");
    const saveWebsite = page.waitForRequest(
      (request) =>
        request.method() === "PATCH" &&
        new URL(request.url()).pathname === supplierPath,
    );
    await save.click();
    expect((await saveWebsite).postDataJSON()).not.toHaveProperty(
      "defaultPaymentTermId",
    );
    await expect(page.getByText("Supplier saved.")).toBeVisible();
    await expect(choice).toHaveValue(termId);

    await page.getByRole("button", { name: "DE", exact: true }).click();
    const germanChoice = page.getByRole("combobox", {
      name: "Standard-Zahlungsziel",
      exact: true,
    });
    await expect(germanChoice).toHaveValue(termId);
    await germanChoice.selectOption({ label: "Nicht festgelegt" });
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(page.getByText("Lieferant gespeichert.")).toBeVisible();
    const cleared = await page.request.get(supplierPath);
    expect(cleared.status(), await cleared.text()).toBe(200);
    expect(await cleared.json()).toMatchObject({ defaultPaymentTermId: null });
  } finally {
    const enableFinance = await page.request.put(financeToggle, {
      headers,
      data: { enabled: true },
    });
    expect(enableFinance.status(), await enableFinance.text()).toBe(200);
  }
});

test("stores the supplier default payment method independently of the payment term", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const id = randomUUID().slice(0, 8).toUpperCase();
  const api = `/api/projects/${projectId}`;
  const purchasing = `${api}/purchasing`;
  const supplierName = `AP02 Supplier Payment Method ${id}`;
  const methodName = `AP02 Supplier Transfer ${id}`;
  const methodCode = `P-TRANSFER-${id}`;
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const conditions = `${api}/finance/payment-conditions`;
  const term = await page.request.post(conditions, {
    headers,
    data: {
      kind: "term",
      code: `P-NET45-${id}`,
      name: `AP02 Supplier Net 45 ${id}`,
      validFrom: null,
      validUntil: null,
      dueDays: 45,
      discount: null,
    },
  });
  expect(term.status(), await term.text()).toBe(200);
  const { id: termId } = (await term.json()) as { id: string };
  const method = await page.request.post(conditions, {
    headers,
    data: {
      kind: "method",
      code: methodCode,
      name: methodName,
      validFrom: null,
      validUntil: null,
    },
  });
  expect(method.status(), await method.text()).toBe(200);
  const { id: methodId } = (await method.json()) as { id: string };
  const created = await page.request.post(`${purchasing}/suppliers`, {
    headers,
    data: { partnerName: supplierName, defaultPaymentTermId: termId },
  });
  expect(created.status(), await created.text()).toBe(200);
  const supplier = (await created.json()) as { id: string };
  const supplierPath = `${purchasing}/suppliers/${supplier.id}`;

  await page.goto(`/p/${projectId}/purchasing`);
  await page
    .getByRole("textbox", { name: "Find suppliers" })
    .fill(supplierName);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name: supplierName, exact: true }).click();
  const choice = page.getByRole("combobox", {
    name: "Default payment method",
    exact: true,
  });
  const termChoice = page.getByRole("combobox", {
    name: "Default payment term",
    exact: true,
  });
  await expect(choice).toHaveValue("");
  await expect(termChoice).toHaveValue(termId);
  await expect(choice.locator(`option[value="${termId}"]`)).toHaveCount(0);
  await choice.selectOption({ label: `${methodName} (${methodCode})` });
  await page.getByRole("button", { name: "Open full view" }).click();
  await expect(page.getByRole("heading", { name: supplierName })).toBeFocused();
  await expect(choice).toHaveValue(methodId);
  await expect(termChoice).toHaveValue(termId);
  const savedMethod = page.waitForRequest(
    (request) =>
      request.method() === "PATCH" &&
      new URL(request.url()).pathname === supplierPath,
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const methodPatch = (await savedMethod).postDataJSON();
  expect(methodPatch).toMatchObject({ defaultPaymentMethodId: methodId });
  expect(methodPatch).not.toHaveProperty("defaultPaymentTermId");
  await expect(page.getByText("Supplier saved.")).toBeVisible();

  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(choice).toHaveValue(methodId);
    await choice.evaluate((select) =>
      select.scrollIntoView({ block: "center" }),
    );
    await expect(choice).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        return scrollWidth <= clientWidth;
      }),
    ).toBe(true);
    if (width === 390) {
      await page.screenshot({
        path: testInfo.outputPath(
          "ap02-supplier-payment-method-profile-390.png",
        ),
      });
    }
  }

  const financeToggle = `${api}/modules/finance`;
  const disableFinance = await page.request.put(financeToggle, {
    headers,
    data: { enabled: false },
  });
  expect(disableFinance.status(), await disableFinance.text()).toBe(200);
  try {
    await page.reload();
    await expect(
      choice.getByRole("option", {
        name: "Saved payment method · Unavailable in Finance",
        exact: true,
      }),
    ).toHaveAttribute("disabled", "");
    await expect(choice).toHaveValue(methodId);

    await page.getByRole("button", { name: "DE", exact: true }).click();
    const germanChoice = page.getByRole("combobox", {
      name: "Standard-Zahlungsart",
      exact: true,
    });
    await expect(germanChoice).toHaveValue(methodId);
    await germanChoice.selectOption({ label: "Nicht festgelegt" });
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(page.getByText("Lieferant gespeichert.")).toBeVisible();
    const cleared = await page.request.get(supplierPath);
    expect(cleared.status(), await cleared.text()).toBe(200);
    expect(await cleared.json()).toMatchObject({
      defaultPaymentMethodId: null,
      defaultPaymentTermId: termId,
    });
  } finally {
    const enableFinance = await page.request.put(financeToggle, {
      headers,
      data: { enabled: true },
    });
    expect(enableFinance.status(), await enableFinance.text()).toBe(200);
  }
});
