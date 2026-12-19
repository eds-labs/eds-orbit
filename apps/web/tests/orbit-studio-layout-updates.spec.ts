import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { StudioLayout } from "../../../packages/studio/src/layout.ts";
import { walkStudioNodes } from "../../../packages/studio/src/layout.ts";
import type { StudioProfileDocument } from "../../../packages/studio/src/profile.ts";
import type {
  StudioDetail,
  StudioPersonalDetail,
} from "../src/platform/studio/api";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const viewKey = "inventory.article.detail";
const oldForm: StudioLayout = {
  schemaVersion: 1,
  nodes: [
    { id: "sku", kind: "field", fieldId: "erp.article.sku", span: 6 },
    {
      id: "name",
      kind: "field",
      fieldId: "erp.article.name",
      span: 6,
      label: "Local name",
    },
    {
      id: "customs",
      kind: "field",
      fieldId: "erp.article.customsCode",
      span: 12,
    },
  ],
};

test.skip(
  process.env.E2E_STUDIO !== "full" || !existsSync(SEED),
  "requires the isolated full Studio fixture with profiles",
);

async function call<T>(
  page: Page,
  method: string,
  url: string,
  data?: object,
  expectedStatus = 200,
): Promise<T> {
  const response = await page.request.fetch(url, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  expect(response.status(), `${method} ${url}: ${await response.text()}`).toBe(
    expectedStatus,
  );
  return response.json();
}

async function isolatedProject(page: Page, workspaceId: string) {
  const suffix = randomUUID().slice(0, 8);
  const { id } = await call<{ id: string }>(
    page,
    "POST",
    "/api/projects",
    {
      name: "Synthetic Studio layout update " + suffix,
      workspaceId,
    },
    201,
  );
  for (const module of ["inventory", "purchasing"]) {
    await call(page, "PUT", `/api/projects/${id}/modules/${module}`, {
      enabled: true,
    });
  }
  return { id, suffix };
}

async function setup(page: Page) {
  const { workspaceId, userId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    workspaceId: string;
    userId: string;
  };
  await signIn(page);
  // A fresh project lets these publication checks run beside the delivered
  // layout acceptance and prevents older default profiles changing the result.
  const { id: projectId, suffix } = await isolatedProject(page, workspaceId);
  const api = `/api/projects/${projectId}/studio`;
  const layoutPath = `${api}/views/${viewKey}`;
  const head = await call<StudioDetail>(page, "GET", layoutPath);
  const saved = await call<StudioDetail>(page, "PUT", layoutPath + "/draft", {
    name: "Customized existing article",
    layout: oldForm,
    expectedRevision: head.revision,
  });
  const published = await call<StudioDetail>(
    page,
    "POST",
    layoutPath + "/publish",
    { expectedRevision: saved.revision },
  );
  return {
    api,
    layoutPath,
    published,
    projectId,
    userId,
    workspaceId,
    suffix,
    editor: `/p/${projectId}/studio/${viewKey}`,
  };
}

function purchasePlacements(layout: StudioLayout | null | undefined) {
  return layout
    ? [...walkStudioNodes(layout.nodes)].filter(
        ({ node }) =>
          node.kind === "registered" &&
          node.componentId === "inventory.article.pricing-purchase",
      )
    : [];
}

test("publishes the article update as a new project revision and rebases a private form", async ({
  page,
}) => {
  const { api, layoutPath, published, editor } = await setup(page);
  const policy = await call<{ id: string; revision: number }>(
    page,
    "POST",
    api + "/profiles",
    {
      document: {
        schemaVersion: 1,
        name: "Personal form policy",
        defaultForProject: true,
        policy: { personalForm: true, fieldOrder: true },
      },
    },
  );
  await call(page, "POST", `${api}/profiles/${policy.id}/publish`, {
    expectedRevision: policy.revision,
  });
  const personal = await call<StudioPersonalDetail>(
    page,
    "GET",
    layoutPath + "/personal",
  );
  const personalLayout = {
    ...oldForm,
    nodes: [oldForm.nodes[1], oldForm.nodes[0], oldForm.nodes[2]],
  };
  const privateSaved = await call<StudioPersonalDetail>(
    page,
    "PUT",
    layoutPath + "/personal",
    {
      expectedRevision: personal.revision,
      baseToken: personal.baseToken,
      layout: personalLayout,
    },
  );
  expect(privateSaved.status).toBe("applied");

  await page.goto(editor);
  await page
    .getByLabel("Layout name", { exact: true })
    .fill("Reviewed article layout");
  const action = page.getByRole("button", {
    name: "Update layout",
    exact: true,
  });
  await action.click();
  await expect(action).toHaveCount(0);
  expect((await call<StudioDetail>(page, "GET", layoutPath)).revision).toBe(
    published.revision,
  );
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  const publish = page.getByRole("button", {
    name: "Publish layout",
    exact: true,
  });
  await publish.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Publish", exact: true })
    .click();
  await expect(
    page.getByText("Layout published.", { exact: true }),
  ).toBeVisible();

  const current = await call<StudioDetail>(page, "GET", layoutPath);
  expect(current.revision).toBe(published.revision + 2);
  expect(current.published?.name).toBe("Reviewed article layout");
  expect(current.published?.layout?.nodes.slice(0, 3)).toEqual(oldForm.nodes);
  expect(purchasePlacements(current.published?.layout)).toHaveLength(1);
  const after = await call<StudioPersonalDetail>(
    page,
    "GET",
    layoutPath + "/personal",
  );
  expect(after.status).toBe("rebased");
  expect(after.revision).toBe(privateSaved.revision);
  expect(after.detail.standardLayout.nodes.slice(0, 3)).toEqual(
    personalLayout.nodes,
  );
  expect(purchasePlacements(after.detail.standardLayout)).toHaveLength(1);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Layout versions", exact: true }),
  ).toBeVisible();
  await expect(action).toHaveCount(0);

  const history = await call<{
    versions: { revision: number; status: string }[];
  }>(page, "GET", layoutPath + "/versions");
  expect(history.versions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        revision: published.revision,
        status: "archived",
      }),
      expect.objectContaining({
        revision: current.revision,
        status: "published",
      }),
    ]),
  );
});

