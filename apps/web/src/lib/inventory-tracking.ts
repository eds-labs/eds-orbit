export type TrackingMode = "none" | "lot" | "serial";
export type TrackingPolicy = {
  mode: TrackingMode;
  rotation: "fifo" | "fefo";
  expiryRequired: boolean;
  version: number;
};
export type StockTrace = {
  id: string;
  itemId: string;
  lotCode: string | null;
  expiresOn: string | null;
  serial: string | null;
  receivedAt: string;
  expired: boolean;
  onHand: number;
  reserved: number;
  inspectionOnHand: number;
};
type TraceMovement = {
  traceId: string;
  movementId: string;
  kind: string;
  createdAt: string;
  delta: number;
  reservedDelta: number;
  inspectionDelta: number;
  reversesMovementId: string | null;
};
export type TrackingPage = {
  policy: TrackingPolicy;
  items: StockTrace[];
  movements: TraceMovement[];
  nextCursor: string | null;
  nextTraceCursor: string | null;
};
