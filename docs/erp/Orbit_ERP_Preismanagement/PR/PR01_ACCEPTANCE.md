# PR01 Sales prices and discount groups

**Baseline** `3f4c5766a345a72d4f4e4920346fcf3c8c270694` from fetched `origin/main`. The first assessment used `699d98ba`. PR01 was rebased when AP08-UX.17–.19 integrated.

**Branch** `codex/orbit-erp-pr01`.

**Environment and risk** High risk for project-scoped financial data and a database migration. Work and verification use an isolated local environment with synthetic data. Fullstack SaaS is the primary profile, with backend API and web frontend rules. The existing Next.js, Fastify and PostgreSQL stack is used.

**Plan** Audit the native Sales and Inventory paths and migrations, extend the scoped draft model and tenant policy, connect its administration to Sales pricing and customer records, then verify native behavior, accessibility, browser use and an upgrade with data.

## Baseline and implementation

| Requirement | Baseline | PR01 delivery and evidence |
| --- | --- | --- |
| PRE-009, PRE-016 | Native scoped, dated and currency-specific price lists were present in `sales-pricing.ts`, `pricing-store.ts` and `pricing-workspace.tsx`. List derivations were missing. | Sales pricing shows fixed prices and supports versioned list formulas per native list, with signed percent and fixed per-unit adjustments. T01–T03 in `sales-pricing-drafts.integration.test.ts`. |
| PRE-010, KUN-032–033 | Native CRM customer group, reference validation, and Sales group/customer assignment rules were present. The customer record lacked separate list maintenance. | Customer workspace shows the native group, its list rules, and the customer's own list rules. Assignment writes run through the shared native Sales form and review/publication routes. Native AP03 regression and `pr01-customer-pricing.spec.ts`. |
| PRE-011, PRE-012, PRE-014, KUN-034–035 | Native customer-specific fixed prices, tiers, discount rules, floor, retail value and date ranges were present in the Sales price book. Zero percent was rejected on individual discounts. | Native percentages explicitly allow zero on customer discounts. Tiers, validity and native rule shapes retain their meaning. T04–T06/T09, native order and resolver regressions. |
| PRE-009, PRE-010, PRE-017 | Dedicated discount group definitions, customer/article assignments and matrix drafts were missing. Native pricing and documents already retained their own revisions. | Independent group and membership records, matrix values and audit history. Archive appends a revision. The history includes actor, time, reason, value and version. T05–T06/T09/T26–T27 in the PR01 integration suite. |
| PRE-023 (partial) | AP03 already selected customer, customer list, group and standard prices for effective Sales quotes, with pinned evidence on the order. | Draft preview shares native fixed price selection, currency scales and exact arithmetic. Operational quotes and order saves continue through AP03. Activating derived prices and the matrix belongs to PR03. |
| Tenant, migration, Studio and navigation | AP08 pricing and order-editor contracts were integrated. The price-book SQL from AP03 `202612040151_sales_price_books` had the same SHA-256 as the integrated `202612170001_sales_price_books`. Customer Studio keeps its native record wrapper. | Exactly one new migration. The existing Sales price, Sales customer, and Studio permission boundaries remain in use. No new Studio field IDs or MCP methods are required for these draft screens. T27/T31 and the native browser/Studio regressions. |

## Data and API contract

The native Sales price book owns list identities, currencies, active list and price revisions, article values and customer/group list assignments. The Inventory service owns sellable article and unit references. CRM customer profiles and groups supply the identities for native customer and group rules.

`SalesPricingDraft` stores a stable identity by kind. `SalesPricingDraftRevision` appends every edit or archive. Database constraints protect project, kind and reference identity. Each scope has its own request IDs and versions. Replaying a request with the same actor and payload returns the original revision. A different payload returns a conflict. An optimistic version check and the project's serialized write transaction protect concurrent edits. Draft writes and audit evidence commit together. Historical revisions stay readable to authorized users after archive. An active membership or matrix rule blocks archive of the group it references. Scoped record labels are projected within bounded result pages.