type Profile = {
  id: string;
  revision: number;
  origin: "organization" | "project";
  draft: { document: StudioProfileDocument } | null;
  published: { revision: number; document: StudioProfileDocument } | null;
};

test("updates pinned role and user profiles and an organization template copy", async ({
  page,
}) => {
  const { api, published, projectId, userId, layoutPath, workspaceId, suffix } =
    await setup(page);
  const profiles = api + "/profiles";
  const assignments = { userIds: [userId], roles: [{ role: "editor" }] };
  const created = await call<Profile>(page, "POST", profiles, {
    document: {
      schemaVersion: 1,
      name: "Assigned pricing layout",
      assignments,
      views: [
        {
          kind: "form",
          viewKey,
          source: "revision",
          layoutId: published.layoutId,
          revision: published.revision,
          policy: { fieldOrder: false },
        },
      ],
    },
  });
  const pinned = await call<Profile>(
    page,
    "POST",
    `${profiles}/${created.id}/publish`,
    { expectedRevision: created.revision },
  );
  const template = await call<{ id: string }>(
    page,
    "POST",
    profiles + "/templates",
    {
      profileId: pinned.id,
      revision: pinned.published?.revision,
      name: "Existing organization template " + suffix,
    },
  );
  const organization = await call<Profile>(
    page,
    "POST",
    `${profiles}/templates/${template.id}/apply`,
    {},
  );
  expect(organization.origin).toBe("organization");

  for (const profile of [pinned, organization]) {
    const path = `/manage/system/studio?panel=profiles&project=${projectId}&profile=${profile.id}`;
    await page.goto(path);
    await page.getByRole("tab", { name: "Views", exact: true }).click();
    await page
      .getByRole("button", { name: /^(Edit|Create) profile layout$/ })
      .click();
    await page
      .getByRole("button", { name: "Update layout", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Apply layout to draft", exact: true })
      .click();
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(
      page.getByText("Profile draft saved.", { exact: true }),
    ).toBeVisible();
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

    const current = await call<Profile>(
      page,
      "GET",
      `${profiles}/${profile.id}`,
    );
    const entry = current.published?.document.views[0];
    expect(entry?.source).toBe("configuration");
    if (entry?.source !== "configuration")
      throw new Error("Missing updated profile layout");
    expect(
      purchasePlacements(entry.configuration as StudioLayout),
    ).toHaveLength(1);
    expect(entry.policy?.fieldOrder).toBe(false);
    expect(current.published?.document.assignments).toEqual(
      profile.origin === "project" ? assignments : { roles: [], userIds: [] },
    );
    if (profile.origin === "project") {
      const resolved = await call<{
        profile: { level: string; profileId: string };
        layout: StudioLayout;
      }>(page, "GET", layoutPath + "/active");
      expect(resolved.profile).toMatchObject({
        level: "user",
        profileId: profile.id,
      });
      expect(purchasePlacements(resolved.layout)).toHaveLength(1);
      const history = await call<{
        versions: { revision: number; document: StudioProfileDocument }[];
      }>(page, "GET", `${profiles}/${profile.id}/versions`);
      expect(
        history.versions.find(
          ({ revision }) => revision === pinned.published?.revision,
        )?.document.views[0],
      ).toMatchObject({
        source: "revision",
        layoutId: published.layoutId,
        revision: published.revision,
      });
    } else {
      const successor = await call<{ id: string }>(
        page,
        "POST",
        profiles + "/templates",
        {
          profileId: profile.id,
          revision: current.published?.revision,
          name: "Updated organization template " + suffix,
        },
      );
      const target = await isolatedProject(page, workspaceId);
      const targetApi = `/api/projects/${target.id}`;
      const targetProfiles = targetApi + "/studio/profiles";
      const copy = await call<Profile>(
        page,
        "POST",
        `${targetProfiles}/templates/${successor.id}/apply`,
        {},
      );
      const copied = copy.draft?.document.views[0];
      if (copied?.source !== "configuration")
        throw new Error("Missing updated template layout");
      expect(
        purchasePlacements(copied.configuration as StudioLayout),
      ).toHaveLength(1);
      await call<Profile>(
        page,
        "POST",
        `${targetProfiles}/${copy.id}/publish`,
        {
          expectedRevision: copy.revision,
        },
      );
      const { id: articleId } = await call<{ id: string }>(
        page,
        "POST",
        targetApi + "/inventory/articles",
        {
          sku: "PR07-TEMPLATE-" + target.suffix,
          name: "Synthetic article with an organization template",
          baseUnitCode: "piece",
          activate: true,
        },
      );
      await page.goto(
        `/p/${target.id}/inventory/articles/${articleId}?articleSection=pricing-purchase`,
      );
      await expect(
        page.getByLabel("Layout source", { exact: true }),
      ).toContainText("Organization template");
      await expect(
        page
          .getByRole("navigation", { name: "Layout sections", exact: true })
          .getByRole("button", { name: "Article details", exact: true }),
      ).toHaveAttribute("aria-current", "location");
      const addSupplier = page.getByRole("button", {
        name: "Add supplier",
        exact: true,
      });
      await expect(addSupplier).toBeVisible();
      await page.reload();
      await expect(addSupplier).toBeVisible();
      const disclosure = page
        .locator("details")
        .filter({
          has: page.getByText("Add supplier", { exact: true }),
        })
        .locator(":scope > summary");
      await disclosure.click();
      await expect(addSupplier).toBeHidden();
      await disclosure.click();
      await expect(addSupplier).toBeVisible();
    }
  }

  expect((await call<StudioDetail>(page, "GET", layoutPath)).revision).toBe(
    published.revision,
  );
  const unchangedTemplate = await call<Profile>(
    page,
    "POST",
    `${profiles}/templates/${template.id}/apply`,
    {},
  );
  expect(unchangedTemplate.draft?.document.views[0]).toMatchObject({
    source: "configuration",
    configuration: { schemaVersion: 1 },
  });
});
