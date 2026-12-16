# Local validation — AP01 completion, 2026-12-16

Risk high; isolated local environment. No deployment, real provider requests or live collection. Current implementation supersedes the earlier infrastructure-only checkpoint below.

## AP01 completion evidence

- `ORBIT_ANALYTICS_ACCEPTANCE=1 ORBIT_ANALYTICS_DB_TEST=1 pnpm test:analytics`: **7 files /65 tests passed**, no skipped acceptance. Contains actual browser→collector→PostgreSQL, real Core stop with stale configuration, process restart, local load and pg_dump/restore. `.runtime/analytics-evidence/acceptance.json` records measured counts and scope.
- Core management and module availability/registry/licensing: **5files /80 tests passed**. Operational status cannot change business versions or overwrite newer config; pending credentials/config apply atomically; revocation cleanup never grants permission.
- Native UI: **4unit tests and3 Playwright scenarios passed**, real Next shell with synthetic auth/API. Populated desktop/mobile and dark-mode evidence under `.runtime/analytics-ui-*`. This does not substitute for the real Core service tests.
- Existing RLS matrix, worker queue dispatch, Matomo connector and SEO summary suites passed. Access-matrix fixture reviewed: only six new Analytics route expectations, anonymous401, outsiders/system admin denied, opt-in-disabled members denied; no existing grants changed. Access matrix and catalog **14tests passed** after adding the native flag to all-feature coverage.
- Pinned Node24 with8GB heap: root lint/source boundaries passed; final typecheck/build logs are `.runtime/analytics-ap01-typecheck.log` and `.runtime/analytics-ap01-build-final.log`.
- Standalone collector TypeScript passed; Docker Compose validates, standalone image builds and its independent HTTP liveness smoke passed. SDK build emits a self-contained browser ES module.
- Security review corrected configuration/credential transaction atomicity, metadata history inflation, stale failure races, excessive per-site renewal jobs and the Core-outage cutoff. Refresh deadlines now signal staleness; explicit suspended/disabled configuration blocks collection. Read authorization remains enforced in Core.
- `git diff --check` passes. No Core database migration or production secret changes.

Operational caveat: during a Core outage, a requested revocation cannot propagate; the last confirmed configuration stays effective until synchronization. UI shows requested versus synchronized state. This deliberately satisfies continued capture without pretending stale authority is newly confirmed. Local alert probe exit states are tested; the production alarm receiver is configured/tested only in the separately approved rollout.

## Earlier infrastructure-only checkpoint (historical)


Scope: AP01 infrastructure slice only. AP01 is incomplete; AP02–AP04 are not implemented. Risk: high; environment: isolated local development. No external provider calls, production deployment, live tracking or provider switching.

## Executed evidence

- Pinned Node 24.18.0; frozen offline dependency install succeeded without lockfile changes.
- `node scripts/test-db-for-worktree.ts`: created/migrated this worktree's own local database and isolated Redis namespace; no shared test database reset.
- `ORBIT_ANALYTICS_DB_TEST=1 pnpm test:analytics`: **5 files, 56 tests passed**. Includes SDK, HTTP collector, storage validation, real PostgreSQL integration and boundary rules. Database tests are opt-in and were actually executed, not skipped.
- Real database test creates a random dedicated local analytics database, applies SQL, creates temporary non-superuser/non-bypass-RLS logins, and removes only those resources. It verifies HTTP acknowledgment and replay through the actual store, sanitized persistence, identical event IDs in different tenants, absent/wrong scopes, forged tenant writes, reconnect/recovery, expired leases, transient failure/backoff, invalid-record quarantine, retention with preserved deduplication and revoked sites. Orbit Core is never instantiated. This proves library/HTTP independence, not a deployed process-level outage exercise.
- Targeted existing regression run: **6 files, 71 tests passed** (`rls-matrix`, `access-matrix`, worker `queue-dispatch`, Marketing `seo-summary`, connector `matomo`, import boundaries). Uses the documented main local environment loading and the worktree-specific database override. The boundary cases overlap the analytics run; do not sum these counts as unique tests.
- `NODE_OPTIONS=--max-old-space-size=8192 pnpm typecheck`: passed, including root and web.
- `NODE_OPTIONS=--max-old-space-size=8192 pnpm build`: passed (Prisma generation, root TypeScript and Next.js production build).
- Collector/package focused TypeScript checks passed. SDK build emits an independently importable browser ES module; formatted-source build is 8,301 bytes, not minified or compressed.
- `NODE_OPTIONS=--max-old-space-size=8192 pnpm lint`: passed. Source guard/import boundaries passed with zero violations. `git diff --check` passed.

Initial root test invocation without the documented local environment failed before cases because Core configuration was absent; rerunning with the documented environment passed. Initial lint/typecheck/build attempts exhausted Node's default 4-GB heap. The larger-heap runs above passed; this is a local validation setting, not a production runtime configuration change.

## Review corrections

- SDK byte-based batching prevents oversized requests despite valid individual events.
- Collector normalizes timestamp offsets before persistence and shares compatible event/campaign label constraints.
- Ingestion errors include CORS headers so browsers distinguish permanent failures from transient network errors. Origin headers do not authorize writes.
- Site-version locking fences configuration updates against durable acceptance.
- Workers quarantine mismatched payload IDs and do not count lost leases as processed.
- Readiness checks schema/grants instead of merely opening a PostgreSQL connection.
- Ingest has no event/report access or unnecessary inbox payload SELECT grant.

## Explicit acceptance gaps

See AP01.md for remaining implementation: licensed module and native site UI/API, Core configuration propagation/revocation, authenticated server tracking, additional models/classification, future partition maintenance and scheduled retention. No full repository test suite or browser E2E suite was run; UI is unchanged. No installed external test website, actual browser transport acceptance, production load benchmark, backup/restore, independent alarms or process-level outage acceptance is claimed. No seven-day FamilyPlan comparison has begun. These gaps prevent AP01 or production readiness acceptance.

## Rollback and delivery

Local additive changes only; no main-schema migration. Stop collector/worker and retain the analytics database for review; existing Matomo routes and facts are unchanged. Production data deletion/restoration needs separate approval. The branch is not pushed to main because main auto-deploys. The four AP documents and inventory are committed separately from implementation.
