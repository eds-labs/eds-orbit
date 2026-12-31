import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_PR05_PRICING !== "1" || !existsSync(SEED),
  "requires isolated PR05 pricing browser fixtures",
);

test("checks purchase cost changes and presents one proposal without editing the live sales price", async ({
  page,
}, testInfo) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/p/${projectId}/sales`;
  const api = `/api/projects/${projectId}`;
  const sku = `E2E-WATCH-${randomUUID().slice(0, 8).toUpperCase()}`;
  const reason = `Review purchase costs for ${sku}`;
  const listId = randomUUID();
  const validFrom = "2026-01-01";
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page);
  const { id } = await body<{ id: string }>(
    await mutate(page, `${api}/inventory/articles`, {
      sku,
      name: "Synthetic observed article",
      baseUnitCode: "piece",
      activate: true,
    }),
  );
  const manual = async (net: string, expectedVersion: number) =>
    body(
      await mutate(page, `${api}/purchasing/articles/${id}/cost-basis/manual`, {
        currency: "EUR",
        unitCode: "piece",
        effectiveOn: validFrom,
        requestId: randomUUID(),
        expectedVersion,
        net,
        reason,
      }),
    );
  await manual("40", 0);
  await body(
    await mutate(page, `${api}/sales/pricing/lists/publish`, {
      listId,
      requestId: randomUUID(),
      expectedVersion: null,
      archived: false,
      code: sku,
      name: "Synthetic price watch list",
      currency: "EUR",
      standard: false,
      validFrom,
      validUntil: null,
    }),
  );
  const { ruleId } = await body<{ ruleId: string }>(
    await mutate(page, `${api}/sales/pricing/rules/publish`, {
      ruleId: randomUUID(),
      expectedVersion: null,
      requestId: randomUUID(),
      archived: false,
      articleId: id,
      scope: "list",
      listId,
      customerId: null,
      groupId: null,
      unitCode: "piece",
      currency: "EUR",
      priority: 0,
      validFrom,
      validUntil: null,
      value: {
        kind: "price",
        net: "55",
        campaign: false,
        combinable: true,
        convert: false,
      },
    }),
  );

  await page.goto(`${path}/pricing`);
  await page
    .getByRole("button", { name: "Cost price proposals", exact: true })
    .click();
  const watches = page.getByRole("region", { name: "Cost watches" });
  await watches.getByRole("button", { name: "New cost watch" }).click();
  const watchForm = page.locator("form").filter({
    has: page.getByRole("heading", { name: "Set up cost watch", exact: true }),
  });
  const article = watchForm.getByRole("combobox", { name: "Article", exact: true });
  const targetList = watchForm.getByRole("combobox", {
    name: "Target price list",
    exact: true,
  });
  await expect(article.locator("option").first()).toHaveText("Select");
  await expect(targetList.locator("option").first()).toHaveText("Select");
  await page.mouse.move(0, 0);
  await watchForm.screenshot({
    path: testInfo.outputPath("cost-watch-form-light-en.png"),
    animations: "disabled",
  });
  const desktop = page.viewportSize()!;
  const save = watchForm.getByRole("button", { name: "Save watch", exact: true });
  for (const width of [320, 390, 760, 761]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => page.evaluate(() => {
      const { scrollWidth, clientWidth } = document.documentElement;
      return scrollWidth - clientWidth;
    })).toBeLessThanOrEqual(0);
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
  }
  await page.setViewportSize(desktop);
  await page.getByLabel("Search article", { exact: true }).fill(sku);
  expect(
    await article.selectOption({
      label: `${sku} · Synthetic observed article`,
    }),
  ).toEqual([id]);
  await page.getByLabel("Search target price list", { exact: true }).fill(sku);
  expect(
    await targetList.selectOption({
      label: `${sku} · Synthetic price watch list`,
    }),
  ).toEqual([listId]);
  await expect(
    page.getByRole("combobox", { name: "Sales unit", exact: true }),
  ).toHaveValue("piece");
  await page
    .getByRole("combobox", { name: "Purchase cost basis", exact: true })
    .selectOption("manual");
  await page.getByLabel("Reason", { exact: true }).fill(reason);
  await save.click();
  const detail = page.getByRole("region", { name: "Proposal history" });
  await expect(
    detail.getByText("No change in cost has been detected yet."),
  ).toBeVisible();

  await manual("50", 1);
  await detail.getByRole("button", { name: "Check cost change" }).click();
  await expect(
    detail.getByText(/Previous cost 40\.000000 EUR.*50\.000000 EUR/),
  ).toBeVisible();
  await expect(detail.getByText(/Proposed sales price 62\.50 EUR/)).toHaveCount(
    1,
  );
  await detail.getByRole("button", { name: "Check cost change" }).click();
  await expect(detail.getByText(/Proposed sales price 62\.50 EUR/)).toHaveCount(
    1,
  );
  const history = await body<{ items: { version: number }[] }>(
    await page.request.get(`${api}/sales/pricing/rules/${ruleId}/history`),
  );
  expect(history.items.map(({ version }) => version)).toEqual([1]);
  await page
    .getByText(/Proposed sales price 62\.50 EUR/)
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("pr05-cost-proposal-1440-en-light.png"),
    animations: "disabled",
    scale: "css",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    detail.getByText(/Proposed sales price 62\.50 EUR/),
  ).toBeVisible();
  const phone = await page.evaluate(() => ({
    viewport: window.innerWidth,
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(phone.viewport).toBe(390);
  expect(phone.scroll).toBeLessThanOrEqual(phone.client);
  await page
    .getByText(/Proposed sales price 62\.50 EUR/)
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("pr05-cost-proposal-390-en-light.png"),
    animations: "disabled",
    scale: "css",
  });
});

test("keeps cost proposals out of a Sales editor's pricing workspace and API", async ({
  page,
}) => {
  const roleSeed = process.env.E2E_PR05_EDITOR_SEED ?? ".runtime/pr05/editor.json";
  test.skip(
    !existsSync(roleSeed),
    "requires the isolated pricing editor account",
  );
  const editor = JSON.parse(readFileSync(roleSeed, "utf8")) as {
    projectId: string;
    email: string;
    password: string;
  };
  await signIn(page, editor);
  await page.goto(`/p/${editor.projectId}/sales/pricing`);
  await expect(
    page.getByRole("navigation", { name: "Pricing sections", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cost price proposals", exact: true }),
  ).toHaveCount(0);
  const response = await page.request.get(
    `/api/projects/${editor.projectId}/sales/pricing/cost-proposals/watches`,
  );
  expect(response.status()).toBe(403);
  expect(await response.text()).not.toContain("baseline");
});
