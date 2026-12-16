import { localOf, resolveLocalTime } from "../../platform/time/zoned-time.ts";

export const recurringOrderTimeZone = "Europe/Berlin";

export function recurringOrderPeriod(at: Date) {
  return localOf(at, recurringOrderTimeZone).slice(0, 7);
}

export function recurringOrderDate(at: Date) {
  return localOf(at, recurringOrderTimeZone).slice(0, 10);
}

type Window = { startsOn: string; endsOn: string };

export function recurringOrderSlot(period: string, window: Window) {
  const end = new Date(`${period}-01T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const day = end.toISOString().slice(0, 10);
  if (day < window.startsOn || day > window.endsOn) return null;
  const resolved = resolveLocalTime(`${day}T09:00`, recurringOrderTimeZone);
  if (resolved.kind !== "exact")
    throw new Error("Unresolvable Sales monthly slot");
  return { period, day, at: resolved.at };
}

export function nextRecurringOrderSlot(at: Date, window: Window) {
  const date = recurringOrderDate(at);
  if (date > window.endsOn) return null;
  const first = date > window.startsOn ? date : window.startsOn;
  const cursor = new Date(`${first.slice(0, 7)}-01T00:00:00Z`);
  const slot = recurringOrderSlot(first.slice(0, 7), window);
  if (slot && slot.at > at) return slot;
  if (first.startsWith("9999-12")) return null;
  cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  return recurringOrderSlot(cursor.toISOString().slice(0, 7), window);
}
