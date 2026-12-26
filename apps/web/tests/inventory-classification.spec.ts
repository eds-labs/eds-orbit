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
  method: "GET" | "POST" | "PATCH",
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

type Managed = {
  id: string;
  name: string;
  version: number;
  active: boolean;
};
type Article = {
  id: string;
  sku: string;
  name: string;
  version: number;
  itemGroup: (Managed & { groupNumber: string }) | null;
  tags: (Managed & { color: string })[];
};
type Directory<T> = { items: T[] };

async function createGroup(page: Page, name: string) {
  await page
    .getByRole("button", { name: "Create item group", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Create item group",
    exact: true,
  });
  await dialog.getByLabel("Item group name", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

async function createTag(page: Page, name: string, color: string) {
  await page
    .getByRole("button", { name: "Create article tag", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Create article tag",
    exact: true,
  });
  await dialog.getByLabel("Tag name", { exact: true }).fill(name);
  await dialog.getByLabel("Color", { exact: true }).selectOption(color);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test("classifies an article in a shared quick and full draft while keeping unsaved inputs", async ({
  page,
}) => {
  const { api, inventory } = paths();
  const key = Date.now();
  const sku = "CLS-" + key;
  const original = "Classification synthetic article " + key;
  const updated = "Edited classification article " + key;
  const groupName = "Article item group " + key;
  const tagName = "Reorder soon " + key;
  await signIn(page);
  const article = await request<Article>(page, "POST", api + "/articles", {
    sku,
    name: original,
    unit: "piece",
  });

  await page.goto(inventory);
  await page.getByLabel("Search articles", { exact: true }).fill(sku);
  await page
    .getByRole("button", { name: sku + " · " + original, exact: true })
    .click();
  await page.getByRole("tab", { name: "Master data", exact: true }).click();
  const masterName = page.getByRole("textbox", { name: "Name", exact: true });
  await masterName.fill(updated);
  await createGroup(page, groupName);
  await expect(masterName).toHaveValue(updated);
  await createTag(page, tagName, "pink");
  await expect(masterName).toHaveValue(updated);
  const classification = page.getByRole("group", {
    name: "Article classification",
    exact: true,
  });
  await expect(
    classification.getByRole("button", {
      name: "Remove " + tagName,
      exact: true,
    }),
  ).toBeVisible();

  await page
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await expect(page).toHaveURL(inventory + "/articles/" + article.id);
  await expect(masterName).toHaveValue(updated);
  await expect(
    classification.getByText(tagName, { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(async () =>
      request<Article>(page, "GET", api + "/articles/" + article.id),
    )
    .toMatchObject({
      name: updated,
      itemGroup: { name: groupName, active: true },
      tags: [{ name: tagName, color: "pink", active: true }],
    });

  const tags = await request<Directory<Managed>>(
    page,
    "GET",
    api + "/article-tags?q=" + encodeURIComponent(tagName),
  );
  const tag = tags.items[0]!;
  await request(page, "PATCH", api + "/article-tags/" + tag.id, {
    version: tag.version,
    active: false,
  });
  const replacement = await request<Managed>(
    page,
    "POST",
    api + "/article-tags",
    {
      name: "Replacement tag " + key,
      color: "blue",
    },
  );
  const external = await request<Managed>(page, "POST", api + "/article-tags", {
    name: "Concurrent tag " + key,
    color: "green",
  });

  await page.reload();
  await expect(
    classification.getByText(tagName + " · Inactive", { exact: true }),
  ).toBeVisible();
  await classification
    .getByRole("button", { name: "Remove " + tagName, exact: true })
    .click();
  await classification
    .getByLabel("Search article tags", { exact: true })
    .fill(replacement.name);
  await classification
    .getByLabel("Article tags", { exact: true })
    .selectOption(replacement.id);

  const current = await request<Article>(
    page,
    "GET",
    api + "/articles/" + article.id,
  );
  await request(page, "PATCH", api + "/articles/" + article.id, {
    version: current.version,
    tagIds: [tag.id, external.id],
  });
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Use the new version and keep my draft",
      exact: true,
    })
    .click();
  await expect(
    classification.getByText(replacement.name, { exact: true }),
  ).toBeVisible();
  await expect(
    classification.getByText(external.name, { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect
    .poll(async () => {
      const saved = await request<Article>(
        page,
        "GET",
        api + "/articles/" + article.id,
      );
      return saved.tags.map(({ id }) => id).sort();
    })
    .toEqual([replacement.id, external.id].sort());
});

test("manages item groups and colored article tags, with linked articles and reachable narrow layouts", async ({
  page,
}) => {
  const { api, inventory } = paths();
  const key = Date.now();
  const groupName = "Directory item group " + key;
  const tagName = "Directory tag " + key;
  const sku = "DIR-CLS-" + key;
  const articleName = "Directory classified article " + key;
  await signIn(page);
  await page.goto(inventory + "/item-groups");
  await expect(
    page.getByRole("heading", { name: "Item groups", exact: true }),
  ).toBeVisible();
  await createGroup(page, groupName);
  const group = (
    await request<Directory<Managed>>(
      page,
      "GET",
      api + "/item-groups?q=" + encodeURIComponent(groupName),
    )
  ).items[0]!;
  const article = await request<Article>(page, "POST", api + "/articles", {
    sku,
    name: articleName,
    unit: "piece",
    itemGroupId: group.id,
  });
  await page.reload();
  const groupRow = page.getByRole("row").filter({ hasText: groupName });
  await groupRow.getByRole("button").first().click();
  await page.getByRole("tab", { name: "Articles", exact: true }).click();
  await expect(
    page.getByRole("link", { name: articleName, exact: true }),
  ).toHaveAttribute("href", inventory + "/articles/" + article.id);
  await page.getByRole("tab", { name: "Master data", exact: true }).click();
  await page
    .getByRole("button", { name: "Edit item group", exact: true })
    .click();
  const editGroup = page.getByRole("dialog", {
    name: "Edit item group",
    exact: true,
  });
  await editGroup
    .getByLabel("Description", { exact: true })
    .fill("Changed from the group workspace");
  await editGroup.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editGroup).toHaveCount(0);

  await page.goto(inventory + "/article-tags");
  await expect(
    page.getByRole("heading", { name: "Article tags", exact: true }),
  ).toBeVisible();
  await createTag(page, tagName, "purple");
  const tagRow = page.getByRole("row").filter({ hasText: tagName });
  await tagRow.getByRole("button").first().click();
  await page
    .getByRole("button", { name: "Edit article tag", exact: true })
    .click();
  const editTag = page.getByRole("dialog", {
    name: "Edit article tag",
    exact: true,
  });
  await editTag.getByLabel("Color", { exact: true }).selectOption("yellow");
  await editTag.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editTag).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (
          await request<Directory<{ color: string }>>(
            page,
            "GET",
            api + "/article-tags?q=" + encodeURIComponent(tagName),
          )
        ).items[0]?.color,
    )
    .toBe("yellow");
  await page
    .getByRole("button", { name: "Create article tag", exact: true })
    .click();
  const conflict = page.getByRole("dialog", {
    name: "Create article tag",
    exact: true,
  });
  const attemptedName = tagName.toUpperCase();
  await conflict.getByLabel("Tag name", { exact: true }).fill(attemptedName);
  await conflict.getByRole("button", { name: "Create", exact: true }).click();
  await expect(
    conflict.getByText("This tag name is already in use.", { exact: true }),
  ).toBeVisible();
  await expect(conflict.getByLabel("Tag name", { exact: true })).toHaveValue(
    attemptedName,
  );
  await conflict.getByRole("button", { name: "Cancel", exact: true }).click();

  for (const appearance of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: appearance });
    for (const width of [320, 390, 759, 761, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(
        tagRow.getByText(tagName, { exact: true }).first(),
      ).toBeVisible();
      await expect
        .poll(async () =>
          page.evaluate(() => document.documentElement.scrollWidth),
        )
        .toBeLessThanOrEqual(width);
    }
  }
});

test("filters article groups and tag intersection and restores personal classification columns", async ({
  page,
}) => {
  const { api, inventory } = paths();
  const key = Date.now();
  const groupName = "Filter item group " + key;
  const tagged = "CLS-BOTH-" + key;
  const missing = "CLS-ONE-" + key;
  await signIn(page);
  const group = await request<Managed>(page, "POST", api + "/item-groups", {
    name: groupName,
  });
  const first = await request<Managed>(page, "POST", api + "/article-tags", {
    name: "Filter A " + key,
    color: "blue",
  });
  const second = await request<Managed>(page, "POST", api + "/article-tags", {
    name: "Filter B " + key,
    color: "orange",
  });
  await request(page, "POST", api + "/articles", {
    name: tagged,
    sku: tagged,
    unit: "piece",
    itemGroupId: group.id,
    tagIds: [first.id, second.id],
  });
  await request(page, "POST", api + "/articles", {
    name: missing,
    sku: missing,
    unit: "piece",
    itemGroupId: group.id,
    tagIds: [first.id],
  });

  await page.goto(inventory);
  await openArticleFilterGroup(page, "Filter by item group and tags");
  await page
    .getByLabel("Filter by item group", { exact: true })
    .selectOption(group.id);
  await page
    .getByLabel("Filter by tags", { exact: true })
    .selectOption(first.id);
  await page
    .getByLabel("Filter by tags", { exact: true })
    .selectOption(second.id);
  await expect(
    page.getByRole("button", { name: tagged + " · " + tagged, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: missing + " · " + missing, exact: true }),
  ).toHaveCount(0);

  await page.getByText("Columns and sorting", { exact: true }).click();
  for (const column of ["Item group number", "Item group", "Tags"]) {
    await page.getByRole("checkbox", { name: column, exact: true }).check();
  }
  await expect
    .poll(async () => {
      const result = await request<{
        preference: { columns: { id: string; visible: boolean }[] } | null;
      }>(page, "GET", api + "/article-list-preference");
      return result.preference?.columns
        .filter((column) => column.visible)
        .map((column) => column.id);
    })
    .toEqual(
      expect.arrayContaining(["itemGroupNumber", "itemGroupName", "tags"]),
    );
  await page.reload();
  await expect(
    page.getByRole("columnheader", { name: /Item group number/ }),
  ).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /^Tags/ })).toBeVisible();
  const filterLink = new URLSearchParams({
    itemGroupId: group.id.toUpperCase(),
    tagIds: [first.id.toUpperCase(), first.id, second.id].join(","),
  });
  await page.goto(inventory + "?" + filterLink);
  await expect(
    page.getByRole("button", { name: tagged + " · " + tagged, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: missing + " · " + missing, exact: true }),
  ).toHaveCount(0);
});
