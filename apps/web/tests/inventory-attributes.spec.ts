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
    api: "/api/projects/" + projectId + "/inventory",
    inventory: "/p/" + projectId + "/inventory",
  };
}

async function request<T>(
  page: Page,
  method: "GET" | "POST" | "PATCH" | "PUT",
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
type RecordRef = { id: string; version: number; name: string };
type Article = RecordRef & { attributeQuality: string };
type DefinitionDetail = RecordRef & { options: RecordRef[] };

async function fixture(
  page: Page,
  api: string,
  key: string,
  definition: object,
) {
  const group = await request<RecordRef>(
    page,
    "POST",
    api + "/attribute-groups",
    {
      code: "GROUP-" + key,
      name: "Synthetic engineering " + key,
    },
  );
  return request<RecordRef>(page, "POST", api + "/attributes", {
    groupId: group.id,
    code: "DEF-" + key,
    name: "Engineering fixture " + key,
    kind: "text",
    ...definition,
  });
}
async function category(
  page: Page,
  api: string,
  name: string,
  parentId: string | null = null,
) {
  return request<RecordRef>(page, "POST", api + "/categories", {
    name,
    parentId,
    sortOrder: 0,
  });
}
const measuredValue = (number: string) => ({
  kind: "measurement",
  number,
  unitCode: "cm",
});

test("manages attribute groups, typed definitions and stable selection options with personal columns", async ({
  page,
}) => {
  const { api, inventory } = paths();
  const key = Date.now().toString();
  const groupName = "Engineering group " + key;
  const definitionName = "Selected finish " + key;
  const code = "SURFACE-" + key;
  await signIn(page);
  await page.goto(inventory + "/attributes");
  await expect(
    page.getByRole("heading", { name: "Article attributes", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "New attribute group", exact: true })
    .click();
  const newGroup = page.getByRole("dialog", {
    name: "New attribute group",
    exact: true,
  });
  await newGroup.getByLabel("Code", { exact: true }).fill("GROUP-" + key);
  await newGroup.getByLabel("Name", { exact: true }).fill(groupName);
  await newGroup.getByRole("button", { name: "Save", exact: true }).click();
  await expect(newGroup).toHaveCount(0);
  const group = (
    await request<{ items: RecordRef[] }>(
      page,
      "GET",
      api + "/attribute-groups?q=" + encodeURIComponent(groupName),
    )
  ).items[0]!;

  await page
    .getByRole("button", { name: "New attribute", exact: true })
    .click();
  const newAttribute = page.getByRole("dialog", {
    name: "New attribute",
    exact: true,
  });
  await newAttribute.getByLabel("Code", { exact: true }).fill(code);
  await newAttribute.getByLabel("Name", { exact: true }).fill(definitionName);
  await newAttribute
    .getByLabel("Data type", { exact: true })
    .selectOption("single");
  await newAttribute
    .getByLabel("Attribute group", { exact: true })
    .selectOption(group.id);
  await newAttribute.getByLabel("Filterable", { exact: true }).check();
  await newAttribute.getByRole("button", { name: "Save", exact: true }).click();
  await expect(newAttribute).toHaveCount(0);
  const definition = (
    await request<{ items: RecordRef[] }>(
      page,
      "GET",
      api + "/attributes?q=" + code,
    )
  ).items[0]!;
  await page
    .getByRole("button", { name: code + " · " + definitionName, exact: true })
    .click();
  await page.getByRole("tab", { name: "Options", exact: true }).click();
  await page.getByRole("button", { name: "New option", exact: true }).click();
  const optionDialog = page.getByRole("dialog", {
    name: "New option",
    exact: true,
  });
  await optionDialog.getByLabel("Code", { exact: true }).fill("BLUE");
  await optionDialog.getByLabel("Name", { exact: true }).fill("Blue");
  await optionDialog.getByText("Translations (0)", { exact: true }).click();
  await optionDialog.getByLabel("Language code", { exact: true }).fill("en");
  await optionDialog
    .getByRole("button", { name: "Add translation", exact: true })
    .click();
  await optionDialog
    .getByLabel("Name (en)", { exact: true })
    .fill("Blue translated");
  await optionDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(optionDialog).toHaveCount(0);
  const found = await request<DefinitionDetail>(
    page,
    "GET",
    api + "/attributes/" + definition.id,
  );
  await expect(
    page.getByRole("button", { name: "Edit option Blue translated" }),
  ).toBeVisible();
  expect(found.options).toMatchObject([
    { name: "Blue", translations: { en: { name: "Blue translated" } } },
  ]);

  await page.getByText("Columns and sorting", { exact: true }).click();
  const unitColumn = page.getByRole("checkbox", { name: "Unit", exact: true });
  const visibility = !(await unitColumn.isChecked());
  await unitColumn.setChecked(visibility);
  await expect
    .poll(async () => {
      const { preference } = await request<{
        preference: { columns: { id: string; visible: boolean }[] } | null;
      }>(page, "GET", api + "/attribute-list-preference");
      return preference?.columns.find(({ id }) => id === "unitCode")?.visible;
    })
    .toBe(visibility);
  await page.reload();
  await expect(
    page.getByRole("columnheader", { name: "Unit", exact: true }),
  ).toHaveCount(visibility ? 1 : 0);
});

test("shows required values and default conflicts and shares edits between quick and full article views", async ({
  page,
}) => {
  const { api, inventory } = paths();
  const key = Date.now().toString();
  const sku = "ATTR-SHARED-" + key;
  const fieldLabel = "Cable length " + key;
  await signIn(page);
  const definition = await fixture(page, api, key, {
    name: fieldLabel,
    kind: "measurement",
    precision: 3,
    unitCode: "cm",
  });
  const groupA = await category(page, api, "Fixture A " + key);
  const groupB = await category(page, api, "Fixture B " + key);
  for (const [group, number] of [
    [groupA, "800"],
    [groupB, "500"],
  ] as const) {
    await request(
      page,
      "PUT",
      api + "/categories/" + group.id + "/attribute-rules",
      {
        version: group.version,
        rules: [
          {
            definitionId: definition.id,
            required: true,
            inherit: true,
            sortOrder: 0,
            defaultValue: measuredValue(number),
          },
        ],
      },
    );
  }
  const created = await request<Article>(page, "POST", api + "/articles", {
    sku,
    name: sku,
    unit: "piece",
    categoryIds: [groupA.id, groupB.id],
  });
  expect(created.attributeQuality).toBe("conflict");

  await page.goto(inventory);
  await page.getByLabel("Search articles", { exact: true }).fill(sku);
  await page
    .getByRole("button", { name: sku + " · " + sku, exact: true })
    .click();
  await page.getByRole("tab", { name: "Attributes", exact: true }).click();
  await expect(
    page.getByText(
      "The categories supply conflicting defaults. Choose the article value explicitly.",
      { exact: true },
    ),
  ).toBeVisible();
  const field = page.getByLabel(fieldLabel + " (required)", { exact: true });
  await field.fill("725.2511");
  await expect(
    page.getByText("The value has too many decimal places.", { exact: true }),
  ).toBeVisible();
  await field.fill("725.25");
  await page
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await expect(page).toHaveURL(inventory + "/articles/" + created.id);
  await page
    .getByRole("button", {
      name: "Attributes and characteristics",
      exact: true,
    })
    .click();
  await expect(field).toHaveValue("725.25");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(async () => {
      return await request<{ items: { value: object | null }[] }>(
        page,
        "GET",
        api + "/articles/" + created.id + "/attributes",
      );
    })
    .toMatchObject({ items: [{ value: measuredValue("725.25") }] });
  for (const width of [320, 390, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(field).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
});

test("applies typed attribute filters with ordinary article pagination", async ({
  page,
}) => {
  const { api, inventory } = paths();
  const key = Date.now().toString();
  const first = "NUM-LOW-" + key;
  const match = "NUM-HIGH-" + key;
  await signIn(page);
  const definition = await fixture(page, api, key, {
    kind: "integer",
    name: "Socket count " + key,
    filterable: true,
  });
  for (const [sku, number] of [
    [first, "1"],
    [match, "5"],
  ]) {
    await request(page, "POST", api + "/articles", {
      sku,
      name: sku,
      unit: "piece",
      attributes: [
        { definitionId: definition.id, value: { kind: "integer", number } },
      ],
    });
  }
  await page.goto(inventory);
  await openArticleFilterGroup(page, "Filter by attributes");
  await page
    .getByLabel("Filter attribute", { exact: true })
    .selectOption(definition.id);
  await page.getByLabel("Condition", { exact: true }).selectOption("range");
  await page.getByLabel("Minimum", { exact: true }).fill("5");
  await page.getByLabel("Maximum", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Add filter", exact: true }).click();
  await page
    .getByRole("button", { name: "Apply attribute filters", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: match + " · " + match, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: first + " · " + first, exact: true }),
  ).toHaveCount(0);
});

test("configures inheritable category rules and saves a multiselection from the proposed default", async ({
  page,
}) => {
  const { api, inventory } = paths();
  const key = Date.now().toString();
  const categoryName = "Rule category " + key;
  const childName = "Rule child " + key;
  const definitionName = "Filter formats " + key;
  const sku = "ATTR-OPTIONS-" + key;
  await signIn(page);
  const definition = await fixture(page, api, key, {
    name: definitionName,
    kind: "multi",
    minOptions: 1,
    maxOptions: 2,
  });
  const a = await request<RecordRef>(
    page,
    "POST",
    api + "/attributes/" + definition.id + "/options",
    { code: "MESH", name: "Mesh" },
  );
  const b = await request<RecordRef>(
    page,
    "POST",
    api + "/attributes/" + definition.id + "/options",
    { code: "FOAM", name: "Foam" },
  );
  const parent = await category(page, api, categoryName);
  const child = await category(page, api, childName, parent.id);
  const record = await request<Article>(page, "POST", api + "/articles", {
    sku,
    name: sku,
    unit: "piece",
    categoryIds: [child.id],
  });
  await page.goto(inventory);
  await page.getByRole("button", { name: "Actions for " + categoryName, exact: true }).click();
  await page.getByRole("menuitem", { name: "Attributes", exact: true }).click();
  const rules = page.getByRole("dialog", {
    name: "Category attributes",
    exact: true,
  });
  await rules
    .getByLabel("Attribute", { exact: true })
    .selectOption(definition.id);
  await rules
    .getByRole("button", { name: "Add attribute", exact: true })
    .click();
  await rules.getByLabel("Required attribute", { exact: true }).check();
  await rules.getByLabel("Inherit in subcategories", { exact: true }).check();
  await rules.getByRole("checkbox", { name: "Mesh", exact: true }).check();
  await rules.getByRole("checkbox", { name: "Foam", exact: true }).check();
  await rules.getByRole("button", { name: "Save rules", exact: true }).click();
  await expect(rules).toHaveCount(0);

  await page.goto(inventory + "/articles/" + record.id);
  await page
    .getByRole("button", {
      name: "Attributes and characteristics",
      exact: true,
    })
    .click();
  await page.getByRole("button", { name: "Use default", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Mesh", exact: true }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Foam", exact: true }),
  ).toBeChecked();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(async () => {
      return await request<{
        quality: string;
        items: { value: object | null }[];
      }>(page, "GET", api + "/articles/" + record.id + "/attributes");
    })
    .toMatchObject({
      quality: "complete",
      items: [
        {
          value: { kind: "multi", optionIds: [a.id, b.id].sort() },
        },
      ],
    });
});
