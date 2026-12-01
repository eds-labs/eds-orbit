# Inventory article workspace

## Implementation plan

1. Confirm the Inventory, Sales and Logistics boundaries and freeze the HTTP contracts below.
2. Add the scoped article and category storage, backfill, personal preferences and API. In parallel, build the shared workspace and the Inventory client against the agreed contract.
3. Run migrations against the worktree database, check existing references, verify API and shell flows with synthetic records, and review the diff independently.

This is a high-risk schema and tenant-boundary change for isolated local verification. Fullstack SaaS is the primary profile, with the backend/API and web frontend rules. The existing modular stack and feature, migration and PR review workflows apply. The branch starts at `1646690f` from open PR #200, based on `origin/main` at `b28613c6`. That PR changes guidance only. The original mockup files are unavailable, so the written ERP references and Orbit design system guide the UI. A push to production `main` and its schema-hash approval are separate release steps.

## Identity and migration

`FinanceStockItem` represents one location-specific position. Its existing ID remains the key for reservation, Sales and Logistics references and movement history. `InventoryArticle` owns SKU, unit, name and EAN. Articles may exist without stock. New stock positions can explicitly reference an article. The legacy stock create contract remains available and atomically creates an article for a new position where no explicit link is supplied. Legacy `variant` mirrors the article name. SKU and unit are immutable through the editor, and linked positions must share those values.

Backfill one article with a new UUID per existing stock position. There is no authoritative cross-location association at the starting revision. Repeated SKU values are reported for manual review and never merged by this migration. Copy SKU, variant and unit, attach the scoped UUID, and check that every stock row has exactly one link and the legacy values agree. Perform the migration atomically. Keep a pre-release snapshot, compare stock IDs, quantities, movements and foreign references before/after, and rehearse a rollback in isolation. Keep new tables and authoring data on an application rollback. If a rollback requires restoring the database, reconcile writes since the snapshot before resuming business traffic.

## HTTP interface

All paths below are relative to `/api/projects/:projectId/inventory`. Existing `/items` and legacy Sales paths retain their stock-position semantics.

- `GET /articles?q=&location=&category=all|uncategorized|<uuid>&descendants=true&sort=sku|name|onHand|reserved|available|ean|unit&direction=asc|desc&page=1&pageSize=25` returns `{ items, total, page, pageSize, locations, categories, counts }`. Each row is `{ id, sku, name, unit, ean, version, onHand, reserved, available }`. `locations` is `string[]`, `categories` contains `{ id, name, parentId, sortOrder, count }`, `counts` is `{ all, uncategorized }`. Category counts apply search and location, then count distinct article IDs for each category with the current descendants setting. Empty EAN is `null`, sorts last in both directions. Equal values are ordered by UUID ascending. Empty location is represented by omitting the parameter. Page size is bounded to 100. Quantities are integer scoped sums with zero for articles without a stock position.
- `GET /articles/:id` returns `{ id, sku, name, unit, ean, version, categoryIds, positions }`. A position is `{ id, location, onHand, reserved, available }`. Explicit state and write responses use the same detail contract.
- `POST /articles` takes `{ sku, name, unit, ean?: string|null, location?: string }`. An optional location creates a zero-quantity position. `POST /articles/:id/positions` takes `{ location }` and links another zero-quantity position to that article. Both return detail.
- `PATCH /articles/:id` takes `{ version, name?, ean?, categoryIds? }` and returns detail. Omitted values remain; an empty/blank EAN or `null` clears it. EAN is text with 8, 12, 13 or 14 ASCII digits when present. An empty category array clears assignments. A version mismatch returns `409 ARTICLE_VERSION_CONFLICT`.
- `POST /categories` takes `{ name, parentId: string|null, sortOrder }`. `PATCH /categories/:id` takes a partial of those fields. Both return `{ id, name, parentId, sortOrder }`. There is no category deletion in this workflow.
- `GET /article-list-preference` returns `{ preference: null | { columns: [{ id, visible, width }], sort: { id, direction } } }`. `PUT` uses the same body and response. IDs match the sort allowlist. Widths are integer pixels from 80 to 600. The stable server list key is `inventory.articles`. A null preference corresponds to the default view.
- `GET /items/:id/movements/:externalKey` returns `{ movement: null | movement }`. The existing movement record provides `id`, `itemId`, `externalKey`, `kind`, `delta`, and `reason`. A null response leaves the client free to retry only the same frozen operation. The existing POST retains the project-scoped key and payload hash check.

