import { useEffect, useRef, useSyncExternalStore } from "react";
import { api, ApiError } from "@/lib/api";
import type { ArticleDetail, StockPosition } from "./api";

export const bookingKinds = [
  "receipt",
  "return",
  "withdrawal",
  "adjustment",
] as const;
export type BookingKind = (typeof bookingKinds)[number];
export type BookingDraft = {
  positionId: string;
  kind: BookingKind;
  delta: string;
  reason: string;
};
const emptyDraft: BookingDraft = {
  positionId: "",
  kind: "receipt",
  delta: "",
  reason: "",
};

type BookingPayload = Readonly<{
  externalKey: string;
  kind: BookingKind;
  delta: number;
  reason: string;
}>;
type Movement = BookingPayload & { id: string; itemId: string };
type BookingOperation = Readonly<{
  workspaceProjectUser: string;
  base: string;
  articleId: string;
  sku: string;
  positionId: string;
  location: string;
  unit: string;
  payload: BookingPayload;
}>;

type BookingResult =
  | {
      status: "sending" | "checking" | "uncertain" | "conflict";
      operation: BookingOperation;
    }
  | { status: "confirmed"; operation: BookingOperation; movementId: string }
  | { status: "rejected"; operation: BookingOperation; code: string };
type BookingState = {
  drafts: ReadonlyMap<string, BookingDraft>;
  result: BookingResult | null;
};

const rejectionCodes = new Set([
  "FORBIDDEN",
  "INVENTORY_DISABLED",
  "MODULE_DEPENDENCY_DISABLED",
  "MODULE_DISABLED",
  "MODULE_ENTITLEMENT_REQUIRED",
  "MODULE_NOT_AVAILABLE",
  "MODULE_NOT_FOUND",
  "MOVEMENT_INVALID",
  "NOT_FOUND",
  "ORGANIZATION_MODULE_DISABLED",
  "STOCK_UNAVAILABLE",
  "UNAUTHENTICATED",
  "VALIDATION_FAILED",
]);
const resultTimeoutMs = 10_000;
const bookingTimeoutMs = 20_000;

const emptyState: BookingState = { drafts: new Map(), result: null };
const contexts = new Map<string, BookingState>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function snapshot(scopeKey: string) {
  return contexts.get(scopeKey) ?? emptyState;
}
function unresolved(result: BookingResult | null) {
  return (
    !!result && result.status !== "confirmed" && result.status !== "rejected"
  );
}
function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}
function publish(scopeKey: string, state: BookingState) {
  if (state.drafts.size || state.result) contexts.set(scopeKey, state);
  else contexts.delete(scopeKey);
  // In-app navigation retains both drafts and operations. Browser reload or
  // closing the tab would end this in-memory recovery session.
  const needsWarning = [...contexts.values()].some(
    (context) => context.drafts.size || unresolved(context.result),
  );
  if (needsWarning) window.addEventListener("beforeunload", warnBeforeUnload);
  else window.removeEventListener("beforeunload", warnBeforeUnload);
  for (const listener of listeners) listener();
}
function resultPath(operation: BookingOperation) {
  return `${operation.base}/items/${operation.positionId}/movements`;
}
function matches(operation: BookingOperation, movement: Movement) {
  const payload = operation.payload;
  return (
    typeof movement?.id === "string" &&
    movement.itemId === operation.positionId &&
    movement.externalKey === payload.externalKey &&
    movement.kind === payload.kind &&
    movement.delta === payload.delta &&
    movement.reason === payload.reason
  );
}

export function bookingQuantity(value: BookingDraft) {
  const delta = Number(value.delta);
  if (!Number.isInteger(delta) || !delta || Math.abs(delta) > 1_000_000)
    return null;
  if ((value.kind === "receipt" || value.kind === "return") && delta < 0)
    return null;
  if (value.kind === "withdrawal" && delta > 0) return null;
  return delta;
}

/** Stock movements retain their own confirmation and recovery flow. */
export function useArticleBookingTransition(scopeKey: string, articleId: string | null) {
  const state = useSyncExternalStore(
    subscribe,
    () => snapshot(scopeKey),
    () => emptyState,
  );
  const operation = state.result;
  const unresolvedDraft = unresolved(operation) && operation?.operation.articleId === articleId;
  return {
    dirty: Boolean(articleId && state.drafts.has(articleId) && !unresolvedDraft),
    saving: unresolvedDraft && (operation?.status === "sending" || operation?.status === "checking"),
    discard() {
      if (!articleId) return;
      const current = snapshot(scopeKey);
      if (unresolved(current.result) && current.result?.operation.articleId === articleId) return;
      const drafts = new Map(current.drafts);
      if (drafts.delete(articleId)) publish(scopeKey, { ...current, drafts });
    },
  };
}

