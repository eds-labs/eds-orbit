import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_PR07_9_ARTICLE_VAT !== "1" || !existsSync(SEED),
  "needs an isolated Orbit shell and a synthetic Inventory and Sales project",
);

test("resolves country VAT in Quick Edit and the full price overview", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/api/projects/${projectId}`;
  const pricing = path + "/sales/pricing";
  const articleRoot = `/p/${projectId}/inventory`;
  const sku = "PR079-" + randomUUID().slice(0, 8);
  const name = "Synthetic dated article VAT";
  const day = new Date().toISOString().slice(0, 10);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);

  const companyData = `/api/management/projects/${projectId}/company-data`;
  const { version: profileVersion } = await body<{ version: number }>(
    await page.request.get(companyData),
  );
  await body(
    await mutate(
      page,
      companyData,
      {
        version: profileVersion,
        profile: {
          ...emptyCompanyProfile,
          legalName: "Synthetic company with a tax country",
          address: { ...emptyCompanyProfile.address, country: "DE" },
        },
      },
      "PUT",
    ),
  );
  const taxClass = await body<{ id: string; version: number }>(
    await mutate(page, path + "/inventory/tax-classes", {
      code: sku,
      name: "Synthetic dated article rates",
      pricePreviewTaxBasisPoints: 900,
    }),
  );
  let version = taxClass.version;
  for (const [countryCode, basisPoints, effectiveFrom] of [
    ["DE", 1600, "2024-01-01"],
    ["DE", 1900, "2025-01-01"],
    ["AT", 2000, "2025-01-01"],
  ] as const) {
    const rate = await body<{ version: number }>(
      await mutate(page, `${path}/inventory/tax-classes/${taxClass.id}/rates`, {
        version,
        countryCode,
        basisPoints,
        effectiveFrom,
      }),
    );
    version = rate.version;
  }
  const article = await body<{ id: string }>(
    await mutate(page, path + "/inventory/articles", {
      sku,
      name,
      baseUnitCode: "piece",
      activate: true,
      master: { taxClassId: taxClass.id },
    }),
  );
  const { list } = await body<{ list: { listId: string } }>(
    await mutate(page, `${pricing}/articles/${article.id}/standard-list`, {
      currency: "EUR",
      confirmed: true,
    }),
  );
  await body(
    await mutate(page, pricing + "/rules/publish", {
      ruleId: randomUUID(),
      expectedVersion: null,
      requestId: randomUUID(),
      archived: false,
      scope: "list",
      articleId: article.id,
      unitCode: "piece",
      currency: "EUR",
      listId: list.listId,
      customerId: null,
      groupId: null,
      priority: 0,
      validFrom: day,
      validUntil: null,
      value: {
        kind: "price",
        net: "100",
        combinable: true,
        campaign: false,
        convert: false,
      },
    }),
  );

  await page.goto(articleRoot + "?erpView=articles");
  const search = page.getByLabel("Search articles", { exact: true });
  await search.fill(sku);
  await search.press("Enter");
  await page
    .getByRole("button", { name: sku + " · " + name, exact: true })
    .click();
  const quick = page.getByRole("region", {
    name: "Article quick details",
    exact: true,
  });
  await quick.getByRole("tab", { name: "Prices", exact: true }).click();
  const form = quick.getByRole("form", {
    name: "Standard selling price",
    exact: true,
  });
  const country = quick.getByRole("combobox", {
    name: "Tax country",
    exact: true,
  });
  const gross = form.getByLabel("Standard selling price (gross)", {
    exact: true,
  });
  const net = form.getByLabel("Standard selling price (net)", { exact: true });
  await expect(country).toHaveValue("DE");
  await expect(gross).toHaveValue("119.00");
  await gross.fill("121.38");
  await expect(net).toHaveValue("102.00");
  await country.selectOption("AT");
  await expect(gross).toHaveValue("121.38");
  await expect(net).toHaveValue("101.15");
  await form
    .getByRole("button", { name: "Discard change", exact: true })
    .click();
  await expect(gross).toHaveValue("120.00");
  await expect(net).toHaveValue("100.00");

  await country.selectOption("CH");
  await expect(
    quick.getByText(
      "No valid rate exists for this tax class, country and date.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(gross).toHaveValue("");
  await expect(gross).not.toBeEditable();
  await quick
    .getByRole("combobox", { name: "VAT calculation", exact: true })
    .selectOption("manual");
  await quick
    .getByLabel("Manual VAT rate for preview (%)", { exact: true })
    .fill("8.1");
  await expect(gross).toHaveValue("108.10");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${articleRoot}/articles/${article.id}?articleSection=pricing-overview`,
  );
  const overview = page
    .getByTestId("article-pricing")
    .filter({ visible: true });
  await expect(
    overview.getByRole("combobox", { name: "Tax country", exact: true }),
  ).toHaveValue("DE");
  await overview.getByLabel("VAT date", { exact: true }).fill("2024-12-31");
  await expect(
    overview
      .getByRole("region", { name: "Price summary", exact: true })
      .getByText("116.00 EUR gross", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await expect(
    overview.getByRole("combobox", { name: "Steuerland", exact: true }),
  ).toBeVisible();
  await expect(
    overview.getByLabel("Steuerstichtag", { exact: true }),
  ).toBeVisible();
});
