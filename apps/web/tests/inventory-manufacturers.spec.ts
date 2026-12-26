import { openArticleFilterGroup } from "./article-list-options-helpers";
import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic Inventory project",
);

function paths() {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  return {
    api: `/api/projects/${projectId}/inventory`,
    inventory: `/p/${projectId}/inventory`,
  };
}

async function request<T>(
  page: Page,
  method: "GET" | "POST" | "PATCH",
  path: string,
  data?: object,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  expect(response.status(), `${method} ${path}`).toBe(200);
  return response.json();
}

type Article = {
  id: string;
  sku: string;
  name: string;
  version: number;
  manufacturerId: string | null;
  brandId: string | null;
  manufacturerPartNumber: string | null;
};
type Maker = { id: string; name: string; version: number; active: boolean };

test("creates maker and brand inside the shared article draft and detects ambiguous MPN", async ({
  page,
}) => {
  const { api, inventory } = paths();
  const unique = Date.now();
  const sku = `MPN-${unique}`;
  const name = `Synthetic prototype ${unique}`;
  const manufacturer = `Manufacturer ${unique}`;
  const brand = `Brand ${unique}`;
  const mpn = `00-${unique}/AA #`;
  await signIn(page);
  const article = await request<Article>(page, "POST", `${api}/articles`, {
    sku,
    name,
    unit: "piece",
  });
  await page.goto(inventory);
  await page.getByLabel("Search articles", { exact: true }).fill(sku);
  await page
    .getByRole("button", { name: `${sku} · ${name}`, exact: true })
    .click();
  await page.getByRole("tab", { name: "Master data", exact: true }).click();
  const nameInput = page.getByRole("textbox", { name: "Name", exact: true });
  const retained = `Retained ${name}`;
  await nameInput.fill(retained);

  await page
    .getByRole("button", { name: "Create manufacturer", exact: true })
    .click();
  const manufacturerDialog = page.getByRole("dialog", {
    name: "Create manufacturer",
  });
  await manufacturerDialog
    .getByLabel("Company name", { exact: true })
    .fill(manufacturer);
  await manufacturerDialog
    .getByRole("button", { name: "Create", exact: true })
    .click();
  await expect(manufacturerDialog).toHaveCount(0);
  await expect(nameInput).toHaveValue(retained);
  await expect(
    page
      .getByRole("combobox", { name: "Manufacturer", exact: true })
      .getByRole("option", { name: manufacturer }),
  ).toBeAttached();

  await page.getByRole("button", { name: "Create brand", exact: true }).click();
  const brandDialog = page.getByRole("dialog", { name: "Create brand" });
  await brandDialog.getByLabel("Brand name", { exact: true }).fill(brand);
  await brandDialog
    .getByRole("button", { name: "Create", exact: true })
    .click();
  await expect(brandDialog).toHaveCount(0);
  const partInput = page.getByLabel("Manufacturer part number (MPN)", {
    exact: true,
  });
  await partInput.fill(mpn);

  await page
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await expect(page).toHaveURL(`${inventory}/articles/${article.id}`);
  await expect(nameInput).toHaveValue(retained);
  await expect(partInput).toHaveValue(mpn);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await request<Article>(page, "GET", `${api}/articles/${article.id}`))
          .manufacturerPartNumber,
    )
    .toBe(mpn);
  const saved = await request<Article>(
    page,
    "GET",
    `${api}/articles/${article.id}`,
  );
  expect(saved).toMatchObject({ name: retained, manufacturerPartNumber: mpn });
  expect(saved.manufacturerId).toBeTruthy();
  expect(saved.brandId).toBeTruthy();

  await request<Article>(page, "POST", `${api}/articles`, {
    sku: `SECOND-${unique}`,
    name: `Second part ${unique}`,
    unit: "piece",
    manufacturerPartNumber: mpn,
    manufacturerId: saved.manufacturerId,
    brandId: saved.brandId,
  });
  await page.goto(`${inventory}?manufacturerId=${saved.manufacturerId}`);
  await openArticleFilterGroup(page, "Filter by manufacturer, brand and MPN");
  await page
    .getByLabel("Exact manufacturer part number", { exact: true })
    .fill(mpn);
  await page
    .getByRole("button", { name: "Filter by MPN", exact: true })
    .click();
  await expect(
    page.getByText(/This manufacturer part number matches multiple items/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: `${sku} · ${retained}`, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: `SECOND-${unique} · Second part ${unique}`,
      exact: true,
    }),
  ).toBeVisible();

  const maker = await request<Maker>(
    page,
    "GET",
    `${api}/manufacturers/${saved.manufacturerId}`,
  );
  await request<Maker>(page, "PATCH", `${api}/manufacturers/${maker.id}`, {
    version: maker.version,
    active: false,
  });
  await page.goto(`${inventory}/articles/${article.id}`);
  await expect(
    page
      .getByRole("combobox", { name: "Manufacturer", exact: true })
      .getByRole("option", { name: `${manufacturer} · Inactive` }),
  ).toBeAttached();
  await expect(partInput).toHaveValue(mpn);
});

