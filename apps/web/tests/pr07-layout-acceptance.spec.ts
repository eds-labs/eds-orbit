import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  fullArticleStandardLayout,
  fullArticleStudioViewKey,
} from "../../../packages/studio/src/inventory-full.ts";
import {
  walkStudioNodes,
  type StudioLayout,
} from "../../../packages/studio/src/layout.ts";
import type { StudioProfileDocument } from "../../../packages/studio/src/profile.ts";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_STUDIO !== "full" || !existsSync(SEED),
  "requires isolated Studio, Sales and Purchasing fixtures",
);

type Profile = {
  id: string;
  revision: number;
  published: { document: StudioProfileDocument } | null;
};

const viewKey = fullArticleStudioViewKey;
const customStockTitle = "Stock and logistics";

async function request<T>(
  page: Page,
  method: string,
  url: string,
  data?: object,
): Promise<T> {
  const response = await page.request.fetch(url, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  expect(response.status(), `${method} ${url}: ${await response.text()}`).toBe(
    200,
  );
  return response.json();
}

function customizedOldLayout(): StudioLayout {
  const layout = fullArticleStandardLayout("en");
  for (const { node } of walkStudioNodes(layout.nodes)) {
    if (node.kind === "navGroup" && node.id === "stock-group") {
      node.title = customStockTitle;
      node.titleSource = "custom";
    }
    if (node.kind === "tab" && node.id === "identity")
      node.title = "Local identification";
    if (node.kind === "navItem" && node.id === "master") {
      node.children.unshift({
        id: "local-heading",
        kind: "heading",
        span: 12,
        title: "Heading",
        titleSource: "component",
      });
    }
  }
  const navigation = layout.nodes[0];
  if (navigation?.kind !== "navigation")
    throw new Error("Missing delivered article navigation");
  navigation.children = navigation.children.filter(
    ({ id }) => id !== "pricing-group",
  );
  return layout;
}

test("updates a custom user layout and keeps one localized article navigation across profiles", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const { projectId, userId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    userId: string;
  };
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const api = `/api/projects/${projectId}`;
  const studio = api + "/studio";
  const suffix = randomUUID().slice(0, 8);
  const article = await request<{ id: string; name: string }>(
    page,
    "POST",
    api + "/inventory/articles",
    {
      sku: "PR07-LAYOUT-" + suffix,
      name: "Synthetic PR07 layout " + suffix,
      baseUnitCode: "piece",
      activate: true,
    },
  );
  const articlePath = `/p/${projectId}/inventory/articles/${article.id}`;
  const profiles: Profile[] = [];

  async function publish(document: {
    name: string;
    assignments: StudioProfileDocument["assignments"];
    views: StudioProfileDocument["views"];
  }) {
    const draft = await request<Profile>(page, "POST", studio + "/profiles", {
      document: { ...document, schemaVersion: 1, priority: 100 },
    });
    const published = await request<Profile>(
      page,
      "POST",
      `${studio}/profiles/${draft.id}/publish`,
      { expectedRevision: draft.revision },
    );
    profiles.push(published);
    return published;
  }

  function rail(locale: "en" | "de") {
    return page.getByRole("navigation", {
      name: locale === "en" ? "Layout sections" : "Layoutbereiche",
      exact: true,
    });
  }
  async function language(locale: "EN" | "DE") {
    await page.getByRole("button", { name: locale, exact: true }).click();
  }
  async function oneNavigation(locale: "en" | "de") {
    await expect(rail(locale)).toHaveCount(1);
    await expect(
      page.getByRole("navigation", {
        name: /^(Article sections|Artikelbereiche)$/,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: /^(Open standard sections|Return to article layout)$/,
      }),
    ).toHaveCount(0);
  }

  try {
    await publish({
      name: "PR07 standard for owners " + suffix,
      assignments: {
        userIds: [],
        roles: [{ role: "owner", module: "inventory" }],
      },
      views: [{ kind: "form", viewKey, source: "standard" }],
    });
    await page.goto(articlePath + "?articleSection=pricing-purchase");
    await oneNavigation("en");
    await expect(
      page.getByLabel("Layout source", { exact: true }),
    ).toContainText("Role assignment");
    await expect(
      rail("en").getByRole("button", { name: "Purchase prices", exact: true }),
    ).toHaveAttribute("aria-current", "location");
    await expect(page.getByLabel("New status", { exact: true })).toHaveCount(0);
    await language("DE");
    await oneNavigation("de");
    await expect(
      rail("de").getByText("Preise & Kalkulation", { exact: true }),
    ).toBeVisible();
    await expect(
      rail("de").getByRole("button", { name: "Einkaufspreise", exact: true }),
    ).toHaveAttribute("aria-current", "location");
    await expect(
      page.getByRole("button", { name: "Lieferant hinzufügen", exact: true }),
    ).toBeVisible();
    await language("EN");

    const original = customizedOldLayout();
    const custom = await publish({
      name: "PR07 custom for one user " + suffix,
      assignments: { userIds: [userId], roles: [] },
      views: [
        {
          kind: "form",
          viewKey,
          source: "configuration",
          configuration: original,
        },
      ],
    });
    const profilePath = `/manage/system/studio?panel=profiles&project=${projectId}&profile=${custom.id}`;
    await page.goto(profilePath);
    await page.getByRole("tab", { name: "Views", exact: true }).click();
    await page
      .getByRole("button", { name: "Edit profile layout", exact: true })
      .click();
    const update = page.getByRole("button", {
      name: "Update layout",
      exact: true,
    });
    await update.click();
    await expect(update).toHaveCount(0);
    await page
      .getByRole("button", { name: "Apply layout to draft", exact: true })
      .click();
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(
      page.getByText("Profile draft saved.", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Publish profile", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Publish layout profile", exact: true })
      .click();
    await expect(
      page.getByText("Layout profile published.", { exact: true }),
    ).toBeVisible();

    const saved = await request<Profile>(
      page,
      "GET",
      `${studio}/profiles/${custom.id}`,
    );
    const entry = saved.published?.document.views[0];
    if (entry?.source !== "configuration")
      throw new Error("Missing updated profile configuration");
    const updated = entry.configuration as StudioLayout;
    const nodes = [...walkStudioNodes(updated.nodes)].map(({ node }) => node);
    expect(
      nodes.filter(
        (node) =>
          node.kind === "registered" &&
          node.componentId === "inventory.article.pricing-purchase",
      ),
    ).toHaveLength(1);
    expect(nodes.find(({ id }) => id === "stock-group")).toMatchObject({
      title: customStockTitle,
      titleSource: "custom",
    });

    await page.goto(articlePath);
    await oneNavigation("en");
    await expect(
      page.getByLabel("Layout source", { exact: true }),
    ).toContainText("User assignment");
    await expect(
      page.getByRole("heading", { name: "Heading", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("tab", { name: "Local identification", exact: true })
      .click();
    const inventoryWrites: string[] = [];
    page.on("request", (req) => {
      if (
        /^(POST|PATCH|PUT|DELETE)$/.test(req.method()) &&
        new URL(req.url()).pathname.includes(api + "/inventory/")
      ) {
        inventoryWrites.push(req.url());
      }
    });
    await language("DE");
    await oneNavigation("de");
    await expect(
      rail("de").getByRole("button", { name: "Stammdaten", exact: true }),
    ).toHaveAttribute("aria-current", "location");
    await expect(
      rail("de").getByText(customStockTitle, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Überschrift", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Local identification", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await page.screenshot({
      path: testInfo.outputPath("custom-profile-de-desktop.png"),
    });

    for (const width of [761, 760, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      if (width <= 760) {
        const selector = rail("de").getByRole("combobox", {
          name: "Layoutbereiche",
          exact: true,
        });
        await expect(selector).toBeVisible();
        await expect(
          selector.getByRole("option", { name: "Einkaufspreise", exact: true }),
        ).toHaveCount(1);
      }
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
    }
    const selector = rail("de").getByRole("combobox", {
      name: "Layoutbereiche",
      exact: true,
    });
    await selector.selectOption({ label: "Einkaufspreise" });
    await expect(
      page.getByRole("button", { name: "Lieferant hinzufügen", exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("custom-profile-de-mobile.png"),
    });
    expect(inventoryWrites).toEqual([]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await language("EN");
    await expect(
      rail("en").getByRole("button", { name: "Purchase prices", exact: true }),
    ).toHaveAttribute("aria-current", "location");
  } finally {
    for (const profile of profiles.reverse()) {
      const current = await request<Profile>(
        page,
        "GET",
        `${studio}/profiles/${profile.id}`,
      );
      await request(page, "POST", `${studio}/profiles/${profile.id}/archive`, {
        expectedRevision: current.revision,
      });
    }
  }
});
