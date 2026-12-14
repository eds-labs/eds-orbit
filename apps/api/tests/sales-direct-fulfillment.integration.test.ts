import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import {
  articleDetails,
  createArticle,
  patchArticle,
} from "../src/modules/inventory/articles.ts";
import * as sales from "../src/modules/sales/contract.ts";
import { createSalesOrderAdvanceRequest } from "../src/modules/sales/order-advances.ts";
import { recordServiceProof } from "../src/modules/sales/service-proofs.ts";
import { changeOrderDestination } from "../src/modules/sales/service.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const destination = { kind: "delivery", country: "DE" } as const;

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP02 Sales direct fulfillment contracts",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let issuerReleaseId: string;

    beforeAll(async () => {
      vi.stubEnv("ORBIT_FINANCE", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_MODULE_ROLES", "true");
      vi.stubEnv("EXECUTION_MODE", "test");
      vi.stubEnv("ENABLE_EXTERNAL_WRITES", "false");
      fixture = await shippingFixture();
      issuerReleaseId = await fixture.run(async (tx, scope) => {
        await saveCompanyData(tx, scope, {
          version: 0,
          profile: {
            ...emptyCompanyProfile,
            legalName: "Synthetic Seller",
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Test Lane",
              city: "Test City",
              country: "DE",
            },
          },
        });
        return (
          await sales.releaseIssuer(tx, scope, {
            profileVersion: 1,
            confirmed: true,
            fields: ["legalName", "address"],
          })
        ).id;
      });
    });

    afterAll(async () => {
      if (fixture) {
        await authDb.workspace.delete({ where: { id: fixture.workspaceId } });
        await authDb.user.deleteMany({
          where: {
            id: { in: Object.values(fixture.people).map(({ id }) => id) },
          },
        });
      }
      await closeDatabase();
      vi.unstubAllEnvs();
    });

    type OfferLine = Partial<
      Omit<
        Awaited<
          ReturnType<typeof shippingFixture>
        >["offerInput"]["snapshot"]["lines"][number],
        "quantity"
      >
    > & { articleId?: string; quantity?: number | string; unitCode?: string };

    async function newOrder(overrides: OfferLine[] = [{}]) {
      return fixture.run(async (tx, scope) => {
        const input = fixture.offerInput;
        const offer = await sales.createOffer(tx, scope, {
          ...input,
          externalKey: randomUUID(),
          snapshot: {
            ...input.snapshot,
            destination,
            lines: overrides.map((line) => ({
              ...input.snapshot.lines[0]!,
              ...line,
            })),
          },
        });
        await sales.acceptOffer(tx, scope, offer.id);
        return sales.createOrder(tx, scope, offer.id);
      });
    }

    it("resolves tracked Sales lines, protects the handoff and issues exactly one native invoice without stock posting", async () => {
      const itemId = fixture.itemId;
      const order = await newOrder();
      const lineId = order.lines[0]!.id;
      const stock = await fixture.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } }),
      );
      const stockMovements = await fixture.run((tx) =>
        tx.financeStockMovement.count({ where: { itemId } }),
      );
      const claim = (who = "owner", project = fixture.projectId) =>
        fixture.run(
          (tx, scope) =>
            sales.claimDirectOrder(tx, scope, order.id, order.version),
          who,
          project,
        );

      await expect(claim("viewer")).rejects.toMatchObject({
        code: "FORBIDDEN",
        status: 403,
      });
      await expect(
        claim("owner", fixture.otherProjectId),
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        status: 404,
      });
      const duplicateClaims = await Promise.allSettled([
        claim("editor"),
        claim(),
      ]);
      expect(duplicateClaims).toContainEqual({
        status: "fulfilled",
        value: {
          orderId: order.id,
          companyId: fixture.companies.customerA!.id,
          country: "DE",
          lines: [{ lineId, articleId: stock.articleId, quantity: 2 }],
        },
      });
      expect(duplicateClaims).toContainEqual({
        status: "rejected",
        reason: expect.objectContaining({ code: "ORDER_VERSION_CONFLICT" }),
      });

      const ordinaryDelivery = {
        externalKey: randomUUID(),
        deliveredOn: "2026-03-06",
        lines: [{ lineId, quantity: 1 }],
      };
      for (const action of [
        () =>
          fixture.run((tx, scope) =>
            sales.reserve(tx, scope, order.id, {
              externalKey: randomUUID(),
              lines: [{ lineId, quantity: 1 }],
            }),
          ),
        () =>
          fixture.run((tx, scope) =>
            sales.deliver(tx, scope, order.id, ordinaryDelivery),
          ),
        () =>
          fixture.run((tx, scope) =>
            sales.cancelRemainder(tx, scope, order.id),
          ),
        () =>
          fixture.run((tx, scope) =>
            changeOrderDestination(tx, scope, order.id, {
              expectedVersion: order.version + 1,
              destination: { ...destination, country: "AT" },
            }),
          ),
      ])
        await expect(action()).rejects.toThrow("ORDER_DIRECT_FULFILLMENT");

      await expect(
        fixture.run((tx, scope) =>
          sales.completeDirectOrder(tx, scope, order.id, "AT", "2026-03-06"),
        ),
      ).rejects.toThrow("ORDER_DIRECT_DESTINATION_REQUIRED");
      const delivery = await fixture.run((tx, scope) =>
        sales.completeDirectOrder(tx, scope, order.id, "DE", "2026-03-06"),
      );
      expect(delivery.lines).toEqual([{ lineId, quantity: 2 }]);
      const updated = await fixture.run((tx, scope) =>
        sales.orderView(tx, scope, order.id),
      );
      expect(updated).toMatchObject({
        directFulfillment: true,
        version: order.version + 2,
        status: "closed",
        lines: [
          {
            quantity: 2,
            reserved: 0,
            delivered: 2,
            canceled: 0,
            outstanding: 0,
          },
        ],
        deliveries: [
          {
            id: delivery.deliveryId,
            directFulfillment: true,
            deliveredOn: new Date("2026-03-06"),
            destination,
          },
        ],
      });
      await expect(
        fixture.run((tx, scope) =>
          sales.completeDirectOrder(tx, scope, order.id, "DE", "2026-03-06"),
        ),
      ).rejects.toThrow("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT");
      await expect(
        fixture.run((tx, scope) =>
          sales.releaseDirectOrder(tx, scope, order.id),
        ),
      ).rejects.toThrow("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT");
      await expect(
        fixture.run((tx, scope) =>
          sales.fulfilmentReference(tx, scope, delivery.deliveryId),
        ),
      ).rejects.toThrow("DELIVERY_DIRECT_FULFILLMENT");
      expect(
        await fixture.run((tx, scope) => sales.listFulfilments(tx, scope)),
      ).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: delivery.deliveryId }),
        ]),
      );

      const issue = () =>
        fixture.run((tx, scope) =>
          sales.issueDelivery(tx, scope, delivery.deliveryId, {
            issuerReleaseId,
            issueDate: "2026-03-06",
            dueDate: "2026-04-06",
            confirmed: true,
          }),
        );
      const invoices = await Promise.all([issue(), issue()]);
      expect(invoices[0]).toMatchObject({
        id: invoices[1].id,
        finance: { totalMicros: 47_600_000n },
      });
      await fixture.run(async (tx) => {
        expect(
          await tx.financeStockItem.findUniqueOrThrow({
            where: { id: itemId },
          }),
        ).toMatchObject({ onHand: stock.onHand, reserved: stock.reserved });
        expect(await tx.financeStockMovement.count({ where: { itemId } })).toBe(
          stockMovements,
        );
      });
    });

    it("keeps supplier handoff physical and the native direct delivery commercial for a fractional package", async () => {
      const stock = await fixture.run(async (tx, scope) => {
        const row = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: fixture.itemId },
        });
        const article = await articleDetails(tx, scope, row.articleId);
        await patchArticle(tx, scope, article.id, {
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
        return row;
      });
      const order = await newOrder([{ quantity: "1.5", unitCode: "carton" }]);
      const lineId = order.lines[0]!.id;
      const handoff = await fixture.run((tx, scope) =>
        sales.claimDirectOrder(tx, scope, order.id, order.version),
      );
      expect(handoff.lines).toEqual([
        { lineId, articleId: stock.articleId, quantity: 15 },
      ]);
      const delivery = await fixture.run((tx, scope) =>
        sales.completeDirectOrder(tx, scope, order.id, "DE", "2026-03-06"),
      );
      expect(delivery.lines).toEqual([{ lineId, quantity: "1.5" }]);
      expect(delivery.shipmentLines).toEqual([{ lineId, quantity: 15 }]);
      const completed = await fixture.run((tx, scope) =>
        sales.orderView(tx, scope, order.id),
      );
      expect(completed).toMatchObject({
        status: "closed",
        lines: [{ delivered: "1.5", outstanding: 0 }],
      });
      const current = await fixture.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({ where: { id: stock.id } }),
      );
      expect(current).toMatchObject({
        onHand: stock.onHand,
        reserved: stock.reserved,
      });
    });

    it("restores normal fulfillment after release and refuses transfer of a reserved order", async () => {
      const order = await newOrder();
      await fixture.run((tx, scope) =>
        sales.claimDirectOrder(tx, scope, order.id, order.version),
      );
      await fixture.run((tx, scope) =>
        sales.releaseDirectOrder(tx, scope, order.id),
      );
      await expect(
        fixture.run((tx, scope) => sales.orderView(tx, scope, order.id)),
      ).resolves.toMatchObject({
        directFulfillment: false,
        version: order.version + 2,
      });

      const lines = [{ lineId: order.lines[0]!.id, quantity: 1 }];
      await fixture.run((tx, scope) =>
        sales.reserve(tx, scope, order.id, {
          externalKey: randomUUID(),
          lines,
        }),
      );
      await expect(
        fixture.run((tx, scope) =>
          sales.claimDirectOrder(tx, scope, order.id, order.version + 2),
        ),
      ).rejects.toThrow("ORDER_NOT_ELIGIBLE_FOR_DIRECT_FULFILLMENT");
      const delivery = await fixture.run((tx, scope) =>
        sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-03-06",
          lines,
        }),
      );
      expect(delivery.directFulfillment).toBe(false);
      expect(
        await fixture.run((tx, scope) => sales.listFulfilments(tx, scope)),
      ).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: delivery.id })]),
      );
    });

    it("also blocks the ordinary delivery route for article-only Sales lines", async () => {
      const article = await fixture.run((tx, scope) =>
        createArticle(tx, scope, {
          sku: randomUUID(),
          name: "Synthetic untracked product",
          baseUnitCode: "piece",
          master: { articleType: "stock", stockMode: "none" },
          activate: true,
        }),
      );
      const order = await newOrder([
        { itemId: undefined, articleId: article.id },
      ]);
      const lineId = order.lines[0]!.id;
      expect(order.lines[0]).toMatchObject({
        itemId: null,
        articleId: article.id,
      });
      await expect(
        fixture.run((tx, scope) =>
          sales.claimDirectOrder(tx, scope, order.id, order.version),
        ),
      ).resolves.toMatchObject({
        lines: [{ lineId, articleId: article.id, quantity: 2 }],
      });
      await expect(
        fixture.run((tx, scope) =>
          sales.deliver(tx, scope, order.id, {
            externalKey: randomUUID(),
            deliveredOn: "2026-03-06",
            lines: [{ lineId, quantity: 1 }],
          }),
        ),
      ).rejects.toThrow("ORDER_DIRECT_FULFILLMENT");
    });
    it("keeps mixed goods and service orders outside the F06 pilot", async () => {
      vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", fixture.projectId);
      try {
        const order = await newOrder([
          { quantity: 1, unitNet: "1000.00" },
          { itemId: undefined, description: "Synthetic service" },
        ]);
        await expect(
          fixture.run((tx, scope) =>
            createSalesOrderAdvanceRequest(tx, scope, order.id, {
              expectedVersion: order.version,
              required: "357.00",
            }),
          ),
        ).rejects.toMatchObject({ code: "SALES_ADVANCE_ORDER_INELIGIBLE" });
        expect(
          await fixture.run((tx) =>
            tx.salesAdvanceRequest.count({ where: { orderId: order.id } }),
          ),
        ).toBe(0);
      } finally {
        vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", undefined);
      }
    });

    it("keeps an F06 request out of direct fulfillment and service proof after the test profile is disabled", async () => {
      vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", fixture.projectId);
      const order = await newOrder([{ quantity: 1, unitNet: "1000.00" }]);
      const payload = { expectedVersion: order.version, required: "357.00" };
      const request = await fixture.run((tx, scope) =>
        createSalesOrderAdvanceRequest(tx, scope, order.id, payload),
      );
      expect(request).toMatchObject({
        request: { orderVersion: order.orderRevision, required: "357.00" },
      });
      vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", undefined);

      await expect(
        fixture.run((tx, scope) =>
          sales.claimDirectOrder(tx, scope, order.id, order.version),
        ),
      ).rejects.toMatchObject({
        code: "SALES_ADVANCE_FULFILLMENT_UNAVAILABLE",
      });
      await expect(
        fixture.run((tx, scope) =>
          sales.assertDirectOrderPartnerMayCommit(tx, scope, order.id),
        ),
      ).rejects.toMatchObject({
        code: "SALES_ADVANCE_FULFILLMENT_UNAVAILABLE",
      });
      await expect(
        fixture.run((tx, scope) =>
          recordServiceProof(tx, scope, order.id, {
            requestId: randomUUID(),
            lineId: order.lines[0]!.id,
            quantity: 1,
            performedOn: "2026-03-06",
          }),
        ),
      ).rejects.toMatchObject({
        code: "SALES_ADVANCE_FULFILLMENT_UNAVAILABLE",
      });
      expect(
        await fixture.run((tx, scope) => sales.orderView(tx, scope, order.id)),
      ).toMatchObject({
        directFulfillment: false,
        version: order.version,
        deliveries: [],
      });
    });
  },
);