/** A booking is retained under the scope and stock ID of the original request. */
export function useArticleBooking({
  scopeKey,
  base,
  onConfirmed,
}: {
  scopeKey: string;
  base: string;
  onConfirmed: () => void;
}) {
  const state = useSyncExternalStore(
    subscribe,
    () => snapshot(scopeKey),
    () => emptyState,
  );
  const refreshedMovement = useRef<string | null>(null);
  useEffect(() => {
    if (
      state.result?.status === "confirmed" &&
      refreshedMovement.current !== state.result.movementId
    ) {
      refreshedMovement.current = state.result.movementId;
      onConfirmed();
    }
  }, [state.result, onConfirmed]);
  function updateDraft(articleId: string, change: Partial<BookingDraft>) {
    const current = snapshot(scopeKey);
    if (unresolved(current.result)) return;
    const drafts = new Map(current.drafts);
    const updated = { ...(drafts.get(articleId) ?? emptyDraft), ...change };
    if (
      updated.positionId ||
      updated.kind !== "receipt" ||
      updated.delta ||
      updated.reason
    )
      drafts.set(articleId, updated);
    else drafts.delete(articleId);
    publish(scopeKey, { ...current, drafts });
  }
  function clearDraft(articleId: string) {
    const current = snapshot(scopeKey);
    if (unresolved(current.result)) return;
    const drafts = new Map(current.drafts);
    if (drafts.delete(articleId)) publish(scopeKey, { ...current, drafts });
  }
  function record(result: BookingResult) {
    const owner = result.operation.workspaceProjectUser;
    const current = snapshot(owner);
    const drafts = new Map(current.drafts);
    if (result.status === "confirmed")
      drafts.delete(result.operation.articleId);
    publish(owner, { result, drafts });
  }
  function accept(operation: BookingOperation, movement: Movement) {
    if (!matches(operation, movement)) {
      record({ status: "conflict", operation });
      return;
    }
    record({ status: "confirmed", operation, movementId: movement.id });
  }

  async function check(
    operation: BookingOperation,
  ): Promise<"present" | "absent" | "unavailable"> {
    record({ status: "checking", operation });
    try {
      const { movement } = await api<{ movement: Movement | null }>(
        `${resultPath(operation)}/${encodeURIComponent(operation.payload.externalKey)}`,
        { signal: AbortSignal.timeout(resultTimeoutMs) },
      );
      if (movement) {
        accept(operation, movement);
        return "present";
      }
      record({ status: "uncertain", operation });
      return "absent";
    } catch (error) {
      record({
        status:
          error instanceof ApiError && error.code === "RETRY_CONFLICT"
            ? "conflict"
            : "uncertain",
        operation,
      });
      return "unavailable";
    }
  }

  async function transmit(
    operation: BookingOperation,
    previouslyUncertain: boolean,
  ) {
    record({ status: "sending", operation });
    try {
      const movement = await api<Movement>(resultPath(operation), {
        method: "POST",
        body: JSON.stringify(operation.payload),
        signal: AbortSignal.timeout(bookingTimeoutMs),
      });
      accept(operation, movement);
    } catch (error) {
      if (error instanceof ApiError && error.code === "RETRY_CONFLICT") {
        record({ status: "conflict", operation });
      } else if (
        !previouslyUncertain &&
        error instanceof ApiError &&
        error.status < 500 &&
        rejectionCodes.has(error.code)
      ) {
        record({ status: "rejected", operation, code: error.code });
      } else {
        await check(operation);
      }
    }
  }

  async function start(article: ArticleDetail, position: StockPosition, locationLabel = position.location) {
    const current = snapshot(scopeKey);
    const draft = current.drafts.get(article.id);
    if (
      unresolved(current.result) ||
      !draft ||
      draft.positionId !== position.id ||
      !article.positions.some((entry) => entry.id === position.id)
    )
      return;
    const delta = bookingQuantity(draft);
    const reason = draft.reason.trim();
    if (delta === null || !reason || reason.length > 500) return;
    const payload = Object.freeze({
      externalKey: crypto.randomUUID(),
      kind: draft.kind,
      delta,
      reason,
    });
    const operation = Object.freeze({
      workspaceProjectUser: scopeKey,
      base,
      articleId: article.id,
      sku: article.sku,
      positionId: position.id,
      location: locationLabel,
      unit: article.unit,
      payload,
    });
    await transmit(operation, false);
  }

  async function reconcile(retry: boolean) {
    const result = snapshot(scopeKey).result;
    if (result?.status !== "uncertain") return;
    const operation = result.operation;
    if (
      (await check(operation)) === "absent" &&
      retry &&
      snapshot(scopeKey).result?.operation === operation
    )
      await transmit(operation, true);
  }

  function dismissResult() {
    const current = snapshot(scopeKey);
    if (current.result && !unresolved(current.result))
      publish(scopeKey, { ...current, result: null });
  }

  return {
    result: state.result,
    locked: unresolved(state.result),
    draftFor: (articleId: string) => state.drafts.get(articleId) ?? emptyDraft,
    updateDraft,
    clearDraft,
    start,
    reconcile,
    dismissResult,
  };
}

export type ArticleBooking = ReturnType<typeof useArticleBooking>;