- `GET /api/projects/{projectId}/sales/pricing/drafts` returns the latest draft revision for each visible identity. Filters include kind, subject, code or name where applicable, pagination, and archived state. The default is active drafts. `archived=all` includes archived identities.
- `POST /api/projects/{projectId}/sales/pricing/drafts` creates, revises, archives or restores a draft. It requires the complete discriminated value, stable draft ID, request ID, reason and expected version. Archive uses the unchanged value from the current revision.
- `GET /api/projects/{projectId}/sales/pricing/drafts/{id}/history` returns authorized revisions in descending version order.
- `POST /api/projects/{projectId}/sales/pricing/drafts/preview` validates a proposed formula or matrix row at an explicit date. Formula input selects a concrete article, unit and quantity. Matrix input supplies the base amount, currency, unit and combinability for simulation, with an optional hypothetical individual discount. The result gives the rounded net amount, currency, unit and source. Formula previews include the native and stored draft revisions they read.

A formula targets a native Sales list and refers to a native Sales list in the same currency. The explicit matching fixed price of the target takes precedence, including the native quantity tier and eligible unit conversion. The effective reference is read on the requested date. Intermediate calculations are rational and the final amount uses native currency half-even rounding. Negative or zero results are rejected, as are amounts beyond native price precision. An eight-link bound, date-aware graph validation and a runtime visited set protect reference resolution. Formula revisions with overlapping dates on the same list conflict. Validity dates are inclusive. No foreign exchange is applied.

Each customer and sellable article can have one current draft discount-group membership. Matrix cells have a scoped group pair, currency, unit, date range and priority. A same-priority overlap conflicts. An explicit zero remains a value. Fixed discounts are denominated in the selected currency per selected sales unit. Preview applies a supplied individual rebate first, even at zero, and suppresses both matrix and individual discounts when the base is non-combinable. Matrix combinability is stored for the PR03 resolver. PR01 previews a chosen draft and does not choose the operational matrix cell or apply a second discount.

Pricing editors can read and prepare formulas and article discount assignments under existing pricing capabilities. Customer discount groups, their assignments and matrix rows require existing confidential conditions capabilities. Archiving an article discount group also requires conditions write access because a matrix-use refusal could otherwise disclose a confidential rule. Project scope and the Sales module entitlement apply to all draft endpoints, including history, labels and preview. Both new tables use forced RLS and the business role receives only SELECT and INSERT. Publishing native rules still requires the existing approval capability. Drafts have no publication operation and are not read by native Sales quotes, orders or MCP.

## Upgrade and rollback

Apply `202612180001_sales_pricing_drafts` and the existing role grant deployment step before starting the feature build. The migration adds only two tables, related indexes, constraints and RLS. Existing price books, documents and purchasing records need no backfill. The verified application rollback is the baseline API on the migrated schema. Keep the two new tables and their data on rollback and fix future schema problems with a forward migration. Reapply the current app deployment and privileges to regain draft access. Existing approvals for that environment apply before any live action.

## Verification

| Case | Executed coverage |
| --- | --- |
| T01–T02 | Reference 100, target fixed price 75, partner preview 85 with source revision, plus 10 percent, minus/plus 5, native tier at quantity 10, fixed target precedence, currency and unit mismatches. The database uses CHF fixtures and Chromium shows the 85 EUR example. |
| T03 | Self and indirect cycles, overlapping formulas, a reference from another project, and archive of a native reference list. |
| T04 | Native customer, group, list and standard precedence, exclusive miss, inclusive tiers, managed overrides and saved order snapshots. |
| T05–T06 | Customer native group and own list coexist with a distinct Premium discount group. Accessories and spare parts produce separate rows, 5 percent of 75 gives 71.25, the individual 8 percent discount wins, explicit zero remains a value, and non-combinable prices stay at 75. |
| T09 | Inclusive end dates, one day before and after the valid interval, overlapping matrix cells at equal priority, and date-selected native revisions. |
| T26–T27 | Competing expected versions, concurrent and sequential replay, different payload with reused request ID, role and license refusals, hidden confidential history, project isolation, RLS and exact append-only database grants. |
| T31 | Fresh isolated PostgreSQL with 180 baseline migrations and synthetic native Sales/Inventory/Purchasing data. After PR01, both the baseline API and the candidate returned the same seven historical reads, including a fixed sale order and issued purchase. All 180 original checksums were preserved. Exactly one PR01 migration was applied. Snapshot SHA-256 `09a3247e8291ae4abf5a75669772059f8c1eeaa6838f9bd9011246e5f2b89679`. |
| T32 | Chromium and WebKit through the built web app. Synthetic desktop and mobile layouts at 1440×900, 760×900, 390×844 and 320×740, in English light and German dark. The tests cover the editor, price preview, conflict, keyboard entry, focus return, group/matrix history and navigation without horizontal overflow. |

