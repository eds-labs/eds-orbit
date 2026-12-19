# PR04 Article pricing and calculation

## Baseline and scope

Branch `codex/orbit-erp-pr04` starts at the accepted PR03 commit `4d21b532` with the full PR01–PR03 chain. The fetched `main` advanced to `a75f765b` through the separate SEO dashboard release. No Sales, Purchasing, Inventory or Prisma migration changes from that release intersect the package.

Risk is high because prices, internal costs and margin controls cross module boundaries. Verification uses isolated local PostgreSQL, Redis and synthetic accounts. The primary profile is fullstack SaaS with the backend API and web frontend rules. The existing modular monolith, Prisma and native Studio contracts remain in place.

## Baseline and acceptance plan

| Requirement | Baseline and gap | Planned evidence |
| --- | --- | --- |
| PRE-001–003, PRE-017 | Native Purchasing price revisions, source comparison and PR02 actual, weighted and manual bases exist. The article already links its sources. | Reuse the comparison, cost and history paths under Purchasing rights. Verify preserved receipt and order data after migration. |
| PRE-004–008, PRE-018, PRE-021 | The PR03 Sales resolver already knows fixed and derived prices, conditions, floors, tiers and exact sale units. Inventory has no authoritative profitability preview across the two sources. | Separate authorized calculation and Sales-only prices. Verify net/gross, exact margins, unavailable inputs and price proposal revalidation. T15–T19, T26–T28. |
| Variant pricing and REL-005 | Inventory owns the variant group and concrete SKU. Sales price ownership is tied to concrete article/list, and trade sets own versioned compositions. | Use group defaults in native Sales rules and append-only child decisions. Use native set composition and component costs with exact quantities. Verify an old order decision, exclusions and missing costs. T20–T21. |
| Price and condition workspaces | The shared Sales editor, native price history, article source panel and scoped Studio surfaces already exist. | Connect these views to the article tree, preserve the article draft, and show rights-based visibility in native and configured views. Use synthetic desktop and mobile fixtures. T27–T28, T32. |

Implementation order is to establish the article pricing and calculation contracts, integrate variant policy with the existing resolver, connect the shared user interface, and then verify the isolated database, native application paths and complete repository gates. Pricing services own their respective revisions. Publication and policy changes require explicit authorized actions.

## Application and commercial rules

| Requirement | Delivered change | Implementation and evidence |
| --- | --- | --- |
| PRE-001–003, PRE-017 | Article purchasing shows native source prices, tiers, conditions, preferred and lowest comparable sources, and independently readable cost history. Cost basis selection uses the same service as the existing comparison. | `article-purchase-history.tsx`, `price-comparison.ts`, `cost-basis.ts`, `purchasing-order-receipts.integration.test.ts`. T26–T28, T31. |
| PRE-004–008, PRE-018, PRE-021 | The article provides the native effective quote, per-list values, standard and customer conditions, separate price history, reference context and versioned minimum margin control. Native editors are shared with central Sales, including explicit publication of the reviewed price revision. | `article-price-routes.ts`, `article-calculation-publication.ts`, `sales-pricing-editors.tsx`, `sales-price-books.integration.test.ts`, `pr04-article-pricing.spec.ts`. T15–T19, T26–T28, T32. |
| Variant pricing and REL-005 | Group defaults use native Sales rules. Concrete SKUs can inherit, override, exclude or reset per applicable list, currency and value kind. Set cost uses the released Inventory composition at the selected date and authorized Purchasing cost per component. | `variant-price-policy.ts`, `pricing-resolver.ts`, `article-calculation.ts`, `sales-article-calculation.integration.test.ts`, `pr04-variant-prices.spec.ts`. T20–T21. |
| Article and Studio, MER-015 | Pricing and calculation are accessible in the article tree. Full and Quick Studio use protected runtime surfaces. Returning from a pricing dialog preserves other outstanding article edits. | `article-details.tsx`, `article-pricing.tsx`, `inventory-full.ts`, `inventory-quick.ts` and their coverage manifests. T27–T28, T32. |

Money and quantity use fixed-point or rational arithmetic. Gross is available when an explicit authorized tax context is supplied. Net per base unit uses the verified native conversion. Unknown costs and missing compatible units or currencies stay unavailable with reasons. At zero cost, markup is undefined. Contribution requires explicit variable costs. The proposal displays the rounding difference and supports rounding up to configured .90 or .99 endings. Selecting a calculation basis changes preview inputs. A manual cost revision requires its own Purchasing action, reason and expected version.

