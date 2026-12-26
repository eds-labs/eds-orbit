# Independent Analytics operations

Risk: high; these files prepare deployment, they do not authorize deployment. Keep Matomo active. This Compose project has its own PostgreSQL volume and can be versioned/restarted independently of Orbit Core. The collector does not receive Core database credentials.

## Installation and separation

Build with `docker compose -f infra/analytics/compose.yml build`. Provide the required values via an operator-managed environment file outside Git; never print `docker compose config` with real secrets. Use separate random passwords of at least 32 characters for admin, ingest, worker, report, provision and import roles. URLs must target the **analytics** database. Core receives provision/report/import URLs only, the collector receives ingest only, and the worker receives worker only. Run the `maintenance` profile's `migrate` service explicitly, then start `collector` and `worker`. All migrations are additive and checksum-recorded; a modified already-applied migration is rejected.

The collector binds to loopback on the host. Terminate TLS at the existing trusted reverse proxy before exposing it. Its IP rate limiting deliberately does not trust forwarded headers; configure source-aware edge limits at that proxy. A per-instance application limit is supplemental. Provision exact website origins and safe route/event policies; do not treat an Origin header as server authentication.

`ANALYTICS_PROVISION_DATABASE_URL` and `ANALYTICS_REPORT_DATABASE_URL` configure Core with separate provision and read-only report logins. Reporting never falls back to the provision credential. Historical transfer uses a dedicated `ANALYTICS_IMPORT_DATABASE_URL` and `ANALYTICS_IMPORT_PASSWORD`; it cannot read native events or mutate site configuration. Leave these URLs unset when the module is unused. Report requests check current module permission and the project/site binding before and after the independent database read.

`ANALYTICS_PUBLIC_COLLECTOR_URL` and `ANALYTICS_PUBLIC_SDK_URL` are public Core setup values. Browser ESM is served at `/orbit-analytics.js`. Backend tracking is `POST /v1/server-events` with a one-time-issued site-specific bearer; credential hashes are the only persisted credential material. Browser events cannot set trusted provenance. Rotate/revoke credentials through site administration and wait for synchronized status before considering the change effective.

Core configuration jobs expect refresh within 15 minutes, with renewal every five minutes. The deadline is an alert threshold, not an ingestion authorization expiry: collection continues using the last confirmed policy while Core is unavailable. Separate revocation cleanup suspends collector configuration when Core observes disabled modules or withdrawn entitlements; it never grants access. Explicit suspension and disabled site configuration block ingestion. During a Core outage revocations cannot propagate, so pending changes are not effective until synchronization is confirmed. Alert on stale active sites. The UI displays desired/synchronized state; a successful Core write alone does not prove collector convergence.

## Maintenance and retention

The worker discovers tenants with work, retries transient failures and quarantines invalid records. Every minute it performs a bounded retention sweep, including disabled sites. Retention covers raw events, inbox and derived tables; dedupe is held at least through the replay horizon. Configure a retention policy before activation; backup expiry must match the approved policy too.

The separate `partition-maintenance` service runs hourly with admin credentials kept outside the collector and worker. It prepares the upcoming month. If a missed month accumulated more than the bounded batch, maintenance reports `requiresMaintenanceWindow` without hiding events from reports; schedule an explicitly sized maintenance window and rerun. Do not ignore that signal. All partition changes are transactional, with lock/statement timeouts.

## Monitoring and alarms

Liveness `/health/live`; readiness `/health/ready`; `/metrics` requires the separate metrics bearer and exposes content-free counters plus queue depth, quarantine, processing age and expired site count. No raw IP, URL, event body or credential is logged. `node --import tsx apps/analytics-collector/src/monitor.ts` reads `ANALYTICS_MONITOR_URL` and the token: exit 0 healthy, 1 unreachable/invalid monitoring, 2 observed lag/quarantine/expired configuration. Run every minute under the installation's monitoring system and route nonzero results to its independent alarm receiver. Alarm receiver installation/delivery is part of approved production rollout, not a local success claim.

Watch PostgreSQL disk/connection usage, pending age, reject rates and failed config renewal. Do not infer request durability from received counters: only HTTP202 is after the database commit, and distinct event counts are computed from deduplicated persistence.

## Backup, restore and rollback

