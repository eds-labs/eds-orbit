import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { salesOrderListView } from "../../../packages/schemas/src/sales-order-list.ts";
import { salesRecordView } from "../../../packages/schemas/src/sales-record.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";

const createdAt = new Date("2026-11-20T13:13:00.090Z");
const privateText = "synthetic private address and accounting content";
const people = ["owner", "salesOnly", "viewer"] as const;
type Person = (typeof people)[number];

async function seedOrders(
  workspaceId: string,
  projectId: string,
  prefix: string,
  count: number,
) {
  return scoped(workspaceId, projectId, async (tx) => {
    const tenant = { workspaceId, projectId };
    const partner = await tx.financeCounterparty.create({
      data: {
        ...tenant,
        id: randomUUID(),
        name: `${prefix} master customer`,
        normalizedName: prefix.toLowerCase(),
        taxId: privateText,
        roles: ["customer"],
      },
    });
    const company = await tx.crmCompany.create({
      data: {
        ...tenant,
        id: randomUUID(),
        externalKey: `${prefix}-company`,
        name: partner.name,
        counterpartyId: partner.id,
      },
    });
    const ids = Array.from({ length: count }, (_, index) => {
      const suffix = String(index + 1).padStart(3, "0");
      return {
        id: randomUUID(),
        offerId: randomUUID(),
        lineId: randomUUID(),
        orderNumber: `${prefix}-${suffix}`,
        status: index % 4 === 3 ? "closed" : "open",
      };
    });
    await tx.financeSaleOffer.createMany({
      data: ids.map(({ offerId, orderNumber }) => ({
        ...tenant,
        id: offerId,
        companyId: company.id,
        createdAt,
        acceptedAt: createdAt,
        externalKey: orderNumber,
        revision: 1,
        snapshot: {
          ...(orderNumber.endsWith("-121") && {
            currency: "USD",
            promisedDeliveryOn: "2099-12-30",
          }),
          ...(orderNumber.endsWith("-122") && {
            currency: "CHF",
            promisedDeliveryOn: "2099-12-31",
          }),
          ...(orderNumber.endsWith("-123") && {
            currency: "EUR",
            promisedDeliveryOn: "2000-01-01",
          }),
          ...(orderNumber.endsWith("-006") && {
            currency: "EUR",
            promisedDeliveryOn: "2026-02-31",
          }),
          recipient: {
            name: orderNumber.endsWith("-001")
              ? { malformedName: privateText }
              : `${prefix} snapshot customer`,
            address: privateText,
          },
        },
      })),
    });
    await tx.financeSaleOrder.createMany({
      data: ids.map(({ id, offerId, orderNumber, status }) => ({
        ...tenant,
        id,
        offerId,
        status,
        createdAt,
        externalKey: orderNumber,
      })),
    });
    const article =
      count > 5
        ? await tx.inventoryArticle.create({
            data: {
              ...tenant,
              id: randomUUID(),
              sku: `${prefix}-article`,
              name: "Current article name",
              unit: "piece",
            },
          })
        : null;
    const closedUnbilled = ids[119];
    const openUnbilled = ids[122];
    const stock = article
      ? await tx.financeStockItem.create({
          data: {
            ...tenant,
            id: randomUUID(),
            articleId: article.id,
            sku: article.sku,
            variant: article.name,
            unit: "piece",
            location: "North",
            onHand: 6,
            reserved: 2,
          },
        })
      : null;
    await tx.financeSaleLine.createMany({
      data: ids.map(({ id, lineId }, index) => ({
        ...tenant,
        id: lineId,
        orderId: id,
        position: 0,
        ...(index >= 120 && stock && { itemId: stock.id }),
        reserved: index === 122 ? 2 : 0,
        description:
          index === count - 1 ? "Unique A_7% bracket \\ motif" : "Brake part",
        quantity: 3,
        unitNet: "1.25",
        taxBasisPoints: 0,
        ...(index === 5 && article
          ? { articleId: article.id, articleName: "Frozen article name" }
          : {}),
        delivered:
          id === closedUnbilled?.id || id === openUnbilled?.id
            ? 1
            : ([1, 0, 3, 0, 3, 2][index] ?? 0),
        canceled: index === 5 ? 1 : 0,
      })),
    });
    if (count < 6) return { partner, ids };
    // Two positions compete for the same item. Three pieces + two two-piece
    // cartons require seven pieces, even though each line alone fits in four.
    if (ids[120] && stock)
      await tx.financeSaleLine.createMany({
        data: [
          {
            ...tenant,
            orderId: ids[120].id,
            id: randomUUID(),
            position: 1,
            quantity: 2,
            itemId: stock.id,
            description: "Two cartons",
            unitNet: "1.25",
            taxBasisPoints: 1900,
            unitSnapshot: {
              unitCode: "carton",
              baseUnitCode: "piece",
              numerator: "2",
              denominator: "1",
              baseQuantity: 4,
            },
          },
          {
            ...tenant,
            orderId: ids[120].id,
            id: randomUUID(),
            position: 2,
            quantity: "2.5",
            description: "Consulting hours",
            unitNet: "2.01",
            taxBasisPoints: 1900,
            unitSnapshot: {
              unitCode: "hour",
              baseUnitCode: "hour",
              numerator: "1",
              denominator: "1",
              baseQuantity: null,
            },
          },
        ],
      });

    // These records both have native deliveries with no issued Sales invoice.
    for (const order of [closedUnbilled, openUnbilled]) {
      if (!order) continue;
      const delivery = await tx.financeDelivery.create({
        data: {
          ...tenant,
          id: randomUUID(),
          orderId: order.id,
          externalKey: `${order.orderNumber}-unbilled`,
          requestHash: privateText,
          deliveredOn: createdAt,
          lines: [{ lineId: order.lineId, quantity: 1 }],
        },
      });
      if (order === openUnbilled) {
        const shipment = {
          ...tenant,
          companyId: company.id,
          deliveryId: delivery.id,
          carrier: "synthetic",
          service: "test",
          requestHash: privateText,
          parcel: { name: privateText },
          lines: [{ lineId: order.lineId, quantity: 1 }],
        };
        const origin = await tx.financeShipment.create({
          data: {
            ...shipment,
            id: randomUUID(),
            status: "in_transit",
            externalKey: "out",
            providerReference: "private-out",
          },
        });
        await tx.financeShipment.createMany({
          data: [
            {
              ...shipment,
              id: randomUUID(),
              originShipmentId: origin.id,
              status: "delivered",
              externalKey: "return",
              providerReference: "private-return",
            },
            {
              ...shipment,
              id: randomUUID(),
              lines: [{ lineId: ids[1]!.lineId, quantity: 1 }],
              status: "delivered",
              externalKey: "unrelated",
              providerReference: "private-other",
            },
          ],
        });
      }
    }

    // Sales and Finance states are seeded independently, including unposted issues.
    const financeStates = new Map([
      [0, "partially_paid"],
      [2, "paid"],
      [5, "open"],
    ]);
    const issuer = await tx.financeIssuerRelease.create({
      data: {
        ...tenant,
        id: randomUUID(),
        profileVersion: 1,
        snapshot: { bank: privateText },
        approvedBy: "AP08.01 test",
      },
    });
    for (const index of [0, 2, 4, 5]) {
      const order = ids[index]!;
      const status = financeStates.get(index);
      const financeId = status ? randomUUID() : null;
      if (financeId && status)
        await tx.financeInvoice.create({
          data: {
            ...tenant,
            id: financeId,
            kind: "invoice",
            direction: "receivable",
            counterpartyId: partner.id,
            number: `FINANCE-PRIVATE-${index}`,
            issueDate: createdAt,
            currency: "EUR",
            netMicros: 3_750_000n,
            taxMicros: 0n,
            totalMicros: 3_750_000n,
            status,
          },
        });
      for (const [part, quantity] of (index === 5
        ? [1, 1]
        : [index === 0 ? 1 : 3]
      ).entries()) {
        const delivery = await tx.financeDelivery.create({
          data: {
            ...tenant,
            id: randomUUID(),
            orderId: order.id,
            externalKey: `${order.orderNumber}-delivery-${part}`,
            requestHash: privateText,
            deliveredOn: createdAt,
            lines: [{ lineId: order.lineId, quantity }],
          },
        });
        if (index !== 5 || part === 0)
          await tx.financeIssuedInvoice.create({
            data: {
              ...tenant,
              id: randomUUID(),
              number: `${order.orderNumber}-invoice-${part}`,
              issuerReleaseId: issuer.id,
              deliveryId: delivery.id,
              invoiceId: financeId,
              snapshot: { bank: privateText },
              pdf: Buffer.from(privateText),
              sha256: "synthetic",
            },
          });
      }
    }
    return { partner, ids };
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08 Sales order list and record",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let project: string;
    let disabled: string;
    let foreign: string;
    let primary: Awaited<ReturnType<typeof seedOrders>>;
    let siblingFixture: Awaited<ReturnType<typeof seedOrders>>;
    let foreignFixture: Awaited<ReturnType<typeof seedOrders>>;
    let financeEntitled = true;
    let salesEntitled = true;
    const users = new Map<Person, { id: string; cookie: string }>();
    const workspaces: string[] = [];

    const request = (
      query = "",
      actor: Person = "owner",
      projectId = project,
    ) =>
      app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/finance/sales/orders${query ? "?" + query : ""}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get(actor)!.cookie,
        },
      });

    async function read(query = "", actor: Person = "owner") {
      const result = await request(query, actor);
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      expect(result.body).not.toContain(privateText);
      expect(result.body).not.toContain("FINANCE-PRIVATE");
      return salesOrderListView.parse(result.json());
    }

    function setFinanceActivated(enabled: boolean) {
      return scoped(workspaceId, project, (tx) =>
        tx.projectModule.updateMany({
          where: { projectId: project, moduleId: "finance" },
          data: { enabled },
        }),
      );
    }

    beforeAll(async () => {
      Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_SALES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_LOGISTICS: "true",
        ORBIT_CRM: "false",
        ORBIT_FINANCE: "true",
        ORBIT_ENTITLEMENT_MODE: "licensed",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }).forEach(([key, value]) => vi.stubEnv(key, value));
      app = await buildServer();
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set([
          "inventory",
          "logistics",
          ...(salesEntitled ? ["sales"] : []),
          ...(financeEntitled ? ["finance"] : []),
        ]),
      }));
      for (const [index, person] of people.entries()) {
        const email = `ap08-orders-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic AP08 ${person}` },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.92.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const headers = response.headers["set-cookie"];
        users.set(person, {
          id: user.id,
          cookie: (Array.isArray(headers) ? headers : [headers])
            .map((entry) => entry!.split(";")[0])
            .join("; "),
        });
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic AP08 Sales order list",
          members: {
            create: [...users].map(([person, { id }]) => ({
              userId: id,
              role: person === "owner" ? "owner" : "viewer",
            })),
          },
        },
      });
      workspaceId = workspace.id;
      workspaces.push(workspaceId);
      for (const moduleId of ["sales", "finance", "inventory", "logistics"])
        await authDb.organizationModule.upsert({
          where: { workspaceId_moduleId: { workspaceId, moduleId } },
          create: {
            workspaceId,
            moduleId,
            enabled: true,
            changedBy: users.get("owner")!.id,
          },
          update: { enabled: true },
        });

      async function createProject(name: string, sales: boolean) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: [
                { userId: users.get("salesOnly")!.id, role: "editor" },
                { userId: users.get("viewer")!.id, role: "viewer" },
              ],
            },
          },
        });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.createMany({
            data: ["sales", "finance", "inventory", "logistics"].map(
              (moduleId) => ({
                workspaceId,
                projectId: id,
                moduleId,
                moduleVersion: "1.0.0",
                enabled:
                  moduleId === "finance" || (moduleId === "sales" && sales),
              }),
            ),
          }),
        );
        return id;
      }
      project = await createProject("Orders", true);
      const sibling = await createProject("Sibling", true);
      disabled = await createProject("Sales disabled", false);
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId,
          projectId: project,
          userId: users.get("salesOnly")!.id,
          moduleId: "finance",
          role: "none",
        },
      });
      for (const moduleId of ["inventory", "logistics"]) {
        await authDb.projectMemberModuleRole.create({
          data: {
            workspaceId,
            projectId: project,
            userId: users.get("salesOnly")!.id,
            moduleId,
            role: "none",
          },
        });
      }
      const outsider = await authDb.workspace.create({
        data: {
          name: "Outside AP08 organization",
          projects: { create: { name: "Foreign" } },
        },
        include: { projects: true },
      });
      workspaces.push(outsider.id);
      foreign = outsider.projects[0]!.id;
      primary = await seedOrders(workspaceId, project, "primary", 123);
      siblingFixture = await seedOrders(workspaceId, sibling, "sibling", 1);
      foreignFixture = await seedOrders(outsider.id, foreign, "foreign", 1);
    });

    afterAll(async () => {
      setEntitlementsResolver();
      await app?.close();
      await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
      await authDb.user.deleteMany({
        where: { id: { in: [...users.values()].map(({ id }) => id) } },
      });
      vi.unstubAllEnvs();
    });

    async function order(index: number, actor: Person = "owner") {
      const { id } = primary.ids[index]!;
      const result = await app.inject({
        method: "GET",
        url: `/api/projects/${project}/finance/sales/records/order/${id}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get(actor)!.cookie,
        },
      });
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      expect(result.body).not.toContain(privateText);
      expect(result.body).not.toContain("FINANCE-PRIVATE");
      const raw = result.json();
      const record = salesRecordView.parse(raw);
      expect(raw.relatedDocuments).toEqual(record.relatedDocuments);
      return record;
    }

    it("counts and sorts the complete filtered set with stable order across pages", async () => {
      const first = await read("pageSize=100&sort=orderNumber&direction=asc");
      const second = await read(
        "page=2&pageSize=100&sort=orderNumber&direction=asc",
      );
      expect(first.total).toBe(123);
      expect(first.counts).toEqual({
        all: 123,
        open: 93,
        closed: 30,
        draft: 0,
      });
      expect(second.total).toBe(123);
      expect([...first.items, ...second.items].map(({ id }) => id)).toEqual(
        primary.ids.map(({ id }) => id),
      );

      const tiedFirst = await read("pageSize=100&sort=createdAt");
      const tiedSecond = await read("page=2&pageSize=100&sort=createdAt");
      expect(
        [...tiedFirst.items, ...tiedSecond.items].map(({ id }) => id),
      ).toEqual(primary.ids.map(({ id }) => id).sort());
      const reverse = await read("pageSize=2&sort=orderNumber&direction=desc");
      expect(reverse.items.map(({ orderNumber }) => orderNumber)).toEqual([
        "primary-123",
        "primary-122",
      ]);
      expect(first.items[0]?.customerName).toBeNull();
      const closed = await read("q=PRIMARY+snapshot&orderStatus=closed");
      expect(closed.total).toBe(30);
      expect(closed.counts).toEqual({
        all: 122,
        open: 92,
        closed: 30,
        draft: 0,
      });
      expect(
        closed.items.every(({ orderStatus }) => orderStatus === "closed"),
      ).toBe(true);
      const beyond = await read(
        "q=PRIMARY+snapshot&orderStatus=closed&page=40",
      );
      expect(beyond).toMatchObject({
        items: [],
        total: 30,
        counts: closed.counts,
      });
    });

    it("searches literal reference, customer name and line text before paging", async () => {
      for (const term of ["PRIMARY-123", "A_7% bracket \\", "UNIQUE A_7%"]) {
        const search = await read(new URLSearchParams({ q: term }).toString());
        expect(search).toMatchObject({
          items: [
            {
              id: primary.ids[122]!.id,
              customerName: "primary snapshot customer",
            },
          ],
          total: 1,
          counts: { all: 1, open: 1, closed: 0, draft: 0 },
        });
      }
      expect((await read("q=%25")).total).toBe(1);
      expect((await read("q=FINANCE-PRIVATE")).total).toBe(0);
      expect((await read(`customerId=${primary.partner.id}`)).total).toBe(123);
      for (const fixture of [siblingFixture, foreignFixture]) {
        expect(await read(`customerId=${fixture.partner.id}`)).toMatchObject({
          items: [],
          total: 0,
          counts: { all: 0, open: 0, closed: 0, draft: 0 },
        });
        expect((await read(`q=${fixture.ids[0]!.orderNumber}`)).total).toBe(0);
      }
      for (const query of [
        "sort=paymentStatus",
        "paymentStatus=settled",
        "page=0",
        "pageSize=101",
        "q=%00",
      ]) {
        const denied = await request(query);
        expect(denied.statusCode, denied.body).toBe(400);
        expect(denied.json()).not.toHaveProperty("counts");
      }
    });

    it("counts independent native group memberships across the full scoped search and then pages the intersection", async () => {
      const expected = {
        clarification: 1,
        missing_stock: null,
        deliverable: null,
        awaiting_delivery: 90,
        partially_delivered: 3,
        awaiting_invoice: 3,
      };
      const unbilled = primary.ids[122]!;
      const classified = await read(
        "workGroup=awaiting_invoice&sort=orderNumber&direction=asc&page=3&pageSize=1",
      );
      expect(classified.items.map(({ id }) => id)).toEqual([unbilled.id]);
      expect(classified).toMatchObject({
        total: 3,
        counts: { all: 3, open: 2, closed: 1, draft: 0 },
        groupCounts: expected,
      });
      const partial = await read("workGroup=partially_delivered");
      expect(partial.items.map(({ id }) => id)).toContain(unbilled.id);
      expect(
        partial.items.every(
          ({ deliveryStatus }) => deliveryStatus === "partially_delivered",
        ),
      ).toBe(true);
      expect(partial.groupCounts).toEqual(expected);
      const awaitingDelivery = await read(
        "workGroup=awaiting_delivery&sort=orderNumber&direction=asc&page=90&pageSize=1",
      );
      expect(awaitingDelivery.items.map(({ id }) => id)).toEqual([unbilled.id]);
      expect(awaitingDelivery.total).toBe(90);

      const closed = await read(
        "orderStatus=closed&workGroup=awaiting_invoice",
      );
      expect(closed.items.map(({ id }) => id)).toEqual([primary.ids[119]!.id]);
      expect(closed.groupCounts).toEqual({
        clarification: 0,
        missing_stock: null,
        deliverable: null,
        awaiting_delivery: 0,
        partially_delivered: 1,
        awaiting_invoice: 1,
      });
      const beyond = await read("workGroup=awaiting_invoice&page=50");
      expect(beyond).toMatchObject({
        items: [],
        total: 3,
        groupCounts: expected,
      });

      const term = new URLSearchParams({
        q: "A_7% bracket \\",
        workGroup: "partially_delivered",
      });
      expect(await read(term.toString())).toMatchObject({
        items: [{ id: unbilled.id }],
        total: 1,
        groupCounts: {
          awaiting_delivery: 1,
          partially_delivered: 1,
          awaiting_invoice: 1,
        },
      });
      for (const partner of [siblingFixture.partner, foreignFixture.partner]) {
        expect(
          await read(`customerId=${partner.id}&workGroup=awaiting_delivery`),
        ).toMatchObject({
          items: [],
          total: 0,
          groupCounts: {
            awaiting_delivery: 0,
            partially_delivered: 0,
            awaiting_invoice: 0,
          },
        });
      }
    });

    it("projects effective net value per currency, line progress and scoped work groups before paging", async () => {
      const sorted = await read("sort=deliveryDate&direction=asc&pageSize=2");
      expect(sorted.items.map((row) => row.orderNumber)).toEqual([
        "primary-123",
        "primary-121",
      ]);
      expect(sorted.items[0]).toMatchObject({
        source: "offer",
        deliveryDate: "2000-01-01",
        clarification: "delivery_overdue",
        orderValue: { amount: "3.75", currency: "EUR", basis: "net" },
        fulfillment: { completeLines: 0, totalLines: 1, partialLines: 1 },
        shippingStatus: "unavailable",
        availability: "unavailable",
      });
      expect(sorted.items[1]).toMatchObject({
        orderValue: { amount: "11.27", currency: "USD", basis: "net" },
        fulfillment: { completeLines: 0, totalLines: 3, partialLines: 0 },
      });
      expect((await read("q=primary-006")).items[0]).toMatchObject({
        orderValue: { amount: "2.50", currency: "EUR", basis: "net" },
        deliveryDate: null,
        fulfillment: { completeLines: 1, totalLines: 1, partialLines: 0 },
      });
      expect((await read("q=primary-001")).items[0]).toMatchObject({
        orderValue: null,
        deliveryDate: null,
      });
      expect((await read("workGroup=missing_stock")).total).toBe(0);
      expect(sorted.groupCounts).toMatchObject({
        clarification: 1,
        missing_stock: null,
        deliverable: null,
      });
      const extras = ["inventory", "logistics"];
      await scoped(workspaceId, project, (tx) =>
        tx.projectModule.updateMany({
          where: { projectId: project, moduleId: { in: extras } },
          data: { enabled: true },
        }),
      );
      try {
        expect((await read("q=primary-001")).items[0]).toMatchObject({
          availability: "unavailable",
          clarification: "unavailable",
        });
        expect(await order(120)).toMatchObject({ availability: "missing_stock" });
        expect(await order(121)).toMatchObject({
          availability: "available",
          netValue: { amount: "3.75", currency: "CHF", basis: "net" },
        });
        expect(await order(122)).toMatchObject({
          availability: "reserved",
          shippingStatus: "in_transit",
        });
        expect((await order(122, "salesOnly")).shippingStatus).toBeUndefined();
        const restricted = await order(120, "salesOnly");
        expect(restricted.availability).toBe("unavailable");
        expect(restricted.stockReviewRequired).toBeUndefined();
        const missing = await read("workGroup=missing_stock&pageSize=1");
        expect(missing).toMatchObject({
          total: 1,
          groupCounts: { missing_stock: 1, deliverable: 2, clarification: 2 },
          items: [
            {
              orderNumber: "primary-121",
              availability: "missing_stock",
              clarification: "missing_stock",
            },
          ],
        });
        const covered = await read(
          "workGroup=deliverable&sort=deliveryDate&direction=asc&pageSize=1",
        );
        expect(covered).toMatchObject({
          total: 2,
          items: [
            {
              orderNumber: "primary-123",
              availability: "reserved",
              shippingStatus: "in_transit",
            },
          ],
        });
        const next = await read(
          "workGroup=deliverable&sort=deliveryDate&direction=asc&pageSize=1&page=2",
        );
        expect(next.items[0]).toMatchObject({
          orderNumber: "primary-122",
          availability: "available",
          orderValue: { amount: "3.75", currency: "CHF", basis: "net" },
        });
        expect(
          await read("workGroup=clarification&q=primary-121"),
        ).toMatchObject({
          total: 1,
          groupCounts: { deliverable: 0, missing_stock: 1, clarification: 1 },
        });
        expect(await read("workGroup=deliverable", "salesOnly")).toMatchObject({
          total: 0,
          groupCounts: {
            missing_stock: null,
            deliverable: null,
            clarification: 1,
          },
        });
        expect(
          (await read("q=primary-123", "salesOnly")).items[0],
        ).toMatchObject({
          availability: "unavailable",
          shippingStatus: "unavailable",
        });
        await scoped(workspaceId, project, async (tx) => {
          const item = await tx.financeStockItem.findFirstOrThrow({
            where: { projectId: project },
          });
          await tx.inventoryCountryRuleRevision.create({
            data: {
              workspaceId,
              projectId: project,
              id: randomUUID(),
              articleId: item.articleId,
              ruleId: randomUUID(),
              revision: 1,
              mode: "deny",
              countries: ["DE"],
              actions: ["dispatch"],
              reason: privateText,
              recordedBy: users.get("owner")!.id,
            },
          });
        });
        expect(await read("workGroup=deliverable")).toMatchObject({
          total: 0,
          groupCounts: { clarification: 3 },
        });
        expect((await read("q=primary-122")).items[0]).toMatchObject({
          availability: "available",
          clarification: "review_required",
        });
      } finally {
        await scoped(workspaceId, project, (tx) =>
          tx.projectModule.updateMany({
            where: { projectId: project, moduleId: { in: extras } },
            data: { enabled: false },
          }),
        );
      }
    });

    it("does not use Finance status for group selection or facet counts", async () => {
      const query = "workGroup=awaiting_invoice&sort=orderNumber&direction=asc";
      const owner = await read(query);
      // A Sales invoice can exist without a Finance posting and is still issued.
      expect(owner.items.map(({ id }) => id)).toEqual(
        [primary.ids[5]!, primary.ids[119]!, primary.ids[122]!].map(
          ({ id }) => id,
        ),
      );
      expect(owner.items[0]?.paymentStatus).toBe("open");
      const salesOnly = await read(query, "salesOnly");
      expect(salesOnly.items[0]?.paymentStatus).toBe("unavailable");
      expect(salesOnly.items.map(({ id }) => id)).toEqual(
        owner.items.map(({ id }) => id),
      );
      expect(salesOnly.counts).toEqual(owner.counts);
      expect(salesOnly.groupCounts).toEqual(owner.groupCounts);

      for (const invalid of [
        "workGroup=settled",
        "workGroup=awaiting_invoice&workGroup=awaiting_delivery",
      ]) {
        const denied = await request(invalid, "salesOnly");
        expect(denied.statusCode, denied.body).toBe(400);
        expect(denied.json()).not.toHaveProperty("groupCounts");
      }
    });

    it("projects Sales states separately and checks current Finance activation, entitlement and read permission", async () => {
      const query = "sort=orderNumber&direction=asc&pageSize=6";
      const page = await read(query);
      expect(
        page.items.map(
          ({ releaseStatus, deliveryStatus, invoiceStatus, paymentStatus }) => [
            releaseStatus,
            deliveryStatus,
            invoiceStatus,
            paymentStatus,
          ],
        ),
      ).toEqual([
        [
          "offer_accepted",
          "partially_delivered",
          "partially_issued",
          "partially_paid",
        ],
        ["offer_accepted", "not_delivered", "not_issued", "not_invoiced"],
        ["offer_accepted", "delivered", "issued", "settled"],
        ["offer_accepted", "not_delivered", "not_issued", "not_invoiced"],
        ["offer_accepted", "delivered", "issued", "not_posted"],
        ["offer_accepted", "delivered", "partially_issued", "open"],
      ]);
      const salesOnly = await read(query, "salesOnly");
      expect(salesOnly.items[0]).toMatchObject({
        invoiceStatus: "partially_issued",
        paymentStatus: "unavailable",
      });
      financeEntitled = false;
      try {
        expect((await read(query)).items[2]!.paymentStatus).toBe("unavailable");
      } finally {
        financeEntitled = true;
      }
      await setFinanceActivated(false);
      try {
        const financeOff = await read(query);
        expect(financeOff.total).toBe(123);
        expect(financeOff.items[2]).toMatchObject({
          invoiceStatus: "issued",
          paymentStatus: "unavailable",
        });
      } finally {
        await setFinanceActivated(true);
      }
    });

    it("projects frozen order fields and all native document references with scoped Finance states", async () => {
      const owner = await order(5);
      expect(owner.netValue).toEqual({ amount: "2.50", currency: "EUR", basis: "net" });
      expect(owner.availability).toBe("not_applicable");
      expect((await order(122)).shippingStatus).toBeUndefined();
      expect((await order(120)).availability).toBe("unavailable");
      expect(owner).toMatchObject({
        customerName: "primary snapshot customer",
        source: { kind: "offer", id: primary.ids[5]!.offerId },
        lines: [
          {
            id: primary.ids[5]!.lineId,
            position: 1,
            articleName: "Frozen article name",
            quantity: 3,
            delivered: 2,
            canceled: 1,
            outstanding: 0,
          },
        ],
      });
      const { relatedDocuments } = owner;
      expect(relatedDocuments).toHaveLength(3);
      expect(relatedDocuments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "delivery",
            reference: "primary-006-delivery-0",
            documentDate: "2026-11-20",
          }),
          expect.objectContaining({
            kind: "delivery",
            reference: "primary-006-delivery-1",
            documentDate: "2026-11-20",
          }),
          expect.objectContaining({
            kind: "invoice",
            reference: "primary-006-invoice-0",
            paymentStatus: "open",
          }),
        ]),
      );
      const salesDocuments = relatedDocuments?.map(
        ({ paymentStatus, ...document }) => document,
      );
      expect((await order(5, "salesOnly")).relatedDocuments).toEqual(
        salesDocuments,
      );
      financeEntitled = false;
      try {
        expect((await order(5)).relatedDocuments).toEqual(salesDocuments);
      } finally {
        financeEntitled = true;
      }
      await setFinanceActivated(false);
      try {
        expect((await order(5)).relatedDocuments).toEqual(salesDocuments);
      } finally {
        await setFinanceActivated(true);
      }
      const legacy = await order(0);
      expect(legacy).not.toHaveProperty("customerName");
      expect(
        legacy.relatedDocuments?.find(({ kind }) => kind === "invoice")
          ?.paymentStatus,
      ).toBe("partially_paid");
      expect((await order(1)).relatedDocuments).toEqual([]);
      expect(
        (await order(2)).relatedDocuments?.find(
          ({ kind }) => kind === "invoice",
        )?.paymentStatus,
      ).toBe("settled");
      const unposted = (await order(4)).relatedDocuments?.find(
        ({ kind }) => kind === "invoice",
      );
      expect(unposted).toMatchObject({ reference: "primary-005-invoice-0" });
      expect(unposted).not.toHaveProperty("paymentStatus");
    });

    it("returns no rows or counts for a foreign project, insufficient Sales permission, or disabled Sales", async () => {
      for (const response of [
        await request("sort=invalid", "owner", foreign),
        await request("", "viewer"),
        await request("", "owner", disabled),
      ]) {
        expect([403, 404]).toContain(response.statusCode);
        expect(response.json()).not.toHaveProperty("items");
        expect(response.json()).not.toHaveProperty("counts");
        expect(response.json()).not.toHaveProperty("groupCounts");
      }
      salesEntitled = false;
      try {
        const denied = await request();
        expect(denied.statusCode).toBe(403);
        expect(denied.json()).not.toHaveProperty("counts");
        expect(denied.json()).not.toHaveProperty("groupCounts");
      } finally {
        salesEntitled = true;
      }
    });
  },
);
