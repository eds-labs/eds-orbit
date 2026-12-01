import { test, expect, type Page } from "./fixtures";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function account() {
  return JSON.parse(
    readFileSync(resolve(".runtime/e2e-user.json"), "utf8"),
  ) as { email: string; password: string; projectId: string };
}

// better-auth allows three sign-ins per 10 seconds; short consecutive tests can
// exceed that, so a rate-limited sign-in waits out the window once.
// Pages by their old name; the shell serves them under /p/:projectId (WP1.7).
const VIEW = {
  knowledge: "knowledge",
  missions: "marketing/missions",
  content: "marketing/content",
  calendar: "marketing/calendar",
  analytics: "marketing/analytics",
  operations: "operations",
  chat: "assistant",
  // Action requests live on the shared decisions page, not marketing approvals.
  decisions: "decisions",
} as const;
const open = (page: Page, projectId: string, view: keyof typeof VIEW) =>
  page.goto(`/p/${projectId}/${VIEW[view]}`);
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
  // With several projects a fresh browser lands on the project picker.
  await page.waitForURL(/\/(p|o)(\/|$)/);
  if (!new URL(page.url()).pathname.startsWith("/p/"))
    await page.goto(`/p/${user.projectId}`);
  // The project home greets by the time of day.
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: /^Good (morning|afternoon|evening)\b/,
    }),
  ).toBeVisible();
  return user;
}

test("private chat blocks without a paid mandate and resumes after reload and project switch", async ({
  page,
}) => {
  const user = await signIn(page);
  await open(page, user.projectId, "chat");
  await expect(page.getByRole("heading", { name: "Orbit Chat" })).toBeVisible();
  await page.getByRole("button", { name: "Plan next week" }).click();
  await expect(page.getByLabel("Message Orbit")).toHaveValue(
    /Plan content drafts/,
  );
  await page.getByRole("button", { name: "Analyze website" }).click();
  await expect(page.getByLabel("Message Orbit")).toHaveValue(
    /already imported/,
  );
  const message = `Synthetic chat acceptance ${Date.now()}`;
  // The message itself, not the conversation's title in the history list.
  const sent = () =>
    page.locator(".chat-message-text").getByText(message, { exact: true });
  await page.getByLabel("Message Orbit").fill(message);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(sent()).toBeVisible();
  // POLICY_REQUIRED is shown as text (lib/budget-refusals.ts).
  await expect(
    page.getByText(
      /No AI spending authority for this project|APPROVED_PAID_BUDGET_REQUIRED/,
    ),
  ).toBeVisible({ timeout: 30000 });
  await page.reload();
  await expect(sent()).toBeVisible();
  const project = await page.request.post("/api/projects", {
    data: {
      name: `Chat isolation ${Date.now()}`,
      timezone: "Europe/Berlin",
      language: "en",
    },
    headers: {
      Origin: new URL(
        process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:4310",
      ).origin,
    },
  });
  expect(project.status()).toBe(201);
  const otherId = (await project.json()).id as string;
  await page.reload();
  await page.locator("#project").selectOption(otherId);
  // Switching keeps the page and changes the project in the URL.
  await expect(page).toHaveURL(new RegExp(`/p/${otherId}/assistant$`));
  await expect(sent()).toHaveCount(0);
  await page.locator("#project").selectOption(user.projectId);
  await expect(page).toHaveURL(new RegExp(`/p/${user.projectId}/assistant$`));
  await expect(sent()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page
      .getByRole("navigation", { name: "Mobile workspace" })
      .getByRole("link", { name: "Orbit Chat" }),
  ).toBeVisible();
});

