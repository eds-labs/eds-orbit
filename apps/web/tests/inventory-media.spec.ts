import { openArticleFilterGroup } from "./article-list-options-helpers";
import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import type {
  MediaAssignment,
  MediaCollection,
} from "../src/modules/inventory/media-api";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic Inventory project with file storage",
);

type Ref = { id: string; version: number; name: string };
type Article = Ref & { sku: string };
const png = readFileSync(
  new URL("../../api/tests/fixtures/social/photo-800x600.png", import.meta.url),
);
const jpg = readFileSync(
  new URL("../../api/tests/fixtures/social/photo-800x600.jpg", import.meta.url),
);
const file = (name: string, value: string) => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(value),
});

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

async function setup(page: Page) {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const identity = await request<{
    projects: {
      id: string;
      name: string;
      timezone: string;
      contentLanguages?: string[];
    }[];
  }>(page, "GET", "/api/me");
  const project = identity.projects.find(({ id }) => id === projectId)!;
  await request(
    page,
    "POST",
    `/api/projects/${projectId}/actions/project-settings`,
    {
      name: project.name,
      timezone: project.timezone,
      defaultContentLanguage: "en",
      contentLanguages: [
        ...new Set([...(project.contentLanguages ?? []), "en", "fr"]),
      ],
    },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  const api = `/api/projects/${projectId}/inventory`;
  const view = `/p/${projectId}/inventory`;
  const id = Date.now().toString();
  const article = await request<Article>(page, "POST", `${api}/articles`, {
    sku: "MEDIA-" + id,
    name: "Synthetic valve " + id,
    baseUnitCode: "piece",
  });
  return {
    api,
    view,
    article,
    articleApi: `${api}/articles/${article.id}`,
    articleView: `${view}/articles/${article.id}`,
  };
}

function section(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Article sections", exact: true })
    .getByRole("button", { name, exact: true });
}

function mediaItems(page: Page) {
  return page
    .getByRole("list", { name: "Media order", exact: true })
    .getByRole("listitem");
}

test("uploads, sorts and localizes article media, reuses category images and keeps the master draft", async ({
  page,
}) => {
  const { api, view, article, articleApi } = await setup(page);
  const category = await request<Ref>(page, "POST", api + "/categories", {
    name: "Synthetic media category " + article.sku,
    parentId: null,
    sortOrder: 1,
  });
  await page.goto(view);
  const search = page.getByRole("searchbox", {
    name: "Search articles",
    exact: true,
  });
  await search.fill(article.sku);
  await page
    .getByRole("button", {
      name: `${article.sku} · ${article.name}`,
      exact: true,
    })
    .click();
  await page.getByRole("tab", { name: "Master data", exact: true }).click();
  const draftName = "Unsaved name " + article.sku;
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(draftName);
  await page
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await section(page, "Images and media").click();

  await page
    .getByRole("button", { name: "Upload images", exact: true })
    .click();
  const upload = page.getByRole("dialog", {
    name: "Upload files",
    exact: true,
  });
  await upload.getByLabel("Choose file", { exact: true }).setInputFiles([
    { name: "product.png", mimeType: "image/png", buffer: png },
    { name: "detail.jpg", mimeType: "image/jpeg", buffer: jpg },
  ]);
  await upload.getByRole("button", { name: "Save", exact: true }).click();
  await expect(upload).toBeHidden();
  await expect(mediaItems(page)).toHaveCount(2);
  const product = mediaItems(page).filter({ hasText: "product.png" });
  const detail = mediaItems(page).filter({ hasText: "detail.jpg" });
  await product
    .getByRole("button", { name: "Set as main image", exact: true })
    .click();
  await expect(product.getByText("Main image", { exact: true })).toBeVisible();
  await detail
    .getByRole("button", { name: "Move detail.jpg up", exact: true })
    .click();
  await expect(mediaItems(page).first()).toContainText("detail.jpg");
  const drag = await page.evaluateHandle(() => new DataTransfer());
  await detail
    .getByTitle("Drag to reorder", { exact: true })
    .dispatchEvent("dragstart", { dataTransfer: drag });
  await product.dispatchEvent("dragover", { dataTransfer: drag });
  await product.dispatchEvent("drop", { dataTransfer: drag });
  await drag.dispose();
  await expect(mediaItems(page).first()).toContainText("product.png");
  await product.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", {
    name: "Edit media information",
    exact: true,
  });
  await edit.getByLabel("Alt text", { exact: true }).fill("Valve in packaging");
  await edit
    .getByLabel("Media information language", { exact: true })
    .selectOption("fr");
  await edit.getByLabel("Alt text", { exact: true }).fill("Vanne emballée");
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edit).toBeHidden();
  await page
    .getByLabel("Media view language", { exact: true })
    .selectOption("fr");
  const thumb = page.getByRole("img", { name: "Vanne emballée", exact: true });
  await expect(thumb).toBeVisible();
  await expect
    .poll(() => thumb.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await product
    .getByRole("button", { name: "Image preview", exact: true })
    .click();
  const preview = page.getByRole("dialog", {
    name: "product.png",
    exact: true,
  });
  await expect(
    preview.getByRole("img", { name: "Vanne emballée" }),
  ).toHaveAttribute("src", /view=preview$/);
  await preview
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();

  await page
    .getByRole("button", { name: "Add external video", exact: true })
    .click();
  const video = page.getByRole("dialog", {
    name: "Add external video",
    exact: true,
  });
  await video
    .getByLabel("Video HTTPS URL", { exact: true })
    .fill("https://vimeo.com/123456789");
  await video.getByRole("button", { name: "Save", exact: true }).click();
  await expect(video).toBeHidden();
  await expect(
    page.getByRole("link", { name: "Open external video" }),
  ).toHaveAttribute("href", "https://vimeo.com/123456789");
  await expect(page.locator("video, iframe[src*='vimeo']")).toHaveCount(0);
  const videoCard = mediaItems(page).filter({ hasText: "Product video" });
  await videoCard.getByRole("button", { name: "Edit", exact: true }).click();
  await edit
    .getByLabel("Video poster", { exact: true })
    .selectOption({ label: "product.png" });
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edit).toBeHidden();
  const poster = videoCard.locator("img");
  await expect(poster).toHaveAttribute("src", /view=thumbnail$/);
  await expect
    .poll(() =>
      poster.evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0);
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      page.getByRole("region", { name: "Media gallery" }),
    ).toBeVisible();
    if (width <= 760) {
      const touchTarget = await product
        .getByRole("button", { name: "Image preview", exact: true })
        .boundingBox();
      expect(touchTarget?.height).toBeGreaterThanOrEqual(44);
    }
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await section(page, "General").click();
  await expect(
    page.getByRole("textbox", { name: "Name", exact: true }),
  ).toHaveValue(draftName);
  expect((await request<Article>(page, "GET", articleApi)).name).toBe(
    article.name,
  );
  await page
    .getByRole("link", { name: "Back to article list", exact: true })
    .click();
  await page.getByRole("tab", { name: "Media", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "product.png", exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Master data", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Name", exact: true }),
  ).toHaveValue(draftName);
  await page
    .getByRole("button", { name: "Discard draft", exact: true })
    .click();

  await page.getByText("Columns and sorting", { exact: true }).click();
  await page.getByRole("checkbox", { name: "Main image", exact: true }).check();
  await expect(
    page.getByRole("columnheader", { name: "Main image", exact: true }),
  ).toBeVisible();
  await openArticleFilterGroup(page, "Filter media and documents");
  await page
    .getByRole("combobox", { name: "Has main image", exact: true })
    .selectOption("true");
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: article.sku })
      .getByRole("img", { name: "Valve in packaging" }),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("columnheader", { name: "Main image", exact: true }),
  ).toBeVisible();

  await page
    .getByLabel("Search categories", { exact: true })
    .fill(category.name);
  await page
    .getByRole("button", { name: "Actions for " + category.name, exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Edit category", exact: true })
    .click();
  const categoryEdit = page.getByRole("dialog", {
    name: "Edit category",
    exact: true,
  });
  await categoryEdit.getByText("Category images", { exact: true }).click();
  await categoryEdit
    .getByRole("button", { name: "Attach existing image", exact: true })
    .click();
  const reuse = page.getByRole("dialog", {
    name: "Attach existing file",
    exact: true,
  });
  const attached = (
    await request<MediaCollection>(page, "GET", articleApi + "/media")
  ).items.find(({ main }) => main)!;
  await reuse
    .getByLabel("Available project files", { exact: true })
    .selectOption(attached.assetId);
  await reuse.getByRole("button", { name: "Save", exact: true }).click();
  await expect(reuse).toBeHidden();
  const copied = (
    await request<MediaCollection>(
      page,
      "GET",
      api + "/categories/" + category.id + "/media",
    )
  ).items[0]!;
  expect(copied.assetId).toBe(attached.assetId);
  expect(copied.currentVersion.file?.id).toBe(attached.currentVersion.file?.id);
  await categoryEdit
    .getByRole("button", { name: "Remove assignment", exact: true })
    .click();
  const detach = page.getByRole("dialog", {
    name: "Remove assignment",
    exact: true,
  });
  await expect(
    detach.getByText("Other assignments", { exact: true }),
  ).toBeVisible();
  await detach
    .getByRole("button", { name: "Remove assignment", exact: true })
    .click();
  await expect(detach).toBeHidden();
  expect(
    (
      await request<MediaCollection>(
        page,
        "GET",
        api + "/categories/" + category.id + "/media",
      )
    ).items,
  ).toHaveLength(0);
  expect(
    (
      await request<MediaCollection>(page, "GET", articleApi + "/media")
    ).items.some(({ id }) => id === attached.id),
  ).toBe(true);
});

