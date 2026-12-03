import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped, type DbTx } from "../../../packages/db/src/index.ts";
import {
  purchasingPartnerOrdersView,
  purchasingPartnerPriceHistoryView,
  purchasingPartnerReliabilityView,
  purchasingPriceRevisionView,
} from "../../../packages/schemas/src/purchasing-partner-history.ts";
import type { PurchaseOrder } from "../../../packages/schemas/src/purchasing-orders.ts";
import { purchaseReceipt } from "../../../packages/schemas/src/purchasing-receipts.ts";
import type { PurchaseReplacement } from "../../../packages/schemas/src/purchasing-replacements.ts";
import type { SupplierReturn } from "../../../packages/schemas/src/purchasing-returns.ts";
import type {
  SupplierSource,
  SourcePrice,
  Supplier,
} from "../../../packages/schemas/src/purchasing.ts";
import { makeAuth } from "../src/auth.ts";
import { postCommittedPurchaseReceipt } from "../src/modules/inventory/contract.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

const actors = ["owner", "editor", "viewer", "outsider"] as const;
type Actor = (typeof actors)[number];
const modules = ["crm", "purchasing", "inventory"] as const;
type Module = (typeof modules)[number];
type Project = { workspaceId: string; projectId: string };
type Article = { id: string; version: number; positions: { id: string }[] };
type Reference = {
  article: Article;
  source: SupplierSource;
  price: SourcePrice;
};
const customerAddress = {
  name: "Synthetic Warehouse Contact",
  street: "Private synthetic receiving address 71",
  postalCode: "10115",
  city: "Berlin",
  country: "DE",
};
const currency = "EUR";
const carton = "partner-history-carton";
const base = "/purchasing";
const supplierPath = `${base}/suppliers`;
const drafts = `${base}/order-drafts`;
const orders = `${base}/orders`;
const types = ["orders", "prices", "reliability"] as const;
const today = new Date();
function utcDay(relativeDays: number) {
  return new Date(
    Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() + relativeDays,
    ),
  )
    .toISOString()
    .slice(0, 10);
}
const promiseDay = utcDay(-3);
const activePriceDay = utcDay(-40);
const historicalIssueAt = `${utcDay(-7)}T01:02:03.456Z`;
const fixtureRequestHash = createHash("sha256")
  .update("Synthetic historical fixture")
  .digest("hex");

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02 Purchasing order history and supplier metrics by CRM partner", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let primary: Project;
  let sibling: Project;
  let foreign: Project;
  let primarySupplier: Supplier;
  let otherSupplier: Supplier;
  let siblingPartner: string;
  let foreignPartner: string;
  let customerOnlyId: string;
  let articleReferences: [Reference, Reference];
  let timelyOrder: PurchaseOrder;
  let timelyReceipt: ReturnType<typeof purchaseReceipt.parse>;
  const seededOrders: PurchaseOrder[] = [];
  const users = new Map<Actor, { id: string; cookie: string }>();
  const workspaces: string[] = [];
  const run = <T>(work: (tx: DbTx) => Promise<T>, tenant = primary) =>
    scoped(tenant.workspaceId, tenant.projectId, work);

  function call(
    method: "GET" | "POST" | "PATCH",
    path: string,
    {
      payload,
      actor = "owner",
      tenant = primary,
    }: { payload?: object; actor?: Actor; tenant?: Project } = {},
  ) {
    return app.inject({
      method,
      url: `/api/projects/${tenant.projectId}${path}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: users.get(actor)!.cookie,
      },
      ...(payload ? { payload } : {}),
    });
  }

  function history(
    kind: (typeof types)[number],
    {
      partnerId = primarySupplier.partnerId,
      query = "",
      actor,
      tenant,
    }: {
      partnerId?: string;
      query?: string;
      actor?: Actor;
      tenant?: Project;
    } = {},
  ) {
    return call(
      "GET",
      `${base}/partners/${partnerId}/${kind}${query ? `?${query}` : ""}`,
      { actor, tenant },
    );
  }

  async function success<T>(response: ReturnType<typeof call>): Promise<T> {
    const result = await response;
    expect(result.statusCode, result.body).toBe(200);
    return result.json<T>();
  }

  async function projection(response: ReturnType<typeof call>) {
    const result = await response;
    expect(result.statusCode, result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    return result.json();
  }

  function partner(name: string, tenant = primary) {
    return run(async (tx) => {
      const row = await tx.financeCounterparty.create({
        data: {
          ...tenant,
          id: randomUUID(),
          name: `Synthetic Purchasing history ${name}`,
          normalizedName: `synthetic purchasing history ${name}`,
          roles: name === "customer" ? ["customer"] : ["supplier"],
        },
      });
      await tx.crmCompany.create({
        data: {
          ...tenant,
          id: randomUUID(),
          counterpartyId: row.id,
          externalKey: name,
          name: row.name,
        },
      });
      return row.id;
    }, tenant);
  }

  const registerSupplier = (partnerId: string, tenant = primary) =>
    success<Supplier>(
      call("POST", supplierPath, { payload: { partnerId }, tenant }),
    );
  const sourcePath = (supplier: Supplier, source: SupplierSource) =>
    `${supplierPath}/${supplier.id}/sources/${source.id}`;

  function appendPrice(
    supplier: Supplier,
    source: SupplierSource,
    version: number,
    options: {
      currency?: string;
      unitCode?: string;
      net?: string;
      validFrom?: string;
    } = {},
  ) {
    return success<SourcePrice>(
      call("POST", `${sourcePath(supplier, source)}/prices`, {
        payload: {
          version,
          currency,
          net: "12.345678",
          validFrom: activePriceDay,
          unitCode: "piece",
          ...options,
        },
      }),
    );
  }

  async function reference(article: Article, supplier: Supplier, sku: string) {
    const source = await success<SupplierSource>(
      call("POST", `${supplierPath}/${supplier.id}/sources`, {
        payload: { articleId: article.id, supplierSku: sku },
      }),
    );
    return {
      article,
      source,
      price: await appendPrice(supplier, source, source.version),
    };
  }

  const exactPricePath = (
    supplier: Supplier,
    source: SupplierSource,
    priceId: string,
  ) => `${sourcePath(supplier, source)}/prices/${priceId}`;

  async function issue(refs: Reference[], promisedDeliveryOn?: string) {
    const draft = await success<{ id: string }>(
      call("POST", drafts, {
        payload: {
          requestId: randomUUID(),
          supplierId: primarySupplier.id,
          currency,
          priceOn: utcDay(0),
          language: "en",
          lines: refs.map(({ price, source }) => ({
            sourceId: source.id,
            expectedSourceVersion: price.sourceVersion,
            expectedPriceId: price.id,
            unitCode: price.unitCode,
            quantity: "3",
          })),
        },
      }),
    );
    let order: PurchaseOrder;
    if (promisedDeliveryOn === utcDay(0)) {
      order = await success<PurchaseOrder>(
        call("POST", `${drafts}/${draft.id}/issue`, {
          payload: {
            requestId: randomUUID(),
            shipTo: customerAddress,
            promisedDeliveryOn,
          },
        }),
      );
    } else {
      // Append synthetic historical rows to the same draft, order and line
      // tables. The normal application role cannot rewrite issue timestamps.
      const id = await run(async (tx) => {
        const { lastNumber } = await tx.purchasingOrderNumber.upsert({
          where: { projectId: primary.projectId },
          create: { ...primary, lastNumber: 1 },
          update: { lastNumber: { increment: 1 } },
        });
        const issued = await tx.purchasingOrder.create({
          data: {
            ...primary,
            id: randomUUID(),
            draftId: draft.id,
            supplierId: primarySupplier.id,
            number: lastNumber,
            requestId: randomUUID(),
            requestHash: fixtureRequestHash,
            issuedBy: users.get("owner")!.id,
            issuedAt: new Date(historicalIssueAt),
            shipTo: customerAddress,
            promisedDeliveryOn: promisedDeliveryOn
              ? new Date(promisedDeliveryOn)
              : null,
          },
        });
        const snapshotLines = await tx.purchasingOrderDraftLine.findMany({
          where: { ...primary, draftId: draft.id },
        });
        await tx.purchasingOrderLine.createMany({
          data: snapshotLines.map(
            ({ id: draftLineId, position, articleId }) => ({
              ...primary,
              id: randomUUID(),
              orderId: issued.id,
              draftLineId,
              position,
              articleId,
              orderedBaseQuantity: 3,
            }),
          ),
        });
        return issued.id;
      });
      order = await success<PurchaseOrder>(call("GET", `${orders}/${id}`));
    }
    seededOrders.push(order);
    return order;
  }

  async function receipt(
    order: PurchaseOrder,
    at: string,
    ...quantities: Array<number | null>
  ) {
    const userId = users.get("owner")!.id;
    const requestId = randomUUID();
    await run(async (tx) => {
      const row = await tx.purchasingReceipt.create({
        data: {
          ...primary,
          id: randomUUID(),
          orderId: order.id,
          requestId,
          requestHash: fixtureRequestHash,
          receivedBy: userId,
          receivedAt: new Date(at),
        },
      });
      for (const [index, quantity] of quantities.entries()) {
        if (quantity === null) continue;
        const orderLine = order.lines[index]!;
        const { article } = articleReferences.find(
          ({ article }) => article.id === orderLine.articleId,
        )!;
        const line = await tx.purchasingReceiptLine.create({
          data: {
            ...primary,
            id: randomUUID(),
            orderId: order.id,
            receiptId: row.id,
            orderLineId: orderLine.id,
            stockPositionId: article.positions[0]!.id,
            quantity,
            stockQuantity: quantity,
          },
        });
        await postCommittedPurchaseReceipt(
          tx,
          { ...primary, userId, role: "owner" },
          line.id,
        );
      }
    });
    return purchaseReceipt.parse(
      await success(call("GET", `${orders}/${order.id}/receipts/${requestId}`)),
    );
  }

  function setModules(denied?: Module) {
    const defaults = defaultEntitlements();
    const granted = {
      ...defaults.license!.modules,
      purchasing: "active",
    } as const;

    const licenseModules = Object.fromEntries(
      Object.entries(granted).filter(([id]) => id !== denied),
    );
    setEntitlementsResolver(() => ({
      ...defaults,
      modulesAllowed: new Set(Object.keys(licenseModules)),
      license: { ...defaults.license!, modules: licenseModules },
    }));
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_PURCHASING: "true",
      ORBIT_CRM: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);

    setModules();
    app = await buildServer();

    for (const [index, actor] of actors.entries()) {
      const email = `ap02-purchasing-history-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Purchasing history ${actor}` },
      });
      const result = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 100}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(result.statusCode, result.body).toBe(200);
      const cookies = result.headers["set-cookie"];
      users.set(actor, {
        id: user.id,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((cookie) => cookie!.split(";")[0])
          .join("; "),
      });
    }

    async function workspace(name: string) {
      const row = await authDb.workspace.create({
        data: {
          name,
          members: {
            create: (["owner", "editor", "viewer"] as const).map((actor) => ({
              userId: users.get(actor)!.id,
              role: actor === "owner" ? "owner" : "viewer",
            })),
          },
        },
      });
      workspaces.push(row.id);
      return row.id;
    }

    async function project(workspaceId: string, name: string) {
      const { id: projectId } = await authDb.project.create({
        data: {
          workspaceId,
          name,
          members: {
            create: (["editor", "viewer"] as const).map((role) => ({
              userId: users.get(role)!.id,
              role,
            })),
          },
        },
      });
      const tenant = { workspaceId, projectId };
      await run(
        (tx) =>
          tx.projectModule.createMany({
            data: modules.map((moduleId) => ({
              ...tenant,
              moduleId,
              moduleVersion: "1.0.0",
              enabled: true,
            })),
          }),
        tenant,
      );
      return tenant;
    }

    const workspaceId = await workspace("Synthetic source metric workspace");
    primary = await project(workspaceId, "Source metric project");
    sibling = await project(workspaceId, "Sibling source project");
    foreign = await project(
      await workspace("Foreign metric workspace"),
      "Foreign source project",
    );
    siblingPartner = await partner("sibling", sibling);
    foreignPartner = await partner("foreign", foreign);
    await registerSupplier(siblingPartner, sibling);
    await registerSupplier(foreignPartner, foreign);

    primarySupplier = await registerSupplier(await partner("main"));
    otherSupplier = await registerSupplier(await partner("other"));
    customerOnlyId = await partner("customer");
    await success(
      call("POST", "/inventory/units", {
        payload: { code: carton, label: "Metric carton", dimension: "package" },
      }),
    );
    async function article(sku: string) {
      return success<Article>(
        call("POST", "/inventory/articles", {
          payload: {
            sku,
            name: sku,
            baseUnitCode: "piece",
            location: "Synthetic partner history bay",
            activate: true,
          },
        }),
      );
    }
    const first = await article("AP02-METRIC-FST");
    await success(
      call("PATCH", `/inventory/articles/${first.id}`, {
        payload: {
          version: first.version,
          units: [
            {
              unitCode: carton,
              roles: ["purchase"],
              numerator: "4",
              denominator: "1",
            },
          ],
        },
      }),
    );
    articleReferences = [
      await reference(first, primarySupplier, "AP02-HISTORY-FIRST"),
      await reference(
        await article("AP02-METRIC-SND"),
        primarySupplier,
        "AP02-HISTORY-SECOND",
      ),
    ];
    await reference(first, otherSupplier, "AP02-HISTORY-OTHER");

    timelyOrder = await issue(articleReferences, promiseDay);
    await receipt(timelyOrder, `${promiseDay}T09:00:00.000Z`, 3, 1);
    timelyReceipt = await receipt(
      timelyOrder,
      `${promiseDay}T23:59:59.999Z`,
      null,
      2,
    );
    const late = await issue([articleReferences[0]], promiseDay);
    await receipt(late, `${promiseDay}T19:00:00.000Z`, 1);
    await receipt(late, `${utcDay(-2)}T00:00:00.000Z`, 2);
    const partial = await issue(articleReferences, promiseDay);
    await receipt(partial, `${promiseDay}T19:00:00.000Z`, 3);
    await issue([articleReferences[0]], utcDay(-5));
    const cancelled = await issue([articleReferences[0]], promiseDay);
    await receipt(cancelled, `${promiseDay}T12:00:00.000Z`, 1);
    await success(
      call("POST", `${orders}/${cancelled.id}/cancel`, {
        payload: {
          requestId: randomUUID(),
          reason: "Synthetic rest cancellation",
        },
      }),
    );
    await issue([articleReferences[0]]);
    await issue([articleReferences[0]], utcDay(0));
    await issue([articleReferences[0]], utcDay(4));
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    try {
      await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
      await authDb.user.deleteMany({
        where: { id: { in: [...users.values()].map(({ id }) => id) } },
      });
    } finally {
      setEntitlementsResolver();
      vi.unstubAllEnvs();
    }
  });

  it("counts completed, partial, overdue and excluded orders by UTC promise and native line receipts", async () => {
    async function reliability(query?: string) {
      return purchasingPartnerReliabilityView.parse(
        await projection(history("reliability", { query })),
      );
    }
    const all = await reliability();
    expect(all).toMatchObject({
      asOf: expect.any(String),
      from: null,
      through: null,
      eligibleOrders: 4,
      onTimeOrders: 1,
      lateOrders: 1,
      overduePartialOrders: 1,
      overdueUnreceivedOrders: 1,
      excludedCancelledOrders: 1,
      excludedUndatedOrders: 1,
      onTimeRateBps: 2500,
    });
    expect(
      await reliability(`from=${promiseDay}&through=${promiseDay}`),
    ).toMatchObject({
      from: promiseDay,
      through: promiseDay,
      eligibleOrders: 3,
      overdueUnreceivedOrders: 0,
      onTimeRateBps: 3333,
    });
    expect(await reliability(`from=${utcDay(0)}`)).toMatchObject({
      eligibleOrders: 0,
      onTimeRateBps: null,
    });

    const returned = await success<SupplierReturn>(
      call("POST", `${orders}/${timelyOrder.id}/returns`, {
        payload: {
          requestId: randomUUID(),
          reason: "Synthetic supplier correction",
          destinationCountry: "DE",
          lines: [
            { sourceReceiptLineId: timelyReceipt.lines[0]!.id, quantity: "1" },
          ],
        },
      }),
    );
    const replacement = await success<PurchaseReplacement>(
      call("POST", `${orders}/${timelyOrder.id}/replacements`, {
        payload: {
          requestId: randomUUID(),
          returnLineId: returned.lines[0]!.id,
          quantity: "1",
        },
      }),
    );
    const article = articleReferences.find(
      ({ article }) => article.id === replacement.articleId,
    )!.article;
    await success(
      call(
        "POST",
        `${orders}/${timelyOrder.id}/replacements/${replacement.id}/receipts`,
        {
          payload: {
            requestId: randomUUID(),
            stockPositionId: article.positions[0]!.id,
            quantity: "1",
          },
        },
      ),
    );
    const { asOf: _snapshot, ...afterReturn } = await reliability();
    const { asOf: _previous, ...beforeReturn } = all;
    expect(afterReturn).toEqual(beforeReturn);
    expect(
      purchasingPartnerReliabilityView.parse(
        await projection(
          history("reliability", {
            partnerId: otherSupplier.partnerId,
          }),
        ),
      ),
    ).toMatchObject({ eligibleOrders: 0, onTimeRateBps: null });
  });

  it("pages only the supplier's issued orders using the stable native order key", async () => {
    const first = purchasingPartnerOrdersView.parse(
      await projection(history("orders", { query: "limit=2" })),
    );
    expect(first.next).toEqual({
      issuedAt: historicalIssueAt,
      id: first.items[1]!.id,
    });
    const second = purchasingPartnerOrdersView.parse(
      await projection(
        history("orders", {
          query: new URLSearchParams({
            afterIssuedAt: first.next!.issuedAt,
            afterId: first.next!.id,
          }).toString(),
        }),
      ),
    );
    expect(second.next).toBeNull();
    const all = [...first.items, ...second.items];
    expect(all.map(({ id }) => id)).toEqual(
      seededOrders
        .slice()
        .sort(
          (a, b) =>
            b.issuedAt.localeCompare(a.issuedAt) || b.id.localeCompare(a.id),
        )
        .map(({ id }) => id),
    );
    expect(new Set(all.map(({ status }) => status))).toEqual(
      new Set(["open", "partial", "completed", "cancelled"]),
    );
    expect(JSON.stringify(all)).not.toContain(customerAddress.street);
    expect(JSON.stringify(all)).not.toContain("priceSnapshot");
    const native = await call("GET", `${orders}/${all[0]!.id}`);
    expect(native.statusCode, native.body).toBe(200);
    expect(native.headers["cache-control"]).toBe("private, no-store");
    expect(native.json()).toMatchObject({
      id: all[0]!.id,
      status: all[0]!.status,
    });
    expect(
      purchasingPartnerOrdersView.parse(
        await projection(
          history("orders", {
            partnerId: otherSupplier.partnerId,
          }),
        ),
      ),
    ).toEqual({ items: [], next: null });
  });

  it("pages immutable native prices without blending currencies or recorded purchase units", async () => {
    const [main, second] = articleReferences;
    const sameDayDollar = await appendPrice(
      primarySupplier,
      main.source,
      main.price.sourceVersion,
      { currency: "USD", net: "6.00" },
    );
    const sameDayCarton = await appendPrice(
      primarySupplier,
      main.source,
      sameDayDollar.sourceVersion,
      { unitCode: carton, net: "13.25" },
    );
    const laterPiece = await appendPrice(
      primarySupplier,
      main.source,
      sameDayCarton.sourceVersion,
      { net: "16.58", validFrom: utcDay(-10) },
    );
    await success(
      call("PATCH", sourcePath(primarySupplier, main.source), {
        payload: { version: laterPiece.sourceVersion, active: false },
      }),
    );
    await success(
      call("PATCH", `${supplierPath}/${primarySupplier.id}`, {
        payload: { version: primarySupplier.version, active: false },
      }),
    );

    await run((tx) =>
      tx.financeCounterparty.updateMany({
        where: { ...primary, id: primarySupplier.partnerId },
        data: { blockedAt: new Date() },
      }),
    );

    const first = purchasingPartnerPriceHistoryView.parse(
      await projection(history("prices", { query: "limit=2" })),
    );
    expect(first.items[0]!.id).toBe(laterPiece.id);
    expect(first.next).toEqual({ day: activePriceDay, id: first.items[1]!.id });
    const rest = purchasingPartnerPriceHistoryView.parse(
      await projection(
        history("prices", {
          query: new URLSearchParams({
            afterDay: first.next!.day,
            afterId: first.next!.id,
          }).toString(),
        }),
      ),
    );
    expect(rest.next).toBeNull();
    const combined = [...first.items, ...rest.items];
    const expected = [main.price, second.price, sameDayDollar, sameDayCarton]
      .map(({ id }) => id)
      .sort()
      .reverse();
    expect(combined.map(({ id }) => id)).toEqual([laterPiece.id, ...expected]);
    expect(combined.find(({ id }) => id === sameDayCarton.id)).toMatchObject({
      sourceId: main.source.id,
      articleId: main.article.id,
      supplierSku: "AP02-HISTORY-FIRST",
      unitCode: carton,
      baseUnitCode: "piece",
      numerator: "4",
      denominator: "1",
      currency,
      net: "13.250000",
    });
    expect(combined.find(({ id }) => id === sameDayDollar.id)).toMatchObject({
      unitCode: "piece",
      currency: "USD",
      net: "6.000000",
    });
    expect(combined.find(({ id }) => id === main.price.id)).toMatchObject({
      currency,
      net: "12.345678",
    });
    expect(
      combined.every(({ supplierId }) => supplierId === primarySupplier.id),
    ).toBe(true);
    const exactDay = purchasingPartnerPriceHistoryView.parse(
      await projection(
        history("prices", {
          query: `from=${activePriceDay}&through=${activePriceDay}`,
        }),
      ),
    );
    expect(exactDay.items.map(({ id }) => id)).toEqual(expected);
    const archivedRevision = purchasingPriceRevisionView.parse(
      await projection(
        call(
          "GET",
          exactPricePath(primarySupplier, main.source, sameDayCarton.id),
        ),
      ),
    );
    expect(archivedRevision).toEqual(
      combined.find(({ id }) => id === sameDayCarton.id),
    );
    for (const [supplier, source, tenant] of [
      [primarySupplier, second.source, primary],
      [otherSupplier, main.source, primary],
      [primarySupplier, main.source, sibling],
      [primarySupplier, main.source, foreign],
    ] as const) {
      const wrong = await call(
        "GET",
        exactPricePath(supplier, source, sameDayCarton.id),
        { tenant },
      );
      expect(wrong.statusCode, wrong.body).toBe(404);
      expect(wrong.body).not.toContain("13.250000");
    }
    const remaining = purchasingPartnerOrdersView.parse(
      await projection(history("orders")),
    );
    expect(remaining.items).toHaveLength(seededOrders.length);
  });

  it("rechecks source and CRM rights, scope and activation before returning any counts or items", async () => {
    for (const kind of types) {
      expect((await history(kind, { actor: "outsider" })).statusCode).toBe(404);
      expect((await history(kind, { actor: "viewer" })).statusCode).toBe(403);
      await projection(history(kind, { actor: "editor" }));
      for (const [partnerId, tenant] of [
        [siblingPartner, primary],
        [foreignPartner, primary],
        [primarySupplier.partnerId, sibling],
        [primarySupplier.partnerId, foreign],
        [customerOnlyId, primary],
        [randomUUID(), primary],
      ] as const) {
        const denied = await history(kind, { partnerId, tenant });
        expect(denied.statusCode, denied.body).toBe(404);
        expect(denied.json()).not.toHaveProperty("items");
        expect(denied.json()).not.toHaveProperty("eligibleOrders");
      }
    }

    for (const moduleId of modules) {
      const member = {
        projectId: primary.projectId,
        userId: users.get("editor")!.id,
        moduleId,
      };
      await authDb.projectMemberModuleRole.create({
        data: { ...member, workspaceId: primary.workspaceId, role: "none" },
      });
      const affected = moduleId === "inventory" ? (["prices"] as const) : types;
      try {
        for (const kind of affected) {
          expect((await history(kind, { actor: "editor" })).statusCode).toBe(
            404,
          );
        }
        const native = await call("GET", `${orders}/${seededOrders[0]!.id}`, {
          actor: "editor",
        });
        expect(native.statusCode).toBe(moduleId === "purchasing" ? 404 : 200);
        const [ref] = articleReferences;
        const nativePrice = await call(
          "GET",
          exactPricePath(primarySupplier, ref.source, ref.price.id),
          { actor: "editor" },
        );
        expect(nativePrice.statusCode).toBe(moduleId === "crm" ? 200 : 404);
        if (moduleId === "inventory") {
          await projection(history("orders", { actor: "editor" }));
          await projection(history("reliability", { actor: "editor" }));
        }
      } finally {
        await authDb.projectMemberModuleRole.delete({
          where: { projectId_userId_moduleId: member },
        });
      }

      const where = { ...primary, moduleId };
      await run((tx) =>
        tx.projectModule.updateMany({ where, data: { enabled: false } }),
      );
      try {
        for (const kind of affected)
          expect((await history(kind)).statusCode).toBe(404);
      } finally {
        await run((tx) =>
          tx.projectModule.updateMany({ where, data: { enabled: true } }),
        );
      }

      setModules(moduleId);
      try {
        for (const kind of affected)
          expect((await history(kind)).statusCode).toBe(403);
      } finally {
        setModules();
      }
    }
  });

  it("rejects malformed or incomplete date boundaries and sort cursors", async () => {
    for (const [kind, query] of [
      ["orders", "limit=101"],
      ["orders", `afterId=${randomUUID()}`],
      [
        "orders",
        `afterIssuedAt=0000-01-01T00:00:00.000Z&afterId=${randomUUID()}`,
      ],
      ["prices", "afterDay=2026-01-01"],
      ["reliability", "from=2026-01-31&through=2026-01-30"],
      ["prices", "through=0000-01-02"],
    ] as const) {
      const response = await history(kind, { query });
      expect(response.statusCode, response.body).toBe(400);
    }
  });
});
