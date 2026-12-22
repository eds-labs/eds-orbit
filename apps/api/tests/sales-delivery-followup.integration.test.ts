import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  salesDeliveryBookingView,
  salesDeliveryPreviewView,
} from "../../../packages/schemas/src/sales-delivery-assistant.ts";
import {
  salesOrderDraftView,
  type SalesOrderDraftInput,
} from "../../../packages/schemas/src/sales-order-draft.ts";
import { salesOrderReleasePreviewView } from "../../../packages/schemas/src/sales-order-release.ts";
import { salesRecordView } from "../../../packages/schemas/src/sales-record.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import { acceptOffer, createOffer } from "../src/modules/sales/service.ts";
import { jobModuleDecision } from "../src/platform/jobs/module-access.ts";
import {
  registeredJobOwner,
  registeredJobs,
} from "../src/platform/modules/contributions.ts";
import { buildServer } from "../src/server.ts";
import { data, update } from "../src/shared.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const queue = "sales_delivery_followup";
const releaseEvent = "sales.order.released_for_delivery.v1";
const actors = ["owner", "editor", "viewer", "outsider"] as const;
type Actor = (typeof actors)[number];

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.35 Sales delivery follow-up rule",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let customerId: string;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_SALES: "true",
        ORBIT_SALES_DELIVERY_FOLLOWUP: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      })) {
        vi.stubEnv(key, value);
      }
      app = await buildServer();
      fixture = await shippingFixture();
      customerId = await fixture.run(async (tx, scope) => {
        const { counterpartyId } = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
        });
        return (
          await tx.salesCustomerProfile.create({
            data: {
              id: randomUUID(),
              workspaceId: scope.workspaceId,
              projectId: scope.projectId,
              partnerId: counterpartyId!,
              number: 935,
              defaultBusinessType: "B2B",
            },
          })
        ).id;
      });
      for (const [index, actor] of actors.entries()) {
        const { email, password } = fixture.people[actor]!;
        const result = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${151 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(result.statusCode).toBe(200);
        const headers = result.headers["set-cookie"];
        cookies.set(
          actor,
          (Array.isArray(headers) ? headers : [headers])
            .map((value) => value!.split(";")[0])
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

    function call(
      method: "GET" | "POST" | "PUT",
      path: string,
      payload?: object,
      actor: Actor = "editor",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance/sales${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload,
      });
    }

    async function okay(response: ReturnType<typeof call>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function denied(
      response: ReturnType<typeof call>,
      status: number,
      code?: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
    }

    const orderPath = (orderId: string) => `/orders/${orderId}`;

    async function record(orderId: string, actor: Actor = "editor") {
      return salesRecordView.parse(
        await okay(call("GET", `/records/order/${orderId}`, undefined, actor)),
      );
    }

    async function followup(orderId: string) {
      const result = (await record(orderId)).deliveryFollowup;
      expect(result).toBeDefined();
      return result!;
    }

    async function receive(itemId: string, delta: number) {
      await fixture.run((tx, s) =>
        moveStock(tx, s, itemId, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta,
          reason: "Synthetic follow-up stock receipt",
        }),
      );
    }

    async function stock(onHand = 5) {
      const item = await fixture.run((tx, s) =>
        createStockItem(tx, s, {
          sku: `AP08-35-${randomUUID()}`,
          variant: "Synthetic follow-up goods",
          unit: "piece",
          location: "AP08.35",
        }),
      );
      if (onHand > 0) await receive(item.id, onHand);
      return item.id;
    }

    async function draft(
      itemId?: string,
      kind: SalesOrderDraftInput["processProfileKind"] = "b2b",
    ) {
      return salesOrderDraftView.parse(
        await okay(
          call("POST", "/order-drafts", {
            id: randomUUID(),
            customerId,
            processProfileKind: kind,
            currency: "EUR",
            address: {
              street: "1 Synthetic Street",
              postalCode: "10115",
              city: "Berlin",
              countryCode: "DE",
            },
            lines: [
              {
                id: randomUUID(),
                description: itemId ? "Synthetic device" : "Synthetic service",
                quantity: 2,
                unit: itemId ? "piece" : "hour",
                unitNet: "500.00",
                taxBasisPoints: 1900,
                ...(itemId && { itemId }),
              },
            ],
          } satisfies SalesOrderDraftInput),
        ),
      );
    }

    async function release(orderId: string) {
      const path = orderPath(orderId);
      const review = salesOrderReleasePreviewView.parse(
        await okay(call("GET", `${path}/release-preview`)),
      );
      const command = {
        expectedVersion: review.expectedVersion,
        approvalHash: review.approvalHash,
        confirmed: true,
      };
      return {
        result: await okay(call("POST", `${path}/release`, command)),
        command,
      };
    }

    async function fromOffer(
      itemId: string,
      kind: "delivery" | "pickup" = "delivery",
    ) {
      const offer = await fixture.run(async (tx, s) => {
        const input = fixture.offerInput;
        const result = await createOffer(tx, s, {
          ...input,
          externalKey: randomUUID(),
          snapshot: {
            ...input.snapshot,
            destination: { kind, country: "DE" },
            lines: [{ ...input.snapshot.lines[0]!, itemId }],
          },
        });
        await acceptOffer(tx, s, result.id);
        return result;
      }, "editor");
      const path = `/offers/${offer.id}/order`;
      return { path, result: await okay(call("POST", path)) };
    }

    function events(orderId: string) {
      return fixture.run((tx) =>
        tx.domainEvent.findMany({
          where: {
            projectId: fixture.projectId,
            type: releaseEvent,
            subjectId: orderId,
          },
        }),
      );
    }

    function jobs(followupId: string) {
      return fixture.run((tx) =>
        tx.entity.findMany({
          where: {
            projectId: fixture.projectId,
            kind: "jobs",
            AND: [
              { data: { path: ["topic"], equals: queue } },
              { data: { path: ["resourceId"], equals: followupId } },
            ],
          },
          orderBy: { createdAt: "asc" },
        }),
      );
    }

    function durableRuns(orderId: string) {
      return fixture.run((tx) =>
        tx.salesDeliveryFollowup.findMany({
          where: { projectId: fixture.projectId, orderId },
        }),
      );
    }

    function ledger(orderId: string, itemId: string) {
      return fixture.run(async (tx) => ({
        item: await tx.financeStockItem.findUniqueOrThrow({
          where: { id: itemId },
        }),
        movements: await tx.financeStockMovement.findMany({
          where: { itemId },
          orderBy: { id: "asc" },
        }),
        deliveries: await tx.financeDelivery.findMany({ where: { orderId } }),
      }));
    }

    const definition = () => registeredJobs().get(queue)!;
    const worker = () => ({ ...fixture.scope("owner"), userId: "worker" });

    async function dispatch(followupId: string, attempt = 1) {
      const row = (await jobs(followupId)).find(
        (candidate) => String(data(candidate).attempt) === String(attempt),
      );
      expect(row).toBeDefined();
      const scope = worker();
      const def = definition();
      const claimed = await fixture.run(async (tx) => {
        const job = data(row!);
        expect(job).toMatchObject({
          topic: queue,
          resourceId: followupId,
          status: "queued",
        });
        expect(
          await tx.outbox.count({
            where: {
              projectId: scope.projectId,
              entityId: row!.id,
              topic: queue,
            },
          }),
        ).toBe(1);
        expect(
          await jobModuleDecision(
            tx,
            scope,
            registeredJobOwner(queue),
            def,
            job,
          ),
        ).toEqual({ mode: "operate" });
        return update(tx, scope, row!, {
          ...job,
          status: "running",
          attempts: Number(job.attempts) + 1,
          leaseUntil: new Date(
            Date.now() + (def.leaseMs ?? 120_000),
          ).toISOString(),
          worker: "ap08.35-integration",
        });
      });
      return {
        scope,
        jobId: claimed.id,
        job: data(claimed),
        executionMode: "test" as const,
      };
    }

    function retry(
      orderId: string,
      expectedAttempt: number,
      actor: Actor = "editor",
    ) {
      return call(
        "POST",
        `${orderPath(orderId)}/delivery-followup/retry`,
        { expectedAttempt },
        actor,
      );
    }

    it("prepares a single delivery suggestion from stock reserved by save and release", async () => {
      const itemId = await stock();
      const order = await draft(itemId);
      const input = {
        requestId: randomUUID(),
        draftId: order.id,
        patch: { expectedVersion: order.version },
      };
      const path = "/order-drafts/save-and-release";
      expect(await okay(call("POST", path, input))).toEqual({ id: order.id });
      expect(await okay(call("POST", path, input))).toEqual({ id: order.id });
      const before = await ledger(order.id, itemId);
      expect(before.item).toMatchObject({ onHand: 5, reserved: 2 });
      expect(before.movements.filter(({ kind }) => kind === "reservation")).toHaveLength(1);
      const queued = await followup(order.id);
      expect(queued.status).toBe("queued");
      await definition().handler(await dispatch(queued.id));
      expect(await followup(order.id)).toMatchObject({
        status: "prepared",
        draft: { lines: [{ quantity: 2 }] },
      });
      expect(await ledger(order.id, itemId)).toEqual(before);
      expect(await events(order.id)).toHaveLength(1);
      expect(await durableRuns(order.id)).toHaveLength(1);
    });

    it("replays the release event and the registered job without a second draft or stock movement", async () => {
      expect(registeredJobOwner(queue)).toBe("sales");
      const itemId = await stock();
      const order = await draft(itemId);
      const before = await ledger(order.id, itemId);
      const { result, command } = await release(order.id);
      expect(
        await okay(call("POST", `${orderPath(order.id)}/release`, command)),
      ).toEqual(result);
      const queued = await followup(order.id);
      expect(queued).toMatchObject({
        ruleVersion: 1,
        orderVersion: result.version,
        status: "queued",
        attempt: 1,
        canRetry: false,
      });
      expect(await events(order.id)).toMatchObject([
        {
          id: queued.eventId,
          subjectType: "sales.order",
          actorKind: "user",
          actorId: fixture.people.editor!.id,
          data: { ruleVersion: 1, orderVersion: result.version },
        },
      ]);
      expect(await durableRuns(order.id)).toHaveLength(1);
      expect(await jobs(queued.id)).toHaveLength(1);

      const context = await dispatch(queued.id);
      await Promise.all([
        definition().handler(context),
        definition().handler(context),
      ]);
      const prepared = await followup(order.id);
      expect(prepared).toMatchObject({
        id: queued.id,
        eventId: queued.eventId,
        status: "prepared",
        attempt: 1,
        canRetry: false,
        draft: { lines: [{ lineId: result.lines[0].id, quantity: 2 }] },
      });
      await definition().handler(context);
      expect(await followup(order.id)).toEqual(prepared);
      expect(await ledger(order.id, itemId)).toEqual(before);
      expect(await events(order.id)).toHaveLength(1);
      expect(await durableRuns(order.id)).toHaveLength(1);

      const hidden = {
        workspaceId: fixture.workspaceId,
        projectId: fixture.projectId,
        userId: fixture.people.editor!.id,
        moduleId: "inventory",
      };
      await authDb.projectMemberModuleRole.create({
        data: { ...hidden, role: "none" },
      });
      try {
        expect((await record(order.id)).deliveryFollowup).toMatchObject({
          id: prepared.id,
          status: "prepared",
          canRetry: false,
        });
        expect(
          (await record(order.id)).deliveryFollowup?.draft,
        ).toBeUndefined();
      } finally {
        await authDb.projectMemberModuleRole.deleteMany({ where: hidden });
      }
      expect(await followup(order.id)).toEqual(prepared);
      await denied(
        call(
          "GET",
          `/records/order/${order.id}`,
          undefined,
          "owner",
          fixture.otherProjectId,
        ),
        404,
      );

      const path = `${orderPath(order.id)}/delivery-assistant`;
      const preview = salesDeliveryPreviewView.parse(
        await okay(call("POST", `${path}/preview`, prepared.draft)),
      );
      expect(await ledger(order.id, itemId)).toEqual(before);
      const booking = {
        ...prepared.draft,
        externalKey: randomUUID(),
        approvalHash: preview.approvalHash,
        confirmed: true,
      };
      await denied(call("POST", `${path}/book`, booking, "viewer"), 403);
      await denied(
        call("POST", `${path}/book`, { ...booking, confirmed: false }),
        400,
      );
      expect(await ledger(order.id, itemId)).toEqual(before);
      const booked = salesDeliveryBookingView.parse(
        await okay(call("POST", `${path}/book`, booking)),
      );
      expect(
        salesDeliveryBookingView.parse(
          await okay(call("POST", `${path}/book`, booking)),
        ),
      ).toEqual(booked);
      const after = await ledger(order.id, itemId);
      expect(after.deliveries).toMatchObject([{ id: booked.id }]);
      expect(
        after.movements.filter(({ kind }) => kind === "delivery"),
      ).toHaveLength(1);
    });

    it("uses the same event for accepted offer conversion and leaves excluded lanes and the off flag alone", async () => {
      const itemId = await stock();
      const converted = await fromOffer(itemId);
      expect(await okay(call("POST", converted.path))).toEqual(
        converted.result,
      );
      const queued = await followup(converted.result.id);
      expect(await events(converted.result.id)).toMatchObject([
        { id: queued.eventId },
      ]);
      await definition().handler(await dispatch(queued.id));
      expect(await followup(converted.result.id)).toMatchObject({
        status: "prepared",
      });
      expect((await ledger(converted.result.id, itemId)).deliveries).toEqual(
        [],
      );

      const pickup = await fromOffer(itemId, "pickup");
      const service = await draft(undefined, "service");
      await release(service.id);
      vi.stubEnv("ORBIT_SALES_DELIVERY_FOLLOWUP", "false");
      const disabled = await draft(itemId);
      try {
        await release(disabled.id);
      } finally {
        vi.stubEnv("ORBIT_SALES_DELIVERY_FOLLOWUP", "true");
      }
      for (const id of [pickup.result.id, service.id, disabled.id]) {
        expect((await record(id)).deliveryFollowup).toBeUndefined();
        expect(await events(id)).toEqual([]);
        expect(await durableRuns(id)).toEqual([]);
      }
    });

    it("refuses a stale order revision and retains its latest commercial state", async () => {
      const itemId = await stock();
      const order = await draft(itemId);
      const { result } = await release(order.id);
      const queued = await followup(order.id);
      const context = await dispatch(queued.id);
      await okay(
        call("PUT", `${orderPath(order.id)}/destination`, {
          expectedVersion: result.version,
          destination: { kind: "delivery", country: "AT" },
        }),
      );
      const before = await ledger(order.id, itemId);
      await definition().handler(context);
      expect(await followup(order.id)).toMatchObject({
        status: "stale",
        canRetry: false,
      });
      expect((await followup(order.id)).draft).toBeUndefined();
      await denied(retry(order.id, 1), 409);
      expect(await ledger(order.id, itemId)).toEqual(before);
    });

    it("checks the initiating actor, pause, and Inventory again after claim", async () => {
      const itemId = await stock();
      const actorOrder = await draft(itemId);
      await release(actorOrder.id);
      const actorJob = await dispatch((await followup(actorOrder.id)).id);
      await authDb.projectMember.updateMany({
        where: {
          projectId: fixture.projectId,
          userId: fixture.people.editor!.id,
        },
        data: { role: "viewer" },
      });
      try {
        await definition().handler(actorJob);
        expect(
          (await record(actorOrder.id, "owner")).deliveryFollowup,
        ).toMatchObject({
          status: "blocked",
          canRetry: false,
        });
      } finally {
        await authDb.projectMember.updateMany({
          where: {
            projectId: fixture.projectId,
            userId: fixture.people.editor!.id,
          },
          data: { role: "editor" },
        });
      }

      const pausedOrder = await draft(itemId);
      await release(pausedOrder.id);
      const pausedJob = await dispatch((await followup(pausedOrder.id)).id);
      await authDb.project.update({
        where: { id: fixture.projectId },
        data: { paused: true },
      });
      try {
        await definition().handler(pausedJob);
        expect(await followup(pausedOrder.id)).toMatchObject({
          status: "blocked",
          errorCode: "SALES_DELIVERY_FOLLOWUP_PROJECT_PAUSED",
        });
      } finally {
        await authDb.project.update({
          where: { id: fixture.projectId },
          data: { paused: false },
        });
      }

      const inventoryOrder = await draft(itemId);
      await release(inventoryOrder.id);
      const inventoryJob = await dispatch(
        (await followup(inventoryOrder.id)).id,
      );
      vi.stubEnv("ORBIT_INVENTORY", "false");
      try {
        await definition().handler(inventoryJob);
      } finally {
        vi.stubEnv("ORBIT_INVENTORY", "true");
      }
      expect(await followup(inventoryOrder.id)).toMatchObject({
        status: "blocked",
      });
      for (const id of [actorOrder.id, pausedOrder.id, inventoryOrder.id]) {
        expect((await followup(id)).draft).toBeUndefined();
        const history = await ledger(id, itemId);
        expect(history.deliveries).toEqual([]);
        expect(history.movements.map(({ kind }) => kind)).toEqual(["receipt"]);
      }
    });

    it("retains an unknown outcome and fences a late worker until an explicit retry", async () => {
      const itemId = await stock();
      const order = await draft(itemId);
      await release(order.id);
      const initial = await followup(order.id);
      const context = await dispatch(initial.id);
      await fixture.run(async (tx, scope) => {
        const job = await tx.entity.findUniqueOrThrow({
          where: { id: context.jobId },
        });
        await update(tx, scope, job, {
          ...data(job),
          status: "succeeded",
          leaseUntil: null,
          completedAt: new Date().toISOString(),
        });
      });
      const unknown = await followup(order.id);
      expect(unknown).toMatchObject({
        id: initial.id,
        eventId: initial.eventId,
        status: "unknown",
        attempt: 1,
        errorCode: "JOB_OUTCOME_UNKNOWN",
        canRetry: true,
      });
      expect(unknown.draft).toBeUndefined();
      const before = await ledger(order.id, itemId);
      await definition().handler(context);
      expect(await followup(order.id)).toEqual(unknown);
      await okay(retry(order.id, 1));
      await definition().handler(await dispatch(initial.id, 2));
      expect(await followup(order.id)).toMatchObject({
        status: "prepared",
        attempt: 2,
      });
      expect(await durableRuns(order.id)).toHaveLength(1);
      expect(await events(order.id)).toHaveLength(1);
      expect(await ledger(order.id, itemId)).toEqual(before);
    });

    it("retries unavailable stock once through the initiating actor and rejects an old attempt", async () => {
      const itemId = await stock(0);
      const order = await draft(itemId);
      await release(order.id);
      const first = await followup(order.id);
      const oldJob = await dispatch(first.id);
      const noStock = await ledger(order.id, itemId);
      await definition().handler(oldJob);
      expect(await followup(order.id)).toMatchObject({
        id: first.id,
        eventId: first.eventId,
        status: "retryable",
        attempt: 1,
        canRetry: true,
        errorCode: "DELIVERY_STOCK_UNAVAILABLE",
      });
      expect(await ledger(order.id, itemId)).toEqual(noStock);
      await denied(retry(order.id, 1, "viewer"), 403);
      await denied(retry(order.id, 1, "owner"), 403);
      await denied(retry(order.id, 2), 409);
      await receive(itemId, 5);
      const responses = await Promise.all([
        retry(order.id, 1),
        retry(order.id, 1),
      ]);
      expect(responses.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
      expect(responses[0]!.json()).toEqual(responses[1]!.json());
      const retried = await followup(order.id);
      expect(retried).toMatchObject({
        id: first.id,
        eventId: first.eventId,
        status: "queued",
        attempt: 2,
      });
      expect(await jobs(first.id)).toHaveLength(2);
      expect(await events(order.id)).toHaveLength(1);
      await definition().handler(oldJob);
      expect(await followup(order.id)).toEqual(retried);
      const afterRestock = await ledger(order.id, itemId);
      await definition().handler(await dispatch(first.id, 2));
      expect(await followup(order.id)).toMatchObject({
        status: "prepared",
        attempt: 2,
      });
      expect(await durableRuns(order.id)).toHaveLength(1);
      expect(await ledger(order.id, itemId)).toEqual(afterRestock);
    });
  },
);
