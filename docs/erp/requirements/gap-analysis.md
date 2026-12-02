# AP00 ERP gap analysis

## Scope and baseline

Reviewed 2026-12-02 in the initially clean worktree for branch codex/orbit-erp-ap00. The reviewed source was the exact origin/main commit **b8697c3d6f5227238d6fcf7cb00436eebfc78856**. Subsequent local changes consist of AP00 documentation and review status. The browser build regenerated apps/web/next-env.d.ts locally and that generated change was discarded. Repository and runtime claims below refer to the reviewed revision and the local synthetic fixture. No production data was consulted or changed.

The [catalog](requirements.json) contains 598 distinct IDs. Comparison with the archived workbook and original import found 0 additions and 0 removals. Each requirement from AP01 through AP07 was considered. AP00 itself has zero direct assignments. Catalog titles, priority, module keys, package assignments, original workbook and schema are intact. The four per-ID evidence registers contain the complete ID set. [Status JSON](implementation-status.json) remains authoritative for current implementation status.

| Evidence register | Requirement IDs and layers |
| --- | --- |
| [Inventory catalog](audit/ap00/inventory-catalog.md) | ART, ARTX, KAT, MER, HER, MED, REL |
| [Parties, sourcing and price](audit/ap00/partners-pricing.md) | KUN, LIE, BEZ, PRE |
| [Stock, logistics and reporting](audit/ap00/stock-logistics.md) | BST, LOG, AST, VSA, VSR, VSD, VER, LAG |
| [Shared capabilities and further modules](audit/ap00/shared-platform.md) | EC, PRO, CMP, CF, UX, ARC, STD |

[Module ownership](module-ownership.md) distinguishes observed sources, accepted ADRs and recommendations. [Persistence and migration](data-model.md) records proposed extensions and risks. [AP01 plan](implementation-plan.md) names its exact 148 IDs and execution dependencies. The [generated status report](audit/ap00/progress.md) is a snapshot of the status JSON at this audit.

## How to read the evidence

Each row names the observed feature and its residual gap, identifies candidate persistence categories and points to a source profile with scoped models and migrations, guarded endpoints, editor surfaces and tests. Dependencies are audit observations or recommendations, with catalog IDs or named capabilities. They are not new catalog dependency edges. Related functionality in other modules is listed for reuse and only raises a status if it satisfies the tested requirement in this scope.

The four status dimensions describe database, backend, frontend and tests separately. Missing means inspected owners and adjacent implementations supplied no matching capability. Partial means an identified path or executed test covers a subset. Implemented means the current code path or matching test is established by inspection. Verified is assigned only where a passed execution establishes the matching property at the quoted scope. Not reviewed means incomplete evidence or assessment, and blocked identifies a concrete prerequisite where used. A test failure is recorded as such in the run ledger. A narrowly passing subcase does not establish a broader feature or outside provider behavior.

## Article data flow traced first

1. The shell's module contributions select the Inventory routes /p/:projectId/inventory and /p/:projectId/inventory/articles/:articleId. InventoryView and InventoryArticleView share the authorized item API; both call useInventoryArticleDraft and render ArticleMasterFields. useRecordTransition handles unsaved changes and moves between the list and the dedicated page. [Web registration](../../../apps/web/src/modules/inventory/manifest.tsx) · [Detail page](../../../apps/web/src/modules/inventory/article-view.tsx) · [Draft hook](../../../apps/web/src/modules/inventory/article-drafts.ts)
2. The browser reads the list, category facets and detail plus position data. POST article writes a UUID-backed master with optional explicit location. PATCH article sends a strict versioned name/EAN/category subset. HTTP inModule resolves project membership and permissions, checks Inventory activation/entitlement, parses DTOs and enters a scoped transaction. Foreign records and stale versions have separate handling. [Routes](../../../apps/api/src/modules/inventory/routes.ts) · [HTTP guard](../../../apps/api/src/modules/inventory/http.ts) · [Schemas](../../../apps/api/src/modules/inventory/article-schemas.ts)
3. InventoryArticle owns ID, project/workspace, name, SKU, unit, EAN and version. InventoryArticleCategory uses scoped composite FKs. FinanceStockItem remains a distinct position ID; the composite FK binds SKU and unit to the master. A name edit copies a legacy label. Stock writes use their own transaction and movement identity with reconciliation after ambiguous responses. [Article service](../../../apps/api/src/modules/inventory/articles.ts) · [Stock service](../../../apps/api/src/modules/inventory/service.ts) · [Inventory migration](../../../packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql)
4. The migration rehearsal started with duplicate SKUs and preserved position IDs and financial/logistics references. The API tests reproduced leading-zero EAN, version conflict, recursive distinct counts, preferences and role isolation. A master SKU index is non-unique; the unique constraint is SKU plus location on positions. A single optional text EAN with digit/length checks exists. Product policies for GTIN check digit, alternate identifiers and manufacturer-scoped MPN remain open.

