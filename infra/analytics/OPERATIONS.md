# Independent Analytics operations

Risk: high; these files prepare deployment, they do not authorize deployment. Keep Matomo active. This Compose project has its own PostgreSQL volume and can be versioned/restarted independently of Orbit Core. The collector does not receive Core database credentials.

## Installation and separation

Build with `docker compose -f infra/analytics/compose.yml build`. Provide the required values via an operator-managed environment file outside Git; never print `docker compose config` with real secrets. Use separate random passwords of at least 32 characters for admin, ingest, worker, report and provision roles. URLs must target the **analytics** database. Core receives provision/report URLs only, the collector receives ingest only, and the worker receives worker only. Run the `maintenance` profile's `migrate` service explicitly, then start `collector` and `worker`. All migrations are additive and checksum-recorded; a modified already-applied migration is rejected.

The collector binds to loopback on the host. Terminate TLS at the existing trusted reverse proxy before exposing it. Its IP rate limiting deliberately does not trust forwarded headers; configure source-aware edge limits at that proxy. A per-instance application limit is supplemental. Provision exact website origins and safe route/event policies; do not treat an Origin header as server authentication.

`ANALYTICS_PROVISION_DATABASE_URL` and `ANALYTICS_REPORT_DATABASE_URL` configure Core with separate provision and read-only report logins. Reporting never falls back to the provision credential. Leave both unset when the module is unused. Report requests check current module permission and the project/site binding before and after the independent database read.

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

Rollback stops the new collector/worker, preserves its volume and uses existing Matomo. Do not drop data or shut down Matomo. Provider switching is per site and explicitly approved only after AP04's seven complete comparison days. A code rollback must remain compatible with the additive schema; use a forward fix otherwise.

## Optional country and region enrichment

Authenticated `POST /v1/server-events` events may include `geography: {"country":"DE","region":"DE-BW"}` only with explicit consent. Country must be an assigned ISO 3166-1 alpha-2 code; optional region must use the matching country prefix and an ISO 3166-2-shaped subdivision code. The originating backend is responsible for a reliable, permitted source and an actual assigned subdivision. Collector stamps `source:"server"`; browser geography, raw IP addresses, coordinates and arbitrary location strings are rejected. No geographic provider is configured or enabled automatically. Reports retain unknown rows for mixed coverage and display an unavailable reason if no geographic facts exist. Locale/language is never used to infer residence.
