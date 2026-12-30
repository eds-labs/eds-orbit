import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP04_09 !== "1" || !existsSync(SEED),
  "needs the isolated AP04.09 browser fixture",
);

test("applies a scoped tariff and retains the accepted decision on a shipment", async ({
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

  const carrier = await book<{ id: string }>(master + "/carriers", {
    code: "TARIFF-CARRIER-" + id,
    name: "Synthetic carrier",
    logoFileId: null,
    trackingUrlTemplate: null,
  });
  const account = await book<{ id: string }>(master + "/accounts", {
    code: "TARIFF-ACCOUNT-" + id,
    name: "Synthetic account",
    carrierId: carrier.id,
    environment: "manual",
    customerNumber: null,
    contractReference: null,
    connectionId: null,
    productCodes: ["STANDARD"],
    capabilities: { tracking: false, pdfLabel: false, insurance: false },
  });
  const sender = await book<{ id: string }>(master + "/senders", {
    code: "SENDER-" + id,
    name: "Berlin site",
    address: { name: "Synthetic Sender", ...address, country: "DE" },
  });
  const method = await book<{ id: string; name: string; version: number }>(
    master + "/methods",
    {
      code: "METHOD-" + id,
      name: "Synthetic manual " + id,
      type: "standard",
      accountId: account.id,
      senderProfileId: sender.id,
      productCode: "STANDARD",
      baseAmount: "9",
      baseCurrency: "EUR",
      taxClassId: null,
      transitDays: null,
      insuranceText: null,
      trackingRequired: false,
      mailEnabled: false,
      labelFormat: null,
      defaultPackagingId: null,
    },
  );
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

  const rulesPage = `/p/${projectId}/logistics?view=rules`;
  const shipmentsPage = `/p/${projectId}/logistics?view=shipments`;
  await page.goto(rulesPage);
  await page.getByRole("button", { name: "Shipping zones", exact: true }).click();
  await page.getByRole("button", { name: "Create zone", exact: true }).click();
  const zone = page.getByRole("form", { name: "Edit shipping zone" });
  await zone.getByLabel("Code", { exact: true }).fill("DE-" + id);
  await zone.getByLabel("Name", { exact: true }).fill("Germany " + id);
  await zone
    .getByLabel("Country codes, comma separated", { exact: true })
    .fill("DE");
  await zone.getByRole("button", { name: "Save zone" }).click();
  await expect(
    page.getByRole("button", { name: `DE-${id} · Germany ${id} · v1` }),
  ).toBeVisible();
  const { items: zones } = await read<{
    items: Array<{ code: string; id: string }>;
  }>(shipping + "/tariffs/zones");
  const zoneId = zones.find((item) => item.code === "DE-" + id)!.id;

  await page.getByRole("button", { name: "Tariff rules", exact: true }).click();
  await page.getByRole("button", { name: "Create rule", exact: true }).click();
  const rule = page.getByRole("form", { name: "Edit tariff rule" });
  await rule.getByLabel("Code", { exact: true }).fill("REGIONAL-" + id);
  await rule.getByLabel("Name", { exact: true }).fill("Regional tariff");
  await rule
    .getByRole("combobox", { name: "Shipping method", exact: true })
    .selectOption(method.id);
  await rule
    .getByRole("combobox", { name: "Shipping zone", exact: true })
    .selectOption(zoneId);
  await rule.getByLabel("Priority", { exact: true }).fill("10");
  await rule
    .getByRole("combobox", { name: "Rate", exact: true })
    .selectOption("fixed");
  await rule.getByLabel("Fixed price amount", { exact: true }).fill("2.50");
  await rule.getByRole("combobox", { name: "Rate currency", exact: true }).selectOption("EUR");
  await rule.getByText("Optional rule conditions", { exact: true }).click();
  await rule.getByLabel("Postal code country", { exact: true }).fill("DE");
  await rule
    .getByRole("combobox", { name: "Postal code match", exact: true })
    .selectOption("prefix");
  await rule.getByLabel("Postal code or prefix", { exact: true }).fill("10");
  await rule.getByRole("button", { name: "Save rule" }).click();
  await expect(
    page.getByRole("button", {
      name: "REGIONAL-" + id + " · Regional tariff · v1",
    }),
  ).toBeVisible();

  await page.getByText("Shipping cost simulator", { exact: true }).click();
  const simulator = page.getByRole("form", { name: "Simulate shipping costs" });
  await simulator.getByRole("combobox", { name: "Shipping method", exact: true }).selectOption(method.id);
  await simulator.getByLabel("Postal code", { exact: true }).fill("10115");
  await simulator.getByRole("combobox", { name: "Currency", exact: true }).selectOption("EUR");
  await simulator.getByRole("combobox", { name: "Dangerous goods", exact: true }).selectOption("no");
  await simulator.getByLabel("Valuation date", { exact: true }).fill(
    new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
  );
  await simulator.getByRole("button", { name: "Calculate", exact: true }).click();
  const simulation = page.getByRole("region", { name: "Calculation result" });
  await expect(simulation.getByText(/^Calculated · 2[.]50? EUR · net$/)).toBeVisible();

  await page.goto(shipmentsPage);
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

  await form.getByRole("button", { name: "Preview tariff" }).click();
  const preview = form.getByRole("region", { name: "Tariff preview" });
  await expect(
    preview.getByText("Tariff rule applied.", { exact: false }),
  ).toBeVisible();
  await expect(preview.getByText(/Rate · 2[.]5(?:0)? EUR/)).toBeVisible();
  await form.getByRole("button", { name: "Save shipment" }).click();
  await page
    .getByText("Shipping method and handover", { exact: true })
    .last()
    .click();
  const retained = page.getByRole("region", { name: "Saved tariff decision" });
  await expect(retained.getByText(/Rate · 2[.]5(?:0)? EUR/)).toBeVisible();

  await page.goto(rulesPage);
  await page
    .getByRole("button", { name: "REGIONAL-" + id + " · Regional tariff · v1" })
    .press("Enter");
  await expect(rule).toBeVisible();
  await rule.getByLabel("Fixed price amount", { exact: true }).fill("8.50");
  await rule.getByRole("button", { name: "Save rule" }).click();
  await expect(
    page.getByRole("button", {
      name: "REGIONAL-" + id + " · Regional tariff · v2",
    }),
  ).toBeVisible();

  await page.goto(shipmentsPage);
  await page
    .getByText("Shipping method and handover", { exact: true })
    .last()
    .click();
  await expect(retained.getByText(/Rate · 2[.]5(?:0)? EUR/)).toBeVisible();
  await expect(retained.getByText("Rule version · 1")).toBeVisible();

  const pricesPage = `/p/${projectId}/logistics?view=prices`;
  const name = `Parcel profile ${id}`;
  await page.goto(pricesPage);
  await page.getByRole("button", { name: "Create profile", exact: true }).press("Enter");
  const create = page.getByRole("form", { name: "Create shipping cost profile" });
  await create.getByLabel("Code", { exact: true }).fill("PROFILE-" + id);
  await create.getByLabel("Name", { exact: true }).fill(name);
  await create.getByRole("button", { name: "Save profile", exact: true }).click();
  await page.getByRole("button", { name: "Create rule", exact: true }).click();
  const profileRule = page.getByRole("form", { name: "Create rule", exact: true });
  await profileRule.getByLabel("Code", { exact: true }).fill("PARCEL");
  await profileRule.getByLabel("Name", { exact: true }).fill("Parcel price");
  await profileRule.getByRole("combobox", { name: /Effect/ }).selectOption("per_package");
  await profileRule.getByLabel("Amount", { exact: true }).fill("4.25");
  await profileRule.getByRole("combobox", { name: /^Currency/ }).selectOption("EUR");
  await profileRule.getByRole("button", { name: "Save rule", exact: true }).click();
  await expect(page.getByRole("button", { name: "Parcel price", exact: true })).toBeVisible();

  const publish = page.getByRole("form", { name: "Publish profile", exact: true });
  await publish.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Published revisions" })).toBeVisible();
  const assign = page.getByRole("form", { name: "Assign shipping method", exact: true });
  await assign.getByRole("combobox", { name: /^Shipping method/ }).selectOption(method.id);
  await assign.getByRole("button", { name: "Save assignment", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove assignment", exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: `Edit profile · ${name}`, exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: "Parcel price", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Published revisions" })).toBeVisible();
  if (process.env.ORBIT_STUDIO_TABLES === "true") {
    await expect(page.locator('[data-studio-table="logistics.shipping.profiles"]')).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit layout", exact: true })).toBeVisible();
  }
  const profileAccessibility = await new AxeBuilder({ page })
    .include('section[aria-label="Shipping cost profiles"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(profileAccessibility.violations).toEqual([]);
  await page.evaluate(() => localStorage.setItem("orbit.appearance", "dark"));
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "dark");
  await page.getByRole("button", { name: `Edit profile · ${name}`, exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Published revisions" })).toBeVisible();
  const darkAccessibility = await new AxeBuilder({ page })
    .include('section[aria-label="Shipping cost profiles"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(darkAccessibility.violations).toEqual([]);


  if (process.env.E2E_AP04_12_COMMERCE === "1") {
    await page.getByText("Sales channel and shipping rule", { exact: true }).last().click();
    await expect(page.getByText("Internal order with project-wide rules.")).toBeVisible();
    await page.goto(rulesPage);
    const { items: [channel] } = await read<{ items: { id: string; name: string }[] }>(
      shipping + "/tariffs/rules/channels",
    );
    expect(channel?.name).toBe("Synthetic tariff channel");
    await page.getByRole("button", { name: "Tariff rules", exact: true }).click();
    await page.getByRole("button", { name: "Create rule", exact: true }).click();
    await rule.getByLabel("Code", { exact: true }).fill("CHANNEL-" + id);
    await rule.getByLabel("Name", { exact: true }).fill("Channel tariff");
    await rule.getByLabel("Shipping method", { exact: true }).selectOption(method.id);
    const selector = rule.getByRole("combobox", { name: "Sales channel", exact: true });
    await selector.focus();
    await expect(selector).toBeFocused();
    await selector.selectOption(channel!.id);
    const accessibility = await new AxeBuilder({ page })
      .include('select[name="channelId"]')
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(accessibility.violations).toEqual([]);
    await rule.getByRole("button", { name: "Save rule" }).click();
    await expect(page.getByRole("button", {
      name: "CHANNEL-" + id + " · Channel tariff · v1 · Synthetic tariff channel",
    })).toBeVisible();
    const rules = await read<{ items: { code: string; channelId?: string }[] }>(shipping + "/tariffs/rules");
    expect(rules.items).toContainEqual(expect.objectContaining({ code: "CHANNEL-" + id, channelId: channel!.id }));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => localStorage.setItem("orbit.locale", "de"));
    await page.reload();
    await page.getByRole("button", { name: "Tarifregeln", exact: true }).click();
    await page.getByRole("button", { name: /CHANNEL-.*Synthetic tariff channel/ }).press("Enter");
    await expect(page.getByRole("combobox", { name: "Verkaufskanal", exact: true })).toHaveValue(channel!.id);

  }
});
