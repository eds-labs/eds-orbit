import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP04_08B !== "1" || !existsSync(SEED),
  "needs the isolated AP04.08b browser fixture",
);

test("validates packaging measures and saves a preferred package in Article Studio", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const headers = { origin: new URL(page.url()).origin };
  const id = randomUUID().slice(0, 8).toUpperCase();
  const code = "AP04-08B-" + id;
  const name = "Synthetic carton " + id;

  await page.goto(`/p/${projectId}/logistics?view=shipments`);
  await page.getByText("Packaging catalog", { exact: true }).click();
  await page.getByRole("button", { name: "Create packaging" }).click();
  await page.getByRole("textbox", { name: "Packaging code" }).fill(code);
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  for (const [label, value] of [
    ["Inner length (mm)", "400"],
    ["Inner width (mm)", "120"],
    ["Inner height (mm)", "80"],
    ["Outer length (mm)", "220"],
    ["Outer width (mm)", "130"],
    ["Outer height (mm)", "90"],
    ["Tare (g)", "30"],
    ["Maximum payload (g)", "1000"],
  ]) {
    await page
      .getByRole("spinbutton", { name: label, exact: true })
      .fill(value!);
  }
  await page
    .getByRole("textbox", { name: "Cost per package", exact: true })
    .fill("1.45");
  await page
    .getByRole("textbox", { name: "Currency", exact: true })
    .fill("EUR");
  await page.getByRole("button", { name: "Save packaging" }).click();
  await expect(page.getByText(/Could not save packaging/)).toBeVisible();
  await page
    .getByRole("spinbutton", { name: "Inner length (mm)", exact: true })
    .fill("200");
  await page.getByRole("button", { name: "Save packaging" }).click();
  await expect(
    page.getByText(`${code} · ${name} · Carton`, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("200 × 120 × 80 mm", { exact: true }),
  ).toBeVisible();
  const catalogResult = await page.request.get(
    `${api}/finance/shipping/packaging`,
  );
  expect(catalogResult.ok(), await catalogResult.text()).toBe(true);
  const catalog = (await catalogResult.json()) as {
    items: { id: string; code: string }[];
  };
  const packagingId = catalog.items.find((row) => row.code === code)!.id;

  const response = await page.request.post(`${api}/inventory/articles`, {
    headers,
    data: {
      sku: code,
      name: "Synthetic packed article",
      baseUnitCode: "piece",
      activate: true,
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const article = (await response.json()) as { id: string };
  await page.goto(`/p/${projectId}/inventory/articles/${article.id}`);
  const stockTab = page.getByRole("tab", { name: "Stock", exact: true });
  const sections = page.getByRole("combobox", {
    name: /^(Article sections|Layout sections)$/,
  });
  await expect(stockTab.or(sections).first()).toBeVisible();
  if (await sections.isVisible()) await sections.selectOption("positions");
  else await stockTab.click();
  const profile = page.getByRole("region", {
    name: "Article logistics",
    exact: true,
  });
  await profile.getByText("Preferred packaging", { exact: true }).click();
  await profile
    .getByRole("combobox", { name: "Packaging", exact: true })
    .selectOption(packagingId);
  await profile
    .getByRole("button", { name: "Save packaging preference" })
    .click();
  await expect(
    profile.getByText(`piece · ${code} · ${name}`, { exact: true }),
  ).toBeVisible();
  const saved = await page.request.get(
    `${api}/finance/shipping/packaging/preferences/${article.id}`,
  );
  expect(saved.ok(), await saved.text()).toBe(true);
  expect(await saved.json()).toMatchObject({
    items: [{ unitCode: "piece", packagingId }],
  });

  await page.goto(`/p/${projectId}/logistics?view=shipments`);
  await page.getByText("Packaging catalog", { exact: true }).click();
  await page.getByRole("button", { name: `Edit ${name}` }).click();
  await expect(
    page.getByRole("textbox", { name: "Packaging code" }),
  ).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Active", exact: true }).uncheck();
  await page.getByRole("button", { name: "Save packaging" }).click();
  await expect(
    page.getByText(`${code} · ${name} · Carton · Inactive`, { exact: true }),
  ).toBeVisible();
  const after = await page.request.get(`${api}/finance/shipping/packaging`);
  expect(after.ok(), await after.text()).toBe(true);
  expect(await after.json()).toMatchObject({
    items: expect.arrayContaining([
      expect.objectContaining({
        id: packagingId,
        code,
        version: 2,
        active: false,
      }),
    ]),
  });
});

test("reviews an unmeasured shipment and confirms untracked material from the shipment workspace", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const finance = api + "/finance";
  const sales = finance + "/sales";
  const headers = { origin: new URL(page.url()).origin };
  const id = randomUUID().slice(0, 8).toUpperCase();
  const code = "AP04-08B-MANUAL-" + id;
  const name = "Synthetic recipient " + id;

  async function book<T>(path: string, data: unknown): Promise<T> {
    const response = await page.request.post(path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  }

  const item = await book<{ id: string }>(`${sales}/items`, {
    sku: code,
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
  const customer = await book<{ id: string }>(`${api}/sales/customers`, {
    partnerName: name,
  });
  const address = {
    street: "11 Synthetic Way",
    postalCode: "10115",
    city: "Berlin",
  };
  const draft = await book<{ id: string; version: number }>(
    `${sales}/order-drafts`,
    {
      id: randomUUID(),
      customerId: customer.id,
      currency: "EUR",
      address: { ...address, countryCode: "DE" },
      lines: [
        {
          id: randomUUID(),
          description: name,
          itemId: item.id,
          unit: "piece",
          quantity: 1,
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    },
  );
  const orderPath = `${sales}/orders/${draft.id}`;
  const preview = await page.request.get(orderPath + "/release-preview");
  expect(preview.ok(), await preview.text()).toBe(true);
  const { approvalHash } = (await preview.json()) as { approvalHash: string };
  const order = await book<{ lines: [{ id: string }] }>(
    orderPath + "/release",
    {
      expectedVersion: draft.version,
      approvalHash,
      confirmed: true,
    },
  );
  const lines = [{ lineId: order.lines[0].id, quantity: 1 }];
  await book(orderPath + "/reserve", { externalKey: randomUUID(), lines });
  const delivery = await book<{ id: string }>(orderPath + "/deliver", {
    externalKey: randomUUID(),
    deliveredOn: new Date().toISOString().slice(0, 10),
    lines,
  });
  const packaging = await book<{ id: string }>(
    `${finance}/shipping/packaging`,
    {
      name: code,
      code,
      type: "carton",
      innerLengthMm: 200,
      innerWidthMm: 120,
      innerHeightMm: 80,
      outerLengthMm: 220,
      outerWidthMm: 130,
      outerHeightMm: 90,
      tareGrams: 30,
      maxPayloadGrams: 1000,
      costAmount: null,
      costCurrency: null,
      compatibleServices: ["synthetic-manual"],
      materialArticleId: null,
      trackMaterial: false,
    },
  );
  const shipment = await book<{ id: string }>(`${finance}/shipping`, {
    externalKey: code,
    deliveryId: delivery.id,
    carrier: "local-manual",
    service: "synthetic-manual",
    lines,
    parcel: {
      sender: { name: "Synthetic Sender", ...address, country: "DE" },
      recipient: { name, ...address, country: "DE" },
      lengthMm: 240,
      widthMm: 150,
      heightMm: 110,
      weightGrams: 500,
    },
  });
  await page.goto(
    `/p/${projectId}/logistics?view=shipments&shipment=${shipment.id}`,
  );
  const card = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: code, exact: true }) });
  await card
    .getByText("Packaging and material consumption", { exact: true })
    .click();
  await expect(
    card.getByText("Manual packaging review required.", { exact: true }),
  ).toBeVisible();
  await card
    .getByRole("combobox", { name: "Select packaging" })
    .selectOption(packaging.id);
  await card
    .getByRole("checkbox", { name: /I checked fit and payload/ })
    .check();
  await card.getByRole("button", { name: "Assign packaging" }).click();
  await expect(card.getByText(/240 × 150 × 110 mm · 500 g/)).toBeVisible();
  await card
    .getByRole("checkbox", { name: /I confirm physical dispatch/ })
    .check();
  await card
    .getByRole("button", { name: "Confirm packaging consumption" })
    .click();
  await expect(
    card.getByText("Packaging confirmed", { exact: true }),
  ).toBeVisible();
  const state = await page.request.get(
    `${finance}/shipping/${shipment.id}/packaging`,
  );
  expect(state.ok(), await state.text()).toBe(true);
  expect(await state.json()).toMatchObject({
    selection: {
      packagingId: packaging.id,
      confirmedAt: expect.any(String),
      consumptionMovementId: null,
    },
  });
});
