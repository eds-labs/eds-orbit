# Orbit Analytics: existing Matomo and provider inventory

Inspected baseline: `b1bf1fe28a84e0dad4959a1dbc17744670ea2475` (`origin/main`, 2026-12-16). This is a source inventory, not evidence of production flags, provider access or newly executed acceptance tests. Scope: Matomo transport, persistence, synchronization, consumers and regression coverage. No runtime or production changes were made for this inventory.

## Ownership and transport

- `packages/connectors/src/matomo.ts` owns `createMatomoClient`, the report allowlist and transport input validation. Allowed imports are `VisitsSummary.get`, `Actions.getPageUrls`, `Actions.getEntryPageUrls`, `Actions.get`, `Referrers.getCampaigns`, `Referrers.getSearchEngines`, `Goals.get`, and `SearchEngineKeywordsPerformance.getKeywordsGoogleWeb`; `Goals.getGoals` supplies goal configuration. `organic_search` maps exclusively to `referrerType==search` on allowed report types.
- Requests use authenticated POST bodies, explicit dates, approved site IDs, unformatted metrics, 1,000-row limits and flat URL reports. Transport delegates to `packages/connectors/src/http.ts`. Preserve its HTTPS/public-host and bounded-response protections; do not call Matomo from browser code or expose credentials.
- `apps/api/src/modules/marketing/publishing/connection-providers.ts` owns the Matomo connection provider. Existing project connectors and centrally granted connections resolve through the platform connection infrastructure. Reuse those grants and verification state; connection availability is not authorization for every project.
- `apps/api/src/modules/matomo.ts` and `matomo-schedule.ts` are compatibility entrypoints. The owning implementation is `apps/api/src/modules/marketing/analytics/`.

## Persistence and normalization

`marketing/analytics/matomo.ts` exports `matomoImportInput`, `matomoDayInterval`, `normalizeMatomoReport`, `importMatomoSnapshot`, `importMatomoReport` and `readMatomoTrend`.

There is no dedicated Matomo fact model. Reports are tenant-scoped `Entity` records of kind `metrics`, using `EntityVersion` for corrections. Other entity kinds include `matomo_schedules` and `matomo_sync_runs`. These use Orbit's existing project transaction/RLS infrastructure in the main database.

Normalized facts retain source, connector ID, site ID, report family/method, goal/organic segment where relevant, exact UTC interval, source day, timezone, currency and operator-supplied provenance, content hash, provider fetch timestamp, record limit and completeness limitations. Fields include sessions, pageviews, uniqueVisitors, conversions, convertedSessions, revenueMicros, outbound clicks, search impressions/clicks and organic bounce/duration counters when returned. Missing is `null`, measured zero is zero. Actions do not become clicks; revenue does not become spend. Goals unavailable due to absent configuration do not become zero conversions. URL labels strip queries/fragments.

Account identity includes connector/site/report/goal/segment and page where appropriate. Distinct report denominators must not be added. External identity includes date, timezone, currency and row identity. Changed observations call `analytics/lifecycle.ts::correctMetric`, preserving versions and invalidating dependent insights/reports. Unchanged rows reuse identity. Missing rows in a later bounded response cannot establish deletion of historic rows. Source snapshots cannot prove complete global totals.

`importMatomoReport` checks owner, verified connection, approved site and revision before the external read, performs external I/O outside the project transaction, and rechecks authority/revision before persistence. It records safe failure codes and audit receipts, not raw provider bodies or tokens.

## Scheduling, retry and historical backfill

- `analytics/matomo-schedule.ts`: one saved project schedule, selected connection/site, timezone/currency, report methods, organic search stream and configured organic goal mappings. Regular interval is 12 hours.
- `analytics/matomo-sync-data.ts`: exact site-calendar windows, permitted day counts 7/28/90/180/365, `missing`, `historical` and `incremental` modes, stable step keys and observed-day coverage.
- `analytics/matomo-sync.ts`: persistent `matomo_sync_runs`, `matomo_sync` queue, four reports per execution batch, one active run per project, queued/running/retry_scheduled/succeeded/partial/failed states and progress. Run binding and connector revision are rechecked. Retryable errors retain progress; terminal failures remain visible. Missing metrics do not count as measured zero.
- First scheduled run fills 28 completed days. Incremental refresh revisits recent site days; optional Google keyword reports revisit seven completed days. Site timezone, including DST days, determines boundaries.
- `marketing/jobs.ts` contributes the worker job; `marketing/scheduler.ts` contributes scheduling through the platform registry. Preserve worker-to-module boundary rules.
- `analytics/matomo-rate.ts` provides per-host rate limiting. Existing worker/job retry, locking and outbox infrastructure should remain intact.

