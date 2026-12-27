import type {
  ShipmentWorkflowDelivery,
  ShipmentWorkflowParcel,
} from "../../../../../packages/schemas/src/logistics-shipment-workflow.ts";
import type { DispatchTransport } from "../logistics/contract.ts";

type Parcel = Pick<
  ShipmentWorkflowParcel,
  "id" | "cancellationState" | "handedOverAt"
> & {
  method: { environment: string | null } | null;
};
type HandoverDelivery = {
  parcelLines: Pick<
    ShipmentWorkflowDelivery["parcelLines"][number],
    "lineId" | "deliveredQuantity"
  >[];
  items: Parcel[];
};

export function coversShippableLines(
  lines: HandoverDelivery["parcelLines"],
  parcels: readonly {
    lines: readonly { lineId: string; quantity: number }[];
  }[],
) {
  const expected = new Map(
    lines
      .filter(({ deliveredQuantity }) => deliveredQuantity > 0)
      .map(({ lineId, deliveredQuantity }) => [lineId, deliveredQuantity]),
  );
  if (!expected.size) return false;
  const quantities = new Map<string, number>();
  for (const { lines } of parcels) {
    const positions = new Set<string>();
    for (const { lineId, quantity } of lines) {
      if (!expected.has(lineId) || positions.has(lineId)) return false;
      positions.add(lineId);
      quantities.set(lineId, (quantities.get(lineId) ?? 0) + quantity);
    }
  }
  return [...expected].every(
    ([lineId, quantity]) => quantities.get(lineId) === quantity,
  );
}

const progressive = new Set(["in_transit", "out_for_delivery", "delivered"]);

/** A PDF, a tracking number and the book-out do not constitute transport. */
export function hasCompleteHandover(
  workflow: HandoverDelivery,
  transport?: DispatchTransport,
) {
  if (!transport?.complete) return false;
  const reported = new Map(
    transport.shipments.map((parcel) => [parcel.id, parcel]),
  );
  const confirmed = workflow.items.flatMap((parcel) => {
    if (parcel.cancellationState !== "active") return [];
    const evidence = reported.get(parcel.id);
    if (!evidence?.validLines) return [];
    const progressed =
      parcel.method?.environment !== "test" && progressive.has(evidence.status);
    return parcel.handedOverAt || progressed ? [evidence] : [];
  });
  return coversShippableLines(workflow.parcelLines, confirmed);
}
