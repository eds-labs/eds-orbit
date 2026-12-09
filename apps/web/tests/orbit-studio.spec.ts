import { existsSync } from "node:fs";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { test, expect, type Page, type Locator } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import type { StudioLayout } from "../../../packages/studio/src/layout.ts";

const enabled = process.env.E2E_STUDIO === "on";
test.skip(
  !["on", "off"].includes(process.env.E2E_STUDIO ?? "") || !existsSync(SEED),
  "requires isolated Studio browser acceptance",
);

const view = "inventory.article.general";
const evidence = resolve(".runtime/studio-evidence");

async function scenario(page: Page) {
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = "/api/projects/" + projectId;
  const articleResponse = await page.request.post(api + "/inventory/articles", {
    headers: { origin: new URL(page.url()).origin },
    data: {
      sku: "STUDIO-" + Date.now(),
      name: "Synthetic Studio article",
      baseUnitCode: "piece",
      ean: "4006381333931",
    },
  });
  expect(articleResponse.status()).toBe(200);
  const article = (await articleResponse.json()) as { id: string };
  return {
    projectId,
    articleEndpoint: api + "/inventory/articles/" + article.id,
    articlePath: "/p/" + projectId + "/inventory/articles/" + article.id,
    studio: api + "/studio/views/" + view,
  };
}

async function drag(
  page: Page,
  source: Locator,
  target: Locator,
  atTop = false,
) {
  await source.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  const start = await source.boundingBox();
  const end = await target.boundingBox();
  if (!start || !end)
    throw new Error("Missing visible drag source or destination");
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    end.x + end.width / 2,
    end.y + (atTop ? 4 : end.height / 2),
    { steps: 30 },
  );
  // Puck debounces resolution of iframe and nested drop zones.
  await page.waitForTimeout(330);
  await page.mouse.up();
}

