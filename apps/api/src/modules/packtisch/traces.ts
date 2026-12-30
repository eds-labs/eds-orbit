import type {
  PackAction,
  PackDraft,
} from "../../../../../packages/schemas/src/packtisch.ts";
import type { SalesPickListPreview } from "../../../../../packages/schemas/src/sales-pick-list.ts";
import { DomainError } from "../../platform/shared.ts";

export type PickPosition =
  SalesPickListPreview["groups"][number]["positions"][number];
type TracedPosition = PickPosition & { traceId: string };
type TracePolicy = { mode: "none" | "lot" | "serial"; expiryRequired: boolean };
type Capture = Extract<PackAction, { type: "trace" }>;
type Removal = Extract<PackAction, { type: "remove-trace" }>;
type PackedPosition = PackDraft["pieces"][number]["positions"][number];
type PackedTrace = NonNullable<PackedPosition["traces"]>[number];

export const positionKey = ({
  lineId,
  itemId,
}: {
  lineId: string;
  itemId: string;
}) => `${lineId}:${itemId}`;

export function requiresTrace(position: PickPosition) {
  return Boolean(
    position.traceId ||
    position.lotNumber ||
    position.serialNumber ||
    position.expiryDate,
  );
}

function isTraced(position: PickPosition): position is TracedPosition {
  return position.traceId !== null;
}

function traceMatches(
  position: TracedPosition,
  trace: Capture["trace"] | Removal["trace"],
) {
  return trace.kind === "serial"
    ? position.serialNumber === trace.code
    : position.serialNumber === null && position.lotNumber === trace.code;
}

function checkPolicy(
  position: TracedPosition,
  policy: TracePolicy | undefined,
) {
  const mode = position.serialNumber !== null ? "serial" : "lot";
  if (policy?.mode !== mode || (mode === "lot" && position.lotNumber === null))
    throw new DomainError("PACKTISCH_TRACE_POLICY_CHANGED", 409);
  return policy;
}

function checkExpiry(
  position: TracedPosition,
  expiryDate: string | undefined,
  policy: TracePolicy,
) {
  if (policy.expiryRequired && (!expiryDate || !position.expiryDate))
    throw new DomainError("PACKTISCH_EXPIRY_REQUIRED", 409);
  if (expiryDate !== undefined && expiryDate !== position.expiryDate)
    throw new DomainError("PACKTISCH_EXPIRY_MISMATCH", 409);
}

function writePosition(
  piece: PackDraft["pieces"][number],
  position: Capture["position"],
  traces: PackedTrace[],
) {
  const index = piece.positions.findIndex(
    (entry) => positionKey(entry) === positionKey(position),
  );
  if (!traces.length) {
    if (index >= 0) piece.positions.splice(index, 1);
    return;
  }
  const total = traces.reduce((sum, trace) => sum + Number(trace.quantity), 0);
  if (!Number.isSafeInteger(total) || total > 999_999_999)
    throw new DomainError("PACKTISCH_QUANTITY_EXCEEDED", 409);
  const updated = { ...position, quantity: String(total), traces };
  if (index >= 0) piece.positions[index] = updated;
  else {
    if (piece.positions.length >= 100)
      throw new DomainError("PACKTISCH_POSITION_LIMIT", 409);
    piece.positions.push(updated);
  }
}

/** Consume this line's confirmed allocations in pick order, without reassigning stock. */
export function capturePackTrace(
  draft: PackDraft,
  pick: readonly PickPosition[],
  input: Capture,
  policy: TracePolicy,
) {
  const piece = draft.pieces.find(({ id }) => id === input.pieceId);
  if (!piece) throw new DomainError("NOT_FOUND", 404);
  const key = positionKey(input.position);
  const candidates = pick
    .filter(isTraced)
    .filter(
      (position) =>
        positionKey(position) === key && traceMatches(position, input.trace),
    );
  if (!candidates.length)
    throw new DomainError("PACKTISCH_TRACE_NOT_RESERVED", 409);
  const previous = piece.positions.find((entry) => positionKey(entry) === key);
  if (previous && !previous.traces?.length)
    throw new DomainError("PACKTISCH_TRACE_REQUIRES_NATIVE_REVIEW", 409);
  const used = new Map<string, number>();
  const serialIds =
    input.trace.kind === "serial"
      ? new Set(
          pick
            .filter(isTraced)
            .filter((position) => traceMatches(position, input.trace))
            .map(({ traceId }) => traceId),
        )
      : undefined;
  for (const parcel of draft.pieces) {
    for (const position of parcel.positions) {
      for (const trace of position.traces ?? []) {
        if (serialIds?.has(trace.traceId))
          throw new DomainError("PACKTISCH_SERIAL_ALREADY_CAPTURED", 409);
        if (positionKey(position) === key)
          used.set(
            trace.traceId,
            (used.get(trace.traceId) ?? 0) + Number(trace.quantity),
          );
      }
    }
  }
  if (
    new Set(candidates.map(({ traceId }) => traceId)).size !== candidates.length ||
    (input.trace.kind === "serial" && candidates.length !== 1)
  )
    throw new DomainError("PACKTISCH_TRACE_AMBIGUOUS", 409);
  const entries = new Map(
    previous?.traces?.map((trace) => [trace.traceId, trace]),
  );
  let remaining = input.trace.kind === "serial" ? 1 : input.trace.quantity;
  for (const candidate of candidates) {
    checkExpiry(
      candidate,
      input.trace.expiryDate,
      checkPolicy(candidate, policy),
    );
    const available =
      Number(candidate.quantity) - (used.get(candidate.traceId) ?? 0);
    if (!Number.isSafeInteger(available) || available < 0)
      throw new DomainError("PACKTISCH_TRACE_QUANTITY_INVALID", 409);
    const take = Math.min(available, remaining);
    if (!take) continue;
    const existing = entries.get(candidate.traceId);
    const confirmedExpiryDate =
      existing && existing.confirmedExpiryDate !== input.trace.expiryDate
        ? undefined
        : input.trace.expiryDate;
    entries.set(candidate.traceId, {
      traceId: candidate.traceId,
      quantity: String(Number(existing?.quantity ?? 0) + take),
      ...(confirmedExpiryDate !== undefined && { confirmedExpiryDate }),
    });
    remaining -= take;
    if (!remaining) break;
  }
  if (remaining) throw new DomainError("PACKTISCH_QUANTITY_EXCEEDED", 409);
  writePosition(piece, input.position, [...entries.values()]);
}

