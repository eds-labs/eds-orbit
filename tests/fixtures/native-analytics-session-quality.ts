// Three sessions across two visitors: a 15s visit, a bounce, and a 5s event-only visit.
export const sessionQualityFixtureMetrics = {
  pageviews: 3,
  events: 3,
  sessions: 3,
  visitors: 2,
  identifiedSessions: 3,
  identifiedVisitors: 2,
  averageDurationSeconds: 20 / 3,
  bounceRate: 0.5,
  conversions: null,
  pageviewsPerSession: 1,
  sessionsWithPageviews: 2,
  eventOnlySessions: 1,
  averageLastPageDwellSeconds: null,
};