## APIs, MCP and UI

- `marketing/routes.ts`: project-scoped `GET /api/projects/:projectId/marketing/matomo-sync` (status plus coverage) and `/marketing/matomo-trend` (selected stored aggregates).
- `marketing/permissions.ts`: owner operations include `import-matomo`, `configure-matomo-schedule` and `request-matomo-sync`.
- `analytics/matomo-mcp.ts`: read tools `matomo_sync_status` and `matomo_data_coverage` use `readOperation`, Marketing ownership and project read permission. They never call the provider or enqueue work. `matomo_sync_request` uses `approvedOperation`, owner permission, an exact source-binding approval proof and revalidation. Registration is in `marketing/mcp-tools.ts` and `marketing/contributions.ts`.
- `apps/web/src/modules/marketing/insights.tsx` hosts the Analytics page; `matomo-tools.tsx`, `matomo-sync.tsx`, `matomo-trend.tsx`, `matomo-reports.ts` and `reports.tsx` provide configuration/imports, progress, daily series and report labels.
- `marketing/dashboard-widget.tsx` reads the existing trend endpoint; `marketing/manifest.tsx` contributes `marketing.matomo` through the Studio widget adapter. Keep this dashboard contribution and existing deep links functional.

## Provider contracts and SEO

`apps/api/src/platform/analytics/summary.ts` contains two existing seams:

1. `AnalyticsSummaryContribution` exposes `read` and `canRead`. Its result currently hardcodes `source: "matomo"`, and `AnalyticsBinding` uses numeric site IDs plus a connection ID. Helpers are `getSeoMatomoSummary`, `canReadSeoMatomoSummary` and `unavailableMatomoSummary`.
2. `OrganicAnalyticsContribution` exposes `describe` and `read`. It provides a catalog, state, timezone, attribution, configuration version, stable comparison key, goals, measured facts, separate coverage and freshness. A provider must independently verify binding and access. `OrganicAnalyticsBinding` currently requires `connectionId` plus string `siteId`.

`platform/modules/contributions.ts` owns `registeredAnalyticsSummary` and `registeredOrganicAnalytics`, rejects duplicate source contributions and avoids importing module implementations. `marketing/contributions.ts` registers Matomo implementations from `analytics/seo-summary.ts` and `analytics/seo-organic-outcomes.ts`.

SEO is not already provider-neutral end to end:

- `seo/intelligence-contract.ts::seoSettings` only has `matomo: { connectionId: UUID, siteId: positive integer } | null`.
- `seo/strategy-analytics.ts::sourceBinding` selects only that Matomo binding, then uses the generic organic provider registry. Native selection requires an additive, versioned settings contract and authority checks.
- `seo/report-service.ts` still uses the Matomo summary helpers and named Matomo response fields; optional Matomo data is checked again for revoked configuration/access before release.
- `seo/strategy-analytics-contract.ts` already separates Search Console property-daily clicks/impressions from Analytics site-daily visits/conversions. It exposes coverage, data-through, source attribution and comparison keys. Preserve this distinction.
- `seo/strategy-analytics.ts` joins landing-page measurements and configured goal outcomes. `seo/strategy-analytics-routes.ts` and `strategy-analytics-tools.ts` expose those reads. `strategy-dashboard.ts` and web `seo/strategy-analytics.tsx`/`dashboard-widgets.tsx` consume them.
- `packages/db/prisma/schema.prisma::SeoConversionGoalMapping` includes tenant/website/provider/connection/site/external-goal identity, with `connectionId` required as UUID. Native binding design must explicitly address this; do not invent a credential or silently reinterpret historical Matomo goal mappings.
- `SeoWebsite`, `SeoWebsiteIntelligence`, `SeoPerformanceDaily`, `SeoSnapshot` and goal mappings are separate SEO models. The analytics site must link to SEO and CMS sites without conflating IDs or moving ownership.

