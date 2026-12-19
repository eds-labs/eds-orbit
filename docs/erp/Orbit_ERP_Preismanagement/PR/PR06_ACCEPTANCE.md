# PR06 Studio, pricing access and ERP acceptance

**Baseline** `7ffad7cb` is the accepted PR05 commit and includes PR01–PR04. The scoped worktree branch is `codex/orbit-erp-pr06`. The fetched main tip `a75f765b` adds SEO changes after the shared AP08 baseline `3f4c5766`. The pricing package stays on its verified PR05 lineage.

**Risk and environment** High for project roles, price data access, and approving commercial revisions. The primary profile is fullstack SaaS with backend API and web frontend rules. Local PostgreSQL and Redis contain synthetic fixtures. The existing Next.js, Fastify and PostgreSQL stack and the feature workflow apply. There is no new database migration or production dependency.

## Baseline and acceptance targets

| Area and catalog IDs | Before PR06 | PR06 implementation and acceptance target |
| --- | --- | --- |
| Article workspace, PRE-004–009, PRE-017, UX-006, CF-018 | The native full-article price surface and central editor already shared Sales and Purchasing services. Studio article layouts had no pricing widgets and Quick had no pricing tab. | Register six native pricing sections for full and Quick layouts. Check the actual module and role before rendering or requesting prices. Edit an eligible fixed price with the same revision and editor contract as the full page. Use native draft guards for record, layout and profile transitions. T27–T28, T32. |
| Article table, PRE-001–008, PRE-009, CF-018, UX-015 | Studio stored personal and profile-backed table layouts. Article search did not project native prices. | Add optional scoped sale, purchase and calculation columns. Use the existing page and bounded native batches with a business day and currency. Show stored zero and a missing value distinctly. Resolve a configured native list without silently falling back when missing or archived. T27, T29, T32. |
| Approvals and agents, SAL-021, UX-015, PRE-009, PRE-017, PRE-023 | The gateway and native ActionRequest already served sales documents. Approved batch pricing was available from the UI. | Add consent-scoped read tools and one narrowly typed pricing proposal in the existing registry. Approval signs the exact native revision and diff. Recheck the grant and commercial state at execution and return one native receipt on repeat. T26–T27, T30. |
| Commerce, PRE-015, PRE-016, PRE-023 | The native resolver had an optional Commerce channel authority and a neutral price context. The catalog marks Commerce as planned. | Add a project-key-authorized v1 list and quote contract with explicit list and channel grants. Test a synthetic channel through the real native quote endpoint. Record pricing changes in the internal event transaction with content-free scoped references. T10, T22, T26–T27. |
| Order and purchase preservation, PRE-017, PRE-023, BEZ-005 | Native document snapshots already pin the chosen price and package conversion. | Recheck the order chain using a reviewed offer and a supplier quantity tier. Publish new prices and prove the issued purchase and offer-derived delivery invoices still use their stored decisions. Compare PR05 and PR06 readers against the same populated schema and migration ledger. T22, T31, T33. |

## Operating the pricing surfaces

Choose the role and module that own the task. An owner can configure Studio layouts and assign profiles through existing Studio controls. Native permission checks still apply when a layout, widget or link is visible. A price editor can prepare permitted revisions. Publication and policy overrides use the native Sales approval permission and any further commercial guard. The Quick editor handles an eligible simple fixed-price revision. Lists, tiers, conditions, bulk review and complex calculations remain accessible through the native full editors.

| Operation | Effective access |
| --- | --- |
| Sales lists, fixed prices, tiers, retail and minimum VK | Active and entitled Sales, Sales price-reading role. Prepare, publish, and execute use their distinct Sales permissions. |
| Purchasing prices, supplier terms and comparison | Active and entitled Purchasing and the corresponding source-price read or write permission. Purchasing publication and order approvals still use their native separate permissions. |
| Sales conditions and discount groups | The private Sales conditions permissions. Separate customer and article group relations retain their owning scope. |
| Costs and margins | The Sales calculation owner role and the relevant Purchasing access when using Purchasing inputs. Missing comparable or accepted data remains unavailable. |
| Bulk, CSV and override | The approved scope of the existing Sales or Purchasing pricing workflow. Export checks the relevant read permission. Preparation and approval do not grant publication. |
| Agent | Explicit OAuth consent and an authorized project. Read and proposal scopes are distinct. Orbit processes a pricing proposal only with current authorized owner approval. |
| Commerce | The separate owner-issued v1 delivery key. The response is limited to the anonymous Sales result and applicable visible revisions. |

