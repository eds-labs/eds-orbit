# AP01.3 Manufacturers, brands and shared partner identity

## Scope and ownership

This slice builds on AP01.2 at `56cb94a66bfc4062ea1a6aea3890563d49ba3dbc`, the production release observed during preflight on December 2, 2026. The implementation is on `codex/orbit-erp-ap01-3`. The catalog still contains 598 requirements, including 148 in AP01. The 20 primary IDs remain in their original package. [AP01 plan](implementation-plan.md#b-internal-category-manufacturer-brand-and-classification)

`FinanceCounterparty.id` remains the project-scoped shared company identity used by CRM and Finance. Inventory reuses it through a bounded CRM contract for search, reference validation and explicit creation. The contract projects company ID and name. Creating an Inventory manufacturer can reuse an existing customer, supplier or other partner. An intentionally new partner starts with an empty CRM role array. A normalized name match prompts an explicit decision about reusing the existing partner or confirming a distinct identity. No bulk matching or automatic merge runs. [Shared identity contract](../../../apps/api/src/modules/crm/contract.ts)

Inventory owns `InventoryManufacturer`, with one manufacturer profile per shared partner in each project. The profile has its own stable UUID, an optional display name, an optional website and description, a logo reference, an internal responsible member and an active flag. The display name falls back to the shared company name. Websites accept HTTP and HTTPS and reject embedded credentials. Deactivation changes the Inventory profile or brand and preserves existing article links and CRM roles. Inventory exposes deactivation for these master records. [Persistence](../../../packages/db/prisma/schema.prisma) · [Inventory service](../../../apps/api/src/modules/inventory/manufacturers.ts)

`BusinessPartnerAddress` and `BusinessPartnerContact` are typed records attached to the shared partner and exposed through the manufacturer profile in this slice. Address purpose distinguishes business, registered, postal and shipping addresses. Contacts distinguish general, individual and support contacts, with one optional preferred contact. Contact email is validated and telephone is bounded text. Address, contact and membership editing uses the manufacturer write permission and project scope. Existing CRM contacts, customer files and Finance details keep their own permissions. The Inventory member picker lists eligible project users by ID and name. The internal assignment here is separate from the product's EU responsible person record in the later compliance work. [Manufacturer contract](../../../apps/api/src/modules/inventory/manufacturer-schemas.ts) · [Member validation](../../../apps/api/src/modules/inventory/manufacturers.ts)

The Inventory routes enforce the current project's Inventory access and entitlement. They can use the bounded shared partner contract when CRM and Finance are unavailable. Purchase sourcing, supplier roles, customer relationships, accounting information and commercial documents keep their existing owners. [API routes](../../../apps/api/src/modules/inventory/manufacturer-routes.ts) · [Module ownership](module-ownership.md)

## Brand, article and document contracts

`InventoryBrand` has its own stable UUID, a project-local trimmed and case-folded name constraint, an active flag, optional website and description, a private logo and an optional owner linked to the shared company identity. `InventoryManufacturerBrand` links manufacturers to brands in both directions. The manufacturer or brand editor can update those links under optimistic version checks. Editing links from one side advances the versions of affected records on the other side. The party that owns a brand can differ from every manufacturer linked to the brand. [Schema](../../../packages/db/prisma/schema.prisma) · [Management API](../../../apps/api/src/modules/inventory/manufacturer-routes.ts)

`InventoryArticle` now has nullable `manufacturerId`, `brandId` and `manufacturerPartNumber`. Selecting a brand leaves the manufacturer independent. The editor can show the manufacturer's known brands. The backend reports a mismatch when a brand has known manufacturers and the selected one is outside those relationships. Archival blocks new assignments and preserves existing ones. Quick and full editors save through the same versioned article draft and write route. [Article relations](../../../apps/api/src/modules/inventory/article-manufacturer.ts) · [Article fields](../../../apps/web/src/modules/inventory/article-maker-fields.tsx) · [Shared draft](../../../apps/web/src/modules/inventory/article-drafts.ts)

The single optional MPN value is text. It preserves leading zeros, letter case and punctuation after trimming surrounding whitespace. Ordinary article search includes the manufacturer display and shared company names, brand and MPN. The exact MPN comparison is case-insensitive and accepts optional manufacturer or brand filters. A match with multiple articles remains a result list and produces an ambiguity notice. The MPN can recur within a manufacturer or brand. SKU and GTIN constraints and the alternate-code scanner namespace retain their existing purpose. [Validation](../../../apps/api/src/modules/inventory/article-schemas.ts) · [Article list and search](../../../apps/api/src/modules/inventory/article-list.ts)

Manufacturer and brand article counts derive from scoped article references. Linked article views use the same paged article list and direct article links. The Inventory list supports personal manufacturer, brand and MPN columns plus the new filters. [Article list queries](../../../apps/api/src/modules/inventory/article-list.ts) · [Inventory list](../../../apps/web/src/modules/inventory/inventory.tsx)

Logo and document endpoints use the existing encrypted Platform file store. They resolve a scoped Inventory record and enforce its module, file type and permissions. Authorized raster logos can be previewed inline. Manufacturer documents have catalog, technical, warranty or other kinds with a label, optional start and end dates, audit timestamps and optimistic metadata versions. PDF, plain text and supported raster formats are accepted for documents. Attachment downloads stay private. Replacing a logo or detaching a document removes its Inventory access path and retains earlier encrypted objects. Binary revision history, published assets and historical warranty claim binding remain follow-up scope. [Private file routes](../../../apps/api/src/modules/inventory/manufacturer-files.ts) · [Platform files](../../PLATFORM_FILES.md)

| API group | Contract |
| --- | --- |
| `/inventory/manufacturers` and `/inventory/brands` | Scoped paged lookup and create, with versioned profile edits on an individual record. |
| `/inventory/manufacturer-partners` and `/inventory/manufacturer-members` | Bounded company identity search and eligible responsible-member selection. |
| `/inventory/manufacturer-list-preference` and `/inventory/brand-list-preference` | Personal, project-scoped columns and sort preferences. |
| `/inventory/articles` and `/inventory/articles/:id` | Scoped manufacturer and brand filters, exact MPN with ambiguity, and independent article reference edits. |
| `/inventory/manufacturers/:id/logo` and `/inventory/brands/:id/logo` | Authenticated raster upload, preview and detachment. A write requires the current master version. |
| `/inventory/manufacturers/:id/documents` | Private upload and read, versioned metadata editing, authorized content download and detachment. |

The manufacturer and brand directories live at `/p/:projectId/inventory/manufacturers` and `/p/:projectId/inventory/brands`, each with a matching `/:id` detail route. Both use the shared configurable table with personal columns and sort order, query and active-state filters, a resizable quick pane and full details with local navigation. Manufacturer full details include general data, addresses, contacts, brands, items, support and warranty, and documents. The brand editor shows general data, manufacturers and items. Each directory shares its versioned editor and draft between the quick pane and full details. [Module navigation](../../../apps/web/src/modules/inventory/manifest.tsx) · [Directory workspace](../../../apps/web/src/modules/inventory/manufacturer-workspace.tsx) · [Editor sections](../../../apps/web/src/modules/inventory/manufacturer-editor.tsx)

## Evidence by requirement

All 20 primary IDs had four missing layers before AP01.3. The [implementation status](implementation-status.json) preserves the independent database, backend, frontend and tests assessments.

| ID | Implemented behavior or remaining scope | Status in each of the four layers |
| --- | --- | --- |
| ART-005 | Optional manufacturer reference with independent assignment, archived-reference visibility and scoped read/search. | `verified` |
| ART-006 | Optional text MPN, ordinary search and exact scoped filters with ambiguity reported. | `verified` |
| ART-007 | Optional brand reference with independent assignment and known manufacturer relationships as selection help. | `verified` |
| HER-001 | Manufacturer display name with the shared company name as its fallback. | `verified` |
| HER-002 | Stable manufacturer UUID and one profile per shared company and project. | `verified` |
| HER-003 | Structured partner addresses with address purpose and scoped versioned editing. | `verified` |
| HER-004 | Typed general and individual partner contacts, validated email, bounded phone text and a preferred-contact constraint. | `verified` |
| HER-005 | Optional validated manufacturer website. | `verified` |
| HER-006 | Private manufacturer logo reference, upload and preview. | `verified` |
| HER-007 | Bidirectional manufacturer and brand links with optimistic writes. | `verified` |
| HER-008 | Optional editable manufacturer description. | `verified` |
| HER-009 | Internal responsible-user assignment to an eligible member in the Inventory scope. | `verified` |
| HER-010 | Typed manufacturer support contact in the shared contact model. | `verified` |
| HER-011 | Private warranty policy document link with optional validity dates. Applicable historical terms and claims stay in the later service scope. | `verified` |
| HER-012 | Typed private manufacturer attachments and versioned metadata. Binary document revision history remains a dependency. | `verified` |
| HER-013 | Paged inverse article lookup, counts and direct article navigation from actual manufacturer references. | `verified` |
| HER-014 | AP02 owns supplier-to-manufacturer distribution and specific article sourcing relationships. The shared company can already hold a supplier role and a manufacturer profile. | `missing` |
| HER-015 | The article's manufacturer reference supplies future spare-part work. Typed spare-part links and service workflows remain open. | `missing` |
| HER-016 | The directory and linked article view show derived article counts. Revenue, volume, stock value, margin and returns need later ERP and BI evidence. | `partial` |
| HER-017 | Independent brand master with a project-local name constraint, access-controlled logo, optional owner and linked manufacturers and articles. | `verified` |

The new master records support later work on full product manufacturer contact data (CMP-001) and product identification (CMP-005). Regulatory EU responsibility remains CMP-002. Article sourcing and supplier article relationships remain BEZ-001 and LIE-033. Spare parts remain REL-007. Article-specific warranty binding, public asset release and binary version history remain MED-009, MED-011 and MED-013. This review records CMP-001 and MED-009 as partial across all four layers and adds evidence to CMP-005, MED-011 and MED-013. The Inventory permission, tenant and contract checks provide slice-specific evidence for the relevant ARC requirements.

| Architecture IDs | AP01.3 evidence |
| --- | --- |
| ARC-001, ARC-005, ARC-009 | Scoped APIs, typed composite references, forced project RLS, a bounded partner projection and module-private file reads and writes. |
| ARC-002, ARC-003, ARC-004, ARC-014 | Inventory owns the profile, brand and article relations. It reuses the bounded identity under its own entitlement and leaves other licenses and activations untouched. Wider customer and supplier master data remains with its owning modules. |
| ARC-006, ARC-007, ARC-008, ARC-010 | Synthetic migration preserves historical records. Typed tables and foreign keys constrain new references. Archival retains live and historic links. |
| ARC-012, ARC-013 | Inventory entity writes use version checks, content-free audit entries and validated request contracts. |

## Preflight and local verification

The aggregate-only [manufacturer preflight](../../../scripts/inventory-manufacturer-preflight.sql) ran against the observed AP01.2 production schema in a repeatable, read-only snapshot with full project visibility. It found two shared partners, with neither assigned the customer or supplier role. It found zero normalized-name candidate groups, CRM companies, CRM contacts, Inventory files and invalid scoped references. Inventory had one article, one category assignment, zero primary categories and no maker, brand or MPN data in article columns or the current identifier rows. The running Platform Files configuration reported file support and encryption enabled with the database storage backend. These observations refer to that snapshot.

The additive [migration](../../../packages/db/prisma/migrations/202612020003_inventory_manufacturers_brands/migration.sql) adds six scoped tables with forced RLS plus the three nullable article columns and their constraints and indexes. Existing partner, article, stock, category, primary-category, sales and file records retain their identities. The migration leaves the new article fields empty for existing records. Prisma validation and the three local historical migration scripts passed.

```sh
# Use the confirmed target and an authorized read-only connection with full visibility.
psql -X -v ON_ERROR_STOP=1 -f scripts/inventory-manufacturer-preflight.sql

# Use the repository-pinned Node runtime and an isolated local test database.
node scripts/test-db-for-worktree.ts
node --import tsx scripts/test-inventory-migration.ts
node --import tsx scripts/test-inventory-category-migration.ts
node --import tsx scripts/test-inventory-manufacturer-migration.ts
pnpm exec vitest run \
  apps/api/tests/inventory-manufacturers.integration.test.ts \
  apps/api/tests/inventory-manufacturer-files.integration.test.ts \
  apps/api/tests/access-matrix.integration.test.ts \
  apps/api/tests/rls-matrix.integration.test.ts
```

The AP01.3 [migration rehearsal](../../../scripts/test-inventory-manufacturer-migration.ts) uses synthetic prior-schema records with customer and supplier roles, article/category membership and a primary category, SKU/GTIN values, stock, sales and file references. It checks preserved records, project boundaries, brand-name and preferred-contact uniqueness, repeated punctuated MPNs, archival, file lifecycle and project deletion behavior. The [file HTTP suite](../../../apps/api/tests/inventory-manufacturer-files.integration.test.ts) passed three cases covering private logo and document management, encrypted upload and retrieval, unsafe types, forbidden references, scope, stale versions, download denial and unavailable file support.

The [manufacturer and article HTTP suite](../../../apps/api/tests/inventory-manufacturers.integration.test.ts) passed 6 cases. It exercised Inventory-only access, reuse of customer and supplier identities, explicit duplicate decisions, bounded projections, typed address and contact updates, eligible member assignments, URL validation, stale-write rejection, independent brand ownership, article counts, MPN filtering and ambiguity, preservation of primary category and inactive references, personal preferences and scope denial. The [access matrix](../../../apps/api/tests/access-matrix.integration.test.ts) and [RLS matrix](../../../apps/api/tests/rls-matrix.integration.test.ts) passed 30 cases together. They cover restricted identity columns, cross-project foreign-key rejection under project scope and isolation without a project context.

Prisma validation, the Compose/schema check and 26 Python tests passed. Typecheck and the optimized build passed. Full Framework Check passed the scaffold and operations checks with zero warnings and errors.

The consolidated Inventory Chromium run passed all 11 cases on the final optimized local build, including the nine earlier article, identity and category cases. The two [manufacturer Chromium cases](../../../apps/web/tests/inventory-manufacturers.spec.ts) use isolated data and cover inline creation, quick-to-full draft continuity, scoped exact MPN ambiguity and inactive reference visibility. They also cover profile and address edits, general and preferred support contacts, internal owner assignment, brand association and distinct ownership, authenticated logo and warranty upload with validity dates, linked item detail navigation and the 390 px layout. The [Inventory browser setup](../../evidence/INVENTORY_ARTICLE_WORKSPACE_VALIDATION.md) describes the isolated fixture and runner.

The consolidated AP00, AP01.1, AP01.2 and AP01.3 Vitest regression passed all 186 cases across 19 files. Repository lint passed TypeScript, source guard and module boundary checks.

Catalog validation passed with 598 requirements, 598 original source rows and 598 status entries. Previewing the exported workbook found zero additions, zero updates and no divergent status. A fresh isolated reimport restored all 598 IDs and both JSON documents. Reconstructed status JSON was byte-for-byte identical. The archived workbook retained its original SHA-256.

```sh
python3 scripts/erp-requirements/cli.py validate
python3 scripts/erp-requirements/cli.py report
python3 scripts/erp-requirements/cli.py export .runtime/ap013/Orbit_ERP_AP01.3_Anforderungskatalog.xlsx
python3 scripts/erp-requirements/cli.py import .runtime/ap013/Orbit_ERP_AP01.3_Anforderungskatalog.xlsx
```

## AP01 progress

AP01 now has 31 fully verified requirements out of 148, up from 14 before AP01.3. All 17 newly fully verified requirements come from this slice. These counts assess each applicable layer independently.

| Layer | Missing | Partial | Implemented | Verified | Not applicable |
| --- | ---: | ---: | ---: | ---: | ---: |
| Database | 100 | 16 | 0 | 32 | 0 |
| Backend | 100 | 14 | 0 | 34 | 0 |
| Frontend | 105 | 9 | 1 | 33 | 0 |
| Tests | 103 | 11 | 0 | 34 | 0 |

The [generated progress report](audit/ap01-3-progress.md) covers the entire 598-item catalog.

## Production release and recovery

The read-only production observation and isolated local migration rehearsal establish the baseline for a separate release decision. Production remains at the approved AP01.2 revision during this task.

1. Re-run the aggregate preflight against the intended release target. Investigate legacy maker or MPN values, orphaned links, cross-project data and duplicate company candidates with their owners. Resolve any mapping in a separately reviewed change.
2. Take and verify a fresh backup. Restore a representative copy in an isolated environment and measure `InventoryArticle` locking and index/constraint build time. The migration has a 10-second lock-acquisition timeout. The time after acquiring the lock depends on the table and concurrent work.
3. Regenerate and review the exact schema input hash with `sh scripts/check-pve-schema.sh --print-hash`. Obtain explicit approval of the deployment and the schema input before changing Coolify or pushing to `main`. Apply migration and grants before the new application. Verify PostgreSQL migration history, RLS, scoped reference counts, readiness and authorized manufacturer, brand, article and document flows. [Coolify deployment procedure](../../deployment/COOLIFY.md)
4. For a binary rollback, retain the additive schema and archive data written by AP01.3. Older article reads and inserts can use the original columns. Assess writes and retention before any reversal of the schema.

AP01.3 schema input SHA-256 is `4c219d8b032147633f42cfea7608597bab0a1ae9c539cc36fb8dfee79075d7fc`.

## Recommended next slice

Continue with merchandise groups and flat tags as distinct article classifications within [AP01 slice B](implementation-plan.md#b-internal-category-manufacturer-brand-and-classification). Confirm cardinality, name scope, deactivation and filter rules before building their additive data and editor paths. This leaves typed attributes, variants, sourcing and product-media publication in their existing packages.
