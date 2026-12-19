# PR05 Central price management

Branch `codex/orbit-erp-pr05` starts at the locally accepted PR04 commit `e8eccbdf`. Fetched `origin/main` is `a75f765b`. The two trees share the pre-SEO merge base. The intervening main changes have no Sales, Purchasing or Inventory pricing changes or migrations.

PR05 is a high-risk, local feature because bulk writes touch commercial values and TSV or CSV content comes from users. The fullstack SaaS profile applies with backend/API, frontend, file input, role and tenancy rules. The existing Next.js, Fastify, and PostgreSQL stack remains the delivery mechanism.

| Baseline | PR05 target and verification |
| --- | --- |
| Partial. Central native Sales pages already publish individual rules and lists. Supplier lists and source costs already support bounded native revisions. | Add rights-aware query and selection, preview transformations, independently scoped Sales and Purchasing workspaces, and history. T23, T27, T32. |
| Partial. Native Sales bulk preview carries optimistic versions. Purchasing AP02 supplier list imports carry line fingerprints. | Record a fixed, auditable set of commands under the generic exact action approval. Revalidate it at review and commit, and use bounded atomic, resumable chunks. T22–T24 and T26. |
| Missing. Native editable interchange across both price workspaces. | Versioned UTF-8 CSV using native revisions. Reject unknown or foreign identifiers, ambiguous rows and invalid amounts. Export scoped rows and neutralize spreadsheet formulas round-trip. T24, T27. |
| Partial. PR04 calculates current quote and cost, including native set and variant dependencies. | Opt-in cost-based proposals bind to a native price decision and changing cost evidence. Repeat events deduplicate. T25. |

The migration is additive. Draft commands and review evidence are immutable to the application role. The operational cursor and receipts can advance only through explicitly authorized actions scoped to that project and owning module. Generic approval payloads and audit events contain identifiers and evidence keys. Commercial amounts stay in restricted projections. Native revisions and document snapshots remain the pricing records. If application rollback is needed, pause pending batch execution, preserve both additive schemas and completed native revisions, and resume with the verified PR05 service or a forward fix. Partial runs must keep their progress and may require a new reviewed draft for stale rows.

## Delivered contracts

| Area | Behavior and ownership | Source and local cases |
| --- | --- | --- |
| Sales lists and conditions | The existing Sales Prices workspace adds SKU/article, variant, category, list, customer/discount group, currency/unit, validity/status, channel and history filters. The server applies allowed filters before paging and sorting. Explicit selections are separate from the open native editor. | `pricing-store.ts`, `pricing-workspace.tsx`, `pr05-sales-pricing.spec.ts`, T23, T27, T32. |
| Purchasing prices | Purchasing Price Lists offers a central source-price catalog with supplier and article filters, native quantities and conditions, validity and revision history. Batch updates append native source prices or supplier list editions. The older AP02 supplier format remains available. | `price-change-catalog.ts`, `price-change-adapter.ts`, `purchasing-price-lists.integration.test.ts`, `pr05-purchasing-prices.spec.ts`, T23–T24, T26–T27, T32. |
| Bulk and history | Sales supports fixed, percentage and signed amount changes, validity, assignment/copy, thresholds, price endings, target margin and markup, archival and restoring a retained version by appending a new revision. For inherited/derived context, the UI links to native reference editing and offers an explicit target override where native variant policy permits it. The review reports potentially linked derived lists. Purchasing supports native source/edition terms, fixed/percent/increment updates, currency or price-ending rounding, and validity. Applying prior approved Purchasing terms uses a new native price revision. | `price-change-plan.ts`, `price-change-variant-review.ts`, `pricing-bulk-tools.tsx`, T19, T20, T22–T23, T26. |
| Approval and execution | A durable immutable draft contains the frozen selection, row-level native commands, reviewed diff fingerprints, expected revisions, actor and reason. Generic ActionRequest approval signs its restricted identifier and exact fingerprint. Preparation, approval and execution have independent gates. A warning also requires explicit execution acknowledgment. | `apps/api/src/platform/price-changes/service.ts`, `apps/web/src/components/erp/price-change-workflow.tsx`, T23, T26–T27. |
| Cost proposals | An opted-in SKU/list/currency/unit rule uses the same PR02 and PR04 cost and quote services. The five-minute project scheduler or explicit check records a deduplicated proposal for an observed native cost change. An authorized user can take it into the exact review workflow. A group inheritance change remains an explicit native policy decision. | `cost-proposals.ts`, `cost-proposal-scheduler.ts`, `sales-cost-proposals.integration.test.ts`, `pr05-cost-proposals.spec.ts`, T25, T27, T32. |

