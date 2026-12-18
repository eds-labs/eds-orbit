# PR03 Central Sales price resolution

**Baseline** `e81b6cb4` contains the accepted PR02 implementation. Fetched `origin/main` was `3f4c5766`, an ancestor of that commit. Worktree branch `codex/orbit-erp-pr03`.

**Environment and risk** High risk for commercial price decisions, confidential conditions and additive database migrations. Local verification uses synthetic records, restricted PostgreSQL roles and separate Redis namespaces. The fullstack SaaS profile is primary, with backend API and web frontend rules. The existing Next.js, Fastify and PostgreSQL stack applies.

**Plan** Reproduce the native pricing and snapshot paths. Extend their shared resolver, activate explicitly reviewed revisions atomically, and bind an offer write to the same decision as an order draft. Check historical reads, permission boundaries, browser workflows and the repository gates.

## Baseline and acceptance targets

| Requirement | Baseline and change | Evidence |
| --- | --- | --- |
| PRE-009–012, KUN-033, KUN-035 | Existing project price lists, customer and group assignments, fixed prices and tiers remain the base. The native resolver now follows released list derivations and retains each revision. | `pricing-resolver.ts`, `pricing-store.ts`, `sales-pricing-{drafts.integration,resolver}.test.ts`. T01–T04, T08. |
| PRE-013–014, KUN-034 | Native dated campaigns and individual and quantity conditions gain released matrix evidence and explicitly approved quantity stacking. A deliberate zero remains a selected condition. | `pricing-resolver.ts`, `pricing-publication-store.ts`, `sales-pricing-resolver.test.ts`. T05–T09. |
| PRE-015 | Sales now accepts a scoped Commerce channel reference in applicable native rule values and quotes. `commerceSalesChannels` is the optional module contribution; Commerce currently has no registered source. | `pricing-channel.ts`, `pricing-store.ts`, `sales-price-books.integration.test.ts`. T10, T27. |
| PRE-016, PRE-018 | List references, fixed amounts and native units remain currency-specific. If the source provides a valid, distinct physical base unit, order and offer previews display the net amount per base unit. | `price-quote.ts`, `order-draft-prices.ts`, `order-draft-price-control.tsx`, package conversion in `sales-order-drafts.integration.test.ts` and foreign currency in `sales-pricing-drafts.integration.test.ts`. T02, T10, T15. |
| PRE-017 | Existing draft histories are retained. The append-only publication records the selected revisions, actor, reason, request identity and release version. Later editing a draft leaves the active revision pinned. | `pricing-publication-store.ts`, `sales-pricing-drafts.integration.test.ts`, `pr03-sales-publication.spec.ts`. T22, T26–T27, T32. |
| PRE-023 | The order draft, offer, and pricing quote share the native resolver. Existing price and approval evidence moves through the native document lifecycle. Released values and managed manual overrides keep the existing boundary. | `price-quote.ts`, `offer-prices.ts`, `order-draft-prices.ts`, `sales-offer-lifecycle.integration.test.ts`, native MCP proposal checks. T19, T22, T31, T33. |

Paths in the table are relative to the owning Sales module or its API and browser test directories. Purchasing continues to own supplier terms and costs. Margin policy and set-cost calculations are assigned to PR04.

## Price precedence and calculation