## Other consumers and integration gaps

Marketing metrics, reports, experiment evaluation and agent specialists consume stored measured evidence. Owning paths include `marketing/analytics/metric-report.ts`, `report-evidence.ts`, `reports.ts`, `lifecycle.ts`, and `marketing/agents/specialists/analytics.ts` plus `analytics-seo-tool.ts`. Preserve content/version references and correction invalidation.

Social's `modules/social/analytics/{collect,readers}.ts` and `SocialMetricSnapshot` store provider publication metrics. Ads has its own performance permissions and provider data. These are not web sessions and must remain distinct. Joining website campaign conversions must retain source, attribution window, currency and completeness; absence of cost/revenue cannot produce CPA/ROAS.

No existing native website-analytics adapter was found in CMS, CRM, ERP or E-Commerce. CMS has SEO handoff/site/publication models, not article visit tracking. Future integration should contribute contracts/events rather than forcing those modules to import Analytics internals or fabricate missing business processes.

## Regression suite map

Existing tests were inspected, not executed for this documentation change:

- `packages/connectors/src/matomo.test.ts`: bounded authenticated POST and flat page reports.
- `apps/api/src/modules/marketing/analytics/matomo.integration.test.ts`: DST windows, null/zero, search aggregation, URL privacy, identity/scope validation, FamilyPlan site-2 historical coverage, retry, connector revision, concurrent deduplication, corrections/invalidation, owner/site mismatch, revoked access during I/O and incompatible denominators. Database cases are conditional; skipped cases are not acceptance evidence.
- `marketing/analytics/seo-summary.test.ts`: missing versus zero, weighted duration/bounce, separate report denominators, no addition of daily visitor counts, incomplete coverage and multiple-site exclusion.
- `seo/strategy-analytics.test.ts` and `strategy-analytics.integration.test.ts`: organic outcomes, goal catalog/mapping and source authority.
- `apps/api/tests/seo-core.integration.test.ts`, `seo-mcp.integration.test.ts`, `modules/seo/tools.integration.test.ts`, `marketing/agents/specialists/analytics-seo-tool.integration.test.ts`: existing SEO/provider/tool behavior.
- `apps/api/tests/rls-matrix.integration.test.ts`, `access-matrix.integration.test.ts` and `apps/worker/tests/queue-dispatch.integration.test.ts`: mandatory tenancy and dispatch safety nets.
- `apps/web/tests/marketing-matomo.spec.ts`, `matomo-sync.spec.ts`, `seo.spec.ts`, `seo-strategy.spec.ts`: existing browser surfaces.

Use the worktree-specific database helper before integration tests. No shared test database reset, live Matomo call or production migration is implied by this inventory.

## Implementation constraints and acceptance consequences

Extend existing registry seams rather than introducing platform-to-module or direct cross-module imports. Keep Matomo connection ownership, imports, historical identities and read/write permissions compatible. Native facts belong in the requested independent PostgreSQL analytics store; aggregate Matomo facts must retain original source/definitions and must never be expanded into invented raw events.

The collector must not depend on these Orbit main-database transactions or worker availability for event acceptance. Its site/tenant authorization projection, durable acceptance buffer, deduplication and lifecycle synchronization therefore require explicit separate design and outage tests. Local source tests cannot establish seven full days of FamilyPlan parallel operation; that remains a later explicitly authorized deployment and observational acceptance step.

Related authoritative documentation: `docs/MATOMO_IMPORT.md`, `docs/MATOMO_SYNC.md`, `docs/SEO.md`, `docs/seo/ARCHITECTURE.md`, `docs/seo/DATA_MODEL.md`, `docs/seo/PROVIDERS.md`, `docs/IMPLEMENTATION_STATUS.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/MODULE_ACTIVATION.md`, and `scripts/boundaries.json`. Historical acceptance entries do not prove current production behavior.