The quote and native revisions remain the sole operative pricing authority. A price-change set may contain up to 200 native commands. A normal run writes up to 25 commands or 50 native units, whichever comes first. A group calculation can be a dedicated unit because it must review explicit inheritors. Each run is atomic. An unexpected transaction error rolls that run back. An observed commercial conflict records the stopped cursor and reason, retaining previously committed chunks. A replay returns the original run receipt. A user can pause at a durable cursor and explicitly resume; a stale selection or rule requires a new review. The seven-day approval period applies to initial execution. Later verified chunks reuse the consumed action's execution identity and revalidate their uncommitted commands against native sources.

Group defaults are checked for at most 25 native members and 200 quantity samples in one prospective quote evaluation. The review checks only explicit date-effective inheritors. Own prices and exclusions retain their native decisions. A proposed group floor with effective heirs goes through native review. Prices without a lawful compatible cost stay unavailable for a governed cost calculation. The proposal scheduler coalesces intermediate changes between observations. It uses the configuring member's current roles, a bounded per-sweep budget and native cost evidence. It leaves the operative VK and historical documents as stored.

## Native CSV

- Sales format `orbit-sales-pricing-v1` uses comma, UTF-8, ISO dates and dot decimals. A row declares list or rule, a stable ID, expected version, SKU and compatible article ID where applicable, list code/ID, customer/group identity, currency, unit, validity, priority, archive state and exact native terms (tiers, discounts, campaign and exclusivity). Both list definitions and dependent concrete rules can be reviewed and published together for a new list with at most 49 rule rows, as one native group. Large existing lists can continue in bounded runs. If a staged new list also needs an independent margin or group-default review, create the list first and review those dependent rules once the target exists. Published reference formulas continue through the existing Sales publication editor, which validates its dependency graph. This CSV dialect rejects unknown record types and spreadsheet formulas.
- Purchasing format `orbit-purchasing-prices/v1` carries supplier, source, concrete article and price revision identities, source and edition versions, currency, unit, precision, validity and JSON terms. The existing AP02 bounded supplier CSV remains compatible as its separately selectable native format. New edition imports preserve source identity and revalidate expected revision before the native edition write.
- Both dialects accept quoted delimiters and rows and limit CSV payloads to 256 KiB and 200 data records. In Sales, the count includes emitted list definitions. Text is escaped reversibly in exports. Non-formula numeric values, identity and terms survive round-trip. Unknown references, invalid decimal or date syntax, duplicate targets, stale revisions and overlapping equally ranked Sales rules are reported before any publication. Direct exports and stored evidence recheck module and field permissions. Generic action inbox and audit records carry only operational references and status.

## Routes and data

Common routes are relative to `/api/projects/{projectId}/sales/pricing/price-changes` or `/api/projects/{projectId}/purchasing/price-changes`.

| Operation | Purpose |
| --- | --- |
| GET base and GET `/{id}` | Page authorized drafts and load a specific stored diff, approval metadata and actual committed revision receipts. Protected evidence is checked under current roles. |
| POST `/preview`, POST `/stage` | Preview a bounded query snapshot, exact IDs or CSV. Stage the reviewed fingerprint with a request ID and reason. |
| POST `/{id}/decision` | Approve or reject the exact stage using native ActionRequest and a decision reason. |
| POST `/{id}/run`, POST `/{id}/pause` | Commit a chunk or pause between chunks under native scope, expected version and exact approval. Resume with another explicit run. |

