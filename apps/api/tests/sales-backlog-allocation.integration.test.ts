import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, type DbTx } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import {
  salesBacklogAllocationReceiptView,
  salesBacklogAllocationView,
  type SalesBacklogBook,
  type SalesBacklogSelection,
} from "../../../packages/schemas/src/sales-backlog.ts";
import {
  activateNewArticle,
  addTaxClass,
} from "../src/modules/inventory/article-master.ts";
import {
  createArticle,
  patchArticle,
} from "../src/modules/inventory/articles.ts";
import { activateBom, saveBomDraft } from "../src/modules/inventory/bundles.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import {
  acceptOffer,
  cancelRemainder,
  createOffer,
  createOrder,
  reserve,
} from "../src/modules/sales/service.ts";
import { approveOrderRevision, previewOrderRevision } from "../src/modules/sales/order-revisions.ts";
import { readStockRedistributionSettings, saveStockRedistributionSettings, stockRedistributionJob } from "../src/modules/sales/released-stock.ts";
import { readOrderReservations, setOrderReservation } from "../src/modules/sales/order-reservations.ts";
import { workerProcess } from "../../worker/tests/support/worker-process.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "editor" | "viewer" | "outsider";
const path = "/sales/backlog/allocation";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.15 Sales backlog allocation",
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
        ["owner", "editor", "viewer", "outsider"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${168 + index}`,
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
      operation: "preview" | "book",
      payload: SalesBacklogSelection | SalesBacklogBook,
      actor: Actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/finance${path}/${operation}`,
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

    async function denied(
      response: ReturnType<typeof request>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    async function receive(itemId: string, delta: number) {
      await fixture.run((tx, s) =>
        moveStock(tx, s, itemId, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta,
          reason: "Synthetic backlog receipt",
        }),
      );
    }

    async function stock(onHand = 0) {
      const { id } = await fixture.run((tx, s) =>
        createStockItem(tx, s, {
          sku: randomUUID(),
          variant: "Synthetic backlog article",
          unit: "piece",
          location: "AP08.15",
        }),
      );
      if (onHand) await receive(id, onHand);
      return id;
    }

    function order(
      source: string | { articleId: string; setLocation: string },
      quantity: number | string,
      unitCode?: string,
    ) {
      return fixture.run(async (tx, s) => {
        const template = fixture.offerInput;
        const { itemId: _templateItem, ...templateLine } =
          template.snapshot.lines[0]!;
        const offer = await createOffer(tx, s, {
          ...template,
          externalKey: randomUUID(),
          snapshot: {
            ...template.snapshot,
            lines: [
              {
                ...templateLine,
                ...(typeof source === "string" ? { itemId: source } : source),
                quantity,
                ...(unitCode && { unitCode }),
              },
            ],
          },
        });
        await acceptOffer(tx, s, offer.id);
        return createOrder(tx, s, offer.id);
      });
    }

    function select(row: Awaited<ReturnType<typeof order>>) {
      return { orderId: row.id, lineId: row.lines[0]!.id };
    }

    async function preview(lines: SalesBacklogSelection["lines"]) {
      return salesBacklogAllocationView.parse(
        await okay(request("preview", { lines })),
      );
    }

    async function book(input: SalesBacklogBook) {
      return salesBacklogAllocationReceiptView.parse(
        await okay(request("book", input)),
      );
    }

    function warehouse(itemId: string) {
      return fixture.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({
          where: { id: itemId },
          select: { onHand: true, reserved: true, version: true },
        }),
      );
    }

    function ledger(itemId: string) {
      return fixture.run((tx) =>
        tx.financeStockMovement.findMany({
          where: { itemId, kind: "reservation" },
          select: { reason: true, reservedDelta: true },
          orderBy: { reason: "asc" },
        }),
      );
    }

    function committedLines(ids: string[]) {
      return fixture.run(async (tx) => {
        const rows = await tx.financeSaleLine.findMany({
          where: { id: { in: ids } },
          select: { id: true, reserved: true, delivered: true },
        });
        return rows.map(({ id, reserved, delivered }) => ({
          id,
          reserved: reserved.toString(),
          delivered: delivered.toString(),
        }));
      });
    }

    it("allocates a receipt of five against eight needed and replays the original group once", async () => {
      const itemId = await stock();
      const a = await order(itemId, 4);
      const b = await order(itemId, 4);
      const [first, second] = [a, b]
        .sort(
          (x, y) =>
            x.createdAt.getTime() - y.createdAt.getTime() ||
            x.id.localeCompare(y.id),
        )
        .map(select);
      const lines = [second!, first!];
      const empty = await preview(lines);
      expect(empty.items.map(({ allocate }) => allocate)).toEqual([0, 0]);
      await denied(
        request("book", {
          lines,
          externalKey: randomUUID(),
          approvalHash: empty.approvalHash,
        }),
        409,
        "BACKLOG_ALLOCATION_UNAVAILABLE",
      );

      await receive(itemId, 5);
      const before = await warehouse(itemId);
      const reviewed = await preview(lines);
      expect(reviewed.items).toMatchObject([
        { ...first, open: 4, reserved: 0, allocate: 4, target: 4 },
        { ...second, open: 4, reserved: 0, allocate: 1, target: 1 },
      ]);
      expect(await warehouse(itemId)).toEqual(before);
      expect(await ledger(itemId)).toEqual([]);

      const input = {
        lines,
        approvalHash: reviewed.approvalHash,
        externalKey: randomUUID(),
      };
      const receipt = await book(input);
      expect(receipt).toEqual({ ...reviewed, externalKey: input.externalKey });
      expect(await warehouse(itemId)).toMatchObject({ onHand: 5, reserved: 5 });
      expect(await ledger(itemId)).toHaveLength(2);
      expect(await committedLines(lines.map(({ lineId }) => lineId))).toEqual(
        expect.arrayContaining([
          { id: first!.lineId, reserved: "4", delivered: "0" },
          { id: second!.lineId, reserved: "1", delivered: "0" },
        ]),
      );
      expect(await book({ ...input, lines: [...lines].reverse() })).toEqual(
        receipt,
      );
      await denied(
        request("book", { ...input, lines: [lines[0]!] }),
        409,
        "RETRY_CONFLICT",
      );
      expect(await ledger(itemId)).toHaveLength(2);
    });

    it("rejects stale grouped stock and atomically books a fresh allocation", async () => {
      const itemId = await stock(5);
      const first = select(await order(itemId, 4));
      const second = select(await order(itemId, 4));
      const third = select(await order(itemId, 4));
      const lines = [second, third];
      const stale = await preview(lines);
      const competing = await preview([first]);
      await book({
        lines: [first],
        approvalHash: competing.approvalHash,
        externalKey: randomUUID(),
      });
      const staleRequest = {
        lines,
        approvalHash: stale.approvalHash,
        externalKey: randomUUID(),
      };
      await denied(
        request("book", staleRequest),
        409,
        "BACKLOG_ALLOCATION_CHANGED",
      );
      expect(await warehouse(itemId)).toMatchObject({ onHand: 5, reserved: 4 });
      expect(await ledger(itemId)).toEqual([
        { reason: first.orderId, reservedDelta: 4 },
      ]);
      expect(await committedLines(lines.map(({ lineId }) => lineId))).toEqual(
        expect.arrayContaining(
          lines.map(({ lineId }) => ({
            id: lineId,
            reserved: "0",
            delivered: "0",
          })),
        ),
      );
      const renewed = await preview(lines);
      expect(renewed.items.map(({ allocate }) => allocate)).toEqual([1, 0]);
      await book({
        ...staleRequest,
        approvalHash: renewed.approvalHash,
        externalKey: randomUUID(),
      });
      expect(await warehouse(itemId)).toMatchObject({ onHand: 5, reserved: 5 });
    });

    it.each(["amendment", "cancellation"] as const)(
      "leaves stock released by %s available until the competing backlog is booked manually",
      async (kind) => {
        vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "true");
        try {
          const itemId = await stock(4);
          const source = await order(itemId, 4);
          const sourceLineId = source.lines[0]!.id;
          await fixture.run((tx, s) =>
            reserve(tx, s, source.id, {
              externalKey: randomUUID(),
              lines: [{ lineId: sourceLineId, quantity: 4 }],
            }),
          );
          const target = select(await order(itemId, 4));
          expect((await preview([target])).items).toMatchObject([{ allocate: 0 }]);
          await fixture.run(async (tx, s) => {
            const { version } = await tx.financeSaleOrder.findFirstOrThrow({
              where: { projectId: s.projectId, id: source.id },
            });
            const revision = {
              kind, expectedVersion: version, reason: "Synthetic demand reduced",
              lines: [kind === "amendment" ? { lineId: sourceLineId, openQuantity: 2 } : { lineId: sourceLineId, quantity: 2 }],
            };
            const { approvalHash } = await previewOrderRevision(tx, s, source.id, revision);
            await approveOrderRevision(tx, s, source.id, {
              ...revision, approvalHash, externalKey: randomUUID(), confirmed: true,
            });
          });
          expect(await warehouse(itemId)).toMatchObject({ onHand: 4, reserved: 2 });
          const allocation = await preview([target]);
          expect(allocation.items).toMatchObject([{ ...target, reserved: 0, allocate: 2 }]);
          const command = { lines: [target], approvalHash: allocation.approvalHash, externalKey: randomUUID() };
          const first = await book(command);
          expect(await book(command)).toEqual(first);
          expect(await warehouse(itemId)).toMatchObject({ onHand: 4, reserved: 4 });
          expect(await committedLines([target.lineId])).toMatchObject([{ reserved: "2" }]);
        } finally {
          vi.stubEnv("ORBIT_SALES_AUTO_RESERVE_RECEIPTS", "false");
        }
      },
    );

    it("allocates an exact fractional sale unit from whole physical stock", async () => {
      const itemId = await fixture.run(async (tx, s) => {
        const article = await createArticle(tx, s, {
          sku: randomUUID(),
          name: "Synthetic carton backlog",
          baseUnitCode: "piece",
          location: "AP08.15 cartons",
          activate: true,
        });
        await patchArticle(tx, s, article.id, {
          version: article.version,
          units: [
            {
              unitCode: "carton",
              roles: ["sale", "packaging"],
              numerator: "10",
              denominator: "1",
            },
          ],
        });
        return article.positions[0]!.id;
      });
      await receive(itemId, 6);
      const lines = [select(await order(itemId, "1.5", "carton"))];
      const reviewed = await preview(lines);
      expect(reviewed.items).toMatchObject([
        { unit: "carton", open: "1.5", allocate: "0.6", target: "0.6" },
      ]);
      await book({
        lines,
        approvalHash: reviewed.approvalHash,
        externalKey: randomUUID(),
      });
      expect(await warehouse(itemId)).toMatchObject({ onHand: 6, reserved: 6 });
      expect(await ledger(itemId)).toEqual([
        { reason: lines[0]!.orderId, reservedDelta: 6 },
      ]);
    });

    it("shares the budget of a frozen Set component and its ordinary stock line", async () => {
      async function recipe(
        tx: DbTx,
        s: Scope,
        bundleId: string,
        partId: string,
      ) {
        const saved = await saveBomDraft(tx, s, bundleId, {
          description: null,
          validUntil: null,
          components: [
            { articleId: partId, quantity: "2", unitCode: "piece", note: null },
          ],
        });
        const draft = saved.versions.find(({ status }) => status === "draft")!;
        await activateBom(tx, s, bundleId, draft.revision);
      }

      const location = "AP08.15 frozen kit";
      const kit = await fixture.run(async (tx, s) => {
        const taxClass = await addTaxClass(tx, s, {
          code: "AP08-15-STD",
          name: "Synthetic allocation Set class",
        });
        async function part() {
          return createArticle(tx, s, {
            sku: randomUUID(),
            name: "Synthetic backlog Set component",
            baseUnitCode: "piece",
            location,
            activate: true,
            master: { taxClassId: taxClass.id },
          });
        }
        const original = await part();
        const replacement = await part();
        const bundle = await createArticle(tx, s, {
          sku: randomUUID(),
          name: "Synthetic backlog Set",
          baseUnitCode: "piece",
          master: { articleType: "bundle", taxClassId: taxClass.id },
        });
        await recipe(tx, s, bundle.id, original.id);
        await activateNewArticle(tx, s, bundle.id);
        return {
          bundleId: bundle.id,
          originalId: original.positions[0]!.id,
          replacementId: replacement.id,
          replacementStockId: replacement.positions[0]!.id,
        };
      });
      const bundle = select(
        await order({ articleId: kit.bundleId, setLocation: location }, 2),
      );
      const part = select(await order(kit.originalId, 3));
      await fixture.run((tx, s) =>
        recipe(tx, s, kit.bundleId, kit.replacementId),
      );
      await receive(kit.originalId, 5);
      await receive(kit.replacementStockId, 12);
      const lines = [part, bundle];
      const reviewed = await preview(lines);
      expect(reviewed.items).toMatchObject([
        { ...bundle, unit: "piece", allocate: 2 },
        { ...part, unit: "piece", allocate: 1 },
      ]);
      await book({
        lines,
        approvalHash: reviewed.approvalHash,
        externalKey: randomUUID(),
      });
      expect(await warehouse(kit.originalId)).toMatchObject({
        onHand: 5,
        reserved: 5,
      });
      expect(await warehouse(kit.replacementStockId)).toMatchObject({
        onHand: 12,
        reserved: 0,
      });
      expect(await ledger(kit.originalId)).toEqual(
        expect.arrayContaining([
          { reason: bundle.orderId, reservedDelta: 4 },
          { reason: part.orderId, reservedDelta: 1 },
        ]),
      );
    });

    function setRedistribution(enabled: boolean) {
      return fixture.run(async (tx, s) => {
        const { version } = await readStockRedistributionSettings(tx, s);
        return saveStockRedistributionSettings(tx, s, { enabled, version });
      });
    }

    async function jobsForReleasedStock() {
      return fixture.run(async (tx, s) => {
        const jobs = await tx.entity.findMany({
          where: { workspaceId: s.workspaceId, projectId: s.projectId, kind: "jobs",
            data: { path: ["topic"], equals: "sales-stock-redistribution" } },
        });
        return jobs.map(({ id, data }) => ({ jobId: id, job: data as Record<string, unknown>, executionMode: "test" as const,
          scope: { ...s, role: "owner" as const, userId: "worker" } }));
      });
    }

    it("allocates released stock after commit without refilling the source line and replays once", async () => {
      const itemId = await stock(5);
      const source = select(await order(itemId, 5));
      const first = select(await order(itemId, 3));
      const second = select(await order(itemId, 4));
      const reserveAt = (quantity: number) => fixture.run(async (tx, s) => {
        const { version } = (await readOrderReservations(tx, s, source.orderId)).lines[0]!;
        return { version, lineId: source.lineId, quantity, externalKey: randomUUID() };
      });
      const set = (input: Awaited<ReturnType<typeof reserveAt>>) =>
        fixture.run((tx, s) => setOrderReservation(tx, s, source.orderId, input));
      expect(await fixture.run(readStockRedistributionSettings)).toEqual({ enabled: false, version: 0 });
      await set(await reserveAt(5));
      await set(await reserveAt(4));
      expect(await jobsForReleasedStock()).toHaveLength(0);
      await set(await reserveAt(5));

      await setRedistribution(true);
      try {
        const input = await reserveAt(1);
        await set(input);
        await set(input);
        const [job] = await jobsForReleasedStock();
        expect(job).toBeDefined();
        expect(await warehouse(itemId)).toMatchObject({ onHand: 5, reserved: 1 });
        await Promise.all([stockRedistributionJob.handler(job!), stockRedistributionJob.handler(job!)]);
        const amounts = new Map((await committedLines([source.lineId, first.lineId, second.lineId])).map(({ id, reserved }) => [id, reserved]));
        expect([...amounts.entries()].sort()).toEqual([[source.lineId, "1"], [first.lineId, "3"], [second.lineId, "1"]].sort());
        expect(await warehouse(itemId)).toMatchObject({ onHand: 5, reserved: 5 });
        expect((await ledger(itemId)).filter(({ reason }) => reason === first.orderId)).toHaveLength(1);
      } finally {
        await setRedistribution(false);
      }
    });

    it("redistributes a reduction through the approved order-revision path", async () => {
      const itemId = await stock(4);
      const source = select(await order(itemId, 4));
      const target = select(await order(itemId, 4));
      const known = new Set((await jobsForReleasedStock()).map(({ jobId }) => jobId));
      await setRedistribution(true);
      try {
        await fixture.run(async (tx, s) => {
          await reserve(tx, s, source.orderId, {
            externalKey: randomUUID(), lines: [{ lineId: source.lineId, quantity: 4 }],
          });
          const order = await tx.financeSaleOrder.findUniqueOrThrow({ where: { id: source.orderId } });
          const input = {
            kind: "amendment" as const, expectedVersion: order.version, reason: "Synthetic approved reduction",
            lines: [{ lineId: source.lineId, openQuantity: 2 }],
          };
          const { approvalHash } = await previewOrderRevision(tx, s, source.orderId, input);
          const confirmed = { ...input, confirmed: true, approvalHash, externalKey: randomUUID() };
          await approveOrderRevision(tx, s, source.orderId, confirmed);
          await approveOrderRevision(tx, s, source.orderId, confirmed);
        });
        expect(await warehouse(itemId)).toMatchObject({ reserved: 2 });
        const jobs = (await jobsForReleasedStock()).filter(({ jobId }) => !known.has(jobId));
        expect(jobs).toHaveLength(1);
        await stockRedistributionJob.handler(jobs[0]!);
        expect(await committedLines([target.lineId])).toMatchObject([{ reserved: "2" }]);
      } finally {
        await setRedistribution(false);
      }
    });

    it("allocates only the still-free quantity after an intervening reservation and respects disabling", async () => {
      const itemId = await stock(4);
      const source = select(await order(itemId, 4));
      const backlog = select(await order(itemId, 4));
      const newcomer = select(await order(itemId, 3));
      const existing = new Set((await jobsForReleasedStock()).map(({ jobId }) => jobId));
      await setRedistribution(true);
      try {
        await fixture.run((tx, s) => reserve(tx, s, source.orderId, {
          externalKey: randomUUID(), lines: [{ lineId: source.lineId, quantity: 4 }],
        }));
        await fixture.run((tx, s) => cancelRemainder(tx, s, source.orderId));
        await fixture.run((tx, s) => reserve(tx, s, newcomer.orderId, {
          externalKey: randomUUID(), lines: [{ lineId: newcomer.lineId, quantity: 3 }],
        }));
        const [job] = (await jobsForReleasedStock()).filter(({ jobId }) => !existing.has(jobId));
        expect(job).toBeDefined();
        await stockRedistributionJob.handler(job!);
        expect(await warehouse(itemId)).toMatchObject({ onHand: 4, reserved: 4 });
        expect(await committedLines([backlog.lineId])).toMatchObject([{ reserved: "1" }]);

        const beforeDisable = new Set((await jobsForReleasedStock()).map(({ jobId }) => jobId));
        await fixture.run((tx, s) => cancelRemainder(tx, s, newcomer.orderId));
        const [queued] = (await jobsForReleasedStock()).filter(({ jobId }) => !beforeDisable.has(jobId));
        expect(queued).toBeDefined();
        await setRedistribution(false);
        await stockRedistributionJob.handler(queued!);
        expect(await warehouse(itemId)).toMatchObject({ onHand: 4, reserved: 1 });
      } finally {
        await setRedistribution(false);
      }
    });

    it("fences jobs disabled or paused before dispatch and only redistributes a fresh release on reactivation", async () => {
      const itemId = await stock(6);
      const sources = [];
      for (let index = 0; index < 3; index++) sources.push(select(await order(itemId, 2)));
      const target = select(await order(itemId, 6));
      const [disabled, paused, fresh] = sources;
      const worker = workerProcess("orbit-wf10-2-redistribute");
      const pause = async (value: boolean) => {
        await authDb.project.update({
          where: { id: fixture.projectId },
          data: { paused: value, workDueAt: new Date(0) },
        });
      };
      const reserveSource = (source: typeof target) => fixture.run((tx, s) =>
        reserve(tx, s, source.orderId, { externalKey: randomUUID(), lines: [{ lineId: source.lineId, quantity: 2 }] }),
      );
      const release = async (source: typeof target) => {
        const known = new Set((await jobsForReleasedStock()).map(({ jobId }) => jobId));
        await fixture.run((tx, s) => cancelRemainder(tx, s, source.orderId));
        const jobs = (await jobsForReleasedStock()).filter(({ jobId }) => !known.has(jobId));
        expect(jobs).toHaveLength(1);
        return jobs[0]!;
      };
      const stopped = (id: string, code: string) => worker.waitFor(() =>
        fixture.run(async (tx) => !!await tx.auditEvent.findFirst({
          where: { resourceId: id, action: "sales.backlog.release.stopped", metadata: { path: ["code"], equals: code } },
          select: { id: true },
        })),
      );
      try {
        for (const source of sources) await reserveSource(source);
        await setRedistribution(true);
        const old = await release(disabled!);
        await setRedistribution(false);
        await setRedistribution(true);
        worker.start(fixture.workspaceId);
        await stopped(old.job.resourceId as string, "SALES_STOCK_REDISTRIBUTION_STOPPED");
        await worker.stop();

        const interrupted = await release(paused!);
        await pause(true);
        worker.start(fixture.workspaceId);
        await stopped(interrupted.job.resourceId as string, "PROJECT_PAUSED");
        await worker.stop();

        await pause(false);
        expect(await committedLines([target.lineId])).toMatchObject([{ reserved: "0" }]);
        await release(fresh!);
        worker.start(fixture.workspaceId);
        await worker.waitFor(async () => (await committedLines([target.lineId]))[0]?.reserved === "2");
        expect(await warehouse(itemId)).toMatchObject({ onHand: 6, reserved: 2 });
        expect((await ledger(itemId)).filter(({ reason }) => reason === target.orderId)).toEqual([
          { reason: target.orderId, reservedDelta: 2 },
        ]);
      } finally {
        await worker.cleanup();
        await pause(false);
        await setRedistribution(false);
      }
    }, 90_000);

    it("checks source identity, current inventory rights, and receipt actor", async () => {
      const itemId = await stock(4);
      const first = select(await order(itemId, 4));
      const second = select(await order(itemId, 4));
      const lines = [first];
      const reviewed = await preview(lines);
      const input = {
        lines,
        approvalHash: reviewed.approvalHash,
        externalKey: randomUUID(),
      };
      await denied(
        request("preview", { lines: [{ ...first, lineId: second.lineId }] }),
        404,
        "NOT_FOUND",
      );
      await denied(request("book", input, "viewer"), 403, "FORBIDDEN");
      await denied(request("preview", { lines }, "outsider"), 404, "NOT_FOUND");
      await denied(
        request("preview", { lines }, "owner", fixture.otherProjectId),
        404,
        "NOT_FOUND",
      );

      const editorApproval = salesBacklogAllocationView.parse(
        await okay(request("preview", { lines }, "editor")),
      );
      expect(editorApproval.approvalHash).not.toBe(reviewed.approvalHash);
      const role = {
        workspaceId: fixture.workspaceId,
        projectId: fixture.projectId,
        userId: fixture.people.editor!.id,
        moduleId: "inventory",
        role: "none",
      };
      await authDb.projectMemberModuleRole.upsert({
        where: {
          projectId_userId_moduleId: {
            projectId: role.projectId,
            userId: role.userId,
            moduleId: role.moduleId,
          },
        },
        create: role,
        update: { role: role.role },
      });
      try {
        await denied(
          request(
            "book",
            { ...input, approvalHash: editorApproval.approvalHash },
            "editor",
          ),
          404,
          "MODULE_NOT_AVAILABLE",
        );
        expect(await ledger(itemId)).toEqual([]);
      } finally {
        await authDb.projectMemberModuleRole.deleteMany({
          where: {
            projectId: role.projectId,
            userId: role.userId,
            moduleId: role.moduleId,
          },
        });
      }
      await book(input);
      await denied(request("book", input, "editor"), 409, "RETRY_CONFLICT");
      expect(await ledger(itemId)).toHaveLength(1);
    });
  },
);
