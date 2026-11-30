import { readFileSync, existsSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";
const fixturePath = ".runtime/eop37-browser.json";
test.skip(
  process.env.E2E_CUSTOMER_SHIPPING !== "1" || !existsSync(fixturePath),
  "requires isolated EOP37 fixture server",
);
test("recovers the label, tracks a return and revokes a document in an open external customer session", async ({
  browser,
  page,
}, testInfo) => {
  test.setTimeout(240000);
  const f = JSON.parse(readFileSync(fixturePath, "utf8"));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:4370";
  const signed = await page.request.post("/api/auth/sign-in/email", {
    headers: { origin },
    data: { email: f.people.owner.email, password: f.people.owner.password },
  });
  expect(signed.status()).toBe(200);
  await page.goto(`/p/${f.projectId}/finance/shipping`);
  await expect(
    page.getByRole("heading", { name: "Shipping and returns", exact: true }),
  ).toBeVisible();
  const parcel = page.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: "Synthetic browser parcel",
      exact: true,
    }),
  });
  await parcel
    .getByRole("button", { name: "Check and resume booking" })
    .click();
  await expect(parcel.getByText(/Reconcile booking/)).toBeVisible();
  await parcel
    .getByRole("button", { name: "Check and resume booking" })
    .click();
  await expect(parcel.getByText(/Label booked/)).toBeVisible();
  await expect(
    parcel.getByRole("link", { name: "Download label" }),
  ).toBeVisible();
  expect(
    (
      await page.request.get(
        (await parcel
          .getByRole("link", { name: "Download label" })
          .getAttribute("href"))!,
      )
    ).status(),
  ).toBe(200);
  await parcel.getByRole("button", { name: "Refresh tracking" }).click();
  await expect(parcel.getByText(/Delivered/)).toBeVisible();
  await parcel.getByText("Create return", { exact: true }).click();
  await parcel
    .getByLabel("Internal return reason", { exact: true })
    .fill("INTERNAL inspection details never released");
  await parcel
    .getByLabel("Customer message", { exact: true })
    .fill("Return approved for the original parcel");
  await parcel
    .getByRole("button", { name: "Save return", exact: true })
    .click();
  await expect(
    page.getByText("Return requested", { exact: true }),
  ).toBeVisible();
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 950 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `internal width ${width}`,
    ).toBe(true);
  }
  await page.screenshot({
    path: testInfo.outputPath("shipping-2560.png"),
    fullPage: true,
    animations: "disabled",
  });
  const contexts = await Promise.all([
    browser.newContext({ baseURL: origin }),
    browser.newContext({ baseURL: origin }),
  ]);
  const pages: Record<string, Page> = {};
  for (const [index, who] of ["customerA", "customerB"].entries()) {
    const customer = await contexts[index]!.newPage();
    pages[who] = customer;
    customer.on("pageerror", (e) => errors.push(e.message));
    await customer.goto(f.invitations[who].href);
    await customer.getByRole("combobox").selectOption("en");
    if (who === "customerB") {
      await customer
        .getByRole("button", { name: "Create a customer account", exact: true })
        .click();
      await customer
        .getByLabel("Your name", { exact: true })
        .fill("Synthetic customer B");
    }
    await customer
      .getByLabel("E-Mail", { exact: true })
      .fill(f.people[who].email);
    await customer
      .getByLabel("Password", { exact: true })
      .fill(f.people[who].password);
    await customer
      .getByRole("button", {
        name:
          who === "customerB"
            ? "Create account and accept invitation"
            : "Sign in",
        exact: true,
      })
      .click();
    if (who === "customerA")
      await customer
        .getByRole("button", { name: "Accept invitation", exact: true })
        .click();
    await expect(
      customer.getByRole("heading", {
        name: `Synthetic company ${who}`,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      customer.getByRole("heading", {
        name: `Released document for ${who} with a long readable customer title · V1`,
        exact: true,
      }),
    ).toBeVisible();
    expect(await customer.locator("main").innerText()).not.toContain(
      who === "customerA" ? "for customerB" : "for customerA",
    );
    expect(await customer.locator("main").innerText()).not.toContain(
      "INTERNAL",
    );
    const link = `/api/customer-portal/${f.projectId}/objects/${f.grants[who]}/file`;
    const file = await customer.request.get(link);
    expect(file.status()).toBe(200);
    expect(await file.text()).toBe(`Customer ${who} released version one`);
    const other = who === "customerA" ? "customerB" : "customerA";
    expect(
      (
        await customer.request.get(
          `/api/customer-portal/${f.projectId}/objects/${f.grants[other]}/file`,
        )
      ).status(),
    ).toBe(404);
  }
  const a = pages.customerA!,
    b = pages.customerB!;
  await a.bringToFront();
  await a.getByLabel("I accept offer version V1.", { exact: true }).check();
  await a.getByRole("button", { name: "Accept offer", exact: true }).click();
  await expect(a.getByText(/Accepted on/)).toBeVisible();
  for (const width of [320, 390, 760, 761, 2560]) {
    await a.setViewportSize({ width, height: 950 });
    expect(
      await a.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `portal width ${width}`,
    ).toBe(true);
    if (width === 390 || width === 2560)
      await a.screenshot({
        path: testInfo.outputPath(`customer-${width}.png`),
        fullPage: true,
        animations: "disabled",
      });
  }
  await a.getByRole("combobox").selectOption("de");
  await a.evaluate(() =>
    document.documentElement.setAttribute("data-appearance", "dark"),
  );
  await a.setViewportSize({ width: 390, height: 950 });
  await expect(
    a.getByRole("heading", { name: "Kundenportal", exact: true }),
  ).toBeVisible();
  expect(
    await a.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await a.screenshot({
    path: testInfo.outputPath("customer-dark-de-390.png"),
    fullPage: true,
    animations: "disabled",
  });
  await a.getByRole("combobox").selectOption("en");
  await page.goto(`/p/${f.projectId}/finance/customer-access`);
  await expect(
    page.getByRole("heading", { name: "Customer access", exact: true }),
  ).toBeVisible();
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 950 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `access width ${width}`,
    ).toBe(true);
  }
  await page.screenshot({
    path: testInfo.outputPath("customer-access-2560.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page
    .getByRole("form", { name: `withdraw-${f.grants.customerA}`, exact: true })
    .getByRole("button")
    .click();
  await a.bringToFront();
  await expect(
    a.locator(`[data-object-id="${f.grants.customerA}"]`),
  ).toHaveCount(0, { timeout: 15000 });
  expect(
    (
      await a.request.get(
        `/api/customer-portal/${f.projectId}/objects/${f.grants.customerA}/file`,
      )
    ).status(),
  ).toBe(404);
  await expect(
    a.locator(`[data-object-id="${f.grants.shipment}"]`),
  ).toBeVisible();
  expect(
    (
      await b.request.get(
        `/api/customer-portal/${f.projectId}/objects/${f.grants.customerB}/file`,
      )
    ).status(),
  ).toBe(200);
  await page
    .getByRole("form", {
      name: `revoke-${f.invitations.customerA.id}`,
      exact: true,
    })
    .getByRole("button")
    .click();
  await a.bringToFront();
  await expect(a.locator("main").getByRole("alert")).toContainText(
    "This access is unavailable",
  );
  await expect(a.locator("[data-object-id]")).toHaveCount(0);
  expect(errors).toEqual([]);
  await Promise.all(contexts.map((c) => c.close()));
});
