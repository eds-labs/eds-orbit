import type { CountSession } from "../../../packages/schemas/src/inventory-counts.ts";
import { Client } from "pg";
import { isLocalTestDatabase } from "../../../scripts/test-database.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type {
  ManualMovementInput,
  ManualMovementPreview,
  ManualMovementResult,
} from "../../../packages/schemas/src/inventory-manual-movements.ts";
import type {
  StockCorrectionInput, StockCorrectionPreview, StockCorrectionResult,
  StockTransferInput, StockTransferList, StockTransferPreview, StockTransferResult,
} from "../../../packages/schemas/src/inventory-stock-operations.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import {
  canBookCustomerReturnStock,
  postCustomerReturnInspectionReceipt,
  postCustomerReturnStockDisposition,
  reservationStockPositions,
} from "../src/modules/inventory/contract.ts";

type Person = "owner" | "editor" | "viewer";
type Article = {
  id: string;
  version: number;
  name: string;
  sku: string;
  unit: string;
  baseUnitCode: string | null;
  identifiers: {
    id: string;
    kind: string;
    value: string;
    unitCode: string | null;
  }[];
  units: {
    unitCode: string;
    roles: string[];
    numerator: string;
    denominator: string;
  }[];
  ean: string | null;
  positions: { id: string; location: string; onHand: number }[];
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Inventory article HTTP contract",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string,
      projectId: string,
      disabled: string,
      sibling: string,
      transferSibling: string,
      foreign: string;
    const users = new Map<Person, { id: string; cookie: string }>();
    let remoteAddress: string | undefined;
    const call = (
      method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
      path: string,
      payload?: object,
      who: Person = "owner",
      project = projectId,
    ) =>
      app.inject({
        method,
        remoteAddress,
        url: `/api/projects/${project}/inventory${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get(who)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    const result = async <T>(response: ReturnType<typeof call>): Promise<T> => {
      const reply = await response;
      expect(reply.statusCode, reply.body).toBe(200);
      return reply.json<T>();
    };
    const create = (
      sku: string,
      options: {
        name?: string;
        ean?: string;
        location?: string;
        activate?: boolean;
      } = {},
    ) =>
      result<Article>(
        call("POST", "/articles", {
          sku,
          name: "Synthetic valve",
          unit: "piece",
          ...options,
        }),
      );
    const category = (name: string, parentId: string | null = null) =>
      result<{ id: string }>(
        call("POST", "/categories", { name, parentId, sortOrder: 20 }),
      );

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_FINANCE: "false",
        ORBIT_SALES: "false",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const [index, person] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const email = `inventory-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic Inventory ${person}` },
        });
        const res = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.35.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(res.statusCode, res.body).toBe(200);
        const set = res.headers["set-cookie"];
        users.set(person, {
          id: user.id,
          cookie: (Array.isArray(set) ? set : [set])
            .map((line) => line!.split(";")[0])
            .join("; "),
        });
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic Inventory organization",
          members: {
            create: [...users].map(([person, user]) => ({
              userId: user.id,
              role: person === "owner" ? "owner" : "viewer",
            })),
          },
        },
      });
      workspaceId = workspace.id;
      const project = async (name: string, enabled: boolean) => {
        const { id } = await authDb.project.create({
          data: { workspaceId, name },
        });
        for (const person of ["editor", "viewer"] as const)
          await authDb.projectMember.create({
            data: {
              workspaceId,
              projectId: id,
              userId: users.get(person)!.id,
              role: person,
            },
          });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.create({
            data: {
              workspaceId,
              projectId: id,
              moduleId: "inventory",
              moduleVersion: "1.0.0",
              enabled,
            },
          }),
        );
        return id;
      };
      projectId = await project("Inventory pilot", true);
      sibling = await project("Separate Inventory", true);
      transferSibling = await project("Separate stock transfer Inventory", true);
      disabled = await project("Disabled Inventory", false);
      const outsider = await authDb.workspace.create({
        data: { name: "Separate synthetic tenant" },
      });
      foreign = (
        await authDb.project.create({
          data: { workspaceId: outsider.id, name: "Foreign Inventory" },
        })
      ).id;
    });

    afterAll(async () => {
      await app?.close();
    });

    async function transferPositions(sku: string) {
      const warehouseId = randomUUID();
      const article = await create(sku, { activate: true });
      const shelf = async (code: string) => {
        const locationId = randomUUID();
        await result(call("POST", `/warehouses/${warehouseId}/locations`, { id: locationId, code, name: code }));
        const positioned = await result<Article>(call("POST", `/articles/${article.id}/positions`, { locationId }));
        return { locationId, positioned };
      };
      await result(call("POST", "/warehouses", { id: warehouseId, code: sku, name: "Synthetic transfer warehouse" }));
      const source = await shelf("SOURCE");
      const destination = await shelf("TARGET");
      const sourceItemId = source.positioned.positions[0]!.id;
      const destinationItemId = destination.positioned.positions.find(({ id }) => id !== sourceItemId)!.id;
      return { article: destination.positioned, sourceItemId, destinationItemId, sourceLocationId: source.locationId, warehouseId };
    }

    async function startTransfer(input: StockTransferInput) {
      const { previewToken } = await result<StockTransferPreview>(
        call("POST", "/stock-transfers/preview", input),
      );
      return result<StockTransferResult>(call("POST", "/stock-transfers", {
        ...input, previewToken, requestId: randomUUID(),
      }));
    }

    it("reconciles blind scheduled counts only after a fresh owner approval and replays the original correction", async () => {
      remoteAddress = "198.18.35.112";
      const { article, sourceItemId, destinationItemId, warehouseId } = await transferPositions("COUNT-VERSIONED");
      async function change(delta: number) {
        return result(call("POST", `/items/${sourceItemId}/movements`, {
          kind: delta > 0 ? "receipt" : "withdrawal", externalKey: randomUUID(),
          reason: "Synthetic movement during counting", delta,
        }));
      }
      await change(8);
      const schedule = {
        requestId: randomUUID(), warehouseId, kind: "scheduled", scheduledOn: "2020-01-01",
        itemIds: [sourceItemId, destinationItemId], blind: true, reason: "Scheduled warehouse count",
      } as const;
      const planned = await result<CountSession>(call("POST", "/counts", schedule));
      const path = `/counts/${planned.id}`;
      const step = (version: number, reason: string) => ({ requestId: randomUUID(), version, reason });
      expect((await call("GET", path, undefined, "viewer")).statusCode).toBe(403);
      expect((await call("GET", path, undefined, "owner", sibling)).statusCode).toBe(404);
      expect(await result(call("GET", `/counts?articleId=${article.id}`))).toMatchObject({
        items: [expect.objectContaining({ id: planned.id })],
      });
      const first = await result<CountSession>(call("POST", path + "/start", step(planned.version, "Open blind count")));
      expect(first).toMatchObject({ status: "counting", round: 1 });
      expect(first.lines.every(({ expectedOnHand }) => expectedOnHand === null)).toBe(true);
      const report = (session: CountSession) => ({
        ...step(session.version, "Observed seven"),
        lines: session.lines.map(({ id, itemId }) => ({
          id, onHand: itemId === sourceItemId ? 7 : 0, inspectionOnHand: 0,
        })),
      });
      const firstReview = await result<CountSession>(call("POST", path + "/observe", report(first)));
      expect(firstReview.lines.find(({ itemId }) => itemId === sourceItemId)?.expectedOnHand).toBe(8);
      await change(1);
      await change(-1);
      const stale = await call("POST", path + "/approve", step(firstReview.version, "Stale count"));
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({ error: { code: "COUNT_MOVEMENT_CONFLICT" } });
      const recount = await result<CountSession>(call("POST", path + "/recount", step(firstReview.version, "Recount after movement")));
      const review = await result<CountSession>(call("POST", path + "/observe", report(recount)));
      const approval = step(review.version, "Verified recount variance");
      expect((await call("POST", path + "/approve", approval, "editor")).statusCode).toBe(403);
      const receipts = await Promise.all([0, 1].map(() => result<CountSession>(call("POST", path + "/approve", approval))));
      expect(receipts[0]).toEqual(receipts[1]);
      expect(receipts[0]).toMatchObject({ status: "closed", round: 2 });
      expect(receipts[0]!.history.filter(({ action }) => action === "observe")).toHaveLength(2);
      const correction = receipts[0]!.lines.find(({ itemId }) => itemId === sourceItemId);
      expect(correction?.movementId).toBeTruthy();
      expect(await result(call("GET", `/stock-items/${sourceItemId}/history`))).toMatchObject({
        items: expect.arrayContaining([expect.objectContaining({
          kind: "correction", delta: -1, id: correction!.movementId, countSessionId: planned.id,
        })]),
      });
      expect(await result(call("GET", `/articles/${article.id}`))).toMatchObject({
        positions: expect.arrayContaining([expect.objectContaining({ id: sourceItemId, onHand: 7 })]),
      });
      remoteAddress = undefined;
    });

    it("reassigns manual cycle counts and adjusts only the identified lot", async () => {
      remoteAddress = "198.18.35.113";
      const { article, sourceItemId, warehouseId } = await transferPositions("COUNT-KNOWN-LOTS");
      await result(call("PATCH", `/articles/${article.id}/tracking`, {
        version: article.version, mode: "lot", rotation: "fifo", expiryRequired: false,
      }));
      for (const lotCode of ["COUNT-FIRST", "COUNT-SECOND"])
        await result(call("POST", `/stock-items/${sourceItemId}/tracked-movements`, {
          kind: "receipt", externalKey: randomUUID(), quantity: 3, lotCode, reason: "Synthetic identified lot",
        }));
      const reason = "Manual cycle count of known stock";
      const input = {
        requestId: randomUUID(), warehouseId, kind: "cycle", frequencyDays: 30,
        scheduledOn: "2020-01-01", itemIds: [sourceItemId], blind: false, reason,
      };
      const count = await result<CountSession>(call("POST", "/counts", input));
      const path = `/counts/${count.id}`;
      const step = (version: number) => ({ requestId: randomUUID(), version, reason });
      expect(await result(call("GET", "/members"))).toMatchObject({
        items: expect.arrayContaining([expect.objectContaining({ userId: users.get("editor")!.id, role: "editor" })]),
      });
      expect((await call("POST", path + "/reassign", { ...step(count.version), assigneeId: users.get("viewer")!.id })).statusCode).toBe(404);
      const assigned = await result<CountSession>(call("POST", path + "/reassign", {
        ...step(count.version), assigneeId: users.get("editor")!.id,
      }));
      expect(assigned).toMatchObject({ assigneeId: users.get("editor")!.id, frequencyDays: 30, kind: "cycle" });
      const opened = await result<CountSession>(call("POST", path + "/start", step(assigned.version), "editor"));
      expect(opened.lines).toHaveLength(2);
      const observations = {
        ...step(opened.version),
        lines: opened.lines.map(({ id, lotCode }) => ({
          id, onHand: lotCode === "COUNT-FIRST" ? 2 : 3, inspectionOnHand: 0,
        })),
      };
      expect((await call("POST", path + "/observe", observations)).statusCode).toBe(403);
      const observed = await result<CountSession>(call("POST", path + "/observe", observations, "editor"));
      const closed = await result<CountSession>(call("POST", path + "/approve", step(observed.version)));
      const original = closed.lines.find(({ lotCode }) => lotCode === "COUNT-FIRST")!;
      const other = closed.lines.find(({ lotCode }) => lotCode === "COUNT-SECOND")!;
      expect(original.movementId).toBeTruthy();
      expect(other.movementId).toBeNull();
      const traces = await scoped(workspaceId, projectId, (tx) => tx.inventoryStockTrace.findMany({
        where: { itemId: sourceItemId }, select: { id: true, onHand: true },
      }));
      expect(traces).toEqual(expect.arrayContaining([
        { id: original.traceId, onHand: 2 }, { id: other.traceId, onHand: 3 },
      ]));
      remoteAddress = undefined;
    });

    it("versions warehouse planning policies and never suggests from unavailable owner data", async () => {
      remoteAddress = "198.18.35.118";
      const { article, sourceItemId, warehouseId } = await transferPositions("WAREHOUSE-PLANNING");
      const path = `/articles/${article.id}/warehouses/${warehouseId}/planning`;
      await result(call("POST", `/items/${sourceItemId}/movements`, {
        kind: "receipt", externalKey: randomUUID(), reason: "Synthetic planning stock", delta: 8,
      }));
      await result(call("POST", `/stock-items/${sourceItemId}/holds`, {
        kind: "reservation", externalKey: randomUUID(), quantity: 3, reference: "Fixture hold before planning",
      }));
      expect(await result(call("GET", path))).toMatchObject({
        free: 5, policy: null, sales: null, suggested: null, purchaseCost: null,
      });
      const rule = {
        version: 0, minimum: 4, reorderPoint: 8, maximum: 21, safetyStock: 2,
        minimumOrder: 5, multiple: 4, orderLot: null, salesWindowDays: 30,
      };
      expect((await call("PUT", `${path}/policy`, rule, "viewer")).statusCode).toBe(403);
      expect((await call("PUT", `${path}/policy`, { ...rule, safetyStock: 5 })).statusCode).toBe(400);
      expect(await result(call("PUT", `${path}/policy`, rule))).toMatchObject({
        free: 5, policy: { version: 1, unitCode: "piece", ...Object.fromEntries(
          Object.entries(rule).filter(([field]) => field !== "version"),
        ) },
        sales: null, coverageState: "unavailable", threshold: "unknown", previewToken: null,
      });
      expect((await call("PUT", `${path}/policy`, rule)).statusCode).toBe(409);
      expect(await result(call("PUT", `${path}/policy`, { ...rule, version: 1, multiple: 6 })))
        .toMatchObject({ policy: { version: 2, multiple: 6 } });
      expect((await call("GET", path, undefined, "owner", sibling)).statusCode).toBe(404);
      expect((await call("GET", path, undefined, "owner", disabled)).statusCode).toBe(404);
      expect((await call("POST", `${path}/proposals`, {
        requestId: randomUUID(), previewToken: "a".repeat(64),
      })).statusCode).toBe(409);
      remoteAddress = undefined;
    });

    it("keeps transit physical, receives partially with exact replay, and rejects invalid actions", async () => {
      remoteAddress = "198.18.35.121";
      const { article, sourceItemId, destinationItemId, warehouseId } = await transferPositions("TRANSIT-LIFECYCLE");
      const detail = `/articles/${article.id}`;
      const state = () => result(call("GET", detail));
      await result(call("POST", `/items/${sourceItemId}/movements`, {
        kind: "receipt", externalKey: randomUUID(), reason: "Synthetic transit balance", delta: 8,
      }));
      const input: StockTransferInput = {
        sourceItemId, destinationItemId, mode: "transit", quantity: 3, reason: "Warehouse stock replenishment",
      };
      expect((await call("POST", "/stock-transfers/preview", input, "viewer")).statusCode).toBe(403);
      expect((await call("POST", "/stock-transfers/preview", input, "owner", disabled)).statusCode).toBe(404);
      const destinationElsewhere = await result<Article>(call("POST", "/articles", {
        sku: "FOREIGN-TRANSFER", name: "Synthetic other project article", unit: "piece", location: "Foreign bin", activate: true,
      }, "owner", transferSibling));
      expect((await call("POST", "/stock-transfers/preview", {
        ...input, mode: "direct", quantity: 2, destinationItemId: destinationElsewhere.positions[0]!.id,
      })).statusCode).toBe(404);
      const hold = await result<{ hold: { id: string } }>(
        call("POST", `/stock-items/${sourceItemId}/holds`, {
          kind: "reservation", externalKey: randomUUID(), quantity: 6, reference: "Fixture hold during transfer",
        }),
      );
      const held = await call("POST", "/stock-transfers/preview", input);
      expect(held.statusCode).toBe(409);
      expect(held.json()).toMatchObject({ error: { code: "STOCK_UNAVAILABLE" } });
      await result(call("POST", `/stock-items/${sourceItemId}/holds/${hold.hold.id}/release`, {
        externalKey: randomUUID(),
      }));
      const draft = await startTransfer(input);
      const cancel = { requestId: randomUUID(), version: draft.transfer.version, reason: "Transport canceled before departure" };
      const canceledUrl = `/stock-transfers/${draft.transfer.id}/cancel`;
      const canceled = await result<StockTransferResult>(call("POST", canceledUrl, cancel));
      expect(canceled).toMatchObject({ transfer: { status: "canceled" }, movementIds: [] });
      expect(await result(call("POST", canceledUrl, cancel))).toEqual(canceled);
      expect(await state()).toMatchObject({ inTransit: 0, projectPhysicalOnHand: 8 });
      const { transfer, movementIds } = await startTransfer(input);
      expect(transfer.status).toBe("draft");
      expect(movementIds).toEqual([]);
      const path = `/stock-transfers/${transfer.id}`;
      const dispatched = await result<StockTransferResult>(call("POST", `${path}/dispatch`, {
        requestId: randomUUID(), version: transfer.version, reason: "Dispatched three",
      }));
      expect(dispatched.transfer).toMatchObject({ status: "dispatched", dispatched: 3, received: 0 });
      expect(dispatched.movementIds).toHaveLength(1);
      expect(await state()).toMatchObject({
        inTransit: 3, projectPhysicalOnHand: 8,
        positions: expect.arrayContaining([
          expect.objectContaining({ id: sourceItemId, onHand: 5, available: 5 }),
          expect.objectContaining({ id: destinationItemId, onHand: 0, available: 0 }),
        ]),
      });
      const warehouse = await result<{ warehouses: { id: string; version: number }[] }>(call("GET", "/warehouses"));
      const version = warehouse.warehouses.find(({ id }) => id === warehouseId)!.version;
      const denied = await call("PATCH", `/warehouses/${warehouseId}`, { version, active: false });
      expect(denied.json()).toMatchObject({ error: { code: "STOCK_TRANSFER_IN_TRANSIT" } });
      const impact = await result(call("GET", `${detail}/lifecycle-impact?target=inactive`));
      expect(impact).toMatchObject({ blockers: expect.arrayContaining(["STOCK_TRANSFER_IN_TRANSIT"]) });
      expect(await result<StockTransferList>(call("GET", "/stock-transfers")))
        .toMatchObject({ transitQuantity: null });
      const listed = await result<StockTransferList>(call("GET", `/stock-transfers?articleId=${article.id}`));
      expect(listed).toMatchObject({ transitQuantity: 3, items: expect.arrayContaining([expect.objectContaining({ id: transfer.id })]) });
      const receiveRequests = Array.from({ length: 2 }, () => ({
        requestId: randomUUID(),
        version: dispatched.transfer.version,
        quantity: 2,
        reason: "Two arrived",
      }));
      const receipts = await Promise.all(receiveRequests.map((request) =>
        call("POST", `${path}/receive`, request),
      ));
      expect(receipts.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409]);
      const winner = receipts.findIndex(({ statusCode }) => statusCode === 200);
      const partial = receipts[winner]!.json<StockTransferResult>();
      expect(await result(call("POST", `${path}/receive`, receiveRequests[winner]))).toEqual(partial);
      expect(partial.transfer).toMatchObject({ status: "partially_received", received: 2 });
      expect(await state()).toMatchObject({
        inTransit: 1, projectPhysicalOnHand: 8,
        positions: expect.arrayContaining([expect.objectContaining({ id: destinationItemId, onHand: 2, available: 2 })]),
      });
      for (const [action, payload] of [
        ["receive", { quantity: 2 }],
        ["cancel", {}],
      ] as const) {
        expect((await call("POST", `${path}/${action}`, {
          ...payload, requestId: randomUUID(), version: partial.transfer.version, reason: "Invalid transition",
        })).statusCode).toBe(409);
      }
      expect(await state()).toMatchObject({ inTransit: 1, projectPhysicalOnHand: 8 });
      const returned = await result<StockTransferResult>(call("POST", `${path}/return`, {
        requestId: randomUUID(), version: partial.transfer.version, quantity: 1, reason: "One unit returned to origin",
      }));
      expect(returned.transfer).toMatchObject({ status: "returned", dispatched: 3, received: 2, returned: 1 });
      expect(await state()).toMatchObject({
        inTransit: 0, projectPhysicalOnHand: 8,
        positions: expect.arrayContaining([
          expect.objectContaining({ id: sourceItemId, onHand: 6 }),
          expect.objectContaining({ id: destinationItemId, onHand: 2 }),
        ]),
      });
      const history = await result(call("GET", `/stock-items/${sourceItemId}/history`));
      expect(history).toMatchObject({ items: expect.arrayContaining([
        expect.objectContaining({ transferId: transfer.id, delta: -3, kind: "transfer_out" }),
        expect.objectContaining({ transferId: transfer.id, delta: 1, kind: "transfer_return" }),
      ]) });
      remoteAddress = undefined;
    });

    it("preserves serial identity in atomic transfers and links exact correction reversals", async () => {
      remoteAddress = "198.18.35.122";
      const { article, sourceItemId, destinationItemId } = await transferPositions("TRANSIT-SERIAL");
      await result(call("PATCH", `/articles/${article.id}/tracking`, {
        version: article.version, mode: "serial", rotation: "fifo", expiryRequired: false,
      }));
      const serial = "TRANSFER-SERIAL-1";
      const receipt = await result<ManualMovementResult>(call("POST", `/stock-items/${sourceItemId}/tracked-movements`, {
        kind: "receipt", serial, externalKey: randomUUID(), quantity: 1, reason: "Receipt of serialized stock",
      }));
      const input: StockTransferInput = {
        sourceItemId, destinationItemId, sourceTraceId: receipt.traceIds[0], mode: "direct",
        quantity: 1, reason: "Relocate serial without resetting FIFO age",
      };
      const move = await startTransfer(input);
      expect(move.transfer).toMatchObject({ status: "received", received: 1, dispatched: 1 });
      expect(new Set(move.movementIds).size).toBe(2);
      expect(move.traceIds).toHaveLength(2);
      await scoped(workspaceId, projectId, async (tx) => {
        const source = await tx.inventoryStockTrace.findUniqueOrThrow({ where: { id: receipt.traceIds[0] } });
        const destination = await tx.inventoryStockTrace.findUniqueOrThrow({ where: { id: move.traceIds[1] } });
        expect(source).toMatchObject({ serial, onHand: 0 });
        expect(destination).toMatchObject({ serial, onHand: 1, sourceTraceId: source.id, receivedAt: source.receivedAt });
      });
      expect((await call("POST", `/stock-items/${sourceItemId}/tracked-movements`, {
        kind: "receipt", serial, externalKey: randomUUID(), quantity: 1, reason: "Attempt duplicate original serial",
      })).statusCode).toBe(409);
      const corrections = `/stock-items/${destinationItemId}/corrections`;
      const correct = async (plan: StockCorrectionInput) => {
        const { previewToken } = await result<StockCorrectionPreview>(call("POST", `${corrections}/preview`, plan));
        const request = { ...plan, requestId: randomUUID(), previewToken };
        const written = await result<StockCorrectionResult>(call("POST", corrections, request));
        expect(await result(call("POST", corrections, request))).toEqual(written);
        return written;
      };
      const traceId = move.traceIds[1];
      const negative = await correct({ delta: -1, traceId, reason: "Reported missing at new bin" });
      expect(negative.resultQuantity).toBe(0);
      expect((await call("POST", `${corrections}/preview`, { delta: 1, traceId, reason: "Missing origin" })).statusCode).toBe(422);
      const reversal = { delta: 1, traceId, reversesMovementId: negative.movementId, reason: "Recovered exact serial" };
      const restored = await correct(reversal);
      expect(restored.resultQuantity).toBe(1);
      expect((await call("POST", `${corrections}/preview`, reversal)).statusCode).toBe(409);
      expect(await result(call("GET", `/stock-items/${destinationItemId}/history`))).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({ id: restored.movementId, reversesMovementId: negative.movementId }),
        ]),
      });
      remoteAddress = undefined;
    });

    it("retains expired lot identity and availability across transit receipt", async () => {
      remoteAddress = "198.18.35.123";
      const { article, sourceItemId, destinationItemId } = await transferPositions("TRANSIT-EXPIRED-LOT");
      const tracking = `/articles/${article.id}/tracking`;
      await result(call("PATCH", tracking, {
        version: article.version, mode: "lot", rotation: "fefo", expiryRequired: true,
      }));
      const receipt = await result<ManualMovementResult>(call("POST", `/stock-items/${sourceItemId}/tracked-movements`, {
        kind: "receipt", lotCode: "EXPIRED-TRANSFER", expiresOn: "2000-01-01",
        externalKey: randomUUID(), quantity: 2, reason: "Historical dated fixture stock",
      }));
      const move = await startTransfer({
        mode: "transit", sourceItemId, destinationItemId,
        sourceTraceId: receipt.traceIds[0], quantity: 2, reason: "Expired physical units await decision in other bin",
      });
      const path = `/stock-transfers/${move.transfer.id}`;
      const dispatch = await result<StockTransferResult>(call("POST", `${path}/dispatch`, {
        requestId: randomUUID(), version: move.transfer.version, reason: "Departed",
      }));
      const arrived = await result<StockTransferResult>(call("POST", `${path}/receive`, {
        requestId: randomUUID(), version: dispatch.transfer.version, quantity: 2, reason: "Arrived",
      }));
      expect(arrived.transfer).toMatchObject({ status: "received", received: 2 });
      expect(await result(call("GET", `/articles/${article.id}`))).toMatchObject({
        inTransit: 0, projectPhysicalOnHand: 2,
        positions: expect.arrayContaining([
          expect.objectContaining({ id: destinationItemId, onHand: 2, available: 0, expiredOnHand: 2 }),
        ]),
      });
      await scoped(workspaceId, projectId, async (tx) => {
        const original = await tx.inventoryStockTrace.findUniqueOrThrow({ where: { id: receipt.traceIds[0] } });
        const destination = await tx.inventoryStockTrace.findUniqueOrThrow({ where: { id: arrived.traceIds[0] } });
        expect(destination).toMatchObject({ lotId: original.lotId, receivedAt: original.receivedAt });
      });
      remoteAddress = undefined;
    });

    it("confirms partial manual receipts and withdrawals once and keeps scoped discrepancy history", async () => {
      remoteAddress = "198.18.35.118";
      const warehouseId = randomUUID();
      const locationId = randomUUID();
      await result(
        call("POST", "/warehouses", {
          id: warehouseId,
          code: "MANUAL-WH",
          name: "Manual warehouse",
        }),
      );
      await result(
        call("POST", `/warehouses/${warehouseId}/locations`, {
          id: locationId,
          code: "MANUAL-BIN",
          name: "Manual shelf",
          zone: "receiving",
        }),
      );
      const article = await create("MANUAL-4-6", { activate: true });
      const positioned = await result<Article>(
        call("POST", `/articles/${article.id}/positions`, { locationId }),
      );
      const itemId = positioned.positions[0]!.id;
      const path = `/stock-items/${itemId}/manual-movements`;
      const preview = (input: ManualMovementInput) =>
        result<ManualMovementPreview>(call("POST", `${path}/preview`, input));
      const receipt: ManualMovementInput = {
        kind: "receipt",
        expectedQuantity: 10,
        actualQuantity: 4,
        reason: "First partial receipt",
      };
      expect(
        (await call("POST", `${path}/preview`, receipt, "viewer")).statusCode,
      ).toBe(403);
      expect(
        (await call("POST", `${path}/preview`, receipt, "owner", disabled))
          .statusCode,
      ).toBe(404);
      expect(
        (await call("POST", `${path}/preview`, receipt, "owner", sibling))
          .statusCode,
      ).toBe(404);
      expect(
        (
          await call("POST", `${path}/preview`, {
            ...receipt,
            purchaseOrderLineId: randomUUID(),
          })
        ).statusCode,
      ).toBe(400);
      const first = await preview(receipt);
      expect(first).toMatchObject({
        itemId,
        warehouseId,
        warehouseCode: "MANUAL-WH",
        locationId,
        locationCode: "MANUAL-BIN",
        zone: "receiving",
        available: 0,
        discrepancy: -6,
      });
      const request = {
        ...receipt,
        externalKey: randomUUID(),
        previewToken: first.previewToken,
      };
      expect((await call("POST", path, request, "viewer")).statusCode).toBe(
        403,
      );
      const replies = await Promise.all([
        call("POST", path, request),
        call("POST", path, request),
      ]);
      const recorded = await result<ManualMovementResult>(
        Promise.resolve(replies[0]!),
      );
      expect(await result(Promise.resolve(replies[1]!))).toEqual(recorded);
      const mismatch = await call("POST", path, {
        ...request,
        expectedQuantity: 5,
      });
      expect(mismatch.statusCode).toBe(409);
      expect(mismatch.json()).toMatchObject({
        error: { code: "RETRY_CONFLICT" },
      });

      const confirm = async (input: ManualMovementInput) =>
        result<ManualMovementResult>(
          call("POST", path, {
            ...input,
            externalKey: randomUUID(),
            previewToken: (await preview(input)).previewToken,
          }),
        );
      await confirm({
        ...receipt,
        expectedQuantity: 6,
        actualQuantity: 6,
        reason: "Remaining receipt",
      });

      const withdrawal: ManualMovementInput = {
        kind: "withdrawal",
        expectedQuantity: 10,
        actualQuantity: 4,
        reason: "First partial withdrawal",
      };
      const incompatible = { ...withdrawal, actualQuantity: 7 };
      const [early, other] = await Promise.all([
        preview(withdrawal),
        preview(incompatible),
      ]);
      await result(
        call("POST", path, {
          ...withdrawal,
          externalKey: randomUUID(),
          previewToken: early.previewToken,
        }),
      );
      const stale = await call("POST", path, {
        ...incompatible,
        externalKey: randomUUID(),
        previewToken: other.previewToken,
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({
        error: { code: "MANUAL_MOVEMENT_PREVIEW_STALE" },
      });

      const hold = await result<{ hold: { id: string } }>(
        call("POST", `/stock-items/${itemId}/holds`, {
          kind: "reservation",
          externalKey: randomUUID(),
          quantity: 2,
          reference: "Fixture hold",
        }),
      );
      const remaining = {
        ...withdrawal,
        expectedQuantity: 6,
        actualQuantity: 6,
        reason: "Remaining withdrawal",
      };
      const reserved = await call("POST", `${path}/preview`, remaining);
      expect(reserved.statusCode).toBe(409);
      expect(reserved.json()).toMatchObject({
        error: { code: "STOCK_UNAVAILABLE" },
      });
      await result(
        call("POST", `/stock-items/${itemId}/holds/${hold.hold.id}/release`, {
          externalKey: randomUUID(),
        }),
      );
      await confirm(remaining);
      const historyPath = `/stock-items/${itemId}/history`;
      expect((await call("GET", historyPath, undefined, "viewer")).statusCode).toBe(403);
      expect((await call("GET", historyPath, undefined, "owner", sibling)).statusCode).toBe(404);
      const history = await result<{
        items: { delta: number; manualMovement?: object }[];
      }>(call("GET", historyPath));
      expect(
        history.items
          .filter((row) => row.manualMovement)
          .map(({ delta }) => delta),
      ).toEqual([-6, -4, 6, 4]);
      expect(history.items.at(-1)).toMatchObject({
        id: recorded.movementId,
        reason: receipt.reason,
        manualMovement: {
          expectedQuantity: 10,
          actualQuantity: 4,
          discrepancy: -6,
          locationId,
          locationCode: "MANUAL-BIN",
          warehouseId,
          zone: "receiving",
        },
      });
      expect(
        await result<{ positions: object[] }>(
          call("GET", `/articles/${article.id}`),
        ),
      ).toMatchObject({
        positions: [{ onHand: 0, reserved: 0, available: 0 }],
      });
      remoteAddress = undefined;
    });

    it("requires the eligible FEFO trace on the selected manual withdrawal and preserves native trace returns", async () => {
      remoteAddress = "198.18.35.119";
      const article = await create("MANUAL-FEFO", {
        location: "Manual traced shelf",
        activate: true,
      });
      const itemId = article.positions[0]!.id;
      const tracking = `/articles/${article.id}/tracking`;
      const path = `/stock-items/${itemId}/manual-movements`;
      await result(
        call("PATCH", tracking, {
          mode: "lot",
          rotation: "fefo",
          expiryRequired: true,
          version: article.version,
        }),
      );
      const confirm = async (input: ManualMovementInput) => {
        const { previewToken } = await result<ManualMovementPreview>(
          call("POST", `${path}/preview`, input),
        );
        return result<ManualMovementResult>(
          call("POST", path, {
            ...input,
            externalKey: randomUUID(),
            previewToken,
          }),
        );
      };
      const receipt: ManualMovementInput = {
        kind: "receipt",
        expectedQuantity: 4,
        actualQuantity: 4,
        reason: "Lot receipt",
        lotCode: "LATE",
        expiresOn: "2099-12-01",
      };
      const late = await confirm(receipt);
      const early = await confirm({
        ...receipt,
        lotCode: "EARLY",
        expiresOn: "2099-01-01",
      });
      const withdrawal: ManualMovementInput = {
        kind: "withdrawal",
        expectedQuantity: 4,
        actualQuantity: 2,
        reason: "Manual FEFO issue",
      };
      const missing = await call("POST", `${path}/preview`, withdrawal);
      expect(missing.statusCode).toBe(422);
      expect(missing.json()).toMatchObject({
        error: { code: "MANUAL_MOVEMENT_TRACE_REQUIRED" },
      });
      const nonFefo = await call("POST", `${path}/preview`, {
        ...withdrawal,
        traceId: late.traceIds[0],
      });
      expect(nonFefo.statusCode).toBe(409);
      expect(nonFefo.json()).toMatchObject({
        error: { code: "TRACKING_ROTATION_REQUIRED" },
      });
      const posted = await confirm({
        ...withdrawal,
        traceId: early.traceIds[0],
      });
      expect(posted.traceIds).toEqual(early.traceIds);
      const returned = await result<{ movementId: string }>(
        call("POST", `/stock-items/${itemId}/tracked-movements`, {
          kind: "return",
          quantity: 1,
          reason: "Returned for inspection",
          externalKey: randomUUID(),
          traceId: early.traceIds[0],
          originMovementId: posted.movementId,
        }),
      );
      expect(
        await result<{ movements: unknown[] }>(call("GET", tracking)),
      ).toMatchObject({
        movements: expect.arrayContaining([
          expect.objectContaining({
            movementId: posted.movementId,
            delta: -2,
            traceId: early.traceIds[0],
          }),
          expect.objectContaining({
            movementId: returned.movementId,
            inspectionDelta: 1,
            reversesMovementId: posted.movementId,
          }),
        ]),
      });
      remoteAddress = undefined;
    });

    it("keeps expired lots physical while booking FEFO and signed lot movements", async () => {
      remoteAddress = "198.18.35.106";
      const article = await create("TRACE-FEFO", { location: "Trace shelf", activate: true });
      const tracking = `/articles/${article.id}/tracking`;
      const itemId = article.positions[0]!.id;
      const commands = `/stock-items/${itemId}/tracked-movements`;
      const policy = { mode: "lot", rotation: "fefo", expiryRequired: true, version: article.version };

      expect((await call("PATCH", tracking, policy, "viewer")).statusCode).toBe(403);
      await result(call("PATCH", tracking, policy));
      const receipt = (lotCode: string, expiresOn: string) => ({
        kind: "receipt", externalKey: randomUUID(), reason: "Synthetic receipt", lotCode, expiresOn, quantity: 2,
      });
      const stale = receipt("EXPIRED", "2000-01-01");
      const later = receipt("LATER", "2099-12-01");
      const earlier = receipt("EARLIER", "2099-01-01");
      const old = await result<{ traceIds: string[] }>(call("POST", commands, stale));
      await result(call("POST", commands, later));
      const chosen = await result<{ movementId: string; traceIds: string[] }>(call("POST", commands, earlier));
      expect(await result(call("POST", commands, earlier))).toEqual(chosen);
      expect((await call("POST", commands, { ...earlier, quantity: 1 })).statusCode).toBe(409);
      expect((await call("POST", commands, {
        kind: "receipt", externalKey: randomUUID(), reason: "Missing expiry", lotCode: "NO-DATE", quantity: 1,
      })).statusCode).toBe(422);
      expect(await result<{ positions: object[] }>(call("GET", `/articles/${article.id}`))).toMatchObject({
        positions: [{ onHand: 6, available: 4, expiredOnHand: 2 }],
      });
      expect((await call("GET", tracking, undefined, "owner", sibling)).statusCode).toBe(404);

      const withdrawal = {
        kind: "withdrawal", externalKey: randomUUID(), reason: "Synthetic issue", quantity: 1,
      };
      expect((await call("POST", commands, { ...withdrawal, traceId: old.traceIds[0] })).statusCode).toBe(409);
      const posted = await result<{ movementId: string; traceIds: string[] }>(call("POST", commands, withdrawal));
      expect(posted.traceIds).toEqual(chosen.traceIds);
      const returnRequest = {
        externalKey: randomUUID(), kind: "return", reason: "Inspect returned stock",
        quantity: 1, traceId: posted.traceIds[0], originMovementId: posted.movementId,
      };
      const returned = await result<{ movementId: string }>(call("POST", commands, returnRequest));
      expect((await call("POST", commands, { ...returnRequest, externalKey: randomUUID() })).statusCode).toBe(409);
      await result(call("POST", commands, { ...returnRequest, externalKey: randomUUID(), kind: "inspection_restock", originMovementId: returned.movementId }));
      const snapshot = await result<{ movements: unknown[] }>(call("GET", tracking));
      expect(snapshot.movements).toEqual(expect.arrayContaining([
        expect.objectContaining({ movementId: returned.movementId, reversesMovementId: posted.movementId, inspectionDelta: 1 }),
      ]));
      expect(await result<{ positions: object[] }>(call("GET", `/articles/${article.id}`))).toMatchObject({
        positions: [{ onHand: 6, inspectionOnHand: 0, available: 4, expiredOnHand: 2 }],
      });
      remoteAddress = undefined;
    });

    it("requires explicit serial identity and blocks silent tracking on existing balances", async () => {
      remoteAddress = "198.18.35.107";
      const article = await create("TRACE-SERIAL", { location: "Serial shelf", activate: true });
      const legacy = await create("TRACE-LEGACY", { location: "Legacy shelf", activate: true });
      const legacyPosition = legacy.positions[0]!.id;
      await result(call("POST", `/items/${legacyPosition}/movements`, {
        kind: "receipt", externalKey: randomUUID(), reason: "Synthetic legacy item", delta: 1,
      }));
      const serialPolicy = { mode: "serial", rotation: "fifo", expiryRequired: false };
      expect((await call("PATCH", `/articles/${legacy.id}/tracking`, {
        ...serialPolicy, version: legacy.version,
      })).statusCode).toBe(409);
      await result(call("PATCH", `/articles/${article.id}/tracking`, { ...serialPolicy, version: article.version }));
      const itemId = article.positions[0]!.id;
      const commands = `/stock-items/${itemId}/tracked-movements`;
      const receipt = { kind: "receipt", externalKey: randomUUID(), reason: "Serial unit", serial: "TRACE-SERIAL-1", quantity: 1 };
      await result(call("POST", commands, receipt));
      expect((await call("POST", commands, { ...receipt, externalKey: randomUUID() })).statusCode).toBe(409);
      expect((await call("POST", commands, { ...receipt, externalKey: randomUUID(), serial: "TRACE-SERIAL-2", quantity: 2 })).statusCode).toBe(422);
      expect((await call("POST", `/items/${itemId}/movements`, {
        kind: "receipt", externalKey: randomUUID(), reason: "Untracked unit", delta: 1,
      })).statusCode).toBe(409);
      const requests = [randomUUID(), randomUUID()].map((externalKey) =>
        call("POST", commands, { kind: "withdrawal", externalKey, reason: "Concurrent serial issue", quantity: 1 }),
      );
      expect((await Promise.all(requests)).map(({ statusCode }) => statusCode).sort()).toEqual([200, 409]);
      remoteAddress = undefined;
    });

    it("persists identity and a leading-zero GTIN and applies a versioned partial patch", async () => {
      const article = await create("IDENTITY-100", { ean: "0123456789012" });
      expect(article.positions).toEqual([]);
      const query = await result<{ items: Article[]; total: number }>(
        call("GET", "/articles?q=0123456789012"),
      );
      expect(query).toMatchObject({
        total: 1,
        items: [
          {
            id: article.id,
            onHand: 0,
            reserved: 0,
            available: 0,
            ean: "0123456789012",
          },
        ],
      });
      const updated = await result<Article>(
        call("PATCH", `/articles/${article.id}`, {
          version: article.version,
          name: "Calibrated valve",
        }),
      );
      expect(updated).toMatchObject({
        name: "Calibrated valve",
        ean: "0123456789012",
        version: article.version + 1,
      });
      const stale = await call("PATCH", `/articles/${article.id}`, {
        version: article.version,
        name: "Stale name",
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({
        error: { code: "ARTICLE_VERSION_CONFLICT" },
      });
      const illegal = await call("PATCH", `/articles/${article.id}`, {
        version: updated.version,
        sku: "mutated",
      });
      expect(illegal.statusCode).toBe(400);
      const cleared = await result<Article>(
        call("PATCH", `/articles/${article.id}`, {
          version: updated.version,
          ean: "",
        }),
      );
      expect(cleared.ean).toBeNull();
      expect(await result(call("GET", `/articles/${article.id}`))).toEqual(
        cleared,
      );
    });

    it("holds received returns outside availability and releases only authorized receipt components", async () => {
      const article = await create("INSPECTION-100", {
        location: "inspection-fixture",
        activate: true,
      });
      const itemId = article.positions[0]!.id;
      const actor = (who: Person = "owner", target = projectId) => ({
        workspaceId,
        projectId: target,
        userId: users.get(who)!.id,
        role: who,
      });
      const held = { originId: randomUUID(), itemId, quantity: 2 };
      const other = { ...held, originId: randomUUID() };
      const receive = (
        value: typeof held,
        who: Person = "owner",
        target = projectId,
      ) =>
        scoped(workspaceId, target, (tx) =>
          postCustomerReturnInspectionReceipt(tx, actor(who, target), value),
        );
      const move = (
        value: Parameters<typeof postCustomerReturnStockDisposition>[2],
        who: Person = "owner",
      ) =>
        scoped(workspaceId, projectId, (tx) =>
          postCustomerReturnStockDisposition(tx, actor(who), value),
        );
      const balances = () =>
        result<Article>(call("GET", `/articles/${article.id}`)).then(
          (detail) => detail.positions[0],
        );
      await expect(
        scoped(workspaceId, projectId, (tx) =>
          canBookCustomerReturnStock(tx, actor("viewer")),
        ),
      ).resolves.toBe(false);
      await expect(receive(held, "viewer")).rejects.toMatchObject({
        status: 403,
      });
      await expect(receive(held, "owner", sibling)).rejects.toMatchObject({
        status: 404,
      });
      await expect(receive(held, "owner", disabled)).rejects.toMatchObject({
        status: 404,
      });
      const [receipt, replayed] = await Promise.all([
        receive(held),
        receive(held),
      ]);
      expect(replayed).toEqual(receipt);
      expect(receipt).toMatchObject({
        kind: "return_inspection_receipt",
        delta: 0,
        inspectionDelta: 2,
      });
      await expect(receive({ ...held, quantity: 1 })).rejects.toMatchObject({
        code: "RETRY_CONFLICT",
      });
      expect(await balances()).toMatchObject({
        onHand: 0,
        available: 0,
        inspectionOnHand: 2,
        physicalOnHand: 2,
      });
      const archive = await call("POST", `/articles/${article.id}/lifecycle`, {
        version: article.version,
        target: "archived",
      });
      expect(archive.statusCode).toBe(409);
      expect(archive.json()).toMatchObject({
        error: { code: "ARTICLE_LIFECYCLE_IMPACT" },
      });
      const mode = await call("PATCH", `/articles/${article.id}`, {
        version: article.version,
        master: { stockMode: "none" },
      });
      expect(mode.statusCode).toBe(409);
      expect(mode.json()).toMatchObject({
        error: { code: "ARTICLE_STOCK_MODE_IN_USE" },
      });
      await result(
        call("POST", `/items/${itemId}/movements`, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 4,
          reason: "Synthetic saleable stock",
        }),
      );
      await receive(other);
      expect(await balances()).toMatchObject({
        onHand: 4,
        available: 4,
        inspectionOnHand: 4,
        physicalOnHand: 8,
      });
      expect(
        await scoped(workspaceId, projectId, (tx) =>
          reservationStockPositions(tx, actor(), [itemId]),
        ),
      ).toMatchObject({
        positions: [{ onHand: 4, reserved: 0, available: 4 }],
      });

      const restock = {
        originId: randomUUID(),
        receiptOriginId: held.originId,
        itemId,
        quantity: 1,
        disposition: "restock",
      } as const;
      await expect(move(restock, "viewer")).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        move({ ...restock, receiptOriginId: randomUUID() }),
      ).rejects.toMatchObject({ code: "RETURN_INSPECTION_ORIGIN_INVALID" });
      const released = await move(restock);
      expect(await move(restock)).toEqual(released);
      expect(released).toMatchObject({
        kind: "return_inspection_restock",
        delta: 1,
        inspectionDelta: -1,
      });
      await expect(
        move({ ...restock, originId: randomUUID(), quantity: 2 }),
      ).rejects.toMatchObject({ code: "RETURN_INSPECTION_QUANTITY_EXCEEDED" });

      const disposed = await move({
        ...restock,
        originId: randomUUID(),
        disposition: "dispose",
      });
      expect(disposed).toMatchObject({
        kind: "return_inspection_disposal",
        delta: 0,
        inspectionDelta: -1,
      });
      expect(await balances()).toMatchObject({
        onHand: 5,
        available: 5,
        inspectionOnHand: 2,
        physicalOnHand: 7,
      });
      expect(await result(call("GET", "/items"))).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({
            id: itemId,
            inspectionOnHand: 2,
            physicalOnHand: 7,
          }),
        ]),
      });
      const movementPath = `/items/${itemId}/movements/${encodeURIComponent(receipt.externalKey)}`;
      expect(await result(call("GET", movementPath))).toMatchObject({
        movement: { id: receipt.id, delta: 0, inspectionDelta: 2 },
      });
      const forged = await call("POST", `/items/${itemId}/movements`, {
        externalKey: "return-inspection:receipt:" + randomUUID(),
        kind: "return",
        delta: 1,
        reason: "Attempt a manual inspection namespace booking",
      });
      expect(forged.statusCode).toBe(409);
      expect(forged.json()).toMatchObject({
        error: { code: "STOCK_MOVEMENT_KEY_RESERVED" },
      });
    });

    it("filters search and locations before distinct recursive category counts and paging", async () => {
      const root = await category("Tools");
      const child = await category("Hand tools", root.id);
      const siblingCategory = await category("Power tools", root.id);
      const article = await create("FILTER-100", {
        name: "Distinct synthetic tool",
        location: "north",
        activate: true,
      });
      const other = await create("FILTER-200", {
        name: "Distinct synthetic tool",
        location: "south",
        activate: true,
      });
      await create("FILTER-300", { name: "Distinct synthetic tool" });
      await result(
        call("PATCH", `/articles/${article.id}`, {
          version: article.version,
          categoryIds: [child.id, siblingCategory.id],
        }),
      );
      await result(
        call("PATCH", `/articles/${other.id}`, {
          version: other.version,
          categoryIds: [child.id],
        }),
      );
      await result(
        call("POST", `/articles/${other.id}/positions`, { location: "west" }),
      );
      const cycle = await call("PATCH", `/categories/${root.id}`, {
        parentId: child.id,
      });
      expect(cycle.statusCode).toBe(409);
      const all = await result<{
        total: number;
        counts: unknown;
        categories: { id: string; count: number }[];
      }>(call("GET", `/articles?q=FILTER&category=${root.id}`));
      expect(all).toMatchObject({
        total: 2,
        counts: { all: 3, uncategorized: 1 },
      });
      expect(all.categories.find((row) => row.id === root.id)?.count).toBe(2);
      const location = await result(
        call("GET", `/articles?q=FILTER&location=north&category=${root.id}`),
      );
      expect(location).toMatchObject({
        total: 1,
        items: [{ id: article.id, onHand: 0 }],
        counts: { all: 1, uncategorized: 0 },
      });
      const direct = await result(
        call("GET", `/articles?q=FILTER&category=${root.id}&descendants=false`),
      );
      expect(direct).toMatchObject({ total: 0 });
      expect(
        await result(
          call("PATCH", `/categories/${siblingCategory.id}`, {
            name: "Renamed power tools",
            sortOrder: 5,
            parentId: child.id,
          }),
        ),
      ).toMatchObject({
        id: siblingCategory.id,
        name: "Renamed power tools",
        sortOrder: 5,
        parentId: child.id,
      });
    });

    it("sorts the authorized complete result with an ascending ID tie-break and null EANs last", async () => {
      const [high, low, a, b] = await Promise.all([
        create("PAGING-A", { ean: "00123457" }),
        create("PAGING-B", { ean: "00000017" }),
        create("PAGING-C"),
        create("PAGING-D"),
      ]);
      const tied = [a.id, b.id].sort();
      for (const direction of ["asc", "desc"] as const) {
        const ids: string[] = [];
        for (const page of [1, 2]) {
          const response = await result<{ total: number; items: Article[] }>(
            call(
              "GET",
              `/articles?q=PAGING&sort=ean&direction=${direction}&pageSize=2&page=${page}`,
            ),
          );
          expect(response.total).toBe(4);
          ids.push(...response.items.map((row) => row.id));
        }
        expect(ids).toEqual(
          direction === "asc"
            ? [low.id, high.id, ...tied]
            : [high.id, low.id, ...tied],
        );
      }
      expect((await call("GET", "/articles?sort=workspaceId")).statusCode).toBe(
        400,
      );
      expect((await call("GET", "/articles?pageSize=101")).statusCode).toBe(
        400,
      );
    });

    it("persists validated column settings per authenticated member and project", async () => {
      const columns = [
        "ean",
        "sku",
        "name",
        "unit",
        "onHand",
        "reserved",
        "available",
      ].map((id) => ({
        id,
        visible: id === "sku" || id === "ean",
        width: 140,
      }));
      const preference = { columns, sort: { id: "ean", direction: "desc" } };
      expect(
        await result(call("PUT", "/article-list-preference", { preference })),
      ).toEqual({ preference });
      expect(await result(call("GET", "/article-list-preference"))).toEqual({
        preference,
      });
      expect(
        await result(
          call("GET", "/article-list-preference", undefined, "editor"),
        ),
      ).toEqual({ preference: null });
      expect(
        await result(
          call("GET", "/article-list-preference", undefined, "owner", sibling),
        ),
      ).toEqual({ preference: null });
      expect(
        (
          await call("PUT", "/article-list-preference", {
            preference: {
              ...preference,
              columns: [{ id: "foreignColumn", visible: true, width: 100 }],
            },
          })
        ).statusCode,
      ).toBe(400);
      await scoped(workspaceId, projectId, async (tx) => {
        const ownerId = users.get("owner")!.id;
        await tx.$executeRaw`SELECT set_config('app.user_id', ${ownerId}, true)`;
        await tx.projectListPreference.update({
          where: {
            projectId_userId_listId: {
              projectId,
              userId: ownerId,
              listId: "inventory.articles",
            },
          },
          data: {
            preferences: {
              columns: [
                { id: "removed", visible: true, width: 140 },
                { id: "sku", visible: true, width: 175 },
                { id: "name", visible: true, width: -50 },
              ],
              sort: { id: "removed", direction: "desc" },
            },
          },
        });
      });
      expect(await result(call("GET", "/article-list-preference"))).toEqual({
        preference: {
          columns: [{ id: "sku", visible: true, width: 175 }],
          sort: { id: "sku", direction: "asc" },
        },
      });
      expect(
        await result(
          call("PUT", "/article-list-preference", { preference: null }),
        ),
      ).toEqual({ preference: null });
    });

    it("preserves the stock contract, confirms an exactly-once movement, and rejects changed retries", async () => {
      const data = {
        sku: "LEGACY-BOOKING",
        variant: "Legacy synthetic item",
        unit: "piece",
        location: "north",
      };
      const position = await result<{ id: string }>(
        call("POST", "/items", data),
      );
      expect(await result(call("POST", "/items", data))).toMatchObject({
        id: position.id,
      });
      const rows = await result<{ items: Article[] }>(
        call("GET", "/articles?q=LEGACY-BOOKING"),
      );
      const article = rows.items[0]!;
      expect(article.id).not.toBe(position.id);
      expect(
        await result(call("GET", `/articles/${article.id}`)),
      ).toMatchObject({ positions: [{ id: position.id }] });
      const command = {
        externalKey: randomUUID(),
        kind: "receipt",
        delta: 7,
        reason: "Synthetic receipt with lost reply",
      };
      const path = `/items/${position.id}/movements`;
      expect(
        await result(call("GET", `${path}/${command.externalKey}`)),
      ).toEqual({ movement: null });
      const original = await call("POST", path, command);
      expect(original.statusCode, original.body).toBe(200);
      const repeated = await result<{ id: string }>(
        call("POST", path, command),
      );
      expect(
        await result(call("GET", `${path}/${command.externalKey}`)),
      ).toMatchObject({ movement: { id: repeated.id, ...command } });
      const changed = await call("POST", path, { ...command, delta: 8 });
      expect(changed.statusCode).toBe(409);
      expect(changed.json()).toMatchObject({
        error: { code: "RETRY_CONFLICT" },
      });
      const persisted = await scoped(workspaceId, projectId, (tx) =>
        tx.financeStockMovement.findMany({
          where: { projectId, itemId: position.id },
        }),
      );
      expect(persisted.map((entry) => entry.id)).toEqual([repeated.id]);
      const updated = await result<Article>(
        call("PATCH", `/articles/${article.id}`, {
          version: article.version,
          name: "Renamed legacy item",
        }),
      );
      expect(updated.positions[0]).toMatchObject({
        id: position.id,
        onHand: 7,
      });
      const stock = await result<{
        items: ({ id: string } & Record<string, unknown>)[];
      }>(call("GET", "/items"));
      expect(stock.items.find((row) => row.id === position.id)).toMatchObject({
        ...data,
        variant: "Renamed legacy item",
        onHand: 7,
        reserved: 0,
      });
      expect(
        stock.items.find((row) => row.id === position.id),
      ).not.toHaveProperty("articleId");
      const expanded = await result<Article>(
        call("POST", `/articles/${article.id}/positions`, { location: "west" }),
      );
      const west = expanded.positions.find(
        (entry) => entry.location === "west",
      )!;
      await result(
        call("POST", `/items/${west.id}/movements`, {
          ...command,
          externalKey: randomUUID(),
          delta: 3,
        }),
      );
      for (const [location, onHand] of [
        ["", 10],
        ["north", 7],
        ["west", 3],
      ] as const) {
        const filter = location ? `&location=${location}` : "";
        expect(
          await result(call("GET", `/articles?q=LEGACY-BOOKING${filter}`)),
        ).toMatchObject({
          total: 1,
          items: [{ id: article.id, onHand, reserved: 0, available: onHand }],
        });
      }
    });

    it("serializes normalized SKU creation, preserves display and isolates independent project and organization namespaces", async () => {
      const body = { name: "Synthetic identifier test", baseUnitCode: "piece" };
      const replies = await Promise.all([
        call("POST", "/articles", { ...body, sku: " SKU-AP01-1 \t" }),
        call("POST", "/articles", { ...body, sku: "sku-ap01-1" }),
      ]);
      expect(replies.map((reply) => reply.statusCode).sort()).toEqual([
        200, 409,
      ]);
      const success = replies
        .find((reply) => reply.statusCode === 200)!
        .json<Article>();
      const collision = replies.find((reply) => reply.statusCode === 409)!;
      expect(collision.json()).toMatchObject({
        error: { code: "INVENTORY_SKU_CONFLICT" },
      });
      expect(["SKU-AP01-1", "sku-ap01-1"]).toContain(success.sku);
      expect(success.unit).toBe("piece");
      expect(success.baseUnitCode).toBe("piece");
      expect(
        await result(call("GET", "/articles/lookup?code=SKU-ap01-1")),
      ).toMatchObject({ id: success.id });
      const sister = await result<Article>(
        call(
          "POST",
          "/articles",
          { ...body, sku: "SKU-AP01-1" },
          "owner",
          sibling,
        ),
      );
      expect(sister.id).not.toBe(success.id);
      const externalWorkspace = await authDb.workspace.create({
        data: {
          name: "Independent inventory organization",
          members: {
            create: { userId: users.get("owner")!.id, role: "owner" },
          },
        },
      });
      const independent = await authDb.project.create({
        data: {
          workspaceId: externalWorkspace.id,
          name: "Independent inventory project",
        },
      });
      await scoped(externalWorkspace.id, independent.id, (tx) =>
        tx.projectModule.create({
          data: {
            workspaceId: externalWorkspace.id,
            projectId: independent.id,
            moduleId: "inventory",
            moduleVersion: "1.0.0",
            enabled: true,
          },
        }),
      );
      const external = await result<Article>(
        call(
          "POST",
          "/articles",
          { ...body, sku: "sku-ap01-1" },
          "owner",
          independent.id,
        ),
      );
      expect(external.id).not.toBe(success.id);
      expect(
        (
          await call(
            "GET",
            "/articles/lookup?code=SKU-ap01-1",
            undefined,
            "owner",
            foreign,
          )
        ).statusCode,
      ).toBe(404);
    });

    it("validates all four GTIN lengths, preserves zeros, and reconciles equivalent scan representations", async () => {
      const g = ["07123450", "036000291452", "4006381333931", "10012345000017"];
      for (const [index, ean] of g.entries()) {
        const created = await create("AP01-GTIN-" + index, { ean });
        expect(created.ean).toBe(ean);
        const invalid = ean.slice(0, -1) + ((Number(ean.at(-1)) + 1) % 10);
        const rejected = await call("PATCH", "/articles/" + created.id, {
          version: created.version,
          ean: invalid,
        });
        expect(rejected.statusCode).toBe(400);
        expect(rejected.json()).toMatchObject({
          error: { code: "INVENTORY_GTIN_INVALID" },
        });
      }
      const upc = await result<Article>(
        call("GET", "/articles/lookup?code=00036000291452"),
      );
      expect(upc.ean).toBe("036000291452");
      const ambiguousNew = await call("POST", "/articles", {
        name: "Duplicate code",
        sku: "AP01-GTIN-DUP",
        unit: "piece",
        ean: "0036000291452",
      });
      expect(ambiguousNew.statusCode).toBe(409);
      expect(ambiguousNew.json()).toMatchObject({
        error: { code: "INVENTORY_IDENTIFIER_CONFLICT" },
      });
    });

    it("creates, updates and removes typed alternatives atomically with the article draft", async () => {
      const first = await create("AP01-BARCODE-ARTICLE");
      const other = await create("AP01-BARCODE-OTHER");
      const path = "/articles/" + first.id;
      const saved = await result<Article>(
        call("PATCH", path, {
          version: first.version,
          identifiers: [
            { kind: "internal_barcode", value: "  Ap01-internal  " },
            { kind: "alternate_sku", value: "Ap01-alt" },
          ],
        }),
      );
      const internal = saved.identifiers.find(
        (entry) => entry.kind === "internal_barcode",
      )!;
      const alternate = saved.identifiers.find(
        (entry) => entry.kind === "alternate_sku",
      )!;
      expect(internal.value).toBe("Ap01-internal");
      expect(alternate.unitCode).toBeNull();
      expect(
        await result(call("GET", "/articles/lookup?code=ap01-INTERNAL")),
      ).toMatchObject({ id: first.id });
      expect(
        await result(call("GET", "/articles?q=ap01-intern")),
      ).toMatchObject({ total: 1, items: [{ id: first.id }] });
      const duplicate = await call("PATCH", "/articles/" + other.id, {
        version: other.version,
        name: "Must not save",
        identifiers: [{ kind: "external_code", value: "AP01-alt" }],
      });
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json()).toMatchObject({
        error: { code: "INVENTORY_IDENTIFIER_CONFLICT" },
      });
      expect(await result(call("GET", "/articles/" + other.id))).toMatchObject({
        version: other.version,
        name: other.name,
      });
      const edited = await result<Article>(
        call("PATCH", path, {
          version: saved.version,
          identifiers: [{ ...alternate, value: "AP01-edited" }],
        }),
      );
      expect(edited.identifiers).toMatchObject([
        { id: alternate.id, value: "AP01-edited" },
      ]);
      expect(
        (await call("GET", "/articles/lookup?code=AP01-alt")).statusCode,
      ).toBe(404);
      expect(
        (
          await call(
            "GET",
            "/articles/lookup?code=AP01-edited",
            undefined,
            "owner",
            sibling,
          )
        ).statusCode,
      ).toBe(404);
      expect(
        (await call("PATCH", path, { version: saved.version, identifiers: [] }))
          .statusCode,
      ).toBe(409);
      expect(
        (
          await call(
            "PATCH",
            path,
            { version: edited.version, identifiers: [] },
            "viewer",
          )
        ).statusCode,
      ).toBe(403);
      const removed = await result<Article>(
        call("PATCH", path, { version: edited.version, identifiers: [] }),
      );
      expect(removed.identifiers).toEqual([]);
    });

    it("reports legacy lookup ambiguity and permits unrelated edits despite a bad historical check digit", async () => {
      const url = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
      expect(isLocalTestDatabase(url)).toBe(true);
      const migrator = new Client({ connectionString: url.toString() });
      const a = randomUUID(),
        b = randomUUID();
      await migrator.connect();
      try {
        await migrator.query("BEGIN");
        await migrator.query(
          "SELECT set_config('app.workspace_id',$1,true),set_config('app.project_id',$2,true)",
          [workspaceId, projectId],
        );
        // Recreate pre-migration records only in the isolated test fixture.
        await migrator.query(
          'ALTER TABLE "InventoryArticle" DISABLE TRIGGER inventory_guard_article_identity',
        );
        for (const [id, sku] of [
          [a, "LEGACY-AP01"],
          [b, " legacy-ap01 "],
        ]) {
          await migrator.query(
            'INSERT INTO "InventoryArticle" ("id","workspaceId","projectId","sku","name","unit","ean") VALUES ($1,$2,$3,$4,$5,$6,$7)',
            [
              id,
              workspaceId,
              projectId,
              sku,
              "Historical item",
              "Stück",
              "07654321",
            ],
          );
        }
        await migrator.query(
          'ALTER TABLE "InventoryArticle" ENABLE TRIGGER inventory_guard_article_identity',
        );
        await migrator.query("COMMIT");
      } finally {
        await migrator.end();
      }
      for (const code of ["legacy-ap01", "07654321"]) {
        const response = await call("GET", "/articles/lookup?code=" + code);
        expect(response.statusCode).toBe(409);
        expect(response.json()).toMatchObject({
          error: { code: "INVENTORY_LOOKUP_AMBIGUOUS" },
        });
      }
      const saved = await result<Article>(
        call("PATCH", "/articles/" + a, {
          version: 1,
          name: "Legacy correction",
          ean: "07654321",
        }),
      );
      expect(saved).toMatchObject({ id: a, ean: "07654321", unit: "Stück" });
    });

    const articleLogisticsFields = {
      netWeightGrams: 100,
      shippingWeightGrams: 120,
      lengthMm: 200,
      widthMm: 100,
      heightMm: 50,
      shippingClassId: null,
      separatelyShipped: true,
    };
    it("uses scoped AP01 packaging units and exact GTINs for logistics profiles", async () => {
      const article = await create("AP0408-PACK");
      const articlePath = "/articles/" + article.id;
      const path = articlePath + "/logistics";
      const gtin = "00012345600012";
      const unit = (unitCode: string, numerator: string) => ({
        unitCode,
        numerator,
        denominator: "1",
        roles: ["sale", "packaging"],
      });
      const identifiers = [{ kind: "gtin", value: gtin, unitCode: "carton" }];
      const saved = await result<Article>(
        call("PATCH", articlePath, {
          version: article.version,
          units: [unit("carton", "6"), unit("pallet", "48")],
          identifiers,
        }),
      );
      expect(await result(call("GET", path))).toMatchObject({
        version: 0,
        volumeMm3: null,
        unitOptions: [
          { unitCode: "carton", baseQuantity: 6, gtins: [gtin] },
          { unitCode: "pallet", baseQuantity: 48, gtins: [] },
        ],
      });
      const pack = {
        lengthMm: 400,
        widthMm: 200,
        heightMm: 50,
        shippingWeightGrams: 800,
      };
      const carton = {
        ...pack,
        unitCode: "carton",
        level: "carton",
        containsUnitCode: null,
      };
      const pallet = {
        ...pack,
        unitCode: "pallet",
        level: "pallet",
        containsUnitCode: "carton",
      };
      const payload = {
        ...articleLogisticsFields,
        version: 0,
        packages: [carton, pallet],
      };
      expect(
        (await call("PATCH", path, { ...payload, shippingWeightGrams: 50 }))
          .statusCode,
      ).toBe(400);
      expect(
        (await call("PATCH", path, { ...payload, packages: [pallet] }))
          .statusCode,
      ).toBe(409);
      expect((await call("PATCH", path, payload, "viewer")).statusCode).toBe(
        403,
      );
      expect(
        (await call("GET", path, undefined, "owner", sibling)).statusCode,
      ).toBe(404);
      expect(await result(call("PATCH", path, payload))).toMatchObject({
        version: 1,
        volumeMm3: 1_000_000,
        separatelyShipped: true,
        packages: [
          { ...carton, baseQuantity: 6, volumeMm3: 4_000_000 },
          { ...pallet, baseQuantity: 48, volumeMm3: 4_000_000 },
        ],
      });
      expect(
        await result(call("GET", "/articles?q=AP0408-PACK")),
      ).toMatchObject({
        items: [{ id: article.id, logistics: { volumeMm3: 1_000_000 } }],
      });
      expect(
        await result(call("GET", "/articles/lookup?code=" + gtin)),
      ).toMatchObject({
        matchedUnitCode: "carton",
      });
      const conflict = await call("PATCH", articlePath, {
        version: saved.version,
        units: [unit("carton", "6"), unit("pallet", "47")],
      });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json()).toMatchObject({
        error: { code: "INVENTORY_LOGISTICS_PACKAGE_RELATION_INVALID" },
      });
      expect(await result(call("GET", articlePath))).toMatchObject({
        version: saved.version,
      });
      expect((await call("PATCH", path, payload)).statusCode).toBe(409);
      expect(
        await result(
          call("PATCH", path, { ...payload, version: 1, widthMm: null }),
        ),
      ).toMatchObject({ version: 2, volumeMm3: null });
    });

    it("applies group logistics defaults until an explicit variant override and supports resetting them", async () => {
      const axisGroup = await result<{ id: string }>(
        call("POST", "/attribute-groups", {
          code: "AP0408-AXES",
          name: "Synthetic logistics axes",
        }),
      );
      const axis = await result<{ id: string }>(
        call("POST", "/attributes", {
          groupId: axisGroup.id,
          code: "AP0408-SIZE",
          name: "Size",
          kind: "single",
          variantAxis: true,
        }),
      );
      const option = await result<{ id: string }>(
        call("POST", `/attributes/${axis.id}/options`, {
          code: "LARGE",
          name: "Large",
        }),
      );
      const { group } = await result<{
        group: { id: string; version: number };
      }>(
        call("POST", "/variant-groups", {
          code: "AP0408-FAMILY",
          name: "Synthetic logistics family",
          baseUnitCode: "piece",
          axisIds: [axis.id],
        }),
      );
      const groupPath = `/variant-groups/${group.id}`;
      const {
        variants: [variant],
      } = await result<{ variants: { articleId: string }[] }>(
        call("POST", groupPath + "/apply", {
          version: group.version,
          variants: [{ optionIds: [option.id], sku: "AP0408-VARIANT" }],
        }),
      );
      const articlePath = `/articles/${variant!.articleId}`;
      const path = articlePath + "/logistics";
      const article = await result<{ version: number }>(call("GET", articlePath));
      await result(
        call("PATCH", articlePath, {
          version: article.version,
          units: [{
            unitCode: "carton",
            roles: ["packaging"],
            numerator: "6",
            denominator: "1",
          }],
        }),
      );
      expect(
        await result(
          call("PATCH", groupPath + "/logistics", {
            ...articleLogisticsFields,
            version: 0,
          }),
        ),
      ).toMatchObject({ groupId: group.id, version: 1, volumeMm3: 1_000_000 });
      expect(await result(call("GET", path))).toMatchObject({
        groupId: group.id,
        inheritedFromGroupId: group.id,
        version: 0,
        volumeMm3: 1_000_000,
        separatelyShipped: true,
      });
      expect(
        await result(
          call("PATCH", path, {
            ...articleLogisticsFields,
            version: 0,
            packages: [{
              unitCode: "carton",
              level: "carton",
              containsUnitCode: null,
              lengthMm: 300,
              widthMm: null,
              heightMm: null,
              shippingWeightGrams: null,
            }],
            widthMm: null,
            separatelyShipped: false,
          }),
        ),
      ).toMatchObject({
        groupId: group.id,
        inheritedFromGroupId: null,
        version: 1,
        volumeMm3: null,
        separatelyShipped: false,
      });
      await result(
        call("PATCH", groupPath + "/logistics", {
          ...articleLogisticsFields,
          version: 1,
          lengthMm: 400,
        }),
      );
      expect(await result(call("GET", path))).toMatchObject({
        lengthMm: 200,
        volumeMm3: null,
      });
      expect(
        await result(call("PATCH", path, { version: 1, inherit: true })),
      ).toMatchObject({
        inheritedFromGroupId: group.id,
        volumeMm3: 2_000_000,
        separatelyShipped: true,
        version: 2,
        packages: [
          expect.objectContaining({ unitCode: "carton", baseQuantity: 6, lengthMm: 300 }),
        ],
      });
      expect(
        (await call("PATCH", path, { version: 1, inherit: true })).statusCode,
      ).toBe(409);
    });

    it("governs project base units and converts standard and product packaging units exactly", async () => {
      const createdUnit = await result<{ code: string }>(
        call("POST", "/units", {
          code: "quarter-kg",
          label: "Quarter kilogram",
          dimension: "mass",
          factorNumerator: "1",
          factorDenominator: "4",
        }),
      );
      expect(createdUnit.code).toBe("quarter-kg");
      expect(await result(call("GET", "/units"))).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({ code: "kg", builtin: true }),
          expect.objectContaining({ code: "quarter-kg", builtin: false }),
        ]),
      });
      expect(
        (
          await call("POST", "/units", {
            code: "bad-unit",
            label: "Bad unit",
            dimension: "mass",
            factorNumerator: "1",
            factorDenominator: "0",
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await call(
            "POST",
            "/articles",
            {
              sku: "UNIT-FOREIGN",
              name: "Foreign custom code",
              baseUnitCode: "quarter-kg",
            },
            "owner",
            sibling,
          )
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await call(
            "POST",
            "/units",
            {
              code: "viewer-unit",
              label: "Viewer",
              dimension: "count",
              factorNumerator: "1",
              factorDenominator: "1",
            },
            "viewer",
          )
        ).statusCode,
      ).toBe(403);
      const packageBase = await result<Article>(
        call("POST", "/articles", {
          sku: "AP01-PACKAGE-BASE",
          name: "Package base",
          baseUnitCode: "carton",
        }),
      );
      const packagePath = "/articles/" + packageBase.id;
      const mixed = await call("PATCH", packagePath, {
        version: packageBase.version,
        units: [
          { unitCode: "m", roles: ["sale"], numerator: "1", denominator: "2" },
          {
            unitCode: "kg",
            roles: ["purchase"],
            numerator: "1",
            denominator: "3",
          },
        ],
      });
      expect(mixed.statusCode).toBe(400);
      expect(mixed.json()).toMatchObject({
        error: { code: "INVENTORY_UNIT_INCOMPATIBLE" },
      });
      expect(await result(call("GET", packagePath))).toMatchObject({
        units: [],
        version: packageBase.version,
      });
      const article = await result<Article>(
        call("POST", "/articles", {
          sku: "AP01-UNIT",
          name: "Measured product",
          baseUnitCode: "kg",
          location: "AP01 floor",
          activate: true,
        }),
      );
      const path = "/articles/" + article.id;
      const invalid = await call("PATCH", path, {
        version: article.version,
        units: [{ unitCode: "m", roles: ["sale"] }],
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json()).toMatchObject({
        error: { code: "INVENTORY_UNIT_INCOMPATIBLE" },
      });
      const saved = await result<Article>(
        call("PATCH", path, {
          version: article.version,
          units: [
            { unitCode: "g", roles: ["sale"] },
            { unitCode: "quarter-kg", roles: ["purchase"] },
            {
              unitCode: "carton",
              roles: ["sale", "packaging"],
              numerator: "12",
              denominator: "1",
            },
          ],
          identifiers: [
            {
              kind: "internal_barcode",
              value: "AP01-CARTON-BARCODE",
              unitCode: "carton",
            },
          ],
        }),
      );
      const packagingConflict = await call("PATCH", path, {
        version: saved.version,
        identifiers: [
          { kind: "internal_barcode", value: "ap01-unit", unitCode: "carton" },
        ],
      });
      expect(packagingConflict.statusCode).toBe(409);
      expect(packagingConflict.json()).toMatchObject({
        error: { code: "INVENTORY_IDENTIFIER_CONFLICT" },
      });
      expect(
        await result(
          call("GET", path + "/unit-conversion?from=g&to=kg&quantity=12.5"),
        ),
      ).toEqual({ numerator: "1", denominator: "80" });
      expect(
        await result(
          call(
            "GET",
            path + "/unit-conversion?from=carton&to=quarter-kg&quantity=0.1",
          ),
        ),
      ).toEqual({ numerator: "24", denominator: "5" });
      expect(
        (await call("PATCH", "/units/quarter-kg", { factorNumerator: "2" }))
          .statusCode,
      ).toBe(409);
      expect((await call("DELETE", "/units/quarter-kg")).statusCode).toBe(409);
      expect(
        (await call("PATCH", path, { version: saved.version, units: [] }))
          .statusCode,
      ).toBe(409);
      expect(
        (
          await call("PATCH", path, {
            version: saved.version,
            baseUnitCode: "g",
          })
        ).statusCode,
      ).toBe(400);
      expect(await result(call("GET", path))).toMatchObject({
        id: article.id,
        unit: "kg",
        baseUnitCode: "kg",
        positions: article.positions,
      });
      await result(
        call("PATCH", path, {
          version: saved.version,
          identifiers: [],
          units: [],
        }),
      );
      expect(
        await result(
          call("PATCH", "/units/quarter-kg", { label: "Quarter kilo" }),
        ),
      ).toMatchObject({ label: "Quarter kilo" });
      expect(await result(call("DELETE", "/units/quarter-kg"))).toEqual({
        deleted: true,
      });
    });
    it("keeps project isolation, role checks and module activation authoritative", async () => {
      const article = await create("AUTH-100");
      expect(
        (
          await call(
            "GET",
            `/articles/${article.id}`,
            undefined,
            "owner",
            sibling,
          )
        ).statusCode,
      ).toBe(404);
      expect(
        (await call("GET", "/articles", undefined, "owner", foreign))
          .statusCode,
      ).toBe(404);
      const disabledReply = await call(
        "GET",
        "/articles",
        undefined,
        "owner",
        disabled,
      );
      expect(disabledReply.statusCode).toBe(404);
      expect(disabledReply.json()).toMatchObject({
        error: { code: "MODULE_DISABLED" },
      });
      expect(
        (
          await call(
            "PATCH",
            `/articles/${article.id}`,
            { version: article.version, name: "Unauthorized" },
            "viewer",
          )
        ).statusCode,
      ).toBe(403);
      const outside = await result<{ id: string }>(
        call(
          "POST",
          "/categories",
          { name: "Outside", parentId: null, sortOrder: 0 },
          "owner",
          sibling,
        ),
      );
      expect(
        (
          await call("PATCH", `/articles/${article.id}`, {
            version: article.version,
            categoryIds: [outside.id],
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await call("POST", "/categories", {
            name: "Invalid parent",
            parentId: outside.id,
            sortOrder: 0,
          })
        ).statusCode,
      ).toBe(404);
    });
    it("manages isolated warehouse locations and preserves stable position and movement references", async () => {
      remoteAddress = "198.18.35.40";
      type Bin = {
        id: string;
        warehouseId: string;
        code: string;
        version: number;
        legacyKey: string;
        occupiedPositions: number;
      };
      type Config = {
        warehouses: {
          id: string;
          code: string;
          version: number;
          defaultLocationId: string | null;
        }[];
        locations: Bin[];
        aliasWarnings: { kind: string; locationIds: string[] }[];
        defaultWarehouseId: string | null;
        canWrite: boolean;
      };
      type StoredArticle = Omit<Article, "positions"> & {
        defaultLocationId: string | null;
        effectiveDefaultLocationId: string | null;
        stockLocationPreferences: { locationId: string; pickRank: number }[];
        positions: {
          id: string;
          warehouseId: string;
          locationId: string;
          location: string;
        }[];
      };
      const config = (reply: ReturnType<typeof call>) => result<Config>(reply);
      const warehouse = async (code: string, project = projectId) => {
        const id = randomUUID();
        const body = { id, code, name: code, siteLabel: "Site A" };
        const created = await config(
          call("POST", "/warehouses", body, "owner", project),
        );
        expect(created.warehouses).toContainEqual(
          expect.objectContaining({ id, code, siteLabel: "Site A" }),
        );
        const replay = await config(
          call("POST", "/warehouses", body, "owner", project),
        );
        expect(replay.warehouses).toEqual(created.warehouses);
        return created.warehouses.find((row) => row.id === id)!;
      };
      const bin = async (
        warehouseId: string,
        code: string,
        parentId: string | null = null,
      ) => {
        const id = randomUUID();
        const response = await config(
          call("POST", `/warehouses/${warehouseId}/locations`, {
            id,
            code,
            name: code,
            parentId,
            volumeLitres: 2.5,
            maxWeightKg: 8.25,
          }),
        );
        return response.locations.find((row) => row.id === id)!;
      };
      const error = async (
        reply: ReturnType<typeof call>,
        status: number,
        code: string,
      ) => {
        const res = await reply;
        expect(res.statusCode, res.body).toBe(status);
        expect(res.json()).toMatchObject({ error: { code } });
      };

      expect(
        await config(call("GET", "/warehouses", undefined, "owner", sibling)),
      ).toMatchObject({
        defaultWarehouseId: null,
        canWrite: true,
      });
      const initialized = await config(
        call("POST", "/warehouses/initialize", {}),
      );
      const defaultBinId = initialized.warehouses.find(
        (row) => row.id === initialized.defaultWarehouseId,
      )?.defaultLocationId;
      expect(defaultBinId).toBeTruthy();
      expect(await config(call("POST", "/warehouses/initialize", {}))).toEqual(
        initialized,
      );
      expect(
        (await call("POST", "/warehouses/initialize", {}, "viewer")).statusCode,
      ).toBe(403);
      await error(
        call("GET", "/warehouses", undefined, "owner", disabled),
        404,
        "MODULE_DISABLED",
      );

      const north = await warehouse("AP04-NORTH");
      const south = await warehouse("AP04-SOUTH");
      const other = await warehouse("AP04-NORTH", sibling);
      const a = await bin(north.id, "A-01");
      const b = await bin(south.id, "A-01");
      const child = await bin(north.id, "A-02", a.id);
      await error(
        call("PATCH", `/locations/${a.id}`, {
          version: a.version,
          parentId: child.id,
        }),
        409,
        "STOCK_LOCATION_CYCLE",
      );
      await error(
        call("PATCH", `/locations/${a.id}`, {
          version: a.version,
          parentId: b.id,
        }),
        404,
        "NOT_FOUND",
      );
      await error(
        call("PATCH", `/warehouses/${other.id}`, {
          version: 1,
          name: "Foreign",
        }),
        404,
        "NOT_FOUND",
      );
      await error(
        call("POST", `/warehouses/${north.id}/locations`, {
          code: a.code,
          name: "Duplicate",
        }),
        409,
        "STOCK_LOCATION_CODE_CONFLICT",
      );

      const barcoded = await config(
        call("PATCH", `/locations/${b.id}`, {
          version: b.version,
          barcode: "00880012001",
        }),
      );
      const barcodedBin = barcoded.locations.find((row) => row.id === b.id)!;
      expect(barcodedBin).toMatchObject({
        barcode: "00880012001",
        volumeLitres: 2.5,
        maxWeightKg: 8.25,
      });
      await error(
        call("PATCH", `/locations/${a.id}`, {
          version: a.version,
          barcode: "00880012001",
        }),
        409,
        "STOCK_LOCATION_BARCODE_CONFLICT",
      );
      const article = await create("AP04-KEY", { activate: true });
      const sameSku = await result<Article>(
        call(
          "POST",
          "/articles",
          {
            sku: article.sku,
            name: "Same SKU",
            unit: "piece",
            activate: true,
          },
          "owner",
          sibling,
        ),
      );
      expect(sameSku.id).not.toBe(article.id);
      const articlePath = `/articles/${article.id}`;
      const settings = await result<StoredArticle>(
        call("PUT", `${articlePath}/default-location`, { locationId: a.id }),
      );
      expect(settings).toMatchObject({
        defaultLocationId: a.id,
        effectiveDefaultLocationId: a.id,
      });
      await result<StoredArticle>(
        call("PUT", `${articlePath}/stock-location-preference`, {
          locationId: a.id,
          pickRank: 10,
        }),
      );
      const positioned = await result<StoredArticle>(
        call("POST", `${articlePath}/positions`, { useDefault: true }),
      );
      const first = positioned.positions[0];
      expect(first).toMatchObject({
        warehouseId: north.id,
        locationId: a.id,
        location: a.legacyKey,
      });
      expect(positioned.stockLocationPreferences).toEqual([
        { locationId: a.id, pickRank: 10 },
      ]);
      const both = await result<StoredArticle>(
        call("POST", `${articlePath}/positions`, { locationId: b.id }),
      );
      expect(both.positions).toHaveLength(2);
      expect(
        (
          await result<StoredArticle>(
            call("POST", `${articlePath}/positions`, { locationId: a.id }),
          )
        ).positions,
      ).toEqual(both.positions);
      const rejected = await call(
        "POST",
        `/articles/${sameSku.id}/positions`,
        { locationId: a.id },
        "owner",
        sibling,
      );
      expect(rejected.statusCode).toBe(409);

      const movement = await result<{ id: string }>(
        call("POST", `/items/${first.id}/movements`, {
          externalKey: "ap04-receipt",
          kind: "receipt",
          delta: 3,
          reason: "Synthetic receipt",
        }),
      );
      await error(
        call("PATCH", `/locations/${a.id}`, {
          version: a.version,
          active: false,
        }),
        409,
        "STOCK_LOCATION_OCCUPIED",
      );
      await error(
        call("PATCH", `/warehouses/${north.id}`, {
          version: north.version,
          active: false,
        }),
        409,
        "WAREHOUSE_OCCUPIED",
      );
      const next = await config(
        call("PATCH", `/locations/${a.id}`, {
          version: a.version,
          name: "Renamed",
        }),
      );
      expect(next.locations.find((row) => row.id === a.id)).toMatchObject({
        occupiedPositions: 1,
        legacyKey: first.location,
      });
      await error(
        call("PATCH", `/locations/${a.id}`, {
          version: a.version,
          name: "Stale",
        }),
        409,
        "VERSION_CONFLICT",
      );
      const ledger = await scoped(workspaceId, projectId, (tx) =>
        tx.financeStockMovement.findUnique({ where: { id: movement.id } }),
      );
      expect(ledger).toMatchObject({ itemId: first.id, delta: 3 });

      const northQuery = await result<{
        items: { id: string; onHand: number }[];
      }>(call("GET", `/articles?warehouseId=${north.id}`));
      expect(northQuery.items).toMatchObject([{ id: article.id, onHand: 3 }]);
      const southQuery = await result<{
        items: { id: string; onHand: number }[];
      }>(call("GET", `/articles?locationId=${b.id}`));
      expect(southQuery.items).toMatchObject([{ id: article.id, onHand: 0 }]);
      const mismatched = await result<{ items: unknown[] }>(
        call("GET", `/articles?warehouseId=${north.id}&locationId=${b.id}`),
      );
      expect(mismatched.items).toEqual([]);

      await result<StoredArticle>(
        call("PUT", `${articlePath}/default-location`, { locationId: b.id }),
      );
      await config(
        call("PATCH", `/locations/${b.id}`, {
          version: barcodedBin.version,
          active: false,
        }),
      );
      const fallback = await result<StoredArticle>(call("GET", articlePath));
      expect(fallback).toMatchObject({
        defaultLocationId: b.id,
        effectiveDefaultLocationId: defaultBinId,
      });

      const [legacyA, legacyB] = await Promise.all([
        result<StoredArticle>(
          call("POST", `${articlePath}/positions`, { location: "AP04 Legacy" }),
        ),
        result<StoredArticle>(
          call("POST", `${articlePath}/positions`, { location: "ap04 legacy" }),
        ),
      ]);
      const aliasCatalog = await config(call("GET", "/warehouses"));
      const aliasIds = aliasCatalog.locations
        .filter((row) => row.legacyKey.toLowerCase() === "ap04 legacy")
        .map((row) => row.id);
      expect(aliasIds).toHaveLength(2);
      expect(aliasCatalog.aliasWarnings).toContainEqual({
        kind: "collision",
        locationIds: aliasIds,
      });
      expect(
        legacyA.positions.find((row) => row.location === "AP04 Legacy")
          ?.locationId,
      ).not.toBe(
        legacyB.positions.find((row) => row.location === "ap04 legacy")
          ?.locationId,
      );

      const beforeRace = await result<StoredArticle>(
        call("POST", `${articlePath}/positions`, { locationId: child.id }),
      );
      const racePosition = beforeRace.positions.find(
        (row) => row.locationId === child.id,
      )!;
      const [archive, receipt] = await Promise.all([
        call("PATCH", `/locations/${child.id}`, {
          version: child.version,
          active: false,
        }),
        call("POST", `/items/${racePosition.id}/movements`, {
          externalKey: "ap04-racing-receipt",
          kind: "receipt",
          delta: 1,
          reason: "Synthetic competing receipt",
        }),
      ]);
      expect([archive.statusCode, receipt.statusCode].sort()).toEqual([
        200, 409,
      ]);
    });
    it("books, expires and releases Inventory holds with scoped stable ledger pages", async () => {
      remoteAddress = "198.18.35.31";
      const article = await create("AP0402-HOLD", {
        activate: true,
        location: "AP04 holds",
      });
      const { id: itemId } = article.positions[0]!;
      const stockPath = `/stock-items/${itemId}`;
      type Receipt = {
        hold: { id: string; status: string };
        movementId: string;
      };
      const at = new Date();
      const expiresAt = new Date(+at + 3600000);
      const reservation = {
        externalKey: "ap04-temporary",
        kind: "reservation",
        quantity: 2,
        reference: "Synthetic timed reservation",
        expiresAt: expiresAt.toISOString(),
      };
      const block = {
        externalKey: "ap04-block",
        kind: "block",
        quantity: 1,
        reference: "Synthetic manual block",
      };
      await result(
        call("POST", `/items/${itemId}/movements`, {
          externalKey: "ap04-receive",
          kind: "receipt",
          delta: 10,
          reason: "Synthetic receipt",
        }),
      );
      await scoped(workspaceId, projectId, (tx) =>
        tx.financeStockItem.update({
          where: { id: itemId },
          data: { inspectionOnHand: 3 },
        }),
      );
      expect(
        (
          await call("POST", `${stockPath}/holds`, {
            ...block,
            reference: "x".repeat(161),
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (await call("POST", `${stockPath}/holds`, block, "viewer")).statusCode,
      ).toBe(403);
      expect(
        (await call("GET", `${stockPath}/history`, undefined, "owner", sibling))
          .statusCode,
      ).toBe(404);
      expect(
        (await call("GET", `${stockPath}/holds`, undefined, "owner", disabled))
          .statusCode,
      ).toBe(404);
      const blocked = await result<Receipt>(
        call("POST", `${stockPath}/holds`, block),
      );
      const held = await result<Receipt>(
        call("POST", `${stockPath}/holds`, reservation),
      );
      expect(
        await result(call("POST", `${stockPath}/holds`, reservation)),
      ).toEqual(held);
      expect(
        (
          await call("POST", `${stockPath}/holds`, {
            ...reservation,
            quantity: 3,
          })
        ).json().error.code,
      ).toBe("RETRY_CONFLICT");
      const loaded = await result<Article>(
        call("GET", `/articles/${article.id}`),
      );
      expect(loaded.positions[0]).toMatchObject({
        onHand: 10,
        physicalOnHand: 13,
        inspectionOnHand: 3,
        reserved: 2,
        blocked: 1,
        available: 7,
        publishable: 7,
      });
      const { items: list } = await result<{ items: { id: string }[] }>(
        call("GET", "/articles?q=AP0402-HOLD"),
      );
      expect(list[0]).toMatchObject({
        id: article.id,
        reserved: 2,
        blocked: 1,
        available: 7,
        physicalOnHand: 13,
      });
      expect(
        (
          await call("POST", `/items/${itemId}/movements`, {
            externalKey: "ap04-improper-withdrawal",
            kind: "withdrawal",
            delta: -8,
            reason: "Synthetic withdrawal",
          })
        ).json().error.code,
      ).toBe("STOCK_UNAVAILABLE");
      const { expireStockHolds } =
        await import("../src/modules/inventory/stock-holds.ts");
      const scope = {
        workspaceId,
        projectId,
        userId: "worker",
        role: "owner" as const,
      };
      expect(
        await scoped(workspaceId, projectId, (tx) =>
          expireStockHolds(tx, scope, expiresAt),
        ),
      ).toBe(1);
      expect(
        await scoped(workspaceId, projectId, (tx) =>
          expireStockHolds(tx, scope, expiresAt),
        ),
      ).toBe(0);
      expect(
        await result(call("POST", `${stockPath}/holds`, reservation)),
      ).toEqual(held);
      const releasePath = `${stockPath}/holds/${blocked.hold.id}/release`;
      const release = await result<Receipt>(
        call("POST", releasePath, { externalKey: "ap04-release" }),
      );
      expect(
        await result(
          call("POST", releasePath, { externalKey: "ap04-release" }),
        ),
      ).toEqual(release);
      expect(
        (await result<{ items: unknown[] }>(call("GET", `${stockPath}/holds`)))
          .items,
      ).toEqual([]);

      type History = {
        items: { id: string; reversesMovementId: string | null }[];
        nextCursor: string | null;
      };
      const page = await result<History>(
        call("GET", `/articles/${article.id}/history?limit=2`),
      );
      expect(page.items).toHaveLength(2);
      expect(page.items).toContainEqual(
        expect.objectContaining({
          id: release.movementId,
          reversesMovementId: blocked.movementId,
        }),
      );
      expect(page.items).toContainEqual(
        expect.objectContaining({
          kind: "hold_expired",
          reversesMovementId: held.movementId,
        }),
      );
      const next = await result<History>(
        call("GET", `${stockPath}/history?limit=2&cursor=${page.nextCursor}`),
      );
      expect(next.items).toHaveLength(2);
      expect(
        new Set([...page.items, ...next.items].map(({ id }) => id)).size,
      ).toBe(4);
    });
  },
);