## Rollout and rollback

1. Confirm that PR #200's guidance is present in the intended release history and integrate the feature with the current main branch. Rebase the feature after a squash merge of the prerequisite if needed.
2. Before production approval, confirm a recent restorable PostgreSQL backup and capture scoped baseline counts and stock balance totals. For larger projects, rehearse migration lock time and disk usage on a representative isolated restore. The migration holds an exclusive stock-table lock while copying and linking rows. Schedule an approved maintenance window appropriate to that measured duration.
3. Run this scoped duplicate-SKU report before and after the migration. Keep the report inside the authorized project and review it with Inventory owners. Repeated SKU rows remain independent until an owner can document their association.

   ```sql
   SELECT "sku", count(*) AS positions, array_agg("id" ORDER BY "id") AS stock_ids
   FROM "FinanceStockItem"
   WHERE "workspaceId" = $1 AND "projectId" = $2
   GROUP BY "sku"
   HAVING count(*) > 1
   ORDER BY "sku";
   ```

4. Obtain the production release reference and approve the reviewed hash from `sh scripts/check-pve-schema.sh --print-hash` in Coolify before any push to the deploying branch. Follow the [Coolify release runbook](../deployment/COOLIFY.md). The migration is `202612010006_inventory_article_workspace`.
5. Check backfill row counts and visible scoped links, a known stock ID and movement, an existing Sales delivery and return reference, Inventory-only access and unauthenticated/foreign-project denial. Review migration duration and API errors after release.
6. If the application needs a rollback, run the previous image against the upgraded schema **with the new database grants**. The old-style stock insert triggers article creation under the application role. The old migration/grant runner revokes the grant that trigger requires. Keep the new database deployment job and grants in place for a binary rollback. Reconcile any subsequent business writes before a database restore.

## Editing and reconciliation

The master-data draft holds field edits in memory per member, project and article. Category changes are reapplied as additions and removals against the latest versions during conflict resolution. Related concurrent edits are preserved. In-shell navigation prompts before saving or discarding. Browser history can restore the same in-session draft, and the browser warns before a full page unload.

Stock booking keeps a separate frozen command in scope above the tab and row. It compares returned command details with the submitted operation, checks the server after an ambiguous response and retries with the same key and payload when the result is still absent. Booking recovery spans in-shell navigation within the browser tab. A forced full reload or tab close ends this in-memory recovery, even when the browser displayed an unload prompt.

The shared platform workspace supplies context layout, table configuration, tabs, pane resizing and navigation decisions. Inventory owns article draft and field adapters, category management and the stock operation. The full article editor reuses the article form, versioned draft adapter, inventory reads and booking operation.

## Full article editor

Open a selected article from its quick-details header. The canonical article route is `/p/:projectId/inventory/articles/:articleId`. It belongs to the Inventory module and uses its existing article read, patch, category and stock contracts. It supports General (basic information and identifiers), Stock & logistics (stock positions and booking), and Categories. The mobile layout exposes a section selector.

The quick details and full editor share the same in-session master-data draft and stock booking state. Opening the full view of the selected article and returning to its list context keep this draft intact. Navigation to other records or modules retains the normal save and discard guard. The list restores its existing filters, sort, page and selection. Focus returns to the article row or falls back to the list heading if the item is no longer in the results.

This local web feature uses the existing database schema, API and authorization. Pricing, dimensions, purchasing, media and sales channels need their own data contracts before the editor can display those sections.
