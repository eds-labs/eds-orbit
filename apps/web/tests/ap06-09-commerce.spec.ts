import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type APIResponse } from "./fixtures";
import type { DashboardLayout } from "../../../packages/studio/src/dashboard";
import type { StudioLayout } from "../../../packages/studio/src/layout";
import type { StudioProfileDocument } from "../../../packages/studio/src/profile";
import type { StudioTableLayout, StudioTablePreferences } from "../../../packages/studio/src/table";

const fixturePath = process.env.E2E_AP06_09_FIXTURE;
test.skip(!fixturePath, "requires the isolated AP06.09 Commerce fixture");

type Fixture = {
  email: string;
  password: string;
  userId: string;
  projectId: string;
  otherProjectId: string;
  channelId: string;
  articleId: string;
  studio: boolean;
};

function browserOrigin() {
  return new URL(test.info().project.use.baseURL!).origin;
}

async function signIn(request: APIRequestContext, fixture: Fixture) {
  const response = await request.post("/api/auth/sign-in/email", {
    headers: { origin: browserOrigin() },
    data: { email: fixture.email, password: fixture.password }, timeout: 45_000,
  });
  expect(response.status(), "fixture sign-in").toBe(200);
}

async function body<T>(response: APIResponse): Promise<T> {
  expect(response.status(), new URL(response.url()).pathname).toBe(200);
  return response.json();
}