The margin rule records mode, cost basis, minimum basis points, reason, actor and expected version for an article and currency. Review uses exact costs and evaluates the base term and every threshold in the proposed price revision against the selected reference quantity. Hard blocks include unavailable costs in block mode and rejected native price floors. Explicitly acknowledging a warning requires publication permission and a reason. The publication fingerprint binds the actor, project, date, sale unit, calculation inputs, quote and cost evidence, policy version, list, expected rule version, validity and commercial terms. The write rechecks the full proposal under the native Sales lock before appending the revision and audit event. Pricing uses the existing resolver, including its scope, stacking and floor policy.

The margin rule governs publication of concrete fixed price revisions. A group default can cover SKUs with different costs. Later cost changes, customer conditions and inherited or derived prices can change the eventual effective margin. This package provides planning and review evidence using an explicitly chosen cost basis and reference quantity. Sales continues applying its effective floor to governed document decisions. Commerce channel selection requires an authorized channel supplied by the existing optional Commerce contract. The local package exercises supported synthetic data and carries forward the outstanding live channel-source dependency.

## API, authorization and data

The following operations are relative to `/api/projects/{projectId}/sales/pricing/articles/{id}`.

| Method and suffix | Contract and authorization |
| --- | --- |
| GET `/capabilities` | Returns scoped Sales, condition, prepare, approval and calculation flags. |
| POST `/lists` | Bounded page of native list revisions and quotes by date, unit, quantity, currency and lawful optional context. Private provenance requires conditions permission. |
| GET `/history` | Pages native rule revisions after applying filters and reports list code and current, future, historical or archived status. Condition-specific queries require conditions permission. |
| POST `/calculation/preview` | Reads authorized quote, cost, profitability, optional proposal and policy decision. Requires Sales calculation and pricing rights, article scope and Purchasing price read. |
| GET and POST `/calculation/policy` | Reads or appends the versioned margin configuration. Writes require separate management permission, expected version, request ID and reason. |
| POST `/calculation/publication/preview`, POST `/calculation/publish` | Reviews and saves the exact native revision. Prepare and approve authority are evaluated independently. A protected stale review returns a conflict. An exact write replay returns its original revision. |
| GET and POST `/variant-policy` | Reads or appends a concrete variant's scoped selection and history. Sales pricing roles apply. |

PR04 adds ten operation entries to the authorization matrix and preserves every prior result. The application OpenAPI and TypeScript client include additive contracts across 22 Sales pricing paths. The versioned machine OpenAPI remains byte-for-byte unchanged. Generic Inventory master data carries neither purchase economics nor private sales pricing. Dedicated Sales and Purchasing projections enforce their independent role checks, including on list and history filters. New tables are scoped with the repository's project RLS, and the application role can select and append their revision rows. The calculation changes no stock event, reservation or Finance valuation. Saved order snapshots retain their earlier price and evidence.

## Upgrade and application rollback

Apply `202612190001_sales_variant_price_inheritance` and `202612190002_sales_article_margin_policy` with the deployment grants before starting a PR04 build. Verify the migrated ledger, RLS policy, grants, application health and a known article and price. The local upgrade retained the original 185 applied migration checksums. PR03 and PR04 returned eight identical historical reads, including a frozen Sales order and accepted Purchasing receipt. The snapshot SHA-256 is `251ebec25bdef39b3eca4ee44078da05ca83c2acb058bead46a82eba6c11aa15`.

Preserve the forward schema and all published history during application rollback. PR03 can read the preserved legacy records on that schema. If variant inheritance or margin rules have been activated, pause Sales pricing writes and the creation or repricing of affected documents during rollback. Restore a verified PR04-compatible build or apply a forward fix before resuming them. The earlier reader cannot apply the added variant and margin rules. Production migration, permission rollout and deployment require authorization and verification on the target environment.

## Executed package acceptance cases

