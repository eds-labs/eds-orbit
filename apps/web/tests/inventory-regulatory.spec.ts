import { existsSync, readFileSync } from "node:fs";
import type {
  CountryRestrictions,
  Recall,
} from "../../../packages/schemas/src/inventory-regulatory.ts";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs a running isolated Inventory fixture",
);

async function call<T>(
  page: Page,
  method: "GET" | "POST" | "PUT",
  path: string,
  data?: object,
) {
  const response = await page.request.fetch(path, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  expect(
    response.status(),
    method + " " + path + " " + (await response.text()),
  ).toBe(200);
  return response.json() as Promise<T>;
}

const paths = () => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  return {
    api: `/api/projects/${projectId}/inventory`,
    root: `/p/${projectId}/inventory`,
  };
};

async function article(page: Page, api: string, token: string) {
  return call<{ id: string; sku: string; name: string }>(
    page,
    "POST",
    `${api}/articles`,
    {
      name: `Synthetic ${token}`,
      sku: token,
      baseUnitCode: "piece",
      activate: true,
    },
  );
}

test("shares country-rule drafts across article views and protects them on stale save", async ({
  page,
}) => {
  const { api, root } = paths();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const item = await article(page, api, `COUNTRY-RULE-${Date.now()}`);
  const restrictions = `${api}/articles/${item.id}/restrictions`;

  await page.goto(root);
  await page.getByLabel("Search articles", { exact: true }).fill(item.sku);
  await page
    .getByRole("button", { name: `${item.sku} · ${item.name}`, exact: true })
    .click();
  const quick = page.getByRole("region", {
    name: "Article quick details",
    exact: true,
  });
  await quick
    .getByRole("tab", { name: "Product safety", exact: true })
    .press("Enter");
  await quick
    .getByRole("tab", { name: "Country rules", exact: true })
    .press("Enter");
  await quick
    .getByRole("button", { name: "Add country rule", exact: true })
    .click();
  await quick.getByLabel("Rule mode", { exact: true }).selectOption("allow");
  await quick
    .getByLabel("Add destination country", { exact: true })
    .selectOption("FR");
  await quick
    .getByLabel("Reason", { exact: true })
    .fill("Only France is configured for this item.");
  await quick
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/articles/${item.id}$`));
  await expect(page.getByLabel("Reason", { exact: true })).toHaveValue(
    "Only France is configured for this item.",
  );
  await expect(
    page.getByRole("button", { name: "FR · Remove", exact: true }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Save product safety", exact: true })
    .click();
  await expect(
    page.getByText("Product safety saved.", { exact: true }),
  ).toBeVisible();
  expect(
    await call<CountryRestrictions>(page, "GET", restrictions),
  ).toMatchObject({
    rules: [{ mode: "allow", countries: ["FR"] }],
  });

  await page
    .getByLabel("Reason", { exact: true })
    .fill("Keep this local reason on conflict.");
  const others = await call<CountryRestrictions>(page, "GET", restrictions);
  await call(page, "PUT", restrictions, {
    version: others.version,
    rules: others.rules.map(({ revision: _revision, ...rule }) => ({
      ...rule,
      reason: "Changed by another authorized session.",
    })),
  });
  await page
    .getByRole("button", { name: "Save product safety", exact: true })
    .click();
  await expect(page.getByText(/Your draft is still here/)).toBeVisible();
  await expect(page.getByLabel("Reason", { exact: true })).toHaveValue(
    "Keep this local reason on conflict.",
  );
  await expect(
    page.getByRole("button", { name: "Save product safety", exact: true }),
  ).toBeDisabled();

  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 950 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `article width ${width}`,
    ).toBe(true);
  }
  await page
    .getByRole("button", { name: "Discard product safety draft", exact: true })
    .click();
  await expect(page.getByLabel("Reason", { exact: true })).toHaveValue(
    "Changed by another authorized session.",
  );
});

test("shows concrete recall coverage and keeps the hold after closing the case", async ({
  page,
}) => {
  const { api, root } = paths();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const key = Date.now();
  const primary = await article(page, api, `RECALL-A-${key}`);
  const secondary = await article(page, api, `RECALL-B-${key}`);
  const title = `Synthetic recall ${key}`;
  await page.goto(`${root}/articles/${primary.id}?safetyPane=recalls`);
  await page
    .getByRole("button", { name: "Create recall draft", exact: true })
    .click();
  await page.getByLabel("Recall title", { exact: true }).fill(title);
  await page
    .getByLabel("Reason for recall", { exact: true })
    .fill("Synthetic case for a concrete article-wide hold.");
  await page
    .getByLabel("Source", { exact: true })
    .fill("Synthetic inspection notice");
  await page
    .getByRole("button", { name: "Add affected articles", exact: true })
    .click();
  const picker = page.getByRole("dialog", {
    name: "Choose concrete article coverage",
  });
  await picker
    .getByLabel("Article name or SKU", { exact: true })
    .fill(secondary.sku);
  await picker.getByRole("button", { name: "Search", exact: true }).click();
  await picker
    .getByRole("button", { name: `Choose ${secondary.sku}`, exact: true })
    .click();
  await picker
    .getByRole("button", { name: "Finish selection", exact: true })
    .click();
  await expect(
    page.getByRole("link", {
      name: `${secondary.sku} · ${secondary.name}`,
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Save product safety", exact: true })
    .click();
  await page.getByRole("button", { name: title, exact: true }).click();

  const recorded = (
    await call<{ items: Recall[] }>(
      page,
      "GET",
      `${api}/recalls?articleId=${primary.id}`,
    )
  ).items.find((item) => item.title === title)!;
  expect(recorded).toMatchObject({
    status: "draft",
    hold: false,
    articleIds: expect.arrayContaining([primary.id, secondary.id]),
  });
  await page
    .getByRole("button", { name: "Show affected records", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Affected business records",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(/Batches and serial numbers are unavailable/),
  ).toBeVisible();

  async function transition(name: string, reason: string) {
    await page.getByRole("button", { name, exact: true }).click();
    const modal = page.getByRole("dialog", { name, exact: true });
    await expect(
      modal.getByRole("button", { name, exact: true }),
    ).toBeDisabled();
    await modal
      .getByLabel("Reason for the action", { exact: true })
      .fill(reason);
    await modal.getByRole("button", { name, exact: true }).click();
    await expect(modal).toBeHidden();
  }
  await transition("Activate outbound hold", "Synthetic authorized hold");
  await expect(
    page.getByRole("button", { name: `Outbound hold · ${title}`, exact: true }),
  ).toBeVisible();
  await transition("Close recall", "The organizational case is complete");
  expect(
    await call<Recall>(page, "GET", `${api}/recalls/${recorded.id}`),
  ).toMatchObject({ status: "closed", hold: true, active: true });
  await expect(
    page.getByRole("button", { name: `Outbound hold · ${title}`, exact: true }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Prepare follow-up task", exact: true })
    .click();
  const taskLink = page.getByRole("link", {
    name: "Open follow-up task",
    exact: true,
  });
  await expect(taskLink).toHaveAttribute(
    "href",
    /\/work\/tasks\?task=[a-f0-9-]+$/,
  );
  const taskId = new URL(
    (await taskLink.getAttribute("href"))!,
    page.url(),
  ).searchParams.get("task");
  expect(
    await call<{ id: string }>(
      page,
      "POST",
      `${api}/recalls/${recorded.id}/task`,
      {},
    ),
  ).toEqual({ id: taskId });

  await page.goto(
    `${root}/articles/${secondary.id}?safetyPane=recalls&recall=${recorded.id}`,
  );
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  await transition("Lift outbound hold", "Synthetic explicit removal");
  expect(
    await call<Recall>(page, "GET", `${api}/recalls/${recorded.id}`),
  ).toMatchObject({ status: "closed", hold: false, active: false });
  await expect(
    page.getByRole("button", { name: `Outbound hold · ${title}`, exact: true }),
  ).toHaveCount(0);
});