test("uses the manufacturer workspace to edit addresses, upload a private logo and manage warranty documents", async ({
  page,
}) => {
  const { api, inventory } = paths();
  const unique = Date.now();
  const name = `Structured maker ${unique}`;
  await signIn(page);
  const maker = await request<Maker>(page, "POST", `${api}/manufacturers`, {
    partnerName: name,
  });
  const related = await request<Article>(page, "POST", `${api}/articles`, {
    sku: `RELATED-${unique}`,
    name: `Related item ${unique}`,
    unit: "piece",
    manufacturerId: maker.id,
  });
  const owner = await request<Maker & { partnerId: string }>(
    page,
    "POST",
    `${api}/manufacturers`,
    {
      partnerName: `Independent brand owner ${unique}`,
    },
  );
  const brand = await request<Maker>(page, "POST", `${api}/brands`, {
    name: `Workspace brand ${unique}`,
  });
  const fileApi = `${api}/manufacturers/${maker.id}`;
  await page.goto(`${inventory}/manufacturers`);
  await page.getByRole("button", { name, exact: true }).click();
  await page
    .getByRole("link", { name: "Open full details", exact: true })
    .click();
  await expect(page).toHaveURL(`${inventory}/manufacturers/${maker.id}`);

  const displayName = `Production profile ${unique}`;
  const website = "https://maker.example.invalid/";
  const description = "Synthetic manufacturer description";
  const { items: members } = await request<{
    items: { userId: string; name: string }[];
  }>(page, "GET", `${api}/manufacturer-members`);
  expect(members.length).toBeGreaterThan(0);
  await page.getByLabel("Display name", { exact: true }).fill(displayName);
  await page.getByLabel("Website", { exact: true }).fill(website);
  await page.getByLabel("Description", { exact: true }).fill(description);
  await page
    .getByRole("combobox", { name: "Internal owner", exact: true })
    .selectOption(members[0]!.userId);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(async () => await request<Maker>(page, "GET", fileApi))
    .toMatchObject({
      name: displayName,
      website,
      description,
      responsibleUserId: members[0]!.userId,
    });

  await page.getByRole("button", { name: "Addresses", exact: true }).click();
  await page.getByRole("button", { name: "Add address", exact: true }).click();
  await page.getByLabel("Street", { exact: true }).fill("Pilotweg");
  await page.getByLabel("Postal code", { exact: true }).fill("10115");
  await page.getByLabel("City", { exact: true }).fill("Berlin");
  await page
    .getByLabel("Country code (ISO, two letters)", { exact: true })
    .fill("DE");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await request<{ addresses: { city: string }[] }>(page, "GET", fileApi))
          .addresses,
    )
    .toMatchObject([{ city: "Berlin" }]);

  await page.getByRole("button", { name: "Contacts", exact: true }).click();
  await page.getByRole("button", { name: "Add contact", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Contact type", exact: true })
    .selectOption("general");
  await page.getByLabel("Name", { exact: true }).fill("Manufacturer office");
  await page.getByLabel("Phone", { exact: true }).fill("+49 30 555 0100");
  await page.getByLabel("Job title", { exact: true }).fill("Operations");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(async () => await request<Maker>(page, "GET", fileApi))
    .toMatchObject({
      contacts: [
        { kind: "general", phone: "+49 30 555 0100", jobTitle: "Operations" },
      ],
    });

  await page
    .getByRole("button", { name: "Support and warranty", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Add support contact", exact: true })
    .click();
  await page.getByLabel("Name", { exact: true }).fill("Astrid Example");
  await page
    .getByLabel("Email", { exact: true })
    .fill("support@example.invalid");
  await page
    .getByRole("checkbox", { name: "Preferred contact", exact: true })
    .check();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(async () =>
      (
        await request<{
          contacts: {
            kind: string;
            name: string | null;
            email: string | null;
            preferred: boolean;
          }[];
        }>(page, "GET", fileApi)
      ).contacts.find(({ kind }) => kind === "support"),
    )
    .toMatchObject({
      kind: "support",
      name: "Astrid Example",
      email: "support@example.invalid",
      preferred: true,
    });

  await page.getByRole("button", { name: "Brands", exact: true }).click();
  await page
    .getByRole("button", { name: `Add ${brand.name}`, exact: true })
    .click();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(async () => await request<Maker>(page, "GET", fileApi))
    .toMatchObject({ brandIds: [brand.id] });

  await page.getByRole("button", { name: "General", exact: true }).click();
  await page.getByLabel("Logo file", { exact: true }).setInputFiles({
    name: "manufacturer.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0LsAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await page.getByRole("button", { name: "Upload logo", exact: true }).click();
  await expect
    .poll(async () => (await page.request.get(`${fileApi}/logo`)).status())
    .toBe(200);

  await page.getByRole("button", { name: "Documents", exact: true }).click();
  await page
    .getByRole("button", { name: "Upload document", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Upload document",
    exact: true,
  });
  const label = `Warranty conditions ${unique}`;
  await dialog.getByLabel("Label", { exact: true }).fill(label);
  await dialog
    .getByLabel("Document type", { exact: true })
    .selectOption("warranty");
  await dialog.getByLabel("Valid from", { exact: true }).fill("2026-01-01");
  await dialog.getByLabel("Valid until", { exact: true }).fill("2027-01-01");
  await dialog.getByLabel("File", { exact: true }).setInputFiles({
    name: "warranty.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Synthetic warranty instructions"),
  });
  await dialog.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(label, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Items", exact: true }).click();
  const itemLink = page.getByRole("link", { name: related.name, exact: true });
  await expect(itemLink).toHaveAttribute(
    "href",
    `${inventory}/articles/${related.id}`,
  );
  await page.goto(`${inventory}/brands/${brand.id}`);
  await page
    .getByRole("combobox", { name: "Brand owner", exact: true })
    .selectOption(owner.partnerId);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(
      async () =>
        await request<Maker>(page, "GET", `${api}/brands/${brand.id}`),
    )
    .toMatchObject({
      ownerPartnerId: owner.partnerId,
      manufacturerIds: [maker.id],
    });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
