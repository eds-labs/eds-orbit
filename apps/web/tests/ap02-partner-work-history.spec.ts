import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { openPartnerSection } from "./ap02-partner-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and partner Work fixtures",
);

test("links project tasks, opens their native detail, removes links and hides tasks when Work is disabled", async ({
  page,
}, testInfo) => {
  const { projectId, partnerId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    partnerId: string;
  };
  const crm = `/p/${projectId}/crm/partners?partner=${partnerId}`;
  const api = `/api/projects/${projectId}`;
  const linksPath = `${api}/work/partners/${partnerId}/tasks`;
  const attachedTitle = "AP02 Work attached task";
  const unlinkedTitle = "AP02 Work unlinked task";
  const privateTitle = "AP02 Work private task";
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const headers = { origin: new URL(page.url()).origin };

  async function openTasks() {
    await page.goto(crm);
    await expect(
      page.getByRole("heading", {
        name: "AP02 Synthetic Customer",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Back to list", exact: true })
      .click();
    await openPartnerSection(page, "Tasks");
  }
  async function lookup(title: string) {
    const response = await page.request.get(
      `${api}/work/tasks?${new URLSearchParams({ q: title })}`,
    );
    expect(response.ok()).toBeTruthy();
    const { items } = (await response.json()) as {
      items: Array<{ id: string; number: number; title: string }>;
    };
    const task = items.find((item) => item.title === title);
    expect(task).toBeDefined();
    return task!;
  }

  await openTasks();
  const panel = page.getByRole("region", { name: "Tasks", exact: true });
  const list = panel.getByRole("list", { name: "Tasks", exact: true });
  const attached = list
    .getByRole("listitem")
    .filter({ hasText: attachedTitle });
  const unlinked = list
    .getByRole("listitem")
    .filter({ hasText: unlinkedTitle });
  await expect(attached).toBeVisible();
  await expect(unlinked).toHaveCount(0);
  await expect(panel.getByText(privateTitle)).toHaveCount(0);

  const task = await lookup(unlinkedTitle);
  const ownPrivate = await lookup(privateTitle);
  const attach = panel.getByRole("button", { name: "Link task", exact: true });
  const input = panel.getByRole("textbox", {
    name: "Task number",
    exact: true,
  });
  await input.fill(String(ownPrivate.number));
  await attach.click();
  await expect(
    panel.getByText("This project task is unavailable.", { exact: true }),
  ).toBeVisible();
  await expect(panel.getByText(privateTitle)).toHaveCount(0);

  let addedLinkId: string | undefined;
  try {
    await input.fill(`#${task.number}`);
    const [linkedResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === linksPath &&
          response.request().method() === "POST",
      ),
      attach.click(),
    ]);
    expect(linkedResponse.ok()).toBeTruthy();
    addedLinkId = ((await linkedResponse.json()) as { linkId: string }).linkId;
    await expect(
      panel.getByText("Task linked.", { exact: true }),
    ).toBeVisible();
    await expect(unlinked).toBeVisible();

    await unlinked
      .getByRole("button", { name: `Remove link #${task.number}`, exact: true })
      .click();
    const modal = page.getByRole("dialog", {
      name: `Remove task link #${task.number}`,
      exact: true,
    });
    const [removedResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === `${linksPath}/${addedLinkId}` &&
          response.request().method() === "DELETE",
      ),
      modal.getByRole("button", { name: "Remove link", exact: true }).click(),
    ]);
    expect(removedResponse.ok()).toBeTruthy();
    addedLinkId = undefined;
    await expect(unlinked).toHaveCount(0);
    await expect(
      panel.getByText("Link removed.", { exact: true }),
    ).toBeVisible();
    expect((await lookup(unlinkedTitle)).id).toBe(task.id);
  } finally {
    if (addedLinkId)
      await page.request.delete(`${linksPath}/${addedLinkId}`, { headers });
  }

  const source = attached.getByRole("link", {
    name: new RegExp(`^Open task #\\d+ ${attachedTitle}$`),
  });
  const nativeHref = (await source.getAttribute("href"))!;
  expect(nativeHref).toMatch(/\/work\/tasks\?task=/);
  await source.click();
  await expect(
    page.getByRole("heading", { name: new RegExp(attachedTitle) }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("crm-work-task-native-1440.png"),
  });

  await openTasks();
  await expect(attached).toBeVisible();
  const toggle = `${api}/modules/work`;
  expect(
    (
      await page.request.put(toggle, { headers, data: { enabled: false } })
    ).ok(),
  ).toBeTruthy();
  try {
    await panel
      .getByRole("button", { name: "Refresh tasks", exact: true })
      .click();
    await expect(
      panel.getByText("Tasks are unavailable to you in this project.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(panel.getByText(attachedTitle)).toHaveCount(0);
    await expect(panel.getByRole("link")).toHaveCount(0);
    await expect(attach).toHaveCount(0);
    await page.goto(nativeHref);
    await expect(
      page.getByText("Module turned off", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(attachedTitle)).toHaveCount(0);
  } finally {
    expect(
      (
        await page.request.put(toggle, { headers, data: { enabled: true } })
      ).ok(),
    ).toBeTruthy();
  }

  await openTasks();
  await expect(attached).toBeVisible();
  await page.getByRole("button", { name: "DE", exact: true }).click();
  const localized = page.getByRole("region", { name: "Aufgaben", exact: true });
  const taskLink = localized.getByRole("link", {
    name: new RegExp(`^Aufgabe öffnen #\\d+ ${attachedTitle}$`),
  });
  await expect(taskLink).toBeVisible();
  await expect(
    localized.getByRole("textbox", { name: "Aufgabennummer", exact: true }),
  ).toBeVisible();
  for (const width of [761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await taskLink.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("crm-work-history-390.png"),
      });
  }
});
