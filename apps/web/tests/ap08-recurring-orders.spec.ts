import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import type {
  SalesRecurringList,
  SalesRecurringPeriod,
  SalesRecurringTemplate,
} from "../../../packages/schemas/src/sales-recurring-orders";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import { salesRecurringOrdersStudioView } from "../../../packages/studio/src/sales-recurring-orders";
import { body, fixture, mutate, responseFor } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
test.skip(
  !mode || process.env.E2E_AP08_RECURRING !== "1" || !existsSync(SEED),
  "needs the isolated AP08.43 recurring-order fixture",
);

function urls() {
  const { api, customerId } = fixture();
  const projectApi = api.replace(/\/finance\/sales$/u, "");
  const id = projectApi.split("/").at(-1);
  return {
    api,
    customerId,
    projectApi,
    settings: `/manage/p/${id}/modules/sales/process-profiles`,
    drafts: api + "/order-drafts",
    templates: api + "/recurring-orders",
  };
}

function calendar() {
  const now = new Date();
  const localMonth = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = Number(localMonth.find(({ type }) => type === "year")!.value);
  const month = Number(localMonth.find(({ type }) => type === "month")!.value);
  const preceding = new Date(Date.UTC(year, month - 2, 1));
  return {
    startsOn: preceding.toISOString().slice(0, 10),
    endsOn: new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10),
    missed: preceding.toISOString().slice(0, 7),
  };
}

