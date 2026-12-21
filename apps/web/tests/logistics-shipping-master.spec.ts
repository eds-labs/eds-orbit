import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP04_08C !== "1" || !existsSync(SEED),
  "needs the isolated AP04.08c browser fixture",
);

test("maintains two shipping accounts and records a managed handover with required tracking", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const shipping = api + "/finance/shipping";
  const sales = api + "/finance/sales";
  const master = shipping + "/master";
  const headers = { origin: new URL(page.url()).origin };
  const id = randomUUID().slice(0, 8).toUpperCase();
  const address = {
    street: "11 Synthetic Way",
    postalCode: "10115",
    city: "Berlin",
  };
  const recipient = "Synthetic recipient " + id;

  async function book<T>(path: string, data: unknown): Promise<T> {
    const response = await page.request.post(path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  }
  async function read<T>(path: string): Promise<T> {
    const response = await page.request.get(path);
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  }

  await page.goto(`/p/${projectId}/logistics?view=carriers`);
  await page
    .getByRole("button", { name: "Create record", exact: true })
    .click();
  const editor = page.getByRole("form", { name: "Edit shipping settings" });
  await editor.getByLabel("Code", { exact: true }).fill("TEST-CARRIER-" + id);
  await editor
    .getByLabel("Name", { exact: true })
    .fill("Synthetic carrier " + id);
  await editor.getByRole("button", { name: "Save shipping settings" }).click();
  await expect(
    page.getByText(`TEST-CARRIER-${id} · Synthetic carrier ${id}`, {
      exact: true,
    }),
  ).toBeVisible();
  const { items: carriers } = await read<{
    items: Array<{ id: string; code: string }>;
  }>(master + "/carriers");
  const carrier = carriers.find(({ code }) => code === "TEST-CARRIER-" + id)!;

  await page
    .getByRole("button", { name: "Shipping accounts", exact: true })
    .click();
  for (const index of [1, 2]) {
    const code = `ACCOUNT-${index}-${id}`;
    await page
      .getByRole("button", { name: "Create record", exact: true })
      .click();
    await editor.getByLabel("Code", { exact: true }).fill(code);
    await editor
      .getByLabel("Name", { exact: true })
      .fill("Synthetic account " + index);
    await editor
      .getByRole("combobox", { name: "Shipping carrier", exact: true })
      .selectOption(carrier.id);
    await editor
      .getByLabel("Customer number", { exact: true })
      .fill("LOCAL-" + index);
    await editor
      .getByLabel("Product codes, comma separated", { exact: true })
      .fill(`SERVICE-${index}`);
    await editor
      .getByRole("combobox", { name: "Tracking available", exact: true })
      .selectOption("true");
    await editor
      .getByRole("button", { name: "Save shipping settings" })
      .click();
    await expect(
      page.getByText(
        `${code} · Synthetic account ${index} · Manual / external`,
        { exact: true },
      ),
    ).toBeVisible();
  }
  const { items: accounts } = await read<{
    items: Array<{ id: string; code: string; customerNumber: string }>;
  }>(master + "/accounts");
  const account = accounts.find(({ code }) => code === "ACCOUNT-1-" + id)!;
  expect(
    accounts.find(({ code }) => code === "ACCOUNT-2-" + id)?.customerNumber,
  ).toBe("LOCAL-2");

  const sender = await book<{ id: string }>(master + "/senders", {
    code: "SENDER-" + id,
    name: "Berlin site",
    address: { name: "Synthetic Sender", ...address, country: "DE" },
  });
  await page.goto(`/p/${projectId}/logistics?view=methods`);
  await page
    .getByRole("button", { name: "Create record", exact: true })
    .click();
  const methodCode = "METHOD-" + id;
  const methodName = "Synthetic manual " + id;
  await editor.getByLabel("Code", { exact: true }).fill(methodCode);
  await editor.getByLabel("Name", { exact: true }).fill(methodName);
  await editor
    .getByRole("combobox", { name: "Sender profile", exact: true })
    .selectOption(sender.id);
  await editor.getByLabel("Base amount", { exact: true }).fill("5");
  await editor.getByLabel("Currency", { exact: true }).fill("EUR");
  await editor
    .getByLabel("Estimated transit (days)", { exact: true })
    .fill("5");
  const save = editor.getByRole("button", { name: "Save shipping settings" });
  await save.click();
  await expect(editor.getByRole("alert")).toContainText(
    "require a shipping account and one of its product codes",
  );
  await expect(editor.getByLabel("Code", { exact: true })).toHaveValue(
    methodCode,
  );

  await page
    .getByRole("combobox", { name: "Shipping account", exact: true })
    .selectOption(account.id);
  const product = editor.getByRole("combobox", {
    name: "Account product code",
    exact: true,
  });
  await product.selectOption("SERVICE-1");
  await editor
    .getByRole("combobox", { name: "Tracking required", exact: true })
    .selectOption("true");
  const labelFormat = editor.getByRole("combobox", {
    name: "Label format",
    exact: true,
  });
  await labelFormat.selectOption("pdf");
  await save.click();
  await expect(editor.getByRole("alert")).toContainText(
    "conflicts with this change",
  );
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(
    methodName,
  );
  await expect(editor.getByLabel("Base amount", { exact: true })).toHaveValue(
    "5",
  );
  await expect(product).toHaveValue("SERVICE-1");

  await labelFormat.selectOption("");
  await save.click();
  await expect(
    page.getByText(`${methodCode} · ${methodName} · Standard`, { exact: true }),
  ).toBeVisible();
  const { items: methods } = await read<{
    items: Array<{ id: string; code: string }>;
  }>(master + "/methods");
  const method = methods.find(({ code }) => code === methodCode)!;
  const item = await book<{ id: string }>(sales + "/items", {
    sku: "METHOD-" + id,
    variant: "Standard",
    location: "Synthetic dispatch",
    unit: "piece",
  });
  await book(`${sales}/items/${item.id}/movements`, {
    externalKey: randomUUID(),
    kind: "receipt",
    delta: 1,
    reason: "Synthetic receipt",
  });
  const customer = await book<{ id: string }>(api + "/sales/customers", {
    partnerName: recipient,
  });
  const draft = await book<{ id: string; version: number }>(
    sales + "/order-drafts",
    {
      id: randomUUID(),
      customerId: customer.id,
      currency: "EUR",
      address: { ...address, countryCode: "DE" },
      lines: [
        {
          id: randomUUID(),
          description: recipient,
          itemId: item.id,
          unit: "piece",
          quantity: 1,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    },
  );
  const orderPath = sales + "/orders/" + draft.id;
  const { approvalHash } = await read<{ approvalHash: string }>(
    orderPath + "/release-preview",
  );
  const order = await book<{ lines: [{ id: string }] }>(
    orderPath + "/release",
    { expectedVersion: draft.version, approvalHash, confirmed: true },
  );
  const lines = [{ lineId: order.lines[0].id, quantity: 1 }];
  await book(orderPath + "/reserve", { externalKey: randomUUID(), lines });
  const delivery = await book<{ id: string }>(orderPath + "/deliver", {
    externalKey: randomUUID(),
    deliveredOn: new Date().toISOString().slice(0, 10),
    lines,
  });

  await page.goto(`/p/${projectId}/logistics`);
  await page
    .getByText("Prepare shipment with a shipping method", { exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Shipping method", exact: true })
    .selectOption(method.id);
  const form = page.getByRole("form", { name: "Prepare shipment" });
  await form
    .getByRole("combobox", { name: "Delivery", exact: true })
    .selectOption(delivery.id);
  for (const [label, value] of [
    ["Recipient name", recipient],
    ["Recipient street", address.street],
    ["Recipient postal code", address.postalCode],
    ["Recipient city", address.city],
    ["Recipient country code", "DE"],
    ["Length (mm)", "240"],
    ["Width (mm)", "150"],
    ["Height (mm)", "110"],
    ["Weight (g)", "500"],
  ]) {
    await form.getByLabel(label, { exact: true }).fill(value!);
  }
  await form.getByRole("button", { name: "Save shipment" }).click();
  await page
    .getByText("Shipping method and handover", { exact: true })
    .last()
    .click();
  const handover = page.getByRole("form", { name: "Confirm handover" });
  await expect(
    handover.getByLabel("Tracking number", { exact: true }),
  ).toHaveAttribute("required", "");
  await handover
    .getByLabel("Tracking number", { exact: true })
    .fill("TRACK-" + id);
  await handover.getByRole("checkbox").check();
  await handover.getByRole("button", { name: "Confirm dispatch" }).click();
  await expect(
    page.getByText("Tracking number: TRACK-" + id, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Dispatched manually", { exact: false }),
  ).toBeVisible();
});