Take PostgreSQL custom-format backups (`pg_dump -Fc`) on an operator-controlled schedule; encrypt and copy off-host. Back up the migration ledger and site configuration alongside data. Access to backups is sensitive. Restore into a **new isolated database** first with `pg_restore`, validate schema checksums, row counts, RLS/grants and duplicates before any switch. Never restore over production without a separate approved recovery action. The local acceptance test performs actual pg_dump/pg_restore on synthetic isolated databases.

Rollback stops the new collector/worker, preserves its volume and uses existing Matomo. Do not drop data or shut down Matomo. Provider switching is per site. The [FamilyPlan AP05 acceptance](../../docs/plans/orbit-analytics/AP05_PRODUCTION_ACCEPTANCE.md) requires at least fourteen complete comparison days, the approved traffic threshold and separate release approval. A code rollback must remain compatible with the additive schema; use a forward fix otherwise.

## v2 browser capture rollout

Promote the compatible collector, analytics worker and report readers before enabling v2 on a publisher. v2 adds optional sanitized JSON fields. There is no independent or Core SQL migration for this change. Check the browser path with synthetic traffic and exact allowed origins; retain the existing Matomo configuration for the parallel pilot. Compare expected fixture events, committed unique events, processed events and the authorized report. Review `received`, new accepted events, duplicates, permanent rejections and the existing queue, quarantine and lag alarms separately. Use the same site, timezone and closed dates in the AP05 pilot comparison. Provider release requires the data coverage and business conversion evidence in the AP05 acceptance guide.

Local query-plan verification used the actual report role with FORCE RLS and 72,000 synthetic events across two sites. The 28-day source report’s totals and row queries took about 1.8 s and 1.6 s respectively. The selected session set is computed once per query. Check production latency against site volume and retention during acceptance.

For rollback, disable v2 at the publisher and select v1 reports. Retain the compatible worker until queued v2 facts have drained; keep the data and backup history. Previously released workers with strict legacy payload validation cannot safely process queued v2 observations. Verify a restore in an isolated database and confirm approved off-host backup expiration before a production rollout.

## Optional country and region enrichment

Authenticated `POST /v1/server-events` events may include `geography: {"country":"DE","region":"DE-BW"}` only with explicit consent. Country must be an assigned ISO 3166-1 alpha-2 code; optional region must use the matching country prefix and an ISO 3166-2-shaped subdivision code. The originating backend is responsible for a reliable, permitted source and an actual assigned subdivision. Collector stamps `source:"server"`; browser geography, raw IP addresses, coordinates and arbitrary location strings are rejected. No geographic provider is configured or enabled automatically. Reports retain unknown rows for mixed coverage and display an unavailable reason if no geographic facts exist. Locale/language is never used to infer residence.


## AP04 historical transfer and primary selection

Apply independent migration006 before starting Core historical jobs. The explicit `migrate` command now provisions five separate runtime logins, including `orbit_analytics_import_login`. Never substitute the admin/provision credential for the import URL. The canonical Core Compose environment and generated VM102 configuration forward the three separate URLs with empty defaults and `ORBIT_ANALYTICS=false`.

Historical imports copy already-authorized Core Matomo aggregate records. Populate missing dates through the existing approved Matomo backfill first. Preview an explicit source/target/goal mapping, submit its fingerprint, and monitor the durable run. Retries reuse persisted batch identities; corrections retain source revisions. No raw event reconstruction, provider calls or Matomo shutdown occurs in this transfer. Report history is separate from native event history; source limits and daily unique nonadditivity remain visible.

The local acceptance suite restores both native events and imported aggregate correction/checkpoint history. Production backup retention, encryption, off-host delivery, restore credentials and alarm receivers must be configured and verified during the separately approved deployment. The local1000-event test is not a production capacity SLA.

Use the [AP04 release plan](../../docs/plans/orbit-analytics/RELEASE_PLAN.md) for the historical transfer staging and rollback, and the [AP05 production acceptance](../../docs/plans/orbit-analytics/AP05_PRODUCTION_ACCEPTANCE.md) for FamilyPlan provider approval. A primary selection is a versioned owner choice for `/primary-report`; existing explicit SEO/consumer bindings and both capture systems remain unchanged. Provider activation is a separate approval after reviewing the comparison; never infer it from a successful import or minimum-day counter.

## Confirmed business conversion rollout

