import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic Inventory project",
);

type RecordRef = { id: string; name: string };
type Article = RecordRef & {
  sku: string;
  ean: string | null;
  positions: { id: string; location: string }[];
};
type SavedGroup = {
  group: RecordRef & { active: boolean };
  variants: { articleId: string; sku: string; ean: string | null }[];
};

async function request<T>(
  page: Page,
  method: "GET" | "POST",
  path: string,
  data?: object,
): Promise<T> {
  const response = await page.request.fetch(path, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  expect(response.status(), method + " " + path).toBe(200);
  return response.json();
}

function leadingZeroGtin(seed: string) {
  const base = "0" + seed.slice(-11);
  const sum = Array.from(base).reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3),
    0,
  );
  return base + ((10 - (sum % 10)) % 10);
}

test("previews explicit variant creation, preserves fixed choices and separate stock, and archives the group", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const inventory = `/p/${projectId}/inventory`;
  const api = `/api/projects/${projectId}/inventory`;
  const key = Date.now().toString();
  const groupName = "Synthetic variant group " + key;
  const finish = "Variant finish " + key;
  const fit = "Variant fit " + key;
  const sku = "VARIANT-BLUE-" + key;
  const secondSku = "VARIANT-GREEN-" + key;
  const ean = leadingZeroGtin(key);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  const attributes = await request<RecordRef>(
    page,
    "POST",
    api + "/attribute-groups",
    {
      code: "VAR-ATTR-" + key,
      name: "Synthetic options " + key,
    },
  );
  async function axis(code: string, name: string, names: string[]) {
    const definition = await request<RecordRef>(
      page,
      "POST",
      api + "/attributes",
      {
        groupId: attributes.id,
        code: code + "-" + key,
        name,
        kind: "single",
        variantAxis: true,
      },
    );
    for (const option of names) {
      await request<RecordRef>(
        page,
        "POST",
        api + "/attributes/" + definition.id + "/options",
        {
          code: option.toUpperCase(),
          name: option,
        },
      );
    }
  }
  await axis("FINISH", finish, ["Blue", "Green"]);
  await axis("FIT", fit, ["Standard"]);
  await page.goto(inventory + "/variant-groups");
  await expect(
    page.getByRole("heading", { name: "Variant groups", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Create variant group", exact: true })
    .click();
  const create = page.getByRole("dialog", { name: "Create variant group" });
  await create.getByLabel("Name", { exact: true }).fill(groupName);
  await create.getByLabel("Group code", { exact: true }).fill("TEST-" + key);
  await expect(create.getByLabel("Base unit", { exact: true })).toHaveValue(
    "piece",
  );
  await create.getByRole("checkbox", { name: finish, exact: true }).check();
  await create.getByRole("checkbox", { name: fit, exact: true }).check();
  await create
    .getByRole("button", { name: "Create group", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: groupName, exact: true }),
  ).toBeVisible();
  const groupUrl = page.url();
  const groupId = new URL(groupUrl).pathname.split("/").at(-1)!;
  await expect(
    page.getByRole("heading", { name: "Group attributes", exact: true }),
  ).toBeVisible();

  await page.setViewportSize({ width: 320, height: 920 });
  const generator = page.getByRole("region", {
    name: "Generate variants",
    exact: true,
  });
  for (const option of ["Blue", "Green", "Standard"])
    await generator
      .getByRole("checkbox", { name: option, exact: true })
      .check();
  await generator
    .getByRole("button", { name: "Preview combinations", exact: true })
    .click();
  await expect(
    generator.getByRole("heading", { name: "Variant preview", exact: true }),
  ).toBeFocused();
  await expect(
    generator.getByRole("button", {
      name: "Create selected variants",
      exact: true,
    }),
  ).toBeDisabled();
  expect(
    (await request<SavedGroup>(page, "GET", api + "/variant-groups/" + groupId))
      .variants,
  ).toEqual([]);
  await generator.getByRole("checkbox", { name: /^Create .*Blue/ }).check();
  await generator.getByRole("checkbox", { name: /^Create .*Green/ }).check();
  await generator.getByRole("textbox", { name: /^SKU for .*Blue/ }).fill(sku);
  await generator
    .getByRole("textbox", { name: /^SKU for .*Green/ })
    .fill(sku.toLowerCase());
  await expect(
    generator.getByText("Each new variant needs its own SKU."),
  ).toBeVisible();
  await expect(
    generator.getByRole("button", {
      name: "Create selected variants",
      exact: true,
    }),
  ).toBeDisabled();
  await generator.getByRole("checkbox", { name: /^Create .*Green/ }).uncheck();
  await generator
    .getByRole("textbox", { name: /^EAN \/ GTIN for .*Blue/ })
    .fill(ean);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
  await generator.getByLabel("Activate new variants immediately after validation", { exact: true }).check();
  await generator
    .getByRole("button", { name: "Create selected variants", exact: true })
    .click();
  await expect(
    generator.getByRole("status").filter({ hasText: "One variant created." }),
  ).toBeVisible();
  const saved = await request<SavedGroup>(
    page,
    "GET",
    api + "/variant-groups/" + groupId,
  );
  expect(saved.variants).toHaveLength(1);
  expect(saved.variants[0]).toMatchObject({ sku, ean });
  const child = await request<Article>(
    page,
    "GET",
    api + "/articles/" + saved.variants[0]!.articleId,
  );
  expect(child.positions).toEqual([]);

  await generator
    .getByRole("button", { name: "Preview combinations", exact: true })
    .click();
  await expect(
    generator.getByText("Already exists", { exact: true }),
  ).toBeVisible();
  await generator.getByRole("checkbox", { name: /^Create .*Green/ }).check();
  await generator
    .getByRole("textbox", { name: /^SKU for .*Green/ })
    .fill(secondSku);
  await generator.getByLabel("Activate new variants immediately after validation", { exact: true }).check();
  await generator
    .getByRole("button", { name: "Create selected variants", exact: true })
    .click();
  await expect(
    generator.getByRole("status").filter({ hasText: "One variant created." }),
  ).toBeVisible();
  const both = await request<SavedGroup>(
    page,
    "GET",
    api + "/variant-groups/" + groupId,
  );
  expect(both.variants).toHaveLength(2);
  const second = await request<Article>(
    page,
    "GET",
    api +
      "/articles/" +
      both.variants.find((variant) => variant.sku === secondSku)!.articleId,
  );
  expect(second.ean).toBeNull();
  expect(second.positions).toEqual([]);

  const location = "Synthetic variant warehouse";
  async function receive(article: Article, amount: number) {
    const updated = await request<Article>(
      page,
      "POST",
      api + "/articles/" + article.id + "/positions",
      { location },
    );
    const position = updated.positions.find(
      (row) => row.location === location,
    )!;
    await request(page, "POST", api + "/items/" + position.id + "/movements", {
      externalKey: "VAR-RECEIPT-" + amount + "-" + key,
      kind: "receipt",
      delta: amount,
      reason: "Synthetic per-variant stock",
    });
    return position.id;
  }
  expect(await receive(child, 3)).not.toBe(await receive(second, 7));

  async function openChild(article: Article) {
    await page
      .getByRole("list", { name: "Variant articles", exact: true })
      .getByRole("link", { name: article.name, exact: true })
      .click();
    await expect(page).toHaveURL(inventory + "/articles/" + article.id);
  }

  await openChild(child);
  await expect(
    page.getByRole("heading", { name: child.name, exact: true }),
  ).toBeFocused();

  await page.setViewportSize({ width: 390, height: 900 });
  await page
    .getByRole("combobox", { name: "Article sections", exact: true })
    .selectOption("variants");
  await expect(
    page.getByRole("link", { name: groupName, exact: true }),
  ).toHaveAttribute("href", new URL(groupUrl).pathname);
  await page
    .getByRole("combobox", { name: "Article sections", exact: true })
    .selectOption("attributes");
  await expect(
    page.getByText("This value is fixed by the variant combination.", {
      exact: true,
    }),
  ).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Clear value", exact: true }),
  ).toHaveCount(0);

  await page.setViewportSize({ width: 761, height: 900 });
  async function checkStock(expected: number, other: number) {
    await page
      .getByRole("button", { name: "Stock positions", exact: true })
      .click();
    const stock = page.getByRole("row").filter({ hasText: location });
    await expect(
      stock.getByRole("cell", { name: expected + " piece", exact: true }),
    ).toHaveCount(2);
    await expect(
      stock.getByRole("cell", { name: other + " piece", exact: true }),
    ).toHaveCount(0);
  }
  await checkStock(3, 7);
  await page.getByRole("button", { name: "Variants", exact: true }).click();
  await page.getByRole("link", { name: groupName, exact: true }).click();
  await openChild(second);
  await checkStock(7, 3);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(inventory);
  await page.getByLabel("Search articles", { exact: true }).fill(sku);
  await page
    .getByRole("button", { name: sku + " · " + child.name, exact: true })
    .click();
  await page.getByRole("tab", { name: "Variants", exact: true }).click();
  await page.getByRole("link", { name: groupName, exact: true }).click();
  await expect(page).toHaveURL(groupUrl);

  await page.getByRole("button", { name: "Edit group", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit variant group" });
  await editor
    .getByRole("checkbox", { name: "Group active", exact: true })
    .uncheck();
  await editor
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(page.getByText("Archived", { exact: true })).toBeVisible();
  await expect(generator).toHaveCount(0);
  await expect(
    page
      .getByRole("list", { name: "Variant articles", exact: true })
      .getByRole("link", { name: child.name }),
  ).toBeVisible();
});