Sales exports at `POST /sales/pricing/price-change-export`. Purchasing adds `GET /purchasing/price-changes/catalog`, `GET /purchasing/price-changes/template`, `GET /purchasing/price-changes/capabilities` and `POST /purchasing/price-changes/export`. The cost watch/proposal routes are registered with Sales. OpenAPI exposes type-specific input bodies for staging and review. Across the two owning modules there are 22 new application paths and three existing Sales filter paths with additive parameters. The versioned machine OpenAPI contract is byte-identical. The real access matrix adds 23 operations and retains the prior outcomes.

Apply `202612190003_pricing_change_sets` and `202612190004_sales_cost_proposals` with the deployment grants before starting a PR05 build. Verify the migration ledger, project grant shape, pricing module health and a known native price history before rollout. Run status columns and cost watch lifecycle/configuration columns are independently writable by the application role. Pricing change ownership, reviewed commands, native history and proposal values are protected from app updates. The verified application rollback keeps the additions and existing native records. Pause PR05 execution and proposals while restarting a compatible build. Main-integration and production authorization are separate.

## Focused acceptance evidence

- The PR04-to-PR05 upgrade retained 187 original checksums, applied exactly the two PR05 migrations, and returned eight identical historical reads from PR04 and PR05 against the forward schema. The original seed includes a frozen Sales order and a Purchasing receipt. Snapshot SHA-256 `e20c15108dc94921d2a8de8f3fe739da0a1ea971727c240a78ecdaf11c3b9e5d`. Use `scripts/check-pr01-pricing-upgrade.ts` with `PRICING_UPGRADE_INCLUDE_RECEIPT=1` and `PRICING_UPGRADE_MIGRATIONS=202612190003_pricing_change_sets,202612190004_sales_cost_proposals`. See `.runtime/pr05/upgrade-{seed,migrate,legacy,current}.log`. The initial probe needed the explicit baseline root and local runtime file for seeding from an isolated fixture directory. The completed repeat used both.
- Real PostgreSQL tested three +10% Sales and Purchasing revisions, frozen query selection, a fourth untouched record, stale native changes, actor permissions, same-request replay, floor and minimum-margin checks, an acknowledged warning, and a 25+1 record chunk that paused and resumed. The Sales CSV tests verify quotable Unicode names, formula-text rejection, duplicate and foreign identifiers, a staged new list and price in a single document, native history and restoring an archive. EOP36 and historic document cases are covered by the complete gate. T22–T24, T26–T27, T31.
- The Purchasing/AP02 focused run passed 32 tests and confirmed stale edition rollback and exact native round-trip. Logs are `.runtime/pr05-purchasing/pg-test-final.log`. Cross-project Sales catalog queries and filtered totals are independently covered by native integration tests.
- The price-watch tests prove EK 40 → 50 on a 20% target-margin rule creates a single 62.50 suggestion while the native VK remains 55.00. They also cover missing component costs, a set cost change, an inherited variant with its own EK, repeated checks and blocked readers. The separate group review proves an inherited 10-unit price below the floor is blocked, another tier triggers the margin warning, and a sibling with its own price remains outside the review. T20–T21, T25, T27.
- [Sales bulk review, 1440 px English light](../../../evidence/erp-pr05/pr05-sales-bulk-1440-en-light.png), [Sales filters, 390 px German dark](../../../evidence/erp-pr05/pr05-sales-filters-390-de-dark.png), [Purchasing, 1440 px English light](../../../evidence/erp-pr05/pr05-purchasing-prices-1440-en-light.png), [Purchasing CSV, 390 px English dark](../../../evidence/erp-pr05/pr05-purchasing-csv-390-en-dark.png), [cost proposal at 1440 px](../../../evidence/erp-pr05/pr05-cost-proposal-1440-en-light.png) and [cost proposal at 390 px](../../../evidence/erp-pr05/pr05-cost-proposal-390-en-light.png). Screenshots use synthetic records. Browser fixes included preserving the filtered selection's native identity, using supported combobox roles and wrapping long approval-history labels at phone width. T32.

