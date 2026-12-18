# PR02 Purchasing prices, supplier terms and cost basis

**Baseline** `1b220759` contains the verified PR01 package. The fetched `main` was `3f4c5766`, an ancestor of that commit. Worktree branch `codex/orbit-erp-pr02`.

**Environment and risk** High risk for cross-project cost visibility and additive database migrations. Local verification uses synthetic records, restricted PostgreSQL roles and an isolated Redis namespace. Fullstack SaaS is primary, with backend API and web frontend rules. The existing Next.js, Fastify and PostgreSQL stack applies.

**Plan** Extend the native supplier price comparison and history, derive cost evidence from accepted receipts and issued purchase terms, add scoped manual cost confirmation and connect the existing source and supplier views. Exercise the new behavior against real data, check access in both project and module roles, then verify upgrade, compatible application rollback and the repository gates.

## Baseline and acceptance targets

| Scope | Existing behavior and identified gap | Target evidence |
| --- | --- | --- |
| PRE-001–003, BEZ supplier terms | `purchasing/sources.ts`, `prices.ts` and `price-lists.ts` already manage unique supplier/article sources, price versions, quantity tiers, discounts, packing, lead times and explicit preference. AP02 list publication and import support approved revisions. The comparison lacks a separately visible preference and normalized unit value with source terms. | Reuse the native resolver, prove exact thresholds and conversion, keep incompatible sources separate and retain import/list behavior. T11–T12, T26–T27. |
| PRE-017, source and supplier navigation | The native source price page lists revisions by start date. Revision eligibility and price-list origin are absent from that projection. Standalone publication uses an expected source version. | Filter authoritative history before paging, retain actor/time/edition evidence, and verify replay and stale conflicts on live writes. T26–T27, T32. |
| PRE-001–003, supplier charges, REL cost dependencies | Purchase issue retains price and commercial amount snapshots. AP02 posts receipt, partial acceptance, returns, cancellations and replacements against the native documents. The purchase price API has no calculation view over those events. | Read scoped actual and weighted historical cost, calculate allocated eligible order charges from a frozen envelope, retain explicit missing states, and record a separately confirmed manual cost. T13–T14, T27, T31. |
| Access and compatibility | Purchasing price reads are sensitive. Existing AP02 grants native publication to Purchasing editors as well as owners. Import approval already uses owner authority. The article and supplier use the native views. | Explicit price publishing capability with the existing default roles, owner-only manual costs, and negative module, scope and role tests. Preserve the existing native document and Studio contracts. T27 and T31–T32. |

## Rollout and rollback strategy

Apply additive migrations and the existing deployment grants before starting a PR02 build. Verify the migration ledger and historical source, price, purchase and receipt reads in an isolated upgraded database. The application rollback target is the verified PR01 build against the forward schema. Its existing readers use their original columns. Keep the new revisions on rollback and address schema defects with a forward migration. Production deployment requires separate authorization.

## Native pricing and cost contract

The existing source remains unique per supplier and concrete article, with a separate scoped supplier SKU. Existing price list publication writes native price revisions. Source, supplier and purchase permissions continue to govern links and uses. The comparison considers the latest revision started by the reference date for each source, purchase unit and currency. An expired replacement does not revive its predecessor. It checks supplier and source activity, exact planned amount, current purchase unit eligibility, minimum, multiple, applicable tier and discount. Other currencies are shown separately. The source preference stays an explicit operator choice. The comparison reports the cheapest eligible source independently across the full result set, before applying page limits.

