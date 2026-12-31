import type { AgentConfig, Trigger } from "../definitions/schema.ts";
import { localOf, resolveLocalTime } from "../../time/zoned-time.ts";

const DAY = 86_400_000;
type ScheduleTrigger = Extract<Trigger, { kind: "schedule" }>;

export const MINUTE_MS = 60_000;
/** Maximum latency of a normal tick before a run becomes recovery work. */
export const NORMAL_TICK_MS = 15 * MINUTE_MS;
export const SLOT_GRACE_MS = 2 * 60 * MINUTE_MS;

export function effectiveScheduleRecovery(config: Pick<AgentConfig, "scheduleRecovery">) {
  const recovery = config.scheduleRecovery;
  if (!recovery) return { maxAgeMs: SLOT_GRACE_MS, maxCatchUpRuns: 1 };
  if (recovery.policy === "skip") return { maxAgeMs: NORMAL_TICK_MS, maxCatchUpRuns: 0 };
  return {
    maxAgeMs: recovery.maxAgeMinutes * MINUTE_MS,
    maxCatchUpRuns: recovery.policy === "latest_once" ? 1 : (recovery.maxCatchUpRuns ?? 1),
  };
}

const instant = (local: string, timeZone: string) => {
  const r = resolveLocalTime(local, timeZone);
  return r.kind === "exact" ? r.at : r.kind === "gap" ? r.suggestedAt : r.earlier;
};

/** ISO weekday 1 (Monday) to 7 (Sunday) of a local date `YYYY-MM-DD`. */
const weekday = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** The trigger's slots in [from, to], ascending. */
export function slotsBetween(trigger: ScheduleTrigger, timeZone: string, from: Date, to: Date): Date[] {
  const out: Date[] = [];
  if (trigger.rhythm === "interval") {
    const step = trigger.everyMinutes! * 60_000;
    for (let at = Math.ceil(from.getTime() / step) * step; at <= to.getTime(); at += step)
      out.push(new Date(at));
    return out;
  }
  const first = Date.parse(`${localOf(from, timeZone).slice(0, 10)}T00:00:00Z`) - DAY;
  const last = Date.parse(`${localOf(to, timeZone).slice(0, 10)}T00:00:00Z`) + DAY;
  for (let day = first; day <= last; day += DAY) {
    const date = new Date(day).toISOString().slice(0, 10);
    if (trigger.rhythm === "weekly" && !trigger.days?.includes(weekday(date))) continue;
    for (const time of trigger.times) {
      const at = instant(`${date}T${time}`, timeZone);
      if (at >= from && at <= to) out.push(at);
    }
  }
  return [...new Map(out.map((d) => [d.getTime(), d])).values()].sort((a, b) => a.getTime() - b.getTime());
}

/** All configured slots in a window, merged across triggers. */
export function plannedScheduleSlots(config: Pick<AgentConfig, "triggers">, timeZone: string, from: Date, to: Date) {
  if (from > to) return [];
  const slots = config.triggers
    .filter((trigger): trigger is ScheduleTrigger => trigger.kind === "schedule")
    .flatMap((trigger) => slotsBetween(trigger, timeZone, from, to));
  return [...new Map(slots.map((slot) => [slot.getTime(), slot])).values()]
    .sort((a, b) => a.getTime() - b.getTime());
}
