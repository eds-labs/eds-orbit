import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  salesDeliveryBatchListView,
  salesDeliveryBatchView,
  type SalesDeliveryBatchEntry,
} from "../../../packages/schemas/src/sales-delivery-batch.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import {
  claimDeliveryBatchEntry,
  postDeliveryBatchEntry,
  salesDeliveryBatchJob,
} from "../src/modules/sales/delivery-batches.ts";
import {
  acceptOffer,
  createOffer,
  createOrder,
} from "../src/modules/sales/service.ts";
import { salesOrderBatchJob } from "../src/modules/sales/order-batches.ts";
import { createOrderDraft } from "../src/modules/sales/order-drafts.ts";
import { orderBatchView } from "../../../packages/schemas/src/sales-order-batch.ts";
import { userScoped } from "../src/platform/tenancy/scope.ts";
import { workerProcess } from "../../worker/tests/support/worker-process.ts";
import { deliveryCheckpoint } from "../../worker/tests/support/delivery-checkpoint.ts";
import { data, entity, update } from "../src/shared.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "editor" | "outsider";
const path = "/delivery-batches";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.13 Sales delivery batches",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      })) {
        vi.stubEnv(key, value);
      }
      app = await buildServer();
      fixture = await shippingFixture();
      for (const [index, actor] of (
        ["owner", "editor", "outsider"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${151 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const headers = response.headers["set-cookie"];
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

    function request(
      method: "GET" | "POST",
      route: string,
      payload?: object,
      actor: Actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance/sales${route}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload,
      });
    }

    async function okay(response: ReturnType<typeof request>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function batch(response: ReturnType<typeof request>) {
      return salesDeliveryBatchView.parse(await okay(response));
    }

    async function denied(
      response: ReturnType<typeof request>,
      status: number,
      code?: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
    }

    async function receive(itemId: string, delta: number) {
      await fixture.run((tx, s) =>
        moveStock(tx, s, itemId, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta,
          reason: "Synthetic dispatch in test",
        }),
      );
    }

    async function order(onHand: number, quantity = 5) {
      const item = await fixture.run((tx, s) =>
        createStockItem(tx, s, {
          sku: randomUUID(),
          variant: "Synthetic dispatch",
          unit: "piece",
          location: "AP08.13",
        }),
      );
      if (onHand > 0) await receive(item.id, onHand);
      const current = await fixture.run(async (tx, s) => {
        const initial = fixture.offerInput;
        const offer = await createOffer(tx, s, {
          ...initial,
          externalKey: randomUUID(),
          snapshot: {
            ...initial.snapshot,
            destination: { kind: "delivery", country: "DE" },
            lines: [
              {
                itemId: item.id,
                quantity,
                unitNet: "20.00",
                taxBasisPoints: 1900,
                description: "Synthetic delivery item",
              },
            ],
          },
        });
        await acceptOffer(tx, s, offer.id);
        return createOrder(tx, s, offer.id);
      });
      return { itemId: item.id, ...current };
    }

    function deliveries(orderIds: string[]) {
      return fixture.run((tx) =>
        tx.financeDelivery.findMany({
          where: { orderId: { in: orderIds } },
          select: { orderId: true, id: true },
        }),
      );
    }

    function attempt(entry: SalesDeliveryBatchEntry) {
      if (!entry.attemptId || !entry.preview)
        throw new Error("Missing proposal");
      return {
        attemptId: entry.attemptId,
        approvalHash: entry.preview.approvalHash,
      };
    }

    function book(batchId: string, entry: SalesDeliveryBatchEntry) {
      return batch(
        request("POST", `${path}/${batchId}/orders/${entry.orderId}/book`, {
          ...attempt(entry),
          confirmed: true,
        }),
      );
    }

    function batchJobs(topic: string, resourceId: string) {
      return fixture.run(async (tx, s) => {
        const jobs = await tx.entity.findMany({
          where: { workspaceId: s.workspaceId, projectId: s.projectId, kind: "jobs",
            AND: [{ data: { path: ["topic"], equals: topic } }, { data: { path: ["resourceId"], equals: resourceId } }] },
        });
        return jobs.map(({ id, data }) => ({ jobId: id, job: data as Record<string, unknown>, executionMode: "test" as const,
          scope: { ...s, role: "owner" as const, userId: "worker" } }));
      });
    }

    it("queues a delivery selection with one confirmation and continues after the request ends", async () => {
      const first = await order(5);
      const second = await order(5);
      const id = randomUUID();
      const orderIds = [first.id, second.id];
      const preview = await batch(request("POST", path, { id, orderIds }));
      const confirmation = { confirmed: true, entries: preview.entries.map((entry) => ({ orderId: entry.orderId, ...attempt(entry) })) };
      const queued = await batch(request("POST", `${path}/${id}/confirm`, confirmation));
      expect(queued.entries).toMatchObject([{ queued: true }, { queued: true }]);
      expect(await batch(request("POST", `${path}/${id}/confirm`, confirmation))).toEqual(queued);
      expect(await deliveries(orderIds)).toEqual([]);
      const jobs = await batchJobs("sales-delivery-batch", id);
      expect(jobs).toHaveLength(2);
      await receive(second.itemId, 1);
      await Promise.all(jobs.map((job) => salesDeliveryBatchJob.handler(job)));
      await salesDeliveryBatchJob.handler(jobs[0]!);
      const settled = await batch(request("GET", `${path}/${id}`));
      expect(settled.entries.map(({ status }) => status)).toEqual(["succeeded", "failed"]);
      expect(await deliveries(orderIds)).toMatchObject([{ orderId: first.id }]);
      await denied(request("GET", `${path}/${id}`, undefined, "editor"), 404, "NOT_FOUND");
      await denied(request("GET", `${path}/${id}`, undefined, "owner", fixture.otherProjectId), 404, "NOT_FOUND");

      const retry = await batch(request("POST", `${path}/${id}/orders/${second.id}/retry-preview`, {
        attemptId: settled.entries[1]!.attemptId,
      }));
      await batch(request("POST", `${path}/${id}/confirm`, { confirmed: true, entries: [{ orderId: second.id, ...attempt(retry.entries[1]!) }] }));
      const latest = await batchJobs("sales-delivery-batch", id);
      expect(latest).toHaveLength(3);
      await salesDeliveryBatchJob.handler(latest.find(({ jobId }) => !jobs.some((job) => job.jobId === jobId))!);
      expect(await deliveries(orderIds)).toHaveLength(2);
    });

    it.each(["before commit", "before job acknowledgement"] as const)(
      "recovers a process crash %s with one delivery and one stock issue across overlapping confirmations",
      async (boundary) => {
        const shipment = await order(5);
        const attempts = await Promise.all([randomUUID(), randomUUID()].map(async (id) => {
          const preview = await batch(request("POST", path, { id, orderIds: [shipment.id, randomUUID()] }));
          expect(preview.entries.map(({ status }) => status)).toEqual(["ready", "skipped"]);
          return { id, entries: [{ orderId: shipment.id, ...attempt(preview.entries[0]!) }] };
        }));
        const queued = await Promise.all(attempts.map(({ id, entries }) =>
          batch(request("POST", `${path}/${id}/confirm`, { confirmed: true, entries })),
        ));
        expect(queued.map(({ entries }) => entries[0]?.queued)).toEqual([true, true]);
        const jobs = (await Promise.all(attempts.map(({ id }) => batchJobs("sales-delivery-batch", id)))).flat();
        expect(jobs).toHaveLength(2);

        // Only the first delivery reaches the native booking. Fence both possible
        // acknowledgements because queue dispatch order is deliberately unspecified.
        const worker = workerProcess("orbit-wf10-2-delivery");
        const nativeWrites = () => fixture.run(async (tx) => ({
          deliveries: await tx.financeDelivery.findMany({
            where: { orderId: shipment.id }, select: { id: true },
          }),
          issues: await tx.financeStockMovement.findMany({
            where: { itemId: shipment.itemId, kind: "delivery" },
            select: { delta: true, reservedDelta: true },
          }),
          stock: await tx.financeStockItem.findUniqueOrThrow({
            where: { id: shipment.itemId }, select: { onHand: true, reserved: true },
          }),
        }));
        try {
          const targets = boundary === "before commit" ? [shipment.id] : jobs.map(({ jobId }) => jobId);
          const checkpoint = await deliveryCheckpoint(boundary, targets);
          try {
            worker.start(fixture.workspaceId);
            await worker.waitFor(checkpoint.isBlocked);
          } finally {
            await worker.stop(true);
            await checkpoint.release();
          }
          const atCrash = await nativeWrites();
          expect(atCrash.deliveries).toHaveLength(boundary === "before commit" ? 0 : 1);
          expect(atCrash.issues).toHaveLength(atCrash.deliveries.length);
          // Advance the abandoned database lease without waiting two minutes.
          // The restarted worker still owns recovery, outbox creation and replay.
          const interrupted = await fixture.run(async (tx, s) => {
            const running: string[] = [];
            for (const { jobId } of jobs) {
              const row = await entity(tx, s, "jobs", jobId);
              if (data(row).status !== "running") continue;
              running.push(jobId);
              await update(tx, s, row, { ...data(row), leaseUntil: new Date(0).toISOString() });
            }
            return running;
          });
          expect(interrupted).toHaveLength(1);
          await authDb.project.update({ where: { id: fixture.projectId }, data: { workDueAt: new Date(0) } });

          worker.start(fixture.workspaceId);
          const settled = await worker.waitFor(async () => {
            const results = await fixture.run(async (tx, s) => Promise.all(jobs.map(async ({ jobId }) => {
              const { status, attempts } = data(await entity(tx, s, "jobs", jobId));
              return { jobId, status, attempts };
            })));
            return results.every((job) => job.status === "succeeded") && results;
          }, 45_000);
          expect(settled.find(({ jobId }) => jobId === interrupted[0])?.attempts).toEqual(2);
          const receipts = await Promise.all(attempts.map(({ id }) => batch(request("GET", `${path}/${id}`))));
          expect(receipts.map(({ entries }) => entries[0]?.status).sort()).toEqual(["failed", "succeeded"]);
          const final = await nativeWrites();
          expect(final.deliveries).toHaveLength(1);
          expect(final.issues).toEqual([{ delta: -5, reservedDelta: -5 }]);
          expect(final.stock).toEqual({ onHand: 0, reserved: 0 });
          if (atCrash.deliveries.length) expect(final.deliveries).toEqual(atCrash.deliveries);
        } finally {
          await worker.cleanup();
        }
      }, 90_000,
    );

    it("requires separate confirmations for a 50-order DEMO workload and rejects 26 entries", async () => {
      const orders: Awaited<ReturnType<typeof order>>[] = [];
      for (let index = 0; index < 50; index++) orders.push(await order(1, 1));
      const ids = orders.map(({ id }) => id);

      const check24 = await batch(request("POST", path, { id: randomUUID(), orderIds: ids.slice(0, 24) }));
      expect(check24.entries.filter(({ status }) => status === "ready")).toHaveLength(24);
      await denied(request("POST", path, { id: randomUUID(), orderIds: ids.slice(0, 26) }), 400);
      expect(await deliveries(ids)).toHaveLength(0);

      const worker = workerProcess("orbit-wf10-2-capacity");
      try {
        worker.start(fixture.workspaceId);
        for (const group of [ids.slice(0, 25), ids.slice(25)]) {
          const id = randomUUID();
          const prepared = await batch(request("POST", path, { id, orderIds: group }));
          expect(prepared.entries.filter(({ status }) => status === "ready")).toHaveLength(25);
          const confirmed = await batch(request("POST", `${path}/${id}/confirm`, {
            confirmed: true, entries: prepared.entries.map((entry) => ({ orderId: entry.orderId, ...attempt(entry) })),
          }));
          expect(confirmed.entries.filter(({ queued }) => queued)).toHaveLength(25);
          const final = await worker.waitFor(async () => {
            const result = await batch(request("GET", `${path}/${id}`));
            return result.entries.every(({ queued }) => !queued) && result;
          }, 55_000);
          expect(final.entries.filter(({ status }) => status === "succeeded")).toHaveLength(25);
        }
        expect(await deliveries(ids)).toHaveLength(50);
        const movements = await fixture.run((tx) =>
          tx.financeStockMovement.findMany({
            where: { reason: { in: ids }, kind: "delivery" },
            select: { reason: true, delta: true, reservedDelta: true },
          }),
        );
        expect(new Set(movements.map(({ reason }) => reason))).toEqual(new Set(ids));
        expect(movements).toHaveLength(50);
        expect(movements.every(({ delta, reservedDelta }) => delta === -1 && reservedDelta === -1)).toBe(true);
      } finally {
        await worker.cleanup();
      }
    }, 180_000);

    it("releases ordinary drafts as an owned batch with a durable native receipt", async () => {
      vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "false");
      const sample = await order(5);
      const draft = await fixture.run(async (tx, s) => {
        const scope = { workspaceId: s.workspaceId, projectId: s.projectId };
        const company = await tx.crmCompany.findFirstOrThrow({ where: { ...scope, id: fixture.companies.customerA!.id } });
        const customer = await tx.salesCustomerProfile.upsert({
          where: { projectId_partnerId: { projectId: s.projectId, partnerId: company.counterpartyId! } },
          update: {},
          create: { ...scope, id: randomUUID(), partnerId: company.counterpartyId!, number: 640 },
        });
        return createOrderDraft(tx, s, { id: randomUUID(), customerId: customer.id, currency: "EUR",
          address: { street: "14 Synthetic Lane", postalCode: "10115", city: "Berlin", countryCode: "DE" },
          lines: [{ id: randomUUID(), itemId: sample.itemId, description: "Synthetic sale", unit: "piece", quantity: 2, unitNet: "30.00", taxBasisPoints: 1900 }],
        });
      });
      const path = "/order-batches";
      const prepared = orderBatchView.parse(await okay(request("POST", path, {
        id: randomUUID(), action: "release", orderIds: [draft.id, randomUUID()],
      })));
      const { id } = prepared;
      expect(prepared.entries).toMatchObject([{ state: "ready" }, { state: "skipped", code: "NOT_FOUND" }]);
      await denied(request("POST", `${path}/${id}/confirm`, { confirmed: true, revision: prepared.revision }, "editor"), 404, "NOT_FOUND");
      const confirm = { revision: prepared.revision, confirmed: true };
      expect(orderBatchView.parse(await okay(request("POST", `${path}/${id}/confirm`, confirm))).entries[0]?.state).toBe("queued");
      await okay(request("POST", `${path}/${id}/confirm`, confirm));
      const jobs = await batchJobs("sales-order-batch", id);
      expect(jobs).toHaveLength(1);
      await Promise.all([salesOrderBatchJob.handler(jobs[0]!), salesOrderBatchJob.handler(jobs[0]!)]);
      const done = orderBatchView.parse(await okay(request("GET", `${path}/${id}`)));
      expect(done.entries[0]).toMatchObject({ state: "succeeded", resultId: draft.id });
      expect(await fixture.run((tx) => tx.financeSaleOrder.findUnique({ where: { id: draft.id }, select: { status: true } }))).toEqual({ status: "open" });
    });

    it("keeps a mixed selection and commits two distinct deliveries with one blocked entry and a safe replay", async () => {
      const first = await order(3);
      const second = await order(5);
      const blocked = await order(0);
      const id = randomUUID();
      const orderIds = [first.id, second.id, blocked.id];
      const preview = await batch(request("POST", path, { id, orderIds }));
      expect(preview.entries.map(({ status }) => status)).toEqual([
        "ready",
        "ready",
        "skipped",
      ]);
      expect(preview.entries[0]!.preview?.lines[0]).toMatchObject({
        quantity: 3,
        remaining: 2,
      });
      expect(preview.entries[2]).toMatchObject({
        orderId: blocked.id,
        code: "DELIVERY_BATCH_NOT_BOOKABLE",
      });
      expect(await deliveries(orderIds)).toEqual([]);
      expect(
        await fixture.run((tx) =>
          tx.financeStockMovement.count({
            where: { reason: { in: orderIds } },
          }),
        ),
      ).toBe(0);
      expect(await batch(request("POST", path, { id, orderIds }))).toEqual(
        preview,
      );
      await denied(
        request("POST", path, { id, orderIds: [first.id, blocked.id] }),
        409,
        "RETRY_CONFLICT",
      );
      await denied(
        request("POST", path, {
          id: randomUUID(),
          orderIds: [first.id, first.id],
        }),
        400,
      );

      const [firstEntry, secondEntry] = preview.entries;
      await book(id, firstEntry!);
      const done = await book(id, secondEntry!);
      expect(done.entries.map(({ status }) => status)).toEqual([
        "succeeded",
        "succeeded",
        "skipped",
      ]);
      expect(done.entries[0]!.delivery?.lines[0]?.quantity).toBe(3);
      expect(done.entries[1]!.delivery?.lines[0]?.quantity).toBe(5);
      expect(await book(id, firstEntry!)).toEqual(done);
      expect(await batch(request("GET", `${path}/${id}`))).toEqual(done);
      expect(
        salesDeliveryBatchListView.parse(await okay(request("GET", path)))
          .items,
      ).toContainEqual(
        expect.objectContaining({
          id,
          counts: { ready: 0, succeeded: 2, skipped: 1, failed: 0, unknown: 0 },
        }),
      );
      expect(await deliveries(orderIds)).toHaveLength(2);
      await denied(
        request("POST", `${path}/${id}/orders/${first.id}/retry-preview`, {
          attemptId: firstEntry!.attemptId,
        }),
        409,
        "DELIVERY_BATCH_ATTEMPT_CONFLICT",
      );
    });

    it("keeps earlier success when another order changes, then requires a fresh targeted approval", async () => {
      const stable = await order(4);
      const changing = await order(3);
      const id = randomUUID();
      const preview = await batch(
        request("POST", path, {
          id,
          orderIds: [stable.id, changing.id],
        }),
      );
      const [stillValid, stale] = preview.entries;
      const stableResult = await book(id, stillValid!);
      await receive(changing.itemId, 1);
      const failed = await book(id, stale!);
      expect(failed.entries[0]).toEqual(stableResult.entries[0]);
      expect(failed.entries[1]).toMatchObject({
        orderId: changing.id,
        status: "failed",
        code: "DELIVERY_PREVIEW_CHANGED",
      });
      expect(await deliveries([stable.id, changing.id])).toHaveLength(1);
      await denied(
        request("POST", `${path}/${id}/orders/${changing.id}/book`, {
          ...attempt(stale!),
          confirmed: false,
        }),
        400,
      );
      const retry = await batch(
        request("POST", `${path}/${id}/orders/${changing.id}/retry-preview`, {
          attemptId: stale!.attemptId,
        }),
      );
      expect(retry.entries[1]).toMatchObject({
        status: "ready",
        retry: true,
        preview: {
          lines: [expect.objectContaining({ quantity: 4, remaining: 1 })],
        },
      });
      expect(retry.entries[1]!.attemptId).not.toBe(stale!.attemptId);
      await denied(
        request("POST", `${path}/${id}/orders/${changing.id}/book`, {
          ...attempt(stale!),
          confirmed: true,
        }),
        409,
        "DELIVERY_BATCH_ATTEMPT_CONFLICT",
      );
      const done = await book(id, retry.entries[1]!);
      expect(done.entries.map(({ status }) => status)).toEqual([
        "succeeded",
        "succeeded",
      ]);
      expect(done.entries[0]).toEqual(stableResult.entries[0]);
      expect(await deliveries([stable.id, changing.id])).toHaveLength(2);
    });

    it("reconciles an interrupted claimed attempt and fences an earlier request with an unchanged fingerprint", async () => {
      const pending = await order(4);
      const neverClaimed = await order(4);
      const id = randomUUID();
      const preview = await batch(
        request("POST", path, {
          id,
          orderIds: [pending.id, neverClaimed.id],
        }),
      );
      const [claimedEntry, readyEntry] = preview.entries;
      const stale = attempt(claimedEntry!);
      const owner = fixture.scope();
      // Stop after the independently committed first transaction, as if
      // ingress lost the caller before it could begin the booking.
      const claim = await userScoped(owner, (tx) =>
        claimDeliveryBatchEntry(tx, owner, id, pending.id, stale),
      );
      expect(claim.claimed).toBe(true);
      expect(
        (await batch(request("GET", `${path}/${id}`))).entries[0]?.status,
      ).toBe("unknown");
      expect((await book(id, claimedEntry!)).entries[0]?.status).toBe(
        "unknown",
      );
      await denied(
        request("POST", `${path}/${id}/orders/${pending.id}/retry-preview`, {
          attemptId: stale.attemptId,
        }),
        409,
        "DELIVERY_BATCH_ATTEMPT_CONFLICT",
      );
      for (const row of [claimedEntry!, readyEntry!]) {
        const reconciled = await batch(
          request(
            "POST",
            `${path}/${id}/orders/${row.orderId}/reconcile`,
            attempt(row),
          ),
        );
        expect(
          reconciled.entries.find(({ orderId }) => orderId === row.orderId),
        ).toMatchObject({
          status: "failed",
          code: "DELIVERY_BATCH_NOT_POSTED",
        });
      }
      expect(await deliveries([pending.id, neverClaimed.id])).toEqual([]);
      expect((await book(id, readyEntry!)).entries[1]?.status).toBe("failed");
      const refreshed = await batch(
        request("POST", `${path}/${id}/orders/${pending.id}/retry-preview`, {
          attemptId: stale.attemptId,
        }),
      );
      const fresh = refreshed.entries[0]!;
      expect(fresh.attemptId).not.toBe(stale.attemptId);
      expect(fresh.preview?.approvalHash).toBe(stale.approvalHash);
      await userScoped(owner, (tx) =>
        postDeliveryBatchEntry(tx, owner, id, pending.id, stale),
      );
      expect(await deliveries([pending.id, neverClaimed.id])).toEqual([]);
      const done = await book(id, fresh);
      expect(done.entries[0]?.status).toBe("succeeded");
      expect(
        (
          await batch(
            request(
              "POST",
              `${path}/${id}/orders/${pending.id}/reconcile`,
              attempt(fresh),
            ),
          )
        ).entries[0],
      ).toEqual(done.entries[0]);
      expect(await deliveries([pending.id, neverClaimed.id])).toHaveLength(1);
    });

    it("keeps a standalone delivery using the public attempt ID separate from the batch receipt", async () => {
      const first = await order(3, 10);
      const second = await order(5);
      const id = randomUUID();
      const review = await batch(
        request("POST", path, { id, orderIds: [first.id, second.id] }),
      );
      const [firstEntry, secondEntry] = review.entries;
      const token = attempt(firstEntry!);
      const preview = firstEntry!.preview!;
      expect(firstEntry).not.toHaveProperty("postingKey");
      const owner = fixture.scope();
      await userScoped(owner, (tx) =>
        claimDeliveryBatchEntry(tx, owner, id, first.id, token),
      );

      const standalone = await okay(
        request("POST", `/orders/${first.id}/delivery-assistant/book`, {
          deliveredOn: preview.deliveredOn,
          destination: preview.destination,
          approvalHash: token.approvalHash,
          externalKey: token.attemptId,
          confirmed: true,
          lines: preview.lines.map(({ lineId, quantity }) => ({
            lineId,
            quantity,
          })),
        }),
      );
      expect(standalone.reference).toBe(`DLV-${token.attemptId.toUpperCase()}`);

      await expect(
        userScoped(owner, (tx) =>
          postDeliveryBatchEntry(tx, owner, id, first.id, token),
        ),
      ).rejects.toMatchObject({ code: "DELIVERY_STOCK_UNAVAILABLE" });
      const reconciled = await batch(
        request("POST", `${path}/${id}/orders/${first.id}/reconcile`, token),
      );
      expect(reconciled.entries[0]).toMatchObject({
        status: "failed",
        code: "DELIVERY_BATCH_NOT_POSTED",
      });
      expect(reconciled.entries[0]).not.toHaveProperty("delivery");
      expect(reconciled.entries[0]).not.toHaveProperty("postingKey");

      const result = await book(id, secondEntry!);
      const posted = result.entries[1]!;
      expect(posted.status).toBe("succeeded");
      expect(posted.delivery?.reference).not.toBe(
        `DLV-${posted.attemptId!.toUpperCase()}`,
      );
      expect(posted).not.toHaveProperty("postingKey");
      expect(await deliveries([first.id, second.id])).toHaveLength(2);
    });

    it("retains the Sales intent without Inventory counts and rechecks revoked Inventory rights", async () => {
      const first = await order(4);
      const second = await order(5);
      const id = randomUUID();
      const review = await batch(
        request(
          "POST",
          path,
          { id, orderIds: [first.id, second.id] },
          "editor",
        ),
      );
      const prior = review.entries[0]!;
      expect(prior.preview?.lines[0]).toMatchObject({
        quantity: 4,
        remaining: 1,
      });
      for (const field of [
        "available",
        "reserved",
        "outstanding",
        "recommended",
        "additionalReservation",
      ])
        expect(prior.preview?.lines[0]).not.toHaveProperty(field);

      const role = {
        workspaceId: fixture.workspaceId,
        projectId: fixture.projectId,
        userId: fixture.people.editor!.id,
        moduleId: "inventory",
      };
      const key = {
        projectId: role.projectId,
        userId: role.userId,
        moduleId: role.moduleId,
      };
      await authDb.projectMemberModuleRole.upsert({
        where: { projectId_userId_moduleId: key },
        create: { ...role, role: "none" },
        update: { role: "none" },
      });
      try {
        expect(
          await batch(request("GET", `${path}/${id}`, undefined, "editor")),
        ).toEqual(review);
        const result = await batch(
          request(
            "POST",
            `${path}/${id}/orders/${first.id}/book`,
            {
              ...attempt(prior),
              confirmed: true,
            },
            "editor",
          ),
        );
        expect(result.entries[0]).toMatchObject({
          status: "failed",
          code: "MODULE_NOT_AVAILABLE",
        });
        expect(result.entries[1]?.status).toBe("ready");
        expect(await deliveries([first.id, second.id])).toEqual([]);
      } finally {
        await authDb.projectMemberModuleRole.delete({
          where: { projectId_userId_moduleId: key },
        });
      }
    });

    it("isolates the batch by current actor and project and discloses no foreign order reference", async () => {
      const first = await order(4);
      const second = await order(4);
      const id = randomUUID();
      const input = { id, orderIds: [first.id, second.id] };
      const own = await batch(request("POST", path, input));
      expect(own.entries[0]?.reference).toBe(first.externalKey);
      await denied(
        request("GET", `${path}/${id}`, undefined, "editor"),
        404,
        "NOT_FOUND",
      );
      await denied(request("GET", `${path}/${id}`, undefined, "outsider"), 404);
      await denied(
        request(
          "GET",
          `${path}/${id}`,
          undefined,
          "owner",
          fixture.otherProjectId,
        ),
        404,
        "NOT_FOUND",
      );
      expect(
        salesDeliveryBatchListView.parse(
          await okay(request("GET", path, undefined, "editor")),
        ).items,
      ).not.toContainEqual(expect.objectContaining({ id }));
      const other = await batch(
        request("POST", path, input, "owner", fixture.otherProjectId),
      );
      expect(other.entries).toEqual(
        input.orderIds.map((orderId) => ({
          orderId,
          status: "skipped",
          code: "NOT_FOUND",
        })),
      );
      expect((await batch(request("GET", `${path}/${id}`))).entries).toEqual(
        own.entries,
      );
      await denied(
        request(
          "POST",
          `${path}/${id}/orders/${first.id}/book`,
          {
            ...attempt(own.entries[0]!),
            confirmed: true,
          },
          "editor",
        ),
        404,
        "NOT_FOUND",
      );
      const editorOwn = await batch(request("POST", path, input, "editor"));
      expect(editorOwn.entries[0]!.attemptId).not.toEqual(
        own.entries[0]!.attemptId,
      );
      expect((await batch(request("GET", `${path}/${id}`))).entries).toEqual(
        own.entries,
      );
    });
  },
);
