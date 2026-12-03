import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and partner Support fixtures",
);

test("explicitly links and unlinks tickets, and restores neither titles nor links after Support is disabled", async ({
  page,
}, testInfo) => {
  const { projectId, partnerId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    partnerId: string;
  };
  const crm = `/p/${projectId}/crm`;
  const api = `/api/projects/${projectId}`;
  const historyTitle = "Support tickets";
  const partnerName = "AP02 Synthetic Customer";
  const linkedSubject = "AP02-ST-LINKED-01";
  const unlinkedSubject = "AP02-ST-UNLINKED-01";
  const messageMarker = "PRIVATE-AP02-ST-LINKED-CUSTOMER-MESSAGE";
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto(`${crm}/partners?partner=${partnerId}`);
  await expect(
    page.getByRole("heading", { name: partnerName, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to list", exact: true }).click();
  await page.getByRole("tab", { name: historyTitle, exact: true }).click();
  const panel = page.getByRole("region", { name: historyTitle, exact: true });
  const list = panel.getByRole("list", { name: historyTitle, exact: true });
  const linked = list.getByRole("listitem").filter({ hasText: linkedSubject });
  const other = list.getByRole("listitem").filter({ hasText: unlinkedSubject });
  await expect(linked).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(other).toHaveCount(0);
  await expect(panel.getByText(messageMarker)).toHaveCount(0);

  const lookup = await page.request.get(
    `${api}/support/tickets?${new URLSearchParams({ q: unlinkedSubject })}`,
  );
  expect(lookup.ok()).toBeTruthy();
  const { items } = (await lookup.json()) as {
    items: Array<{ subject: string; number: number }>;
  };
  const ticket = items.find(({ subject }) => subject === unlinkedSubject);
  expect(ticket).toBeDefined();
  const ticketNumber = ticket!.number;
  const headers = { origin: new URL(page.url()).origin };
  const linksPath = `${api}/support/partners/${partnerId}/tickets`;
  let addedLinkId: string | undefined;
  try {
    const input = panel.getByRole("textbox", { name: "Ticket number" });
    await input.fill("1e3");
    expect(
      await input.evaluate(
        (element: HTMLInputElement) => element.validity.patternMismatch,
      ),
    ).toBeTruthy();
    await input.fill(String(ticketNumber));
    const [linkedResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === linksPath &&
          response.request().method() === "POST",
      ),
      panel.getByRole("button", { name: "Link ticket", exact: true }).click(),
    ]);
    expect(linkedResponse.ok()).toBeTruthy();
    addedLinkId = ((await linkedResponse.json()) as { linkId: string }).linkId;
    await expect(other).toBeVisible();
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(
      panel.getByText("Ticket linked.", { exact: true }),
    ).toBeVisible();
    await other
      .getByRole("button", {
        name: `Remove link #${ticketNumber}`,
        exact: true,
      })
      .click();
    const modal = page.getByRole("dialog", {
      name: `Remove ticket link #${ticketNumber}`,
    });
    await expect(modal).toBeVisible();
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
    await expect(other).toHaveCount(0);
    await expect(
      panel.getByText("Link removed.", { exact: true }),
    ).toBeVisible();
    const stillInSupport = await page.request.get(
      `${api}/support/tickets?${new URLSearchParams({ q: unlinkedSubject })}`,
    );
    expect(stillInSupport.ok()).toBeTruthy();
    expect((await stillInSupport.json()).items).toContainEqual(
      expect.objectContaining({
        number: ticketNumber,
        subject: unlinkedSubject,
      }),
    );
  } finally {
    if (addedLinkId) {
      await page.request.delete(`${linksPath}/${addedLinkId}`, { headers });
    }
  }

  const source = linked.getByRole("link", { name: /^Open ticket #\d+$/ });
  const nativeHref = (await source.getAttribute("href"))!;
  expect(nativeHref).toMatch(/\/support\/tickets\?ticket=/);
  await source.click();
  await expect(
    page.getByRole("heading", { name: new RegExp(linkedSubject) }),
  ).toBeVisible();
  await expect(page.getByText(messageMarker, { exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("crm-support-ticket-native-1440.png"),
  });

  await page.goto(crm);
  const partner = page.locator("section.panel").filter({
    has: page.getByRole("heading", { name: partnerName, exact: true }),
  });
  const summary = page.getByText(historyTitle, { exact: true });
  await summary.click();
  const account = partner.locator("details").filter({ has: summary });
  await expect(
    account.getByText(linkedSubject, { exact: false }),
  ).toBeVisible();
  const toggle = `${api}/modules/support`;
  expect(
    (
      await page.request.put(toggle, { headers, data: { enabled: false } })
    ).ok(),
  ).toBeTruthy();
  try {
    await account
      .getByRole("button", { name: "Refresh support tickets" })
      .click();
    await expect(
      account.getByText(
        "Support tickets are unavailable to you in this project.",
      ),
    ).toBeVisible();
    await expect(account.getByText(linkedSubject)).toHaveCount(0);
    await expect(account.getByRole("link")).toHaveCount(0);
    await expect(
      account.getByRole("button", { name: "Link ticket", exact: true }),
    ).toHaveCount(0);

    const contractsTitle = page.getByText("Contract history", { exact: true });
    await contractsTitle.click();
    await expect(
      partner
        .locator("details")
        .filter({ has: contractsTitle })
        .getByText("AP02-CH-SUPPLIER-01", { exact: true }),
    ).toBeVisible();

    await page.goto(nativeHref);
    await expect(
      page.getByText("Module turned off", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(linkedSubject)).toHaveCount(0);
  } finally {
    expect(
      (
        await page.request.put(toggle, { headers, data: { enabled: true } })
      ).ok(),
    ).toBeTruthy();
  }

  await page.goto(crm);
  await summary.click();
  await expect(account.getByText(linkedSubject)).toBeVisible();
  await page.getByRole("button", { name: "DE", exact: true }).click();
  const localized = partner.locator("details").filter({
    has: page.getByText("Supporttickets", { exact: true }),
  });
  const localizedLink = localized.getByRole("link", {
    name: /^Ticket öffnen #\d+$/,
  });
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await localizedLink.evaluate((node) =>
      node.scrollIntoView({ block: "center" }),
    );
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    if (width === 390)
      await page.screenshot({
        path: testInfo.outputPath("crm-support-history-390.png"),
      });
  }
});
