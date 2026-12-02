# AP01.4 Item groups, tags and article classification

## Baseline and classification model

AP01.4 builds on AP01.3 at `1a04091a` on branch `codex/orbit-erp-ap01-4`. The December 2, 2026 production observation was AP01.2 at `56cb94a6`. The catalog retains its 598 requirement IDs, with 148 in AP01. [AP01 plan](implementation-plan.md#b-internal-category-manufacturer-brand-and-classification)

| Classification | Purpose | Data and ownership |
| --- | --- | --- |
| Category | Browse the internal hierarchy and organize the assortment. | Inventory owns category records and article memberships. An article can have multiple category memberships and one primary membership. |
| Item group | Assign a commercial dimension to an article. | Inventory owns a flat catalog with an optional single reference from each article. |
| Tag | Mark an article with a flexible internal label. | Inventory owns article-tag assignments in the project-scoped `inventory.article` domain. Each article can have multiple tags. |
| Attribute | Capture a typed technical property. | Typed definitions, validation and values are a separate AP01 slice. |

Categories and existing category data retain their current roles. The classification controls update the existing article UUID. Stock positions, movements, manufacturer and brand references, category membership and primary category remain independently managed. [Prisma model](../../../packages/db/prisma/schema.prisma) · [Article service](../../../apps/api/src/modules/inventory/articles.ts)

## Item groups and tag namespaces

`InventoryItemGroup` has a stable UUID, a project-local group number, name, optional description, active state, sort order, version and creation/update timestamps. Assignments use the UUID, so changing the number or name preserves all links. An omitted number takes the first free WG number in the current project, beginning at `WG-000001`. The trigger uses the existing Inventory project transaction lock and accounts for explicit reservations. The API trims and uppercases explicit numbers before checking their format and uniqueness. Archived groups keep their numbers and incoming links. One group can classify many articles. Existing articles start with an empty group reference. [Migration](../../../packages/db/prisma/migrations/202612020004_inventory_classification/migration.sql) · [Directory service](../../../apps/api/src/modules/inventory/classification.ts)

`ErpTag` owns the tag UUID, domain, name, palette color, optional description, active state, version and timestamps. The API and database trim and collapse ASCII whitespace in tag names. Name uniqueness is case-insensitive within each project and domain. Search uses the same whitespace normalization and case-insensitive matching. `InventoryArticleTag` is a typed join table with a unique article/tag pair and composite project and workspace references. Its tag reference includes the domain and requires `inventory.article`. Renaming, recoloring and deactivating a tag preserves its assignments. Inactive existing links stay visible and may be removed. Creating new links to inactive groups or tags is rejected. The available lifecycle operations are activation and deactivation. Archive counts include all retained article assignments. [Migration](../../../packages/db/prisma/migrations/202612020004_inventory_classification/migration.sql) · [Shared tag contract](../../../packages/module-contracts/src/erp-classification.ts) · [Article classification service](../../../apps/api/src/modules/inventory/article-classification.ts)

The existing Support settings own ticket tags in `ProjectModule.settings`. CMS owns editorial categories and tags in `CmsTaxonomyTerm`. They have separate membership, editing and visibility rules. Future CRM and Purchasing extensions can reuse the ERP name and palette contract and tag vocabulary with separate domains and typed customer or supplier assignment tables. Each domain needs its own owner-approved permission and RLS policy, with names and records scoped to that domain. Inventory exposes only `inventory.article`. The browser sends the requested classification changes through Inventory's existing membership, project activation, module entitlement and edit permission checks. ERP tags have classification semantics. They leave article availability and sales eligibility to their owning rules. [Support settings](../../../apps/api/src/modules/support/settings.ts) · [CMS taxonomy](../../../packages/db/prisma/schema.prisma) · [Inventory permissions](../../../apps/api/src/modules/inventory/permissions.ts) · [Module ownership](module-ownership.md)

## API, filters and workspace

These routes are relative to `/api/projects/:projectId/inventory`.

| Inventory endpoint | Contract |
| --- | --- |
| `/item-groups` and `/article-tags` | Searchable, paginated lists with all, active or inactive status. Create records and read or patch a detail using its UUID. A PATCH supplies the last known version. |
| `/item-group-list-preference` and `/article-tag-list-preference` | User- and project-scoped column visibility, order, width and sort preferences. |
| `/articles` and `/articles/:id` | Read the current item group and tags. Article create and versioned PATCH accept `itemGroupId` and `tagIds`. Explicit null clears the item group. An empty array clears tags. Omitted values keep their current assignments on PATCH. |

The article list combines `itemGroupId` or `withoutItemGroup` with its existing category, location, manufacturer, brand and search filters. It combines comma-separated `tagIds` using AND. When `withoutTags` is true, the result contains articles with zero assigned tags. Opposing filters for the same dimension are rejected. Shared deep links normalize valid UUIDs to lowercase. Article classification updates share one transaction and version with the article draft. The write path checks current references and records audited changes. The SQL applies all filters to unique articles before stable ordering and pagination. Article sorting by tags uses the lowest normalized tag name on each article. Group and tag directories count linked articles and open the same paged article list and article details. [Routes](../../../apps/api/src/modules/inventory/classification-routes.ts) · [Request contracts](../../../apps/api/src/modules/inventory/classification-schemas.ts) · [Article list](../../../apps/api/src/modules/inventory/article-list.ts)

Inventory adds two flat directories for groups and article tags. Their tables support personal preferences, status filtering and article counts. Group rows expose number, name, description, linked article count, status and last change. The tag directory supports color preview. Article quick and full details share searchable classification controls, removable text-labeled color chips and the existing draft and save path. People with write access can create missing groups or tags while keeping their article edits in memory. The existing category tree remains the navigation hierarchy. Personal article columns can include group number, group name and tags. [Directory UI](../../../apps/web/src/modules/inventory/classification-workspace.tsx) · [Classification controls](../../../apps/web/src/modules/inventory/classification-fields.tsx) · [Article draft](../../../apps/web/src/modules/inventory/article-drafts.ts) · [Article list preferences](../../../apps/web/src/modules/inventory/article-list-preference.ts)

## Commercial use and AP05 dependencies

Inventory is the authority for the current commercial group. A future module that needs it can request a scoped projection using the article UUID and receive a workspace/project-bound group UUID, number and name. The API already exposes the group on the authorized Inventory read paths. Sales, Pricing, Representatives, Finance and BI must define the permissions and data owners for any downstream consumption. A commercial report about today's assortment can use the current article assignment.

Historical reporting and commission settlement need a separate contract at the point when the Sales, Finance or Representatives record becomes effective. Store a nullable group UUID in project scope alongside the recorded group number and label when those details must remain readable after renaming. Store the applicable rule or rate version with the commercial result where needed. A historical document without a capture from its source remains unclassified for that history. The current article group is suitable only for reporting explicitly grouped by present-day assignment. AP01.4 preserves existing commercial documents and does not infer a past assignment. [Sales and Finance ownership](module-ownership.md)

Article multi-record changes and article duplication need dedicated AP05 contracts under `UX-008` and `UX-009`. The category tree's duplicate operation is scoped to categories. A future bulk operation can preview group assignment/clearing and tag addition/removal against selected versions, preserve unrelated tags, use the same permission checks, reject concurrent edits explicitly and report the applied and skipped records. A future article duplication contract can copy the source's active item group where the workflow permits and leave an inactive source assignment empty for explicit review. [AP05 prerequisites](implementation-plan.md#ap05-prerequisites)

## Evidence by requirement

The [status register](implementation-status.json) records the applicability and verification of database, backend, frontend and tests separately.

| ID | AP01.4 evidence and scope |
| --- | --- |
| ART-008 | One optional item group per article, with scoped lookup, filters, editing and retained inactive references. |
| ART-019 | Project-scoped colored tag definitions and multiple typed assignments, with search, editing and visible text labels. |
| STD-003 | Separate item-group directory with project-local numbering, metadata, sort order, activation, history-preserving links and article counts. |
| `KAT-031` | Category, item group and tag are separate persistence and UI contracts. Typed attributes under `MER-001` remain open, so the four-layer status stays partial. |
| ART-009, ART-010 | Multi-category membership and an explicit primary category retain their existing contract across classification edits. |
| UX-012 | Article labels and colors advance the Inventory part of this broader AP05 requirement. |
| KUN-072, LIE-056, PRO-008 | Typed customer/supplier labeling and group-based commission rules remain in their owning packages. |
| ARC-001, ARC-003, ARC-009 | The migration, entitlement checks and integration tests provide slice-specific evidence on isolation, permissions and scoped references. |

## Preflight and local verification

### Read-only production preflight

The aggregate-only [classification preflight](../../../scripts/inventory-classification-preflight.sql) ran in a read-only transaction against the observed AP01.2 schema. It found one article, one valid category link, no primary category or stock records, and no existing Inventory classification columns or matching legacy values. Two Support module settings had tags. The observed CMS tag count was zero. AP01.3 manufacturer and brand support is the local base for this slice and must be applied before AP01.4 in a future release.

### Migration and regression checks

The four local historical rehearsals passed for AP01.1, AP01.2, AP01.3 and AP01.4. The AP01.4 probe migrated synthetic AP01.3 fixtures in an isolated database and compared 24 populated tables, including existing maker, brand, partner, category and primary membership, file, stock and sales data. The test covered same-project numbering under concurrency, normalized tag conflicts, scoped and typed references, archived assignments, least privilege and forced RLS, legacy writes and project cleanup. Prisma validation passed. [AP01.4 migration rehearsal](../../../scripts/test-inventory-classification-migration.ts)

The bundled Vitest regression passed 193 tests in 20 files. The six [classification API cases](../../../apps/api/tests/inventory-classification.integration.test.ts) verified scoped numbering and lifecycle, normalized unique tags, multiple assignments, category and maker/brand filter combinations, stable pagination, atomic updates, authorization and personal preferences. The [access matrix](../../../apps/api/tests/access-matrix.integration.test.ts) passed 7 cases, and the [RLS matrix](../../../apps/api/tests/rls-matrix.integration.test.ts) passed 24 cases. The bundle preserves AP01.1 identity and units, AP01.2 categories and AP01.3 manufacturer, brand and private file workflows.

All 26 Python tests, lint, root and web typecheck, optimized production build, Compose and PVE schema checks, and scaffold and operations validation passed locally. Full Framework Check returned zero errors and warnings.

The optimized local build passed all 14 Chromium cases on isolated data. Eleven exercised the existing article, category and manufacturer workspaces. The three [classification browser cases](../../../apps/web/tests/inventory-classification.spec.ts) covered inline group/tag creation without losing an unsaved article draft, quick-to-full draft continuity, archived assignments, preserving an independent concurrent tag change, color selection, name conflict with draft retention, related article navigation, editable preferences, saved columns, combined AND filters and normalized deep links. Responsive directory checks exercised 320, 390, 759, 761 and 2560 pixel widths in light and dark mode.

Use the pinned Node runtime and the database dedicated to the current worktree. The SQL preflight expects an authorized read-only connection with full visibility into the intended database.

~~~sh
psql -X -v ON_ERROR_STOP=1 -f scripts/inventory-classification-preflight.sql
node scripts/test-db-for-worktree.ts
node --import tsx scripts/test-inventory-migration.ts
node --import tsx scripts/test-inventory-category-migration.ts
node --import tsx scripts/test-inventory-manufacturer-migration.ts
node --import tsx scripts/test-inventory-classification-migration.ts
pnpm exec vitest run apps/api/tests/inventory-classification.integration.test.ts
~~~

### Catalog and workbook roundtrip

Catalog validation accepted 598 requirements, 598 original source rows and 598 statuses. The exported workbook produced zero additions, zero updates and zero differences from the versioned status when previewed against the current catalog. Applying the export import in an isolated empty catalog reproduced every ID and the parsed requirements and status documents. The reconstructed status JSON was byte-identical. The archived workbook and original requirements JSON retained their original bytes.

~~~sh
python3 scripts/erp-requirements/cli.py validate
python3 scripts/erp-requirements/cli.py report
python3 scripts/erp-requirements/cli.py export .runtime/ap014/Orbit_ERP_AP01.4_Anforderungskatalog.xlsx
python3 scripts/erp-requirements/cli.py import .runtime/ap014/Orbit_ERP_AP01.4_Anforderungskatalog.xlsx
~~~

### AP01 progress

AP01 now has 34 fully verified requirements out of 148, up from 31 before AP01.4. ART-008, ART-019 and STD-003 passed all four layers. KAT-031 remains partial across all layers. UX-012 advances to partial across all layers for the Inventory evidence. The [generated catalog report](audit/ap01-4-progress.md) covers all 598 IDs.

| AP01 layer | Missing | Partial | Implemented | Verified |
| --- | ---: | ---: | ---: | ---: |
| Database | 97 | 16 | 0 | 35 |
| Backend | 97 | 14 | 0 | 37 |
| Frontend | 102 | 9 | 1 | 36 |
| Tests | 100 | 11 | 0 | 37 |

## Production release and recovery

This is a local implementation. A later production release requires an explicit approval and the checks below. [Coolify deployment procedure](../../deployment/COOLIFY.md)

1. Confirm the production history through AP01.3 and rerun the aggregate Inventory preflight on that baseline. Reconcile any classification data discovered with the responsible Inventory owner.
2. Take and verify a fresh backup and restore a representative database in an isolated environment. Rehearse migration `202612020004_inventory_classification` and measure locks on `InventoryArticle` and `Project`, including the 10-second acquisition timeout. The nullable article group column needs no backfill. DDL still waits for locks and builds an index.
3. Review the schema input hash with `sh scripts/check-pve-schema.sh --print-hash` and obtain explicit production approval. Configure the approved value in Coolify before the authorized push. Coolify applies the migration and grants before the compatible services start. Verify migration history, RLS, authorization, project key integrity, and authenticated article reads, classification writes and filters.
4. If the application must roll back, keep additive schema and newly written classification data available. Review active writes and recoverability before any schema reversal.

The local AP01.4 schema input SHA-256 is `300e336c071443d4ab9a1f90f545be90a96df7433aada6f70bdabfc6e6780ab2`.

## Next implementation slice

Establish typed product attribute definitions, applicability, validation and value storage before adding variant generation. This closes the remaining classification boundary under `KAT-031` and gives variants an explicit technical contract. [AP01 typed attributes and variants](implementation-plan.md#d-typed-attributes-and-variants)
