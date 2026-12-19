import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";
import {
  partnerContactFieldId,
  partnerContactStudioView,
} from "../../../packages/studio/src/crm.ts";
import type {
  StudioLayout,
  StudioNode,
} from "../../../packages/studio/src/layout.ts";

const enabled = process.env.E2E_STUDIO === "advanced";
const evidence = resolve(".runtime/studio02-evidence");

test.skip(
  !["advanced", "off"].includes(process.env.E2E_STUDIO ?? "") ||
    !existsSync(SEED),
  "requires isolated Studio browser acceptance",
);

async function fixture(page: Page) {
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  const api = `/api/projects/${projectId}`;
  const headers = { origin: new URL(page.url()).origin };
  const response = await page.request.post(`${api}/crm/partners`, {
    headers,
    data: {
      name: `Studio 02 CRM ${randomUUID().slice(0, 8)}`,
      kind: "business",
    },
  });
  expect(response.status(), await response.text()).toBe(200);
  const { id } = (await response.json()) as { id: string };
  return {
    api: `${api}/crm/partners/${id}`,
    path: `/p/${projectId}/crm/partners?partner=${id}&section=contacts`,
    studio: `${api}/studio/views/${partnerContactStudioView.key}`,
    headers,
  };
}

function customContactNodes(nodes: readonly StudioNode[]): StudioNode[] {
  return nodes.flatMap<StudioNode>((node) => {
    if (
      node.kind === "field" &&
      node.fieldId === partnerContactFieldId("department")
    )
      return [];
    if ("children" in node) {
      return [
        {
          ...node,
          ...(node.kind === "navItem" && node.id === "crm-contact-profile"
            ? { title: "Contact record" }
            : {}),
          ...(node.kind === "navItem" && node.id === "crm-contact-communication"
            ? { title: "Contact methods" }
            : {}),
          children: customContactNodes(node.children),
        },
      ];
    }
    return [node];
  });
}

test("CRM flag off keeps the legacy contact form", async ({ page }) => {
  test.skip(enabled);
  const { path, studio } = await fixture(page);
  await page.goto(path);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Function", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Department", { exact: true })).toBeVisible();
  await expect(page.locator("[data-studio-layout]")).toHaveCount(0);
  expect((await page.request.get(studio + "/active")).status()).toBe(404);
});