The full/Quick Studio registration and permission behavior are described in [Orbit Studio](../../../ORBIT_STUDIO.md#article-pricing-in-full-and-quick-layouts). See [Sales MCP](../../../SALES_MCP.md#erp-pricing-tools) for the action and consent contract and [API v1](../../../API_V1.md#erp-commerce-pricing) for key creation and delivery responses.

The Article table projects prices for the authorized page, up to 100 articles.
The comparison control orders and filters that loaded page only. The article
query owns global order, counts and pagination. The table adapter has no CSV
export. Native pricing exports continue to apply their own permission checks.
The [table catalog](../../requirements/orbit-studio-04-table-catalog.md#pr06-article-pricing-columns)
lists the stable column IDs and the saved pricing context. Calculation cost
uses the confirmed manual basis, with dated BOM component cost for a set.
Gross profit and margin use the effective net sale price. Contribution stays
unavailable where variable costs are missing.

Commerce has no installed channel authority on this branch. The versioned handoff runs against standard and explicitly granted lists. The scoped channel fixture verifies resolution and rejection. There is no storefront push. The native tax contract governs gross amounts. Without a configured tax reference or entered authorized tax rate, gross remains unknown. Historical cost depends on accepted source events. The table does not manufacture purchase history or a Finance valuation.

## Local verification

| Gate | Reproducible evidence |
| --- | --- |
| Commerce and original v1/Sales APIs | `vitest run apps/api/tests/sales-commerce-pricing.integration.test.ts apps/api/tests/sales-price-books.integration.test.ts apps/api/tests/api-keys.integration.test.ts apps/api/tests/api-v1-frame.integration.test.ts` passed 31 cases. A granted fixture channel returns 80.00 while the default is 100.00. The selected list returns 75.00. Unknown, ungranted and foreign identities, revoked keys, missing entitlement and disabled Sales are checked. The rollback and replay test verifies committed, project-scoped event count. |
| OpenAPI | `ORBIT_CONFIG_FILE=.runtime/local.env pnpm api:generate` adds two v1 operations and one private Quick-price route. The Inventory article response accepts additive pricing context and values. The previous v1 paths are identical. |
| Access matrix | The updated real PostgreSQL matrix adds three operations and leaves the role results for all 1,756 previous operations intact. |
| Upgrade and rollback | `PRICING_UPGRADE_INCLUDE_RECEIPT=1 PRICING_UPGRADE_MIGRATIONS=""` with `scripts/check-pr01-pricing-upgrade.ts`. After the normal deployment grant check, PR05 and PR06 each returned eight identical native reads, including a frozen Sales order and an issued purchase with an accepted receipt. All 189 migration checksums were preserved. Snapshot SHA-256 `e963cc4ab227991547496aef7c0b966248ee3c00dfd3812e88aed9fcd4c1b4bb`. Logs are `.runtime/pr06/upgrade-{seed,migrate,legacy,current}.log`. |

The application and repository gates were started on `3e791a07`. Local tools
are Node 24.18.0, pnpm 11.19.0, PostgreSQL 17/pgvector and Redis. Logs are
under `.runtime/pr06`.

| Focused area | Executed evidence |
| --- | --- |
| T27–T29, article table | 33 tests passed in the Sales calculation, Studio tables and profiles, table registry and web article layout suites. PostgreSQL cases cover role isolation, bounded results, zero versus absent, tied context and disabled Purchasing. Chromium verifies keyboard reordering, saved list context, page comparison, native totals, clearing an archived list and widths 1440, 390 and 320. |
| T27–T28, T32, Studio/Quick | 14 focused Studio and component tests and five Sales calculation API cases passed. Chromium and WebKit verify no pre-tab pricing request, shared dirty-state navigation, stale revision refusal, fixed-price retry, full-view quote synchronization and actual Puck widgets. |
| T26–T27, T30, MCP | 120 tests in seven suites verify the gateway, tool discovery, OAuth consent, bounded result redaction, revocation and active project/module rights, proposal replay, exact owner approval, stale rejection and native receipt. The three dedicated pricing protocol cases passed after refining the fixture that distinguishes role denial from invalid input. |
| T22, T33, buyer and supplier | `vitest run apps/api/tests/sales-operations.integration.test.ts` passed all 28 cases. The synthetic purchased pack uses the supplier's 5.000000 quantity tier. Revision 2 updates the purchase source to 7.00. The issued purchase retains the previous lines and its accepted receipt adds ten pieces to the stock used by the offer-derived order. A priced €100.00 carton offer retains its native version and amounts through order, partial delivery, and two invoices while the current quote becomes €109.00. The saved ten-piece carton factor survives a catalog change to twenty pieces. |
| Framework and dependency checks | Framework, 26 Python tests, repository secret scan and catalog validation passed. The catalog retains 621 requirements and all 598 original source rows. The dependency inventory and high-severity audit completed without a high finding. The audit reports six low and 13 moderate findings. PR06 leaves the lockfile unchanged. |

The final PR06 browser runs completed both scenarios in Chromium and WebKit.
The table also verifies the German archive status at 390 × 844. Quick and
full editing cover a stale version, exact retry, keyboard interaction, and
the light and dark layouts at 1440 × 900, 390 × 844 and 320 × 844.
Screenshots use synthetic fixtures.
[Quick at 1440](../../../evidence/erp-pr06/pr06-quick-prices-1440.png),
[Quick at 390](../../../evidence/erp-pr06/pr06-quick-prices-390.png),
[Quick at 320](../../../evidence/erp-pr06/pr06-quick-prices-320.png),
[table comparison](../../../evidence/erp-pr06/pr06-table-price-comparison.png),
[table at 390](../../../evidence/erp-pr06/pr06-table-prices-390.png) and
[table at 320](../../../evidence/erp-pr06/pr06-table-prices-320.png).

The standard Chromium run passed all 119 enabled cases, with 421 opt-in
cases skipped for that command. Native AP08 pricing passed three cases
with its separate visual comparison skipped. The full sidebar repeat passed
17 cases. Studio profiles passed four cases, including profile and draft
transitions and the 36-cycle soak. The flag-off run passed nine cases.
The initial sidebar and AP08 runs shared a local port and Playwright's
output directory. Both checks passed after starting each fixture and its
browser run in sequence. The first profile run found that reference templates
copied unavailable price columns. Portable Inventory templates now retain
Inventory columns, while the actual project and member control optional
pricing columns. The profile browser run and focused profile suite verify
the correction. The final compatible-view fixture passed all 12 PR01–PR05
browser pricing cases in Chromium and all 12 in WebKit. It runs with the
original article navigation. Those fixtures now use the effective validity
of the native standard list, page explicitly when matching a variant list
and check horizontal overflow against the content viewport.

Run the shared checks with the isolated runtime, Node 24.18.0 and pnpm 11.19.0.

```sh
export NODE_OPTIONS=--max-old-space-size=6144
pnpm lint
pnpm typecheck
pnpm build
pnpm test:coolify-compose
node --env-file=.runtime/local.env --env-file="$STUDIO_TEST_ENV" \
  --import tsx scripts/test-marketing-profile-migration.ts
ORBIT_CONFIG_FILE=.runtime/local.env pnpm api:generate
CI=true node --env-file=.runtime/local.env --env-file="$PRICING_SHARD_ENV" \
  node_modules/vitest/vitest.mjs run --shard="$VITEST_SHARD" \
  --reporter=default --reporter=json --outputFile.json="$SHARD_REPORT"
ORBIT_ADMINISTRATION=true ORBIT_ACCOUNT=true pnpm test:e2e
E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar
E2E_STUDIO=profiles E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar
E2E_STUDIO=off E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar
E2E_PR06_PRICING=1 PLAYWRIGHT_BROWSER=chromium pnpm test:e2e \
  apps/web/tests/pr06-article-price-table.spec.ts \
  apps/web/tests/pr06-pricing-studio.spec.ts
```

The complete Vitest gate uses shards `1/3`, `2/3` and `3/3` with separate
PostgreSQL and Redis databases. Run Chromium and WebKit with the same
synthetic Studio-enabled app and owner fixture. The retained pricing cases
run in a distinct fixture with native article navigation and the relevant
PR01–PR05 flags. The relevant browser logs are
`.runtime/pr06/pr06-evidence-{chromium,webkit}.log`,
`.runtime/pr06/legacy-verified-{chromium,webkit}.log`,
`.runtime/pr06/standard-browser.log`, `.runtime/pr06/sidebar-repeat.log`,
`.runtime/pr06/studio-profile-repeat.log` and `.runtime/pr06/studio-off-browser.log`.

The retained PR01–PR05 scenarios map to the common matrix as follows.

| IDs | Regression files and checked behavior |
| --- | --- |
| T01–T10 | `sales-price-books.integration.test.ts`, `sales-pricing-drafts.integration.test.ts` and `sales-pricing-resolver.test.ts`. Fixed and derived prices, date ranges, exclusive assignments, eligible discount matrices and quantity tiers, conflicts, explicit zero and channel scope. |
| T11–T14 | `purchasing-price-lists.integration.test.ts`, `purchasing.integration.test.ts`, Purchase cost-basis and condition tests, and `pr02-purchasing-costs.spec.ts`. Preferred and cheapest source are distinct, currency and unit conversions stay explicit, accepted costs remain separate from list prices, and one order-level charge applies. |
| T15–T21 | `sales-article-calculation.integration.test.ts`, `sales-pricing-resolver.test.ts`, `sales-trade-sets.integration.test.ts` and PR04 browser cases. Explicit tax context, target margin and markup, zero and missing inputs, floor policy, variant inheritance and dated set costs. |
| T22–T26 | `sales-operations.integration.test.ts`, `sales-price-books.integration.test.ts`, `sales-cost-proposals.integration.test.ts` and PR05 browser cases. Frozen price decisions, stale bulk review, CSV roundtrip and authorization, exact-once cost proposals and retries. |

## Rollout and rollback

1. Review the project Sales, Inventory and Purchasing roles and effective module licenses against the verified permissions. Keep the existing Studio placement and activation controls.
2. Run the existing migration and role-grant check in the target environment before changing the build. PR06 expects the PR05 schema and introduces no migration.
3. Enable Studio features and assign layouts as needed. Verify member-specific access in article pricing, table, Quick and native Sales or Purchasing editors.
4. Review whether users need each MCP pricing consent scope. Review pending price proposals and their expected revisions in the Orbit action inbox before executing any approved change.
5. Enable versioned API v1 only where needed. Grant the dedicated read scope to a narrow set of server integrations. Confirm the standard list and explicit list choices, caller scope, dated conflict handling, and committed event behavior. Channel integrations require a Commerce-owned source.
6. If rolling back, pause pricing proposals, revoke keys carrying the new scope and restore a compatible Studio publication where a customized profile uses new components, and return to the verified PR05 application. Keep applied price revisions and stored documents. A PR05 process can read the preserved schema and does not rely on new Studio widgets or v1 operations. Native pricing workflows remain available through their PR05 surfaces.

Main integration and production deployment require their own authorization.

## Complete repository result

The three Vitest runs covered 990 distinct files on the PR06 candidate.
The final application source is pinned by `58383bd8`. The two follow-up
commits align portable test profiles, browser fixtures and the document-chain
test with the native contracts. Lint, TypeScript, source boundaries and the
production build passed again on the final source. The populated upgrade read
also passed again, preserving the same eight results and ledger checksum set.

| Vitest shard | Files | Initially passed | Skipped | Initially failed | Initial exit |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1/3 | 330 | 3,862 | 11 | 0 | 0 |
| 2/3 | 330 | 3,288 | 27 | 0 | 0 |
| 3/3 | 330 | 2,920 | 2 | 1 | 1 |
| Total | 990 | 10,070 | 40 | 1 | |

The failed assertion matched the portable Inventory profile issue found in the
profile browser gate. A fresh process on the corrected source passed all 30
cases in the five affected Studio files. The exact assertion was matched
against that repeat. The complete result is **10,071 passing tests across
990 files**, 40 skips and zero unresolved failures. It includes all 28
EOP36 and 119 Webmail module cases. The final purchasing receipt addition
also passed the entire 28-case EOP36 suite in a fresh process. Original shard
reports and exits, the profile and document repeats, and the reconciliation
are preserved in `.runtime/pr06/shard{1,2,3}.*`,
`.runtime/pr06/studio-profile-final.json`,
`.runtime/pr06/document-chain-final.json` and
`.runtime/pr06/vitest-summary.log`.

Final build logs are `.runtime/pr06/lint-typecheck-final.log` and
`.runtime/pr06/build-final-repeat.log`. Compose, migration and access
evidence is recorded in `.runtime/pr06/compose-migration-sidebar.log`,
`.runtime/pr06/sidebar-repeat.log` and
`.runtime/pr06/access-matrix-update.log`. The final upgrade read is in
`.runtime/pr06/upgrade-final-current.log`.

**Local package status** `READY_FOR_NEXT_PR`. PR06 has local functional,
permission, compatibility and browser acceptance.

**Integration and production status** The latest fetched main revision is
`a75f765b`. The accepted source and evidence are in the local
`codex/orbit-erp-pr06` branch. Integration and deployment require separate
authorization. Commerce-owned channel configuration and store delivery remain
external integration dependencies.
