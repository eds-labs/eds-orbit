import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  erpWorkflowApproveInput,
  erpWorkflowBatchLimit,
  erpWorkflowConfig,
  erpWorkflowDiagnostics,
  resolveErpWorkflowPath,
  erpWorkflowStartInput,
  erpWorkflowStepConfig,
  type ErpWorkflowAction,
  type ErpWorkflowGuidedConfig,
  type ErpWorkflowGuidedNode,
} from "./erp-workflow";

const configure = (...actions: ErpWorkflowAction[]) => ({
  trigger: "delivery_booked",
  priority: 10,
  allowAutomaticBooking: false,
  conditions: {},
  steps: actions.map((action) => ({ action })),
});

const requestId = "1b21da40-3f1c-4cc7-98e9-80580813df8f";
const definitionId = "a731b232-9e03-40dc-9871-87bd5dff3a22";

describe("ERP workflow contracts", () => {
  it("rejects inversions and repeated steps", () => {
    const inputs = [
      configure("print_label", "acquire_label"),
      configure("issue_invoice", "draft_invoice"),
      configure("email_invoice", "issue_invoice"),
      configure("review_order", "review_order"),
    ];
    for (const input of inputs) {
      expect(erpWorkflowConfig.safeParse(input).success).toBe(false);
    }
  });

  it("supports a booked delivery as an existing prerequisite", () => {
    const input = configure("draft_invoice", "issue_invoice", "email_invoice");
    expect(erpWorkflowConfig.parse(input)).toEqual(input);
  });

  it("only accepts explicit parcel measures for shipment preparation", () => {
    const parcel = {
      weightGrams: 500,
      lengthMm: 150,
      widthMm: 100,
      heightMm: 100,
    };
    expect(
      erpWorkflowStepConfig.safeParse({ action: "prepare_shipment", parcel })
        .success,
    ).toBe(true);
    expect(
      erpWorkflowStepConfig.safeParse({ action: "acquire_label", parcel })
        .success,
    ).toBe(false);
    expect(
      erpWorkflowStepConfig.safeParse({
        action: "prepare_shipment",
        parcel: { ...parcel, weightGrams: 0 },
      }).success,
    ).toBe(false);
  });

  it("bounds batch starts and rejects the same order in different casing", () => {
    const start = { requestId, definitionId };
    const orderId = "6a4fb5b0-5d8a-40b5-adc7-8fd3f77e2a99";
    const upperOrderId = orderId.toUpperCase();
    expect(
      erpWorkflowStartInput.parse({ ...start, orderIds: [upperOrderId] })
        .orderIds,
    ).toEqual([orderId]);
    expect(
      erpWorkflowStartInput.safeParse({
        ...start,
        orderIds: [orderId, upperOrderId],
      }).success,
    ).toBe(false);
    const orderIds = Array.from(
      { length: erpWorkflowBatchLimit + 1 },
      (_, index) =>
        `37d2d540-0074-4c12-881b-${index.toString().padStart(12, "0")}`,
    );
    expect(
      erpWorkflowStartInput.safeParse({ ...start, orderIds }).success,
    ).toBe(false);
  });

  it("validates the expected revision and exact approval fingerprint", () => {
    expect(
      erpWorkflowApproveInput.safeParse({ expectedRevision: 0 }).success,
    ).toBe(false);
    expect(
      erpWorkflowApproveInput.safeParse({
        expectedRevision: 2,
        approvalHash: "a".repeat(63),
      }).success,
    ).toBe(false);
    expect(
      erpWorkflowApproveInput.safeParse({
        expectedRevision: 2,
        approvalHash: "a".repeat(64),
      }).success,
    ).toBe(true);
  });
});

describe("guided workflows", () => {
  const action = (action: ErpWorkflowAction) => ({
    id: randomUUID(),
    kind: "action" as const,
    step: { action },
  });
  const branch = (
    yes: ErpWorkflowGuidedNode[],
    no: ErpWorkflowGuidedNode[],
  ) => ({
    id: randomUUID(),
    kind: "branch" as const,
    condition: {
      field: "salesChannel" as const,
      operator: "is_not" as const,
      value: "shop" as const,
    },
    yes,
    no,
  });
  const guided = (
    ...nodes: ErpWorkflowGuidedNode[]
  ): ErpWorkflowGuidedConfig => ({
    format: "guided",
    trigger: "manual",
    priority: 0,
    allowAutomaticBooking: false,
    conditions: {},
    nodes,
  });

  it("chooses one arm and appends the common continuation", () => {
    const yes = action("review_order");
    const no = action("review_order");
    const choice = branch([yes], [no]);
    const following = action("book_delivery");
    const config = guided(choice, following);
    expect(erpWorkflowConfig.parse(config)).toEqual(config);
    expect(erpWorkflowDiagnostics(config)).toEqual([]);
    expect(resolveErpWorkflowPath(config, { salesChannel: "orbit" })).toEqual({
      nodeIds: [choice.id, yes.id, following.id],
      steps: [
        { nodeId: yes.id, step: yes.step },
        { nodeId: following.id, step: following.step },
      ],
      blockedNodeId: null,
      decisions: [
        {
          nodeId: choice.id,
          field: "salesChannel",
          value: "orbit",
          branch: "yes",
        },
      ],
    });
    expect(
      resolveErpWorkflowPath(config, { salesChannel: "shop" }).nodeIds,
    ).toEqual([choice.id, no.id, following.id]);
  });

  it("holds the complete workflow if a negated comparison has no fact", () => {
    const before = action("review_order");
    const choice = branch([action("book_delivery")], [action("draft_invoice")]);
    const path = resolveErpWorkflowPath(guided(before, choice), {});
    expect(path).toMatchObject({
      nodeIds: [before.id, choice.id],
      steps: [],
      blockedNodeId: choice.id,
      decisions: [{ field: "salesChannel", branch: "unknown", value: null }],
    });
  });

  it("diagnoses missing prerequisites at a join and repeated actions on a reachable path", () => {
    const common = action("draft_invoice");
    expect(
      erpWorkflowDiagnostics(
        guided(
          branch([action("book_delivery")], [action("review_order")]),
          common,
        ),
      ),
    ).toContainEqual({
      nodeId: common.id,
      code: "ERP_WORKFLOW_PREREQUISITE_MISSING_ON_PATH",
      severity: "error",
      predecessor: "book_delivery",
    });
    expect(
      erpWorkflowDiagnostics(
        guided(
          branch([action("draft_invoice")], [action("review_order")]),
          common,
        ),
      ),
    ).toContainEqual({
      nodeId: common.id,
      code: "ERP_WORKFLOW_DUPLICATE_STEP",
      severity: "error",
    });
    expect(erpWorkflowDiagnostics(guided(common))).toContainEqual({
      nodeId: common.id,
      code: "ERP_WORKFLOW_NATIVE_PREREQUISITE",
      severity: "warning",
      predecessor: "book_delivery",
    });
  });

  it("bounds branch nesting and requires actions or explicit handoff", () => {
    expect(
      erpWorkflowConfig.safeParse(
        guided(branch([branch([branch([], [])], [])], [])),
      ).success,
    ).toBe(false);
    expect(erpWorkflowDiagnostics(guided())).toMatchObject([
      { code: "ERP_WORKFLOW_GUIDED_EMPTY_PATH", severity: "error" },
    ]);
    expect(erpWorkflowDiagnostics({ ...guided(), handoff: "digital" })).toEqual(
      [],
    );
  });
});
