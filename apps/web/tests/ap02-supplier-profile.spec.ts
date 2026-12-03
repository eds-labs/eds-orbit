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