| Case | Local evidence |
| --- | --- |
| T15, T18 | No gross result without tax input. A native EUR 100.00 standard sale with explicit 19% tax shows EUR 119.00 gross. Missing versus zero cost, unavailable unit/currency conversion, invalid sales amount and absent variable costs have separate outcomes. |
| T16–T17, T19 | With EK 40 and VK 100 less 15%, the calculation returns VK 85, gross profit 45, 52.94% margin and 112.50% markup. The 20% target-margin proposal is 50.00 and the 20% markup proposal is 48.00. The native floor is checked after discount and during proposal review. A rejected tier cannot publish. A warning at the ten-unit breakpoint requires explicit confirmation. |
| T20 | A concrete variant resolves 100 → 80 → 100 → 110 through inheritance, override, reset and a group rule revision. A sibling and foreign project retain their own decisions. Exclusion returns no applicable price. A previously saved Sales document keeps its original value and fingerprint. Retail reference values and floors follow the explicit variant policy. |
| T21 | Set A contributes 2 × 12. B contributes 16. The additional cost of 5 gives 45. The effective set sale is 75 with gross profit 30. A missing component leaves overall cost unavailable. The calculation distinguishes the versioned composition, effective set price and optional component price proposal. All 17 native trade-set regressions passed, including sold BOM use after a new composition goes live. |
| T26 | Exact requests replay their recorded revisions. Reused identifiers with changed input and outdated expected versions conflict. A changed target, different tiers or stale cost data requires a new review. The common project write lock serializes competing revisions. |
| T27 | The real access matrix and RLS checks cover scope, roles and database grants. Purchasing-disabled, editor/viewer calculations and foreign article reads are denied. Synthetic browser memberships with Purchasing or Sales set to `none` expose only their available article pricing sections. |
| T28 | Article and central Sales edit the same native revision. The browser confirms saved history 3, 2, 1 after the inline quantity-tier amendment and the original standard price in revision 1. The pending article name survives section changes and price dialogs. Studio and native Quick share the protected article structure. |
| T31 | Confirmed with original and current app reads after migration over synthetic historical Sales and Purchasing records. Exactly two migrations were added. |
| T32 | Chromium and WebKit drive the article flow and contact-independent set and variant fixtures. Checks cover clear warnings, review actions, focus and navigable sections at responsive widths, plus English light and German dark. |

- [Before in PR03](../../../evidence/erp-pr04/pr03-article-1440-en-light.png) and [PR04 on the same synthetic article](../../../evidence/erp-pr04/pr04-article-1440-en-light.png). Both frontends used the same local test API and article. The comparison uses the PR03 build and the standard PR04 development runner. A manual production-mode recapture timed out at sign-in. The comparison was repeated on the verified fixture. The production build and sidebar suite were verified separately.
- [Article pricing at tablet width](../../../evidence/erp-pr04/pr04-article-tablet-768-en-light.png), [desktop calculation](../../../evidence/erp-pr04/pr04-calculation-1440-en-light.png), [390 px German dark](../../../evidence/erp-pr04/pr04-calculation-390-de-dark.png) and [320 px German dark](../../../evidence/erp-pr04/pr04-calculation-320-de-dark.png).
- [Review of a quantity price with a minimum-margin warning](../../../evidence/erp-pr04/pr04-tier-margin-warning-1440-en-light.png), [set calculation](../../../evidence/erp-pr04/pr04-set-calculation-1440-en-light.png), [variant inheritance](../../../evidence/erp-pr04/pr04-variant-inherited-1440.png) and [variant exclusion](../../../evidence/erp-pr04/pr04-variant-excluded-390.png).

The API and application code are pinned by commit `015ecada`. Commit `20a234db` deduplicates a supplemental browser check and positions its screenshots. The initial isolated build passed the source checks and found duplicated declarations in the browser spec. The build mirror and browser suite were started again on `20a234db`. Vitest excludes the supplemental Playwright spec. The complete Vitest launch and the final build and browser launch therefore use identical application, migration and Vitest sources.

The first development upgrade exposed two scoped foreign-key issues. The margin table now uses the existing workspace/project/article composite key. The variant policy's list foreign key is deferred so the standard project cascade can remove its dependents before constraint validation. Both corrections precede package acceptance. Each of the three gate databases accepted final migration SQL from an empty isolated database without ledger repair. The historical upgrade separately verified the original migration checksums.

The focused Pricing and RLS check passed 46 cases in four files. The cost and receipt checks passed 29 cases in four files. The final dedicated calculation and role cases passed all four cases, and the complete route matrix passed all seven cases. Counts overlap across focused runs. Logs are `.runtime/pr04/article-pricing-and-rls.log`, `.runtime/pr04/calculation-final.log`, `.runtime/pr04/calculation-rights-final.log` and `.runtime/pr04/access-matrix-update.log`. Browser role and comparison logs are `.runtime/pr04/browser-module-roles.log` and `.runtime/pr04/visual-baseline.log`.

The historical upgrade probe uses `scripts/check-pr01-pricing-upgrade.ts` with `PRICING_UPGRADE_INCLUDE_RECEIPT=1` and `PRICING_UPGRADE_MIGRATIONS=202612190001_sales_variant_price_inheritance,202612190002_sales_article_margin_policy`. Seed using PR03, apply PR04, then verify both applications against the same snapshot. Results are in `.runtime/pr04/upgrade-legacy-final.log` and `.runtime/pr04/upgrade-current-final.log`.

## Full gate commands

Use Node 24.18.0, pnpm 11.19.0, PostgreSQL 17 with pgvector and Redis. Use one fresh local PostgreSQL database and dedicated Redis database per Vitest shard. The checked-in test setup requires all database and Redis variables when CI mode is enabled. The harness temporarily moves and restores the worktree default test environment so each shard uses its own database. Run the Vitest command for each shard value `1/3`, `2/3` and `3/3`.

