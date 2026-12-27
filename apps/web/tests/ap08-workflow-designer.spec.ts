import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  ErpWorkflowDefinitionView,
  ErpWorkflowRunDetail,
  ErpWorkflowStartView,
} from "../../../packages/schemas/src/erp-workflow";
import { expect, test, type APIResponse, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP08_WF07 !== "1" || !existsSync(SEED),
  "needs the isolated WF.07 fixture",
);

function fixture() {
  return JSON.parse(readFileSync(SEED, "utf8")) as {
    positionProjectId: string;
    positions: { customerId: string; cartonItemId: string };
  };
}

async function editor(page: Page) {
  const { positionProjectId: projectId } = fixture();
  await signIn(page);
  await page.goto(`/p/${projectId}/sales/workflows`);
  const designer = page.getByTestId("workflow-designer");
  await expect(designer).toBeVisible();
  return designer;
}

async function checked<T>(
  response: Pick<APIResponse, "ok" | "text" | "json">,
): Promise<T> {
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function checkDesignerAccessibility(page: Page) {
  const violations = (
    await new AxeBuilder({ page })
      .include('[data-testid="workflow-designer"]')
      .analyze()
  ).violations;
  expect(
    violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map(({ target }) => target),
    })),
  ).toEqual([]);
}

test("authors a guided draft with pointer and keyboard, then shows the pinned execution path", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const designer = await editor(page);
  const { positionProjectId: projectId, positions } = fixture();
  const base = `/api/projects/${projectId}`;
  const headers = { origin: new URL(page.url()).origin };
  const draftOrder = await checked<{ id: string }>(
    await page.request.post(`${base}/finance/sales/order-drafts`, {
      headers,
      data: {
        id: randomUUID(),
        customerId: positions.customerId,
        currency: "EUR",
        address: {
          street: "14 Synthetic Lane",
          postalCode: "10115",
          city: "Berlin",
          countryCode: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            itemId: positions.cartonItemId,
            description: "Synthetic workflow order",
            unit: "piece",
            quantity: 1,
            unitNet: "30.00",
            taxBasisPoints: 1900,
          },
        ],
      },
    }),
  );
  await designer
    .getByText("Drag actions from the palette", { exact: true })
    .click();
  const paletteAction = designer.getByTestId(
    "workflow-palette-action-push_tracking",
  );
  const drop = designer.getByTestId("workflow-drop-end:root");
  await drop.scrollIntoViewIfNeeded();
  await paletteAction.scrollIntoViewIfNeeded();
  const source = (await paletteAction.boundingBox())!;
  const x = source.x + source.width / 2;
  const y = source.y + source.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 18, { steps: 4 });
  await expect(
    designer.getByText("Item picked up", { exact: true }),
  ).toBeAttached();
  await drop.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await expect(async () => {
    const target = (await drop.boundingBox())!;
    await page.mouse.move(
      target.x + target.width / 2,
      target.y + target.height / 2,
      { steps: 12 },
    );
    expect(await drop.getAttribute("data-over")).toBe("true");
  }).toPass({ timeout: 5000 });
  await page.mouse.up();
  await expect(
    designer.getByRole("button", { name: "Drag: Send tracking to Connect" }),
  ).toBeVisible();
  const removeTracking = designer.getByRole("button", {
    name: "Remove Send tracking to Connect",
  });
  // dnd kit briefly suppresses the click following pointer release.
  await expect(async () => {
    if (await removeTracking.isVisible()) await removeTracking.click();
    expect(await removeTracking.count()).toBe(0);
  }).toPass({ timeout: 5000 });
  await designer
    .getByText("Drag actions from the palette", { exact: true })
    .click();
  await designer
    .getByRole("combobox", { name: "Add action", exact: true })
    .selectOption("review_order");

  await designer
    .getByRole("button", { name: "Add condition", exact: true })
    .click();
  await designer
    .getByRole("combobox", { name: /^(Order )?Field$/i })
    .selectOption("salesChannel");
  await designer
    .getByRole("combobox", { name: "Sales channel", exact: true })
    .selectOption("orbit");
  const yes = designer.getByRole("region", { name: /^Yes ·/ });
  const no = designer.getByRole("region", { name: /^No ·/ });
  const reviewNode = designer.getByTestId(/^workflow-node-/).filter({
    has: page.getByRole("button", { name: "Drag: Review and release order" }),
  });
  const moveDown = reviewNode.getByRole("button", {
    name: "Move Review and release order down",
  });
  await moveDown.focus();
  await page.keyboard.press("Space");
  await expect(moveDown).toBeDisabled();
  await reviewNode
    .getByRole("combobox", { name: "Move to", exact: true })
    .selectOption({ label: "Branch 1 · Yes" });
  await expect(
    yes.getByRole("button", { name: "Drag: Review and release order" }),
  ).toBeVisible();
  await no
    .getByRole("combobox", { name: "Add action", exact: true })
    .selectOption("draft_invoice");
  await designer
    .getByRole("combobox", { name: "Add action", exact: true })
    .last()
    .selectOption("push_tracking");
  await expect(
    designer.getByText("Shared continuation", { exact: true }),
  ).toBeVisible();

  await checkDesignerAccessibility(page);

  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  await expect(
    page.getByTestId("workflow-run-path").getByText("Blocked", { exact: true }),
  ).toBeVisible();

  const name = `Guided fixture ${randomUUID().slice(0, 8)}`;
  await page.getByLabel("Name", { exact: true }).fill(name);
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/erp/workflows") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  const definition = await checked<ErpWorkflowDefinitionView>(await saved);
  expect(definition).toMatchObject({
    activeVersionId: null,
    config: {
      format: "guided",
      nodes: [
        {
          kind: "branch",
          condition: { field: "salesChannel", value: "orbit" },
          yes: [{ step: { action: "review_order" } }],
          no: [{ step: { action: "draft_invoice" } }],
        },
        { kind: "action", step: { action: "push_tracking" } },
      ],
    },
  });
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page
    .getByRole("button", { name: "Activate version", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: name + " Active" }),
  ).toBeVisible();

  const { items } = await checked<ErpWorkflowStartView>(
    await page.request.post(`${base}/erp/workflow-runs`, {
      headers,
      data: {
        definitionId: definition.id,
        requestId: randomUUID(),
        orderIds: [draftOrder.id],
      },
    }),
  );
  const runId = items[0]?.runId;
  expect(runId).toBeTruthy();
  const run = await checked<ErpWorkflowRunDetail>(
    await page.request.get(
      `/api/projects/${projectId}/erp/workflow-runs/${runId}`,
    ),
  );
  expect(run.guided).toMatchObject({
    decisions: [{ field: "salesChannel", branch: "yes", value: "orbit" }],
  });
  expect(run.steps.map(({ action }) => action)).toEqual([
    "review_order",
    "push_tracking",
  ]);
  await page.goto(`/p/${projectId}/sales/workflows?run=${runId}`);
  const path = page.getByTestId("workflow-run-path");
  await expect(path.getByText("Evaluated workflow path")).toBeVisible();
  await expect(
    path.getByText("Skipped", { exact: true }).first(),
  ).toBeVisible();
});

