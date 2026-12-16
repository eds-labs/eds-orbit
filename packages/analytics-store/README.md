# Orbit Analytics store

Independent PostgreSQL capture and storage package using existing `pg`/`zod` dependencies. No Core process, main Prisma database or Core configuration dependency.

## Migrations and roles

`migrateAnalyticsStore(adminUrl)` from `src/maintenance.ts` (also re-exported by `src/index.ts`) applies sorted migrations transactionally with an advisory lock and SHA-256 ledger. Repeated execution is idempotent; changed applied migration bytes are rejected. The runner refuses a database containing the main Prisma migration table. Use a dedicated Analytics database and secure bootstrap administrator with BYPASSRLS; no passwords are supplied by migrations.

Give each runtime login exactly the appropriate NOLOGIN group: `orbit_analytics_ingest`, `orbit_analytics_worker`, `orbit_analytics_report`, `orbit_analytics_provision`. Runtime logins must be NOSUPERUSER NOBYPASSRLS, never schema/table/function owners. Fixed-search-path security-definer functions expose only narrow active-site lookup, scoped site lock, credential authentication, pending/retention scope discovery and content-free monitor counts. Their owner remains the dedicated bootstrap administrator. This credential is not used by collector/worker HTTP processes.

All fact tables and event partition children have FORCE RLS. Composite scope is workspace/project/site. Report and provision roles may list sites in a transaction explicitly scoped to a project, while facts remain site-scoped. Ingest can insert inbox records and dedupe identities but cannot enumerate event/inbox payloads, mutate configuration or read credential hashes. Credentials live in their own table, readable only by provisioning and the narrow authentication function. RLS protects against accidental missing/mixed scope; trusted backend credentials must still be secured because their holder can set transaction scope.

## Configuration and credentials

`createAnalyticsStore(url)` returns:

- `listSites({workspaceId,projectId})`, `getSite(scope)` for administration, including disabled, suspended and stale configuration.
- `provisionSite(site,expectedVersion?,secretHash?)`: create or atomically replace configuration plus optional SHA-256 server-secret digest. New configuration may start at any positive authoritative version. Updates require the observed prior version and strictly newer incoming version. Same-version identical configuration is idempotent and can refresh the expected synchronization deadline. Public tracking IDs are immutable. `undefined` credential preserves it; `null` revokes it.
- `rotateServerCredential(scope,hash|null,configVersion?)` for explicit isolated credential operations; Core convergence uses the atomic provision operation.
- `lookupSite(trackingId)` and `authenticateServer(trackingId,sha256Hash)` return only enabled, explicitly unsuspended sites, including stale configuration during Core outages. Backend callers generate at least 32 cryptographically random secret bytes, return plaintext only once and persist only the SHA-256 digest.

Core authorization, license checks and durable configuration delivery remain the Core caller's responsibility. The store does not infer a user's rights from supplied tenant IDs. `validUntil` is an expected refresh deadline for monitoring, not a capture expiration: the collector keeps using the last confirmed configuration while Core is unavailable. Explicit site disable or `suspendProject({workspaceId,projectId})` stops lookup, authenticated server access and enqueue immediately in the Analytics database. Suspension is a separate availability projection and never changes the owner's configuration version. Authorized `provisionSite` atomically clears suspension. Core must durably project organization/project/module deactivation or entitlement removal; it cannot propagate a new decision while Core itself is unavailable. Alert on stale configuration. Every owner policy/credential revision must increment `configVersion`. Ingestion rechecks and locks enabled/suspension state and version until commit, serializing against revocation. Events accepted before revocation remain valid historical records.

## Durable capture and schema

`enqueue(site,events)` atomically commits a minimized durable inbox and independent dedupe ledger before acknowledgement. Strict schemas reject raw IP, arbitrary properties, raw user agents and credential/query/fragment URL components. Optional device classification contains only bounded enums. `source` is stamped by trusted collector code (`browser`/`server`), never accepted from public input. Paths/labels still require publisher governance because structurally valid values can contain personal data.

Accepted timestamps are at most seven days late / five minutes future. Dedupe uses workspace/project/site/event ID independent of time partitions; changing content under a repeated ID does not overwrite the original event. `processBatch`/`processPending` claim 60-second SKIP LOCKED leases, atomically insert events and delete inbox records, recover expired leases, exponentially retry transient failures and quarantine invalid payloads or ten failed attempts. No raw payload is logged.

The schema provides sites, private credentials, inbox, dedupe, partitioned events, explicit visitor IDs, sessions, campaigns, goals, conversions, hourly/daily aggregates and provider import checkpoints. Source, metric definition version, watermark and completeness are explicit aggregate fields. AP02 implements raw SQL reports and asynchronous derived identities/campaigns/hourly/daily aggregates. AP03 adds immutable goal/funnel revision windows, durable conversion materialization and authenticated opaque business-key deduplication. See `docs/plans/orbit-analytics/METRICS.md` for the versioned definitions. No fingerprint-derived visitor identity exists.

