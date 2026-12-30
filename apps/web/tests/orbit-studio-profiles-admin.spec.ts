import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const enabled = process.env.E2E_STUDIO === "profiles";
const evidence = resolve(".runtime/studio06-evidence");

test.skip(
  !["profiles", "off"].includes(process.env.E2E_STUDIO ?? "") ||
    !existsSync(SEED),
  "requires isolated Studio profile browser acceptance",
);

async function capture(page: Page, name: string) {
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: resolve(evidence, name + ".png") });
}

test("system profile manager publishes and restores an independently authored profile", async ({
  page,
}) => {
  test.skip(!enabled);
  await page.setViewportSize({ width: 1440, height: 1100 });
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  await page.goto(
    `/manage/system/studio?project=${encodeURIComponent(projectId)}`,
  );

  await page
    .getByRole("link", { name: "Layout profiles", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Layout profiles", exact: true }),
  ).toBeVisible();
  const profileName = "Shipping workbench " + randomUUID().slice(0, 8);
  await page
    .getByRole("button", { name: "Create layout profile", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("textbox", { name: "Profile name" })
    .fill(profileName);
  await page.getByRole("button", { name: "Create draft", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: profileName, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Description", exact: true })
    .fill("Shared display for the synthetic shipping workspace.");
  await page
    .getByRole("spinbutton", { name: "Priority", exact: true })
    .fill("37");
  await capture(page, "02-profile-details");

  await page.getByRole("tab", { name: "Views", exact: true }).click();
  const registry = page.getByLabel("Registered view");
  for (const id of [
    "inventory.article.list",
    "inventory.article.quick",
    "crm.partner.quick",
  ]) {
    await registry.selectOption(id);
    await page
      .getByRole("button", { name: "Assign view", exact: true })
      .click();
  }
  await expect(
    page.getByRole("button", { name: "Create profile layout", exact: true }),
  ).toHaveCount(3);
  const formRow = page
    .getByRole("listitem")
    .filter({ hasText: "inventory.article.quick" })
    .filter({
      has: page.getByRole("button", {
        name: "Create profile layout",
        exact: true,
      }),
    });
  await formRow
    .getByRole("button", { name: "Create profile layout", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Layout editor", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Apply layout to draft", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Edit profile layout", exact: true }),
  ).toBeVisible();
  const tableRow = page
    .getByRole("listitem")
    .filter({ hasText: "inventory.article.list" })
    .filter({
      has: page.getByRole("button", {
        name: "Create profile layout",
        exact: true,
      }),
    });
  await tableRow
    .getByRole("button", { name: "Create profile layout", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Table preview", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Apply layout to draft", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Edit profile layout", exact: true }),
  ).toHaveCount(2);
  await capture(page, "03-view-assignments");

  await page.getByRole("tab", { name: "Roles and users", exact: true }).click();
  await page.getByRole("button", { name: "Assign role", exact: true }).click();
  await expect(
    page.getByText("Project · Editor", { exact: true }),
  ).toBeVisible();
  const viewer = page
    .getByRole("group", { name: "Assigned users", exact: true })
    .getByRole("checkbox", { name: /Synthetic sidebar viewer/ });
  await expect(viewer).toBeVisible();
  await viewer.check();
  await capture(page, "04-role-user-assignments");

  await page
    .getByRole("tab", { name: "Customization policy", exact: true })
    .click();
  await page.getByLabel("Personal form layouts").selectOption("allow");
  await page.getByLabel("Reorder fields").selectOption("allow");
  await page.getByLabel("Personal filters").selectOption("lock");
  await capture(page, "05-customization-policy");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByText("Profile draft saved.", { exact: true }),
  ).toBeVisible();

  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  await page
    .getByLabel("Preview view", { exact: true })
    .selectOption("inventory.article.quick");
  await page
    .getByRole("button", { name: "Open synthetic preview", exact: true })
    .click();
  const origin = page.getByRole("region", {
    name: "Layout origin",
    exact: true,
  });
  await expect(
    origin.getByText("Profile layout", { exact: true }),
  ).toBeVisible();
  await expect(
    origin.getByText("Synthetic data", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Viewport", { exact: true }).selectOption("mobile");
  await capture(page, "11-layout-origin");
  await page
    .getByRole("button", { name: "Back to profile", exact: true })
    .click();

  await page
    .getByRole("button", { name: "Publish profile", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Publish layout profile", exact: true })
    .click();
  await expect(
    page.getByText("Layout profile published.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Versions", exact: true }).click();
  await page
    .getByRole("button", { name: "Restore", exact: true })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Restore profile revision", exact: true })
    .click();
  await expect(
    page.getByText("Profile revision restored.", { exact: true }),
  ).toBeVisible();

  const templateName = profileName + " template";
  await page
    .getByRole("button", { name: "Save as organization template", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(templateName);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create organization template", exact: true })
    .click();
  await expect(
    page.getByText("Organization template created.", { exact: true }),
  ).toBeVisible();

  await page
    .getByRole("link", { name: "Layout profiles", exact: true })
    .click();
  await expect(
    page.getByRole("row").filter({ hasText: profileName }),
  ).toBeVisible();
  await expect(page.getByText(templateName, { exact: true })).toBeVisible();
  await capture(page, "01-layout-profiles");

  await page
    .getByRole("listitem")
    .filter({ hasText: templateName })
    .getByRole("button", { name: "Apply template", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create draft", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: templateName, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Set as project default", { exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("link", { name: "Layout profiles", exact: true })
    .click();

  await expect(
    page.getByRole("heading", { name: "Layout profiles", exact: true }),
  ).toBeVisible();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const projectPicker = page.getByRole("combobox", { name: "Project", exact: true });
    await expect(projectPicker).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
  await page.getByRole("link", { name: profileName, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: profileName, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Duplicate", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Duplicate layout profile", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: profileName + " (copy)", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Archive layout profile", exact: true })
    .click();
  await expect(
    page.getByText("Layout profile archived.", { exact: true }),
  ).toBeVisible();
});

test("profile management links are absent with the flag off", async ({
  page,
}) => {
  test.skip(enabled);
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  await page.goto(
    `/manage/system/studio?project=${encodeURIComponent(projectId)}`,
  );
  await expect(
    page.getByRole("link", { name: "Layout profiles", exact: true }),
  ).toHaveCount(0);
  expect(
    (
      await page.request.get(`/api/projects/${projectId}/studio/profiles`)
    ).status(),
  ).toBe(404);
});
