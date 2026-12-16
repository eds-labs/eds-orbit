# Orbit Analytics store (AP01, local implementation)

Independent PostgreSQL durable ingestion package. No Core process, Prisma client or Core configuration import is required. Existing `pg`/`zod` dependencies only.

## Bootstrap and roles

Apply `migrations/001_core.sql` **once** to a new dedicated database using a dedicated bootstrap administrator with BYPASSRLS. Never apply this to the main Orbit database. No credentials or production deployment are supplied. Grant login identities exactly one appropriate NOLOGIN group: `orbit_analytics_ingest`, `orbit_analytics_worker`, `orbit_analytics_report`, `orbit_analytics_provision`. Runtime logins must be NOSUPERUSER NOBYPASSRLS and must not own tables/functions. Lookup/queue-discovery/site-lock functions retain bootstrap ownership with a fixed search path and restricted EXECUTE grants. The bootstrap administrator must be secured as a privileged migration credential.

The public-ID lookup returns only active, unexpired site configuration. The ingest role cannot update configuration or read events. The worker discovers pending scope IDs via a narrow function and accesses their records through transaction-local RLS context. Reporting has SELECT only. Runtime database credentials are trusted service credentials; RLS prevents accidental scope leakage, not malicious holders of trusted backend credentials from setting arbitrary scope.

Provisioning is currently SQL under the provision role with explicit scope. Core administration, durable propagation and periodic refresh remain integration work. `valid_until` is mandatory: capture stops when configuration expires. `config_version` must increment on every policy update. Enqueue rechecks and locks the site row under FOR SHARE through a restricted function, serializing acceptance against revocation.

## API

`createAnalyticsStore(connectionString)` exposes `lookupSite`, `enqueue`, `processBatch`, `processPending`, `retain`, `scoped`, `health`, `close`. Scope is `{workspaceId,projectId,siteId}`; public events never provide it. See exported types in `src/index.ts`.

Enqueue commits sanitized inbox plus independent dedupe ledger atomically before acknowledgment. Events accept seven days late / five minutes future maximum. Strict persistence validation disallows raw IP, user agent, arbitrary properties and credential/query/fragment URL components. Labels/paths still require publisher governance; they can contain sensitive data despite structural validation.

Worker claims 60-second leases with SKIP LOCKED, processes each event and deletes inbox atomically, and recovers expired leases. Failed attempts back off exponentially to one hour; invalid records or ten failures become quarantined. No raw payload is logged. Dedupe identity is workspace/project/site/event ID, independent of event timestamp partitions. Same ID in another site is independent. A repeated ID with different content remains the original event.

Monthly partitions cover previous/current/next two months at bootstrap. A default partition prevents data loss if future partition maintenance is absent. Scheduled future partition creation/draining and operational partition monitoring remain pending. Runtime roles receive no direct partition-child grants. Every child has FORCE RLS.

Retention deletes received-time-aged events and inbox rows according to site policy, while dedupe records survive at least eight days (longer than accepted replay). `retain(scope)` needs a scheduler and disabled-site discovery before production. It is an irreversible operation and must only be scheduled after retention approval. Backup expiration, restore tests, bounded operational deletion, session/visitor/campaign/goal/aggregate models, ingestion quotas and monitoring remain pending.

## Verification

Run independent unit + real PostgreSQL integration tests:

```sh
ORBIT_ANALYTICS_DB_TEST=1 node_modules/.bin/vitest run --config packages/analytics-store/vitest.config.ts
```

The config loads only worktree `.runtime/test.env`. The integration suite refuses non-local addresses, ports other than 55432 or databases not named `orbit_test_*`. It creates a new random `orbit_analytics_test_*` database and temporary least-privilege login roles, then removes only those resources. Shared NOLOGIN group roles are reused without modifying existing definitions. No main application data is changed.

Verified: committed duplicates, two tenants sharing an event ID, scoped and unscoped RLS, cross-tenant write rejection, ingest reconnect, expired-lease recovery, invalid-record quarantine, retention with preserved deduplication and disabled-site rejection. This suite does not prove deployment-level Core outage, load capacity, backup/restore or full AP01 acceptance.

Rollback: stop collector/worker, disable native module and retain this database; Matomo and main Orbit schema remain untouched. Fix migration/schema issues forward. Never drop production data as code rollback.
