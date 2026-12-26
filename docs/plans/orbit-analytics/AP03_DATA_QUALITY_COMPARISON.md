# Analytics follow-up AP03

The implementation extends the AP01 browser and AP02 business-conversion contracts. It uses the independent analytics database for durable operational data. Saved Matomo reports remain in their originating stores. The API and MCP read stored evidence only.

## Operational evidence

Ingress publishes separate counts for attempted, committed new, duplicate and rejected outcomes. Pre-attribution rejections remain global request counters. Site-specific counters require a legitimate site association. Durable counters carry a verified workspace, project and site plus a time bucket. Browser identifiers, IP addresses, names and payloads stay out of these counters.

The collector, worker and monitored path can fail independently. The independent probe supplies explicit success or failure evidence. The worker emits a heartbeat when idle. Store reads report pending work, quarantine, the age of the oldest items, and separate clocks for occurrence, receipt and processing. The availability of site-specific evidence and retained sightings controls whether a closed interval can support an observed zero. The zero means no selected observations reached the observable path. Browser opt-outs, unavailable publisher delivery, and outages outside the monitored path limit completeness.

Telemetry starts when the compatible code and database instrument the site. Prior dates retain their original provenance. Do not backfill counters from current totals or treat an uninstrumented date as an observed zero.

## Streams and permission boundaries

Existing Analytics sites default to the measurement stream. An owner creates a test site with an immutable purpose, linked measurement site and separate origins. Development, automated tests and authorized internal preview deployments direct their streams to the test site with its own tracking ID and credentials. Use the existing consent rules and turn off regular Orbit and Matomo emitters on that preview. Do not point automated traffic at the measurement stream.

Measurement and test origins are disjoint within each project. Tags and request-side identity data cannot change a site's class. Site-specific native reads continue to support explicitly selected test sites. Product and marketing consumer bindings use measurement sites. A saved Matomo dataset with an unproven test classification cannot be used for test-versus-measurement deltas. Existing sites and statistics preserve their IDs and historical data.

## Read contracts

The routes below use `/api/projects/:projectId/analytics/sites/:siteId`.

| REST suffix | MCP tool | Purpose |
| --- | --- | --- |
| `/data-quality` | `analytics_data_quality` | Site-level evidence for the requested period with AP01 metric version and AP02 assignment diagnostics |
| `/matomo-reports/datasets` | `analytics_matomo_datasets` | Discover locally stored, authorized Matomo datasets |
| `/matomo-reports` | `analytics_matomo_reports` | Page through the selected saved dataset, segment and report method |
| `/provider-comparison` | `analytics_provider_comparison` | Versioned comparison with provenance and reasons per metric |

Site discovery accepts `trafficClass=measurement|test|all` via REST or `analytics_sites_list`. The default selects measurement sites. MCP must use explicit project scope, the Analytics OAuth permission and applicable site and source access. The comparison and stored reads do not request external data, queue jobs, create ActionRequests or change the configured provider.

Each comparison chooses one Matomo dataset, one segment and identical local calendar labels. The actual provider time boundaries, report methods, data and check timestamps, and coverage qualify each cell. A mismatch in time, definition, cohort or evidentiary coverage suppresses a delta. The formula is Orbit minus Matomo, divided by Matomo for the relative value. Comparison at a confirmed Matomo zero has no relative delta. Unavailable cells remain null. Native AP02 confirmed facts use their own evidence classification. Goal overlap, truncated report lists, and distinct visitors aggregated across days cannot establish a valid total. Archived reads and legacy provider review remain separate.

## Review and rollback

Risk is high because this changes tenant-scoped reads and database privileges. Keep analytics migration 008 additive. Apply it first in an isolated restore of the 007 schema, verify read and write roles, then rehearse monitoring, receipt consistency, retention and rollback. No historical data rewrite is required. Telemetry counts are aggregate and must follow the site's retention and its backup policy. Use only a role dedicated to operational probes to record independent monitor outcomes. Avoid exposing global operational data through tenant reads.

An approved release enables collector and worker instrumentation alongside the operator's monitor. Check an uninterrupted window and an induced gap in isolated infrastructure before relying on coverage states. Roll back the readers, UI and AP03 instrumentation to the previous compatible versions and retain the additive schema. Provider settings and imported facts remain available through existing paths.

Validation covers duplicate and retry semantics, process restart, idle worker failure, DST, time-zone and segment mismatch, unavailable and zero observations, permissions, the same REST and MCP result, and responsive, keyboard-accessible views. The production comparison and any production migration require separate approval and evidence.

## Reproduce local checks

Use a disposable local Orbit test database prepared by `scripts/test-db-for-worktree.ts`. The Analytics integration suites create temporary databases under the local PostgreSQL test server. Production credentials and provider calls are unnecessary for these runs.

```sh
ORBIT_ANALYTICS_DB_TEST=1 ORBIT_ANALYTICS_ACCEPTANCE=1 pnpm exec vitest run --config vitest.analytics.config.ts --testTimeout 90000 --hookTimeout 90000
pnpm exec vitest run apps/api/src/modules/analytics apps/api/src/modules/marketing/analytics/matomo.integration.test.ts apps/api/tests/analytics-mcp.integration.test.ts apps/web/src/modules/analytics
pnpm lint
pnpm typecheck
pnpm build
```

With a local web build running, use the four Analytics Playwright files `analytics-admin.spec.ts`, `analytics-conversions.spec.ts`, `analytics-imports.spec.ts`, and `analytics-reports.spec.ts`. They intercept the Analytics API with synthetic same-site and foreign-site fixtures. The API/MCP integration test uses the real local Orbit OAuth gateway and compares equivalent responses.