test("renders streamed text, action states, source links and cancellation", async ({
  page,
}) => {
  const user = await signIn(page);
  const conversationId = "b38d9050-3dba-4ae0-851e-98d5b59e8001";
  const runId = "b38d9050-3dba-4ae0-851e-98d5b59e8002";
  let canceled = false;
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations?*`,
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: conversationId,
              title: "Synthetic plan",
              updatedAt: new Date().toISOString(),
            },
          ],
          nextCursor: null,
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations/${conversationId}?*`,
    (route) =>
      route.fulfill({
        json: {
          conversation: {
            id: conversationId,
            title: "Synthetic plan",
            updatedAt: new Date().toISOString(),
          },
          messages: [
            {
              id: "source-message",
              role: "assistant",
              text: "## Reviewable plan\n\n**Budget:** $10 daily\n\n<script>alert(1)</script>",
              cards: [
                {
                  kind: "status",
                  label: "Knowledge retrieval: lexical_degraded · index 1",
                  status: "lexical_degraded",
                },
                {
                  kind: "source",
                  label: "Official source",
                  href: "/knowledge",
                  status: "verified",
                },
              ],
            },
          ],
          runs: [],
          proposals: [
            {
              id: "proposal-1",
              groupId: "group-1",
              version: 1,
              payloadHash: "0".repeat(64),
              status: "proposed",
              action: null,
              payload: {
                mission: {
                  title: "Synthetic week",
                  goal: "Explain the product",
                  audience: "Test audience",
                  channels: ["x-test"],
                  startAt: new Date().toISOString(),
                  endAt: new Date(Date.now() + 86400000).toISOString(),
                  maxContents: 1,
                  sourceIds: [],
                  assetIds: [],
                },
                firstDraftMaxMicros: 100,
                planMaxMicros: 100,
                sources: [],
                assets: [],
              },
            },
          ],
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations/${conversationId}/messages`,
    (route) =>
      route.fulfill({ status: 202, json: { runId, status: "queued" } }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/runs/${runId}/cancel`,
    (route) => {
      canceled = true;
      return route.fulfill({ json: { id: runId, status: "canceled" } });
    },
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/runs/${runId}/events`,
    (route) => {
      const status = canceled ? "canceled" : "running";
      const body = `id: ${canceled ? 2 : 1}\nevent: snapshot\ndata: ${JSON.stringify({ id: runId, status, partialText: "Streaming synthetic update", errorCode: null, sequence: canceled ? 2 : 1 })}\n\n`;
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body,
      });
    },
  );
  await open(page, user.projectId, "chat");
  await page
    .getByRole("button", { name: "Synthetic plan", exact: true })
    .click();
  // The API's legacy card link points into the open project.
  await expect(
    page.getByRole("link", { name: "Official source" }),
  ).toHaveAttribute("href", `/p/${user.projectId}/knowledge`);
  await expect(
    page.getByText("Knowledge retrieval: lexical_degraded · index 1"),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Reviewable plan" }),
  ).toBeVisible();
  await expect(page.locator(".chat-message strong")).toHaveText("Budget:");
  await expect(page.locator(".chat-message script")).toHaveCount(0);
  await expect(page.getByText("Proposed", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Confirmation required", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Message Orbit").fill("Show progress");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Streaming synthetic update")).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.poll(() => canceled).toBe(true);
  await expect(page.getByText(/Canceled/)).toBeVisible({ timeout: 15000 });
});

test("fits a 390px phone: no sideways scroll, composer between the bars", async ({
  page,
}) => {
  const user = await signIn(page);
  const conversationId = "b38d9050-3dba-4ae0-851e-98d5b59e8201";
  const longUrl = `https://example.invalid/${"segment".repeat(30)}`;
  // Several long titles: the history row once widened the whole page.
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations?*`,
    (route) =>
      route.fulfill({
        json: {
          items: [1, 2, 3, 4].map((n) => ({
            id:
              n === 1
                ? conversationId
                : `b38d9050-3dba-4ae0-851e-98d5b59e820${n + 1}`,
            title: `Synthetic mobile conversation ${n} with a long title`,
            updatedAt: new Date().toISOString(),
          })),
          nextCursor: null,
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations/${conversationId}?*`,
    (route) =>
      route.fulfill({
        json: {
          conversation: {
            id: conversationId,
            title: "Synthetic mobile conversation 1 with a long title",
            updatedAt: new Date().toISOString(),
          },
          messages: [
            { id: "m1", role: "user", text: `Check ${longUrl}`, cards: [] },
            {
              id: "m2",
              role: "assistant",
              text: `## Mobile plan\n\n\`\`\`\nconst line = "${"x".repeat(160)}";\n\`\`\`\n\n${"A long answer line. ".repeat(40)}`,
              cards: [
                {
                  kind: "source",
                  label: "Official source",
                  href: "/knowledge",
                  status: "verified",
                },
              ],
            },
          ],
          runs: [],
          proposals: [],
        },
      }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, user.projectId, "chat");
  await page
    .getByRole("button", { name: /^Synthetic mobile conversation 1/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "Mobile plan" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  // 16 px keeps iOS from zooming into the field on focus.
  await expect(page.getByLabel("Message Orbit")).toHaveCSS("font-size", "16px");
  // With the chat scrolled under the topbar, messages and composer fit
  // between the topbar and the bottom bar.
  const layout = await page.evaluate(() => {
    const top = document.querySelector(".topbar")!.getBoundingClientRect();
    const main = document.querySelector(".chat-main")!;
    window.scrollTo(0, main.getBoundingClientRect().top + scrollY - top.height);
    const box = (selector: string) =>
      document.querySelector(selector)!.getBoundingClientRect();
    return {
      topbarBottom: box(".topbar").bottom,
      messagesTop: box(".chat-messages").top,
      sendBottom: box(".chat-compose button[type=submit]").bottom,
      navTop: box(".mobile-nav").top,
    };
  });
  expect(layout.messagesTop).toBeGreaterThanOrEqual(layout.topbarBottom - 1);
  expect(layout.sendBottom).toBeLessThanOrEqual(layout.navTop);
  // While typing, the bottom bar steps aside and Send stays on screen.
  await page.getByLabel("Message Orbit").click();
  await expect(
    page.getByRole("navigation", { name: "Mobile workspace" }),
  ).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeInViewport({ ratio: 1 });
});

test("starts a content package with one click and shows both drafts", async ({
  page,
}) => {
  const user = await signIn(page);
  const conversationId = "b38d9050-3dba-4ae0-851e-98d5b59e8101";
  const requestId = "b38d9050-3dba-4ae0-851e-98d5b59e8102";
  const packageHash = "c".repeat(64);
  let decision: Record<string, unknown> | null = null;
  const deliverable = (
    key: string,
    channelName: string,
    body: string | null,
  ) => ({
    key,
    channelId: key,
    channelName,
    platform: key,
    plannedSlotAt: null,
    status: body ? "drafted" : "planned",
    errorCode: null,
    content: body ? { id: `${key}-content`, body, status: "draft" } : null,
    review: body
      ? { valid: false, problems: ["HUMAN_CONTENT_REVIEW_REQUIRED"] }
      : null,
    revisions: body && key === "x" ? 1 : 0,
    schedule:
      body && key === "x"
        ? {
            status: "scheduled",
            scheduledAt: "2026-10-05T07:00:00.000Z",
            executionMode: "test",
            blockers: [],
          }
        : null,
  });
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations?*`,
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: conversationId,
              title: "Synthetic beta package",
              updatedAt: new Date().toISOString(),
            },
          ],
          nextCursor: null,
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations/${conversationId}?*`,
    (route) =>
      route.fulfill({
        json: {
          conversation: {
            id: conversationId,
            title: "Synthetic beta package",
            updatedAt: new Date().toISOString(),
          },
          messages: [],
          runs: [],
          proposals: [],
          packages: [
            {
              id: "package-1",
              goal: "Announce that beta access is open",
              status: decision ? "completed" : "proposed",
              ceilingMicros: 120000,
              image: {
                prompt: "Abstract open door of soft light, no text",
                maxCostMicros: 50000,
                status: decision ? "generated" : "planned",
                assetId: decision ? "asset-1" : null,
                href: decision
                  ? `/api/projects/${user.projectId}/assets/asset-1/content`
                  : null,
                errorCode: null,
              },
              actionRequest: {
                id: requestId,
                version: 1,
                packageHash,
                status: decision ? "consumed" : "pending",
              },
              deliverables: [
                deliverable(
                  "x",
                  "Synthetic X",
                  decision ? "Beta access is open. Learn more." : null,
                ),
                deliverable(
                  "telegram",
                  "Synthetic Telegram",
                  decision ? "Beta access is now open for teams." : null,
                ),
              ],
            },
          ],
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/action-requests/${requestId}/decide`,
    (route) => {
      decision = route.request().postDataJSON();
      return route.fulfill({
        json: { id: requestId, version: 2, status: "approved" },
      });
    },
  );
  await open(page, user.projectId, "chat");
  await page
    .getByRole("button", { name: "Synthetic beta package", exact: true })
    .click();
  const card = page.getByRole("region", { name: "Content package" });
  await expect(card.getByText("Confirmation required")).toBeVisible();
  await expect(card.getByText("Synthetic Telegram")).toBeVisible();
  await expect(card.getByText(/Nothing is published/)).toBeVisible();
  await card.getByRole("button", { name: "Start package" }).click();
  await expect
    .poll(() => decision)
    .toEqual({
      version: 1,
      packageHash,
      decision: "approve",
    });
  await expect(card.getByText("Drafts ready")).toBeVisible();
  await expect(
    card.getByText("Beta access is open. Learn more."),
  ).toBeVisible();
  await expect(
    card.getByText("Beta access is now open for teams."),
  ).toBeVisible();
  await expect(card.getByText("Needs review")).toHaveCount(2);
  await expect(card.getByText("Revised 1×")).toBeVisible();
  await expect(card.getByText("Scheduled", { exact: true })).toBeVisible();
  await expect(card.getByText(/· test mode/)).toBeVisible();
  await expect(card.getByText("Generated, rights review open")).toBeVisible();
  await expect(
    card.getByRole("img", { name: "Generated package image" }),
  ).toBeVisible();
  await expect(card.getByRole("button", { name: "Start package" })).toHaveCount(
    0,
  );
});

test("owner approves the package image's rights and attaches it to one draft", async ({
  page,
}) => {
  const user = await signIn(page);
  const conversationId = "b38d9050-3dba-4ae0-851e-98d5b59e8501";
  let rights: Record<string, unknown> | null = null;
  let attached: Record<string, unknown> | null = null;
  const draft = (key: string, channelName: string, body: string) => ({
    key,
    channelId: key,
    channelName,
    platform: key,
    plannedSlotAt: null,
    status: "drafted",
    errorCode: null,
    content: {
      id: `${key}-content`,
      version: 2,
      body,
      status: "reviewed",
      assetId: attached && key === "x" ? "asset-1" : null,
      // The Telegram draft was reused from another package.
      reused: key === "telegram",
    },
    review: { valid: true, problems: [] },
    revisions: 0,
    schedule: null,
  });
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations?*`,
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: conversationId,
              title: "Synthetic image package",
              updatedAt: new Date().toISOString(),
            },
          ],
          nextCursor: null,
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations/${conversationId}?*`,
    (route) =>
      route.fulfill({
        json: {
          conversation: {
            id: conversationId,
            title: "Synthetic image package",
            updatedAt: new Date().toISOString(),
          },
          messages: [],
          runs: [],
          proposals: [],
          packages: [
            {
              id: "package-2",
              goal: "Announce that beta access is open",
              status: "completed",
              ceilingMicros: 120000,
              image: {
                prompt: "Abstract open door of soft light, no text",
                maxCostMicros: 50000,
                status: "generated",
                assetId: "asset-1",
                assetVersion: 1,
                rightsApproved: Boolean(rights),
                href: `/api/projects/${user.projectId}/assets/asset-1/content`,
                errorCode: null,
              },
              actionRequest: null,
              deliverables: [
                draft("x", "Synthetic X", "Beta access is open. Learn more."),
                draft(
                  "telegram",
                  "Synthetic Telegram",
                  "Beta access is now open for teams.",
                ),
              ],
            },
          ],
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/actions/asset-status`,
    (route) => {
      rights = route.request().postDataJSON();
      return route.fulfill({ json: { id: "asset-1", version: 2 } });
    },
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/packages/package-2/attach-image`,
    (route) => {
      attached = route.request().postDataJSON();
      return route.fulfill({ json: { id: "package-2" } });
    },
  );
  await open(page, user.projectId, "chat");
  await page
    .getByRole("button", { name: "Synthetic image package", exact: true })
    .click();
  const card = page.getByRole("region", { name: "Content package" });
  await expect(
    card.getByText(/once an owner approved its usage rights/),
  ).toBeVisible();
  await expect(
    card.getByRole("button", { name: "Attach package image" }),
  ).toHaveCount(0);
  await card.getByRole("button", { name: "Approve usage rights" }).click();
  await expect
    .poll(() => rights)
    .toEqual({
      assetId: "asset-1",
      version: 1,
      assetStatus: "approved",
      confirmUsageRights: true,
    });
  await expect(card.getByText("Usage rights approved.")).toBeVisible();
  // A reused draft from another package offers no attach, with the reason.
  await expect(
    card.getByText(/from another package reused. Revise it first/),
  ).toBeVisible();
  await expect(
    card.getByRole("button", { name: "Attach package image" }),
  ).toHaveCount(1);
  await card.getByRole("button", { name: "Attach package image" }).click();
  await expect.poll(() => attached).toEqual({ deliverableKeys: ["x"] });
  await expect(card.getByText("With package image")).toBeVisible();
  await expect(
    card.getByRole("button", { name: "Attach package image" }),
  ).toHaveCount(0);
});

test("cancels a scheduled package post and reports a handed-over one honestly", async ({
  page,
}) => {
  const user = await signIn(page);
  const conversationId = "b38d9050-3dba-4ae0-851e-98d5b59e8601";
  const requests: Record<string, unknown>[] = [];
  const draft = (key: string, channelName: string, status: string) => ({
    key,
    channelId: key,
    channelName,
    platform: key,
    plannedSlotAt: null,
    status: "drafted",
    errorCode: null,
    content: {
      id: `${key}-content`,
      version: 3,
      body: `${channelName} post`,
      status: "reviewed",
      assetId: null,
    },
    review: { valid: true, problems: [] },
    revisions: 0,
    schedule: {
      status,
      scheduledAt: "2026-10-05T07:00:00.000Z",
      executionMode: "test",
      blockers: [],
      move:
        key === "x"
          ? {
              status: "awaiting_approval",
              scheduledAt: "2026-10-06T07:00:00.000Z",
            }
          : null,
    },
  });
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations?*`,
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: conversationId,
              title: "Synthetic scheduled package",
              updatedAt: new Date().toISOString(),
            },
          ],
          nextCursor: null,
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations/${conversationId}?*`,
    (route) =>
      route.fulfill({
        json: {
          conversation: {
            id: conversationId,
            title: "Synthetic scheduled package",
            updatedAt: new Date().toISOString(),
          },
          messages: [],
          runs: [],
          proposals: [],
          packages: [
            {
              id: "package-3",
              goal: "Announce that beta access is open",
              status: "completed",
              ceilingMicros: 120000,
              image: null,
              actionRequest: null,
              deliverables: [
                draft("x", "Synthetic X", "scheduled"),
                draft("telegram", "Synthetic Telegram", "published_test"),
              ],
            },
          ],
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/packages/package-3/unschedule`,
    (route) => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({
        json: { result: "not_retractable", publicationStatus: "published" },
      });
    },
  );
  await open(page, user.projectId, "chat");
  await page
    .getByRole("button", { name: "Synthetic scheduled package", exact: true })
    .click();
  const card = page.getByRole("region", { name: "Content package" });
  await expect(card.getByText(/Move to/)).toBeVisible();
  await expect(card.getByText(/Waiting for owner decision/)).toBeVisible();
  // Only the post that was not handed over offers a cancel.
  await expect(
    card.getByRole("button", { name: "Cancel schedule" }),
  ).toHaveCount(1);
  await card.getByRole("button", { name: "Cancel schedule" }).click();
  await expect.poll(() => requests).toEqual([{ deliverableKey: "x" }]);
  await expect(
    page.getByText(/already handed over and cannot be taken back/),
  ).toBeVisible();
});

test("cancels a running content package and shows what stopped", async ({
  page,
}) => {
  const user = await signIn(page);
  const conversationId = "b38d9050-3dba-4ae0-851e-98d5b59e8201";
  let canceled = false;
  const deliverable = (
    key: string,
    channelName: string,
    status: string,
    body: string | null,
  ) => ({
    key,
    channelId: key,
    channelName,
    platform: key,
    plannedSlotAt: null,
    status,
    errorCode: null,
    content: body ? { id: `${key}-content`, body, status: "draft" } : null,
    review: null,
  });
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations?*`,
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: conversationId,
              title: "Synthetic running package",
              updatedAt: new Date().toISOString(),
            },
          ],
          nextCursor: null,
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/conversations/${conversationId}?*`,
    (route) =>
      route.fulfill({
        json: {
          conversation: {
            id: conversationId,
            title: "Synthetic running package",
            updatedAt: new Date().toISOString(),
          },
          messages: [],
          runs: [],
          proposals: [],
          packages: [
            {
              id: "package-2",
              goal: "Announce that beta access is open",
              status: canceled ? "canceled" : "running",
              ceilingMicros: 70000,
              image: null,
              actionRequest: null,
              deliverables: [
                deliverable(
                  "x",
                  "Synthetic X",
                  "drafted",
                  "Beta access is open.",
                ),
                deliverable(
                  "telegram",
                  "Synthetic Telegram",
                  canceled ? "canceled" : "queued",
                  null,
                ),
              ],
            },
          ],
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/chat/packages/package-2/cancel`,
    (route) => {
      canceled = true;
      return route.fulfill({ json: { id: "package-2", status: "canceled" } });
    },
  );
  await open(page, user.projectId, "chat");
  await page
    .getByRole("button", { name: "Synthetic running package", exact: true })
    .click();
  const card = page.getByRole("region", { name: "Content package" });
  await expect(card.getByText("Drafts in progress")).toBeVisible();
  await card.getByRole("button", { name: "Cancel package" }).click();
  await expect.poll(() => canceled).toBe(true);
  await expect(card.getByText("Canceled").first()).toBeVisible();
  await expect(card.getByText("Beta access is open.")).toBeVisible();
  await expect(
    card.getByRole("button", { name: "Cancel package" }),
  ).toHaveCount(0);
});

test("owner approves an editor's package image from the approvals inbox", async ({
  page,
}) => {
  const user = await signIn(page);
  const requestId = "b38d9050-3dba-4ae0-851e-98d5b59e8301";
  let decision: Record<string, unknown> | null = null;
  await page.route(
    `**/api/projects/${user.projectId}/action-requests`,
    (route) =>
      route.fulfill({
        json: {
          items: decision
            ? []
            : [
                {
                  id: requestId,
                  version: 1,
                  actionType: "image.generate",
                  packageHash: "d".repeat(64),
                  costCeilingMicros: 50000,
                  expiresAt: new Date(Date.now() + 86400000).toISOString(),
                  requestedBy: { kind: "user", userId: "editor-1" },
                  summary: {
                    prompt: "Abstract open door of soft light, no text",
                    model: "gpt-image-2.5-flare",
                    maxCostMicros: 50000,
                    size: "1024x1024",
                    quality: "medium",
                    packageGoal: "Announce that beta access is open",
                  },
                },
              ],
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/action-requests/${requestId}/decide`,
    (route) => {
      decision = route.request().postDataJSON();
      return route.fulfill({
        json: { id: requestId, version: 2, status: "approved" },
      });
    },
  );
  await open(page, user.projectId, "decisions");
  const inbox = page.getByRole("region", { name: "Open decisions" });
  await expect(inbox.getByText("Generate image")).toBeVisible();
  await expect(
    inbox.getByText("Abstract open door of soft light, no text"),
  ).toBeVisible();
  await expect(
    inbox.getByText("Package: Announce that beta access is open"),
  ).toBeVisible();
  await inbox.getByRole("button", { name: "Approve" }).click();
  await expect
    .poll(() => decision)
    .toEqual({
      version: 1,
      packageHash: "d".repeat(64),
      decision: "approve",
    });
  await expect(inbox).toHaveCount(0);
});

test("owner schedules an exact package post from the approvals inbox", async ({
  page,
}) => {
  const user = await signIn(page);
  const requestId = "b38d9050-3dba-4ae0-851e-98d5b59e8401";
  let decision: Record<string, unknown> | null = null;
  await page.route(
    `**/api/projects/${user.projectId}/action-requests`,
    (route) =>
      route.fulfill({
        json: {
          items: decision
            ? []
            : [
                {
                  id: requestId,
                  version: 1,
                  actionType: "content.schedule",
                  packageHash: "e".repeat(64),
                  costCeilingMicros: 0,
                  expiresAt: new Date(Date.now() + 86400000).toISOString(),
                  requestedBy: { kind: "agent", userId: "editor-1" },
                  summary: {
                    channel: "x",
                    scheduledAt: "2026-10-05T07:00:00.000Z",
                    body: "Beta access is open. Learn more.",
                    executionMode: "test",
                    assetId: "asset-1",
                    packageGoal: "Announce that beta access is open",
                  },
                },
              ],
        },
      }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/action-requests/${requestId}/decide`,
    (route) => {
      decision = route.request().postDataJSON();
      return route.fulfill({
        json: { id: requestId, version: 3, status: "consumed" },
      });
    },
  );
  await open(page, user.projectId, "decisions");
  const inbox = page.getByRole("region", { name: "Open decisions" });
  await expect(inbox.getByText("Schedule post")).toBeVisible();
  await expect(inbox.getByText("Test mode")).toBeVisible();
  await expect(
    inbox.getByText("Beta access is open. Learn more."),
  ).toBeVisible();
  await expect(
    inbox.getByText(/Approving confirms exactly this text and slot/),
  ).toBeVisible();
  await expect(inbox.getByRole("img", { name: "Post image" })).toBeVisible();
  await inbox.getByRole("button", { name: "Approve" }).click();
  await expect
    .poll(() => decision)
    .toEqual({
      version: 1,
      packageHash: "e".repeat(64),
      decision: "approve",
    });
  await expect(inbox).toHaveCount(0);
});

test("Postiz owner selects exact channels for the current project", async ({
  page,
}) => {
  const user = await signIn(page);
  const connectorId = "e0e1b285-a615-4dcf-a7c2-a38bdd1d80a6";
  let selected: string[] | null = null;
  await page.route(`**/api/projects/${user.projectId}/connectors?*`, (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: connectorId,
            version: 1,
            kind: "connectors",
            projectId: user.projectId,
            data: {
              provider: "postiz",
              status: "read_verified",
              assignedIntegrationIds: selected ?? [],
              baseUrl: "https://postiz.example.invalid/api/public/v1",
              channels: [
                {
                  id: "uliquid-x",
                  name: "uLiquid X",
                  identifier: "x",
                  disabled: false,
                },
                {
                  id: "familyplan-facebook",
                  name: "FamilyPlan Facebook",
                  identifier: "facebook",
                  disabled: false,
                },
              ],
            },
          },
        ],
      },
    }),
  );
  await page.route(
    `**/api/projects/${user.projectId}/actions/postiz-assign-channels`,
    (route) => {
      selected = route.request().postDataJSON().integrationIds;
      return route.fulfill({ json: { id: connectorId, version: 2, data: {} } });
    },
  );
  // The connectors panel lives in the settings center's connections section.
  await page.goto(`/manage/p/${user.projectId}/integrations/connections`);
  await expect(page.getByText("Not assigned")).toHaveCount(2);
  await page.getByRole("checkbox", { name: /uLiquid X/ }).check();
  await page.getByRole("button", { name: "Save assignment" }).click();
  await expect.poll(() => selected).toEqual(["uliquid-x"]);
  await open(page, user.projectId, "content");
  await page.getByRole("button", { name: "New draft" }).first().click();
  await expect(
    page.getByRole("dialog").getByRole("option", { name: /uLiquid X/ }),
  ).toBeAttached();
  await expect(
    page.getByRole("dialog").getByRole("option", { name: /FamilyPlan/ }),
  ).toHaveCount(0);
});
