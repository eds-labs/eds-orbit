import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { SalesInvoiceDraft } from "../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssuePreview,
  SalesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue";
import type { SalesServiceProofs } from "../../../packages/schemas/src/sales-service-proof";
import {
  walkStudioNodes,
  type StudioLayout,
} from "../../../packages/studio/src/layout";
import type { StudioProfileView } from "../../../packages/studio/src/profile";
import {
  salesInvoiceDetailDraftStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceQuickDraftStandardLayout,
  salesInvoiceQuickStudioView,
} from "../../../packages/studio/src/sales-invoices";
import {
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioView,
  salesOrderQuickStandardLayout,
  salesOrderQuickStudioView,
} from "../../../packages/studio/src/sales-order-record";
import { revealDocumentActions } from "./ap08-header-helpers";
import { body, fixture, mutate, responseFor } from "./ap08-invoice-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const mode = process.env.E2E_AP08_MODE;
const now = new Date();
const issueDate = now.toISOString().slice(0, 10);
const start = new Date(now.getTime() - 3 * 86_400_000)
  .toISOString()
  .slice(0, 10);
const dueDate = new Date(now.getTime() + 30 * 86_400_000)
  .toISOString()
  .slice(0, 10);

test.skip(
  !mode || process.env.E2E_AP08_MILESTONE !== "1" || !existsSync(SEED),
  "needs the isolated AP08.44 milestone billing fixture",
);

function urls() {
  const values = fixture();
  const projectApi = values.api.replace(/\/finance\/sales$/u, "");
  const projectId = projectApi.split("/").at(-1);
  return {
    ...values,
    projectApi,
    work: projectApi + "/work",
    workPage: `/p/${projectId}/work/initiatives`,
    drafts: values.api + "/invoice-drafts",
  };
}

