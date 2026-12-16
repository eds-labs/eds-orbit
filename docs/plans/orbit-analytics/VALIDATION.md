# Local validation — 2026-12-16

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