1. Rehearse analytics migration `007_business_conversions.sql` against an isolated restore of the preceding schema. Check the existing goal/fact ledgers and retention before and after the migration. Confirm the new readiness version in both collector and worker.
2. Provision and synchronize the scoped publisher site, single-purpose credential and immutable macro goal revisions. Verify that each expected business outcome has at least one active exact goal. Use synthetic consent and sandbox evidence during verification.
3. Reconcile accepted deliveries, replays, materialized outcomes and goal matches. An `ANALYTICS_BUSINESS_GOAL_UNMAPPED` count identifies accepted v2 observations lacking a matching active goal. Investigate without exposing event content or identifiers. Monitor collector 409 responses, retry backlog, worker queue lag and unattributed outcomes.
4. Enable eligible publishers only after the release owner approves the exact builds, migration, scope and pilot window. Keep the existing provider bindings and Matomo comparison active.
5. Roll back by disabling the v2 publisher and pausing its dispatcher. Keep a compatible collector and worker for authorized work already accepted. Preserve versioned goals, historical statistics and applied migrations. Review the rollback with a synthetic delivery and a read through REST and MCP.

## AP03 operational coverage

Migration `008_data_quality.sql` leaves metric definitions and event history intact. Ingest and worker record only scoped operational counts and timestamps. Unique accepts and duplicates are written with the inbox transaction. Raw-event processing, retry and quarantine transitions are separate from conversion materialization and aggregate backlog. Only an authenticated server request which has passed the site and consent gates contributes to the site-level rejected-request count. Pre-authorization errors and browser rejections stay in the global process counters.

The worker writes a heartbeat from its processing loop, including while its queue is empty. Continue to run the monitor outside the collector process against its existing authenticated metrics URL. To persist successful and failed probes, configure `ANALYTICS_MONITOR_DATABASE_URL` using a dedicated login granted only membership in the NOLOGIN `orbit_analytics_monitor` role. That login can record collector probe results and has no access to site or event tables. Run it at least once per minute. Configure it under the separate approved deployment and keep the existing alarm receiver. A monitor exit of 2 includes stale or missing worker heartbeats. An exit of 1 indicates that the HTTP probe or its optional durable recording was unavailable. If the external checker or the database cannot record a sample, the report shows incomplete monitoring.

The site report distinguishes operating-clock counters from occurrence-clock observations. A closed site calendar day qualifies as observed zero only with active policy throughout, a good collector and worker sample for every minute, no relevant backlog, no selected observations and no accepted requests or replays recorded on that day. This is a monitored absence of received eligible traffic. Browser blocking, undispatched events, absent consent and late arrivals can still affect measured outcomes. Site counter retention follows its existing setting. Shared infrastructure samples retain at most 366 days through the worker's bounded sweep.


## AP05 durable monitor verification

A healthy `/health/ready` or a successful authenticated HTTP probe only checks the live path. If `analytics_data_quality` shows Collector `unknown` and no sample timestamp, check whether the actual monitor process has `ANALYTICS_MONITOR_DATABASE_URL` configured. Report presence or absence only. Then verify its login, rights, deployed telemetry version and scheduler cadence. An explicit failed probe and a missing sample remain distinguishable in period coverage.

Rehearse the login in an isolated Analytics restore with migration 008 applied. A production login or secret change requires its own approval. For a fresh, dedicated login the database administrator can use the following PostgreSQL commands from the Analytics database. Supply the password through the approved secret workflow. Interactive `psql` `\password` avoids a literal password in SQL or shell history.

```sql
CREATE ROLE orbit_analytics_monitor_login LOGIN INHERIT NOSUPERUSER
  NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT orbit_analytics_monitor TO orbit_analytics_monitor_login;
\password orbit_analytics_monitor_login
```

The monitor group already exists from migration 008. Keep the dedicated login outside other Analytics groups, use the expected TLS policy and provide its connection string only to the existing monitor scheduler. If the deployment restricts database `CONNECT`, grant it only to that login on the Analytics database. Avoid rerunning bootstrap or changing an existing role credential as a side effect of enabling coverage.

Run `node --import tsx apps/analytics-collector/src/monitor.ts` on the existing independent monitor with its managed environment. Run once per UTC minute. Use the authorized Analytics quality read to verify a new Collector timestamp and increased coverage counts. Verify worker and Collector samples independently. On the isolated restore, a lost HTTP probe records a failure when PostgreSQL is reachable. A lost database connection or a missed invocation leaves a gap. Test failure recording, schedule recovery and alert delivery there. Confirm at least one closed production day before trusting continuous coverage. Keep telemetry outside analytics business data and preserve collected samples when rolling back the monitor configuration.
