import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
test.skip(
  process.env.E2E_WORK !== "1",
  "Requires the local Work acceptance stack",
);
test("confirms a meeting, finds the task and approves time from two browser tabs", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(150000);
  await signIn(page);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8"));
  const root = "/api/projects/" + projectId,
    origin = new URL(baseURL!).origin;
  expect(
    (
      await page.request.put(root + "/modules/work", {
        headers: { origin },
        data: { enabled: true },
      })
    ).ok(),
  ).toBeTruthy();
  const url = "/p/" + projectId + "/work/collaboration";
  const title = "Jour fixe " + Date.now(),
    decision = "Review " + Date.now();
  await page.goto(url);
  await page.getByText("Create weekly series", { exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("First session").fill("2026-10-23T09:00");
  await page.getByRole("button", { name: "Invite to two sessions" }).click();
  await expect(
    page.getByRole("button", { name: title, exact: true }),
  ).toHaveCount(2);
  await page.getByText("Edit session", { exact: true }).click();
  await page.getByLabel("Minutes", { exact: true }).fill("Reviewed internally");
  await page.getByLabel("Published", { exact: true }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Published minutes", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Decision for Work").fill(decision);
  await page.getByLabel("Due date").fill("2026-12-08");
  await page.getByRole("button", { name: "Record decision" }).click();
  await page.getByRole("button", { name: "Confirm as project task" }).click();
  await expect(
    page.getByRole("link", { name: "Open Work task" }),
  ).toBeVisible();
  for (const width of [320, 390, 760, 761, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
  await page.keyboard.press("Control+k");
  const searchPanel = page.getByRole("dialog", { name: "Orbit Assistant" });
  await expect(searchPanel).toBeVisible();
  await searchPanel.getByLabel("Focus").selectOption(projectId);
  await searchPanel
    .locator("summary")
    .filter({ hasText: "Project search" })
    .click();
  await searchPanel
    .getByLabel("Project search", { exact: true })
    .fill(decision);
  await searchPanel
    .getByRole("button", { name: "Search", exact: true })
    .click();
  await expect(
    searchPanel.getByRole("link", { name: decision, exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("/p/" + projectId + "/work/integrations");
  await page.getByLabel("Project search", { exact: true }).fill(decision);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("link", { name: decision, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Project time" }),
  ).toBeVisible();
  const taskUrl = page.url(),
    other = await context.newPage();
  await other.goto(taskUrl);
  await Promise.all(
    [page, other].map((tab) =>
      tab.getByRole("button", { name: "Start timer", exact: true }).click(),
    ),
  );
  await page.reload();
  await expect(page.getByText(/Timer running/)).toHaveCount(1);
  await page.getByRole("button", { name: "Stop timer", exact: true }).click();
  await page.getByText("Correct", { exact: true }).click();
  const correction = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Save correction" }) });
  await correction.getByLabel("Minutes", { exact: true }).fill("42");
  await correction.getByLabel("Reason").fill("Reviewed meeting duration");
  await correction.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText(/42 min.*Open/)).toBeVisible();
  await page.getByRole("button", { name: "Approve minutes" }).click();
  await expect(page.getByText(/42 min.*Approved/)).toBeVisible();
  const csv = await (await page.request.get(root + "/work/time.csv")).text();
  const taskId = new URL(taskUrl).searchParams.get("task");
  expect(
    csv
      .split("\r\n")
      .filter((line) => line.split(",")[1] === taskId)
      .map((line) => line.split(",")[4]),
  ).toEqual(["42"]);
  await other.close();
});

test("clears an open room after leaving and resumes three messages in order", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(100000);
  await signIn(page);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8"));
  const root = "/api/projects/" + projectId,
    origin = new URL(baseURL!).origin;
  await page.request.put(root + "/modules/work", {
    headers: { origin },
    data: { enabled: true },
  });
  const created = await page.request.post(root + "/collaboration/rooms", {
    headers: { origin },
    data: { kind: "channel", title: "Browser room", memberIds: [] },
  });
  expect(created.ok()).toBe(true);
  const { id } = await created.json(),
    api = root + "/collaboration/rooms/" + id;
  const other = await context.newPage();
  const post = (body: string) =>
    other.request.post(api + "/messages", {
      headers: { origin },
      data: { body },
    });
  const initial = await (await post("First visible message")).json();
  // Hold the first reconnect after the server's bounded SSE response ends.
  // The writer can still commit while this browser has no live response.
  let hold = false,
    reconnect!: () => void,
    resume!: () => void;
  const reconnecting = new Promise<void>((resolve) => {
    reconnect = resolve;
  });
  const canResume = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route("**" + api + "/events", async (route) => {
    if (hold) {
      reconnect();
      await canResume;
    }
    await route.continue();
  });
  await page.goto("/p/" + projectId + "/work/collaboration?room=" + id);
  await expect(
    page.getByText("First visible message", { exact: true }),
  ).toBeVisible();
  hold = true;
  await reconnecting;
  hold = false;
  for (const body of [
    "Second in sequence",
    "Third in sequence",
    "Fourth in sequence",
  ])
    expect((await post(body)).ok()).toBe(true);
  const replayed = await page.evaluate(
    async ({ url, after }) => {
      const controller = new AbortController();
      try {
        const stream = await fetch(url, {
          headers: { "Last-Event-ID": String(after) },
          signal: controller.signal,
        });
        const reader = stream
          .body!.pipeThrough(new TextDecoderStream())
          .getReader();
        let text = "";
        while (!text.includes("Fourth in sequence")) {
          const chunk = await reader.read();
          if (chunk.done) break;
          text += chunk.value;
        }
        return Array.from(text.matchAll(/^id: (\d+)$/gm), (match) =>
          Number(match[1]),
        );
      } finally {
        controller.abort();
      }
    },
    { url: new URL(api + "/events", origin).href, after: initial.sequence },
  );
  expect(replayed).toEqual([2, 3, 4]);
  resume();
  const messages = page.locator('article[id^="message-"] > p');
  await expect(messages).toHaveText(
    [
      "First visible message",
      "Second in sequence",
      "Third in sequence",
      "Fourth in sequence",
    ],
    { timeout: 20000 },
  );
  expect(
    (
      await other.request.post(api + "/leave", {
        headers: { origin },
        data: {},
      })
    ).ok(),
  ).toBe(true);
  await expect(page.getByText("Conversation unavailable")).toBeVisible({
    timeout: 50000,
  });
  await expect(messages).toHaveCount(0);
  await other.close();
});