## Retention and partitions

`retain(scope,batchSize=1000)` removes at most the bounded batch per fact table. `runRetention(limitSites=20,batchSize=1000)` discovers due sites including disabled, suspended and stale sites and applies it. A site with full batches remains immediately due; completed sites are revisited after one hour. Retention covers raw events, inbox, sessions, visitors, campaigns, conversions, aggregates and import checkpoints. Dedupe survives at least eight days, longer than the accepted replay horizon. Goal/site definitions and credentials remain configuration until explicitly changed/revoked. Schedule `runRetention` in the independent worker; retention scheduling requires the deployment's approved retention policy. Backup expiration is a separate operator policy.

`maintainAnalyticsPartitions(adminUrl,{month?:'YYYY-MM',batchSize?:number})` creates one UTC monthly partition. Default month is current UTC month +2; bootstrap covers previous/current/next two months. Parent reads retain every event throughout maintenance. A fallback month with at most batchSize rows is moved and attached atomically. If more rows exist, returns `{moved:0,attached:false,requiresMaintenanceWindow:true}` without moving data; alert and perform an approved larger maintenance window. Maximum batch is 10,000, statement timeout 10 seconds, lock timeout 2 seconds. A default partition prevents capture loss if maintenance is delayed. Runtime roles receive no direct child grants.

`metrics()` returns numeric pending/quarantined/stale-active-site counts (`expiredSites` retains its compatibility field name) and nullable oldest-pending age seconds. `health()` requires migration 005’s conversion facts and migration 004’s reporting/dirty-work schema and migration 003’s suspension projection and checks required schema and effective runtime access. Monitoring endpoint authentication, scheduling and alarms are owned by the independent service deployment.

## Validation

```sh
ORBIT_ANALYTICS_DB_TEST=1 node_modules/.bin/vitest run --config packages/analytics-store/vitest.config.ts
```

Independent config loads only worktree `.runtime/test.env`. Real DB tests refuse non-local hosts, ports other than 55432 and non-`orbit_test_*` source names. They create a random dedicated test DB and temporary least-privilege logins and clean up those exact resources. Shared NOLOGIN group definitions are reused, never modified. No Core process is instantiated.

Tests cover actual HTTP→DB durable acknowledgement/sanitization/replay, tenant isolation, absent scope, forged writes, connection restart, lease recovery, SQL failure/retry, quarantine, configuration concurrency versions, atomic credential rotation rollback, scope-bound authentication, capture after a two-day stale refresh deadline, explicit suspension/rejection and authorized resume, disabled-site bounded retention, model RLS and partition maintenance parent-count invariance. Process-level outage, deployment load and backup/restore evidence is maintained by the collector operations tests/runbook.

Rollback: stop collector/worker and disable native module; preserve this database and existing Matomo behavior. Schema changes are additive; use forward fixes. Never drop production statistics as a code rollback.

## AP02 reports and materialization

`readReport(scope,input)` supports 1–366 inclusive local dates, optional timezone/comparison, exact filters and bounded row pagination. `readRealtime(scope)` returns the last five minutes. SQL counts/deduplicates the complete selected range in a read-only repeatable-read RLS transaction. No summing daily unique visitors. Unknown identity/geography, absent goals and pending conversions stay explicit; see the metric definitions document for all denominators.

Raw insertion transactionally records dirty event-instants/identities. At most 300 due marker rows are coalesced after each processing batch. Materialization failure never quarantines accepted raw events; dirty work backs off and remains discoverable when the inbox is empty. `metrics()` includes `derivedPending` and nullable `derivedOldestAgeSeconds`; report quality includes `AGGREGATES_PENDING`. The worker resolves dirty UTC instants using current site timezone, and aggregate keys retain timezone. `rebuildAggregates` offers an explicit idempotent bounded repair path. Reporting reads raw observed data while caches catch up.

Authenticated server publishers may supply optional coarse `geography` with assigned ISO country/region and `source:server`. The store rejects browser provenance, invalid country codes and mismatched region prefixes. No provider, raw IP or language inference is introduced.


## Conversion reports and definitions

`provisionSite` atomically accepts optional `goals`/`funnels` under the same config version and scoped credential transaction. Shared strict schemas and `assertConversionConfigRevision` are exported for Core validation. `readGoals`, `readConversions(scope,input)` and `readFunnels(scope,input)` use the report role and tenant snapshot. Conversion input extends ordinary report filters with optional goalId/goalRevision; funnel input adds optional funnelId. Money is grouped by currency with an explicit minor-unit exponent. Unknown/pending counts and incomplete value coverage are explicit. Definitions, ordering, retention, dedupe horizon and attribution are documented in `docs/plans/orbit-analytics/METRICS.md`.
