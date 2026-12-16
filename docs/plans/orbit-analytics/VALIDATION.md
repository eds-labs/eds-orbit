Production update (2026-12-16): deployed and consented FamilyPlan parallel pilot verified; see [release evidence](PRODUCTION_RELEASE.md). The local acceptance records below retain their original scope. Seven full real comparison days remain pending.

# Local validation — AP04 technical completion, 2026-12-16

AP01–AP03 are locally complete. AP04 implementation and technical acceptance are complete; the real seven-day pilot and production acceptance remain pending separate deployment approval. No production deployment, external provider request, live import or provider switch was executed.

- Independent acceptance: **12 files / 98 tests passed**, with actual PostgreSQL roles, browser capture, Core outage, restart, bounded load and dump/restore. Imported latest rows, both correction revisions and checkpoint survive restore alongside 1,002 native events. Strict standalone TypeScript passed.
- Core/MCP/report/selection/RLS/queue regression: **8 files / 116 tests passed**. Access matrix **7/7**, with eleven additive operations and unchanged existing expectations. Import/source/connector/legacy Matomo regression **41/41**, actual Core import **7/7**, plus two focused closed-day correction and revoked initiating-member checks passed (31 unrelated cases filtered out in that focused run). These suites overlap and are not a unique-case total.
- UI: **15 unit**, **15 Studio**, **15 combined AP01–AP04 browser scenarios**, and **3 final AP04 browser scenarios** after coverage/retention wording changes. See [UI evidence](REPOSITORY_UI.md) for synthetic API scope and responsive checks.
- FamilyPlan pilot commit `3a5a0a06`: **218 web tests**, typecheck, enabled synthetic and default-off builds, 62-route performance budget, Chromium/WebKit public and dual-conversion browser tests and layout checks passed. Pilot remains off by default; fresh additional consent is required. Requests were intercepted locally.
- Independent review reproduced and then verified fixes for a consent-withdrawal retry race and an overly permissive comparison day gate. SDK **19/19** passed; retry after cross-tab withdrawal produces no second request. Incomplete/midday/missing-fetch Matomo snapshots cannot qualify, and incomplete mapped goals remain null.
- Full Orbit `pnpm lint`, `pnpm typecheck`, `pnpm build`, Compose guards, independent image build, isolated liveness HTTP 200, five-role Compose validation, secret-pattern scan and whitespace checks passed. No source-boundary violations. Generated OpenAPI adds nine paths/eleven operations without changing existing path contracts; all 2,623 pre-existing generated client members compare unchanged.

Orbit logs: `.runtime/analytics-ap04-{acceptance,core-final,access,import-final,core-import-final,import-extra,lint,typecheck,build,compose,secrets,openapi,openapi-client}.log`. FamilyPlan logs: `/tmp/familyplan-orbit-pilot-{typecheck,tests,build,default-build,budget,browser,dual-conversions}.log`. Logs and screenshots are local evidence, not production observations.

The seven real consecutive closed-day comparisons are **not started**. Synthetic day fixtures verify the gate but do not satisfy it. Production alarm receiver, backup operations and final provider approval remain release acceptance items in the [concrete release plan](RELEASE_PLAN.md). Only `/primary-report` follows the new per-site selection; explicit consumer bindings and both trackers stay independent.

---

# Local validation — AP03 completion, 2026-12-16

AP03 is locally accepted. High risk, isolated local infrastructure only; no deployment, live tracking, external provider requests or provider switching.