- `GET /api/projects/{projectId}/purchasing/articles/{id}/price-comparison` accepts `quantity`, `currency`, `asOf` and optional `referenceUnitCode`, pagination and the existing destination filter. Without a reference unit the quantity is interpreted in the article base unit. Per-source quotes include the order quantity/unit, total net, reference-unit net, validity, applied tier or discount, list edition and order conditions. Reference-unit prices use half-even rounding to six decimal places for display. Exact twelve-place totals determine ranking. Incompatible, missing or unorderable quotes keep named reasons. Legacy requests keep their general missing-price code for foreign-only sources and gain `otherCurrencies`.
- `GET /api/projects/{projectId}/purchasing/suppliers/{id}/sources/{sourceId}/prices` accepts pagination plus optional currency, unit, reference date and current/historical/future status. State is evaluated per currency and order unit before pagination. A classified row may include its originating price list edition, publication actor and reason. Native revisions are retained when a source is archived. The existing effective-price lookup returns no new quote for an archived source or supplier.
- Standalone price publication uses the existing POST to the source prices path and expected source version. Clients may send a request UUID and reason. The database binds the request to its project, actor, supplier, source and normalized payload under the native project transaction. A repeated identical publish returns the original revision. `PRICE_PUBLICATION_REQUEST_CONFLICT` reports a changed request identity or payload. A stale new publication reports `VERSION_CONFLICT`. Clients without request IDs keep the existing version contract. The two native direct publication routes use the explicit sensitive `purchasing.prices.publish` capability. Its owner/editor defaults preserve AP02's delegated publication. Existing owner-approved imports retain their own lifecycle.
- `GET /api/projects/{projectId}/purchasing/articles/{id}/cost-basis` reads `currency`, `asOf`, and optional `unitCode` and `quantity`. The default unit is the base unit. `lastActual`, `weightedAverage` and `manual` each report available with net and provenance, or unavailable with a reason. Providing a quantity also returns the native preferred and cheapest eligible offer bases, including source, supplier and price revision. The resolver is read-only and evaluates the owning records on each request. Receipt, return, price, source, preference or manual revisions are visible without a cache refresh job.
- `POST /api/projects/{projectId}/purchasing/articles/{id}/cost-basis/manual` requires the existing price-read right and the new sensitive owner-only `purchasing.costs.write`. It accepts `requestId`, `expectedVersion`, `currency`, `unitCode`, `effectiveOn`, `net` and `reason`. A zero value is an explicit cost. A null value retires the manual basis from the specified date. The new table is scoped by project/article and append-only to the app role. Exact replay is idempotent and changed replay or competing stale writes are conflicts. History is paged at `GET .../cost-basis/manual/history` for the requested currency.

Actual cost uses issued, frozen purchase price evidence and committed stock receipts. The latest candidate is the latest retained compatible cohort in the requested currency as of the UTC reporting day. A linked return reduces the original cohort, and a booked replacement restores its original cost and date. The moving average is the sum of exact retained goods values divided by retained base quantities over 365 calendar days, converted to the requested unit. A cohort with incomplete cost evidence makes the corresponding projection unavailable. The moving window accepts up to 5,000 retained events. The latest-cost query resolves independently. These projections do not post inventory or Finance movements.

For an eligible issued stock order, Purchasing validates its frozen goods value and allocates each recorded order charge once in proportion to the native rounded line goods values. Largest remainders assign the final micros with position order as a tie-breaker. Each line's share is divided by its originally ordered base quantity and then converted to the requested unit. Partial receipts do not apply the full order charge to each receipt. The response exposes the per-unit charge and frozen line shares separately from the price. `missing_order_amounts` reports incomplete or mismatched order evidence. Direct fulfillment keeps its own native fee and fulfillment evidence. Warehouse receipts never assume a direct fee. Finance owns book valuation and accounting.

## Data migration and compatibility evidence

`202612180002_purchasing_manual_cost_basis` adds the project-scoped append-only manual cost table. `202612180003_purchasing_price_publication_evidence` adds nullable replay and reason fields to the native price revision. Earlier migrations and their grants remain in the ledger. The original source and price tables remain Purchasing's authority.

