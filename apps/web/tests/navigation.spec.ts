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
  ? ["Overview", "Orbit Chat", "Tickets", "Approvals"]
  : ["Overview", "Orbit Chat", "Approvals", "Content"];

// A navigation entry's text or accessible name, with or without its
// attention badge ("Tickets 2 to do"; UI restructure §4.4): the counts depend
// on the stack's data.
function badged(name: string): RegExp {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}(?:\\s?!?\\d+\\s.*)?$`);
}

function account() {
  return JSON.parse(
    readFileSync(resolve(process.env.E2E_SEED ?? ".runtime/e2e-user.json"), "utf8"),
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
  ["top", "Overview", ""],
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
  // This case starts the shell from scratch at every available URL. The
  // per-assertion timeout still catches an individual page that fails to load.
  test.setTimeout(60_000 + 5_000 * PAGES.length);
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

  // Every existing URL remains reachable. Global business entries stay marked
  // current; module-specific destinations now live in local navigation.
  const nav = page.getByRole("navigation", { name: "Workspace", exact: true });
  for (const [group, , path] of PAGES) {
    await page.goto(`${base}${path}`);
    await expect(page).toHaveURL(new RegExp(`${base}${path}$`));
    await expect(page.getByText("Page not found", { exact: true })).toHaveCount(
      0,
    );
    await expect(nav.locator('a[aria-current="page"]')).toHaveCount(1);
    if (["marketing", "knowledge", "cms", "social"].includes(group)) {
      await expect(
        page.getByRole("navigation", { name: /^Module navigation:/ }),
      ).toBeVisible();
    }
  }
  for (const path of ["/operations", "/marketing/calendar"]) {
    await page.goto(`${base}${path}`);
    await page.reload();
    await expect(nav.locator('a[aria-current="page"]')).toHaveCount(1);
    await expect(page.locator(".breadcrumb")).toContainText(project.name);
  }
  await page.goto(`${base}/marketing`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Marketing", exact: true }),
  ).toBeVisible();
  await expect(
    nav.getByRole("link", { name: "Marketing management", exact: true }),
  ).toHaveAttribute("aria-current", "page");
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
  await page.goto(`${base}/marketing`);
  await page
    .getByRole("navigation", { name: /^Module navigation:/ })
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
  const germanMobile = page.getByRole("navigation", { name: "Mobiler Arbeitsbereich" });
  await expect(germanMobile.getByRole("link")).toHaveText(
    SUPPORT
      ? ["Übersicht", "Orbit Chat", "Tickets", "Freigaben"].map(badged)
      : ["Übersicht", "Orbit Chat", "Freigaben", "Inhalte"].map(badged),
  );
  await expect(germanMobile.getByRole("button", { name: "Mehr" })).toBeVisible();
  await page.goto(`${base}/nope`);
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "EN", exact: true }).click();
});

test("business areas default closed on home and retain multiple open preferences", async ({
  page,
}) => {
  const { projectId } = await signIn(page);
  await page.setViewportSize({ width: 1440, height: 960 });
  await openHome(page, `/p/${projectId}`);
  const nav = page.getByRole("navigation", { name: "Workspace", exact: true });
  const marketing = nav.getByRole("button", { name: "Marketing", exact: true });
  const knowledge = nav.getByRole("button", {
    name: "Knowledge & documents",
    exact: true,
  });
  await expect(marketing).toHaveAttribute("aria-expanded", "false");
  await marketing.click();
  await knowledge.click();
  await expect(
    nav.getByRole("link", { name: "Marketing management", exact: true }),
  ).toBeVisible();
  await expect(
    nav.getByRole("link", { name: "Project knowledge", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(marketing).toHaveAttribute("aria-expanded", "true");
  await expect(knowledge).toHaveAttribute("aria-expanded", "true");
  await marketing.click();
  await page.goto(`/p/${projectId}/marketing/missions`);
  await expect(marketing).toHaveAttribute("aria-expanded", "true");
  await expect(
    page
      .getByRole("navigation", { name: /^Module navigation:/ })
      .getByRole("link", { name: "Missions", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await marketing.click();
  await expect(marketing).toHaveAttribute("aria-expanded", "false");
  await page.goto(`/p/${projectId}/marketing/calendar`);
  await expect(marketing).toHaveAttribute("aria-expanded", "true");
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
  for (const group of ["Marketing", "Knowledge & documents", "System"]) {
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
  await nav
    .getByRole("button", { name: "Support & service", exact: true })
    .click();
  const group = nav.locator("#workspace-nav-group-support-service");
  for (const [label, path] of [
    ["Overview", "/support"],
    ["Tickets", "/support/tickets"],
    ["Support contacts", "/support/contacts"],
    ["Statistics", "/support/stats"],
  ])
    await expect(
      group.getByRole("link", { name: badged(label!) }),
    ).toHaveAttribute("href", `${base}${path}`);
  for (const [name, path] of [
    ["Overview", "/support"],
    ["Tickets", "/support/tickets"],
    ["Support contacts", "/support/contacts"],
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
    ["Overview", "Orbit Chat", "Tickets", "Approvals"].map(badged),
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