test("converts a linear workflow while keeping its active version", async ({
  page,
}) => {
  const designer = await editor(page);
  const { positionProjectId: projectId } = fixture();
  const base = `/api/projects/${projectId}/erp/workflows`;
  const headers = { origin: new URL(page.url()).origin };
  const name = `Legacy fixture ${randomUUID().slice(0, 8)}`;
  const linear = await checked<ErpWorkflowDefinitionView>(
    await page.request.post(base, {
      headers,
      data: {
        name,
        config: {
          trigger: "manual",
          priority: 10,
          allowAutomaticBooking: false,
          conditions: {},
          steps: [{ action: "review_order" }],
        },
      },
    }),
  );
  const active = await checked<ErpWorkflowDefinitionView>(
    await page.request.post(`${base}/${linear.id}/publish`, {
      headers,
      data: { expectedVersion: linear.version },
    }),
  );
  expect(active.activeVersionId).toBeTruthy();
  await page.reload();
  await page
    .getByRole("button", { name: name + " Active", exact: true })
    .click();
  await expect(designer).toHaveCount(0);
  await page.getByRole("button", { name: "Create visual draft" }).click();
  await expect(
    designer.getByRole("button", { name: "Drag: Review and release order" }),
  ).toBeVisible();
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/erp/workflows/${linear.id}`) &&
      response.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  const updated = await checked<ErpWorkflowDefinitionView>(await saved);
  expect(updated).toMatchObject({
    activeVersionId: active.activeVersionId,
    config: {
      format: "guided",
      priority: 10,
      nodes: [{ step: { action: "review_order" } }],
    },
  });
});

test.describe("compact touch workflow editor", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    colorScheme: "dark",
  });

  test("opens six draft templates and shows a manual handoff without publishing", async ({
    page,
    context,
    browserName,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem("orbit.appearance", "dark"),
    );
    const designer = await editor(page);
    await expect(page.locator("html")).toHaveAttribute(
      "data-appearance",
      "dark",
    );
    const picker = page.getByTestId("workflow-template-picker");
    const dropdown = picker.getByLabel("Select a template");
    await expect(dropdown.locator("option")).toHaveCount(7);
    await dropdown.selectOption("digital");
    await picker.getByRole("button", { name: "Use template for draft" }).tap();
    await expect(designer.getByText(/Fulfil the item manually/)).toBeVisible();
    await expect(
      designer.getByRole("button", { name: "Drag: Review and release order" }),
    ).toBeVisible();
    expect(
      await designer.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    await checkDesignerAccessibility(page);
    await expect(
      page.getByRole("button", { name: "Publish", exact: true }),
    ).toHaveCount(0);
    if (browserName === "chromium") {
      await page
        .getByRole("button", { name: "Discard changes", exact: true })
        .tap();
      await expect(dropdown).toBeEnabled();
      await designer
        .getByText("Drag actions from the palette", { exact: true })
        .tap();
      const source = designer.getByTestId(
        "workflow-palette-action-push_tracking",
      );
      const drop = designer.getByTestId("workflow-drop-end:root");
      await drop.scrollIntoViewIfNeeded();
      const start = (await source.boundingBox())!;
      const x = start.x + start.width / 2;
      const y = start.y + start.height / 2;
      const client = await context.newCDPSession(page);
      try {
        await client.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x, y }],
        });
        for (const delta of [10, 18]) {
          await client.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [{ x, y: y + delta }],
          });
        }
        await expect(
          designer.getByText("Item picked up", { exact: true }),
        ).toBeAttached();
        await drop.evaluate((element) =>
          element.scrollIntoView({ block: "center" }),
        );
        let current = { x, y: y + 18 };
        await expect(async () => {
          const box = (await drop.boundingBox())!;
          const target = {
            x: box.x + box.width / 2,
            y: box.y + box.height / 2,
          };
          for (let step = 1; step <= 8; step++) {
            await client.send("Input.dispatchTouchEvent", {
              type: "touchMove",
              touchPoints: [
                {
                  x: current.x + ((target.x - current.x) * step) / 8,
                  y: current.y + ((target.y - current.y) * step) / 8,
                },
              ],
            });
          }
          current = target;
          expect(await drop.getAttribute("data-over")).toBe("true");
        }).toPass({ timeout: 5000 });
        await client.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
      } finally {
        await client.detach();
      }
      await expect(
        designer.getByRole("button", {
          name: "Drag: Send tracking to Connect",
        }),
      ).toBeVisible();
    }
  });
});
