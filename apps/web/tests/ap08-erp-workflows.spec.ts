import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  ErpWorkflowDefinitionView,
  ErpWorkflowRunDetail,
  ErpWorkflowStartView,
} from "../../../packages/schemas/src/erp-workflow";
import type { SalesDeliveryBooking } from "../../../packages/schemas/src/sales-delivery-assistant";
import type { SalesDispatchDetail } from "../../../packages/schemas/src/sales-dispatch-workspace";
import { expect, test, type APIResponse } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP08_WF06 !== "1" || !existsSync(SEED),
  "needs the isolated ERP workflow fixture, dispatch, order review and worker",
);

async function checked<T>(
  response: Pick<APIResponse, "ok" | "text" | "json">,
): Promise<T> {
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

test("simulates an ordered draft and publishes it for a dispatch selection", async ({
  page,
}, info) => {
  const { positionProjectId: projectId } = JSON.parse(
    readFileSync(SEED, "utf8"),
  ) as { positionProjectId: string };
  await signIn(page);
  const projectPath = `/p/${projectId}`;
  const base = `/api/projects/${projectId}`;
  const sales = `${base}/finance/sales`;
  const headers = { origin: new URL(page.url()).origin };
  const key = randomUUID().slice(0, 8).toUpperCase();
  const name = `Dispatch workflow ${key}`;
  const customerName = `Synthetic workflow ${key}`;
  const address = {
    street: "14 Synthetic Lane",
    postalCode: "10115",
    city: "Berlin",
  };
  const master = `${base}/finance/shipping/master`;
  async function post<T>(path: string, data: unknown) {
    return checked<T>(await page.request.post(path, { headers, data }));
  }
  const paymentMethod = await post<{ id: string }>(
    `${base}/finance/payment-conditions`,
    {
      kind: "method",
      code: `WF-PAY-${key}`,
      name: "Synthetic workflow invoice payment",
      validFrom: null,
      validUntil: null,
    },
  );
  const carrier = await post<{ id: string }>(`${master}/carriers`, {
    code: `WF-CARRIER-${key}`,
    name: "Synthetic workflow carrier",
    logoFileId: null,
    trackingUrlTemplate: null,
  });
  const account = await post<{ id: string }>(`${master}/accounts`, {
    code: `WF-ACCOUNT-${key}`,
    name: "Synthetic workflow account",
    carrierId: carrier.id,
    customerNumber: null,
    contractReference: null,
    connectionId: null,
    environment: "manual",
    productCodes: ["MANUAL"],
    capabilities: { tracking: false, pdfLabel: false, insurance: false },
  });
  const sender = await post<{ id: string }>(`${master}/senders`, {
    code: `WF-SENDER-${key}`,
    name: "Synthetic sender",
    address: { name: "Synthetic sender", ...address, country: "DE" },
  });
  const method = await post<{ id: string }>(`${master}/methods`, {
    code: `WF-METHOD-${key}`,
    name: "Synthetic workflow shipping method",
    type: "standard",
    accountId: account.id,
    senderProfileId: sender.id,
    productCode: "MANUAL",
    baseAmount: null,
    baseCurrency: null,
    taxClassId: null,
    transitDays: null,
    insuranceText: null,
    trackingRequired: false,
    mailEnabled: false,
    labelFormat: null,
    defaultPackagingId: null,
  });
  const customer = await checked<{ id: string }>(
    await page.request.post(`${base}/sales/customers`, {
      headers,
      data: { partnerName: customerName },
    }),
  );
  const item = await checked<{ id: string }>(
    await page.request.post(`${sales}/items`, {
      headers,
      data: {
        sku: `WF-${key}`,
        variant: "Synthetic workflow item",
        location: "Synthetic dispatch",
        unit: "piece",
      },
    }),
  );

  await post(`${sales}/items/${item.id}/movements`, {
    externalKey: randomUUID(),
    kind: "receipt",
    delta: 2,
    reason: "Synthetic workflow inventory",
  });

  async function order() {
    const created = await checked<{ id: string }>(
      await page.request.post(`${sales}/order-drafts/save-and-release`, {
        headers,
        data: {
          requestId: randomUUID(),
          draft: {
            id: randomUUID(),
            customerId: customer.id,
            currency: "EUR",
            terms: {
              shippingAddress: "billing",
              shippingMethodId: method.id,
              paymentMethodId: paymentMethod.id,
            },
            address: { ...address, countryCode: "DE" },
            lines: [
              {
                id: randomUUID(),
                itemId: item.id,
                description: "Synthetic workflow item",
                unit: "piece",
                quantity: 1,
                unitNet: "30.00",
                taxBasisPoints: 1900,
              },
            ],
          },
        },
      }),
    );
    const { row } = await checked<SalesDispatchDetail>(
      await page.request.get(`${sales}/dispatch-workspace/${created.id}`),
    );
    return { id: created.id, reference: row.orderReference };
  }

  const first = await order();
  const second = await order();
  const legacyName = `Linear draft ${key}`;
  await post<ErpWorkflowDefinitionView>(base + "/erp/workflows", {
    name: legacyName,
    config: {
      trigger: "manual",
      priority: 0,
      allowAutomaticBooking: false,
      conditions: {},
      steps: [{ action: "review_order" }],
    },
  });
  await page.goto(`${projectPath}/sales/workflows`);
  await expect(
    page.getByRole("heading", { name: "Workflows", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: legacyName + " Inactive", exact: true })
    .click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  const actionPicker = page.getByRole("combobox", { name: "Add action" });
  await actionPicker.selectOption("book_delivery");
  await page
    .getByRole("button", { name: "Move Book delivery note up" })
    .click();
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  await expect(page.getByText(/^Check step order/)).toBeVisible();
  await page.getByRole("button", { name: "Remove Book delivery note" }).click();
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  await expect(
    page
      .getByRole("region", { name: "Simulation" })
      .getByText(/Review and release order/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByRole("button", { name: name + " Inactive" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page
    .getByRole("button", { name: "Activate version", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: name + " Active" }),
  ).toBeVisible();

  await page.goto(`${projectPath}/logistics?view=dispatch`);
  const list = page.getByTestId("dispatch-list");
  await expect(list.getByRole("button", { name: "Batch history", exact: true })).toBeVisible();
  await expect(list.getByRole("button", { name: "Delivery batch history", exact: true })).toBeVisible();
  await list
    .getByRole("searchbox", { name: "Order or customer" })
    .fill(customerName);
  await list.getByRole("button", { name: "Search", exact: true }).click();
  for (const { reference } of [first, second]) {
    const row = list.getByRole("row").filter({ hasText: reference });
    await row.getByRole("checkbox").check();
  }
  const launch = list.getByRole("button", { name: "Start workflow", exact: true });
  await launch.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Start workflow" });
  const workflow = dialog.getByRole("combobox", { name: "Workflow", exact: true });
  const run = dialog.getByRole("button", { name: "Run", exact: true });
  await expect(workflow).toBeVisible();
  await expect(run).toBeDisabled();
  const desktop = page.viewportSize()!;
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(workflow).toBeInViewport();
    await expect(run).toBeInViewport();
  }
  await dialog.screenshot({
    path: info.outputPath("workflow-start-mobile-light-en.png"),
    animations: "disabled",
  });
  await page.setViewportSize(desktop);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(launch).toBeFocused();
  await launch.press("Enter");
  await workflow.selectOption({ label: name });
  await expect(run).toBeEnabled();
  const response = page.waitForResponse(
    (value) =>
      value.url().endsWith(`/erp/workflow-runs`) &&
      value.request().method() === "POST",
  );
  await run.press("Enter");
  const { items } = await checked<ErpWorkflowStartView>(await response);
  expect(items).toEqual(
    expect.arrayContaining([
      { orderId: first.id, runId: expect.any(String), errorCode: null },
      { orderId: second.id, runId: expect.any(String), errorCode: null },
    ]),
  );
  const firstRun = items.find(({ orderId }) => orderId === first.id)?.runId;
  expect(firstRun).toBeTruthy();
  await dialog
    .getByRole("listitem")
    .filter({ hasText: first.reference })
    .getByRole("link", { name: "Open execution" })
    .click();
  const details = page.getByRole("region", { name: "Execution details" });
  await expect(
    details.getByText("1. Review and release order", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () => {
      const run = await checked<ErpWorkflowRunDetail>(
        await page.request.get(`${base}/erp/workflow-runs/${firstRun}`),
      );
      return run.state;
    })
    .toBe("succeeded");
  await details.getByRole("button", { name: "Refresh details" }).click();
  await expect(
    details.getByText("Completed", { exact: true }).first(),
  ).toBeVisible();

  await page.getByRole("link", { name: "Definitions", exact: true }).click();
  await page.getByRole("button", { name: name + " Active" }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(
    page.getByRole("button", { name: name + " Inactive" }),
  ).toBeVisible();
  await page.goto(`${projectPath}/sales/workflows?run=${firstRun}`);
  await expect(
    details.getByText("Completed", { exact: true }).first(),
  ).toBeVisible();
  await details.getByText("Attempt history", { exact: true }).click();
  await expect(
    details.locator("details").getByText("Attempt 1", { exact: true }),
  ).toBeVisible();

  const printDefinition = await post<ErpWorkflowDefinitionView>(
    `${base}/erp/workflows`,
    {
      name: `Print delivery ${key}`,
      config: {
        trigger: "manual",
        priority: 0,
        allowAutomaticBooking: false,
        conditions: {},
        steps: [{ action: "print_delivery" }],
      },
    },
  );
  await post(`${base}/erp/workflows/${printDefinition.id}/publish`, {
    expectedVersion: printDefinition.version,
  });
  await page.goto(
    `${projectPath}/logistics?view=dispatch&dispatchOrder=${first.id}`,
  );
  const quick = page.getByTestId("dispatch-quick");
  await quick
    .getByRole("button", { name: "Prepare delivery", exact: true })
    .click();
  const booking = page.waitForResponse(
    (value) =>
      value
        .url()
        .endsWith(`/orders/${first.id}/dispatch-delivery-assistant/book`) &&
      value.request().method() === "POST",
  );
  await page
    .getByTestId("sales-delivery-assistant")
    .getByRole("button", { name: "Book delivery", exact: true })
    .click();
  const delivery = await checked<SalesDeliveryBooking>(await booking);
  await quick
    .getByRole("link", { name: "Open delivery note", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Follow-up documents", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Start workflow for delivery note",
      exact: true,
    })
    .click();
  await expect(
    dialog.getByText(`Delivery note ${delivery.reference}`, { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole("combobox", { name: "Workflow", exact: true })
    .selectOption({ label: printDefinition.name });
  const targetedResponse = page.waitForResponse(
    (value) =>
      value.url().endsWith(`/erp/workflow-runs`) &&
      value.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Run", exact: true }).click();
  const targeted = await targetedResponse;
  expect(targeted.request().postDataJSON()).toMatchObject({
    orderIds: [first.id],
    deliveryId: delivery.id,
  });
  const {
    items: [targetedRun],
  } = await checked<ErpWorkflowStartView>(targeted);
  expect(targetedRun).toMatchObject({
    orderId: first.id,
    runId: expect.any(String),
    errorCode: null,
  });
  const target = await checked<ErpWorkflowRunDetail>(
    await page.request.get(`${base}/erp/workflow-runs/${targetedRun?.runId}`),
  );
  expect(target.refs).toMatchObject({
    orderId: first.id,
    deliveryId: delivery.id,
  });
});

test("continues a workflow after browser print confirmation for a booked PDF", async ({
  page,
}) => {
  test.skip(process.env.E2E_AP08_WF08 !== "1", "needs document output enabled");
  test.setTimeout(150_000);
  const { projectId, orderRecord } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    orderRecord: { id: string; deliveryId: string };
  };
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const site = `Synthetic site ${randomUUID().slice(0, 8)}`;
  const erp = `/api/projects/${projectId}/erp`;
  const output = erp + "/document-output";
  await checked(
    await page.request.post(`${output}/routes`, {
      headers,
      data: {
        document: "delivery",
        site,
        printer: "Synthetic browser",
        copies: 1,
        format: "pdf",
        paper: "a4",
        template: "native",
        available: true,
      },
    }),
  );
  const draft = await checked<ErpWorkflowDefinitionView>(
    await page.request.post(erp + "/workflows", {
      headers,
      data: {
        name: `Print handoff ${site}`,
        config: {
          trigger: "manual",
          priority: 0,
          allowAutomaticBooking: false,
          conditions: {},
          steps: [{ action: "print_delivery", print: { site } }],
        },
      },
    }),
  );
  const published = await checked<ErpWorkflowDefinitionView>(
    await page.request.post(erp + `/workflows/${draft.id}/publish`, {
      headers,
      data: { expectedVersion: draft.version },
    }),
  );
  const started = await checked<ErpWorkflowStartView>(
    await page.request.post(erp + "/workflow-runs", {
      headers,
      data: {
        definitionId: draft.id,
        requestId: randomUUID(),
        orderIds: [orderRecord.id],
        deliveryId: orderRecord.deliveryId,
      },
    }),
  );
  const runId = started.items[0]?.runId;
  expect(runId).toBeTruthy();
  const run = async () =>
    checked<ErpWorkflowRunDetail>(
      await page.request.get(erp + `/workflow-runs/${runId}`),
    );
  await expect.poll(run, { timeout: 60_000 }).toMatchObject({
    state: "waiting",
    errorCode: "ERP_WORKFLOW_OUTPUT_PRINT_PENDING",
  });
  const result = (await run()).steps[0]!.result!;
  const [job] = result.printJobs as [{ id: string; reference: string }];
  await page.goto(`/p/${projectId}/sales/workflows?view=output&job=${job.id}`);
  await expect(
    page.getByRole("link", { name: "Document output" }),
  ).toBeVisible();
  await page.locator("summary").filter({ hasText: job.reference }).click();
  await page.getByRole("button", { name: "Start browser print" }).click();
  const pdfLink = page.getByRole("link", { name: "Open PDF and print" });
  await expect(pdfLink).toHaveAttribute("href", `${output}/jobs/${job.id}/pdf`);
  const pdf = await page.request.get((await pdfLink.getAttribute("href"))!);
  expect(pdf.ok()).toBe(true);
  expect(pdf.headers()["content-type"]).toMatch(/^application\/pdf/u);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await page
    .getByRole("button", { name: "Confirm print", exact: true })
    .click();
  await expect(
    page.locator("summary").getByText("Print confirmed", { exact: true }),
  ).toBeVisible();
  await expect.poll(run, { timeout: 60_000 }).toMatchObject({
    versionId: published.activeVersionId,
    state: "succeeded",
    steps: [
      {
        state: "succeeded",
        result: { printJobs: [{ id: job.id, state: "printed" }] },
      },
    ],
  });
});