## Full gate commands

Use Node 24.18.0, pnpm 11.19.0, PostgreSQL 17/pgvector and Redis. The full Vitest run uses one freshly migrated database and a dedicated Redis namespace per shard. The harness temporarily moves and restores the worktree default test environment. Set `VITEST_SHARD` to `1/3`, `2/3` and `3/3` for the individual runs.

```sh
CI=true ORBIT_CONFIG_FILE="$PR05_SHARD_ENV" node --env-file=.runtime/local.env \
  --env-file="$PR05_SHARD_ENV" node_modules/vitest/vitest.mjs run --shard="$VITEST_SHARD" \
  --reporter=default --reporter=json --outputFile.json="$SHARD_REPORT"
pnpm install --frozen-lockfile
pnpm db:generate && pnpm lint && pnpm typecheck && pnpm build
pnpm test:coolify-compose && pnpm test:migration-profile
ORBIT_ADMINISTRATION=true ORBIT_ACCOUNT=true pnpm test:e2e
E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar
E2E_PR05_PRICING=1 E2E_PR05_PURCHASING=1 PLAYWRIGHT_BROWSER=chromium pnpm test:e2e \
  apps/web/tests/pr05-sales-pricing.spec.ts apps/web/tests/pr05-cost-proposals.spec.ts \
  apps/web/tests/pr05-purchasing-prices.spec.ts
E2E_PR05_PRICING=1 E2E_PR05_PURCHASING=1 PLAYWRIGHT_BROWSER=webkit pnpm test:e2e \
  apps/web/tests/pr05-sales-pricing.spec.ts apps/web/tests/pr05-cost-proposals.spec.ts \
  apps/web/tests/pr05-purchasing-prices.spec.ts
E2E_PR04_PRICING=1 E2E_PR04_VARIANTS=1 pnpm test:e2e \
  apps/web/tests/pr04-article-pricing.spec.ts apps/web/tests/pr04-variant-prices.spec.ts
E2E_AP08_MODE=native E2E_AP08_PRICING=1 pnpm test:e2e apps/web/tests/ap08-ux13-pricing.spec.ts
export PYTHONDONTWRITEBYTECODE=1
python3 -m unittest discover -s tests -v
python3 scripts/agentic_check.py
python3 scripts/agentic_ops_check.py
pnpm framework:check
python3 scripts/erp-requirements/cli.py validate
pnpm secrets:check && pnpm dependencies:inventory
pnpm audit --audit-level high
git diff --check
```

Vitest and the clean production build use application commit `170ac6eb`. The follow-up `5c8a48cd` adjusts only a Playwright locator to the localized CSV column error. The initial focused Chromium and WebKit runs reached and stored the reviewed price changes before that assertion. No product file changed between the two commits. The verification code and results are preserved below with the final repeat.

The access matrix passed on PostgreSQL after refresh. The framework run passed 26 tests. Full framework/catalog validation and the secret pattern scan passed. The high-severity audit exited successfully with six low and 13 moderate findings. PR05 uses the existing dependency versions.

| Build and supplemental gate | Observed result |
| --- | --- |
| Frozen dependencies, Prisma generation, lint, typecheck and optimized production build | Exit 0 in a clean source archive. Source guards and import boundaries passed. |
| Coolify and PVE Compose, CP07 migration profile and production sidebar | Exit 0. Forward migration retained old CP07 state and enforced row and role policies. Sidebar groups passed nine and eight cases. |
| Native AP08 price regression | Exit 0. Three scenarios passed. The optional AP08 visual capture was skipped in this regression run. |
| Python framework tests, scaffold, operational, catalog and secret pattern checks | Exit 0. Twenty-six Python tests passed, with 621 catalog requirements and 598 original source rows. |