## Agreed article UI

| Principle | Observed in source | Executed evidence |
| --- | --- | --- |
| Global sidebar, then category tree, then article list | Shell plus InventoryView/RecordWorkspace; CategoryNavigation in the adjacent context rail. Mobile uses category chooser. | Inventory list viewport and appearance case exercised the populated German route at 320, 390, 759, 760, 761, 1440, 2560 CSS px. |
| Individual columns, EAN, order and width | Shared table controls and server ProjectListPreference authenticated by user/project/list. Column choices include EAN; server validates width, visibility, order and sort. | Inventory API preference case and populated list Chromium case established persisted/reloaded settings. |
| Lower quick view with tabs and editable fields | ArticleDetails provides Overview, Master data, Stock, Booking and Categories. Supported master edits are name, EAN and category assignments. | Chromium reproduced field changes, tab selection, save failure, focus and draft retention. Prices, procurement, attributes and documents are gaps (UX-019). |
| Full article view with local navigation | ArticlePage uses the context slot for Article sections. General, Stock & logistics and Categories have current contracts. Price, Purchasing, Media & texts and Sales channels have no equivalent full section. | Shared-draft full page case passed. The direct link case includes an injected read error, scope checks and desktop/mobile layout. See the run ledger for its actual execution. |
| Shared validation and saving, address errors | Both layouts use the same draft hook and versioned PATCH. Booking is independent and scoped to the original position. | Passed shared draft/save/return case, concurrent-edit/browser retry and ambiguous booking cases. Direct-read extra coverage is separately recorded below. |
| Module boundaries and permissions | UI checks access and availability. API checks membership, target module and role. Category and article records are project-scoped. | Inventory API role/isolation and RLS/activation suites passed. Browser checks use internal-mode isolated fixtures. Licensed-mode behavior is supported by existing targeted unit cases. |

Primary UI code is [InventoryView](../../../apps/web/src/modules/inventory/inventory.tsx), [ArticleDetails](../../../apps/web/src/modules/inventory/article-details.tsx), and the [localized record primitives](../../../apps/web/src/platform/ui/record-workspace.tsx). Prior implementation evidence is context. [Inventory workspace validation](../../evidence/INVENTORY_ARTICLE_WORKSPACE_VALIDATION.md)

## Execution

Both test database and browser fixture used local synthetic data. The worktree database script applied the reviewed source migrations and least-privilege grants only to its isolated local database. The Inventory historical migration test created and cleaned a separate scratch database. The Chromium shell ran locally with the repository's synthetic API fixture, external writes disabled and no worker.

### Repository suites executed in AP00

Ran three targeted Vitest batches with the pinned Node version, isolated worktree database and Redis namespace. Each named case in this table completed successfully. Test names relevant to individual requirements appear in the evidence registers.

| Suite | Passed | Relevant assertions |
| --- | ---: | --- |
| [inventory-articles.integration.test.ts](../../../apps/api/tests/inventory-articles.integration.test.ts) | 6 | Stored leading-zero GTIN and version conflicts, scoped category recursion/counts, sort and personal settings, exactly-once movement, role and module access. |
| [connections.integration.test.ts](../../../apps/api/tests/connections.integration.test.ts) | 11 | No secret in system connection responses, grant scope through RLS, secret rotation and revocation. |
| [customer-shipping.integration.test.ts](../../../apps/api/tests/customer-shipping.integration.test.ts) | 11 | Synthetic shop replay and reservation, fixture label recovery, tracking order, returns, scope and release revocation, standalone history. |
| [finance-master-data.integration.test.ts](../../../apps/api/tests/finance-master-data.integration.test.ts) | 18 | Currency locking, rounding, same-workspace cost-center reference and referenced-row archive/delete restrictions. |
| [finance-reports.integration.test.ts](../../../apps/api/tests/finance-reports.integration.test.ts) | 12 | Open items, credits, voids, finance aggregation, scope-aware Work/Knowledge and Matomo/Finance reconciliation. |
| [module-activation.integration.test.ts](../../../apps/api/tests/module-activation.integration.test.ts) | 8 | Project module defaults, membership, permission, dependency and preservation of records. |
| [module-enforcement.integration.test.ts](../../../apps/api/tests/module-enforcement.integration.test.ts) | 6 | Entitlement enforced across server entry points, no activation switch bypass or nonmember disclosure. |
| [module-licensing.unit.test.ts](../../../apps/api/tests/module-licensing.unit.test.ts) | 11 | Missing license, organization deactivation, no implicit dependency entitlement, job revocation and explicit recovery. |
| [module-roles.integration.test.ts](../../../apps/api/tests/module-roles.integration.test.ts) | 12 | Role denial and elevation scope, exclusion from exports/dashboard and revocation when membership changes. |
| [rls-matrix.integration.test.ts](../../../apps/api/tests/rls-matrix.integration.test.ts) | 19 | All tables classified, FORCE RLS, no foreign tenant reads/writes, append-only audit and scoped FK rules. |
| [sales-operations.integration.test.ts](../../../apps/api/tests/sales-operations.integration.test.ts) | 16 | EUR/USD B2B/B2C snapshots, reservations under contention, idempotent invoices/credits, project isolation, independent Sales/CRM/Inventory and fresh cross-module roles. |
| [work-routes.integration.test.ts](../../../apps/api/tests/work-routes.integration.test.ts) | 11 | CRM CSV company/contact readback, duplicate conflict and replay, versioned external document release and Work authorization. |
| [queue-dispatch.integration.test.ts](../../../apps/worker/tests/queue-dispatch.integration.test.ts) | 1 | Scoped local worker dispatch handles a missing resource without continuing the job. |
| [catalog.test.ts](../../../packages/module-contracts/src/catalog.test.ts) | 6 | Planned modules uninstalled, independent service Sales, validated optional dependencies and sidebar mapping. |
| **Total** | **148** | **14 files, no failed or skipped cases** |