test("keeps historical document bytes separately from releases and saves a localized datasheet", async ({
  page,
}) => {
  const { article, articleApi, articleView } = await setup(page);
  await request(page, "PATCH", articleApi, {
    version: article.version,
    content: [
      {
        locale: "fr",
        fields: {
          name: "Vanne renforcée",
          shortDescription: "Raccord réglable",
          technicalDescription: "Filetage métrique. Diamètre de 3 mm.",
        },
      },
    ],
  });
  await page.goto(articleView);
  await section(page, "Documents").click();
  await page
    .getByRole("button", { name: "Upload document", exact: true })
    .click();
  const upload = page.getByRole("dialog", {
    name: "Upload files",
    exact: true,
  });
  await upload.getByLabel("Media role", { exact: true }).selectOption("manual");
  await upload.getByLabel("Title", { exact: true }).fill("Synthetic manual");
  await upload.getByLabel("Version label", { exact: true }).fill("1.0");
  await upload.getByLabel("File language", { exact: true }).selectOption("fr");
  await upload
    .getByLabel("Choose file", { exact: true })
    .setInputFiles(file("manual.txt", "Revision one"));
  await upload.getByRole("button", { name: "Save", exact: true }).click();
  await expect(upload).toBeHidden();
  const manual = page.getByRole("row").filter({ hasText: "Synthetic manual" });
  await expect(manual).toContainText("User manual");
  await manual.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", {
    name: "Edit media information",
    exact: true,
  });
  await edit.getByLabel("Visibility", { exact: true }).selectOption("external");
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await manual
    .getByRole("button", { name: "Release version", exact: true })
    .click();
  const release = page.getByRole("dialog", {
    name: "Release version",
    exact: true,
  });
  await release
    .getByRole("button", { name: "Release version", exact: true })
    .click();
  await expect(manual).toContainText("Current version released");

  await manual
    .getByRole("button", { name: "New version", exact: true })
    .click();
  const version = page.getByRole("dialog", {
    name: "Add file version",
    exact: true,
  });
  await version
    .getByLabel("Choose file", { exact: true })
    .setInputFiles(file("manual-updated.txt", "Revision two"));
  await version.getByLabel("Version label", { exact: true }).fill("2.0");
  await version
    .getByLabel("Revision note", { exact: true })
    .fill("Revised installation instructions");
  await version.getByRole("button", { name: "Save", exact: true }).click();
  await expect(version).toBeHidden();
  await expect(manual).toContainText("Earlier version released");
  await manual
    .getByRole("button", { name: "Version history", exact: true })
    .click();
  const history = page.getByRole("dialog", {
    name: "Version history",
    exact: true,
  });
  await expect(
    history.getByRole("heading", { name: "2.0 · #2" }),
  ).toBeVisible();
  const old = history.locator("section").filter({ hasText: "1.0 · #1" });
  const oldDownload = await old
    .getByRole("link", { name: "Download", exact: true })
    .getAttribute("href");
  const response = await page.request.get(oldDownload!);
  expect(response.headers()["content-disposition"]).toMatch(/^attachment/);
  expect(await response.text()).toBe("Revision one");
  await old
    .getByRole("button", { name: "Revoke release", exact: true })
    .click();
  const revoke = page.getByRole("dialog", {
    name: "Revoke release",
    exact: true,
  });
  await revoke
    .getByRole("button", { name: "Revoke release", exact: true })
    .click();
  await expect(manual).toContainText("Unreleased");
  await manual
    .getByRole("button", { name: "Version history", exact: true })
    .click();
  await history
    .locator("section")
    .filter({ hasText: "1.0 · #1" })
    .getByRole("button", { name: "Restore version", exact: true })
    .click();
  const restore = page.getByRole("dialog", {
    name: "Restore version",
    exact: true,
  });
  await restore
    .getByRole("button", { name: "Restore version", exact: true })
    .click();
  await expect(manual).toContainText("1.0");
  expect(await (await page.request.get(oldDownload!)).text()).toBe(
    "Revision one",
  );

  await page
    .getByRole("button", { name: "Create datasheet", exact: true })
    .click();
  const sheet = page.getByRole("dialog", {
    name: "Create datasheet",
    exact: true,
  });
  await sheet
    .getByLabel("Datasheet language", { exact: true })
    .selectOption("fr");
  await expect(
    sheet.getByText("Vanne renforcée", { exact: true }),
  ).toBeVisible();
  await sheet
    .getByRole("button", { name: "Create preview", exact: true })
    .click();
  await expect(
    sheet.getByRole("link", { name: "Open PDF preview", exact: true }),
  ).toHaveAttribute("href", /^blob:/);
  await sheet
    .getByRole("button", { name: "Save as file version", exact: true })
    .click();
  await expect(sheet).toBeHidden();
  const docs = (
    await request<MediaCollection>(page, "GET", articleApi + "/media")
  ).items;
  const generated = docs.find(
    (doc: MediaAssignment) => doc.role === "datasheet",
  )!;
  expect(generated.currentVersion).toMatchObject({
    language: "fr",
    generated: true,
    file: { mime: "application/pdf" },
  });
});