Gate logs and exit markers are under `.runtime/pr05`. Use `build-final.log`, `compose-migration-sidebar.log`, `ap08-native-browser.log`, `access-matrix-update.log`, `contract-comparison.log`, `framework-unittest.log` and `audit.log` for the preceding results.

| Final browser gate | Observed result |
| --- | --- |
| Standard Playwright | Exit 0. 119 passed and 419 opt-in cases skipped. |
| PR05 pricing in Chromium | Five case-level passes on the final application source. Two cost-proposal cases and one Purchasing case passed in the full group. Both Sales cases passed in the localized-assertion repeat. |
| PR05 pricing in WebKit | Five case-level passes on the final application source. Two cost-proposal cases and one Purchasing case passed in the full group. Both Sales cases passed in the localized-assertion repeat. |
| PR04 native article pricing regression | Exit 0. The calculation, set and variant cases passed. |
| Visual baseline and tablet | Exit 0. The PR04 frontend and PR05 frontend rendered the same synthetic pricing workspace at 1440 × 900. PR05 was also checked at 768 × 900 without document overflow. |

The browser logs are `.runtime/pr05/standard-browser.log`, `.runtime/pr05/pricing-{chromium,webkit}.log`, `.runtime/pr05/sales-final-{chromium,webkit}.log`, `.runtime/pr05/previous-pricing.log` and `.runtime/pr05/visual-compare.log`. [PR04 workspace](../../../evidence/erp-pr05/pr04-sales-price-workspace-1440-en-light.png), [same workspace on PR05](../../../evidence/erp-pr05/pr05-sales-price-workspace-1440-en-light.png) and [PR05 at tablet width](../../../evidence/erp-pr05/pr05-sales-tablet-768-en-light.png).

The initial full run found one static registry validation failure. The three newly migrated tables were missing from its ownership declarations. Commit `251e18bb` assigns the shared `PricingChangeSet` to the platform and `SalesCostWatch` and `SalesCostProposal` to Sales. The change only adds these ownership declarations. The database, native pricing and browser implementation are identical to the initially checked application source. The exact updated commit passed all 76 cases across seven focused suites covering registry, access matrix, RLS, Sales, Purchasing, cost proposals and group price policy. Logs and JSON are `.runtime/pr05/final-ownership-recheck.log` and `.runtime/pr05/final-ownership-recheck.json`.

## Complete Vitest gate and reconciliation

| Shard | Files | Passed in original run | Skipped | Failed in original run | Original exit |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1/3 | 330 | 3,858 | 11 | 0 | 0 |
| 2/3 | 329 | 3,281 | 27 | 1 | 1 |
| 3/3 | 329 | 2,914 | 2 | 0 | 0 |
| Total | 988 | 10,053 | 40 | 1 | |

The reconciliation matches the failed ownership assertion to its passed result on `251e18bb`. Across 988 distinct files there are **10,054 confirmed passing cases**, 40 skips and zero unresolved failures. It includes all 28 EOP36 Sales operations cases, 119 Webmail module cases and 17 native trade-set cases. The three original JSON reports and exit markers are under `.runtime/pr05/shard{1,2,3}`. The combined check is `.runtime/pr05/vitest-summary.log`.

The build mirror also repeated frozen installation, Prisma generation, lint, typecheck, optimized production build, Compose, CP07, dependency inventory and the full 17-case production sidebar gate on `251e18bb`. Build and sidebar exited 0. See `.runtime/pr05/build-ownership.log`, `.runtime/pr05/compose-ownership.log` and `.runtime/pr05/dependency-ownership.log`.

**Local package status** `READY_FOR_NEXT_PR` on `codex/orbit-erp-pr05`. The branch contains the application, the localized browser assertion, the final ownership declarations and this acceptance record.

**Integration and rollout status** Main integration and production deployment follow separate authorization. A live Commerce channel source remains an external integration dependency.