| Decision | Application |
| --- | --- |
| Base price | Customer fixed price → customer list → group fixed price → group list → standard list → standard article price. An exclusive assignment with no applicable list price returns an explicit unresolved status. |
| Within a scope | Exact article and unit selections take precedence. A matching verified channel outranks a neutral rule within the applicable scope. Explicit priority ranks otherwise eligible candidates, and equal-ranked opposing rules return a conflict. An action uses its dated interval. Higher explicit priority wins. Native AP03 treats the campaign marker as a final ranking distinction between a campaign and an otherwise equal ordinary price. Equally ranked competing campaigns conflict. |
| List derivation | A concrete fixed article price in the target list wins. Otherwise the published formula follows the same currency and supported sale unit, using revisions active on the quote date. Signed percentage and fixed adjustments apply with exact arithmetic. The public write and the resolver reject cycles and chains deeper than eight links. |
| Tiers and discounts | The highest reached tier uses inclusive quantity in the rule unit. Select one discount from individual customer, customer group × article group, eligible quantity, or explicit general group conditions in that order. A zero is explicit. Additional quantity discount requires an eligible combinable base and explicit opt-in on the first discount. For example, 100 × 0.90 × 0.95 gives 85.50. |
| Amounts and floor | Check positive and representable amounts and the floor after discounts. A governed manual price requires review, separate approval permission where applicable, and a reason. Gross is available when lawful tax input is present. A valid conversion can additionally project net per physical base unit. |

## Publication, API and access

- `GET /api/projects/{projectId}/sales/pricing/publications` returns the current release and authorized active entry pointers. A Sales pricing editor without approval can see eligible entries without the release version or confidential entry pointers.
- `POST …/sales/pricing/publications/preview` validates the proposed active graph. The request names the expected publication version, the exact draft IDs and versions, each desired active state, and a reason. Submit that preview's fingerprint and a request ID to `POST …/sales/pricing/publications`. Requests replay exactly. Changed, stale and competing requests conflict. The release includes up to 50 explicit selection changes and at most 1,000 active pins per project. Unpublish is an additional authorized release.
- `POST …/sales/pricing/quote` and `…/quote/batch` return the payable amounts and status. An authorized Pricing and Conditions reader also receives exact arithmetic and revision provenance with available validity. Batch requests are bounded. The canonical article, stock position, partner, memberships and optional Commerce channel are resolved in scope. An explicit channel without a matching authority returns `SALES_PRICE_CHANNEL_UNAVAILABLE`; an omitted channel uses neutral pricing.
- `POST …/finance/sales/offers/price-preview` accepts the Sales customer or legacy company with native preview lines, under Sales write access. Review returns a fingerprint bound to the exact price context and line. The price action is shared by the native full and Quick offer editors, including their protected Studio configuration. Unchanged commercial inputs keep saved evidence. Creating or changing a governed line in either native or legacy offer input requires a current decision. A stale fingerprint conflicts inside the save transaction.
- Prices, overrides and reference net amounts remain scoped. Standard Sales readers receive amounts used for the transaction; private provenance stays in the internal snapshot. Public offer, order and invoice snapshots use their existing commercial shape. The versioned machine OpenAPI document remains byte-for-byte unchanged. No resolver response contains a supplier cost or margin.

## Local rollout and rollback

Apply the two additive migrations and the deployment grants before starting a PR03 build. Verify the migration ledger and check a known article, list, order draft and issued purchase on an upgraded test database. Releases use their own immutable header and entry tables. Offers store private evidence in an append-only relation to the scoped offer. Legacy decision evidence remains readable. New v2 order evidence stores confidential context only in its internal snapshot, with a restricted legacy-facing projection. Channel rules are stored in the legacy archived state and activated only by their explicit revision option, so a PR02 reader sees neutral rules.

Preserve all migrations, release records, and historical documents on application rollback. PR02 can read the original records and a PR03-derived draft against the forward schema. The PR03 draft keeps EUR 93.50 and its exact fingerprint on either application. The PR02 projection omits private price scope. If a rollback is needed after activating PR03 rules, pause new governed pricing writes during the rollback because PR02 cannot evaluate active PR03-only definitions. Restore a verified PR03-compatible build or apply a forward fix before resuming those writes. Production deployment requires separate authorization.

## Verification

