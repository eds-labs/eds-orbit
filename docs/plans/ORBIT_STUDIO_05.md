# Orbit Studio 05 · Quick edit workspaces

AP05 starts from [AP04 production commit 53432b5](https://github.com/eds-labs/eds-orbit/commit/53432b5f7b5d6457a9a13865c55483d3ef7338f3). The [GitHub Acceptance run](https://github.com/eds-labs/eds-orbit/actions/runs/48399387346) passed all four jobs before implementation began.

## AP05.1 · Workspace and navigation

The Inventory article directory already combines a category tree, an AP04 table and an inline article workspace. That directory owns selection and sends category, search, sort and pagination parameters to the existing list API. The article detail page and inline editor share the native Inventory binding. CRM provides a second existing list with an inline partner workspace and an independently authorized record API. The AP04 table preferences service is specific to table definitions and their revisions.

`MasterDetailWorkspace` adds a resizable lower pane around these existing list and detail surfaces. The list continues to supply the selected record, and the workspace owns the split controls and their presentation state. Desktop uses independently scrollable regions. Narrow screens stack the list and details. The workspace keeps mounted content through collapse, expansion and maximization. The divider supports pointer dragging and Arrow, Home and End keys. The header exposes controls for collapse and maximize, and opening validation feedback can reveal a collapsed pane.

Height, collapsed state and the optional last tab ID are stored on the current device under the user, organization, project and view key. The workspace validates the height and tab ID before restoring them and renders usable defaults when storage is disabled. Selection and CRM and ERP field values stay in the owning workspace. Maximization applies to the current session.

## AP05.2 · Studio registration

The existing Puck surface edits `inventory.article.quick` and `crm.partner.quick` through the same scope, validated schema-2 layout, optimistic revision, audited publication and restore endpoints as AP03. Studio discovers the registered views even if the earlier pilot, advanced and table flags are disabled. The delivered German and English tab layouts are used as the standard fallback. Protected domain actions remain part of the original workspace. The Inventory layout supports the existing field and component condition model, groups and the responsive grid.

Inventory exposes 20 existing field IDs and 15 eligible complex components. Five can stage values in the shared draft (classification, categories, attributes, identifiers, and units). Ten are read-only in the quick editor. Content, bundle editing, relations and safety stay in the native full workflow. Stock booking remains a protected, independently confirmed action. The existing stock position table can resolve its AP04 layout in either Inventory surface. The [coverage matrix](../erp/requirements/orbit-studio-05-coverage.json) records the disposition of all AP03 components.

The delivered Inventory tabs are Master data, Commercial data, Stock, Variants and Media. The commercial tab uses existing eligibility and licensed supplier data. Article-level prices, margins and historical event feeds are omitted because AP05 does not add a separately approved projection. Media and documents use the existing authorized reads. File mutations, variant configuration and inventory movements remain in the native domain workflow.

CRM is the second reference because its AP04 partner list already has its own authorizations, selected record and detail API. The quick summary, addresses and contacts use the existing authorized response. The quick Studio view is read-only. The ordinary CRM tabs and full editor keep their current write contracts.

`ORBIT_STUDIO_QUICK_EDIT` defaults to false. With the flag disabled the native panes remain available. Running the flag independently does not activate the AP03 full detail or AP04 tables. There are no new packages, database schema changes, migrations or routes.

## AP05.3 · Domain integration

Inventory keeps one in-memory article draft scoped to user, organization, project and article. The quick and full editors bind to the existing native model. Save uses its sparse versioned patch and the existing category and attribute validation. The quick layout is pure presentation. A successful write refreshes the matching list and record projections in place. If the record leaves the filtered result, the workspace keeps the selected record with an explanation.

List selection, category, filters, submitted search, pagination, saved table views and shell navigation pass through the existing transition guard when they change the working context. The same record may carry its shared draft to and from full detail. Switching tabs, collapsing, resizing, changing columns, and opening an eligible same-context layout editor do not write article data. Variant inheritance and stock inputs keep their own controls and confirmation. A save failure retains the originating record and displays the owning error.

Studio and native layouts use the same permission checks before presenting fields, components and actions. The project-scoped record and layout APIs authorize each request. The list continues to query its restrictive native projection. Quick content reads stay on existing domain paths. A missing or hidden invalid input opens a reachable tab or an authorized native section. Neither stable field references nor a published layout lets a viewer write an article.

## Local acceptance

Use the repository's local API configuration and a migrated isolated worktree database. All records created by the acceptance harness are synthetic. The commands below run the browser against the isolated fixture. Set `E2E_STUDIO_PRODUCTION=1` after building the web app to measure the production bundle.

```sh
export ORBIT_CONFIG_FILE=/path/to/EDS-Orbit/.runtime/local.env
node --env-file="$ORBIT_CONFIG_FILE" --import tsx scripts/test-db-for-worktree.ts
E2E_STUDIO=quick pnpm test:e2e:sidebar
E2E_STUDIO=quick-only pnpm test:e2e:sidebar
E2E_STUDIO=off pnpm test:e2e:sidebar
```

1. In Inventory → Articles, select an authorized test article. Use the separator with mouse and keyboard, collapse the panel, maximize it, restore the split and reload.
2. Change a field in Master data. Switch tabs and collapse the pane. Open the full article and return. Confirm the value is still staged. Choose a different article and exercise cancel, discard and save and continue.
3. In Stock, confirm the AP04 stock table layout is used if AP04 is enabled. Open a protected native workflow to inspect its separate save or confirmation.
4. Choose Edit layout from the lower pane. Inspect the Studio view key, modify a tab, preview, publish and return. Check that the list and full layout revisions stay unchanged. Restore an older layout and then the standard layout.
5. In CRM → Business partners, select a test partner. Switch between the quick summary, addresses and contacts. Check the existing native and full editors separately.
6. Repeat in narrow and wide layouts, as a viewer and with the flag disabled. Capture only synthetic records.

## Implementation files

| Area | Sources |
| --- | --- |
| Split, focus and presentation preferences | [MasterDetailWorkspace](../../apps/web/src/platform/ui/master-detail-workspace.tsx), [preferences](../../apps/web/src/platform/ui/workspace-preferences.ts), [record-workspace primitives](../../apps/web/src/platform/ui/record-workspace.tsx) |
| View registry and activation | [Inventory quick view](../../packages/studio/src/inventory-quick.ts), [CRM quick view](../../packages/studio/src/crm-quick.ts), [API composition root](../../apps/api/src/modules/registry.ts), [configuration schema](../../packages/config/src/index.ts) |
| Domain integration | [Inventory list and selection](../../apps/web/src/modules/inventory/inventory.tsx), [article editor](../../apps/web/src/modules/inventory/article-details.tsx), [full article route](../../apps/web/src/modules/inventory/article-view.tsx), [CRM quick view](../../apps/web/src/modules/crm/partner-quick-studio.tsx) |
| Acceptance | [Studio API](../../apps/api/tests/orbit-studio.integration.test.ts), [access matrix](../../apps/api/tests/access-matrix.integration.test.ts), [Chromium scenarios](../../apps/web/tests/orbit-studio-quick.spec.ts), [draft transitions](../../apps/web/tests/orbit-studio-quick-transitions.spec.ts) |

Inventory continues to use the native Orbit `ConfigurableTable`, shared Studio table runtime and Puck 0.24.2. The canonical and VM102 Compose files expose the new flag using the same default-off configuration. The installed Prisma schema and the existing 138 migration checksums match the AP04 baseline.

## Browser and performance evidence

Chromium ran against the locally built production app, seeded with synthetic Inventory and CRM records. The seven AP05 cases cover independently versioned publication, moving a registered field between tabs, resize, collapse and maximize, explicit save and discard, returning with an open draft, late responses, a version conflict and permission revocation. After revocation the server rejected the stale form's explicit save with HTTP 403 and the article retained the persisted value. A separate capture checked keyboard resizing with the category tree open. The quick-only and flags-off profiles verified independent activation. The on, advanced, full and tables profiles passed the AP01–AP04 browser regression.

One local run of the production build reached the initial list response in about 1.10 s and rendered the first selected article's input in 244 ms after the selection began. A stock tab rendered in 95 ms on first open and 86 ms on a warm switch. The larger fixture held 26 stock positions. Ten warm Stock tab switches had a median of 99 ms, and ten keyboard size changes had a median of 18 ms. That run observed one GET of the selected article and zero business writes before reload. Chromium's coarse heap counter reported 33.1 MB at both ends of that short run. The timings include browser automation and assertions. A long-session memory soak is still open.

The local AP04 and AP05 catch-all client reference manifests point to 1,220,577 and 1,226,487 gzip JavaScript bytes respectively, an increase of 5,910 bytes. The shell's five root chunks total 132,033 gzip bytes in both builds. The Puck editor remains loaded on demand. These are build comparisons, and browser network transfer also depends on cache state.

The AP04 list contract still performs server-side filtering and pagination. The quick workspace loads an article only after selection and the unselected tab bodies mount as needed. The article data API remains the same. A fresh run of the [AP04 benchmark](ORBIT_STUDIO_04.md#performance-evidence) on AP05 used disposable local databases with 100, 1,000, 10,000 and 50,000 synthetic articles. At 50,000 rows the median service timing was 238 ms for the first page, 664 ms for filtered and sorted search, and 213 ms for a paginated quality projection. The filtered search had a median of 617 ms in the recorded AP04 run on the same query. Each scenario returned 25 rows at about 26 KB. The three Prisma operation counts stayed at 11, 11 and 15 across all sizes. The AP05 service benchmark ran while unrelated test shards were completing. Use the browser results above for the quick-pane measurements.

Screenshots, the complete file list and raw timings are under `.runtime/studio05-evidence/` in this worktree. The Chromium suite intentionally skips cases for feature profiles that are inactive in that run.

## Final verification

- The complete Vitest run collected 827 files and 9,102 cases. It passed 9,093 cases with zero failures and nine default skips. The skips cover seven optional n8n cases and two opt-in Inventory benchmarks. Eight shards used independent migrated PostgreSQL databases and Redis databases. Matomo, MCP proposals and the agent runner ran separately in the same complete sweep. The log records all 11 successful exits. The two opt-in Inventory benchmarks subsequently ran in a separate pass. Both passed, with 13 passing cases across their suites.
- Vitest ran against application and suite inputs at `a503be0ad722b2828bd53ac09ab5151600a432a7`. The final AP05.3 commit adds this report and the permission-revocation Chromium case. The production code and collected Vitest inputs are identical between the two commits.
- Seven Chromium profiles passed 23 applicable Studio cases on the local production build. The separate business sidebar and navigation acceptance passed 17 cases. The synthetic screenshot run also checked the category tree and keyboard divider. The Studio API suite and role matrix passed as part of the full run. Earlier browser dry runs exposed test selector and readiness issues, which were corrected in the checked-in acceptance tests.
- Lint, TypeScript, the production build, framework validation, 26 Python framework tests, the ERP catalog with 598 requirements, canonical and VM102 Compose validation and the isolated CP07 migration smoke passed. Prisma was generated ahead of the suites. The worktree's temporary Python cache was removed before the framework recheck.

## AP06 follow-up

Model centrally managed profiles, precedence and sharing separately from this device preference. Preserve the three independently versioned Inventory layout keys. Carry forward module-owned permissions and stored revision validation. Move pane preferences across devices only once the shared profile contract defines ownership and precedence.