```sh
CI=true ORBIT_CONFIG_FILE="$PR04_SHARD_ENV" node --env-file=.runtime/local.env --env-file="$PR04_SHARD_ENV" \
  node_modules/vitest/vitest.mjs run --shard="$VITEST_SHARD" \
  --reporter=default --reporter=json --outputFile.json="$SHARD_REPORT"
pnpm install --frozen-lockfile
pnpm db:generate && pnpm lint && pnpm typecheck && pnpm build
pnpm test:coolify-compose && pnpm test:migration-profile
ORBIT_ADMINISTRATION=true ORBIT_ACCOUNT=true pnpm test:e2e
E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar
E2E_PR04_PRICING=1 E2E_PR04_VARIANTS=1 PLAYWRIGHT_BROWSER=chromium pnpm test:e2e \
  apps/web/tests/pr04-article-pricing.spec.ts apps/web/tests/pr04-variant-prices.spec.ts
E2E_PR04_PRICING=1 E2E_PR04_VARIANTS=1 PLAYWRIGHT_BROWSER=webkit pnpm test:e2e \
  apps/web/tests/pr04-article-pricing.spec.ts apps/web/tests/pr04-variant-prices.spec.ts
E2E_PR03_PRICING=1 E2E_PR01_PRICING=1 pnpm test:e2e \
  apps/web/tests/pr03-sales-publication.spec.ts \
  apps/web/tests/pr01-pricing-drafts.spec.ts apps/web/tests/pr01-customer-pricing.spec.ts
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

## Build, browser and framework gates

| Check | Result |
| --- | --- |
| Frozen installation and Prisma generation, lint, typecheck and optimized production build | Exit 0 in a clean source archive. Source guards and import boundaries passed. |
| Coolify and PVE Compose, CP07 migration profile and production sidebar | Exit 0. Forward migration retained old CP07 data and enforced RLS. The two sidebar groups passed 9 and 8 cases. |
| Standard Playwright | Exit 0. All 119 enabled cases passed. 414 opt-in cases were skipped in the standard pass. |
| Native AP08 pricing | Exit 0. Three functional cases passed and one optional visual capture was skipped. |
| Python framework tests, bytecode checks, scaffolding, operations, catalog and secret pattern scan | Exit 0. 26 framework tests, 621 catalog requirements and 598 original source rows. |
| Dependency inventory and high-severity audit | Exit 0. 549 dependency and license entries. The audit listed six low and 13 moderate findings. PR04 uses the existing dependency versions. |

The final framework check flagged a catalog bytecode cache created by a previous invocation. The repeat moved the generated cache to the ignored runtime directory and disabled bytecode writes for all Python commands.

Logs are under `.runtime/pr04`, including `build-final.log`, `compose-migration-sidebar.log`, `standard-browser.log`, `ap08-native-browser.log`, `framework-unittest.log`, `framework-final.log`, `audit.log`, `contracts-comparison.log` and `dependency-inventory.log`.

The two PR04 article scenarios and the variant scenario passed on each of Chromium and WebKit, for six passing browser cases on the final source. The variant spec uses its own opt-in flag and was run separately in both engines after the earlier two article cases. The three prior Sales pricing cases from PR01 and PR03 also passed. Logs and exit markers are `.runtime/pr04/pricing-{chromium,webkit}`, `.runtime/pr04/final-variant-{chromium,webkit}` and `.runtime/pr04/previous-pricing`.

## Complete Vitest gate

| Shard | Files | Passed | Skipped | Failed | Exit |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1/3 | 329 | 3,854 | 11 | 0 | 0 |
| 2/3 | 329 | 3,282 | 27 | 0 | 0 |
| 3/3 | 328 | 2,904 | 2 | 0 | 0 |
| Total | 986 | 10,040 | 40 | 0 | |

Each file appears in exactly one shard. The run includes the 28 EOP36 Sales operations cases, all 119 Webmail module cases and all 17 native trade-set cases. The new article calculation, role, UI and arithmetic cases passed within the same full run. Original JSON reports, logs and exit files are under `.runtime/pr04/shard{1,2,3}`. The aggregate reconciliation is `.runtime/pr04/vitest-summary.log`.

**Local package status** `READY_FOR_NEXT_PR` on `codex/orbit-erp-pr04`. The branch contains tested application commit `015ecada`, final browser spec commit `20a234db` and this acceptance record.

**Integration and rollout status** Local acceptance is complete. Main integration and production deployment follow separate authorization. A live Commerce channel source remains an external integration dependency.
