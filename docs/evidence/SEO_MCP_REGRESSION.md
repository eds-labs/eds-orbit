# SEO MCP regression report

Risk level is high because the changes touch tenant-scoped provider authorization,
stored evidence and background jobs. Implementation and automated checks ran
locally with isolated fixtures. The FamilyPlan diagnosis used read-only production
access.

## 1. Observed causes

- An authenticated, read-only FamilyPlan MCP overview on 2026-11-30 reproduced
  the empty organic Matomo summary. A scoped, read-only database check found one
  matching SEO mapping, a `read_verified` connector and an enabled matching
  Marketing schedule with `organicSearch` unset. The mapped site had all-traffic
  rows on all seven dates from 2026-11-23 to 2026-11-29, and zero organic rows.
  The configured import was the missing step. The existing all-traffic rows
  cannot establish the organic segment.
- Persisted SEO intentionally withheld full-period totals if any days were
  unknown. There was no separate field for measured partial totals. Live reports
  had no lookup for the independently stored successful import time. The
  read-only FamilyPlan sync tool reported a successful local run on 2026-11-29
  at 17:50 UTC, while the live performance response still returned a null
  local sync timestamp.
- The recommendation and audit read tools already read storage. Their public
  descriptions still reflected the earlier unavailable implementation. An
  empty list with null analysis time means no successful run for the binding.
  Also, background recommendations and reports could finish after an unavailable
  provider report was represented as an empty result.
