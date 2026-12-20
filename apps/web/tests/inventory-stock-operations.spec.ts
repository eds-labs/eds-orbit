import { existsSync, readFileSync } from "node:fs";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs an isolated Orbit shell and synthetic Inventory project",
);

test("blocks and releases stock through the article workspace and pages movement history", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/p/${projectId}/inventory`;
  const api = `/api/projects/${projectId}/inventory`;
  const sku = `HOLD-${Date.now()}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const create = await page.request.post(`${api}/articles`, {
    headers,
    data: {
      sku,
      name: "Synthetic held stock",
      unit: "piece",
      location: "Synthetic hold bin",
      activate: true,
    },
  });
  expect(create.ok(), await create.text()).toBe(true);
  const { id, positions } = (await create.json()) as {
    id: string;
    positions: { id: string }[];
  };
  const positionId = positions[0]!.id;
  const receipt = await page.request.post(
    `${api}/items/${positionId}/movements`,
    {
      headers,
      data: {
        externalKey: crypto.randomUUID(),
        kind: "receipt",
        delta: 10,
        reason: "Synthetic stock receipt",
      },
    },
  );
  expect(receipt.ok(), await receipt.text()).toBe(true);

  // Use one result per page while still exercising the real cursor contract.
  await page.route(
    (url) => url.pathname.startsWith(api) && url.pathname.endsWith("/history"),
    (route) => {
      const url = new URL(route.request().url());
      url.searchParams.set("limit", "1");
      return route.continue({ url: url.toString() });
    },
  );
  await page.goto(`${path}/articles/${id}`);
  const nativeStock = page.getByRole("tab", { name: "Stock", exact: true });
  const sections = page.getByRole("combobox", {
    name: /^(Article sections|Layout sections)$/,
  });
  await expect(nativeStock.or(sections).first()).toBeVisible();
  if (await sections.isVisible()) await sections.selectOption("positions");
  else await nativeStock.click();
  await page
    .getByText("Stock history and holds", { exact: true })
    .press("Enter");
  await page
    .getByRole("combobox", { name: "Position for history and holds" })
    .selectOption(positionId);
  const ledger = page.getByRole("region", { name: "Movement history" });
  await expect(
    ledger.getByText("Synthetic stock receipt", { exact: true }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Create stock hold", exact: true })
    .click();
  const hold = page.getByRole("dialog", {
    name: "Create block or reservation",
  });
  await hold.getByLabel("Quantity", { exact: true }).fill("1");
  await hold
    .getByLabel("Reference", { exact: true })
    .fill("Synthetic hold audit");
  await hold.getByRole("button", { name: "Save hold", exact: true }).click();
  await expect(hold).toBeHidden();
  const holds = page.getByRole("region", { name: "Stock holds" });
  await expect(
    holds.getByRole("button", {
      name: "Release Synthetic hold audit",
      exact: true,
    }),
  ).toBeVisible();
  await expect(ledger.getByText(/Blocked \+1/)).toBeVisible();
  await ledger.getByRole("button", { name: "Older movements" }).click();
  await expect(
    ledger.getByText("Synthetic stock receipt", { exact: true }),
  ).toBeVisible();
  await ledger.getByRole("button", { name: "Newer movements" }).click();
  await expect(ledger.getByText(/Blocked \+1/)).toBeVisible();

  await holds
    .getByRole("button", { name: "Release Synthetic hold audit" })
    .click();
  const release = page.getByRole("dialog", { name: "Release stock hold" });
  await release
    .getByRole("button", { name: "Release stock", exact: true })
    .click();
  await expect(release).toBeHidden();
  await expect(
    holds.getByRole("button", { name: "Release Synthetic hold audit" }),
  ).toHaveCount(0);
  await expect(ledger.getByText(/Blocked -1/)).toBeVisible();
  const saved = await page.request.get(`${api}/articles/${id}`);
  expect(saved.ok()).toBe(true);
  const article = await saved.json();
  expect(article.positions[0]).toMatchObject({
    onHand: 10,
    available: 10,
    blocked: 0,
  });
});