async function orderAndMilestone(page: Page) {
  const { api, customerId, work, workPage } = urls();
  const reference = randomUUID().slice(0, 8);
  const title = "Synthetic milestone " + reference;
  const draft = await body<{ id: string; version: number }>(
    await mutate(page, api + "/order-drafts", {
      id: randomUUID(),
      customerId,
      processProfileKind: "service",
      currency: "EUR",
      address: {
        street: "1 Synthetic Milestone Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic approved project service",
          unit: "hour",
          quantity: "1.5",
          unitNet: "60.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const orderPath = `${api}/orders/${draft.id}`;
  const { approvalHash } = await body<{ approvalHash: string }>(
    await page.request.get(
      orderPath + "/release-preview?destinationKind=service",
    ),
  );
  const order = await body<{
    id: string;
    externalKey: string;
    lines: [{ id: string }];
  }>(
    await mutate(page, orderPath + "/release", {
      expectedVersion: draft.version,
      destinationKind: "service",
      approvalHash,
      confirmed: true,
    }),
  );
  const initiative = await body<{ id: string }>(
    await mutate(page, work + "/initiatives", {
      title: "Synthetic accepted project " + reference,
    }),
  );
  const created = await body<{ id: string; version: number }>(
    await mutate(page, `${work}/initiatives/${initiative.id}/milestones`, {
      title,
    }),
  );
  const milestone = await body<{ id: string; version: number }>(
    await page.request.fetch(`${work}/milestones/${created.id}`, {
      method: "PATCH",
      headers: { origin: new URL(page.url()).origin },
      data: { expectedVersion: created.version, status: "reached" },
    }),
  );
  return {
    order,
    orderPath,
    title,
    initiativeUrl: `${workPage}?initiative=${initiative.id}`,
    lineId: order.lines[0].id,
    milestoneId: milestone.id,
    approvalPath: `${work}/milestones/${milestone.id}/billing-acceptance`,
    billingPath: orderPath + "/milestone-billing",
    approve: {
      expectedVersion: 0,
      milestoneVersion: milestone.version,
      orderId: order.id,
      netAmount: "90.00",
      currency: "EUR",
      serviceFrom: start,
      serviceTo: issueDate,
      confirmed: true,
    },
  };
}

function section(page: Page, label: string) {
  return page
    .getByRole("navigation", { name: "Layout sections", exact: true })
    .getByRole("button", { name: label, exact: true });
}

async function proofReference(page: Page, orderPath: string, proofId: string) {
  const proofs = await body<SalesServiceProofs>(
    await page.request.get(orderPath + "/service-proofs"),
  );
  const proof = proofs.proofs.find(({ id }) => id === proofId);
  if (!proof) throw new Error("Missing linked native service proof");
  return proof.reference;
}

test("approves a Work milestone and issues exactly the accepted service through the native Sales UI", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const source = await orderAndMilestone(page);
  const { api, sales, issuerId, drafts } = urls();
  const before = await body<{ items: unknown[] }>(
    await page.request.get(source.billingPath),
  );
  expect(before.items).toEqual([]);

  await page.goto(source.initiativeUrl);
  await page
    .getByRole("button", { name: "Billing acceptance", exact: true })
    .click();
  const workDialog = page.getByRole("dialog", {
    name: "Milestone billing acceptance",
    exact: true,
  });
  await workDialog
    .getByLabel("Customer order ID", { exact: true })
    .fill(source.order.id);
  await workDialog
    .getByLabel("Net amount (EUR)", { exact: true })
    .fill("90.00");
  await workDialog
    .getByLabel("Service period start", { exact: true })
    .fill(start);
  await workDialog
    .getByLabel("Service period end", { exact: true })
    .fill(issueDate);
  const accepted = responseFor(page, source.approvalPath, "POST");
  await workDialog
    .getByRole("button", { name: "Approve billing acceptance", exact: true })
    .click();
  await body(await accepted);
  await expect(
    workDialog.getByTestId("work-milestone-billing-status"),
  ).toContainText("90.00 EUR");

  await page.goto(`${sales}/record?kind=order&id=${source.order.id}`);
  const orderRecord = page.getByTestId("sales-order-detail");
  await revealDocumentActions(orderRecord);
  await orderRecord
    .getByRole("button", { name: "Link billing milestone", exact: true })
    .click();
  const linkDialog = page.getByRole("dialog", {
    name: "Link billing milestone",
    exact: true,
  });
  const choice = linkDialog.getByRole("combobox", {
    name: "Billing milestone",
    exact: true,
  });
  const option = choice.getByRole("option", { name: new RegExp(source.title) });
  await expect(option).toHaveCount(1);
  await choice.selectOption({ value: (await option.getAttribute("value"))! });
  const linked = responseFor(page, source.billingPath, "POST");
  await linkDialog
    .getByRole("button", { name: "Link approved milestone", exact: true })
    .click();
  const { serviceProofId } = await body<{ serviceProofId: string }>(
    await linked,
  );

  await section(page, "Milestone billing").click();
  const projection = orderRecord.getByTestId("sales-order-milestone-billing");
  await expect(projection).toContainText(source.title);
  await expect(projection).toContainText("90.00 EUR");

  if (mode !== "studio") {
    await expect(
      orderRecord.getByRole("link", { name: "Edit layout", exact: true }),
    ).toHaveCount(0);
  }
  await revealDocumentActions(orderRecord);
  await orderRecord.getByTestId("sales-milestone-new-invoice").click();
  const editor = page.getByTestId("sales-invoice-draft");
  await expect(editor).toBeVisible();
  await editor
    .getByLabel("Invoice quantity for Synthetic approved project service", {
      exact: true,
    })
    .fill("1.5");
  const saved = responseFor(page, drafts, "POST");
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  const draft = await body<SalesInvoiceDraft>(await saved);
  expect(draft.serviceProof?.id).toBe(serviceProofId);
  await expect(
    editor.getByTestId("sales-invoice-milestone-billing"),
  ).toContainText(source.title);

  await editor
    .getByRole("button", { name: "Issue invoice", exact: true })
    .click();
  const invoiceDialog = page.getByRole("dialog", {
    name: "Issue invoice",
    exact: true,
  });
  await invoiceDialog
    .getByRole("combobox", { name: /issuer/i })
    .selectOption(issuerId);
  await invoiceDialog.getByLabel("Issue date", { exact: true }).fill(issueDate);
  await invoiceDialog.getByLabel(/^Due date/).fill(dueDate);
  const reviewed = responseFor(
    page,
    `${drafts}/${draft.id}/issue-preview`,
    "POST",
  );
  await invoiceDialog
    .getByRole("button", { name: "Preview issuance", exact: true })
    .click();
  const preview = await body<SalesInvoiceIssuePreview>(await reviewed);
  expect(preview.totals).toMatchObject({
    net: "90.00",
    tax: "17.10",
    gross: "107.10",
  });
  const end = responseFor(page, `${drafts}/${draft.id}/issue`, "POST");
  await invoiceDialog
    .getByRole("button", { name: "Confirm issue", exact: true })
    .click();
  const response = await end;
  const receipt = await body<SalesInvoiceIssueReceipt>(response);
  expect(
    await body(
      await mutate(
        page,
        `${drafts}/${draft.id}/issue`,
        response.request().postDataJSON(),
      ),
    ),
  ).toEqual(receipt);
  const pdf = await page.request.get(`${api}/invoices/${receipt.id}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(
    createHash("sha256")
      .update(await pdf.body())
      .digest("hex"),
  ).toBe(receipt.sha256);
  const finalSource = await body<{ items: Array<{ status: string }> }>(
    await page.request.get(source.billingPath),
  );
  expect(finalSource.items.map(({ status }) => status)).toEqual(["invoiced"]);

  await page.goto(`${sales}/record?kind=order&id=${source.order.id}`);
  await section(page, "Milestone billing").click();
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(projection).toContainText(source.title);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(391);
  await page.screenshot({
    path: testInfo.outputPath("milestone-billing-mobile.png"),
  });
});

type LayoutTarget = {
  key: string;
  type: "order" | "invoice";
  mode: "quick" | "detail";
  configuration: () => StudioLayout;
  component: string;
};

test("renders milestone source from the native owner through Studio publications and profile restore", async ({
  page,
}) => {
  test.skip(mode !== "studio");
  test.setTimeout(150_000);
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const source = await orderAndMilestone(page);
  const { sales, drafts, projectApi } = urls();
  await body(await mutate(page, source.approvalPath, source.approve));
  const { serviceProofId } = await body<{ serviceProofId: string }>(
    await mutate(page, source.billingPath, {
      milestoneId: source.milestoneId,
      acceptanceVersion: 1,
      confirmed: true,
    }),
  );
  const reference = await proofReference(
    page,
    source.orderPath,
    serviceProofId,
  );
  const draft = await body<SalesInvoiceDraft>(
    await mutate(page, drafts, {
      serviceProofId,
      requestId: randomUUID(),
      currency: "EUR",
      lines: [{ lineId: source.lineId, quantity: "1.5" }],
    }),
  );
  const targets: LayoutTarget[] = [
    {
      key: salesOrderQuickStudioView.key,
      type: "order",
      mode: "quick",
      configuration: () => salesOrderQuickStandardLayout("en"),
      component: "sales.order.milestone-billing",
    },
    {
      key: salesOrderDetailStudioView.key,
      type: "order",
      mode: "detail",
      configuration: () => salesOrderDetailStandardLayout("en"),
      component: "sales.order.milestone-billing",
    },
    {
      key: salesInvoiceQuickStudioView.key,
      type: "invoice",
      mode: "quick",
      configuration: () => salesInvoiceQuickDraftStandardLayout("en"),
      component: "sales.invoice.milestone-billing",
    },
    {
      key: salesInvoiceDetailStudioView.key,
      type: "invoice",
      mode: "detail",
      configuration: () => salesInvoiceDetailDraftStandardLayout("en"),
      component: "sales.invoice.milestone-billing",
    },
  ];

  function placement(target: LayoutTarget, configuration: StudioLayout) {
    const node = [...walkStudioNodes(configuration.nodes)].find(
      ({ node }) =>
        node.kind === "registered" && node.componentId === target.component,
    );
    const parent = node?.ancestors.findLast(
      (node) => node.kind === "tab" || node.kind === "navItem",
    );
    if (!parent || (parent.kind !== "tab" && parent.kind !== "navItem"))
      throw new Error(`Missing milestone section in ${target.key}`);
    return parent;
  }

  function labelFor(target: LayoutTarget) {
    const title = placement(target, target.configuration()).title;
    if (!title)
      throw new Error(`Missing milestone section title in ${target.key}`);
    return title;
  }

  async function verify(target: LayoutTarget, label: string) {
    const order = target.type === "order";
    let view;
    if (target.mode === "quick") {
      const plural = order ? "orders" : "invoices";
      await page.goto(`${sales}/${plural}`);
      await page
        .getByRole("searchbox", { name: `Search ${plural}`, exact: true })
        .fill(order ? source.order.externalKey : reference);
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await page
        .getByTestId(`sales-${plural}-table`)
        .getByRole("button", {
          name: order
            ? source.order.externalKey
            : "Draft " + draft.id.slice(0, 8).toUpperCase(),
          exact: true,
        })
        .click();
      view = page.getByTestId(
        order ? "sales-order-quick" : "sales-invoice-draft",
      );
      await view.getByRole("tab", { name: label, exact: true }).click();
    } else {
      const query = order
        ? `kind=order&id=${source.order.id}`
        : `kind=invoice&mode=draft&id=${draft.id}`;
      await page.goto(`${sales}/record?${query}`);
      view = page.getByTestId(
        order ? "sales-order-detail" : "sales-invoice-draft",
      );
      await section(page, label).click();
    }
    await expect(
      view.getByTestId(
        order
          ? "sales-order-milestone-billing"
          : "sales-invoice-milestone-billing",
      ),
    ).toContainText(source.title);
  }

  for (const target of targets) await verify(target, labelFor(target));
  const published: { path: string; revision: number }[] = [];
  const variants: StudioProfileView[] = [];
  let activeProfile: { path: string; revision: number } | undefined;
  try {
    for (const target of targets) {
      const configuration = target.configuration();
      const section = placement(target, configuration);
      section.title = "Approved service source";
      const path = `${projectApi}/studio/views/${target.key}`;
      const { revision } = await body<{ revision: number }>(
        await page.request.get(path),
      );
      const saved = await body<{ revision: number }>(
        await mutate(
          page,
          path + "/draft",
          { expectedRevision: revision, layout: configuration },
          "PUT",
        ),
      );
      const active = await body<{ revision: number }>(
        await mutate(page, path + "/publish", {
          expectedRevision: saved.revision,
        }),
      );
      published.push({ path, revision: active.revision });
      section.title = "Profile milestone source";
      variants.push({
        viewKey: target.key,
        kind: "form",
        source: "configuration",
        configuration,
      });
    }
    for (const target of targets)
      await verify(target, "Approved service source");
    const profiles = projectApi + "/studio/profiles";
    const saved = await body<{ id: string; revision: number }>(
      await mutate(page, profiles, {
        document: {
          schemaVersion: 1,
          name: "Synthetic milestone profile",
          defaultForProject: true,
          views: variants,
        },
      }),
    );
    const profilePath = `${profiles}/${saved.id}`;
    const profile = await body<{ revision: number }>(
      await mutate(page, profilePath + "/publish", {
        expectedRevision: saved.revision,
      }),
    );
    activeProfile = { path: profilePath, revision: profile.revision };
    for (const target of targets)
      await verify(target, "Profile milestone source");
  } finally {
    if (activeProfile)
      await body(
        await mutate(page, activeProfile.path + "/archive", {
          expectedRevision: activeProfile.revision,
        }),
      );
    for (const { path, revision } of published)
      await body(
        await mutate(page, path + "/restore-standard", {
          expectedRevision: revision,
        }),
      );
  }
  for (const target of targets) await verify(target, labelFor(target));
  expect(await body(await page.request.get(`${drafts}/${draft.id}`))).toEqual(
    draft,
  );
});
