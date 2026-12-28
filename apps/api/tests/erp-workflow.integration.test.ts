import { randomUUID } from "node:crypto";
import { ERP_WORKFLOW_PREREQUISITE } from "../src/platform/events/erp-workflow-events.ts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  erpWorkflowDefinitionView,
  erpWorkflowRunDetail,
  erpWorkflowRunList,
  erpWorkflowSimulationView,
  erpWorkflowStartView,
  type ErpWorkflowConfig,
  type ErpWorkflowGuidedConfig,
  type ErpWorkflowLinearConfig,
} from "../../../packages/schemas/src/erp-workflow.ts";
import {
  erpWorkflowPeriodic,
  erpWorkflowSubscriber,
} from "../src/modules/erp-workflows/triggers.ts";
import { erpWorkflowJob } from "../src/modules/erp-workflows/worker.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
  reserve,
} from "../src/modules/sales/service.ts";
import {
  createOrderDraft,
  patchOrderDraft,
} from "../src/modules/sales/order-drafts.ts";
import { erpEvents } from "../src/platform/events/erp-workflow-events.ts";
import { eventView } from "../src/platform/events/events.ts";
import { buildServer } from "../src/server.ts";
import { data } from "../src/platform/shared.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";
import { runErpWorkflowStep } from "./fixtures/erp-workflow.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08-WF.06 and WF.07 ERP workflow runtime",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    const sessions = new Map<string, string>();
    type Method = "GET" | "POST" | "PATCH";

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_LOGISTICS: "true",
        ORBIT_SALES_ORDER_REVIEW: "true",
        ORBIT_SALES_DISPATCH_WORKSPACE: "true",
        ORBIT_ERP_WORKFLOWS: "true",
        ORBIT_ERP_WORKFLOW_DESIGNER: "true",
        ORBIT_ERP_DOCUMENT_OUTPUT: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      fixture = await shippingFixture();
      app = await buildServer();
      for (const [index, actor] of ["owner", "editor", "outsider"].entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.170.${20 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode, response.body).toBe(200);
        const cookie = response.headers["set-cookie"];
        sessions.set(
          actor,
          (Array.isArray(cookie) ? cookie : [cookie])
            .map((v) => v!.split(";")[0])
            .join("; "),
        );
      }
    });

    afterAll(async () => {
      await app?.close();
      if (fixture) {
        await authDb.workspace.deleteMany({
          where: { id: fixture.workspaceId },
        });
        await authDb.user.deleteMany({
          where: {
            id: { in: Object.values(fixture.people).map(({ id }) => id) },
          },
        });
      }
      vi.unstubAllEnvs();
    });

    function request(
      method: Method,
      path: string,
      payload?: object,
      actor = "owner",
    ) {
      return app.inject({
        method,
        url: `/api/projects/${fixture.projectId}/erp${path}`,
        payload,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: sessions.get(actor)!,
        },
      });
    }

    async function okay(response: ReturnType<typeof request>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    it("protects the document output queue, PDF and configuration across roles", async () => {
      const uri = "/document-output";
      const missing = randomUUID();
      await okay(request("GET", uri + "/jobs", undefined, "editor"));
      for (const resource of [
        "/jobs",
        `/jobs/${missing}/pdf`,
        "/rules",
        "/routes",
      ]) {
        expect(
          (await request("GET", uri + resource, undefined, "outsider"))
            .statusCode,
        ).toBe(404);
      }
      expect(
        (
          await request(
            "POST",
            uri + "/jobs/" + missing + "/claim",
            {},
            "outsider",
          )
        ).statusCode,
      ).toBe(404);
      expect(
        (await request("GET", uri + "/routes", undefined, "editor")).statusCode,
      ).toBe(403);
      expect(
        (await request("GET", uri + "/rules", undefined, "editor")).statusCode,
      ).toBe(403);
      expect(
        (await request("GET", uri + `/jobs?jobId=${missing}`)).statusCode,
      ).toBe(404);
    });

    const config = (
      steps: ErpWorkflowLinearConfig["steps"],
      options: Partial<ErpWorkflowLinearConfig> = {},
    ): ErpWorkflowLinearConfig => ({
      trigger: "manual",
      priority: 0,
      allowAutomaticBooking: false,
      conditions: {},
      steps,
      ...options,
    });

    async function define(name: string, input: ErpWorkflowConfig) {
      const draft = erpWorkflowDefinitionView.parse(
        await okay(request("POST", "/workflows", { name, config: input })),
      );
      return erpWorkflowDefinitionView.parse(
        await okay(
          request("POST", `/workflows/${draft.id}/publish`, {
            expectedVersion: draft.version,
          }),
        ),
      );
    }

    function order() {
      return fixture.run(async (tx, scope) => {
        const offer = await createOffer(tx, scope, {
          ...fixture.offerInput,
          externalKey: randomUUID(),
        });
        await acceptOffer(tx, scope, offer.id);
        return createOrder(tx, scope, offer.id);
      });
    }

    function processEvent(
      id: string,
      type = erpEvents.order_released as string,
    ) {
      return fixture.run(async (tx, s) => {
        const event = await tx.domainEvent.findFirstOrThrow({
          where: { projectId: s.projectId, type, subjectId: id },
          orderBy: { createdAt: "desc" },
        });
        await erpWorkflowSubscriber.handler(
          tx,
          { ...s, userId: "worker", role: "owner" },
          eventView(event),
        );
      });
    }

    const runJob = (id: string) => runErpWorkflowStep(fixture, id);

    function run(id: string) {
      return okay(request("GET", `/workflow-runs/${id}`)).then((result) =>
        erpWorkflowRunDetail.parse(result),
      );
    }

    it("gates settings and tenant access and keeps simulation read-only", async () => {
      const orderId = (await order()).id;
      const input = config([
        { action: "review_order" },
        { action: "book_delivery" },
      ]);
      expect(
        (
          await request(
            "POST",
            "/workflows",
            { name: "Restricted", config: input },
            "editor",
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (await request("GET", "/workflow-runs", undefined, "outsider"))
          .statusCode,
      ).toBe(404);
      const outcome = erpWorkflowSimulationView.parse(
        await okay(
          request("POST", "/workflows/simulate", { config: input, orderId }),
        ),
      );
      expect(outcome).toMatchObject({
        matches: true,
        steps: [{ state: "ready" }, { state: "waiting" }],
      });
      await fixture.run(async (tx, s) => {
        expect(
          await tx.financeDelivery.count({
            where: { projectId: s.projectId, orderId },
          }),
        ).toBe(0);
        expect(
          await tx.erpWorkflowRun.count({ where: { projectId: s.projectId } }),
        ).toBe(0);
      });
      vi.stubEnv("ORBIT_ERP_WORKFLOWS", "false");
      try {
        expect((await request("GET", "/workflows")).statusCode).toBe(404);
      } finally {
        vi.stubEnv("ORBIT_ERP_WORKFLOWS", "true");
      }
    });

    function guidedConfig(
      ...nodes: ErpWorkflowGuidedConfig["nodes"]
    ): ErpWorkflowGuidedConfig {
      return {
        format: "guided",
        trigger: "manual",
        priority: 0,
        allowAutomaticBooking: false,
        conditions: {},
        nodes,
      };
    }

    it("simulates, starts and displays the same branch against its published version", async () => {
      const orderId = (await order()).id;
      const selected = randomUUID();
      const alternative = randomUUID();
      const decision = randomUUID();
      const guided = guidedConfig({
        id: decision,
        kind: "branch",
        condition: { field: "salesChannel", operator: "is", value: "orbit" },
        yes: [
          { id: selected, kind: "action", step: { action: "review_order" } },
        ],
        no: [
          {
            id: alternative,
            kind: "action",
            step: { action: "book_delivery" },
          },
        ],
      });
      const outcome = erpWorkflowSimulationView.parse(
        await okay(
          request("POST", "/workflows/simulate", { config: guided, orderId }),
        ),
      );
      expect(outcome).toMatchObject({
        matches: true,
        steps: [{ nodeId: selected, action: "review_order" }],
        guided: {
          nodeIds: [decision, selected],
          decisions: [{ branch: "yes", value: "orbit" }],
        },
      });
      const definition = await define("Guided revision", guided);
      const input = {
        definitionId: definition.id,
        requestId: randomUUID(),
        orderIds: [orderId, randomUUID()],
      };
      const result = erpWorkflowStartView.parse(
        await okay(request("POST", "/workflow-runs", input, "editor")),
      );
      const runId = result.items[0]?.runId!;
      expect(runId).toBeTruthy();
      expect(result.items[1]).toMatchObject({
        runId: null,
        errorCode: "NOT_FOUND",
      });
      expect(
        await okay(request("POST", "/workflow-runs", input, "editor")),
      ).toEqual(result);
      const changed = await okay(
        request("PATCH", `/workflows/${definition.id}`, {
          name: definition.name,
          expectedVersion: definition.version,
          config: {
            ...guided,
            nodes: [
              {
                ...guided.nodes[0],
                condition: {
                  field: "salesChannel",
                  operator: "is",
                  value: "shop",
                },
              },
            ],
          },
        }),
      );
      await okay(
        request("POST", `/workflows/${definition.id}/publish`, {
          expectedVersion: changed.version,
        }),
      );
      const entry = await run(runId);
      expect(entry).toMatchObject({
        versionId: definition.activeVersionId,
        mode: "batch",
        guided: { ...outcome.guided, config: guided },
        steps: [{ nodeId: selected, action: "review_order" }],
      });
      if (entry.state === "queued") await runJob(runId);
      expect(await run(runId)).toMatchObject({
        guided: { nodeIds: [decision, selected] },
      });
    });

    it("holds for a missing fact before side effects and exposes the hold on the pinned version", async () => {
      const orderId = (await order()).id;
      const branchId = randomUUID();
      const guided = guidedConfig(
        { id: randomUUID(), kind: "action", step: { action: "review_order" } },
        {
          id: branchId,
          kind: "branch",
          condition: {
            field: "shippingMethod",
            operator: "is_not",
            value: randomUUID(),
          },
          yes: [],
          no: [],
        },
      );
      const simulation = erpWorkflowSimulationView.parse(
        await okay(
          request("POST", "/workflows/simulate", { config: guided, orderId }),
        ),
      );
      expect(simulation).toMatchObject({
        steps: [],
        guided: {
          blockedNodeId: branchId,
          decisions: [{ branch: "unknown", value: null }],
        },
      });
      const definition = await define("Unknown shipping method", guided);
      const started = erpWorkflowStartView.parse(
        await okay(
          request("POST", "/workflow-runs", {
            definitionId: definition.id,
            requestId: randomUUID(),
            orderIds: [orderId],
          }),
        ),
      );
      const runId = started.items[0]?.runId!;
      const held = await run(runId);
      expect(held).toMatchObject({
        state: "waiting",
        errorCode: "ERP_WORKFLOW_BRANCH_FACT_REQUIRED",
        versionId: definition.activeVersionId,
        steps: [],
        guided: { ...simulation.guided, config: guided },
      });
      await okay(
        request("POST", `/workflow-runs/${runId}/resume`, {
          expectedRevision: held.revision,
        }),
      );
      expect(await run(runId)).toMatchObject({
        state: "waiting",
        guided: { blockedNodeId: branchId },
        steps: [],
      });
      await fixture.run(async (tx, s) => {
        expect(
          await tx.financeDelivery.count({
            where: { projectId: s.projectId, orderId },
          }),
        ).toBe(0);
        const row = await tx.erpWorkflowRun.findUniqueOrThrow({
          where: { id: runId },
        });
        expect(row.jobId).toBeNull();
      });
    });

    it("pins a previously missing payment comparison once and survives later order changes", async () => {
      const firstMethod = randomUUID();
      const secondMethod = randomUUID();
      const selected = randomUUID();
      const skipped = randomUUID();
      const branchId = randomUUID();
      const draft = await fixture.run(async (tx, s) => {
        const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
        const company = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
        });
        const customer = await tx.salesCustomerProfile.create({
          data: {
            ...tenant,
            id: randomUUID(),
            partnerId: company.counterpartyId!,
            number: 640,
          },
        });
        await tx.financePaymentCondition.createMany({
          data: [firstMethod, secondMethod].map((id, index) => ({
            ...tenant,
            id,
            kind: "method",
            code: `GUIDED-PAY-${index}`,
            name: `Synthetic payment ${index}`,
          })),
        });
        return createOrderDraft(tx, s, {
          id: randomUUID(),
          customerId: customer.id,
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
              itemId: fixture.itemId,
              description: "Synthetic order item",
              unit: "piece",
              quantity: 1,
              unitNet: "30.00",
              taxBasisPoints: 1900,
            },
          ],
        });
      });
      const config = guidedConfig({
        id: branchId,
        kind: "branch",
        condition: {
          field: "paymentMethod",
          operator: "is",
          value: firstMethod,
        },
        yes: [
          { id: selected, kind: "action", step: { action: "review_order" } },
        ],
        no: [
          { id: skipped, kind: "action", step: { action: "book_delivery" } },
        ],
      });
      const definition = await define("Resolve payment hold", config);
      const started = erpWorkflowStartView.parse(
        await okay(
          request("POST", "/workflow-runs", {
            definitionId: definition.id,
            requestId: randomUUID(),
            orderIds: [draft.id],
          }),
        ),
      );
      const id = started.items[0]?.runId!;
      const held = await run(id);
      expect(held).toMatchObject({
        state: "waiting",
        guided: { blockedNodeId: branchId },
        steps: [],
      });
      const updated = await fixture.run((tx, s) =>
        patchOrderDraft(tx, s, draft.id, {
          expectedVersion: draft.version,
          terms: { paymentMethodId: firstMethod },
        }),
      );
      await okay(
        request("POST", `/workflow-runs/${id}/resume`, {
          expectedRevision: held.revision,
        }),
      );
      const pinned = await run(id);
      expect(pinned).toMatchObject({
        versionId: definition.activeVersionId,
        guided: {
          blockedNodeId: null,
          nodeIds: [branchId, selected],
          decisions: [
            { field: "paymentMethod", branch: "yes", value: firstMethod },
          ],
        },
        steps: [{ nodeId: selected, action: "review_order" }],
      });
      await fixture.run((tx, s) =>
        patchOrderDraft(tx, s, draft.id, {
          expectedVersion: updated.version,
          terms: { paymentMethodId: secondMethod },
        }),
      );
      const newSimulation = erpWorkflowSimulationView.parse(
        await okay(
          request("POST", "/workflows/simulate", { config, orderId: draft.id }),
        ),
      );
      expect(newSimulation.guided).toMatchObject({
        nodeIds: [branchId, skipped],
        decisions: [{ branch: "no", value: secondMethod }],
      });
      await runJob(id);
      expect(await run(id)).toMatchObject({
        guided: pinned.guided,
        steps: [{ nodeId: selected, action: "review_order", attempt: 1 }],
      });
    });

    it("rejects invalid publication and keeps WF.06 available with the designer switched off", async () => {
      const guided = guidedConfig(
        {
          id: randomUUID(),
          kind: "branch",
          condition: { field: "salesChannel", operator: "is", value: "shop" },
          yes: [
            {
              id: randomUUID(),
              kind: "action",
              step: { action: "book_delivery" },
            },
          ],
          no: [],
        },
        { id: randomUUID(), kind: "action", step: { action: "draft_invoice" } },
      );
      const blocked = await request("POST", "/workflows", {
        name: "Missing branch prerequisite",
        config: guided,
      });
      if (blocked.statusCode === 200) {
        const draft = erpWorkflowDefinitionView.parse(blocked.json());
        const publication = await request(
          "POST",
          `/workflows/${draft.id}/publish`,
          {
            expectedVersion: draft.version,
          },
        );
        expect(publication.statusCode, publication.body).toBeGreaterThanOrEqual(
          400,
        );
        expect(publication.statusCode, publication.body).toBeLessThan(500);
      } else {
        expect(blocked.statusCode, blocked.body).toBeGreaterThanOrEqual(400);
        expect(blocked.statusCode, blocked.body).toBeLessThan(500);
      }
      const catalog = await request("GET", "/workflows/catalog");
      expect(catalog.statusCode, catalog.body).toBe(200);
      expect(catalog.json()).toMatchObject({
        shippingMethods: expect.any(Array),
        paymentMethods: expect.any(Array),
      });
      expect(
        (await request("GET", "/workflows/catalog", undefined, "editor"))
          .statusCode,
      ).toBe(403);
      expect(
        (await request("GET", "/workflows/catalog", undefined, "outsider"))
          .statusCode,
      ).toBe(404);
      vi.stubEnv("ORBIT_ERP_WORKFLOW_DESIGNER", "false");
      try {
        expect((await request("GET", "/workflows/catalog")).statusCode).toBe(
          404,
        );
        expect(
          (
            await request("POST", "/workflows", {
              name: "Disabled",
              config: guided,
            })
          ).statusCode,
        ).toBe(404);
        await define(
          "Linear with designer disabled",
          config([{ action: "review_order" }]),
        );
      } finally {
        vi.stubEnv("ORBIT_ERP_WORKFLOW_DESIGNER", "true");
      }
    });

    it("simulates prerequisites supplied by earlier actions without booking a delivery", async () => {
      const orderId = (await order()).id;
      const booking = randomUUID();
      const printing = randomUUID();
      const guided = guidedConfig(
        { id: booking, kind: "action", step: { action: "book_delivery" } },
        { id: printing, kind: "action", step: { action: "print_delivery" } },
      );
      const result = erpWorkflowSimulationView.parse(
        await okay(
          request("POST", "/workflows/simulate", { config: guided, orderId }),
        ),
      );
      expect(result.steps[1]).toMatchObject({
        action: "print_delivery",
        nodeId: printing,
        state: "waiting",
        errorCode: "ERP_WORKFLOW_DELIVERY_REQUIRED",
        plannedPrerequisiteNodeId: booking,
      });
      await fixture.run(async (tx, s) => {
        expect(
          await tx.financeDelivery.count({
            where: { projectId: s.projectId, orderId },
          }),
        ).toBe(0);
        expect(
          await tx.erpWorkflowRun.count({
            where: {
              projectId: s.projectId,
              refs: { path: ["orderId"], equals: orderId },
            },
          }),
        ).toBe(0);
      });
    });

    it("starts a guided event once, using the existing trigger and execution worker", async () => {
      const review = randomUUID();
      const fallback = randomUUID();
      const condition = randomUUID();
      const guided = {
        ...guidedConfig({
          id: condition,
          kind: "branch",
          condition: { field: "salesChannel", operator: "is", value: "orbit" },
          yes: [
            { id: review, kind: "action", step: { action: "review_order" } },
          ],
          no: [
            { id: fallback, kind: "action", step: { action: "book_delivery" } },
          ],
        }),
        trigger: "order_released" as const,
        priority: 200,
      };
      const definition = await define("Guided event start", guided);
      try {
        const orderId = (await order()).id;
        await processEvent(orderId);
        await processEvent(orderId);
        const listing = erpWorkflowRunList.parse(
          await okay(request("GET", `/workflow-runs?orderId=${orderId}`)),
        );
        expect(listing.items).toMatchObject([
          {
            definitionId: definition.id,
            versionId: definition.activeVersionId,
            mode: "event",
          },
        ]);
        const id = listing.items[0]!.id;
        await runJob(id);
        expect(await run(id)).toMatchObject({
          guided: { nodeIds: [condition, review] },
          steps: [{ nodeId: review, action: "review_order", attempt: 1 }],
        });
      } finally {
        await okay(
          request("POST", `/workflows/${definition.id}/pause`, {
            expectedVersion: definition.version,
          }),
        );
      }
    });

    it("pins versions, starts a batch idempotently and resumes the blocked step with a new lease", async () => {
      const orderId = (await order()).id;
      const absent = randomUUID();
      const definition = await define(
        "Pinned batch",
        config([{ action: "review_order" }, { action: "book_delivery" }]),
      );
      const input = {
        definitionId: definition.id,
        requestId: randomUUID(),
        orderIds: [orderId, absent],
      };
      const { requestId: _requestId, ...selection } = input;
      expect(await okay(request("POST", "/workflow-runs/preview", selection, "editor"))).toEqual({
        versionId: definition.activeVersionId,
        items: [{ orderId, errorCode: null }, { orderId: absent, errorCode: "NOT_FOUND" }],
      });
      const result = erpWorkflowStartView.parse(
        await okay(request("POST", "/workflow-runs", input, "editor")),
      );
      const id = result.items[0]?.runId!;
      expect(result.items).toMatchObject([
        { runId: expect.any(String) },
        { errorCode: "NOT_FOUND" },
      ]);
      expect(
        await okay(request("POST", "/workflow-runs", input, "editor")),
      ).toEqual(result);
      expect(
        (
          await request(
            "POST",
            "/workflow-runs",
            { ...input, orderIds: [orderId] },
            "editor",
          )
        ).statusCode,
      ).toBe(409);
      const changed = erpWorkflowDefinitionView.parse(
        await okay(
          request("PATCH", `/workflows/${definition.id}`, {
            name: definition.name,
            config: config([{ action: "review_order" }]),
            expectedVersion: definition.version,
          }),
        ),
      );
      await okay(
        request("POST", `/workflows/${definition.id}/publish`, {
          expectedVersion: changed.version,
        }),
      );
      expect(await okay(request("POST", "/workflow-runs", {
        ...input, requestId: randomUUID(), expectedVersionId: definition.activeVersionId,
      }, "editor"))).toEqual({ items: [
        { orderId, runId: null, errorCode: "ERP_WORKFLOW_START_VERSION_CHANGED" },
        { orderId: absent, runId: null, errorCode: "ERP_WORKFLOW_START_VERSION_CHANGED" },
      ] });
      const firstJob = await runJob(id);
      await erpWorkflowJob.handler(firstJob);
      await runJob(id);
      const blocked = await run(id);
      expect(blocked).toMatchObject({
        versionId: definition.activeVersionId,
        state: "failed",
        cursor: 1,
        mode: "batch",
        steps: [
          { state: "succeeded", attempt: 1 },
          { state: "failed", attempt: 1 },
        ],
      });
      expect(
        (
          await request("POST", `/workflow-runs/${id}/resume`, {
            expectedRevision: blocked.revision - 1,
          })
        ).statusCode,
      ).toBe(409);
      await okay(
        request("POST", `/workflow-runs/${id}/resume`, {
          expectedRevision: blocked.revision,
        }),
      );
      await runJob(id);
      expect((await run(id)).steps).toMatchObject([
        { attempt: 1 },
        { attempt: 2 },
      ]);
      await fixture.run(async (tx, s) => {
        expect(
          await tx.financeDelivery.count({
            where: { projectId: s.projectId, orderId },
          }),
        ).toBe(0);
      });
    });

    it("records priority ties once, then starts the highest eligible rule for a new event", async () => {
      await define(
        "Low priority",
        config([{ action: "review_order" }], {
          trigger: "order_released",
          priority: 10,
        }),
      );
      const topConfig = config([{ action: "book_delivery" }], {
        trigger: "order_released",
        priority: 20,
      });
      const first = await define("First priority", topConfig);
      const second = await define("Second priority", topConfig);
      const one = await order();
      await processEvent(one.id);
      await processEvent(one.id);
      const tied = erpWorkflowRunList.parse(
        await okay(request("GET", `/workflow-runs?orderId=${one.id}`)),
      );
      expect(tied.items).toEqual([]);
      expect(tied.conflicts).toMatchObject([
        {
          candidateVersionIds: [
            first.activeVersionId,
            second.activeVersionId,
          ].sort(),
        },
      ]);
      await okay(
        request("POST", `/workflows/${second.id}/pause`, {
          expectedVersion: second.version,
        }),
      );
      const two = await order();
      await processEvent(two.id);
      await processEvent(two.id);
      const launched = erpWorkflowRunList.parse(
        await okay(request("GET", `/workflow-runs?orderId=${two.id}`)),
      );
      expect(launched.items).toMatchObject([
        { definitionId: first.id, mode: "event" },
      ]);
      expect(launched.items).toHaveLength(1);
      const id = launched.items[0]!.id;
      await runJob(id);
      expect(await run(id)).toMatchObject({
        state: "waiting",
        errorCode: "ERP_WORKFLOW_AUTOMATIC_BOOKING_DISABLED",
      });
    });
    it("preserves an automatic start that overlaps an unfinished run", async () => {
      const manual = await define(
        "Existing manual booking",
        config([{ action: "book_delivery" }]),
      );
      const automatic = await define(
        "Automatic booking on create",
        config([{ action: "book_delivery" }], { trigger: "order_created" }),
      );
      const sale = await order();
      const started = erpWorkflowStartView.parse(
        await okay(
          request("POST", "/workflow-runs", {
            definitionId: manual.id,
            requestId: randomUUID(),
            orderIds: [sale.id],
          }),
        ),
      );
      const ongoing = started.items[0]!.runId!;
      await processEvent(sale.id, erpEvents.order_created);
      await processEvent(sale.id, erpEvents.order_created);
      const list = erpWorkflowRunList.parse(
        await okay(request("GET", `/workflow-runs?orderId=${sale.id}`)),
      );
      expect(list.items).toHaveLength(2);
      const waiting = list.items.find(
        ({ definitionId }) => definitionId === automatic.id,
      )!;
      expect(waiting).toMatchObject({
        state: "waiting",
        errorCode: "ERP_WORKFLOW_SUBJECT_BUSY",
        refs: { blockingRunId: ongoing },
      });
      await runJob(ongoing);
      const prior = await run(ongoing);
      expect(prior.state).toBe("failed");
      await okay(
        request("POST", `/workflow-runs/${ongoing}/cancel`, {
          expectedRevision: prior.revision,
        }),
      );
      await okay(
        request("POST", `/workflow-runs/${waiting.id}/resume`, {
          expectedRevision: waiting.revision,
        }),
      );
      await runJob(waiting.id);
      expect(await run(waiting.id)).toMatchObject({
        errorCode: "ERP_WORKFLOW_AUTOMATIC_BOOKING_DISABLED",
      });
    });

    it("books exactly one native stock movement per confirmed partial and remaining delivery", async () => {
      const definition = await define(
        "Confirmed pick",
        config([{ action: "book_delivery" }], {
          trigger: "order_ready",
          allowAutomaticBooking: true,
          conditions: { ready: true },
        }),
      );
      const { methodId, customerId, itemId } = await fixture.run(
        async (tx, s) => {
          const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
          const company = await tx.crmCompany.findFirstOrThrow({
            where: { ...tenant, id: fixture.companies.customerA!.id },
          });
          const { id: customerId } = await tx.salesCustomerProfile.upsert({
            where: {
              projectId_partnerId: {
                projectId: s.projectId,
                partnerId: company.counterpartyId!,
              },
            },
            create: {
              ...tenant,
              id: randomUUID(),
              partnerId: company.counterpartyId!,
              number: 913,
            },
            update: {},
          });
          const { id: senderProfileId } =
            await tx.logisticsSenderProfile.create({
              data: {
                ...tenant,
                id: randomUUID(),
                code: "WF06-SENDER",
                name: "Synthetic dispatch",
                address: {
                  name: "Synthetic dispatch",
                  street: "1 Test Lane",
                  postalCode: "10115",
                  city: "Berlin",
                  country: "DE",
                },
              },
            });
          const carrier = await tx.logisticsCarrier.create({
            data: {
              ...tenant,
              id: randomUUID(),
              code: "WF06-CARRIER",
              name: "Synthetic carrier",
            },
          });
          const account = await tx.logisticsCarrierAccount.create({
            data: {
              ...tenant,
              id: randomUUID(),
              code: "WF06-ACCOUNT",
              name: "Synthetic manual account",
              carrierId: carrier.id,
              environment: "manual",
              productCodes: ["standard"],
              capabilities: {
                tracking: false,
                pdfLabel: false,
                insurance: false,
              },
            },
          });
          const { id: methodId } = await tx.logisticsShippingMethod.create({
            data: {
              ...tenant,
              id: randomUUID(),
              code: "WF06-STANDARD",
              name: "Synthetic standard",
              type: "standard",
              senderProfileId,
              accountId: account.id,
              productCode: "standard",
            },
          });
          const { id: itemId } = await createStockItem(tx, s, {
            sku: "WF06-PARTIAL",
            variant: "Synthetic stock",
            unit: "piece",
            location: "Test warehouse",
          });
          await moveStock(tx, s, itemId, {
            kind: "receipt",
            externalKey: randomUUID(),
            delta: 6,
            reason: "Synthetic partial quantity",
          });
          return { methodId, customerId, itemId };
        },
      );
      const salesRequest = (
        method: Method | "PUT",
        path: string,
        payload?: object,
      ) =>
        app.inject({
          method,
          url: `/api/projects/${fixture.projectId}/finance/sales${path}`,
          payload,
          headers: {
            origin: process.env.APP_ORIGIN!,
            cookie: sessions.get("owner")!,
          },
        });
      vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "false");
      const { id: orderId } = await okay(
        salesRequest("POST", "/order-drafts/save-and-release", {
          requestId: randomUUID(),
          draft: {
            id: randomUUID(),
            customerId,
            currency: "EUR",
            address: {
              street: "Test Lane",
              houseNumber: "16a",
              postalCode: "10115",
              city: "Berlin",
              countryCode: "DE",
            },
            terms: { shippingAddress: "billing", shippingMethodId: methodId },
            lines: [
              {
                id: randomUUID(),
                description: "Synthetic stock position",
                itemId,
                quantity: 10,
                unit: "piece",
                unitNet: "30.00",
                taxBasisPoints: 1900,
              },
            ],
          },
        }),
      );
      vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "true");
      const readinessPath = `/orders/${orderId}/shipping-readiness`;
      await okay(
        salesRequest("PUT", readinessPath + "/policy", {
          expectedPolicyVersion: 0,
          partialDeliveryAllowed: true,
        }),
      );
      const ready = await okay(salesRequest("GET", readinessPath));
      expect(ready).toMatchObject({ state: "ready" });
      const { lineId } = ready.lines[0];
      const previewDispatchBatch = () => okay(salesRequest("POST", "/delivery-batches", {
        id: randomUUID(), dispatch: true, orderIds: [orderId, randomUUID()],
      }));
      expect(await previewDispatchBatch()).toMatchObject({
        entries: [{ orderId, code: "ERP_WORKFLOW_CONFIRMED_PICK_REQUIRED" }, { status: "skipped" }],
      });
      const poll = () =>
        erpWorkflowPeriodic.run({
          ...fixture.scope(),
          userId: "worker",
          role: "owner",
        });
      const orderRuns = async () =>
        erpWorkflowRunList.parse(
          await okay(request("GET", `/workflow-runs?orderId=${orderId}`)),
        ).items;
      expect(await poll()).toMatchObject({ wakeAt: expect.any(Date) });
      await fixture.run(async (tx, s) => {
        const version = await tx.erpWorkflowVersion.findFirstOrThrow({
          where: { projectId: s.projectId, id: definition.activeVersionId! },
        });
        const order = await tx.financeSaleOrder.findFirstOrThrow({
          where: { projectId: s.projectId, id: orderId },
        });
        expect({
          status: order.status,
          direct: order.directFulfillment,
          immediate: order.immediateSale,
        }).toEqual({ status: "open", direct: false, immediate: false });
        expect(order.releasedAt!.valueOf()).toBeGreaterThanOrEqual(
          version.createdAt.valueOf(),
        );
        expect(
          await tx.erpWorkflowReadiness.findFirst({
            where: { projectId: s.projectId, orderId },
          }),
        ).toMatchObject({ epoch: 1, ready: true });
      });
      await processEvent(orderId, erpEvents.order_ready);
      const [first] = await orderRuns();
      expect(first?.trigger).toBe("order_ready");
      await runJob(first!.id);
      const pending = await run(first!.id);
      expect(pending).toMatchObject({
        state: "waiting",
        errorCode: "ERP_WORKFLOW_CONFIRMED_PICK_REQUIRED",
      });
      await okay(
        salesRequest("POST", readinessPath + "/confirm-pick", {
          requestId: randomUUID(),
          readinessToken: ready.readinessToken,
        }),
      );
      expect(await previewDispatchBatch()).toMatchObject({
        entries: [{ orderId, status: "ready", preview: { lines: [{ quantity: 6 }] } }, { status: "skipped" }],
      });
      await processEvent(orderId, ERP_WORKFLOW_PREREQUISITE);
      const resumed = await run(first!.id);
      expect(resumed).toMatchObject({ state: "queued", revision: pending.revision + 1 });
      await processEvent(orderId, ERP_WORKFLOW_PREREQUISITE);
      expect((await run(first!.id)).revision).toBe(resumed.revision);
      const firstJob = await runJob(first!.id);
      await erpWorkflowJob.handler(firstJob);
      expect(await run(first!.id)).toMatchObject({
        state: "succeeded",
        refs: { deliveryId: expect.any(String) },
      });
      await fixture.run(async (tx, s) => {
        await moveStock(tx, s, itemId, {
          kind: "receipt",
          externalKey: randomUUID(),
          delta: 4,
          reason: "Synthetic remaining quantity",
        });
        await reserve(tx, s, orderId, {
          externalKey: randomUUID(),
          lines: [{ lineId, quantity: 4 }],
        });
        await tx.erpWorkflowReadiness.update({
          where: { projectId_orderId: { projectId: s.projectId, orderId } },
          data: { nextCheckAt: new Date(0) },
        });
      });
      const rest = await okay(salesRequest("GET", readinessPath));
      await okay(
        salesRequest("POST", readinessPath + "/confirm-pick", {
          requestId: randomUUID(),
          readinessToken: rest.readinessToken,
        }),
      );
      await poll();
      await processEvent(orderId, erpEvents.order_ready);
      const runs = await orderRuns();
      expect(runs).toHaveLength(2);
      const second = runs.find(({ id }) => id !== first!.id)!;
      await runJob(second.id);
      expect(await run(second.id)).toMatchObject({
        state: "succeeded",
        refs: { deliveryId: expect.any(String) },
      });
      await fixture.run(async (tx, s) => {
        const booked = await tx.financeDelivery.findMany({
          where: { projectId: s.projectId, orderId },
          orderBy: { createdAt: "asc" },
          select: { lines: true },
        });
        expect(booked).toMatchObject([
          { lines: [{ lineId, quantity: 6 }] },
          { lines: [{ lineId, quantity: 4 }] },
        ]);
        const stock = await tx.financeStockItem.findFirstOrThrow({
          where: { projectId: s.projectId, id: itemId },
        });
        expect(stock).toMatchObject({ reserved: 0, onHand: 0 });
        const stockOut = await tx.financeStockMovement.findMany({
          where: { projectId: s.projectId, itemId, delta: { lt: 0 } },
          orderBy: { createdAt: "asc" },
          select: { delta: true },
        });
        expect(stockOut).toEqual([{ delta: -6 }, { delta: -4 }]);
      });
    });
  },
);