export function removePackTrace(
  draft: PackDraft,
  pick: readonly PickPosition[],
  input: Removal,
) {
  const key = positionKey(input.position);
  const piece = draft.pieces.find(({ id }) => id === input.pieceId);
  const current = piece?.positions.find((entry) => positionKey(entry) === key);
  if (!piece || !current?.traces?.length)
    throw new DomainError("NOT_FOUND", 404);
  const removable = new Set(
    pick
      .filter(isTraced)
      .filter(
        (position) =>
          positionKey(position) === key && traceMatches(position, input.trace),
      )
      .map(({ traceId }) => traceId),
  );
  const remaining = current.traces.filter(
    (trace) => !removable.has(trace.traceId),
  );
  if (remaining.length === current.traces.length)
    throw new DomainError("NOT_FOUND", 404);
  writePosition(piece, input.position, remaining);
}

export function assertPackedTraces(
  draft: PackDraft,
  pick: readonly PickPosition[],
  policies: ReadonlyMap<string, TracePolicy>,
) {
  const expected = new Map<string, Map<string, TracedPosition>>();
  for (const position of pick) {
    if (!requiresTrace(position)) continue;
    if (!isTraced(position))
      throw new DomainError("PACKTISCH_TRACE_INCOMPLETE", 409);
    const key = positionKey(position);
    const traces = expected.get(key) ?? new Map<string, TracedPosition>();
    if (traces.has(position.traceId))
      throw new DomainError("PACKTISCH_TRACE_AMBIGUOUS", 409);
    traces.set(position.traceId, position);
    expected.set(key, traces);
  }

  const packed = new Map<string, Map<string, number>>();
  const serials = new Set<string>();
  for (const piece of draft.pieces) {
    for (const position of piece.positions) {
      const key = positionKey(position);
      const reserved = expected.get(key);
      if (!reserved && !position.traces) continue;
      if (!reserved || !position.traces?.length)
        throw new DomainError("PACKTISCH_TRACE_INCOMPLETE", 409);
      const totals = packed.get(key) ?? new Map<string, number>();
      const seen = new Set<string>();
      let sum = 0;
      for (const trace of position.traces) {
        const picked = reserved.get(trace.traceId);
        if (!picked || seen.has(trace.traceId))
          throw new DomainError("PACKTISCH_TRACE_NOT_RESERVED", 409);
        seen.add(trace.traceId);
        checkExpiry(
          picked,
          trace.confirmedExpiryDate,
          checkPolicy(picked, policies.get(picked.articleId)),
        );
        const quantity = Number(trace.quantity);
        if (
          !Number.isSafeInteger(quantity) ||
          quantity <= 0 ||
          (picked.serialNumber !== null && quantity !== 1)
        )
          throw new DomainError("PACKTISCH_TRACE_QUANTITY_INVALID", 409);
        if (picked.serialNumber !== null) {
          if (serials.has(picked.serialNumber))
            throw new DomainError("PACKTISCH_SERIAL_ALREADY_CAPTURED", 409);
          serials.add(picked.serialNumber);
        }
        sum += quantity;
        totals.set(trace.traceId, (totals.get(trace.traceId) ?? 0) + quantity);
      }
      if (sum !== Number(position.quantity))
        throw new DomainError("PACKTISCH_TRACE_INCOMPLETE", 409);
      packed.set(key, totals);
    }
  }
  for (const [key, reserved] of expected) {
    for (const [traceId, position] of reserved) {
      if (packed.get(key)?.get(traceId) !== Number(position.quantity))
        throw new DomainError("PACKTISCH_TRACE_INCOMPLETE", 409);
    }
  }
}
