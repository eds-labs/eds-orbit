import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import type { MediaAssignment } from "../src/modules/inventory/media-api";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and a synthetic Inventory project",
);

type Ref = { id: string; version: number };
type Article = Ref & { sku: string; name: string };
const thumbnail = readFileSync(
  new URL("../../api/tests/fixtures/social/photo-800x600.png", import.meta.url),
);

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
  await page.setViewportSize({ width: 1440, height: 900 });
  const api = `/api/projects/${projectId}/inventory`;
  const view = `/p/${projectId}/inventory`;
  const key = Date.now().toString();
  const attributes = await request<Ref>(
    page,
    "POST",
    api + "/attribute-groups",
    {
      code: "MEDIA-ATTR-" + key,
      name: "Synthetic inherited attributes",
    },
  );
  const axis = await request<Ref>(page, "POST", api + "/attributes", {
    groupId: attributes.id,
    code: "FINISH-" + key,
    name: "Finish",
    kind: "single",
    variantAxis: true,
  });
  const colorApi = api + "/attributes/" + axis.id + "/options";
  const blue = await request<Ref>(page, "POST", colorApi, {
    code: "BLUE",
    name: "Blue",
  });
  const white = await request<Ref>(page, "POST", colorApi, {
    code: "WHITE",
    name: "White",
  });
  await request<Ref>(page, "POST", colorApi, {
    code: "GREEN",
    name: "Green",
  });
  const { group } = await request<{ group: Ref }>(
    page,
    "POST",
    api + "/variant-groups",
    {
      code: "GROUP-" + key,
      name: "Synthetic inherited camera",
      baseUnitCode: "piece",
      axisIds: [axis.id],
    },
  );
  const groupApi = api + "/variant-groups/" + group.id;
  const groupView = view + "/variant-groups/" + group.id;
  const { variants } = await request<{
    variants: { articleId: string; sku: string }[];
  }>(page, "POST", groupApi + "/apply", {
    version: group.version,
    variants: [
      {
        optionIds: [blue.id],
        sku: "INHERIT-BLUE-" + key,
        name: "Synthetic blue camera",
      },
      {
        optionIds: [white.id],
        sku: "INHERIT-WHITE-" + key,
        name: "Synthetic white camera",
      },
    ],
  });
  const child = await request<Article>(
    page,
    "GET",
    api + "/articles/" + variants[0]!.articleId,
  );
  const sibling = await request<Article>(
    page,
    "GET",
    api + "/articles/" + variants[1]!.articleId,
  );
  const childApi = api + "/articles/" + child.id;
  const childView = view + "/articles/" + child.id;
  return {
    api,
    view,
    key,
    attributes,
    axis,
    blue,
    white,
    group,
    groupApi,
    groupView,
    child,
    sibling,
    childApi,
    childView,
  };
}

function groupSection(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Variant group sections", exact: true })
    .getByRole("button", { name, exact: true });
}

function articleSection(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Article sections", exact: true })
    .getByRole("button", { name, exact: true });
}

async function upload(
  page: Page,
  url: string,
  kind: "image" | "document",
  name: string,
  bytes: Buffer,
  role?: string,
) {
  const response = await page.request.post(
    url +
      "/media/upload?" +
      new URLSearchParams({ kind, ...(role && { role }) }),
    {
      data: bytes,
      headers: {
        origin: new URL(page.url()).origin,
        "content-type": "application/octet-stream",
        "x-file-type": kind === "image" ? "image/png" : "text/plain",
        "x-file-name": name,
      },
    },
  );
  expect(response.status()).toBe(201);
  return ((await response.json()) as { item: MediaAssignment }).item;
}

