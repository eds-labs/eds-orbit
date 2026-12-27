import {
  ApiError,
  createApiClient,
  type ApiTransport,
} from "@orbit/api-client";
import type { ScanFixture, LabelFixture } from "@orbit/desktop-core";

export interface OrderLine {
  code: string;
  name: string;
  quantity: number;
  fixture: ScanFixture;
}

export interface Order {
  id: string;
  recipient: string;
  state: "ready" | "occupied";
  label: LabelFixture;
  lines: readonly OrderLine[];
}

export interface PackPiece {
  id: number;
  grams: number | null;
}

export interface PackObservation {
  code: string;
  pieceId: number;
}

export interface PackDraft {
  pieces: PackPiece[];
  observations: PackObservation[];
}

export type StationScope = Readonly<{
  project: string;
  warehouse: string;
  station: string;
}>;

export const demoScope = {
  project: "demo-project",
  warehouse: "Demo-Lager",
  station: "PT-01",
} satisfies StationScope;

const widget = {
  code: "0040101",
  name: "Adapter A",
  fixture: "widget",
} as const;
const cable = {
  code: "0040202",
  name: "Verbindungskabel",
  fixture: "cable",
} as const;

const orders: readonly Order[] = [
  {
    id: "DEMO-101",
    recipient: "Musterwerk Nord",
    state: "ready",
    label: "order101",
    lines: [
      { ...widget, quantity: 2 },
      { ...cable, quantity: 1 },
    ],
  },
  {
    id: "DEMO-102",
    recipient: "Testlager Süd",
    state: "ready",
    label: "order102",
    lines: [{ ...cable, quantity: 1 }],
  },
  {
    id: "DEMO-103",
    recipient: "Beispielbetrieb West",
    state: "occupied",
    label: "order102",
    lines: [{ ...widget, quantity: 1 }],
  },
];

export function newDraft(): PackDraft {
  return { pieces: [{ id: 1, grams: null }], observations: [] };
}

export function observe(
  order: Order,
  draft: PackDraft,
  input: PackObservation,
): PackDraft {
  const line = order.lines.find((item) => item.code === input.code);
  if (!line) throw new ApiError("ARTICLE_UNKNOWN", 422);
  if (!draft.pieces.some((piece) => piece.id === input.pieceId)) {
    throw new ApiError("PIECE_UNKNOWN", 422);
  }
  if (packedCount(draft, line.code) >= line.quantity) {
    throw new ApiError("QUANTITY_EXCEEDED", 409);
  }
  return { ...draft, observations: [...draft.observations, input] };
}

export function packedCount(draft: PackDraft, code: string) {
  return draft.observations.filter((item) => item.code === code).length;
}

export function canComplete(order: Order, draft: PackDraft) {
  return (
    order.lines.every(
      (item) => item.quantity === packedCount(draft, item.code),
    ) &&
    draft.pieces.every(
      (piece) =>
        piece.grams !== null &&
        draft.observations.some((item) => item.pieceId === piece.id),
    )
  );
}

const queueOperation = "list_ready_orders";
const claimOperation = "claim_order";

function failure(code: string, status: number) {
  return Response.json({ error: { code } }, { status });
}

function mockTransport(
  scope: StationScope,
  disconnected: boolean,
): ApiTransport {
  return async (operation, options) => {
    if (disconnected) return failure("CORE_OFFLINE", 503);
    if (
      scope.project !== demoScope.project ||
      scope.warehouse !== demoScope.warehouse ||
      scope.station !== demoScope.station
    )
      return failure("SCOPE_DENIED", 403);
    if (operation === queueOperation && options.method === "GET") {
      return Response.json(orders);
    }
    if (operation === claimOperation && options.method === "POST") {
      const order = orders.find((row) => row.id === options.body);
      if (!order) return failure("ORDER_UNKNOWN", 404);
      if (order.state === "occupied") return failure("ORDER_OCCUPIED", 409);
      return Response.json(order);
    }
    return failure("OPERATION_UNSUPPORTED", 404);
  };
}

export function mockOrbit(scope: StationScope, disconnected: boolean) {
  const request = createApiClient(mockTransport(scope, disconnected));

  return {
    listOrders: () => request<Order[]>(queueOperation, { method: "GET" }),
    claimOrder: (id: string) =>
      request<Order>(claimOperation, { method: "POST", body: id }),
  };
}