async function sourceDraft(page: Page) {
  const { drafts, customerId } = urls();
  return body<SalesOrderDraftView>(
    await mutate(page, drafts, {
      id: randomUUID(),
      customerId,
      processProfileKind: "service",
      currency: "EUR",
      address: {
        street: "1 Synthetic Month End Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic monthly recurring service",
          quantity: 2,
          unit: "hour",
          unitNet: "30.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
}

async function openSettings(page: Page) {
  await page.goto(urls().settings);
  const panel = page.getByTestId("sales-recurring-orders");
  await expect(panel).toBeVisible();
  return panel;
}

test("approves a saved draft template and confirms exactly one editable catch-up draft", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { drafts, templates } = urls();
  const source = await sourceDraft(page);
  const { startsOn, endsOn, missed } = calendar();
  const panel = await openSettings(page);
  await panel
    .getByRole("button", { name: "New order template", exact: true })
    .click();
  const form = page.getByTestId("sales-recurring-orders-form");
  await form
    .getByLabel("Template name", { exact: true })
    .fill("Synthetic month-end service");
  await form
    .getByLabel("Find order drafts", { exact: true })
    .fill(source.reference);
  await form
    .getByRole("combobox", { name: "Saved order draft", exact: true })
    .selectOption({ value: source.id });
  await form.getByLabel("Start date", { exact: true }).fill(startsOn);
  await form.getByLabel("End date", { exact: true }).fill(endsOn);
  const approved = responseFor(page, templates, "POST");
  await form
    .getByRole("button", { name: "Approve template", exact: true })
    .click();
  const active = await body<SalesRecurringTemplate>(await approved);
  expect(active).toMatchObject({
    sourceDraftId: source.id,
    sourceDraftVersion: source.version,
    status: "active",
    periods: [],
  });
  const item = panel.getByTestId("sales-recurring-order").filter({
    hasText: "Synthetic month-end service",
  });
  await expect(item).toBeVisible();
  const statePath = `${templates}/${active.id}/state`;
  const paused = responseFor(page, statePath, "POST");
  await item
    .getByRole("button", { name: "Pause template", exact: true })
    .click();
  expect(await body(await paused)).toMatchObject({ status: "paused" });
  const resumed = responseFor(page, statePath, "POST");
  await item
    .getByRole("button", { name: "Resume template", exact: true })
    .click();
  const current = await body<SalesRecurringTemplate>(await resumed);
  expect(current).toMatchObject({ status: "active" });

  await item
    .getByRole("button", { name: "Preview missed month", exact: true })
    .click();
  const backfillDialog = page.getByRole("dialog", {
    name: "Backfill a missed month",
    exact: true,
  });
  await backfillDialog.getByLabel("Missed month", { exact: true }).fill(missed);
  const reviewed = responseFor(
    page,
    `${templates}/${active.id}/backfill-preview`,
    "POST",
  );
  await backfillDialog
    .getByRole("button", { name: "Load preview", exact: true })
    .click();
  const review = await body<{ approvalHash: string }>(await reviewed);
  expect(review.approvalHash).toMatch(/^[a-f0-9]{64}$/u);
  await expect(backfillDialog).toContainText(
    "Synthetic monthly recurring service",
  );
  await expect(backfillDialog).toContainText("71.40 EUR");

  const before = await body<SalesRecurringList>(
    await page.request.get(templates),
  );
  expect(before.items.find(({ id }) => id === active.id)?.periods).toEqual([]);

  const backfill = `${templates}/${active.id}/backfill`;
  const confirmed = responseFor(page, backfill, "POST");
  await backfillDialog
    .getByRole("button", { name: "Create approved draft", exact: true })
    .click();
  const receipt = await body<SalesRecurringPeriod>(await confirmed);
  expect(receipt).toMatchObject({
    templateVersion: current.version,
    period: missed,
    mode: "backfill",
  });
  expect(
    await body(
      await mutate(page, backfill, {
        expectedVersion: current.version,
        period: missed,
        approvalHash: review.approvalHash,
        confirmed: true,
      }),
    ),
  ).toEqual(receipt);

  const generated = await body<SalesOrderDraftView>(
    await page.request.get(`${drafts}/${receipt.orderId}`),
  );
  expect(generated).toMatchObject({
    status: "draft",
    currency: source.currency,
    customerId: source.customerId,
    lines: [
      {
        description: source.lines[0]!.description,
        quantity: 2,
        unitNet: "30.00",
      },
    ],
    processProfile: { kind: "service" },
  });
  expect(await body(await page.request.get(`${drafts}/${source.id}`))).toEqual(
    source,
  );
  const fresh = await body<SalesRecurringList>(
    await page.request.get(templates),
  );
  expect(fresh.items.find(({ id }) => id === active.id)?.periods).toEqual([
    receipt,
  ]);

  await item
    .getByRole("link", { name: `Draft ${missed}`, exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(receipt.orderId, "u"));
  const settings = await openSettings(page);
  if (mode !== "studio") {
    await expect(
      settings.getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
    await expect(
      settings.getByTestId("sales-recurring-orders-projection"),
    ).toBeVisible();
  }
  await page.setViewportSize({ width: 390, height: 900 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(391);
  await page.screenshot({
    path: testInfo.outputPath("recurring-order-mobile.png"),
  });
});

test("keeps the native template workflow during Studio custom publication and profile restoration", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const { projectApi, templates } = urls();
  const source = await sourceDraft(page);
  const { startsOn, endsOn } = calendar();
  const title = "Synthetic Studio template";
  const active = await body<SalesRecurringTemplate>(
    await mutate(page, templates, {
      id: randomUUID(),
      expectedVersion: 0,
      sourceDraftId: source.id,
      sourceDraftVersion: source.version,
      title,
      startsOn,
      endsOn,
      confirmed: true,
    }),
  );
  async function verify(visible: boolean) {
    const panel = await openSettings(page);
    await panel
      .getByRole("combobox", { name: "Order template", exact: true })
      .selectOption({ value: active.id });
    const projection = panel.getByTestId("sales-recurring-orders-projection");
    await expect(projection).toHaveCount(visible ? 1 : 0);
    if (visible)
      await expect(projection).toContainText(
        "Last day of the month at 09:00 (Europe/Berlin)",
      );
    await expect(
      panel.getByRole("button", { name: "New order template", exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByTestId("sales-recurring-order").filter({ hasText: title }),
    ).toBeVisible();
  }

  await verify(true);
  await page
    .getByTestId("sales-recurring-orders")
    .getByRole("link", { name: "Edit layout", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Layout actions" }),
  ).toBeVisible();
  const exit = page
    .getByRole("link", { name: "Exit editor", exact: true })
    .first();
  await expect(exit).toHaveAttribute("href", urls().settings);
  await exit.click();
  await expect(page.getByTestId("sales-recurring-orders")).toBeVisible();
  const { key, standardLayout } = salesRecurringOrdersStudioView;
  const viewPath = `${projectApi}/studio/views/${key}`;
  const { revision } = await body<{ revision: number }>(
    await page.request.get(viewPath),
  );
  const saved = await body<{ revision: number }>(
    await mutate(
      page,
      viewPath + "/draft",
      { expectedRevision: revision, layout: { ...standardLayout, nodes: [] } },
      "PUT",
    ),
  );
  const published = await body<{ revision: number }>(
    await mutate(page, viewPath + "/publish", {
      expectedRevision: saved.revision,
    }),
  );
  let profile: { path: string; revision: number } | undefined;
  try {
    await verify(false);
    const view: StudioProfileView = {
      viewKey: key,
      kind: "form",
      source: "configuration",
      configuration: standardLayout,
    };
    const made = await body<{ id: string; revision: number }>(
      await mutate(page, projectApi + "/studio/profiles", {
        document: {
          schemaVersion: 1,
          name: "Synthetic recurring templates profile",
          defaultForProject: true,
          views: [view],
        },
      }),
    );
    const profilePath = `${projectApi}/studio/profiles/${made.id}`;
    const applied = await body<{ revision: number }>(
      await mutate(page, profilePath + "/publish", {
        expectedRevision: made.revision,
      }),
    );
    profile = { path: profilePath, revision: applied.revision };
    await verify(true);
  } finally {
    if (profile)
      await body(
        await mutate(page, profile.path + "/archive", {
          expectedRevision: profile.revision,
        }),
      );
    await body(
      await mutate(page, viewPath + "/restore-standard", {
        expectedRevision: published.revision,
      }),
    );
  }
  await verify(true);
  const { items } = await body<SalesRecurringList>(
    await page.request.get(templates),
  );
  expect(items.find(({ id }) => id === active.id)).toEqual(active);

  const { siblingProjectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    siblingProjectId: string;
  };
  const sibling = templates.replace(
    /(?<=\/api\/projects\/)[^/]+/u,
    siblingProjectId,
  );
  const response = await page.request.get(sibling);
  if (response.status() === 200)
    expect(await response.json()).toMatchObject({ active: false, items: [] });
  else expect(response.status()).toBe(404);
});
