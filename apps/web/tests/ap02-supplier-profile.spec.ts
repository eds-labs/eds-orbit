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
  const supplier = (await created.json()) as { id: string };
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
  await websiteInput.fill(website);

  await page.getByRole("button", { name: "Open full view" }).click();
  await expect(page.getByRole("heading", { name: supplierName })).toBeFocused();
  await expect(customerNumber).toHaveValue("000714");
  await expect(legalForm).toHaveValue("GmbH");
  await expect(websiteInput).toHaveValue(website);
  await expect(leadTime).toHaveValue("0");
  await save.click();
  await expect(page.getByText("Supplier saved.")).toBeVisible();
  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(legalForm).toBeVisible();
    await expect(websiteInput).toHaveValue(website);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("ap02-supplier-profile-390.png"),
      });
  }
  await page.getByRole("button", { name: "Group", exact: true }).click();
  const groupPicker = page.getByRole("combobox", { name: "Supplier group" });
  await groupPicker.selectOption(group.id);
  await save.click();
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

  const stored = await page.request.get(`${api}/suppliers/${supplier.id}`);
  expect(stored.status(), await stored.text()).toBe(200);
  expect(await stored.json()).toMatchObject({
    legalForm: "GmbH",
    website,
    ownCustomerNumber: "000714",
    defaultLeadTimeDays: 0,
    groupId: group.id,
    groupName: archivedName,
  });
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
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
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