| Test ID | Executed behavior |
| --- | --- |
| T01–T04 | Native exact fixed prices and assigned list precedence, signed adjustments, CHF same-currency derivation, eight-link limit, rejected self-reference, cycles and equal-ranked conflicts, exclusive miss and a fixed target override. |
| T05–T07 | 75 with premium 5% gives 71.25; a locked base remains 75. Individual 8% or explicit zero overrides the matrix. Explicit quantity stacking gives 85.50. Fixed adjustments use the authorized unit and currency. |
| T08–T10 | Quantity thresholds include exactly 10; 9.999999 stays below the tier. Date boundaries and competing actions preserve native scope. The scoped synthetic channel returns GBP 78.00 while neutral and other-channel requests return GBP 80.00. Unknown and sibling channel references are rejected. |
| T15, T19 | Gross is unknown when tax basis is absent. Explicit 19% on GBP 78.00 gives GBP 92.82. The manual carton preview shows EUR 10.00 net per piece at EUR 100.00 per carton of ten. Floor and approved manual price cases retain the exact rules. |
| T22, T33 | The new offer pins EUR 85.00, replays its exact request, rejects a stale fresh request and preserves its amount through a text-only revision, order and delivery invoice. The browser checks that a current quote becomes EUR 93.50 while the saved offer remains EUR 85.00. A text-only carton revision retains its ten-piece factor and approved 5% discount. Explicit book repricing after the catalog changed to twelve pieces retains the current twelve-piece factor and replaces the old discount. |
| T26–T27 | Release, replay, conflicts, concurrency, scoped references and permission denial on real PostgreSQL. The access matrix adds exactly the four route operations introduced by PR03 and preserves every prior result. |
| T31 | PR02 seeded historical data before migration. PR02 and PR03 each read the same eight unchanged records after migrating, including a frozen Sales order draft and an accepted Purchasing receipt. All 183 previously applied migration checksums were preserved. Snapshot SHA-256 `d9c8607294c7ce0253f7cc6cd4049c518d4662664d398b0461273484d770cfe7`. The two readers also verified the fixed value and fingerprint of a newly seeded PR03 draft. |
| T32 | The publication dialog tests exact selection, refreshed state, focus restoration and navigation by keyboard. Tested Chromium and WebKit across desktop and phone widths, in English light and German dark. |

Browser evidence [1440 px English light](../../../evidence/erp-pr03/pr03-review-1440-en-light.png), [390 px German dark](../../../evidence/erp-pr03/pr03-published-390-de-dark.png) and [320 px German dark](../../../evidence/erp-pr03/pr03-published-320-de-dark.png). Frontend review fixed a WebKit clipping issue in the native price-list selector and a focus race after publication. The focused real database suites include the AP03 and AP08 pricing and document regressions. The baseline separately passed 14 historic fixture checks.

## Verification commands and evidence

The application source is pinned by `357c0fd6`, with the final publication keyboard check in `87497d86`. Local checks use Node 24.18.0, pnpm 11.19.0, PostgreSQL 17/pgvector and Redis 7.4. The full Vitest shards run on separate named test databases and Redis databases.

```sh
CI=true node --env-file=.runtime/local.env --env-file="$PR03_SHARD_ENV" \
  node_modules/vitest/vitest.mjs run --shard="$VITEST_SHARD" \
  --reporter=default --reporter=json --outputFile.json="$SHARD_REPORT"
pnpm db:generate && pnpm lint && pnpm typecheck && pnpm build
pnpm test:coolify-compose && pnpm test:migration-profile
ORBIT_ADMINISTRATION=true ORBIT_ACCOUNT=true pnpm test:e2e
E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar
E2E_PR03_PRICING=1 E2E_PR01_PRICING=1 pnpm test:e2e \
  apps/web/tests/pr03-sales-publication.spec.ts \
  apps/web/tests/pr01-pricing-drafts.spec.ts apps/web/tests/pr01-customer-pricing.spec.ts
```

The targeted new PostgreSQL and frontend checks passed 38 cases. The final offer conversion and discount replacement checks passed seven cases. Schema ownership, installation and the RLS matrix passed 49 cases. The access matrix passed seven cases with four new operations and identical original outcomes. Logs are `.runtime/pr03/native-focused.log`, `.runtime/pr03/offer-conversion-and-replace.log`, `.runtime/pr03/activation-and-rls-final.log` and `.runtime/pr03/access-matrix-update.log`.

