import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { readDispatchTransport } from "../src/modules/logistics/contract.ts";
import { shippingOverview } from "../src/modules/logistics/service.ts";
import { deliver } from "../src/modules/sales/contract.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Dispatch workspace outbound transport evidence",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let deliveryId: string;
    let lineId: string;
    const departureAt = new Date("2026-11-29T13:00:00Z");
    const shipmentIds = {
      label: randomUUID(),
      handedOver: randomUUID(),
      legacy: randomUUID(),
      malformed: randomUUID(),
      return: randomUUID(),
    };

    beforeAll(async () => {
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_MODULE_ROLES", "true");
      vi.stubEnv("ORBIT_FINANCE", "true");
      vi.stubEnv("ORBIT_SALES", "true");
      vi.stubEnv("ORBIT_INVENTORY", "true");
      vi.stubEnv("ORBIT_LOGISTICS", "true");
      vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
      fixture = await shippingFixture();
      const order = await fixture.replayShopMessage();
      lineId = order.lines[0]!.id;
      deliveryId = (
        await fixture.run((tx, scope) =>
          deliver(tx, scope, order.id, {
            externalKey: randomUUID(),
            deliveredOn: "2026-11-29",
            lines: [{ lineId, quantity: 2 }],
          }),
        )
      ).id;
      await fixture.run(async (tx, { workspaceId, projectId }) => {
        await tx.financeShipment.createMany({
          data: [
            {
              id: shipmentIds.label,
              status: "label_created",
              lines: [{ lineId, quantity: 1 }],
            },
            {
              id: shipmentIds.handedOver,
              createdAt: new Date("2025-01-01T00:00:00Z"),
              status: "in_transit",
              lastEventAt: departureAt,
              lines: [{ lineId, quantity: 1 }],
            },
            {
              id: shipmentIds.legacy,
              status: "delivered",
              lines: [{ lineId, quantity: 1 }],
            },
            {
              id: shipmentIds.malformed,
              status: "in_transit",
              lastEventAt: departureAt,
              lines: [{ lineId, quantity: -1 }],
            },
            {
              id: shipmentIds.return,
              originShipmentId: shipmentIds.handedOver,
              status: "delivered",
              lastEventAt: departureAt,
              lines: [{ lineId, quantity: 1 }],
            },
          ].map((row) => ({
            ...row,
            workspaceId,
            projectId,
            deliveryId,
            companyId: fixture.companies.customerA!.id,
            carrier: "synthetic",
            service: "test",
            externalKey: row.id,
            providerReference: row.id,
            requestHash: row.id,
            parcel: fixture.parcel,
            trackingNumber: "SYNTHETIC-TRACKING",
          })),
        });
      });
    });

    afterAll(async () => {
      if (fixture)
        await authDb.workspace.delete({ where: { id: fixture.workspaceId } });
      vi.unstubAllEnvs();
    });

    it("scopes outbound facts to a delivery and distinguishes genuine milestones from legacy or malformed data", async () => {
      const unknownDeliveryId = randomUUID();
      const result = await fixture.run((tx, scope) =>
        readDispatchTransport(tx, scope, [deliveryId, unknownDeliveryId]),
      );
      expect(result.has(unknownDeliveryId)).toBe(false);
      expect(result.get(deliveryId)).toEqual({
        complete: true,
        shipments: expect.arrayContaining([
          {
            id: shipmentIds.label,
            status: "label_created",
            lines: [{ lineId, quantity: 1 }],
            validLines: true,
          },
          {
            id: shipmentIds.handedOver,
            status: "in_transit",
            lines: [{ lineId, quantity: 1 }],
            validLines: true,
          },
          {
            id: shipmentIds.legacy,
            status: "unknown",
            lines: [{ lineId, quantity: 1 }],
            validLines: true,
          },
          {
            id: shipmentIds.malformed,
            status: "in_transit",
            lines: [],
            validLines: false,
          },
        ]),
      });
      expect(result.get(deliveryId)?.shipments).toHaveLength(4);

      const other = await fixture.run(
        (tx, scope) => readDispatchTransport(tx, scope, [deliveryId]),
        "owner",
        fixture.otherProjectId,
      );
      expect(other.size).toBe(0);
    });

    it("requires the actual actor to hold Logistics read permission", async () => {
      await expect(
        fixture.run(
          (tx, scope) =>
            readDispatchTransport(tx, { ...scope, role: "owner" }, [
              deliveryId,
            ]),
          "viewer",
        ),
      ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

      const role = {
        projectId: fixture.projectId,
        userId: fixture.people.editor!.id,
        moduleId: "logistics",
      };
      await authDb.projectMemberModuleRole.upsert({
        where: { projectId_userId_moduleId: role },
        create: { ...role, workspaceId: fixture.workspaceId, role: "none" },
        update: { role: "none" },
      });
      await expect(
        fixture.run(
          (tx, scope) => readDispatchTransport(tx, scope, [deliveryId]),
          "editor",
        ),
      ).rejects.toMatchObject({ status: 404, code: "MODULE_NOT_AVAILABLE" });
    });
    it("keeps the latest-200 overview and includes older focused shipments only in their project", async () => {
      const oldest = shipmentIds.handedOver;
      await fixture.run(async (tx, { workspaceId, projectId }) => {
        await tx.financeShipment.createMany({
          data: Array.from({ length: 200 }, (_, index) => {
            const id = randomUUID();
            return {
              id,
              workspaceId,
              projectId,
              deliveryId,
              companyId: fixture.companies.customerA!.id,
              createdAt: new Date(Date.UTC(2026, 11, 25, 12, 0, index)),
              externalKey: id,
              providerReference: id,
              requestHash: id,
              carrier: "synthetic",
              service: "test",
              status: "pending",
              parcel: fixture.parcel,
              lines: [{ lineId, quantity: 1 }],
            };
          }),
        });
      });
      const latest = await fixture.run((tx, scope) =>
        shippingOverview(tx, scope),
      );
      expect(latest.shipments).toHaveLength(200);
      expect(latest.shipments.some(({ id }) => id === oldest)).toBe(false);

      const focused = await fixture.run((tx, scope) =>
        shippingOverview(tx, scope, oldest),
      );
      expect(focused.shipments.map(({ id }) => id)).toEqual([
        oldest,
        ...latest.shipments.slice(0, 199).map(({ id }) => id),
      ]);
      const elsewhere = await fixture.run(
        (tx, scope) => shippingOverview(tx, scope, oldest),
        "owner",
        fixture.otherProjectId,
      );
      expect(elsewhere.shipments.some(({ id }) => id === oldest)).toBe(false);
    });
  },
);
