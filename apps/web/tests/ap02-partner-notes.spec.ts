import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import { openPartnerSection } from "./ap02-partner-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires the isolated AP02 owner and mixed-role partner fixture",
);

test("keeps typed notes separate across both partner views and removes content with confirmation", async ({
  page,
}, testInfo) => {
  const { projectId, partnerId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    partnerId: string;
  };
  const api = `/api/projects/${projectId}/crm/partners/${partnerId}/notes`;
  const originPage = `/p/${projectId}/crm/partners?partner=${partnerId}`;
  const marker = randomUUID();
  const types = [
    {
      label: "Conversation notes",
      kind: "conversation",
      text: `Fixture ${marker} <note>`,
    },
    {
      label: "Internal customer notes",
      kind: "customer_internal",
      text: `Customer-only fixture ${marker}`,
    },
    {
      label: "Internal supplier notes",
      kind: "supplier_internal",
      text: `Supplier-only fixture ${marker}`,
    },
  ] as const;
  const created = new Array<string>();
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(originPage);
  await expect(
    page.getByRole("heading", { name: "AP02 Synthetic Customer", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to list", exact: true }).click();
  const quickTabs = page.getByRole("tablist", { name: "Partner sections" });
  await expect(quickTabs.getByRole("tab")).toHaveText([
    "General",
    "Addresses",
    "Contacts",
    "More",
  ]);
  await quickTabs.getByRole("tab", { name: "General" }).press("End");
  await expect(quickTabs.getByRole("tab", { name: "More" })).toBeFocused();
  await expect(
    page.getByRole("combobox", { name: "More partner sections" }),
  ).toBeVisible();
  const headers = { origin: new URL(page.url()).origin };
  try {
    for (const { label, kind, text } of types) {
      await openPartnerSection(page, label);
      const area = page.getByRole("region", { name: label, exact: true });
      const save = area.getByRole("button", { name: "Save note", exact: true });
      await area.getByRole("textbox", { name: "Note", exact: true }).fill(text);
      if (kind === "conversation") {
        await expect(save).toBeDisabled();
        await area
          .getByLabel("Conversation date", { exact: true })
          .fill("2026-03-07");
      } else {
        await expect(area.getByLabel("Conversation date")).toHaveCount(0);
      }
      await expect(save).toBeEnabled();
      await save.focus();
      const submitted = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === api &&
          response.request().method() === "POST",
      );
      await save.press("Enter");
      const response = await submitted;
      expect(response.status()).toBe(200);
      const note = (await response.json()) as { id: string; kind: string };
      expect(note.kind).toBe(kind);
      created.push(note.id);
      await expect(area.getByText(text, { exact: true })).toBeVisible();
      for (const other of types.filter((item) => item.kind !== kind))
        await expect(area.getByText(other.text, { exact: true })).toHaveCount(
          0,
        );
    }

    await page
      .getByRole("button", { name: "Full record", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "AP02 Synthetic Customer",
        exact: true,
      }),
    ).toBeFocused();
    const supplier = page.getByRole("region", {
      name: "Internal supplier notes",
      exact: true,
    });
    await expect(
      supplier.getByText(types[2].text, { exact: true }),
    ).toBeVisible();
    const nav = page.getByRole("navigation", {
      name: "Partner sections",
      exact: true,
    });
    await nav
      .getByRole("list", { name: "Activities", exact: true })
      .getByRole("button", { name: "Conversation notes", exact: true })
      .click();
    const conversation = page.getByRole("region", {
      name: "Conversation notes",
      exact: true,
    });
    const recorded = conversation
      .getByRole("listitem")
      .filter({ hasText: types[0].text });
    await expect(recorded).toBeVisible();
    await expect(recorded.locator('time[datetime="2026-03-07"]')).toBeVisible();
    await expect(recorded.locator("note")).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath("crm-conversation-notes-1440.png"),
    });

    await page.getByRole("button", { name: "DE", exact: true }).click();
    const localized = page.getByRole("region", {
      name: "Gesprächsnotizen",
      exact: true,
    });
    for (const width of [761, 760, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(
        localized.getByLabel("Gesprächsdatum", { exact: true }),
      ).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
      if (width === 390)
        await page.screenshot({
          path: testInfo.outputPath("crm-conversation-notes-390.png"),
        });
    }
    const remove = localized
      .getByRole("listitem")
      .filter({ hasText: types[0].text })
      .getByRole("button", { name: "Notizinhalt entfernen", exact: true });
    await remove.evaluate((element) =>
      element.scrollIntoView({ block: "center" }),
    );
    await remove.click();
    const confirmation = page.getByRole("dialog", {
      name: "Notizinhalt entfernen?",
      exact: true,
    });
    await expect(confirmation).toBeVisible();
    await confirmation
      .getByRole("button", { name: "Inhalt entfernen", exact: true })
      .click();
    await expect(confirmation).toHaveCount(0);
    await expect(
      localized.getByText(types[0].text, { exact: true }),
    ).toHaveCount(0);
    await expect(
      localized.getByText("Inhalt entfernt", { exact: true }).first(),
    ).toBeVisible();
  } finally {
    for (const id of created) {
      const response = await page.request.post(`${api}/${id}/redact`, {
        headers,
        data: {},
      });
      expect(response.ok()).toBeTruthy();
    }
  }
});