- Independent suite: **10 files / 89 tests passed** with `ORBIT_ANALYTICS_DB_TEST=1 ORBIT_ANALYTICS_ACCEPTANCE=1 pnpm test:analytics`. Real PostgreSQL roles, browser capture, Core outage, worker reconnect, load and dump/restore all executed. New fixtures cover definition history, authenticated business-key replay, currency exponents/overflow, duplicate monetary attribution, pending conversion work and ordered/simultaneous funnel steps.
- Core group: **132 passed** and one MCP resource-scope metadata omission found. After its correction, **47/47 MCP cases pass**, including all fourteen new reads. Management **12/12**, report authority **12/12**, RLS/queue/consent regressions passed in the group. Counts overlap; do not sum as unique cases.
- Access matrix **7/7**, nine additive routes only. Existing route expectations compare identical. Live authorization checks cover concurrent configuration changes, revoked membership/entitlement, narrowed module roles and separate report credentials.
- Provider/SEO/Matomo final regression **45/45** and contract **3/3**; expanded earlier regression **57/57**. Actual native adapters run with real Core DB plus a synthetic independent store. Exact independent SQL semantics are covered separately. Cross-module reads no longer hold a Core project mutation lock while entering a nested native query.
- UI **12 unit**, Studio **12**, final AP03 browser **5** passed. Earlier combined AP01–03 browser run **11** passed. See [UI evidence](REPOSITORY_UI.md) for final fixture scope; browser APIs are synthetic.
- Full lint/typecheck/build, strict standalone TypeScript, Docker image build and isolated liveness smoke200 passed. SDK build 10,855 bytes uncompressed. Secret-pattern scan passed5,136 candidate files. Source/import guards and whitespace checks pass.
- OpenAPI/client regenerated: eight additive paths/nine operations, no existing contract or operation-body changes. Access fixture likewise preserves prior values. Additive Prisma migration was applied only to the isolated worktree Core DB; independent migration005 ran in dedicated temporary Analytics databases.

Logs: `.runtime/analytics-ap03-{acceptance,core-final,mcp-regression,report-tests,access,consumer-regression,matomo-final,contract-final,provider-final,lint,typecheck,build,image-build,image-smoke,secrets}.log`. The initial failing MCP run is retained as review evidence; the final rerun proves the corrected scope declaration. No skipped acceptance is counted as a pass.

AP04 implementation follows. Seven complete real FamilyPlan comparison days and production/provider activation remain separately gated and cannot be replaced by synthetic evidence.

---

# Local validation — AP02 completion, 2026-12-16

AP02 is locally accepted. Risk high; isolated local infrastructure only. No deployment, live collection, provider requests or provider switching.

- `ORBIT_ANALYTICS_ACCEPTANCE=1 ORBIT_ANALYTICS_DB_TEST=1 pnpm test:analytics`: **8 files /77 tests passed**, no skipped acceptance. Real non-owner PostgreSQL roles verify exact reporting, scope separation, DST/leap/non-hour timezone boundaries, late/replayed events, derived failure/recovery, geography and null/zero coverage. Actual external browser capture, Core outage beyond configuration refresh deadline, process restarts, 1,000 events across 50 concurrent requests and pg_dump/restore passed; final exact count 1,002. Recorded 15,041ms includes processing and restore, not an HTTP latency SLA.
- API: **14 AP02 tests plus 11 AP01 management regressions passed**. Separate report role, live pre/post-read authorization, disabled/entitlement/revoked binding and Studio runtime access covered.
- Shared Studio/contracts/request loader: **31 tests passed**. Custom periods, dates, resource selection, legacy layouts and prior-project withholding covered.
- Access matrix: **7 tests passed**; only two new read routes. Prior route values remain identical. RLS/queue/Matomo connector/summary: **44 tests passed**.
- Native UI: **9 unit tests, 4 AP02 browser scenarios and 3 AP01 administration regressions passed**. DE/EN, six viewport widths, personal/Studio table layouts, own/inherited widget dates and scoped site selection. Browser APIs are synthetic fixtures; real SQL semantics are tested separately.
- Full `pnpm lint`, `pnpm typecheck`, `pnpm build`, independent Docker image build and container liveness smoke passed. SDK remains 10,514 bytes uncompressed. Secret-pattern scan passed 5,101 candidate text files; bounded scan is not proof against every secret format. Import boundaries and diff checks passed.
- OpenAPI/client regenerated; exactly two new paths, no existing path differences. Dashboard catalog regenerated and checked.

Logs: `.runtime/analytics-ap02-{acceptance,api-tests,studio-tests,access,regression,collector,lint,typecheck-final,build,image-build,image-smoke,secrets}.log`. Screenshots and browser test scope are recorded in [UI inventory](REPOSITORY_UI.md). [Metric definitions](METRICS.md) are normative for native source v1.

Independent review corrected per-event day rebuilding, UUID casing, page-only endpoints, non-hour timezone buckets and configuration-timezone races. Durable derived tasks isolate raw ingestion from materialization errors, survive restart with no inbox rows, and expose lag in quality/monitoring. Countries/regions accept consented authenticated backend facts; no geographic provider or inferred residence is enabled.

AP03/AP04 remain subsequent gates. Production alarms, live consent rollout and seven complete FamilyPlan comparison days require the separately authorized deployment and real observation period.

---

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