test("reviews group attribute changes and shares variant overrides across quick and full editors", async ({
  page,
}) => {
  const { api, view, key, attributes, groupView, child, childApi } =
    await setup(page);
  const material = await request<Ref>(page, "POST", api + "/attributes", {
    groupId: attributes.id,
    code: "MATERIAL-" + key,
    name: "Camera material",
    kind: "text",
  });
  await page.goto(groupView);
  await groupSection(page, "Technical attributes").click();
  await page
    .getByRole("button", { name: "Add group attribute", exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Attribute", exact: true })
    .selectOption(material.id);
  await page
    .getByRole("button", { name: "Choose attribute for group", exact: true })
    .click();
  const value = page.getByRole("textbox", {
    name: "Camera material",
    exact: true,
  });
  await value.fill("Aluminium");
  await page
    .getByRole("button", { name: "Review attribute changes", exact: true })
    .click();
  const impact = page.getByRole("region", {
    name: "Attribute change impact",
    exact: true,
  });
  await expect(
    impact.getByText("Affected variants", { exact: true }),
  ).toBeVisible();
  await expect(impact.getByText("2", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Save group attributes", exact: true })
    .click();
  await expect(
    page.getByText("Group attributes saved.", { exact: true }),
  ).toBeVisible();

  await page.goto(view);
  await page
    .getByRole("searchbox", { name: "Search articles", exact: true })
    .fill(child.sku);
  await page
    .getByRole("button", { name: `${child.sku} · ${child.name}`, exact: true })
    .click();
  await page.getByRole("tab", { name: "Attributes", exact: true }).click();
  await expect(value).toHaveValue("Aluminium");
  await expect(
    page.getByText("Inherited from variant group", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Fixed by variant option", { exact: true }),
  ).toBeVisible();
  await value.fill("Steel");
  await page
    .getByRole("link", { name: "Open article details", exact: true })
    .click();
  await articleSection(page, "Attributes and characteristics").click();
  await expect(value).toHaveValue("Steel");
  await expect(page.getByText("Own value", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Changes saved.", { exact: true })).toBeVisible();

  await page
    .getByRole("button", {
      name: "Set explicitly empty · Camera material",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Explicitly empty", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Changes saved.", { exact: true })).toBeVisible();
  const saved = await request<{
    items: { definition: { id: string }; origin: string; value: unknown }[];
  }>(page, "GET", childApi + "/attributes");
  expect(
    saved.items.find(({ definition }) => definition.id === material.id),
  ).toMatchObject({ origin: "empty", value: null });

  await page
    .getByRole("button", {
      name: "Restore inheritance · Camera material",
      exact: true,
    })
    .click();
  await expect(value).toHaveValue("Aluminium");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByText("Inherited from variant group", { exact: true }),
  ).toBeVisible();
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(value).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);
  }
});

test("maps group options and resolves, excludes and restores versioned images and documents", async ({
  page,
}) => {
  const { axis, blue, groupApi, groupView, child, childView } =
    await setup(page);
  const image = await upload(
    page,
    groupApi,
    "image",
    "blue-option.png",
    thumbnail,
  );
  await upload(page, groupApi, "image", "common-image.png", thumbnail);
  await upload(
    page,
    groupApi,
    "document",
    "safe-usage.txt",
    Buffer.from("Synthetic instructions"),
    "safety_datasheet",
  );
  await page.goto(groupView);
  await groupSection(page, "Variant group media").click();
  const options = page.getByRole("region", {
    name: "Images by variant option",
    exact: true,
  });
  await options
    .getByRole("combobox", { name: "Variant axis", exact: true })
    .selectOption(axis.id);
  await options
    .getByRole("combobox", { name: "Variant option", exact: true })
    .selectOption(blue.id);
  await options
    .getByRole("combobox", { name: "Group image", exact: true })
    .selectOption(image.id);
  await options
    .getByRole("button", { name: "Add mapping", exact: true })
    .click();
  await options
    .getByRole("button", { name: "Option main image", exact: true })
    .click();
  await options
    .getByRole("button", { name: "Save image mappings", exact: true })
    .click();
  await expect(
    options.getByText("Image mappings saved.", { exact: true }),
  ).toBeVisible();
  const groupGallery = page.getByRole("region", {
    name: "Effective image gallery",
    exact: true,
  });
  await groupGallery
    .getByRole("combobox", {
      name: "Preview image gallery for variant",
      exact: true,
    })
    .selectOption(child.id);
  await expect(
    groupGallery.getByText("Effective main image", { exact: true }),
  ).toBeVisible();
  await expect(groupGallery.getByRole("listitem")).toHaveCount(2);

  await groupSection(page, "Variants overview").click();
  const generator = page.getByRole("region", {
    name: "Generate variants",
    exact: true,
  });
  await generator.getByRole("checkbox", { name: "Green", exact: true }).check();
  await generator
    .getByRole("button", { name: "Preview combinations", exact: true })
    .click();
  await expect(
    generator
      .getByRole("region", { name: "Inherited group defaults", exact: true })
      .getByText("1 document", { exact: true }),
  ).toBeVisible();
  await generator.getByText("1 inherited image", { exact: true }).click();
  const plannedImage = generator
    .getByRole("listitem")
    .filter({ has: page.getByText("common-image.png", { exact: true }) })
    .last();
  await expect(
    plannedImage.getByText("Variant group", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      plannedImage
        .locator("img")
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0);

  await page.goto(childView);
  await articleSection(page, "Images and media").click();
  const gallery = page.getByRole("region", {
    name: "Inherited images and videos",
    exact: true,
  });
  const fromOption = gallery
    .getByRole("listitem")
    .filter({ hasText: "blue-option.png" });
  await expect(
    fromOption.getByText("Inherited from variant option", { exact: true }),
  ).toBeVisible();
  await expect(
    fromOption.getByText("Main image", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      fromOption
        .locator("img")
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0);
  const noMain = gallery.getByRole("checkbox", {
    name: "Intentionally no main image",
    exact: true,
  });
  await noMain.click();
  await expect(noMain).toBeChecked();
  await expect(fromOption.getByText("Main image", { exact: true })).toHaveCount(
    0,
  );
  await gallery
    .getByRole("button", { name: "Restore image inheritance", exact: true })
    .click();
  await expect(
    fromOption.getByText("Main image", { exact: true }),
  ).toBeVisible();
  await fromOption
    .getByRole("button", { name: "Hide inherited media", exact: true })
    .click();
  await gallery.getByText("Hidden media", { exact: true }).click();
  await fromOption
    .getByRole("button", { name: "Restore inheritance", exact: true })
    .click();
  await expect(
    fromOption.getByText("Main image", { exact: true }),
  ).toBeVisible();

  await articleSection(page, "Documents").click();
  const inherited = page.getByRole("region", {
    name: "Inherited documents",
    exact: true,
  });
  await inherited
    .getByRole("button", { name: "Version history", exact: true })
    .click();
  const history = page.getByRole("dialog", {
    name: "Inherited document versions",
    exact: true,
  });
  const url = await history
    .getByRole("link", { name: "Download", exact: true })
    .getAttribute("href");
  expect(await (await page.request.get(url!)).text()).toBe(
    "Synthetic instructions",
  );
  await history
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await inherited
    .getByRole("button", { name: "Hide inherited media", exact: true })
    .click();
  const confirm = page.getByRole("dialog", {
    name: "Review document exclusion",
    exact: true,
  });
  await confirm
    .getByRole("button", { name: "Confirm document exclusion", exact: true })
    .click();
  await expect(confirm).toBeHidden();
  expect((await page.request.get(url!)).status()).toBe(404);
  await inherited.getByText("Hidden documents", { exact: true }).click();
  await inherited
    .getByRole("button", { name: "Restore inheritance", exact: true })
    .click();
  await expect
    .poll(async () => (await page.request.get(url!)).status())
    .toBe(200);
});

test("edits inherited group copy and restores a deliberately blank localized variant field", async ({
  page,
}) => {
  const { groupView, childView, child, sibling } = await setup(page);
  await page.goto(groupView);
  await groupSection(page, "Descriptions and SEO").click();
  const short = page.getByRole("textbox", {
    name: "Short description",
    exact: true,
  });
  await short.fill("Shared camera housing");
  await page
    .getByRole("button", { name: "Save group text", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Saved." }),
  ).toBeVisible();

  await page.goto(childView);
  await articleSection(page, "Descriptions and text").click();
  await expect(short).toHaveAttribute("placeholder", "Shared camera housing");
  await expect(
    page.getByText("Inherited from variant group", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Set explicitly blank · Short description",
      exact: true,
    })
    .click();
  await expect(short).not.toHaveAttribute(
    "placeholder",
    "Shared camera housing",
  );
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Changes saved.", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Intentionally blank", { exact: true }),
  ).toBeVisible();
  await page.goto(groupView);
  await page
    .getByRole("combobox", { name: "Filter variants", exact: true })
    .selectOption("individual");
  const variants = page.getByRole("list", {
    name: "Variant articles",
    exact: true,
  });
  await expect(
    variants.getByRole("link", { name: child.name, exact: true }),
  ).toBeVisible();
  await expect(
    variants.getByRole("link", { name: sibling.name, exact: true }),
  ).toHaveCount(0);
  await variants.getByRole("link", { name: child.name, exact: true }).click();
  await articleSection(page, "Descriptions and text").click();

  await page
    .getByRole("button", {
      name: "Reset to language fallback · Short description",
      exact: true,
    })
    .click();
  await expect(short).toHaveAttribute("placeholder", "Shared camera housing");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByText("Changes saved.", { exact: true })).toBeVisible();
  await page.reload();
  await articleSection(page, "Descriptions and text").click();
  await expect(short).toHaveAttribute("placeholder", "Shared camera housing");
});