The upgrade probe uses `scripts/check-pr01-pricing-upgrade.ts` with `PRICING_UPGRADE_INCLUDE_RECEIPT=1` and `PRICING_UPGRADE_MIGRATIONS=202612180004_sales_pricing_publications,202612180005_sales_price_decision_evidence`. Run seed against PR02, apply the PR03 migrations, then verify both applications against the same snapshot. The additional post-release draft reader evidence is in `.runtime/pr03/upgrade-v2-rollback.log`.

Python framework tests passed 26 cases. Framework and catalog validation passed with 621 requirements and 598 original source rows. The secret pattern scan and dependency inventory passed. The high-severity dependency audit exited successfully with six low and 13 moderate findings. No dependency version changed in this package.


The production build, TypeScript, lint and source guards passed on the final application source. Compose, the CP07 migration profile and all 17 sidebar browser cases passed. The native AP08 pricing run passed its three functional scenarios, including 100 → 85 → 80, 9.999999 → 80, 10 → 65, the saved USD 650 carton and the separately displayed USD 70 net per piece at the new quote. Its separate visual capture was skipped in this functional run. Logs are `.runtime/pr03/build-verified.log`, `.runtime/pr03/sidebar-and-compose.log` and `.runtime/pr03/ap08-native-browser.log`.

The isolated verification build initially stopped before lint because Prisma Client had not been generated. The complete repeat included Prisma generation. The first sidebar test setup required a Git root in the isolated build copy for its worktree database script. The completed run used an initialized local Git root in that copy.

The standard browser suite passed all 119 enabled cases on the final application source. The 411 opt-in cases were skipped in that run. Two PR01 pricing regressions passed in Chromium. The PR03 browser scenario passed in Chromium and WebKit with keyboard form submission and the validated publish action focused. The earlier WebKit check did not reach the submit button with a plain Tab. The verified repeat submits from the reason field with Enter and checks resulting focus in both browsers. Logs are `.runtime/pr03/standard-browser-verified.log`, `.runtime/pr03/chromium-verified.log`, `.runtime/pr03/keyboard-chromium.log` and `.runtime/pr03/keyboard-webkit.log`.

| Complete Vitest run | Files | Passed in original run | Skipped | Failed | Original exit |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1/3 | 328 | 3,848 | 11 | 2 | 1 |
| 2/3 | 328 | 3,280 | 27 | 0 | 0 |
| 3/3 | 327 | 2,899 | 2 | 0 | 0 |
| Total | 983 | 10,027 | 40 | 2 | |

The first run started before the two offer review corrections were complete. Its cached implementation omitted the preserved manual source from a text-only offer revision and returned `discountChanged: false` when applying the book price after a manual discount. Both actual values matched the earlier source. A fresh Vitest process ran the same assertions on the committed code and all seven cases in those suites passed. Comparing the complete run and the recheck gives **10,029 passing test cases** across 983 files, with 40 skipped cases and zero remaining failures. EOP36 Sales operations passed 28 cases and the Webmail module passed 119 cases within the full gate. Original reports and exits are under `.runtime/pr03/shard{1,2,3}`. The targeted recheck and reconciliation are `.runtime/pr03/offer-recheck.json` and `.runtime/pr03/test-coverage.log`.

Fresh processes also reran both halves of the affected Sales, Finance, customer shipping and returns test block. The run covered the final application source in 91 files. Both halves exited 0 with 600 passing cases and six skips. The two original failures match passing assertions in this repeat. Reports and exits are under `.runtime/pr03/commerce-backend-recheck{1,2}`. The aggregate reconciliation is `.runtime/pr03/test-coverage-final.log`.

**Local package status** `READY_FOR_NEXT_PR` on `codex/orbit-erp-pr03`.

**Integration and production status** The latest fetched `origin/main` is the documented baseline ancestor. The accepted package is on the local worktree branch. Main integration and production rollout follow separate authorization. A production Commerce channel source remains a Commerce integration dependency.
