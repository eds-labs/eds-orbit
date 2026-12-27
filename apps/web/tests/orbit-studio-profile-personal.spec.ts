import { openArticleQuickLayoutOptions } from "./article-list-options-helpers";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import type { StudioLayout } from "../../../packages/studio/src/layout.ts";
import { walkStudioNodes } from "../../../packages/studio/src/layout.ts";
import { quickArticleStudioViewKey } from "../../../packages/studio/src/inventory-quick.ts";

test.skip(
  process.env.E2E_STUDIO !== "profiles" || !existsSync(SEED),
  "requires isolated Studio profile browser acceptance",
);

async function call<T>(page: Page, method: string, url: string, data?: object) {
  const response = await page.request.fetch(url, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  expect(response.status(), `${method} ${url}: ${await response.text()}`).toBe(
    200,
  );
  return (await response.json()) as T;
}

test("edits and resets a private form layout without publishing or writing business data", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 1000 });
  const { projectId, userId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
    userId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const studio = `${api}/studio`;
  const view = `${studio}/views/${quickArticleStudioViewKey}`;
  const key = "AP06-PERSONAL-" + randomUUID().slice(0, 8);
  const profile = await call<{ id: string; revision: number }>(
    page,
    "POST",
    studio + "/profiles",
    {
      document: {
        schemaVersion: 1,
        name: "Synthetic personal designer " + key,
        priority: 100,
        assignments: { userIds: [userId], roles: [] },
        policy: {
          personalForm: true,
          fieldOrder: true,
          lockedNodeIds: ["stock-content"],
        },
        views: [
          {
            viewKey: quickArticleStudioViewKey,
            kind: "form",
            source: "standard",
          },
        ],
      },
    },
  );
  const published = await call<{ revision: number }>(
    page,
    "POST",
    studio + "/profiles/" + profile.id + "/publish",
    { expectedRevision: profile.revision },
  );
  const shared = await call<{ revision: number }>(page, "GET", view);
  const article = await call<{ id: string; name: string; sku: string }>(
    page,
    "POST",
    api + "/inventory/articles",
    {
      sku: key,
      name: "Synthetic personal article " + key,
      baseUnitCode: "piece",
      location: "Test warehouse north",
      activate: true,
    },
  );
  const businessWrites: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith(api + "/inventory") && request.method() !== "GET")
      businessWrites.push(pathname);
  });

  try {
    await page.goto(`/p/${projectId}/inventory?erpView=articles`);
    await page
      .getByRole("button", {
        name: article.sku + " · " + article.name,
        exact: true,
      })
      .click();
    await openArticleQuickLayoutOptions(page.getByRole("region", { name: "Article quick details" }));
    const personal = page.getByRole("link", {
      name: "Personal form layout",
      exact: true,
    });
    await expect(personal).toBeVisible();
    await personal.click();
    const editor = page.locator("[data-studio-personal]");
    await expect(
      editor.getByRole("heading", { name: "Personal form layout" }),
    ).toBeVisible();
    await expect(
      editor.getByText("Move and resize fields · Allowed"),
    ).toBeVisible();
    await expect(editor.getByText("Reorder tabs · Locked")).toBeVisible();
    await expect(
      editor.getByRole("button", { name: "Publish layout" }),
    ).toHaveCount(0);

    await page.getByRole("button", { name: "Outline", exact: true }).click();
    await page
      .getByRole("region", { name: "Layout outline" })
      .getByLabel("Select outline component")
      .selectOption("field-name");
    await editor
      .getByRole("combobox", { name: "Width", exact: true })
      .selectOption("12");
    await expect(
      editor.getByRole("combobox", { name: "Layout type", exact: true }),
    ).toHaveCount(0);
    await expect(
      editor.getByRole("textbox", { name: "Field label", exact: true }),
    ).toHaveCount(0);
    await mkdir(resolve(".runtime/studio06-evidence"), { recursive: true });
    await page.screenshot({
      path: resolve(".runtime/studio06-evidence/personal-form-designer.png"),
    });

    await editor.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(
      editor.getByRole("region", { name: "Layout preview" }),
    ).toBeVisible();
    const saved = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === view + "/personal" &&
        response.request().method() === "PUT",
    );
    await editor
      .getByRole("button", { name: "Save personal layout", exact: true })
      .click();
    expect((await saved).status()).toBe(200);
    await expect(
      editor.getByText("Personal customization active"),
    ).toBeVisible();
    const active = await call<{ layout: StudioLayout; personalStatus: string }>(
      page,
      "GET",
      view + "/active",
    );
    expect(active.personalStatus).toBe("applied");
    expect(
      [...walkStudioNodes(active.layout.nodes)].find(
        ({ node }) => node.id === "field-name",
      )?.node.span,
    ).toBe(12);

    await editor
      .getByRole("button", { name: "Reset personal layout", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Reset personal layout" })
      .getByRole("button", { name: "Reset", exact: true })
      .click();
    await expect(editor.getByText("Base layout active")).toBeVisible();
    expect(
      (await call<{ personalStatus: string }>(page, "GET", view + "/active"))
        .personalStatus,
    ).toBe("none");
    expect((await call<{ revision: number }>(page, "GET", view)).revision).toBe(
      shared.revision,
    );
    expect(businessWrites).toEqual([]);
  } finally {
    await call(page, "POST", studio + "/profiles/" + profile.id + "/archive", {
      expectedRevision: published.revision,
    });
  }
});
