import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP02 !== "1" || !existsSync(SEED),
  "requires isolated AP02 owner fixture",
);

for (const workflow of [
  {
    module: "sales",
    route: "/sales/customers",
    records: "/sales/customers",
    settings: "/sales/customer-numbering",
    title: "Customer numbering",
    heading: "Customers",
  },
  {
    module: "purchasing",
    route: "/purchasing",
    records: "/purchasing/suppliers",
    settings: "/purchasing/supplier-numbering",
    title: "Supplier numbering",
    heading: "Suppliers",
  },
]) {
  test(`configures ${workflow.module} numbering and imports an alias without changing the new number`, async ({
    page,
  }, testInfo) => {
    const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
      projectId: string;
    };
    const api = `/api/projects/${projectId}`;
    const settingsPath = api + workflow.settings;
    const fixture = randomUUID().slice(0, 7).toUpperCase();
    const prefix = "A" + fixture;
    const legacy = "ALIAS-" + fixture;

    await signIn(page);
    const headers = { origin: new URL(page.url()).origin };
    const starting = await page.request.get(settingsPath);
    expect(starting.ok(), await starting.text()).toBeTruthy();
    const original = (await starting.json()) as {
      prefix: string;
      width: number;
      version: number;
    };
    try {
      await page.goto(`/p/${projectId}${workflow.route}`);
      await expect(
        page.getByRole("heading", { name: workflow.heading, exact: true }),
      ).toBeVisible();
      if (workflow.module === "sales")
        await page.getByText("Customer settings", { exact: true }).click();
      await page
        .getByRole("button", { name: workflow.title, exact: true })
        .click();
      const dialog = page.getByRole("dialog", {
        name: workflow.title,
        exact: true,
      });
      await dialog
        .getByLabel("Prefix", { exact: true })
        .fill(prefix.toLowerCase());
      await dialog.getByLabel("Minimum digits", { exact: true }).fill("8");

      const configResponse = page.waitForResponse(
        (response) =>
          response.request().method() === "PATCH" &&
          response.url().endsWith(settingsPath),
      );
      await dialog
        .getByRole("button", { name: "Save format", exact: true })
        .click();
      const saved = await configResponse;
      expect(saved.ok(), await saved.text()).toBeTruthy();
      await expect(dialog.getByLabel("Prefix", { exact: true })).toHaveValue(
        prefix,
      );

      const record = await page.request.post(api + workflow.records, {
        headers,
        data: { partnerName: `Synthetic numbering ${fixture}` },
      });
      expect(record.ok(), await record.text()).toBeTruthy();
      const created = (await record.json()) as {
        id: string;
        number: number;
        formattedNumber: string;
      };
      expect(created.formattedNumber).toBe(
        `${prefix}-${String(created.number).padStart(8, "0")}`,
      );

      await dialog
        .getByLabel("Sequence number and legacy number")
        .fill(`${created.number};${legacy.toLowerCase()}`);
      await dialog
        .getByRole("button", { name: "Preview assignment", exact: true })
        .click();
      const report = dialog.getByRole("list", { name: "Assignment preview" });
      await expect(report).toContainText(
        `${created.formattedNumber} → ${legacy} · Ready`,
      );
      const apply = dialog.getByRole("button", {
        name: "Import legacy numbers",
        exact: true,
      });
      await expect(apply).toBeDisabled();
      await dialog
        .getByRole("checkbox", { name: "I confirm the assignment shown." })
        .check();
      await apply.click();
      await expect(report).toContainText("Imported");

      for (const width of [1440, 761, 760, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        expect(
          await dialog.evaluate((element) => element.scrollWidth),
        ).toBeLessThanOrEqual(width);
        if (width === 390)
          await page.screenshot({
            path: testInfo.outputPath(
              `ap02-${workflow.module}-numbering-390.png`,
            ),
          });
      }

      const detail = await page.request.get(
        api + workflow.records + "/" + created.id,
      );
      expect(detail.ok()).toBeTruthy();
      expect(await detail.json()).toMatchObject({
        id: created.id,
        number: created.number,
        formattedNumber: created.formattedNumber,
        legacyNumber: legacy,
      });
    } finally {
      const current = await page.request.get(settingsPath);
      if (current.ok()) {
        const { version } = (await current.json()) as { version: number };
        if (version !== original.version) {
          const restored = await page.request.patch(settingsPath, {
            headers,
            data: { ...original, version },
          });
          expect(restored.ok(), await restored.text()).toBeTruthy();
        }
      }
    }
  });
}