The [historical Inventory migration rehearsal](../../../scripts/test-inventory-migration.ts) also passed. It verified that duplicate legacy SKUs remained separate, old inserts still worked and stock balances, stock/movement IDs and Sales/Logistics references were preserved. The migration script reported forced scoped reads. This is a separate executable check, outside the Vitest count.

### Browser results

Ran existing Inventory specs against the local synthetic fixture, first under next dev and then using pnpm build and next start. Chromium production build results were **5 passed**.

| Case | Development | Production build |
| --- | --- | --- |
| Full article and quick detail share a draft; return restores the original row | Passed | Passed |
| Direct link, foreign record denial, injected read error/retry and German detail layout | Failed waiting for the temporary-error message. The page had rendered the article. The retry and viewport assertions after that point did not execute in this run. [Failing assertion](../../../apps/web/tests/inventory-article-detail.spec.ts#L248) | Passed, including error/retry and width checks |
| Persisted article editing, failed save and concurrent change handling | Passed | Passed |
| Ambiguous stock booking stays bound to original position across row/tab changes | Passed | Passed |
| Populated German list at the mobile boundary and in both appearances | Passed | Passed |

The development-only discrepancy has no established root cause. The optimized run is the verified behavior for the tested build. Other browsers, physical devices, the Sales and customer shipping browser specs, and live carriers/marketplaces were not exercised in AP00. Source and prior release reports can identify those cases, while the verified scope uses the current runs above.

Verification commands included node scripts/test-db-for-worktree.ts, node --import tsx scripts/test-inventory-migration.ts, Vitest run with the listed files and a local runtime env, pnpm build, and the two Inventory specs with E2E_INVENTORY=1 and the local fixture. No new product tests were written. The full monorepo suite was outside this focused run.

### Catalog and repository checks

Ran the existing ERP CLI validate, report and export commands. Validation accepted 598 requirements, 598 archived source rows and 598 implementation status records. Reimport of the AP00 Excel export reported 0 additions and 0 updates. All 26 Python tests, lint, typecheck, build, and the full Framework Check passed. The audit rows match the exact catalog ID set, each AP01 ID is allocated once, and the original Excel, catalog, schema, module map and work-package definitions match Git byte for byte.

## Progress and limitations

**Review coverage** — 598/598 named requirements and 2392/2392 layers assessed, with 0 unreviewed and 0 blocked layers.

**Implementation record** — 101 layer assignments are implemented or verified. The partial count covers exact subsets, including where related capabilities still lack an Inventory binding.

**Executed verification** — 38 verified layer assignments belong to 16 requirements. 3 requirements meet the catalog's fully verified rule (verified or not applicable on every layer, and at least one verified layer).

| Layer | `verified` | `implemented` | `partial` | `missing` | `not_applicable` | `not_reviewed` | `blocked` | `deferred` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Database | 9 | 26 | 124 | 439 | 0 | 0 | 0 | 0 |
| Backend / API | 10 | 20 | 114 | 454 | 0 | 0 | 0 | 0 |
| Frontend | 5 | 16 | 103 | 471 | 3 | 0 | 0 | 0 |
| Tests | 14 | 1 | 106 | 477 | 0 | 0 | 0 | 0 |

This is a repository and synthetic behavior audit. Live data distribution, commercial license assignment, carrier/marketplace integration and operational readiness were outside its evidence scope. For any explicitly open or incomplete layer, the per-ID record supplies the remaining question. Absence of a module does not make its requirements inapplicable. AP01 should begin with the identity and category decisions and reversible extension sequence in the plan.
