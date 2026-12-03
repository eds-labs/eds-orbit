import { existsSync, readFileSync } from "node:fs";
import type { TechnicalSafetyView } from "../../../packages/schemas/src/inventory-regulatory-technical.ts";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and a synthetic Inventory project",
);

test("stages multiple technical panes in the shared product safety draft", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/p/${projectId}/inventory`;
  const api = `/api/projects/${projectId}/inventory`;
  const sku = `TEST-TECH-${Date.now()}`;
  const name = "Synthetic technical fixture";
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const added = await page.request.post(`${api}/articles`, {
    headers: { origin: new URL(page.url()).origin },
    data: { sku, name, baseUnitCode: "piece", activate: true },
  });
  expect(added.status()).toBe(200);
  const article = (await added.json()) as { id: string };
  await page.goto(path);
  await page.getByLabel("Search articles", { exact: true }).fill(sku);
  await page
    .getByRole("button", { name: `${sku} · ${name}`, exact: true })
    .click();
  const quick = page.getByRole("region", {
    name: "Article quick details",
    exact: true,
  });
  await quick
    .getByRole("tab", { name: "Product safety", exact: true })
    .press("Enter");
  await quick
    .getByRole("tab", { name: "Batteries", exact: true })
    .press("Enter");
  await quick
    .getByLabel("Applicability", { exact: true })
    .selectOption("applicable");
  await quick
    .getByRole("button", { name: "Add battery configuration", exact: true })
    .click();
  await quick
    .getByLabel("Battery category", { exact: true })
    .selectOption("portable");
  await quick.getByLabel("Battery chemistry", { exact: true }).fill("Li-ion");
  await quick.getByLabel("Energy", { exact: true }).fill("0");
  await quick
    .getByLabel("Source", { exact: true })
    .fill("Synthetic declaration");
  await quick
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/articles/${article.id}$`));
  await expect(
    page.getByLabel("Battery chemistry", { exact: true }),
  ).toHaveValue("Li-ion");
  await page
    .getByRole("tab", { name: "Energy labelling", exact: true })
    .click();
  await page
    .getByLabel("Applicability", { exact: true })
    .selectOption("applicable");
  await page
    .getByRole("button", { name: "Record energy classification", exact: true })
    .click();
  await page
    .getByLabel("Product group", { exact: true })
    .fill("Synthetic lamps");
  await page
    .getByLabel("Classification scheme or scale", { exact: true })
    .fill("A–G");
  await page
    .getByLabel("Classification scheme version", { exact: true })
    .fill("Fixture 1");
  await page
    .getByLabel("Allowed classes, separated by commas", { exact: true })
    .fill("A,B,C,D,E,F,G");
  await page
    .getByLabel("Energy efficiency class", { exact: true })
    .selectOption("B");
  await page.getByLabel("Source", { exact: true }).fill("Synthetic label");
  await page
    .getByRole("tab", { name: "Dangerous goods and transport" })
    .click();
  await page
    .getByLabel("Applicability", { exact: true })
    .selectOption("applicable");
  await page
    .getByRole("button", { name: "Add transport declaration", exact: true })
    .click();
  await page.getByLabel("Transport mode", { exact: true }).selectOption("road");
  await page.getByLabel("Rulebook", { exact: true }).fill("Test profile");
  await page.getByLabel("Rulebook version", { exact: true }).fill("Fixture 1");
  await page.getByLabel("Source", { exact: true }).fill("Technical reference");
  await page
    .getByRole("button", { name: "Save product safety", exact: true })
    .click();
  await expect(
    page.getByText("Product safety saved.", { exact: true }),
  ).toBeVisible();

  const result = await page.request.get(
    `${api}/articles/${article.id}/safety/technical`,
  );
  expect(result.status()).toBe(200);
  const technical = (await result.json()) as TechnicalSafetyView;
  expect(technical.data).toMatchObject({
    battery: {
      state: "applicable",
      configurations: [
        {
          chemistry: "Li-ion",
          facts: { energy: { value: "0", unit: "Wh" }, mass: null },
        },
      ],
    },
    energy: {
      state: "applicable",
      classification: { rating: "B", scheme: { ruleVersion: "Fixture 1" } },
    },
    transport: {
      state: "applicable",
      declarations: [{ mode: "road", status: "draft", packingGroup: null }],
    },
  });
});
