import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  erpWorkflowDefinitionView,
  erpWorkflowRunDetail,
  erpWorkflowRunList,
  erpWorkflowSimulationView,
  erpWorkflowStartView,
  type ErpWorkflowConfig,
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
import { erpEvents } from "../src/platform/events/erp-workflow-events.ts";
import { eventView } from "../src/platform/events/events.ts";
import { buildServer } from "../src/server.ts";
import { data } from "../src/platform/shared.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08-WF.06 ERP workflow runtime",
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

    const config = (
      steps: ErpWorkflowConfig["steps"],
      options: Partial<ErpWorkflowConfig> = {},
    ): ErpWorkflowConfig => ({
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

    async function runJob(id: string) {
      const context = await fixture.run(async (tx, s) => {
        const row = await tx.erpWorkflowRun.findFirstOrThrow({
          where: { projectId: s.projectId, id },
        });
        const job = await tx.entity.findFirstOrThrow({
          where: { projectId: s.projectId, id: row.jobId!, kind: "jobs" },
        });
        const claimed = {
          ...data(job),
          status: "running",
          worker: "test-wf06",
          attempts: 1,
          leaseUntil: new Date(Date.now() + 120_000).toISOString(),
        };
        await tx.entity.update({
          where: { id: job.id },
          data: { data: claimed },
        });
        return {
          scope: { ...s, userId: "worker", role: "owner" as const },
          job: claimed,
          jobId: job.id,
          executionMode: "test" as const,
        };
      });
      await erpWorkflowJob.handler(context);
      return context;
    }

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
      await okay(
        request("POST", `/workflow-runs/${first!.id}/resume`, {
          expectedRevision: pending.revision,
        }),
      );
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