for (const locale of ["de", "en"] as const) {
  test(`moves from the Commerce dashboard to the same authorized worklist in ${locale}`, async ({ page }) => {
    const fixture = JSON.parse(await readFile(fixturePath!, "utf8")) as Fixture;
    const root = `/p/${fixture.projectId}`;
    const de = locale === "de";
    await page.addInitScript(language => localStorage.setItem("orbit.locale", language), locale);
    await signIn(page.request, fixture);
    await page.goto(`${root}/commerce`);
    const dashboard = page.locator('[data-dashboard-id="erp.commerce"]');
    await expect(dashboard.getByRole("heading", { name: de ? "Offene Klärfälle" : "Open clarifications" })).toBeVisible();
    await dashboard.getByRole("heading", { name: de ? "Offene Klärfälle" : "Open clarifications" })
      .locator("..").getByRole("link").click();
    await expect(page.getByRole("heading", { name: de ? "Klärfälle" : "Clarifications", exact: true })).toBeVisible();
    const list = page.getByRole("table", { name: de ? "Klärfälle" : "Clarifications" });
    if (fixture.studio) await expect(list).toHaveAttribute("data-studio-table", "commerce.clarifications");
    else await expect(list).not.toHaveAttribute("data-studio-table");
    await expect(list.getByText("AP0609-IMPORT")).toBeVisible();
    await expect(list.getByText("AP0609-RETURN")).toBeVisible();
    await page.getByRole("combobox", { name: de ? "Herkunft" : "Source" }).selectOption("import");
    await expect(list.getByText("AP0609-IMPORT")).toBeVisible();
    await expect(list.getByText("AP0609-RETURN")).toHaveCount(0);
    await page.getByRole("button", { name: de ? "Details öffnen AP0609-IMPORT" : "Open details AP0609-IMPORT" }).click();
    await page.getByRole("link", { name: de ? "Vorgang öffnen" : "Open process" }).click();
    await expect(page).toHaveURL(/\/commerce\/order-imports\?.*receipt=/);
    await expect(page.getByRole("heading", { name: "AP0609-IMPORT", exact: true })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${root}/commerce/stock-conflicts?channel=${fixture.channelId}`);
    const search = page.getByRole("searchbox", { name: de ? "Arbeitsliste durchsuchen" : "Search worklist" });
    await expect(search).toBeVisible();
    await search.focus();
    await page.keyboard.type("AP0609");
    await expect(page.getByRole("row").filter({ hasText: "AP0609-STOCK" })).toBeVisible();
    const audit = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(audit.violations).toEqual([]);

    await page.goto(`${root}/inventory/articles/${fixture.articleId}?articleSection=sales-channels`);
    await expect(page.getByRole("heading", { name: /Zuordnungen und Listings|Assignments and listings/ })).toBeVisible();
  });
}

test("Commerce Studio views keep layouts and profiles versioned and project scoped", async ({ request }) => {
  test.setTimeout(240_000);
  const fixture = JSON.parse(await readFile(fixturePath!, "utf8")) as Fixture;
  test.skip(!fixture.studio, "requires Studio");
  await signIn(request, fixture);
  const headers = { origin: browserOrigin() };
  async function write(path: string, method: "PUT" | "POST", data: unknown) {
    // Stay below the ordinary per-client mutation rate while walking every registered table.
    await new Promise(resolve => setTimeout(resolve, 750));
    return request.fetch(path, { method, headers, data });
  }
  const path = `/api/projects/${fixture.projectId}/studio/tables`;
  const { tables } = await body<{ tables: { id: string; key: string; module: string }[] }>(await request.get(path));
  const commerce = tables.filter(table => table.module === "commerce");
  expect(commerce.map(table => table.id)).toEqual(expect.arrayContaining([
    "commerce.stock-rules", "commerce.stock-allocations", "commerce.reservations",
    "commerce.stock-conflicts", "commerce.sync-errors", "commerce.clarifications",
  ]));
  type Revision<Layout = StudioTableLayout> = { revision: number; published: { revision: number } | null; standardLayout: Layout };
  type Active = { source: string; layout: StudioTableLayout; profile: { level: string; profileId?: string } };
  function active(projectId: string, tableId: string) {
    return request.get(`/api/projects/${projectId}/studio/tables/${tableId}/active`).then(body<Active>);
  }
  const layouts = new Map<string, { standard: StudioTableLayout; custom: StudioTableLayout }>();
  const formAndDashboard = [
    { kind: "dashboard", route: "dashboards/erp.commerce", key: "erp.commerce" },
    { kind: "form", route: "views/inventory.article.detail", key: "inventory.article.detail" },
    { kind: "form", route: "views/inventory.article.quick", key: "inventory.article.quick" },
  ] as const;
  const extraLayouts = new Map<string, { standard: StudioLayout | DashboardLayout; custom: StudioLayout | DashboardLayout }>();
  for (const view of formAndDashboard) {
    const endpoint = `/api/projects/${fixture.projectId}/studio/${view.route}`;
    const current = () => request.get(`${endpoint}/active`).then(body<{ layout: unknown }>);
    const initial = await body<Revision<StudioLayout | DashboardLayout>>(await request.get(endpoint));
    const standard = initial.standardLayout;
    let custom: StudioLayout | DashboardLayout;
    if ("sections" in standard) {
      const [first, ...others] = standard.sections;
      custom = { ...standard, sections: [{ ...first!, title: "Acceptance section" }, ...others] };
    } else {
      const [root, ...others] = standard.nodes;
      if (!root || !("children" in root)) throw new Error(`Missing container for ${view.key}`);
      const [first, ...children] = root.children;
      if (!first || !("children" in first)) throw new Error(`Missing section for ${view.key}`);
      custom = { ...standard, nodes: [{ ...root, children: [{ ...first, title: "Acceptance section" }, ...children] }, ...others] };
    }
    extraLayouts.set(view.key, { custom, standard });
    const draft = await body<Revision>(await write(`${endpoint}/draft`, "PUT", {
      expectedRevision: initial.revision, name: "Commerce acceptance", layout: custom,
    }));
    expect((await current()).layout).toMatchObject(standard);
    const published = await body<Revision>(await write(`${endpoint}/publish`, "POST", { expectedRevision: draft.revision }));
    expect((await current()).layout).toMatchObject(custom);
    const reset = await body<Revision>(await write(`${endpoint}/restore-standard`, "POST", { expectedRevision: published.revision }));
    expect((await current()).layout).toMatchObject(standard);
    const restored = await body<Revision>(await write(`${endpoint}/restore`, "POST", {
      expectedRevision: reset.revision, revision: published.published!.revision,
    }));
    expect((await current()).layout).toMatchObject(custom);
    await body(await write(`${endpoint}/restore-standard`, "POST", { expectedRevision: restored.revision }));
  }

  for (const table of commerce) {
    const endpoint = `${path}/${table.id}`;
    let initial = await body<Revision>(await request.get(endpoint));
    if (initial.published) {
      initial = await body<Revision>(await write(endpoint + "/restore-standard", "POST", {
        expectedRevision: initial.revision,
      }));
    }
    const current = () => active(fixture.projectId, table.id);
    const first = initial.standardLayout.columns[0]!;
    const custom = {
      ...initial.standardLayout,
      columns: [{ ...first, width: first.width + 10 }, ...initial.standardLayout.columns.slice(1)],
    };
    layouts.set(table.id, { standard: initial.standardLayout, custom });
    const draft = await body<Revision>(await write(endpoint + "/draft", "PUT", { expectedRevision: initial.revision, layout: custom }));
    expect((await current()).source).toBe("standard");
    const published = await body<Revision>(await write(endpoint + "/publish", "POST", { expectedRevision: draft.revision }));
    expect(await current()).toMatchObject({ source: "published", layout: custom });
    const standard = await body<Revision>(await write(endpoint + "/restore-standard", "POST", { expectedRevision: published.revision }));
    expect((await current()).source).toBe("standard");
    const restored = await body<Revision>(await write(endpoint + "/restore", "POST", { expectedRevision: standard.revision, revision: published.published!.revision }));
    expect(await current()).toMatchObject({ source: "published", layout: custom });

    const preferences = endpoint + "/preferences";
    type PreferenceState = { revision: number; context?: string; preferences: StudioTablePreferences; };
    const existing = await body<PreferenceState>(await request.get(preferences));
    const saved: StudioTablePreferences = {
      schemaVersion: 1, activeId: "acceptance", defaultId: "acceptance", quick: null,
      views: [{ id: "acceptance", name: "Acceptance", layout: custom }],
    };
    const stored = await body<PreferenceState>(await write(preferences, "PUT", { expectedRevision: existing.revision, context: existing.context, preferences: saved }));
    expect(stored.preferences.views).toEqual(saved.views);
    await body(await write(preferences, "PUT", { expectedRevision: stored.revision, context: stored.context, preferences: existing.preferences }));
    await body(await write(endpoint + "/restore-standard", "POST", { expectedRevision: restored.revision }));
  }

  const profiles = `/api/projects/${fixture.projectId}/studio/profiles`;
  type Profile = { id: string; revision: number };
  async function publishProfile(name: string, assignments: StudioProfileDocument["assignments"]) {
    const profile = await body<Profile>(await write(profiles, "POST", { document: {
      schemaVersion: 1, name, assignments,
      views: [
        ...commerce.map(table => ({
          kind: "table", viewKey: table.key, source: "configuration", configuration: layouts.get(table.id)!.custom,
        })),
        ...formAndDashboard.map(view => ({
          kind: view.kind, viewKey: view.key, source: "configuration", configuration: extraLayouts.get(view.key)!.custom,
        })),
      ],
    } }));
    return body<Profile>(await write(`${profiles}/${profile.id}/publish`, "POST", { expectedRevision: profile.revision }));
  }
  const role = await publishProfile("Commerce role acceptance", { userIds: [], roles: [{ module: "commerce", role: "owner" }] });
  for (const table of commerce) {
    expect(await active(fixture.projectId, table.id)).toMatchObject({
      profile: { level: "role", profileId: role.id }, layout: layouts.get(table.id)!.custom,
    });
  }

  for (const view of formAndDashboard) {
    expect(await body(await request.get(`/api/projects/${fixture.projectId}/studio/${view.route}/active`))).toMatchObject({
      profile: { level: "role", profileId: role.id }, layout: extraLayouts.get(view.key)!.custom,
    });
  }

  const user = await publishProfile("Commerce user acceptance", { userIds: [fixture.userId], roles: [] });
  for (const table of commerce) {
    expect(await active(fixture.projectId, table.id)).toMatchObject({
      profile: { level: "user", profileId: user.id }, layout: layouts.get(table.id)!.custom,
    });
    expect(await active(fixture.otherProjectId, table.id)).toMatchObject({
      profile: { level: "standard" }, layout: layouts.get(table.id)!.standard,
    });
  }
  for (const view of formAndDashboard) {
    expect(await body(await request.get(`/api/projects/${fixture.projectId}/studio/${view.route}/active`))).toMatchObject({
      profile: { level: "user", profileId: user.id }, layout: extraLayouts.get(view.key)!.custom,
    });
    expect(await body(await request.get(`/api/projects/${fixture.otherProjectId}/studio/${view.route}/active`))).toMatchObject({
      profile: { level: "standard" }, layout: extraLayouts.get(view.key)!.standard,
    });
  }
  expect(await body(await request.get(`/api/projects/${fixture.otherProjectId}/commerce/worklists/clarifications`)))
    .toMatchObject({ items: [] });
  for (const profile of [user, role]) {
    await body(await write(`${profiles}/${profile.id}/archive`, "POST", { expectedRevision: profile.revision }));
  }
});
