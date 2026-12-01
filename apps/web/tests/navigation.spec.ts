import { test, expect, type Page } from "./fixtures";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";

// Web shell and navigation (WP1.7, UI restructure): pickers, project home,
// every page by URL, the grouped and collapsible sidebar, legacy redirects,
// not-found pages, mobile bar, keyboard and DE/EN labels.

// With the support module on (E2E_SUPPORT=1), its Tickets entry takes the
// bottom bar's third place (rank 20) and Content drops off.
const SUPPORT = process.env.E2E_SUPPORT === "1";
// Marketing's Plans and Assignments pages show only while Orbit Agents is on
// (ORBIT_AGENTS; e9c5d9d). E2E_AGENTS=1 declares an agents-enabled stack.
const AGENTS = process.env.E2E_AGENTS === "1";
const agentPage = (name: string, path: string): [string, string, string] => [
  "marketing",
  name,
  path,
];
const BAR = SUPPORT
  ? ["Home", "Orbit Chat", "Tickets", "Approvals"]
  : ["Home", "Orbit Chat", "Approvals", "Content"];

// A navigation entry's text or accessible name, with or without its
// attention badge ("Tickets 2 to do"; UI restructure §4.4): the counts depend
// on the stack's data.
function badged(name: string): RegExp {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}(?:\\s?!?\\d+\\s.*)?$`);
}

function account() {
  return JSON.parse(
    readFileSync(resolve(".runtime/e2e-user.json"), "utf8"),
  ) as { email: string; password: string; projectId: string };
}

async function signIn(page: Page) {
  const user = account();
  await page.goto("/");
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.getByLabel(/^Email/).fill(user.email);
    await page.getByLabel(/^Password/).fill(user.password);
    const response = page.waitForResponse((r) =>
      r.url().includes("/api/auth/sign-in/email"),
    );
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    if ((await response).status() !== 429) break;
    await page.waitForTimeout(10_500);
  }
  // The start page opens the last or only project, else a picker.
  await page.waitForURL(/\/(p|o)(\/|$)/);
  return user;
}

// The load event comes before the shell has rendered and stored the project as
// the last used one; wait for the home itself.
async function openHome(page: Page, base: string) {
  await page.goto(base);
  await expect(page.getByLabel("Message for Orbit Chat")).toBeVisible();
}

// Every page of the shell, by its sidebar group, label and URL below the
// project, in sidebar order: the top entries, the module groups (approvals sit
// in Marketing), then the project group. Marketing and Knowledge both have an
// "Overview", so a link is looked up inside its group's list. The support
// group (groupOrder 20) shows only on a support-enabled stack.
// The social group (ADR 0020, groupOrder 12) shows only on a stack seeded
// with E2E_SOCIAL=1; it has no settings link in the sidebar.
const SOCIAL = process.env.E2E_SOCIAL === "1";
const SOCIAL_PAGES: Array<[group: string, name: string, path: string]> = [
  ["social", "Overview", "/social"],
  ["social", "Calendar", "/social/calendar"],
  ["social", "Posts", "/social/posts"],
  ["social", "Media", "/social/media"],
  ["social", "Accounts", "/social/accounts"],
  ["social", "Analytics", "/social/analytics"],
];
// The content group (ADR 0029, groupOrder 11, between Marketing and Social)
// shows only on a stack seeded with E2E_CMS=1; it ends in "Content Settings".
const CMS = process.env.E2E_CMS === "1";
const CMS_PAGES: Array<[group: string, name: string, path: string]> = [
  ["cms", "Overview", "/cms"],
  ["cms", "Entries", "/cms/entries"],
  ["cms", "Calendar", "/cms/calendar"],
  ["cms", "Media", "/cms/media"],
  ["cms", "Categories & tags", "/cms/taxonomies"],
  ["cms", "Authors", "/cms/authors"],
];
const SUPPORT_PAGES: Array<[group: string, name: string, path: string]> = [
  ["support", "Overview", "/support"],
  ["support", "Tickets", "/support/tickets"],
  ["support", "Contacts", "/support/contacts"],
  ["support", "Statistics", "/support/stats"],
];
const PAGES: Array<[group: string, name: string, path: string]> = [
  ["top", "Home", ""],
  ["top", "Orbit Chat", "/assistant"],
  ["marketing", "Overview", "/marketing"],
  ...(AGENTS ? [agentPage("Plans", "/marketing/plans")] : []),
  ["marketing", "Missions", "/marketing/missions"],
  ...(AGENTS ? [agentPage("Assignments", "/marketing/assignments")] : []),
  ["marketing", "Content Studio", "/marketing/content"],
  ["marketing", "Editorial plan", "/marketing/calendar"],
  ["marketing", "Approvals", "/approvals"],
  ["marketing", "Assets", "/marketing/assets"],
  ["marketing", "Analytics", "/marketing/analytics"],
  ["marketing", "Memory", "/marketing/memory"],
  ...(CMS ? CMS_PAGES : []),
  ...(SOCIAL ? SOCIAL_PAGES : []),
  ...(SUPPORT ? SUPPORT_PAGES : []),
  ["knowledge", "Overview", "/knowledge"],
  ["knowledge", "Sources", "/knowledge/sources"],
  ["knowledge", "Facts", "/knowledge/facts"],
  ["knowledge", "Conflicts", "/knowledge/conflicts"],
  ["knowledge", "Import", "/knowledge/import"],
  ["knowledge", "Library", "/knowledge/library"],
  ["project", "App approvals", "/decisions"],
  ["project", "Operations", "/operations"],
];

// The project group ends with the one settings entry, which opens the
// settings center (P5-D1); the center is no page of the shell, so the walk
// below leaves it out.
const CENTER_ENTRY = "Administration & settings";
// The sidebar's links in order: PAGES, with each module group ending in its
// settings link (spec §3.4; its name carries the group: "Marketing Settings"),
// then the settings entry. Knowledge has no settings section.
const SETTINGS_LINK: Record<string, string> = {
  marketing: "Marketing Settings",
  cms: "Content Settings",
  support: "Support Settings",
};


// The 13 paths from before WP1.7 and the page each one opens now: below the
// project, or (the two settings paths) in its settings center.
const LEGACY: Array<[old: string, now: string, where: "project" | "center"]> = [
  ["/", "", "project"],
  ["/missions", "/marketing/missions", "project"],
  ["/chat", "/assistant", "project"],
  ["/content", "/marketing/content", "project"],
  ["/calendar", "/marketing/calendar", "project"],
  ["/knowledge", "/knowledge", "project"],
  ["/assets", "/marketing/assets", "project"],
  ["/approvals", "/approvals", "project"],
  ["/analytics", "/marketing/analytics", "project"],
  ["/memory", "/marketing/memory", "project"],
  ["/connectors", "/integrations/connections", "center"],
  ["/operations", "/operations", "project"],
  ["/settings", "/overview", "center"],
];

test("pickers, project home and every page have their own URL", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 960 });
  const user = await signIn(page);
  const me = await (await page.request.get("/api/me")).json();
  const project = me.projects.find(
    (p: { id: string }) => p.id === user.projectId,
  );

  // Organization and project pickers.
  await page.goto("/o");
  await expect(
    page.getByRole("heading", { name: "Choose an organization" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: new RegExp(me.workspaces[0].name) })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/o/${project.workspaceId}$`));
  await expect(
    page.getByRole("heading", { name: "Choose a project" }),
  ).toBeVisible();
  await page.locator(`a[href="/p/${user.projectId}"]`).click();

  // Project home: greeting, assistant prompt, status strip, the attention
  // list and the module cards; the project's name is in the breadcrumb.
  const base = `/p/${user.projectId}`;
  await expect(page).toHaveURL(new RegExp(`${base}$`));
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: /^Good (morning|afternoon|evening)\b/,
    }),
  ).toBeVisible();
  await expect(
    page.locator(".breadcrumb").getByText(project.name, { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Message for Orbit Chat")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "View operations" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Needs your attention" }),
  ).toBeVisible();
  await expect(page.locator(".module-tile")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 2, name: "Marketing · in progress" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "System status" }),
  ).toBeVisible();

  // Every page from the sidebar, in order; the URL is shareable.
  const nav = page.getByRole("navigation", { name: "Workspace" });
  // Other independently activated modules may share this fixture project.
  // Pin each baseline group's complete contents; catalog category order is tested
  // separately and does not change the page URLs or labels within a module.
  for (const group of new Set(PAGES.map(([owner]) => owner).filter(owner => owner !== "top"))) {
    const expected: Array<string | RegExp> = PAGES.filter(([owner]) => owner === group).map(([,name]) => badged(name));
    if (SETTINGS_LINK[group]) expected.push(SETTINGS_LINK[group]!);
    if (group === "project") expected.push(CENTER_ENTRY);
    await expect(nav.locator(`#nav-group-${group}`).getByRole("link")).toHaveText(expected);
  }
  const entry = (group: string, name: string) =>
    (group === "top" ? nav : nav.locator(`#nav-group-${group}`)).getByRole(
      "link",
      { name: badged(name) },
    );
  await expect(entry("project", CENTER_ENTRY)).toHaveAttribute(
    "href",
    `/manage/p/${user.projectId}`,
  );
  for (const [group, name, path] of PAGES) {
    await entry(group, name).click();
    await expect(page).toHaveURL(new RegExp(`${base}${path}$`));
    await expect(entry(group, name)).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("Page not found")).toHaveCount(0);
  }
  // The tab title carries the group, so the two "Overview" pages differ.
  for (const [group, path] of [
    ["Marketing", "/marketing"],
    ["Knowledge", "/knowledge"],
  ])
    await test.step(`${group} overview title`, async () => {
      await page.goto(`${base}${path}`);
      await expect(page).toHaveTitle(
        new RegExp(`^${group} / Overview · ${project.name} · EDS Orbit$`),
      );
    });
  // The module groups and the project group, each with its entries.
  for (const group of ["Marketing", "Knowledge", "Project"])
    await expect(
      nav.getByRole("button", { name: badged(group) }),
    ).toHaveAttribute("aria-expanded", "true");
  // Deep links survive a reload: one platform page and one module page.
  // Not every page: the whole suite shares one client address and the API's
  // read limit (600 per minute).
  for (const [group, name, path] of [
    ["project", "Operations", "/operations"],
    ["marketing", "Editorial plan", "/marketing/calendar"],
  ]) {
    await page.goto(`${base}${path}`);
    await expect(entry(group, name)).toHaveAttribute("aria-current", "page");
  }

  // The module root is the module's overview, not a redirect to a page.
  await page.goto(`${base}/marketing`);
  await expect(page).toHaveURL(new RegExp(`${base}/marketing$`));
  await expect(
    page.getByRole("heading", { level: 1, name: "Marketing" }),
  ).toBeVisible();
  await expect(entry("marketing", "Overview")).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("legacy paths redirect, unknown paths say so", async ({ page }) => {
  test.setTimeout(120_000);
  const user = await signIn(page);
  const base = `/p/${user.projectId}`;
  // The two settings paths go on to the center (settings-center-on.spec.ts
  // covers their sections).
  const manage = `/manage/p/${user.projectId}`;
  await openHome(page, base);
  for (const [old, now, where] of LEGACY) {
    await page.goto(old);
    await expect(page, old).toHaveURL(
      new RegExp(`${where === "center" ? manage : base}${now}$`),
    );
  }
  // Query and hash survive the redirect (the Google Drive callback uses one).
  await page.goto("/settings?googleDrive=ready");
  await expect(page).toHaveURL(
    new RegExp(`${manage}/integrations/google-drive\\?googleDrive=ready$`),
  );

  await page.goto(`${base}/nope`);
  await expect(
    page.getByRole("heading", { name: "Page not found" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to start" }),
  ).toHaveAttribute("href", base);
  await page.goto("/nope/deeper");
  await expect(
    page.getByRole("heading", { name: "Page not found" }),
  ).toBeVisible();
  await page.goto(`/p/${randomUUID()}`);
  await expect(
    page.getByRole("heading", { name: "Project not available" }),
  ).toBeVisible();
});

test("home prompt opens the chat without sending, 390px, keyboard and German", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const user = await signIn(page);
  const base = `/p/${user.projectId}`;
  await openHome(page, base);

  // The prompt is handed to the chat for review; nothing is sent.
  const text = `Navigation acceptance ${Date.now()}`;
  await page.getByLabel("Message for Orbit Chat").fill(text);
  await page.getByRole("button", { name: "Continue in chat" }).click();
  await expect(page).toHaveURL(new RegExp(`${base}/assistant$`));
  await expect(page.getByLabel("Message Orbit")).toHaveValue(text);
  await expect(page.locator(".chat-message", { hasText: text })).toHaveCount(0);

  // Keyboard: the skip link leads to the content, links open with Enter.
  await openHome(page, base);
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeFocused();
  await page
    .getByRole("navigation", { name: "Workspace" })
    .getByRole("link", { name: "Approvals", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${base}/approvals$`));

  // 390px: the bottom bar comes from the manifests, no horizontal scrolling.
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page, base);
  const mobile = page.getByRole("navigation", { name: "Mobile workspace" });
  await expect(mobile.getByRole("link")).toHaveText(BAR.map(badged));
  await expect(mobile.getByRole("button", { name: "More" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await mobile.getByRole("link", { name: badged(BAR[3]!) }).click();
  await expect(page).toHaveURL(
    new RegExp(`${base}/${SUPPORT ? "approvals" : "marketing/content"}$`),
  );

  // German labels in the shell.
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await expect(mobile.getByRole("link")).toHaveText(
    SUPPORT
      ? ["Start", "Orbit Chat", "Tickets", "Freigaben"].map(badged)
      : ["Start", "Orbit Chat", "Freigaben", "Inhalte"].map(badged),
  );
  await expect(mobile.getByRole("button", { name: "Mehr" })).toBeVisible();
  await page.goto(`${base}/nope`);
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "EN", exact: true }).click();
});

const COLLAPSED_KEY = "orbit.nav.collapsed";

test("sidebar groups collapse and stay collapsed after reload", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 960 });
  const user = await signIn(page);
  const base = `/p/${user.projectId}`;
  await openHome(page, base);
  const nav = page.getByRole("navigation", { name: "Workspace" });
  const marketing = nav.getByRole("button", { name: /^Marketing/ });
  const knowledge = nav.getByRole("button", { name: /^Knowledge/ });
  const missions = nav.getByRole("link", { name: "Missions", exact: true });

  // All groups are open by default.
  await expect(marketing).toHaveAttribute("aria-expanded", "true");
  await expect(knowledge).toHaveAttribute("aria-expanded", "true");
  await expect(missions).toBeVisible();

  // Collapsing hides the entries of that group only.
  await marketing.click();
  await expect(marketing).toHaveAttribute("aria-expanded", "false");
  await expect(missions).toBeHidden();
  await expect(
    nav.getByRole("link", { name: "Sources", exact: true }),
  ).toBeVisible();

  // The state is remembered in this browser: still collapsed on Home after a
  // reload (wait for the shell before looking for the missing link).
  await page.reload();
  await expect(page.getByLabel("Message for Orbit Chat")).toBeVisible();
  await expect(marketing).toHaveAttribute("aria-expanded", "false");
  await expect(missions).toBeHidden();
  await expect(knowledge).toHaveAttribute("aria-expanded", "true");

  // The header opens the group again.
  await marketing.click();
  await expect(marketing).toHaveAttribute("aria-expanded", "true");
  await expect(missions).toBeVisible();
});

test("navigating to a page opens its collapsed group", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 960 });
  const user = await signIn(page);
  const base = `/p/${user.projectId}`;
  await openHome(page, base);
  const nav = page.getByRole("navigation", { name: "Workspace" });
  const marketing = nav.getByRole("button", { name: /^Marketing/ });
  const missions = nav.getByRole("link", { name: "Missions", exact: true });

  // Marketing is collapsed in storage, then a deep link opens one of its pages.
  await page.evaluate(
    (key) => localStorage.setItem(key, JSON.stringify(["marketing"])),
    COLLAPSED_KEY,
  );
  await page.goto(`${base}/marketing/missions`);
  await expect(marketing).toHaveAttribute("aria-expanded", "true");
  await expect(missions).toBeVisible();
  await expect(missions).toHaveAttribute("aria-current", "page");

  // The page opened the group for good: the storage no longer lists it.
  expect(
    await page.evaluate((key) => localStorage.getItem(key), COLLAPSED_KEY),
  ).toBe("[]");

  // The open page's group is not locked: its header still collapses it.
  await marketing.click();
  await expect(marketing).toHaveAttribute("aria-expanded", "false");
  await expect(missions).toBeHidden();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), COLLAPSED_KEY),
  ).toBe(JSON.stringify(["marketing"]));

  // Navigating to another page of that group opens it again.
  await page.goto(`${base}/marketing/calendar`);
  await expect(marketing).toHaveAttribute("aria-expanded", "true");
  await expect(
    nav.getByRole("link", { name: "Editorial plan", exact: true }),
  ).toHaveAttribute("aria-current", "page");
});

test("mobile bar shows Home, Chat and two module entries plus More", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const user = await signIn(page);
  const base = `/p/${user.projectId}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page, base);
  const mobile = page.getByRole("navigation", { name: "Mobile workspace" });
  await expect(mobile.getByRole("link")).toHaveText(BAR.map(badged));
  await expect(mobile.getByRole("button", { name: "More" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();

  // The closed sidebar sits off-screen; "More" opens it as a dialog with the
  // grouped sidebar.
  await expect(page.locator("aside.sidebar")).not.toBeInViewport();
  await mobile.getByRole("button", { name: "More" }).click();
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(drawer).toBeInViewport();
  // The drawer scrolls; each group header is reachable in it.
  for (const group of ["Marketing", "Knowledge", "Project"]) {
    const header = drawer.getByRole("button", {
      name: badged(group),
    });
    await header.scrollIntoViewIfNeeded();
    await expect(header).toBeInViewport();
  }
});

test("support group lists Overview, Tickets, Contacts and Statistics", async ({
  page,
}) => {
  // Needs a stack with the support module on, like support-widget.spec.ts.
  test.skip(
    process.env.E2E_SUPPORT !== "1",
    "needs a support-enabled stack (E2E_SUPPORT=1)",
  );
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 960 });
  const user = await signIn(page);
  const base = `/p/${user.projectId}`;
  await openHome(page, base);
  const nav = page.getByRole("navigation", { name: "Workspace" });
  const group = nav.locator("#nav-group-support");
  // The group ends with its settings link (spec §3.4).
  await expect(group.getByRole("link")).toHaveText([
    ...["Overview", "Tickets", "Contacts", "Statistics"].map(badged),
    "Support Settings",
  ]);
  await expect(
    group.getByRole("link", { name: "Support Settings", exact: true }),
  ).toHaveAttribute(
    "href",
    `/manage/p/${user.projectId}/modules/support/settings`,
  );
  for (const [name, path] of [
    ["Overview", "/support"],
    ["Tickets", "/support/tickets"],
    ["Contacts", "/support/contacts"],
    ["Statistics", "/support/stats"],
  ]) {
    await group.getByRole("link", { name: badged(name!) }).click();
    await expect(page).toHaveURL(new RegExp(`${base}${path}$`));
    await expect(
      group.getByRole("link", { name: badged(name!) }),
    ).toHaveAttribute("aria-current", "page");
  }

  // On the bottom bar the Tickets entry points at the inbox, not the overview.
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page, base);
  const mobile = page.getByRole("navigation", { name: "Mobile workspace" });
  await expect(mobile.getByRole("link")).toHaveText(
    ["Home", "Orbit Chat", "Tickets", "Approvals"].map(badged),
  );
  await expect(
    mobile.getByRole("link", { name: badged("Tickets") }),
  ).toHaveAttribute("href", `${base}/support/tickets`);
  // Ruling R12: Tickets is current on every page of the support group.
  for (const path of [
    "/support",
    "/support/tickets",
    "/support/contacts",
    "/support/stats",
  ]) {
    await page.goto(`${base}${path}`);
    await expect(
      mobile.getByRole("link", { name: badged("Tickets") }),
      path,
    ).toHaveAttribute("aria-current", "page");
  }
});