test("flag off keeps the legacy article form and hides Studio", async ({
  page,
}) => {
  test.skip(enabled);
  const { articlePath, studio } = await scenario(page);
  await page.goto(articlePath);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "Synthetic Studio article",
  );
  await expect(page.getByLabel("Manufacturer part number (MPN)")).toBeVisible();
  await expect(
    page.getByLabel("Item condition", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Edit layout", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("[data-studio-layout]")).toHaveCount(0);
  expect((await page.request.get(studio + "/active")).status()).toBe(404);
});

test("designs, previews and publishes an editable article form in Orbit", async ({
  page,
}) => {
  test.skip(!enabled);
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1536, height: 1100 });
  const puckChunks = new Set<string>();
  if (process.env.E2E_STUDIO_PRODUCTION === "1") {
    const chunks = "apps/web/.next/static/chunks";
    for (const file of await readdir(chunks)) {
      if (!/\.(?:js|css)$/.test(file)) continue;
      const asset = await readFile(resolve(chunks, file));
      if (asset.includes("data-puck-overlay")) puckChunks.add(file);
    }
    expect(puckChunks.size).toBeGreaterThan(0);
  }
  const remote: string[] = [];
  const latePuckChunks = new Set<string>();
  const earlyEditorScripts: string[] = [];
  let openingEditor = false;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (/puck\.(?:run|com)|puckeditor\.com/.test(url.hostname))
      remote.push(url.hostname);
    const file = url.pathname.split("/").at(-1) ?? "";
    if (
      !openingEditor &&
      (puckChunks.has(file) || /puck.*(?:\.js|\.css)$/.test(file))
    ) {
      earlyEditorScripts.push(url.pathname);
    }
    if (openingEditor && puckChunks.has(file)) latePuckChunks.add(file);
  });
  const { projectId, articlePath, articleEndpoint, studio } =
    await scenario(page);
  await page.goto(articlePath);
  const layout = page.locator("[data-studio-layout]");
  await expect(layout.getByLabel("Name", { exact: true })).toHaveValue(
    "Synthetic Studio article",
  );
  await expect(layout.getByLabel("EAN / GTIN")).toHaveValue("4006381333931");
  const articleBefore = await (await page.request.get(articleEndpoint)).json();

  openingEditor = true;
  await page.getByRole("link", { name: "Edit layout", exact: true }).click();
  const library = page.getByRole("region", {
    name: "Component library",
    exact: true,
  });
  await expect(library).toBeVisible();
  const search = library.getByLabel("Find fields and components");
  await search.fill("gtin");
  await expect(
    library.getByTestId("drawer-item:field-erp.article.gtin"),
  ).toBeVisible();
  await expect(library.getByText("Placed", { exact: true })).toHaveCount(1);
  await search.fill("");

  const canvas = page
    .frameLocator("iframe")
    .getByTestId("dropzone:root:default-zone");
  await expect(canvas).toBeVisible();
  await drag(
    page,
    library.getByTestId("drawer-item:layout-group"),
    canvas.locator('[data-puck-component="sku"]'),
    true,
  );
  const group = canvas.locator("fieldset[data-puck-component]");
  await expect(group).toBeVisible();
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await title.fill("Studio acceptance");
  await title.press("Shift+Tab");
  await expect(
    page.getByRole("combobox", { name: "Width", exact: true }),
  ).toBeFocused();
  await page
    .getByRole("combobox", { name: "Width", exact: true })
    .selectOption("12");
  const groupSlot = group.locator("[data-puck-dropzone]");
  const nameComponent = canvas.locator('[data-puck-component="name"]');
  await nameComponent.click({ position: { x: 15, y: 12 } });
  await drag(
    page,
    page
      .frameLocator("iframe")
      .getByRole("button", { name: "Drag to reorder", exact: true }),
    groupSlot,
  );
  await expect(groupSlot.locator('[data-puck-component="name"]')).toBeVisible();
  await library
    .getByRole("button", { name: "Add Heading", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Published from Orbit Studio");
  // Puck groups edits into a single history entry after a short debounce.
  await page.waitForTimeout(300);
  await page
    .getByRole("combobox", { name: "Width", exact: true })
    .selectOption("8");
  const headingWidth = page.getByRole("combobox", {
    name: "Width",
    exact: true,
  });
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: /^undo$/i }).click();
  await expect(headingWidth).toHaveValue("12");
  await page.getByRole("button", { name: /^redo$/i }).click();
  await expect(headingWidth).toHaveValue("8");

  await library
    .getByRole("button", { name: "Add Divider", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Move up", exact: true })
    .press("Enter");
  await canvas.locator('[data-puck-component="gtin"]').click();
  await page
    .frameLocator("iframe")
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(canvas.locator('[data-puck-component="gtin"]')).toHaveCount(0);

  await group.click({ position: { x: 15, y: 12 } });
  await page.getByRole("link", { name: "Exit editor", exact: true }).click();
  const unsaved = page.getByRole("dialog");
  await expect(unsaved).toBeVisible();
  await unsaved
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  const save = page.getByRole("button", { name: "Save draft", exact: true });
  await expect(save).toBeEnabled();

  await search.scrollIntoViewIfNeeded();
  await mkdir(evidence, { recursive: true });
  await page.screenshot({
    path: resolve(evidence, "editor-desktop.png"),
    fullPage: true,
  });

  const draftRequest = page.waitForResponse(
    (response) =>
      response.url().endsWith(studio + "/draft") &&
      response.request().method() === "PUT",
  );
  await save.click();
  const draftResponse = await draftRequest;
  expect(draftResponse.status()).toBe(200);
  const { draft } = (await draftResponse.json()) as {
    draft: { layout: StudioLayout };
  };
  expect(JSON.stringify(draft.layout)).toContain("Published from Orbit Studio");
  expect(JSON.stringify(draft.layout)).toContain('"span":8');
  expect(JSON.stringify(draft.layout)).not.toContain("erp.article.gtin");
  expect(
    draft.layout.nodes.find((node) => node.kind === "group"),
  ).toMatchObject({
    children: expect.arrayContaining([
      expect.objectContaining({ fieldId: "erp.article.name" }),
    ]),
  });
  expect(
    await (await page.request.get(studio + "/active")).json(),
  ).toMatchObject({ source: "standard" });
  expect(await (await page.request.get(articleEndpoint)).json()).toEqual(
    articleBefore,
  );
  await page.reload();
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(
    page.getByRole("heading", {
      name: "Published from Orbit Studio",
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Show editor", exact: true }).click();

  const publication = page.waitForResponse(
    (response) =>
      response.url().endsWith(studio + "/publish") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Publish layout", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Publish", exact: true })
    .click();
  expect((await publication).status()).toBe(200);
  await page.getByRole("link", { name: "Exit editor", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(articlePath + "$"));
  await expect(
    layout.getByRole("heading", {
      name: "Published from Orbit Studio",
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  await expect(
    layout.getByRole("heading", {
      name: "Published from Orbit Studio",
      exact: true,
    }),
  ).toBeVisible();
  await expect(layout.getByLabel("EAN / GTIN")).toHaveCount(0);
  await page.screenshot({
    path: resolve(evidence, "published-desktop.png"),
    fullPage: true,
  });

  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(layout.getByLabel("Name", { exact: true })).toBeVisible();
  await page.screenshot({
    path: resolve(evidence, "published-tablet.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(layout.getByLabel("Name", { exact: true })).toBeVisible();
  const widths = await layout.evaluate((element) => ({
    width: element.clientWidth,
    content: element.scrollWidth,
  }));
  expect(widths.content).toBeLessThanOrEqual(widths.width + 1);
  await page.screenshot({
    path: resolve(evidence, "published-mobile.png"),
    fullPage: true,
  });

  await layout
    .getByLabel("Name", { exact: true })
    .fill("Edited through published Studio layout");
  const articleSaved = page.waitForResponse(
    (response) =>
      response.url().endsWith(articleEndpoint) &&
      response.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  expect((await articleSaved).status()).toBe(200);
  expect(await (await page.request.get(articleEndpoint)).json()).toMatchObject({
    name: "Edited through published Studio layout",
    ean: "4006381333931",
  });
  await page.setViewportSize({ width: 1536, height: 1100 });
  await page.goto("/manage/system/studio");
  await expect(
    page.getByRole("heading", { name: "Orbit Studio", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Project", { exact: true }).selectOption(projectId);
  await page.getByRole("link", { name: "Edit layout", exact: true }).click();
  await page
    .getByRole("button", { name: "Restore standard layout", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Restore standard layout" })
    .getByRole("button", { name: "Restore", exact: true })
    .click();
  await expect(
    page.getByText("Active · Standard layout", { exact: true }),
  ).toBeVisible();
  expect(
    await (await page.request.get(studio + "/active")).json(),
  ).toMatchObject({ source: "standard" });

  await page
    .getByRole("button", { name: "Layout versions", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Layout versions" })
    .getByRole("button", { name: "Restore", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Restore layout version" })
    .getByRole("button", { name: "Restore", exact: true })
    .click();
  await expect(
    page.getByText("Layout restored.", { exact: true }),
  ).toBeVisible();
  const restored = await (await page.request.get(studio + "/active")).json();
  expect(restored).toMatchObject({ source: "published", layout: draft.layout });
  expect(remote).toEqual([]);
  expect(earlyEditorScripts).toEqual([]);
  expect(latePuckChunks.size).toBe(puckChunks.size);
});