test("published CRM contact trees and tabs share one draft and reveal a preferred-channel error", async ({
  page,
}) => {
  test.skip(!enabled);
  await page.setViewportSize({ width: 1536, height: 1000 });
  const { api, path, studio, headers } = await fixture(page);
  await page.goto(path);
  await expect(
    page.getByRole("link", { name: "Edit layout", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.locator("[data-studio-layout]")).toBeVisible();
  await page
    .getByRole("combobox", { name: "Function", exact: true })
    .selectOption("sales");
  await page
    .getByLabel("Display name", { exact: true })
    .fill("Synthetic CRM contact");
  await page.getByRole("tab", { name: "Organization", exact: true }).click();
  await page.getByLabel("Department", { exact: true }).fill("Operations");
  const created = page.waitForResponse(
    (response) =>
      response.url().endsWith(api) && response.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await created).status()).toBe(200);
  await expect(
    page.getByRole("button", { name: /Edit .*Synthetic CRM contact/ }),
  ).toBeVisible();

  const state = await page.request.get(studio);
  expect(state.status(), await state.text()).toBe(200);
  const { revision, standardLayout } = (await state.json()) as {
    revision: number;
    standardLayout: StudioLayout;
  };
  const layout = {
    ...standardLayout,
    nodes: customContactNodes(standardLayout.nodes),
  };
  const draft = await page.request.put(studio + "/draft", {
    headers,
    data: { layout, expectedRevision: revision, name: "CRM contact workspace" },
  });
  expect(draft.status(), await draft.text()).toBe(200);
  const saved = (await draft.json()) as { revision: number };
  const publication = await page.request.post(studio + "/publish", {
    headers,
    data: { expectedRevision: saved.revision },
  });
  expect(publication.status(), await publication.text()).toBe(200);

  let writes = 0;
  let writeBody: unknown;
  page.on("request", (request) => {
    if (request.url().endsWith(api) && request.method() === "PATCH") {
      writes += 1;
      writeBody = request.postDataJSON();
    }
  });
  await page.goto(path);
  await expect(
    page.getByRole("link", { name: "Edit layout", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /Edit .*Synthetic CRM contact/ })
    .click();
  await expect(page.locator("[data-studio-layout]")).toBeVisible();
  await page
    .getByRole("button", { name: "Contact record", exact: true })
    .click();
  await page
    .getByLabel("Display name", { exact: true })
    .fill("Studio contact updated");

  const german = page.getByRole("button", { name: "DE", exact: true });
  const english = page.getByRole("button", { name: "EN", exact: true });
  await german.click();
  const germanRail = page.getByRole("navigation", { name: "Layoutbereiche", exact: true });
  await expect(germanRail.getByText("Kontaktbereiche", { exact: true })).toBeVisible();
  await expect(germanRail.getByRole("button", { name: "Contact record", exact: true })).toHaveAttribute("aria-current", "location");
  await expect(germanRail.getByRole("button", { name: "Contact methods", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Identifikation", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(germanRail.getByRole("combobox", { name: "Layoutbereiche", exact: true })).toBeVisible();
  await expect(germanRail.getByRole("option", { name: "Contact record", exact: true })).toHaveCount(1);
  await page.setViewportSize({ width: 1536, height: 1000 });
  await page.getByRole("tab", { name: "Organisation", exact: true }).click();
  await english.click();
  await expect(page.getByRole("tab", { name: "Organization", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Department", { exact: true })).toHaveCount(0);
  await page.getByLabel("Job title", { exact: true }).fill("Support engineer");
  await page
    .getByRole("button", { name: "Contact methods", exact: true })
    .click();
  await page.getByRole("tab", { name: "Preferences", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Preferred contact channel", exact: true })
    .selectOption("email");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Review your entries.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: /Channels/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    page.getByRole("textbox", { name: "Email", exact: true }),
  ).toBeFocused();
  expect(writes).toBe(0);
  await page
    .getByRole("textbox", { name: "Email", exact: true })
    .fill("studio@example.invalid");

  await page
    .getByRole("button", { name: "Contact record", exact: true })
    .click();
  await page.getByRole("tab", { name: "Identity", exact: true }).click();
  await expect(page.getByLabel("Display name", { exact: true })).toHaveValue(
    "Studio contact updated",
  );
  await page.getByRole("tab", { name: "Organization", exact: true }).click();
  await expect(page.getByLabel("Job title", { exact: true })).toHaveValue(
    "Support engineer",
  );

  const response = page.waitForResponse(
    (response) =>
      response.url().endsWith(api) && response.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await response).status()).toBe(200);
  expect(writes).toBe(1);
  expect(writeBody).toMatchObject({
    operation: "save_contact",
    contact: {
      name: "Studio contact updated",
      email: "studio@example.invalid",
      preferredChannel: "email",
    },
  });
  expect(
    (writeBody as { contact: Record<string, unknown> }).contact,
  ).not.toHaveProperty("department");
  const checked = await page.request.get(api);
  expect(checked.status()).toBe(200);
  expect(await checked.json()).toMatchObject({
    contacts: [
      {
        name: "Studio contact updated",
        email: "studio@example.invalid",
        preferredChannel: "email",
        department: "Operations",
        jobTitle: "Support engineer",
      },
    ],
  });

  await page
    .getByRole("button", { name: /Edit .*Studio contact updated/ })
    .click();
  await page
    .getByRole("button", { name: "Contact methods", exact: true })
    .click();
  await page.getByRole("tab", { name: "Channels", exact: true }).click();
  const link = page.getByRole("link", {
    name: "Direct link to this contact section",
    exact: true,
  });
  const target = await link.getAttribute("href");
  expect(target).toContain("studioSection=crm-contact-communication");
  expect(target).toContain("contact=");
  expect(target).toContain("studioTab=crm-contact-channels-tab");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.goto(target!);
  await expect(
    page.getByRole("textbox", { name: "Email", exact: true }),
  ).toHaveValue("studio@example.invalid");
  await mkdir(evidence, { recursive: true });
  await page.screenshot({
    path: resolve(evidence, "crm-published.png"),
    fullPage: true,
  });

  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(
    page.getByRole("textbox", { name: "Email", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: resolve(evidence, "crm-tablet.png"),
    fullPage: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("combobox", { name: "Layout sections", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Layout sections", exact: true })
    .selectOption("crm-contact-profile");
  await page.getByRole("tab", { name: "Identity", exact: true }).click();
  await expect(page.getByLabel("Display name", { exact: true })).toHaveValue(
    "Studio contact updated",
  );
  await page.screenshot({
    path: resolve(evidence, "crm-mobile.png"),
    fullPage: true,
  });
});
