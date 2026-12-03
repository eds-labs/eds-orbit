import { existsSync, readFileSync } from "node:fs";
import type { RelationView } from "../../../packages/schemas/src/inventory-relations.ts";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic Inventory project",
);

type Ref = { id: string; version: number };
async function request<T>(
  page: Page,
  method: "GET" | "POST" | "PUT",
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

test("shares the relation draft between article views and resolves live group recommendations", async ({
  page,
}, testInfo) => {
  const { projectId, independentProjectId } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as {
    projectId: string;
    independentProjectId?: string;
  };
  const root = `/p/${projectId}/inventory`;
  const api = `/api/projects/${projectId}/inventory`;
  const key = Date.now().toString();
  const variantSku = `REL-VARIANT-${key}`;
  const variantName = `Synthetic related variant ${key}`;
  const groupName = `Synthetic relation group ${key}`;
  const partName = `Synthetic maintenance accessory ${key}`;
  const partSku = `REL-ACCESSORY-${key}`;
  const extraName = `Synthetic handle ${key}`;
  const extraSku = `REL-HANDLE-${key}`;
  const secondName = `Synthetic attachment ${key}`;
  const secondSku = `REL-ATTACHMENT-${key}`;

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  async function create(name: string, sku: string) {
    return request<Ref>(page, "POST", `${api}/articles`, {
      name,
      sku,
      baseUnitCode: "piece",
      activate: true,
    });
  }
  const part = await create(partName, partSku);
  const extra = await create(extraName, extraSku);
  await create(secondName, secondSku);
  const attributeGroup = await request<Ref>(
    page,
    "POST",
    `${api}/attribute-groups`,
    { code: `REL-AX-${key}`, name: "Relation fixture axes" },
  );
  const axis = await request<Ref>(page, "POST", `${api}/attributes`, {
    groupId: attributeGroup.id,
    code: `REL-COLOR-${key}`,
    name: "Colour",
    kind: "single",
    variantAxis: true,
  });
  const option = await request<Ref>(
    page,
    "POST",
    `${api}/attributes/${axis.id}/options`,
    { code: "GRAY", name: "Gray" },
  );
  const { group } = await request<{ group: Ref }>(
    page,
    "POST",
    `${api}/variant-groups`,
    {
      code: `REL-GROUP-${key}`,
      name: groupName,
      baseUnitCode: "piece",
      axisIds: [axis.id],
    },
  );
  const { variants } = await request<{ variants: [{ articleId: string }] }>(
    page,
    "POST",
    `${api}/variant-groups/${group.id}/apply`,
    {
      version: group.version,
      activate: true,
      variants: [
        { optionIds: [option.id], sku: variantSku, name: variantName },
      ],
    },
  );
  const id = variants[0].articleId;
  const sourceRelations = `${api}/articles/${id}/relations`;
  const groupRelations = `${api}/variant-groups/${group.id}/relations`;

  await page.goto(`${root}/articles/${part.id}`);
  await page
    .getByRole("button", { name: "Images and media", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Upload images", exact: true })
    .click();
  const upload = page.getByRole("dialog", {
    name: "Upload files",
    exact: true,
  });
  await upload.getByLabel("Choose file", { exact: true }).setInputFiles({
    name: "relation-accessory.png",
    mimeType: "image/png",
    buffer: readFileSync(
      new URL(
        "../../api/tests/fixtures/social/photo-800x600.png",
        import.meta.url,
      ),
    ),
  });
  await upload.getByRole("button", { name: "Save", exact: true }).click();
  await expect(upload).toBeHidden();
  await page
    .getByRole("button", { name: "Set as main image", exact: true })
    .click();
  await expect(
    page
      .getByRole("list", { name: "Media order" })
      .getByText("Main image", { exact: true }),
  ).toBeVisible();

  async function pick(sku: string) {
    await page
      .getByRole("button", { name: "Add related article", exact: true })
      .click();
    const picker = page.getByRole("dialog", { name: "Choose related article" });
    await picker.getByLabel("Search for related articles").fill(sku);
    await picker.getByRole("button", { name: "Search", exact: true }).click();
    await picker
      .getByRole("button", { name: `Select ${sku}`, exact: true })
      .click();
    await expect(picker).toHaveCount(0);
  }
  async function save(path: string) {
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" && response.url().endsWith(path),
    );
    await page
      .getByRole("button", { name: "Save relationships", exact: true })
      .click();
    expect((await saved).status()).toBe(200);
  }
  const editor = page.getByRole("button", {
    name: "Edit relationships",
    exact: true,
  });
  const effective = page.getByRole("list", { name: "Effective relationships" });
  const own = page.getByRole("list", { name: "Own relationships" });

  await page.goto(`/p/${projectId}/inventory/variant-groups/${group.id}`);
  await page
    .getByRole("button", { name: "Group recommendations", exact: true })
    .click();
  await editor.click();
  await pick(partSku);
  await save(groupRelations);

  await page.goto(root);
  await page.getByLabel("Search articles", { exact: true }).fill(variantSku);
  const row = page.getByRole("row", { name: new RegExp(variantSku) });
  await row
    .getByRole("button", {
      name: `${variantSku} · ${variantName}`,
      exact: true,
    })
    .click();
  const quick = page.getByRole("region", { name: "Article quick details" });
  await quick.getByRole("tab", { name: "Relationships", exact: true }).click();
  await expect(effective.getByRole("link", { name: partName })).toBeVisible();
  const preview = effective
    .getByRole("listitem")
    .filter({ hasText: partSku })
    .locator("img");
  await expect(preview).toBeVisible();
  await expect
    .poll(() =>
      preview.evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0);
  if (independentProjectId) {
    const src = await preview.getAttribute("src");
    expect(src).toContain("view=thumbnail");
    const inaccessible = await page.request.get(
      src!.replace(projectId, independentProjectId),
    );
    expect(inaccessible.status()).toBe(404);
  }

  await expect(
    effective.getByRole("link", { name: "Group recommendation" }),
  ).toBeVisible();
  await editor.click();
  await pick(extraSku);
  await pick(secondSku);
  const moveUp = own.getByRole("button", {
    name: `Move up · ${secondSku}`,
    exact: true,
  });
  await moveUp.focus();
  await moveUp.press("Enter");
  await expect(
    own.getByRole("listitem").first().getByRole("link", { name: secondName }),
  ).toBeVisible();
  const note = own.getByLabel(`Internal note · ${extraSku}`, { exact: true });
  await note.fill("Check mounting bracket before shipment.");
  await page
    .getByRole("button", {
      name: `Exclude group recommendation ${partSku}`,
      exact: true,
    })
    .click();
  await quick
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/articles/${id}$`));
  await expect(note).toHaveValue("Check mounting bracket before shipment.");
  await expect(
    page.getByRole("button", {
      name: `Restore inherited recommendation ${partSku}`,
      exact: true,
    }),
  ).toBeVisible();
  await save(sourceRelations);
  await expect(effective.getByRole("link").first()).toHaveText(secondName);

  await expect(effective.getByRole("link", { name: partName })).toHaveCount(0);
  await page
    .getByRole("button", {
      name: `Restore inherited recommendation ${partSku}`,
      exact: true,
    })
    .click();
  await save(sourceRelations);
  await expect(effective.getByRole("link", { name: partName })).toBeVisible();

  await note.fill("Locally edited note that must remain visible.");
  const current = await request<RelationView>(page, "GET", sourceRelations);
  await request<RelationView>(page, "PUT", sourceRelations, {
    version: current.version,
    groupVersion: current.groupVersion,
    entries: current.own.map(({ kind, target, active, note: oldNote }) => ({
      kind,
      targetId: target.id,
      active,
      note: target.id === extra.id ? "Concurrent edit" : oldNote,
    })),
    replaceKinds: current.replaceKinds,
    exclusions: current.exclusions,
  });
  const rejected = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().endsWith(sourceRelations),
  );
  await page
    .getByRole("button", { name: "Save relationships", exact: true })
    .click();
  expect((await rejected).status()).toBe(409);
  await expect(page.getByText(/your draft is still here/i)).toBeVisible();
  await expect(note).toHaveValue(
    "Locally edited note that must remain visible.",
  );
  await page
    .getByRole("button", { name: "Discard draft", exact: true })
    .click();

  await effective.getByRole("link", { name: partName }).click();
  await expect(page).toHaveURL(new RegExp(`/articles/${part.id}$`));
  await page
    .getByRole("button", { name: "Relationships", exact: true })
    .click();
  await page.getByLabel("View", { exact: true }).selectOption("incoming");
  await expect(
    effective.getByRole("link", { name: variantName }),
  ).toBeVisible();
  await expect(editor).toHaveCount(0);

  if (independentProjectId) {
    const denied = await page.request.get(
      `/api/projects/${independentProjectId}/inventory/articles/${id}/relations`,
    );
    expect(denied.status()).toBe(404);
    expect(await denied.text()).not.toContain(variantName);
    const search = await page.request.get(
      `/api/projects/${independentProjectId}/inventory/relation-targets?q=${encodeURIComponent(key)}&pageSize=1`,
    );
    expect(search.status()).toBe(404);
    expect(await search.text()).not.toContain(partSku);
  }

  const firstPage = await request<{ total: number; items: Ref[] }>(
    page,
    "GET",
    `${api}/relation-targets?q=${key}&pageSize=1`,
  );
  const nextPage = await request<{ total: number; items: Ref[] }>(
    page,
    "GET",
    `${api}/relation-targets?q=${key}&pageSize=1&page=2`,
  );
  expect(firstPage.total).toBe(4);
  expect(nextPage.total).toBe(firstPage.total);
  expect(nextPage.items[0]?.id).not.toBe(firstPage.items[0]?.id);

  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      effective.getByRole("link", { name: variantName }),
    ).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(
      1,
    );
    if (width === 320 || width === 390 || width === 2560)
      await page.screenshot({
        path: testInfo.outputPath(`relation-reverse-${width}.png`),
      });
  }
});

test("edits one compatibility pair from either article and retains unrelated article changes", async ({
  page,
}) => {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const root = `/p/${projectId}/inventory/articles`;
  const api = `/api/projects/${projectId}/inventory/articles`;
  const key = Date.now().toString();
  const firstName = `Synthetic compatible source ${key}`;
  const revisedName = `Synthetic revised compatible source ${key}`;
  const secondName = `Synthetic compatible target ${key}`;
  const firstSku = `REL-COMP-A-${key}`;
  const secondSku = `REL-COMP-B-${key}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  async function create(name: string, sku: string) {
    return request<Ref>(page, "POST", api, {
      name,
      sku,
      baseUnitCode: "piece",
      activate: true,
    });
  }
  const first = await create(firstName, firstSku);
  const second = await create(secondName, secondSku);
  const edit = page.getByRole("button", {
    name: "Edit relationships",
    exact: true,
  });
  const save = page.getByRole("button", {
    name: "Save relationships",
    exact: true,
  });
  const effective = page.getByRole("list", { name: "Effective relationships" });
  async function openPairSection() {
    await page
      .getByRole("button", { name: "Relationships", exact: true })
      .click();
    await page
      .getByLabel("Relationship type", { exact: true })
      .selectOption("compatible");
  }

  await page.goto(`${root}/${first.id}`);
  const masterName = page.getByRole("textbox", { name: "Name", exact: true });
  await masterName.fill(revisedName);
  await openPairSection();
  await edit.click();
  await page
    .getByRole("button", { name: "Add related article", exact: true })
    .click();
  const picker = page.getByRole("dialog", { name: "Choose related article" });
  await picker.getByLabel("Search for related articles").fill(secondSku);
  await picker.getByRole("button", { name: "Search", exact: true }).click();
  await picker
    .getByRole("button", { name: `Select ${secondSku}`, exact: true })
    .click();
  await save.click();
  await expect(
    effective.getByRole("link", { name: secondName, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "General", exact: true }).click();
  await expect(masterName).toHaveValue(revisedName);
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: revisedName, exact: true, level: 1 }),
  ).toBeVisible();

  await openPairSection();
  await effective.getByRole("link", { name: secondName, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/articles/${second.id}$`));
  await openPairSection();
  await expect(
    effective.getByRole("link", { name: revisedName, exact: true }),
  ).toBeVisible();
  await edit.click();
  await page
    .getByLabel(`Internal note · ${firstSku}`, { exact: true })
    .fill("Compatibility reviewed for both catalog articles.");
  await save.click();
  await expect(
    effective.getByText("Compatibility reviewed for both catalog articles."),
  ).toBeVisible();
  const firstPair = await request<RelationView>(
    page,
    "GET",
    `${api}/${first.id}/relations?kind=compatible&direction=compatibility`,
  );
  const secondPair = await request<RelationView>(
    page,
    "GET",
    `${api}/${second.id}/relations?kind=compatible&direction=compatibility`,
  );
  expect(firstPair.items).toHaveLength(1);
  expect(secondPair.items).toHaveLength(1);
  expect(secondPair.items[0]?.id).toBe(firstPair.items[0]?.id);
  expect(firstPair.items[0]?.note).toBe(
    "Compatibility reviewed for both catalog articles.",
  );
  await page
    .getByRole("button", { name: `Archive ${firstSku}`, exact: true })
    .click();
  await save.click();
  await expect(
    page.getByText("No effective relationships", { exact: true }),
  ).toBeVisible();
  const archived = await request<RelationView>(
    page,
    "GET",
    `${api}/${first.id}/relations?kind=compatible&direction=compatibility`,
  );
  expect(archived.items).toEqual([]);
  expect(archived.own).toContainEqual(
    expect.objectContaining({ id: firstPair.items[0]?.id, active: false }),
  );
});
