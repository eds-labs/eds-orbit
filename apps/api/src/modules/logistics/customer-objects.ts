import type { CustomerObjectProvider } from "../../platform/modules/customer-objects.ts";
import { DomainError } from "../../shared.ts";
const missing = (): never => {
  throw new DomainError("NOT_FOUND", 404);
};
export const shipmentProvider: CustomerObjectProvider = {
  kind: "shipment",
  async resolve(tx, s, companyId, id, grantorId) {
    const row =
      (await tx.financeShipment.findFirst({
        where: { projectId: s.projectId, id: id, companyId },
      })) ?? missing();
    const events = await tx.financeTrackingEvent.findMany({
      where: { projectId: s.projectId, shipmentId: row.id, notified: true },
      orderBy: { occurredAt: "desc" },
      take: 100,
    });
    return {
      kind: "shipment" as const,
      title: row.externalKey,
      status: row.status,
      trackingNumber: row.trackingNumber,
      returnShipment: !!row.originShipmentId,
      events: events.map((e) => ({
        id: e.id,
        state: e.state,
        at: e.occurredAt,
      })),
    };
  },
  async list(tx, s) {
    return (
      await tx.financeShipment.findMany({
        where: { projectId: s.projectId },
        take: 200,
      })
    ).map((o) => ({
      kind: "shipment",
      id: o.id,
      companyId: o.companyId,
      title: o.externalKey,
    }));
  },
};
export const returnProvider: CustomerObjectProvider = {
  kind: "return",
  async resolve(tx, s, companyId, id) {
    const row =
      (await tx.financeReturnCase.findFirst({
        where: { projectId: s.projectId, id: id, companyId },
      })) ?? missing();
    return {
      kind: "return" as const,
      title: row.externalKey,
      status: row.state,
      message: row.customerMessage,
    };
  },
  async list(tx, s) {
    return (
      await tx.financeReturnCase.findMany({
        where: { projectId: s.projectId },
        take: 200,
      })
    ).map((o) => ({
      kind: "return",
      id: o.id,
      companyId: o.companyId,
      title: o.externalKey,
    }));
  },
};
