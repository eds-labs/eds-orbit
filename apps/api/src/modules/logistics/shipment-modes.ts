export const managedPending = "managed_pending";
export const managedDispatched = "managed_dispatched";
export const pickupPending = "pickup_pending";
export const pickupCompleted = "pickup_completed";

export const pickupShipment = (bookingState: string) =>
  bookingState === pickupPending || bookingState === pickupCompleted;

export const manualShipment = (bookingState: string) =>
  bookingState === managedPending ||
  bookingState === managedDispatched ||
  pickupShipment(bookingState);