- Google lists the sitemap indexed count as deprecated and N/A. The isolated
  URL Inspection verdict concerns a single URL in Google's index.
  [Google sitemap reference](https://developers.google.com/webmaster-tools/v1/sitemaps)
  and [Google URL Inspection](https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect).

## 2. Changes

- Matomo uses the existing Marketing importer with the same verified connector and
  exact site binding. When organic import is enabled, the existing twice-daily schedule
  fills up to two older missing days per run within the last 28 completed site
  days, alongside its recurring imports. Normalized receipts distinguish auth,
  permission and transient failures. The mapped summary adds search engines and
  observed visit dates and per-method coverage counts. It retains weighted duration and bounce rate, and
  uses measured visits as the organic conversion denominator only where valid.
  Landings and referrers describe the provider rows available to the importer.
- Persisted date metrics use sums of stored daily clicks and impressions,
  fractional CTR and impression-weighted position. Partial summaries use
  explicit observed days and keep missing days visible. Comparison summaries
  and coverage are independent. Live and cache reports preserve their provider
  fetch time and can include the latest successful local import for the current
  binding.
- The existing rule engine produces measurable recommendations for click/ranking
  changes, low CTR, underperforming pages, keyword opportunities, saved
  inspection and sitemap evidence, CMS metadata and content hypotheses. Rule
  version 2 adds confirmed saved crawl findings and descriptive fields for new
  and legacy recommendations. Stable keys preserve workflow status and dedupe
  recurring evidence. Change rules and saved comparison values require daily data
  in both recorded windows, while current-period rules and technical rules can
  use admissible evidence with partial performance coverage.
- Technical audits store worker HTTP timings, HTML hreflang checks, heading
  gaps, duplicate normalized static text and page-level fetch outcomes in
  addition to the existing technical checks. Coverage separates worker completion
  from the number of pages the crawler could analyze. Only fetched in-scope
  pages enter hreflang reciprocity checks. Robots directives respect crawler
  identity. [Google hreflang reference](https://developers.google.com/search/docs/specialty/international/localized-versions)
  and [Google robots directives](https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag).
- The worker preserves fixed SEO error codes, marks failed dependencies and
  retries transient failures using the existing queue. Recommendation and report
  snapshot writes commit with the successful run after the final access check.
  Sync retries preserve
  the saved date partition plan and use the current retention cutoff when writing.
  OAuth tokens, provider payloads and private query text stay out of diagnostic
  receipts.

## 3. Modules and files

| Area | Files |
| --- | --- |
| SEO report and authorization | `report-contract.ts`, `report-service.ts`, `service.ts`, `intelligence-reads.ts` |
| SEO jobs and storage | `intelligence-jobs.ts`, `intelligence-store.ts`, `intelligence-sync.ts` |
| SEO recommendation engine | `recommendation-rules.ts`, `recommendation-store.ts` |
| Crawl and report | `audit-analysis.ts`, `audit-engine.ts`, `audit-transport.ts` |
| Marketing Matomo | `matomo.ts`, `matomo-schedule.ts`, `seo-summary.ts` and the existing `packages/connectors/src/matomo.ts` client |
| MCP | `tools.ts`, `intelligence-tools.ts`, the shared analytics contribution and updated contracts |
| Regression | SEO and Matomo unit and integration tests, including `intelligence-tools.test.ts` and the mounted `seo-mcp.integration.test.ts` gateway |

## 4. Database

Existing project-scoped entities, audit events, SEO runs, snapshots and daily
metrics are reused. No new migration is needed. SEO history stores data against
its original binding revision, keeps FORCE RLS and checks the current provider
property grant before releasing reports. Saved Matomo data requires the matching
connector and current Marketing access.

## 5. MCP tools and schemas

All 19 reads and seven proposals retain their existing names. The performance
envelope remains at version 1. Additions include `partialMetrics`,
`comparisonPartialMetrics`, `observedDayCoverage`,
`comparisonObservedDayCoverage`, `comparisonCoveredPeriod`, `data.auditCoverage`
and optional Matomo `state`, `coverage` and `searchEngines`. For Google sitemaps,
`indexed` is always unknown and the response includes
`GOOGLE_SITEMAP_INDEXED_COUNT_DEPRECATED`. Recommendation records add title,
description and actionable text alongside their prior message and evidence.
`seo_sync_status` includes the latest attempt and the last successful import time.
Existing project, SEO, CMS and Work consent rules remain in force. A tool read
enqueues no jobs. Owner approval gates the seven proposals.

## 6. Regression tests

Integration tests use isolated PostgreSQL and Redis plus provider and crawler
fixtures. The recommendation
and audit tests run a proposal through owner approval, job execution and reading
the persisted result. Audit network behavior is tested separately with bounded
fixtures. The historical import, rolling refresh, comparison coverage, weekly
and monthly report scheduling, read/write contracts and unavailable provider
states have regression coverage.

- The final application and test code at `e9366307` passed 184 focused tests in
  18 files. It includes the unchanged Matomo scheduler regression and all scoped
  SEO and Matomo coverage. The isolated database applied the production migrations
  and confirmed real-role isolation and FORCE RLS.
- The repository-wide regression exercised 731 files across four isolated shards.
  It reported 8,382 passed, one failed and seven skipped. The failure revealed an
  early exit in the Matomo schedule on missing local credential configuration.
  The schedule now preserves per-import failure counting for that case. The
  unchanged failing fixture passed in the final 184-test rerun. The full matrix
  was not repeated after this focused fix.
- A fresh checkout of `origin/main` at `0a8a04a5` passed all 134 tests across
  eight historical failure suites. The seven skips in the broad run were the
  opt-in external n8n acceptance scenarios.
- Chromium passed all 11 existing SEO scenarios using fixture data, including
  navigation, mobile layout, approvals and linked CMS content.
- Lint, TypeScript, production build, OpenAPI regeneration, source and import
  guards, Compose schema guards, framework validation and the secret pattern
  scan passed. OpenAPI
  regeneration left the checked-in artifacts unchanged.
- The production dependency audit reported six low and twelve moderate
  advisories, with no high or critical findings. Dependency declarations and
  the lockfile are identical to the base.

## 7. Remaining constraints

- Unique visitor counts remain nullable for multi-day Matomo reads. Daily uniques
  cannot establish a deduplicated range count. Site timezone, consent and
  attribution can differ from Search Console's Pacific reporting calendar and
  Google clicks.
  [Matomo custom date range FAQ](https://matomo.org/faq/faq_113/).
- The importer requires the requested Matomo reports and segment to be accessible.
  Older periods outside the scheduled 28-day window need a separately authorized
  historical import. Referrer results omit keyword subtables.
- Google finalized analytics can be delayed or omit dates; top-row limits remain.
  The crawler checks bounded static HTML and HTTP, observes robots and scope
  restrictions, and measures request timing from the worker. Core Web Vitals
  require a different measurement source. Unsupported Google sitemap indexed
  counts remain unknown.
- New audit coverage is recorded by new runs. Older rows keep their recorded
  result when a newly introduced field is absent.

## 8. Deployment

After authorization for this revision, use the normal Orbit release workflow
for API, worker and MCP gateway. Existing SEO, Marketing and MCP switches and
consents remain applicable. Use the previous release artifacts for rollback.
For FamilyPlan, an owner must enable organic search in the matched Matomo
Marketing schedule before the scheduled import can generate organic rows.
This implementation and its diagnostic read did not change production settings,
providers, tokens or jobs.

## 9. MCP clients

Existing read grants cover this additive release. Reload the tool catalog in
ChatGPT to obtain the updated discovery text and schema. New consent is necessary
only where a grant lacks the required scopes, such as `orbit:seo.write` plus
`orbit:propose` for proposals or CMS/Work scopes for their optional capabilities.

## 10. Post-release FamilyPlan acceptance

1. Re-run the saved and live performance reads for the same 7-day window and
   compare missing dates, partial totals and the three freshness timestamps.
2. Verify the disabled import diagnosis. After owner approval to enable the
   organic schedule, verify observed days, landing pages, search engines and
   nullable multi-day uniques. Verify a fully observed zero-traffic window when
   the provider has one.
3. Compare submitted sitemap counts with individual URL Inspection results.
4. Propose and approve a bounded audit and a recommendation refresh. Check
   run state, detail, pagination and evidence. Repeat the refresh and verify
   stable IDs. Verify that a status proposal changes state only after approval.
5. Check report history after the next scheduled weekly and monthly jobs. Confirm
   no access for a client lacking the project, SEO or optional Marketing, CMS
   or Work permissions applicable to the action.
