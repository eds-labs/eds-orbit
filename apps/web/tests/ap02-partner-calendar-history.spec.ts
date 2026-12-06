import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { legacyCrmHistory, openPartnerSection } from "./ap02-partner-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 owner and partner Calendar fixtures",
);

test("links an exact authorized meeting, unlinks it, and clears native links after Collaboration is disabled", async ({
  page,
}, testInfo) => {
  const { projectId, partnerId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    partnerId: string;
  };
  const title = "AP02 Calendar partner review";
  const api = `/api/projects/${projectId}`;
  const native = `/p/${projectId}/collaboration`;
  const crm = `/p/${projectId}/crm`;
  const partner = `${crm}/partners?partner=${partnerId}`;
  const historyTitle = "Appointments";
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto(partner);
  await expect(
    page.getByRole("heading", { name: "AP02 Synthetic Customer", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to list", exact: true }).click();
  await openPartnerSection(page, historyTitle);
  const panel = page.getByRole("region", { name: historyTitle, exact: true });
  const list = panel.getByRole("list", { name: historyTitle, exact: true });
  const items = list.getByRole("listitem");
  const source = list.getByRole("link", { name: "Open meeting" });
  await expect(items).toHaveCount(1);
  await expect(items.first().getByText(title, { exact: true })).toBeVisible();
  const sourceHref = (await source.getAttribute("href"))!;
  expect(sourceHref).toMatch(/\/collaboration\?session=/);
  const originalId = new URL(
    sourceHref,
    "http://local.invalid",
  ).searchParams.get("session");

  const calendar = await page.request.get(`${api}/collaboration/calendar`);
  expect(calendar.ok()).toBeTruthy();
  const { items: meetings } = (await calendar.json()) as {
    items: Array<{ id?: string; title?: string }>;
  };
  const unlinked = meetings.find(
    (item) => item.title === title && item.id !== originalId,
  );
  expect(unlinked?.id).toBeTruthy();
  const secondHref = `${native}?session=${unlinked!.id}`;
  const origin = new URL(page.url()).origin;
  const headers = { origin };
  const mutation = `${api}/collaboration/partners/${partnerId}/sessions`;
  const input = panel.getByRole("textbox", {
    name: "Meeting link or session ID",
  });
  let addedLinkId: string | undefined;
  try {
    await input.fill(`https://example.invalid${secondHref}`);
    await panel
      .getByRole("button", { name: "Link meeting", exact: true })
      .click();
    await expect(
      panel.getByText(
        "Enter a meeting link from this project or the session ID.",
      ),
    ).toBeVisible();
    await expect(items).toHaveCount(1);
    await input.fill(`${origin}${secondHref}`);
    const [post] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === mutation &&
          response.request().method() === "POST",
      ),
      panel.getByRole("button", { name: "Link meeting", exact: true }).click(),
    ]);
    expect(post.ok()).toBeTruthy();
    addedLinkId = (await post.json()).linkId;
    await expect(items).toHaveCount(2);
    const added = items.filter({ has: page.locator(`[href="${secondHref}"]`) });
    await added
      .getByRole("button", { name: "Remove link", exact: true })
      .click();
    const modal = page.getByRole("dialog", {
      name: "Remove link",
      exact: true,
    });
    const [removed] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === `${mutation}/${addedLinkId}` &&
          response.request().method() === "DELETE",
      ),
      modal.getByRole("button", { name: "Remove link", exact: true }).click(),
    ]);
    expect(removed.ok()).toBeTruthy();
    addedLinkId = undefined;
    await expect(items).toHaveCount(1);
    expect(
      (
        await page.request.get(`${api}/collaboration/sessions/${unlinked!.id}`)
      ).ok(),
    ).toBeTruthy();
  } finally {
    if (addedLinkId)
      await page.request.delete(`${mutation}/${addedLinkId}`, { headers });
  }

  await source.click();
  const detail = page.getByRole("heading", {
    name: `${title} · Minutes`,
    exact: true,
  });
  await expect(detail).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Direct link to this meeting" }),
  ).toHaveAttribute("href", sourceHref);

  await page.goto(crm);
  const disclosure = legacyCrmHistory(
    page,
    "AP02 Synthetic Customer",
    historyTitle,
  );
  const summary = disclosure.getByText(historyTitle, { exact: true });
  await summary.click();
  await expect(
    disclosure.getByRole("link", { name: "Open meeting" }),
  ).toHaveAttribute("href", sourceHref);

  const toggle = `${api}/modules/collaboration`;
  expect(
    (
      await page.request.put(toggle, { headers, data: { enabled: false } })
    ).ok(),
  ).toBeTruthy();
  try {
    await disclosure
      .getByRole("button", { name: "Refresh meetings", exact: true })
      .click();
    await expect(
      disclosure.getByText("Meetings are unavailable to you in this project."),
    ).toBeVisible();
    await expect(disclosure.getByRole("link")).toHaveCount(0);
    await expect(
      disclosure.getByRole("button", { name: "Link meeting", exact: true }),
    ).toHaveCount(0);
    await page.goto(sourceHref);
    await expect(
      page.getByText("Module turned off", { exact: true }),
    ).toBeVisible();
    await expect(detail).toHaveCount(0);
  } finally {
    expect(
      (
        await page.request.put(toggle, { headers, data: { enabled: true } })
      ).ok(),
    ).toBeTruthy();
  }

  await page.goto(crm);
  await expect(summary).toBeVisible();
  await page.getByRole("button", { name: "DE", exact: true }).click();
  const german = legacyCrmHistory(page, "AP02 Synthetic Customer", "Termine");
  await german.getByText("Termine", { exact: true }).click();
  for (const width of [320, 390, 760, 761, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      german.getByRole("link", { name: "Termin öffnen", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    if (width === 390) {
      await german
        .getByRole("link", { name: "Termin öffnen", exact: true })
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath("crm-calendar-history-390.png"),
      });
    }
  }
});