test("shows the selected safety assessment and gates the protected datasheet workflow", async ({
  page,
}) => {
  const { api, article, articleApi, articleView } = await setup(page);
  const updated = await request<Ref>(page, "PATCH", articleApi, {
    version: article.version,
    content: [{ locale: "fr", fields: { name: "Vanne de sécurité" } }],
  });
  const profile = await request<{ id: string }>(
    page,
    "POST",
    `${api}/safety-profiles`,
    {
      key: `datasheet-${article.sku.toLowerCase()}`,
      label: "French safety profile",
      baseVersion: null,
      market: "FR",
      language: "fr",
      channel: "datasheet",
      rules: ["identity", "warning"],
      warningLanguages: ["fr"],
      requireGtin: false,
      requireModel: false,
      includeComponents: false,
    },
  );
  const settings = await request<{ version: number }>(
    page,
    "PUT",
    `${articleApi}/safety`,
    {
      version: updated.version,
      model: null,
      responsible: null,
      warningApplicability: { state: "applicable", reason: null },
      ce: { state: "unknown", reason: null, marking: null },
    },
  );
  const recordWarning = (version: number, language: string, value: string) =>
    request<{ version: number }>(
      page,
      "POST",
      `${articleApi}/safety/warnings`,
      {
        version,
        language,
        status: "ready",
        body: {
          schema: "orbit-doc",
          version: 1,
          blocks: [{ type: "paragraph", content: [{ text: value }] }],
        },
      },
    );
  const english = await recordWarning(
    settings.version,
    "en",
    "Turn off power before opening.",
  );
  await page.goto(articleView);
  await section(page, "Documents").click();
  await page
    .getByRole("button", { name: "Create datasheet", exact: true })
    .click();
  const sheet = page.getByRole("dialog", {
    name: "Create datasheet",
    exact: true,
  });
  const preview = sheet.getByRole("button", {
    name: "Create preview",
    exact: true,
  });
  const mode = sheet.getByLabel("Product safety details", { exact: true });
  await sheet
    .getByLabel("Datasheet language", { exact: true })
    .selectOption("fr");
  await mode.selectOption("regulated");
  await sheet
    .getByLabel("Target market (country code)", { exact: true })
    .fill("FR");
  await sheet
    .getByLabel("Assessment profile", { exact: true })
    .selectOption(profile.id);
  await expect(
    sheet.getByText("Information incomplete", { exact: true }),
  ).toBeVisible();
  await expect(preview).toBeDisabled();

  await mode.selectOption("preview");
  await preview.click();
  await expect(
    sheet.getByText("Internal draft", { exact: false }),
  ).toBeVisible();
  await expect(
    sheet.getByRole("link", { name: "Open PDF preview", exact: true }),
  ).toHaveAttribute("href", /^blob:/);
  await sheet
    .getByRole("button", { name: "Change selection", exact: true })
    .click();
  await recordWarning(
    english.version,
    "fr",
    "Couper l’alimentation avant ouverture.",
  );

  await mode.selectOption("regulated");
  await expect(
    sheet.getByText("Information complete for this profile", { exact: true }),
  ).toBeVisible();
  await preview.click();
  await sheet
    .getByRole("button", { name: "Save as file version", exact: true })
    .click();
  await expect(sheet).toBeHidden();
  const generated = (
    await request<MediaCollection>(page, "GET", articleApi + "/media")
  ).items.find((doc) => doc.role === "datasheet")!;
  expect(generated).toMatchObject({
    release: null,
    visibility: "internal",
    currentVersion: {
      generated: true,
      language: "fr",
      distributionSafe: false,
    },
  });
});