The native PostgreSQL upgrade probe seeded PR01, then applied the two PR02 migrations. Both the PR01 rollback API and the PR02 API returned the same eight data reads, including an issued purchase and accepted receipt. It preserved all 181 prior checksums. Snapshot SHA-256 `adaac8795b268ca9ab1f7dc932d8b00c85cc8113a21df98a97299618dd6fbfe8`. Seed in `.runtime/pr02/upgrade/seed.log` · Rollback reads in `.runtime/pr02/upgrade/rollback.log` · Candidate reads in `.runtime/pr02/upgrade/candidate.log`

## Targeted acceptance

| Case | Executed coverage |
| --- | --- |
| T11 | Three distinct suppliers. At 20 pieces only the 38.50 and 41.00 EUR sources are eligible. At 50 the 36.80 EUR tier leads the ranking, and the 38.50 EUR source remains preferred. An unrepresentable fraction has its own status. Comparison provenance retains the edition and native quote. |
| T12 | A 380 EUR carton of ten is 38 EUR per piece. The order retains the carton unit, exact amount and quantity threshold. Other currencies are shown separately, with no conversion or ranking across currencies. |
| T13 | Original current price changes leave the accepted receipt cost fixed. Receipts of 2 at 30 and 3 at 40 produce 36. A full linked return changes the retained basis back to 30 while the original order stays at 40. Partial returns, stocked replacements, no history, exact units and manual zero are exercised. |
| T14 | 61.725000 goods net stays below the 61.725001 free-freight threshold. The applied inbound charge is 7.000009 once. The issued order evidence splits an exact 7.000009 into 2.800004 and 4.200005 under the prescribed allocation. The browser presents the charges separately. |
| T26 | Native list edition import/publish contracts remain intact. Direct publication and manual cost verify exact replay, rejection of a changed request, stale version conflict and concurrent writes. |
| T27 | HTTP Purchasing/module role and project boundary tests, 49 schema-ownership, route and PostgreSQL least-privilege checks. Only the three new cost routes were added to the access matrix. |
| T31 | Eight unchanged historical reads on the PR01 and PR02 applications and preserved checksums for all 181 prior migrations. |
| T32 | PR02 desktop and mobile in Chromium and WebKit. Receipt cost, active quote, currency change, keyboard and manual revision interactions use native APIs. Chromium checks overflow at 320, 390, 760, 761 and 2560 px. |

The focused PostgreSQL suites passed 23 Purchasing comparison and source cases, six price list and source history cases, and 17 native Purchasing receipt and cost cases. Purchasing in `.runtime/pr02/comparison-suite.log` · Price list and history in `.runtime/pr02/purchasing-price-lists.log` · Native receipts and cost in `.runtime/pr02/purchasing-cost-basis.log` · Scope and grants in `.runtime/pr02/access-rls.log`

- AP02 comparison evidence [1440 px](../../../evidence/ap02/purchase-price-comparison-1440.png) and [390 px](../../../evidence/ap02/purchase-price-comparison-390.png), followed by the PR02 workspace [1440 px English light](../../../evidence/erp-pr02/pr02-receipt-and-manual-costs-1440-en-light.png), [390 px German dark](../../../evidence/erp-pr02/pr02-receipt-and-manual-costs-390-de-dark.png) and [320 px German dark](../../../evidence/erp-pr02/pr02-receipt-and-manual-costs-320-de-dark.png). Chromium in `.runtime/pr02-web/pr02-chromium.log` · WebKit in `.runtime/pr02-web/pr02-webkit.log`
- Studio registers the cost panel within the existing article sourcing component for the full view and covers the read-only Quick view. Authoritative manual confirmation stays inside the Purchasing panel and requires its server policy. Pricing provenance and order action controls remain in the native feature.

## Repository gate and disposition

The application source was verified on `9d8f5904`. Tests used Node 24.18 and pnpm 11.19 with the repository's Docker PostgreSQL 17/pgvector and Redis 7.4 services. The three full Vitest shards used separate databases and Redis namespaces. The browser, upgrade and focused tests used their own synthetic fixtures.

