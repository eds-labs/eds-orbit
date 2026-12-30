import { Prisma } from "../../../../../packages/db/src/index.ts";
import type {
  PackAction,
  PackDraft,
} from "../../../../../packages/schemas/src/packtisch.ts";
import { DomainError } from "../../platform/shared.ts";
import { positionKey, requiresTrace, type PickPosition } from "./traces.ts";

type Move = Extract<PackAction, { type: "move" }>;
type Piece = PackDraft["pieces"][number];
type PackedPosition = Piece["positions"][number];
type Trace = NonNullable<PackedPosition["traces"]>[number];
type TraceSelection = Extract<Move["contents"], { kind: "trace" }>["traces"];

export function numberPackPieces(draft: PackDraft) {
  let next = Math.max(
    draft.nextPieceNumber ?? 1,
    ...draft.pieces.map(({ number }) => (number ?? 0) + 1),
  );
  for (const piece of draft.pieces) {
    if (piece.number !== undefined) continue;
    if (next >= 2_147_483_647)
      throw new DomainError("PACKTISCH_PIECE_LIMIT", 409);
    piece.number = next++;
  }
  draft.nextPieceNumber = next;
}

function writePosition(
  piece: Piece,
  key: string,
  position: PackedPosition | undefined,
) {
  const index = piece.positions.findIndex(
    (entry) => positionKey(entry) === key,
  );
  if (index >= 0) {
    if (position) piece.positions[index] = position;
    else piece.positions.splice(index, 1);
  } else if (position) {
    piece.positions.push(position);
  }
}

function moveTraces(
  source: Trace[],
  target: Trace[],
  requested: TraceSelection,
  picked: PickPosition[],
): [Trace[], Trace[]] {
  const remaining = new Map(source.map((trace) => [trace.traceId, trace]));
  const received = new Map(target.map((trace) => [trace.traceId, trace]));
  const moved = new Set<string>();

  for (const entry of requested) {
    const from = remaining.get(entry.traceId);
    const to = received.get(entry.traceId);
    const reserved = picked.find(({ traceId }) => traceId === entry.traceId);
    if (!from || !reserved || moved.has(entry.traceId))
      throw new DomainError("PACKTISCH_TRACE_NOT_RESERVED", 409);
    const amount = new Prisma.Decimal(entry.quantity);
    const available = new Prisma.Decimal(from.quantity);
    if (!amount.isInteger() || amount.lte(0) || amount.gt(available))
      throw new DomainError("PACKTISCH_TRACE_QUANTITY_INVALID", 409);
    if (
      reserved.serialNumber !== null &&
      (!amount.eq(1) || !available.eq(1) || to)
    )
      throw new DomainError("PACKTISCH_SERIAL_ALREADY_CAPTURED", 409);
    if (to && to.confirmedExpiryDate !== from.confirmedExpiryDate)
      throw new DomainError("PACKTISCH_EXPIRY_MISMATCH", 409);

    moved.add(entry.traceId);
    const left = available.minus(amount);
    if (left.isZero()) remaining.delete(entry.traceId);
    else remaining.set(entry.traceId, { ...from, quantity: left.toFixed() });
    received.set(entry.traceId, {
      ...from,
      quantity: amount.plus(to?.quantity ?? "0").toFixed(),
    });
  }
  return [[...remaining.values()], [...received.values()]];
}

function tracePosition(
  position: Move["position"],
  traces: Trace[],
): PackedPosition | undefined {
  if (!traces.length) return undefined;
  const total = traces.reduce(
    (sum, trace) => sum.plus(trace.quantity),
    new Prisma.Decimal(0),
  );
  return { ...position, quantity: total.toFixed(), traces };
}

export function movePackContents(
  draft: PackDraft,
  positions: PickPosition[],
  input: Move,
) {
  const source = draft.pieces.find(({ id }) => id === input.sourcePieceId);
  const target = draft.pieces.find(({ id }) => id === input.targetPieceId);
  const key = positionKey(input.position);
  const picked = positions.filter((entry) => positionKey(entry) === key);
  const from = source?.positions.find((entry) => positionKey(entry) === key);
  const to = target?.positions.find((entry) => positionKey(entry) === key);
  if (!source || !target || !from || !picked.length)
    throw new DomainError("NOT_FOUND", 404);
  if (source === target)
    throw new DomainError("PACKTISCH_MOVE_SAME_PIECE", 409);
  if (!to && target.positions.length >= 100)
    throw new DomainError("PACKTISCH_POSITION_LIMIT", 409);

  const tracked = picked.some(requiresTrace);
  if (
    tracked &&
    input.contents.kind === "trace" &&
    from.traces &&
    (!to || to.traces)
  ) {
    const [remaining, received] = moveTraces(
      from.traces,
      to?.traces ?? [],
      input.contents.traces,
      picked,
    );
    writePosition(source, key, tracePosition(input.position, remaining));
    writePosition(target, key, tracePosition(input.position, received));
    return;
  }
  if (
    tracked ||
    input.contents.kind !== "quantity" ||
    from.traces ||
    to?.traces
  )
    throw new DomainError("PACKTISCH_TRACE_REQUIRES_NATIVE_REVIEW", 409);

  const amount = new Prisma.Decimal(input.contents.quantity);
  const available = new Prisma.Decimal(from.quantity);
  if (amount.lte(0) || amount.gt(available))
    throw new DomainError("PACKTISCH_QUANTITY_EXCEEDED", 409);
  const remaining = available.minus(amount);
  writePosition(
    source,
    key,
    remaining.isZero()
      ? undefined
      : { ...input.position, quantity: remaining.toFixed() },
  );
  writePosition(target, key, {
    ...input.position,
    quantity: amount.plus(to?.quantity ?? "0").toFixed(),
  });
}