test("keeps child variant images separate from sibling and group media", async ({
  page,
}) => {
  const { api, view, article } = await setup(page);
  const key = article.sku;
  const attributes = await request<Ref>(
    page,
    "POST",
    api + "/attribute-groups",
    {
      code: "GROUP-" + key,
      name: "Variant products",
    },
  );
  const axis = await request<Ref>(page, "POST", api + "/attributes", {
    groupId: attributes.id,
    code: "COLOUR-" + key,
    name: "Colour",
    kind: "single",
    variantAxis: true,
  });
  const blue = await request<Ref>(
    page,
    "POST",
    api + "/attributes/" + axis.id + "/options",
    { code: "BLUE", name: "Blue" },
  );
  const white = await request<Ref>(
    page,
    "POST",
    api + "/attributes/" + axis.id + "/options",
    { code: "WHITE", name: "White" },
  );
  const { group } = await request<{ group: Ref }>(
    page,
    "POST",
    api + "/variant-groups",
    {
      code: "GROUP-" + key,
      name: "Synthetic camera " + key,
      baseUnitCode: "piece",
      axisIds: [axis.id],
    },
  );
  const variantApi = api + "/variant-groups/" + group.id;
  const { variants } = await request<{
    variants: { articleId: string; sku: string }[];
  }>(page, "POST", variantApi + "/apply", {
    version: group.version,
    variants: [
      {
        optionIds: [blue.id],
        sku: "BLUE-" + key,
        name: "Synthetic blue camera",
      },
      {
        optionIds: [white.id],
        sku: "WHITE-" + key,
        name: "Synthetic white camera",
      },
    ],
  });
  const child = variants.find(({ sku }) => sku === "BLUE-" + key)!;
  const sibling = variants.find(({ sku }) => sku === "WHITE-" + key)!;

  await page.goto(view + "/articles/" + child.articleId);
  await section(page, "Images and media").click();
  await page
    .getByRole("button", { name: "Upload images", exact: true })
    .click();
  const upload = page.getByRole("dialog", {
    name: "Upload files",
    exact: true,
  });
  await upload.getByLabel("Choose file", { exact: true }).setInputFiles({
    name: "blue-camera.png",
    mimeType: "image/png",
    buffer: png,
  });
  await upload.getByRole("button", { name: "Save", exact: true }).click();
  await expect(upload).toBeHidden();
  await expect(mediaItems(page)).toHaveCount(1);

  const loaded = await request<MediaCollection>(
    page,
    "GET",
    api + "/articles/" + child.articleId + "/media",
  );
  expect(loaded.items[0]?.currentVersion.file?.name).toBe("blue-camera.png");
  const siblingMedia = await request<MediaCollection>(
    page,
    "GET",
    api + "/articles/" + sibling.articleId + "/media",
  );
  expect(siblingMedia.items).toHaveLength(0);
  await page.goto(view + "/variant-groups/" + group.id);
  await page
    .getByRole("navigation", { name: "Variant group sections", exact: true })
    .getByRole("button", { name: "Variant group media", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Attach existing image", exact: true })
    .click();
  const reuse = page.getByRole("dialog", {
    name: "Attach existing file",
    exact: true,
  });
  await reuse
    .getByLabel("Available project files", { exact: true })
    .selectOption(loaded.items[0]!.assetId);
  await reuse.getByRole("button", { name: "Save", exact: true }).click();
  await expect(reuse).toBeHidden();
  expect(
    (await request<MediaCollection>(page, "GET", variantApi + "/media"))
      .items[0]?.assetId,
  ).toBe(loaded.items[0]!.assetId);
});
