import { z } from "zod";

export const observationVersion = z.literal(2).optional();
export const sessionSequence = z.int().positive().optional();

export function validBrowserObservation({
  observationVersion,
  sessionSequence,
  visitorId,
  sessionId,
  conversionEligible,
}: {
  observationVersion?: 2;
  sessionSequence?: number;
  visitorId?: string;
  sessionId?: string;
  conversionEligible?: true;
}) {
  if (
    conversionEligible &&
    (observationVersion !== 2 || !sessionId || !visitorId)
  )
    return false;
  if (observationVersion !== 2) return sessionSequence === undefined;
  return sessionId && visitorId
    ? sessionSequence !== undefined
    : !sessionId && !visitorId && sessionSequence === undefined;
}

export function withinAnalyticsEventWindow(timestamp: string, now: number) {
  const age = now - Date.parse(timestamp);
  return age >= -5 * 60_000 && age <= 7 * 86_400_000;
}

export class AnalyticsEventTimeError extends Error {
  constructor() {
    super("ANALYTICS_EVENT_TIME_INVALID");
  }
}