| Complete Vitest run | Files | Passed in original run | Skipped | Failed | Original exit |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1/3 | 328 | 3,839 | 11 | 2 | 1 |
| 2/3 | 327 | 3,278 | 27 | 1 | 1 |
| 3/3 | 327 | 2,895 | 2 | 0 | 0 |
| Total | 982 | 10,012 | 40 | 3 | |

Each original failure matched a passing isolated rerun with the original assertions and time limits. Assignment Creatives hit its 30-second limit and a cleanup write conflict for the same case. The MCP busy-project budget check measured 1,016 ms against its 1,000 ms bound. Daily Social Automation hit its 30-second case limit. The complete Assignment Creatives and MCP suites reran with 65 passes. The exact Daily Social case passed in a targeted 14.90-second run. Matching reports confirm **10,015 distinct passing tests**, 40 skips and zero outstanding failures. Raw reports are in `.runtime/pr02/shard{1,2,3}.log` and the corresponding JSON files. Revalidation reports are in `.runtime/pr02/timing-revalidation.log`, `.runtime/pr02/timing-daily-revalidation.log` and `.runtime/pr02/test-coverage.log`.

- The regular Chromium suite passed 119 enabled cases with 410 opt-in cases skipped. Business sidebar acceptance passed 17 cases. The native AP02 browser run passed 15 distinct cases across the original log and the paced supplier and receipt reruns. Initial AP02 attempts hit fixture rate limits and an assertion that counted native scrollbars in the requested viewport width. The repeat kept the regular limits and verified overflow against the actual content width. The final focused PR02 Chromium and WebKit cases passed, including focus after manual-cost confirmation. The Studio registry and coverage checks passed nine cases. See `.runtime/pr02/standard-browser.log`, `.runtime/pr02/sidebar.log` and the focused logs under `.runtime/pr02-web/`.
- Lint, TypeScript, the final production build, fresh OpenAPI/client generation, Compose and the CP07 migration profile passed. The Python framework suite passed 26 tests. Full framework and ERP catalog validation passed with 621 requirements and status entries. The secret pattern scan, dependency inventory and high-severity dependency audit gate also passed. Logs and exit codes are in `.runtime/pr02/`.
- The package's acceptance screenshots are versioned in `docs/evidence/erp-pr02/`. Ignored runtime evidence paths are listed as paths so the reports also validate in fresh checkouts.

```sh
CI=true node --env-file="$PR02_TEST_ENV" node_modules/vitest/vitest.mjs run \
  --shard="$VITEST_SHARD" --reporter=default --reporter=json --outputFile.json="$SHARD_REPORT"
pnpm lint && pnpm typecheck && pnpm build
pnpm test:coolify-compose && pnpm test:migration-profile
ORBIT_ADMINISTRATION=true ORBIT_ACCOUNT=true pnpm test:e2e
E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar
E2E_AP02=1 E2E_PR02_PURCHASING=1 pnpm test:e2e apps/web/tests/pr02-purchasing-costs.spec.ts
```

The local shard profiles in `.runtime/pr02/shard{1,2,3}.env` provide each shard with its own `TEST_*` database URLs and Redis database. Use an independent test configuration per shard because the repository setup gives `.runtime/test.env` precedence over those URLs. For the focused PR02 spec, rerun with `PLAYWRIGHT_BROWSER=webkit` and the same isolated AP02 browser fixture. The upgrade probe uses `scripts/check-pr01-pricing-upgrade.ts` with `PRICING_UPGRADE_INCLUDE_RECEIPT=1` and `PRICING_UPGRADE_MIGRATIONS=202612180002_purchasing_manual_cost_basis,202612180003_purchasing_price_publication_evidence`. Run seed against PR01, apply the PR02 migrations, then verify both applications against the same snapshot.

**Local package status** `READY_FOR_NEXT_PR` on `codex/orbit-erp-pr02`.

**Integration and production status** Local acceptance only. Merge and production rollout remain subject to separate authorization.
