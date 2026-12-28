import { AsyncLocalStorage } from "node:async_hooks";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { authorizedOrderIntake } from "../tenancy/order-intake.ts";
import { publishEvent } from "./events.ts";
import type { DomainEventView } from "./types.ts";

export const erpEvents = {
  order_created: "sales.erp_order_created.v1",
  order_imported: "sales.erp_order_imported.v1",
  order_released: "sales.erp_order_released.v1",
  order_ready: "sales.erp_order_ready.v1",
  delivery_booked: "sales.erp_delivery_booked.v1",
  package_packed: "logistics.erp_package_packed.v1",
  shipment_confirmed: "logistics.erp_shipment_confirmed.v1",
} as const;

export const erpSalesEvents = Object.values(erpEvents).filter((type) =>
  type.startsWith("sales."),
);
export const erpLogisticsEvents = Object.values(erpEvents).filter((type) =>
  type.startsWith("logistics."),
);

export type ErpEventKind = keyof typeof erpEvents;
type Subject =
  | "sales.order"
  | "sales.order_review"
  | "sales.delivery"
  | "logistics.shipment";
type Evidence = {
  orderId?: string;
  orderVersion?: number;
  reviewId?: string;
  deliveryId?: string;
  parcelId?: string;
  readinessEpoch?: number;
  deliveryCount?: number;
};

const context = new AsyncLocalStorage<{
  runId: string;
  cause?: DomainEventView;
}>();

export function erpWorkflowsEnabled() {
  return loadConfig().ORBIT_ERP_WORKFLOWS === "true";
}

export function withErpWorkflowCause<T>(
  runId: string,
  cause: DomainEventView | undefined,
  fn: () => T,
): T {
  return context.run({ runId, cause }, fn);
}

export async function publishErpWorkflowEvent(
  tx: DbTx,
  s: Scope,
  kind: ErpEventKind,
  subjectType: Subject,
  subjectId: string,
  evidence: Evidence,
) {
  if (!erpWorkflowsEnabled()) return;
  const source = context.getStore();
  const type = erpEvents[kind];
  return publishEvent(tx, s, {
    type,
    subject: { type: subjectType, id: subjectId },
    actor:
      (s.userId === "worker" || authorizedOrderIntake(tx, s))
        ? { kind: "system", id: s.userId }
        : { kind: "user", id: s.userId },
    origin: type.startsWith("sales.") ? "sales" : "logistics",
    data: { ...evidence, ...(source && { workflowRunId: source.runId }) },
    cause: source?.cause,
  });
}

export const ERP_WORKFLOW_PREREQUISITE = "sales.erp_prerequisite_changed.v1";

export function publishErpWorkflowPrerequisite(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  prerequisite: "stock" | "pick",
) {
  if (!erpWorkflowsEnabled()) return;
  const source = context.getStore();
  return publishEvent(tx, scope, {
    type: ERP_WORKFLOW_PREREQUISITE,
    subject: { type: "sales.order", id: orderId },
    origin: "sales",
    actor: scope.userId === "worker" ? { kind: "system", id: "worker" } : { kind: "user", id: scope.userId },
    data: { orderId, prerequisite, ...(source && { workflowRunId: source.runId }) },
    cause: source?.cause,
  });
}