The migration sequence used the original PG17 Docker image. Run `scripts/check-pr01-pricing-upgrade.ts seed <baseline-checkout>` with the isolated runtime, run `scripts/db-deploy.ts` on the same database, then run each of `scripts/check-pr01-pricing-upgrade.ts verify <baseline-checkout>` and `scripts/check-pr01-pricing-upgrade.ts verify`. All stages exited 0. The isolated migrator cannot point outside the matching loopback test database. Set `PR01_BROWSER_SEED` and `PR01_UPGRADE_SNAPSHOT` to keep multiple synthetic acceptance scenarios independent.

After Docker Desktop stopped under disk pressure, the browser and database checks ran against fresh loopback PostgreSQL 17 and Redis 7.4 on a temporary RAM volume. These binaries were only test tooling. The native test databases use UTC, matching the Docker database semantics for AP08 order references. The production web build ran with the normal Next.js configuration. [Postgres.app downloads](https://postgresapp.com/downloads.html), [Redis 7.4.7 checksum](https://github.com/redis/redis-hashes).

Local test output is in `.runtime/pr01-final/`. The browser commands use the synthetic fixture `E2E_SEED`, `E2E_PR01_PRICING=1`, `E2E_AP08_PRICING=1` for the native regression, and `PLAYWRIGHT_BASE_URL=http://localhost:4327`. The two PR01 specs also run with `PLAYWRIGHT_BROWSER=webkit`. The optional historical AP08 visual case has its own fixture switch and is skipped in the functional run. PR01 visual comparison and examples are stored separately.

- [Baseline list at 1440 px](../../../../.runtime/pr01-browser/before-lists-1440.png) and [PR01 list at 1440 px](../../../../.runtime/pr01-browser/after-lists-1440.png).
- [Baseline list at 390 px](../../../../.runtime/pr01-browser/before-lists-390.png) and [PR01 list at 390 px](../../../../.runtime/pr01-browser/after-lists-390.png).
- [Formula preview](../../../../.runtime/pr01-browser/formula-1440-en-light.png), [matrix history](../../../../.runtime/pr01-browser/matrix-history-1440-en-light.png), and [matrix editor at 320 px](../../../../.runtime/pr01-browser/matrix-320-de-dark.png).

## Initial gate results

- `pnpm lint`, `pnpm typecheck` and `pnpm build` exited 0 with Node 24.18. TypeScript and the source guard were rerun after finalizing the preview authorization and route matrix and also exited 0. OpenAPI generation, framework validation, ERP catalog validation (621 requirements and statuses), and `git diff --check` passed.
- The focused Vitest run exited 0 with 70 of 70 tests in nine suites. It included `sales-pricing-drafts`, `sales-price-books`, `sales-pricing-resolver`, `sales-order-pricing`, `sales-customer-master`, `sales-order-draft-reference-schema`, `purchasing-price-lists`, `rls-matrix` and `access-matrix`. The latter matrix adds four route expectations and preserves the existing route entries. See `.runtime/pr01-final/final-focused.log`.
- Chromium exited 0 with five functional scenarios, including both new PR01 workflows and three native AP08 pricing scenarios. The historical optional AP08 visual scenario was skipped by its switch. Both PR01 scenarios also passed in WebKit. See `.runtime/pr01-final/final-chromium.log` and `.runtime/pr01-final/final-webkit.log`. [Customer desktop](../../../../.runtime/pr01-final/customer-browser/customer-pricing-1440-en-light.png) and [customer mobile](../../../../.runtime/pr01-final/customer-browser/customer-pricing-390-de-dark.png).
- The broad Docker-backed Vitest run exited 1 after the disk failure. A native retry with `vitest run --bail=1` exited 1 at the EOP36 concurrent equipment issue scenario. The baseline `3f4c5766` reproduced the same EOP36 failure. The earlier Webmail disabled-module mismatch also reproduced on that baseline. The broader suite was not completed. See `.runtime/pr01-final/vitest.log`, `.runtime/pr01-final/final-wide.log`, `.runtime/pr01-final/sales-operations-baseline.log` and `.runtime/pr01-final/webmail-baseline.log`.

The focused database and functional browser commands are reproducible with the isolated runtime and the documented seed.

```sh
CI=true node --env-file="$PR01_TEST_ENV" node_modules/vitest/vitest.mjs run \
  apps/api/tests/{sales-pricing-drafts,sales-price-books,sales-order-pricing,sales-customer-master,sales-order-draft-reference-schema,purchasing-price-lists,rls-matrix,access-matrix}.integration.test.ts \
  apps/api/tests/sales-pricing-resolver.test.ts
node --env-file="$PR01_TEST_ENV" node_modules/vitest/vitest.mjs run --bail=1
E2E_PR01_PRICING=1 E2E_AP08_PRICING=1 E2E_AP08_MODE=native \
  PLAYWRIGHT_BASE_URL=http://localhost:4327 node node_modules/@playwright/test/cli.js test \
  apps/web/tests/{pr01-pricing-drafts,pr01-customer-pricing,ap08-ux13-pricing}.spec.ts
E2E_PR01_PRICING=1 PLAYWRIGHT_BROWSER=webkit PLAYWRIGHT_BASE_URL=http://localhost:4327 \
  node node_modules/@playwright/test/cli.js test \
  apps/web/tests/{pr01-pricing-drafts,pr01-customer-pricing}.spec.ts
```

## Gate repairs

- EOP36 ran its maintenance check with the independent Assets module disabled. The fixture now enables Assets and uses strictly increasing effective times between successful movements. It asserts rejection at the same timestamp and verifies that two concurrent issue requests produce exactly one success and one `VERSION_CONFLICT`. The 28-case Sales operations suite passed on real PostgreSQL. [EOP36 regression](../../../../.runtime/pr01-gate/eop36-final.log)
- The project module pre-handler returned the generic disabled-module code before Webmail could return its established `WEBMAIL_DISABLED`. It now uses the owning module's declared code for that HTTP 404. The check runs after membership, and installation availability and entitlement keep their existing checks. Webmail and the role and route access matrix passed 126 cases, including disabled-module and nonmember requests. [Webmail and access matrix](../../../../.runtime/pr01-gate/webmail-focused.log)
- The whole-schema ownership check found that the two PR01 draft tables lacked Sales ownership in the module registry. `SalesPricingDraft` and `SalesPricingDraftRevision` are now registered in the Sales manifest. This is registry metadata. The applied migration and its grants remained byte-identical.

The EOP36 and Webmail fixes are in `35a09e61`. The Sales registry update is in `4d9d1d0f`. The combined recheck passed 283 cases in seven suites, including the registry, Knowledge, Inventory, Sales price drafts, Sales operations, Webmail and the access matrix. [Combined recheck](../../../../.runtime/pr01-gate/final-exception-regressions.log)

The first complete three-shard run exited 1 in each shard. Shard 1 reached the Knowledge `afterAll` hook with all 104 cases passed, then hit `ENOSPC` while writing its deterministic report. Shard 2 found the missing Sales ownership. Shard 3's Inventory legacy trigger fixture rejected the initial loopback port. Its full 12-case suite passed on the supported `127.0.0.1:55442/orbit_ap02` fixture. The guard remained in place. The final rerun uses fresh migrated databases and a separate Redis instance for every shard, with the Inventory shard on the supported fixture. [First shard](../../../../.runtime/pr01-gate/shard1.log), [second shard](../../../../.runtime/pr01-gate/shard2.log), [third shard](../../../../.runtime/pr01-gate/shard3.log)

## Final acceptance

The complete local gate ran on code commit `4d9d1d0f` based on `3f4c5766`. It mirrors the `Orbit acceptance` and `Framework Check` workflows using Node 24.18 and pnpm 11.19, PostgreSQL 17.12 and Redis 7.4.7. The test services were isolated and loopback-only. The browser seed adapter narrowed its guard to the dedicated native database because Docker Desktop was unavailable. The same browser suites ran through the repository scripts.

| Regression gate | Files | Passed | Skipped | Exit | Evidence |
| --- | ---: | ---: | ---: | ---: | --- |
| Vitest shard 1/3 | 328 | 3,839 | 11 | 0 | [Log](../../../../.runtime/pr01-gate/final-shard1.log) |
| Vitest shard 2/3 | 327 | 3,277 | 27 | 0 | [Log](../../../../.runtime/pr01-gate/final-shard2.log) |
| Vitest shard 3/3 | 327 | 2,894 | 2 | 0 | [Log](../../../../.runtime/pr01-gate/final-shard3.log) |
| Total | 982 | 10,010 | 40 | 0 | All three shards completed |

- `pnpm test:e2e` passed all 119 enabled Chromium scenarios. The standard configuration skipped 409 opt-in scenarios. `pnpm test:e2e:sidebar` passed all 17 sidebar and navigation scenarios against the production web build. [Chromium](../../../../.runtime/pr01-gate/final-e2e-ci.log) · [Business sidebar](../../../../.runtime/pr01-gate/final-e2e-sidebar.log)
- The scoped browser run passed two PR01 and three native AP08 scenarios in Chromium, with the historical AP08 visual case skipped by its switch. Both PR01 scenarios passed in WebKit. [Chromium](../../../../.runtime/pr01-gate/final-pr01-chromium.log) · [WebKit](../../../../.runtime/pr01-gate/final-pr01-webkit.log) · [Customer desktop](../../../../.runtime/pr01-gate/customer-browser/customer-pricing-1440-en-light.png) · [Customer mobile](../../../../.runtime/pr01-gate/customer-browser/customer-pricing-390-de-dark.png)
- `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test:coolify-compose` and `pnpm test:migration-profile` passed. The Python framework suite passed 26 tests. Framework and ERP catalog validation passed with 621 requirements and statuses. OpenAPI generation, the secret scan, dependency inventory and the high-severity dependency audit gate passed. [Lint](../../../../.runtime/pr01-gate/final-lint.log) · [Typecheck](../../../../.runtime/pr01-gate/final-typecheck.log) · [Build](../../../../.runtime/pr01-gate/final-build.log) · [Migration profile](../../../../.runtime/pr01-gate/final-migration-profile.log) · [Framework](../../../../.runtime/pr01-gate/final-framework.log)

```sh
CI=true node --env-file="$PR01_TEST_ENV" node_modules/vitest/vitest.mjs run \
  --shard="$SHARD/3" --reporter=default --reporter=json --outputFile.json="$SHARD_REPORT"
pnpm lint && pnpm typecheck && pnpm build
pnpm test:coolify-compose && pnpm test:migration-profile
E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar
ORBIT_ADMINISTRATION=true ORBIT_ACCOUNT=true pnpm test:e2e
```

Run the Vitest command for `SHARD` values `1`, `2` and `3` with the respective isolated environments. The PR01 browser commands above enable the two package-specific specs separately from the standard browser workflow. The T31 data comparison and application rollback evidence cover the same migration. Neither repair changed its SQL.

**Local package status** `READY_FOR_NEXT_PR`. The verified worktree is `codex/orbit-erp-pr01`.

**Integration and production status** Local acceptance only. A merge, production rollout or PR02 each requires its own instruction.
