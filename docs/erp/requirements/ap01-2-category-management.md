# AP01.2 Category management and primary category

## Scope

The starting point is `3c9606721995f68d9d004252a099a29e6e5dff14` on `origin/main`, with AP00 at `46daf863` and the AP01.1 identity and unit changes. The local implementation branch is `codex/orbit-erp-ap01-2`. AP01.2 extends the category portion of [slice B](implementation-plan.md#b-internal-category-manufacturer-brand-and-classification). The catalog retains all 598 IDs and their original priorities and package assignments. AP01 retains its 148 IDs. Manufacturer and brand management remains a later slice of that work.

Inventory owns the category tree, article master and scoped membership. Each article keeps one identity and its existing stock positions regardless of how many categories reference it. A category classifies and navigates products. A primary category is an optional preference within the assigned set. A merchandise group is an independent commercial classification, an attribute is a typed property, and a tag is a flexible label. Category membership changes have no stock or channel publication side effects. [Data model](data-model.md) · [Module ownership](module-ownership.md)

## Data rules and migration

**Category identity and numbers.** The [schema](../../../packages/db/prisma/schema.prisma) retains category and article UUIDs and the category's workspace, project, name, parent and sort order. The [migration](../../../packages/db/prisma/migrations/202612020002_inventory_category_management/migration.sql) adds `categoryNumber`, `active`, `version`, `createdAt` and `updatedAt`. The previous schema had neither a number nor timestamps. Backfill assigns `CAT-000001` onward independently within each project in `sortOrder, id` order and records the migration timestamp. All existing categories start active at version 1. Old category inserts which omit the new number receive an automatic number.

An explicit number contains 1–32 ASCII letters, digits, dots, underscores or hyphens and starts with a letter or digit. The API trims and uppercases input. PostgreSQL enforces the canonical format and one occurrence of each number per project. New automatic allocation uses the first free positive `CAT-` suffix, padded to at least six digits, while holding the existing project transaction lock. A number edit can release a suffix for future allocation. Independent projects can use the same visible number. The Finance ledger sequence serves dated postings and is outside this Inventory contract. The local allocation lives with the existing category schema. [Input schema](../../../apps/api/src/modules/inventory/article-schemas.ts) · [Category service](../../../apps/api/src/modules/inventory/categories.ts)

**Hierarchy and status.** Parent and membership foreign keys carry workspace and project, and forced row-level security continues to apply. Database and service checks reject self-parenting and cycles. Hierarchy and new-membership writes use the AP01.1 project-scoped advisory lock and `READ COMMITTED` visibility. The recursive queries have no fixed business depth. Siblings sort by explicit order, name and UUID, with sort values bounded to 0–10000. Tree indentation is bounded for readability. Article list selection and subtree counts use distinct article IDs before pagination. Search and stock-location filters still apply to the authorized list and its counts. [Article list query](../../../apps/api/src/modules/inventory/article-list.ts)

Each category retains its own `active` value. Effective activity requires the category and its ancestors to be active. A deactivated ancestor blocks new links and primary promotions throughout that branch. It preserves all existing links, each descendant's own flag, any existing primary designation and article state. The tree can show inactive branches, and the article form marks inactive assignments and warns when the current primary is inactive. Parent reactivation applies the existing descendant flags. A category referenced by memberships or child categories is protected against deletion. Article and project ownership cascades continue to work. Category archival uses deactivation.

**Primary assignment.** `InventoryArticleCategory.isPrimary` starts false for every existing link. A partial unique index on project and article allows at most one true value. Marking an existing membership is the single source of truth. The same article PATCH transaction validates the final membership set, changes assignments and applies, replaces or clears the primary. An omitted `primaryCategoryId` preserves the old primary if it is still assigned. Explicit null clears it, and deleting the primary link clears the designation in the same transaction. The database role can update only `isPrimary` on the junction. [Assignment service](../../../apps/api/src/modules/inventory/article-categories.ts) · [Database grants](../../../scripts/db-deploy.ts)

## API and workspace

| Contract | Behavior |
| --- | --- |
| `GET …/inventory/articles` | Returns the existing list with the category tree, scoped counts, each category's number and own/effective status, and the article row's sortable `primaryCategoryName`. |
| `POST …/inventory/categories` | Creates a root category or child, with an explicit or automatic number and an optional activity flag. |
| `PATCH …/inventory/categories/:id` | Updates name, number, parent, order or activity. The current UI submits the category version. The route also accepts legacy PATCH calls without a version. |
| `POST …/inventory/categories/:id/duplicate` | Copies the selected category to a chosen parent and position with an editable name and activity flag. The copy is shallow and receives a new UUID and a new automatically allocated number. Existing descendants, assignments, primary designations and any later channel mappings stay with their original records. |
| `GET …/inventory/categories/:id/impact` | Lists affected descendants and up to 100 affected articles in deterministic order. Total articles, assignments and primary designations report the full scope. The workspace shows the preview and requires confirmation before deactivation or an edit that would make an active subtree ineffective. |
| `GET/PATCH …/inventory/articles/:id` | Uses the existing article version and optional `primaryCategoryId`. Both detail views, drag-and-drop and its keyboard equivalent use the same permission gate and assignment rules. |

Moves preserve the category UUID, descendants and every article/primary reference. The existing Inventory read/write and license gates protect all routes. Conflicting versions, invalid category scope or membership, and inactive targets are rejected by the server. [Route contracts](../../../apps/api/src/modules/inventory/routes.ts) · [Internal OpenAPI](../../../packages/schemas/openapi.json) · [Article service](../../../apps/api/src/modules/inventory/articles.ts)

The existing workspace keeps the global sidebar, category pane, configurable list, tabbed quick details and full editor with local navigation. [Category navigation](../../../apps/web/src/modules/inventory/category-navigation.tsx) supports searching by number or name, collapsible branches, counts, inactive visibility and row actions. The [category dialog](../../../apps/web/src/modules/inventory/setup-dialogs.tsx) covers editing, moving, copying and lifecycle impact. [Quick and full article fields](../../../apps/web/src/modules/inventory/article-details.tsx) share the [versioned draft](../../../apps/web/src/modules/inventory/article-drafts.ts) and link assigned categories back to the tree. Primary category can be added as a personal list column.

Dragging a single article row onto an active category adds one link and preserves its other assignments and primary designation. Selecting **Assign to category** opens the [keyboard-operable assignment dialog](../../../apps/web/src/modules/inventory/category-assignment-dialog.tsx) for the same operation. The list reports success, an already existing assignment or a rejected save. Explicit removal is available in article editing. [Inventory workspace](../../../apps/web/src/modules/inventory/inventory.tsx)

## Evidence by requirement

The [status register](implementation-status.json) records the current assessment for each layer. All eleven rows below are now verified across the four layers. The baseline column lists the previous states in database, backend, frontend and tests order.

| ID | Database and API evidence | Frontend and acceptance coverage | Baseline layer states |
| --- | --- | --- | --- |
| ART-009 | Existing composite membership key, scope and transaction retained. Recursive filter counts distinct article IDs. | Multi-assignment, additive drag and keyboard saves, retained links after category changes, and deduplicated list results. Existing AP00 and AP01.1 Inventory integration coverage is retained. | verified, verified, verified, verified |
| ART-010 | Optional flag on the membership, partial unique index and atomic PATCH. Migration starts all historical links without an inferred primary. | Select, switch or clear the primary from shared details, retain an inactive primary and offer a personal list column. Migration, competing API writes and browser saves cover the common paths. | missing, missing, missing, missing |
| KAT-001 | Stable scoped UUID survives the backfill and moves. A duplicate receives a new UUID. | Creating, selecting and moving a category uses its ID while showing its name and number. | verified, verified, implemented, verified |
| KAT-002 | Canonical project-unique number, deterministic backfill and automatic allocation. | Category number can be entered, edited and searched. Scoped uniqueness and duplicate validation are exercised in the migration and API suites. | missing, missing, missing, missing |
| KAT-003 | Category PATCH validates and updates the category name with an optimistic version. Names are display labels and may repeat. | Category name can be created, updated and displayed in the tree. Localization is a separate requirement. | verified, verified, implemented, verified |
| KAT-004 | Composite parent key, serialized cycle checks and versioned reparenting. | Create under a parent and move under a chosen parent while retaining the same node. | verified, verified, verified, verified |
| KAT-005 | Database cycle checks and recursive counts use unbounded ancestry. The isolated migration fixture includes a 40-level tree. | The existing expandable tree renders descendants and supports recursive selection. Verification is bounded by the exercised depth and data volume. | implemented, implemented, implemented, partial |
| KAT-006 | Bounded stored sort order and deterministic tie-breaks in the category read. | Category dialog exposes sibling sort order. The tree uses sort order, localized name and UUID. | verified, verified, implemented, verified |
| KAT-007 | Own/effective activity, protected memberships, reactivation and scoped impact preview. | Deactivation impact, inactive visibility, inherited state and retained inactive primary in article editing. | missing, missing, missing, missing |
| KAT-029 | Serialized move keeps IDs and associations. Shallow duplicate creates a separate category in the same project. | Move and duplicate actions provide target and order, with copy-specific naming and activity. | partial, partial, partial, partial |
| KAT-030 | Existing junction and PATCH prevent duplicate, foreign or blocked new links and preserve primary. | A row can be dragged onto the tree or assigned through the dialog, with feedback and conflict handling. The current table selects one article at a time. | implemented, implemented, missing, missing |

KAT-031 remains partial across the four layers. The distinct ownership boundary is in place for categories. Separate merchandise groups (ART-008, STD-003), labels (ART-019), typed defaults and mandatory fields (KAT-013, KAT-014), rules for inheritance and competing category defaults (KAT-024), and channel mappings (KAT-025, KAT-026) remain open. Effective activity is an availability rule for assignment. Future external identifiers belong to the relevant platform and connection. Future defaults and required fields need explicit precedence across multiple memberships. Category-specific scope and authorization evidence supplements ARC-001, ARC-003 and ARC-009 without changing their project-wide assessments.

## Executed preflight and local verification

The aggregate [category preflight](../../../scripts/inventory-category-preflight.sql) ran against the AP01.1 production schema in a repeatable, read-only snapshot that required complete visibility. On December 2, 2026 it found one category, one article and one assignment. The only sort value was 0. Counts for duplicate or orphan assignments, invalid parents, cross-project references, unrooted categories and proposed numbering conflicts were all zero. The category-number column was absent. The snapshot bounds this evidence to the observed state.

```sh
# Use an authorized read-only connection with visibility into the release scope.
psql -X -v ON_ERROR_STOP=1 -f scripts/inventory-category-preflight.sql

# Use the local worktree test database and the repository-pinned Node runtime.
node scripts/test-db-for-worktree.ts
node --import tsx scripts/test-inventory-category-migration.ts
node --import tsx scripts/test-inventory-migration.ts
```

The [historical category rehearsal](../../../scripts/test-inventory-category-migration.ts) passed on an isolated local database created from the AP01.1 schema. It observed preserved category and article UUIDs, links, sort values and stock positions. It checked the number backfill and reuse rules, legacy inserts, isolated project namespaces, duplicate and primary uniqueness, inactive descendant behavior, deletion restrictions and owner-scope cascades. It created a 40-level tree and verified that simultaneous raw parent changes could not commit a cycle.

The [AP01.1 historical regression](../../../scripts/test-inventory-migration.ts) also passed. It compares AP01.1 history at the correct migration boundary and then advances the local fixture to AP01.2 before reapplying the current grants. This preserves the original inventory identity, quantity and stock history assertions with the current schema contract.

The focused [category HTTP suite](../../../apps/api/tests/inventory-categories.integration.test.ts) passed 7 cases. It covers scoped number allocations and edits, stable ordering, deep recursive counts, moves and shallow copies, archival impact, primary races and removals, primary-name sorting and the current Inventory entitlement. The [access matrix](../../../apps/api/tests/access-matrix.integration.test.ts) and [RLS matrix](../../../apps/api/tests/rls-matrix.integration.test.ts) passed 28 cases together. The combined AP00, AP01.1 and AP01.2 Vitest regression passed 175 cases in 17 files. Lint, typecheck and the optimized build passed.

Both new [category browser scenarios](../../../apps/web/tests/inventory-categories.spec.ts) passed on the optimized Chromium build. They exercised creation, rename after a version conflict, move, shallow copy, deep tree search, equal-sort sibling display, deactivation impact with a named article, native drag, the 390 px assignment dialog, both primary editors and the personal column. The seven prior Chromium Inventory cases also passed. Prisma validation, the Compose guard and the 26 Python tests passed. The full Framework Check passed, including both the scaffold and operations checks with zero warnings and errors.

Catalog validation passed with 598 requirements, 598 original source rows and 598 status entries. The Excel export preview returned zero additions, zero updates and no divergent status. A fresh isolated reimport matched the JSON values of both documents. The reconstructed status JSON was byte-for-byte identical. The archived workbook was retained.

```sh
python3 scripts/erp-requirements/cli.py validate
python3 scripts/erp-requirements/cli.py report
python3 scripts/erp-requirements/cli.py export .runtime/ap012/Orbit_ERP_AP01.2_Anforderungskatalog.xlsx
python3 scripts/erp-requirements/cli.py import .runtime/ap012/Orbit_ERP_AP01.2_Anforderungskatalog.xlsx
```

## AP01 progress

AP01 now has 14 fully verified requirements out of 148, up from 5 before this slice. This table counts the 148 requirements independently in each layer.

| Layer | Missing | Partial | Implemented | Verified | Not applicable |
| --- | ---: | ---: | ---: | ---: | ---: |
| Database | 120 | 13 | 0 | 15 | 0 |
| Backend | 120 | 11 | 0 | 17 | 0 |
| Frontend | 125 | 6 | 1 | 16 | 0 |
| Tests | 123 | 8 | 0 | 17 | 0 |

The [generated progress report](audit/ap01-2-progress.md) covers the entire 598-item catalog.

## Production release and recovery

AP01.1 at `3c960672` has an observed successful production deployment and migration. Broader authenticated AP01.1 production acceptance stays separate. AP01.2 builds and migrations in this work used local test databases. Production use of AP01.2 requires the approved rollout below.

1. Repeat the read-only preflight against the intended production scope close to rollout. Investigate any invalid historic sort order, unrooted category or reference anomaly before attempting the change.
2. Take and validate a fresh backup and rehearse a restore against representative data. Check the duration of the table locks while backfilling numbers and validating the index and foreign key. Migration `202612020002_inventory_category_management` acquires exclusive locks on the category and membership tables with a 10-second lock acquisition timeout. The locks remain held for the transaction.
3. Reconcile production compatibility and obtain explicit approval for the new schema input hash `8d68cd13e2a5f1358ce2fee5b99b6521f271f18f5aedce1fc54c15b79e51efa9`. Follow the [Coolify deployment procedure](../../deployment/COOLIFY.md). Apply the migration and grants before the new application. Check the expected PostgreSQL migration checksum, readiness, scoped counts, UUIDs, assignments and category-number uniqueness. Exercise the authorized category and article flows after the rollout.
4. For a binary rollback, retain the additive schema and grants first. Legacy writes can still insert a category without an explicit number and retain an existing archived link. New inactive links and cyclic moves remain rejected by the database. Review writes and rehearse recovery before considering a database reversal.

The next agreed category-adjacent increment is manufacturer and brand management, starting with distinct maker and supplier roles, brand ownership and scoped party references. The [AP01 plan](implementation-plan.md#b-internal-category-manufacturer-brand-and-classification) records these boundaries.
