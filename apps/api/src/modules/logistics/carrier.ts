import type {
  ShipmentInput,
  TrackingInput,
} from "../../../../../packages/schemas/src/customer-shipping.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";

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
export type CarrierVoidRequest = {
  bookingId: string;
  providerReference: string;
  requestId: string;
};
export type CarrierVoidResult = { status: "confirmed" | "absent" | "unknown" };

/** A future carrier must guarantee booking idempotency and reference lookup. */
export interface ShippingCarrier {
  id: string;
  idempotentBooking: true;
  /** Existing integrations require a product unless the adapter says otherwise. */
  requiresProductCode?: false;
  lookup(reference: string): Promise<CarrierLookup>;
  book(
    reference: string,
    input: Pick<ShipmentInput, "service" | "parcel">,
  ): Promise<CarrierBooking>;
  track(bookingId: string): Promise<TrackingInput[]>;
  /** A void must use the stable request identity for the same provider booking. */
  void?(request: CarrierVoidRequest): Promise<CarrierVoidResult>;
  /** Read only. Report absent only with authoritative evidence for that request. */
  lookupVoid?(request: CarrierVoidRequest): Promise<CarrierVoidResult>;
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
