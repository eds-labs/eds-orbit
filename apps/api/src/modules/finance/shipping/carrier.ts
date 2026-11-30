import type {
  ShipmentInput,
  TrackingInput,
} from "../../../../../../packages/schemas/src/customer-shipping.ts";
import { loadConfig } from "../../../../../../packages/config/src/index.ts";

export type CarrierBooking = {
  reference: string;
  bookingId: string;
  trackingNumber: string;
  costMinor: number;
  currency: string;
  labelPdf: Uint8Array;
};
export type CarrierLookup =
  | { status: "found"; booking: CarrierBooking }
  | { status: "absent" | "unknown" };
/** A future carrier must guarantee booking idempotency and reference lookup. */
export interface ShippingCarrier {
  id: string;
  idempotentBooking: true;
  lookup(reference: string): Promise<CarrierLookup>;
  book(
    reference: string,
    input: Pick<ShipmentInput, "service" | "parcel">,
  ): Promise<CarrierBooking>;
  track(bookingId: string): Promise<TrackingInput[]>;
}
let fixture: ShippingCarrier | null = null;
/** No production provider is selected by the pilot. This hook never runs live. */
export function setShippingCarrierForTests(value: ShippingCarrier | null) {
  if (loadConfig().EXECUTION_MODE !== "test")
    throw new Error("TEST_MODE_REQUIRED");
  fixture = value;
}
export function shippingCarrier(id: string): ShippingCarrier | null {
  return loadConfig().EXECUTION_MODE === "test" && fixture?.id === id
    ? fixture
    : null;
}

export function availableCarriers() {
  return loadConfig().EXECUTION_MODE === "test" && fixture
    ? [{ id: fixture.id, name: "Test carrier" }]
    : [];
}
