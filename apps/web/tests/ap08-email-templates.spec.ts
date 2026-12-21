import { existsSync } from "node:fs";
import type { SalesEmailTemplateSettings } from "../../../packages/schemas/src/sales-email-templates";
import { body, fixture, mutate } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP08_MODE !== "studio" ||
    process.env.E2E_AP08_COMPOSER !== "1" ||
    !existsSync(SEED),
  "needs the isolated owner fixture for document email settings",
);

test("sets and restores a scoped document email template in Sales settings", async ({ page }, testInfo) => {
  await signIn(page);
  const { api, sales } = fixture();
  const projectId = sales.split("/")[2]!;
  const path = api + "/document-email-templates";
  const initial = await body<SalesEmailTemplateSettings>(await page.request.get(path));
  let saved = false;
  try {
    await page.goto(`/manage/p/${projectId}/modules/sales/email-templates`);
    const form = page.getByTestId("sales-email-template-settings");
    await expect(form).toBeVisible();
    await form.getByRole("combobox", { name: "Document type", exact: true }).selectOption("invoice");
    const custom = form.getByRole("checkbox", { name: "Use a custom template" });
    await custom.setChecked(true);
    await form.getByLabel("Subject", { exact: true }).fill("Billing document {{reference}}");
    const text = form.getByRole("textbox", { name: "Message", exact: true });
    const save = form.getByRole("button", { name: "Save template", exact: true });
    await text.fill("Unknown {{unexpected}}");
    await expect(save).toBeDisabled();
    await text.fill("Hello {{recipient}}, here is the approved document.");
    await expect(form.getByRole("combobox", { name: "Document type", exact: true })).toBeDisabled();
    const response = page.waitForResponse((response) =>
      new URL(response.url()).pathname === path && response.request().method() === "PUT",
    );
    await save.click();
    const written = await body<SalesEmailTemplateSettings>(await response);
    saved = true;
    expect(written.version).toBeGreaterThan(initial.version);
    expect(written.templates).toContainEqual({
      kind: "invoice",
      language: "en",
      subject: "Billing document {{reference}}",
      text: "Hello {{recipient}}, here is the approved document.",
    });
    await expect(page.getByText("Template saved.", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("sales-email-templates.png") });
  } finally {
    if (saved) {
      const current = await body<SalesEmailTemplateSettings>(await page.request.get(path));
      await body(await mutate(page, path, {
        expectedVersion: current.version,
        templates: initial.templates,
      }, "PUT"));
    }
  }
});
