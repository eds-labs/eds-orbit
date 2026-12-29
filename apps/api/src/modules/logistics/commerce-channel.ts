import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { storedParcelPositions } from "../../../../../packages/schemas/src/logistics-parcel-lines.ts";
import { DomainError } from "../../shared.ts";
import {
  commerceShipmentEnabled,
  hasCommerceOrderForShipmentLines,
  readShipmentOrderChannel,
} from "../commerce/contract.ts";
import { shipmentChannelSource } from "../sales/contract.ts";

export async function resolveShipmentChannel(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
  positions: ReadonlyArray<{ lineId: string; quantity: number }>,
) {
  if (!commerceShipmentEnabled()) {
    const linked = await hasCommerceOrderForShipmentLines(
      tx,
      scope,
      positions.map(({ lineId }) => lineId.toLowerCase()),
    );
    return linked
      ? ({
          status: "blocked",
          reasonCode: "COMMERCE_SHIPMENT_CHANNEL_UNAVAILABLE",
        } as const)
      : ({ status: "disabled" } as const);
  }
  try {
    const source = await shipmentChannelSource(
      tx,
      scope,
      deliveryId,
      positions,
    );
    return readShipmentOrderChannel(tx, scope, source);
  } catch (error) {
    if (
      !(error instanceof DomainError) ||
      ![403, 404, 409].includes(error.status)
    )
      throw error;
    return {
      status: "blocked",
      reasonCode: "COMMERCE_SHIPMENT_ORIGIN_UNVERIFIED",
    } as const;
  }
}

export async function assertLegacyShipmentAllowed(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
  rawPositions: unknown,
) {
  const result = await resolveShipmentChannel(
    tx,
    scope,
    deliveryId,
    storedParcelPositions.parse(rawPositions),
  );
  if (result.status === "blocked")
    throw new DomainError(result.reasonCode, 409);
  if (result.status === "mapped")
    throw new DomainError("COMMERCE_SHIPMENT_MANAGED_REQUIRED", 409);
}
