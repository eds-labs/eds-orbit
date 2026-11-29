# SEO Intelligence implementation and acceptance

## 1. Summary

The existing SEO module now owns persisted Search Console daily rows, background
technical audits, deterministic recommendations, saved reports and their website
settings. Search Console's live report contract remains supported. Local
implementation base is `daa0ae1500db9ddf645196127889c681fc672a9b` from
`origin/main`. Environment is an isolated local worktree. Risk level is high
because of project-scoped historical data, background jobs and public crawling.

## 2. Architecture decisions

Provider work uses the existing OAuth vault and registry. The existing report
service composes live, cache and bounded persisted data. Local historical release
requires current authorization and a provider property check. A persisted
unfiltered web daily report lists observed coverage, missing days and freshness.
Calendar comparisons do not conflate missing rows with zero traffic. Work happens
outside the project transaction during provider I/O, with short scoped checkpoints.
SQL lookup, scheduler and execution use the same current binding revision.

## 3. Reused components

- Fastify module routes, existing SEO report schemas and provider adapters.
- PostgreSQL project scopes, Prisma, application grants and FORCE RLS.
- Durable outbox, BullMQ worker, project pump, Redis and retry conventions.
- Marketing's existing Matomo report importer and optional analytics contribution.
- CMS's published site, revision, preview and draft contracts, and Work's handoffs
  and object links.
- Platform ActionRequests, MCP scope and role adapters, configured agents and
  notification preferences, and the Orbit web shell.

## 4. Changed files

| Area | Principal files |
| --- | --- |
| SEO runtime | `apps/api/src/modules/seo/intelligence-*.ts`, `report-contract.ts`, `report-service.ts`, `service.ts`, `routes.ts`, `contributions.ts`, `tools.ts` |
| Crawl, rule engine, CMS and tasks | SEO `audit-*.ts`, `recommendation-*.ts`, `content-*.ts`, the CMS contract and Work handoff registration |
| Matomo | `packages/connectors/src/matomo.ts`, Marketing `analytics/{matomo,matomo-schedule,seo-summary}.ts` and its schedule form |
| Platform and UI | Worker dispatch, platform analytics, job and MCP modules, consent form, existing `apps/web/src/modules/seo`, OpenAPI and its generated client |
| Evidence | Focused SEO and integration tests, revised access/RLS matrices, repository documentation, implementation plan and security review |

## 5. Migration

`202611290001_seo_intelligence` adds a binding revision UUID and the
`SeoWebsiteIntelligence`, `SeoIntelligenceRun`, `SeoPerformanceDaily`,
`SeoSnapshot` and `SeoRecommendation` tables. Each table links to the website
with a composite tenant foreign key and FORCE RLS. Run artifacts also represent
audit and saved report history. Indexes support effective-binding lookups,
retention and paging. No historical provider import runs during migration.

## 6. MCP tools

The original twelve stay registered. `seo_audit` and `seo_recommendations` now
return saved findings and recommendations. New reads cover sync status, list and
detail for audit/report runs, recommendation detail and CMS content performance.

New proposals cover sync, audit, rule refresh, recommendation status, report
creation, Work tasks and CMS drafts. Complete names, inputs and scope rules
are documented in [SEO MCP](../SEO_MCP.md#seo-intelligence-mcp-v2).

## 7. Permissions and approvals

Native owner settings can enable specific schedule and crawl operations. MCP and
agent mutations use ActionRequests. The owner approves the exact versioned
context before execution. The worker rechecks membership, activation, entitlements
and the current binding. Read and write consent remain distinct. Task and
content proposals require access to the corresponding optional module.

## 8. Privacy

Daily rows are aggregate metrics by default. Query persistence is project-
and website-specific and off by default. Opt-out and expiry purge the query
snapshots, saved report keywords and derived query recommendations. Historical
revisions expire separately from current reachability. Audit events record IDs,
action kinds and fixed outcome codes. A crawler records limited evidence and
retains neither page bodies nor credentials. Backup expiry remains an operator
retention obligation.

## 9. Verification

Executed with Node 24.18.0, worktree-local PostgreSQL and queue namespaces, and
synthetic provider inputs. The known prior seven failure scenarios were rerun
on the clean current base. Their five test files passed all 77 tests in this
run. They are not assumed to be failures on the current branch.

Chromium passed 11 SEO scenarios using controlled web fixtures. The nine SEO
views were exercised at 320, 390, 760, 761, 1440 and 2560 pixels. The shell
navigation suites passed 27 tests. The build, TypeScript, source/import
boundaries, secret scan and Compose schema gate passed in local verification.
The full regression outcome is recorded below when available.

## 10. Known coverage limits

- Persisted report selection currently applies to unfiltered web daily
  performance. Grouped and filtered GSC reads continue to request Google.
- Stored aggregate days represent rows Google returned. Empty days, anonymized
  queries and provider-truncated exports remain unknown. Sorting covers a
  bounded set.
- Dedicated Matomo visitors are known on a single complete day if supplied by
  the provider. Daily visitor counts cannot establish a deduplicated period
  total. Matomo uses its site's own calendar and consent population.
- Crawl conclusions apply to the URLs and content actually fetched. Robots,
  HTTPS origin, request caps and parser limits bound coverage. Google
  indexing snapshots report last-known inspection context. Website-wide
  Google indexing completeness cannot be established by this module.
- Reports are deterministic. Optional interpretation uses an existing Orbit
  agent and its configured budget. Google sitemap mutation is outside this
  version. Read-only OAuth scopes are unchanged.

## 11. Migration and rollback

Before separately approved production deployment, check the backup and
restore path and approve the exact schema hash through the existing deployment
guard. The migration is additive. A code rollback to the previous application
stops new V2 usage and retains tables. Disable the relevant scheduling and
crawl controls before rollback. Keep the new tables and scoped grants until
a reviewed forward cleanup decides how to handle retained data and backups.
Avoid automatic table drops.

## 12. Manual per-site configuration

Select or reconnect the Google property in the existing integration flow.
In SEO settings choose retention, daily sync, analysis thresholds, reports and
notification cadence. Opt into query retention only when necessary. Permit
crawling for the registered verified site before requesting an audit. Add an
exact Matomo connector/site mapping, then enable organic reports in its
Marketing import schedule. Choose an eligible CMS site and activate Work if
reviewers need task handoffs. External clients add `orbit:seo.write` only if
they need proposals and explicitly consent to it.

## 13. External production acceptance

Mario's 2026-11-29 FamilyPlan ChatGPT test covers the original deployed MCP
interface. The results and coverage gaps are recorded in [SEO MCP](../SEO_MCP.md).
A new production migration, application rollout and refreshed ChatGPT test
remain pending distinct authorization. The V2 test should verify the saved
audit, recommendations, observed GSC freshness, Matomo mapping and data gaps,
and the refusal behavior for revoked access and unapproved writes.
