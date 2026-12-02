# AP01.5a Typed article attributes

## Baseline and ownership

AP01.5a builds on local AP01.4 commit `6e75cdcc`. At review on 2 December 2026, GitHub `main` and the successful Coolify release were at AP01.3 commit `1a04091a`. The read-only PostgreSQL preflight confirmed the completed AP01.1, AP01.2 and AP01.3 migrations and their checksums. The production Inventory schema was awaiting AP01.4. [AP01.4 implementation](ap01-4-item-groups-tags.md) · [Classification and attributes in AP01](implementation-plan.md#d-typed-attributes-and-variants)

Inventory owns the attribute groups, definitions, selection options, category rules and article values. Every record is project-scoped. The category tree, commercial item groups, ERP article tags and technical attribute values use independent data and UI contracts. `InventoryArticle.id` remains the reference for SKU, stock and commercial records. Existing Inventory entitlement and membership are sufficient. Attribute administration and article editing require Inventory write access. Category rule changes require Inventory settings access. An attribute value shares the article's versioned save transaction. [Module ownership](module-ownership.md) · [Route permissions](../../../apps/api/src/modules/inventory/attribute-admin-routes.ts) · [Article writes](../../../apps/api/src/modules/inventory/articles.ts)

## Records and validation

| Record | Purpose |
| --- | --- |
| `InventoryAttributeGroup` | Stable UUID and project-unique code, labels and descriptions, order, active flag and version. |
| `InventoryAttributeDefinition` | Reusable project-unique code, group, type, optional technical unit, typed constraints and default, translations, active state and flags for filtering and later variant axes. |
| `InventoryAttributeOption` | Stable UUID and code scoped to the definition, translated text, order, active state and optional color. |
| `InventoryCategoryAttribute` | Category and definition link with required status, order, optional default and inheritance. Rule replacement uses the category version. |
| `InventoryArticleAttribute` | One value row per article and definition with typed text, numeric or Boolean columns, a matching unit where required, optional text translations and its own version. |
| `InventoryArticleAttributeOption` | Joins selection values to valid options of the same scoped definition. A unique constraint prevents duplicate links and a partial index caps a single-selection value at one option. |

The migration uses composite project and workspace references and forced RLS. Row and field privileges follow the Inventory role. Stable codes retain identity when an administrator edits a display name. A used definition's type and unit require a new definition or a separately reviewed conversion. The administrative write path rejects incompatible edits to constraints. Archival retains historical values while blocking new assignments to inactive definitions or options. [PostgreSQL constraints and RLS](../../../packages/db/prisma/migrations/202612020005_inventory_attributes/migration.sql) · [Prisma models](../../../packages/db/prisma/schema.prisma) · [Administrative validation](../../../apps/api/src/modules/inventory/attribute-admin.ts)

The shared contract supports text, multiline text, integer, decimal, Boolean, single selection, multiple selection and technical measurement. Validation covers type, text length, selection cardinality, duplicate or invalid options, precision, numeric limits and compatible dimensions. Defaults use the same validated value format as article writes. An absent value has no record. Empty text and an empty multiple selection each have a record and remain distinguishable from absence. They are incomplete when required. Numeric zero and Boolean false are valid inputs and satisfy an otherwise valid required rule. [Shared validation contract](../../../packages/module-contracts/src/item-attributes.ts) · [Article value persistence](../../../apps/api/src/modules/inventory/article-attributes.ts)

### Technical units

The technical allowlist uses the rational numerator and denominator convention from the Inventory units contract. It covers length, mass, volume, time, power, voltage, current, frequency, pressure, temperature and energy. Examples include mm/cm/m, g/kg, ml/l, min/h, W/kW, V, A, Hz/kHz, Pa/bar, °C and Wh/kWh. A compatible input converts to the definition's canonical unit using exact integer arithmetic. For example, 12.5 mm becomes 1.25 cm for a definition expressed in cm. The service rejects a result that cannot fit the supported scale or the definition's precision. Temperature supports storage and display in °C. Offset conversions such as Celsius to Fahrenheit need a separate contract.

Technical unit presets apply to attribute values. Existing stock, sales, purchasing and packaging unit eligibility continues through the AP01.1 paths. Extending conversions to stock bookings and commercial documents remains part of `STD-005`. [Inventory units](ap01-1-identity-units.md) · [Exact conversion implementation](../../../packages/module-contracts/src/item-attributes.ts)

## Category resolution, defaults and completeness

The API resolves an article's direct attributes and those reachable from every attached category. For each category path, the closest eligible rule wins for a definition. A direct rule applies at its category. An ancestor rule participates only when inheritance is enabled. The API deduplicates definitions while retaining source categories and distances. Required status is cumulative across the winning paths.

A category default contributes a suggestion. The applicable primary-category path takes precedence when it supplies a default. A single agreed normalized category value can be suggested without a primary. Conflicting candidates produce a conflict indicator and await an explicit value or a rule correction. A definition default supplies the fallback when the applicable rules omit category defaults. An existing article value takes precedence over suggestions and survives category rule changes, category moves and detached assignments. UUIDs determine identity and output ties only. [Scoped path and default resolver](../../../apps/api/src/modules/inventory/attribute-resolution.ts) · [Effective article response](../../../apps/api/src/modules/inventory/article-attributes.ts)

For example, consider an article in a leaf with a nearest applicable parent default of 4 and a second category with a required direct rule and default of 7. Both sources contribute to the one attribute, and it is required. With that leaf as the primary, the editor can suggest 4. With neither path preferred, the editor shows the conflict. An explicit valid value of 0 satisfies the required rule. Moving the leaf recalculates its sources and preserves the explicit value.

The server returns `complete`, `incomplete` or `conflict` with information about missing, invalid and archived values. Existing articles stay editable as required rules are introduced. The category rule response reports the size of the affected branch and a sample of up to 25 authorized articles with category default-conflict counts. Category-level completeness and publication or release eligibility are separate responsibilities. A future release workflow can use the computed quality and will need the lifecycle policy under `ART-012`. [Category rules and impact](../../../apps/api/src/modules/inventory/category-attribute-rules.ts) · [Shared article editing](../../../apps/web/src/modules/inventory/article-drafts.ts)

## Locales and workspace

Groups, definitions and options store locale-keyed labels and descriptions. Translatable text values store additional locale-keyed texts. The shared label resolver tries the requested locale, then its language subtag, then the project's `Project.language` and its subtag, then the original text. Option UUIDs and numeric values carry across languages. This contract covers technical attributes. Article titles and descriptions belong to `ART-032`. [Shared locale contract](../../../packages/module-contracts/src/item-attributes.ts)

The attribute directory supports search, filters and personal table views. Category details expose direct rules, inherited rules and affected articles. The article editors build the same typed form from the effective response. The quick panel and full record share drafts, value validation and an optimistic versioned save. Internal attribute filters run before pagination and category facets in the existing authorized article list. Filters for different definitions combine with AND. Multiple chosen options within one definition match with OR. Text equality is exact and case-sensitive. Numeric ranges are inclusive and use the canonical unit. Present or missing matches row existence, so an explicit empty value is present for filtering even if it is incomplete for a required rule. [Attribute directory](../../../apps/web/src/modules/inventory/attribute-workspace.tsx) · [List query](../../../apps/api/src/modules/inventory/article-list.ts) · [Typed predicates](../../../apps/api/src/modules/inventory/attribute-filters.ts) · [Article controls](../../../apps/web/src/modules/inventory/article-attributes.tsx) · [Category form](../../../apps/web/src/modules/inventory/category-attributes-dialog.tsx)

Dynamic article columns are an AP05 decision. The personal attribute-directory view uses the existing `ProjectListPreference` record with list key `inventory.attributes`, independent of the article table's existing columns. The internal filter and typed projection are foundation evidence for `MER-009`. AP06 still owns authorized shop projection, channel visibility and external attribute mapping under `EC-012`.

### Inventory API contracts

All paths below are relative to the project’s Inventory API. The list and detail contract is also the starting point for a future authorized product projection.

| Path | Operation |
| --- | --- |
| `/attribute-groups`, `/attributes` | Read or create groups and definitions, then patch a record by ID with its current version. |
| `/attributes/:id/options` | Add an option, then patch its labels, color or active state by ID and version. |
| `/attribute-list-preference` | Load or save the personal attribute-directory column view. |
| `/categories/:id/attribute-rules` | Read direct and inherited rules and branch impact. PUT replaces the rule set using the current category version. |
| `/articles/:id/attributes` | Read effective attributes, data quality, sources and suggestions. Optional category context previews a pending assignment change. |
| `/articles/:id`, `/articles` | Write values through the versioned article save and filter the existing list using typed attribute criteria. |

## Evidence by requirement

The [status register](implementation-status.json) records database, backend, frontend and test evidence separately.

| Requirement | AP01.5a evidence and boundary |
| --- | --- |
| `MER-001` | Configurable definitions, stable scoped codes, validation, versioning and archive controls. |
| `MER-002` | Independently administered, translated and ordered groups used to organize technical values. |
| `MER-003` | Typed text, numeric, Boolean, selection and measurement values in relational records, with a matching dynamic editor. |
| `MER-004` | Exact rational conversion and validation of technical measurements in the definition's canonical unit. |
| `MER-005` | Multiple typed option references with bounded cardinality, distinct UUIDs and archived choice visibility. |
| `MER-006` | Localized group, definition and option labels plus opt-in value translations with project fallback. |
| `MER-007` | Effective category-specific editing across direct membership, inherited paths and primary context. |
| `MER-008` | Cumulative required attributes with calculated quality, historical readability and continued article editing. |
| `KAT-013` | Validated standard attributes and defaults exposed with origin and an explicit adoption action. |
| `KAT-014` | Required article attributes are evaluated. General required fields and lifecycle-based release enforcement are follow-up work. |
| `KAT-024` | Inheritance is implemented for attribute rules and defaults. Other category setting families remain with their owners. |
| `KAT-031` | Category, item group, technical attribute and article tag persist and edit under four independent scoped contracts. |
| `MER-009` | Inventory filters are available for marked definitions. Shop projection and channel-specific filtering remain AP06 work. |

AP05 owns the general extension of entities with custom fields `CF-001`–`CF-024`. It can reuse the typed parser, validation, locale handling and form controls where suitable. Its cross-entity applicability, field permissions, generic views and downstream integrations need separate contracts. Stable definition and option identities and the variant-axis flag prepare `MER-010`–`MER-018`. Variant combinations, parent and child products, prices, stocks, images, inheritance and channel assignments are follow-up work.

## Preflight and verification

### Observed production baseline

The [aggregate preflight](../../../scripts/inventory-attribute-preflight.sql) used a read-only PostgreSQL transaction and reported one article, one category, one valid membership and no primary category. The inspected snapshot had zero stock movements or positions, no persisted Inventory units, no unresolved migrations and zero attribute tables. AP01.4's item group and ERP tag schema was awaiting production rollout. These observations refer to AP01.3 on 2 December 2026.

| Applied Inventory migration | Prisma checksum |
| --- | --- |
| `202612020001_inventory_identity_units` | `ef34c0d532692c79d3e85c515a97d01d6b7a423d17892ef1d35cb4825971be30` |
| `202612020002_inventory_category_management` | `790d7fdc7d17ede2af4dc5f489741583afc6da67d3313d8f760b2bb5df45b54d` |
| `202612020003_inventory_manufacturers_brands` | `375e0a3d8e6b06b1b1111bd500d386ab9b3da920f761f044bf54fc1ee27c5555` |

### Local tests and AP01 progress

All five historical migration rehearsals passed locally on isolated PostgreSQL. The AP01.5a rehearsal preserved 19 seeded prior tables and checked typed value constraints, same-project references, cascade behavior and existing Inventory use. The RLS matrix passed 25 tests. [Historical migration rehearsal](../../../scripts/test-inventory-attribute-migration.ts) · [RLS matrix](../../../apps/api/tests/rls-matrix.integration.test.ts)

| Local check | Executed result |
| --- | --- |
| Inventory attribute API and access | 12 passed. Five attribute cases exercised all value types, category precedence, retroactive requirements, archival, filters and authorization. Seven access matrix cases covered the existing permission gates. [Attribute API tests](../../../apps/api/tests/inventory-attributes.integration.test.ts) · [Access matrix](../../../apps/api/tests/access-matrix.integration.test.ts) |
| Bundled Orbit regression | 203 passed across 22 suites, including article identity and units, category management, partners and classification, stock, customer shipment, Finance, Work, licensing and row-level restrictions. |
| Shared validator | Four passed for exact conversion, required value semantics, option cardinality and project-language fallback. [Shared validator tests](../../../packages/module-contracts/src/item-attributes.test.ts) |
| Local production-build Chromium | 18 Inventory cases passed, including four new attribute cases. They exercised directory creation and personal columns, a displayed translated label, shared quick and full editing, measurement and conflict feedback, filtering before paging, and inherited category settings with a saved multi-selection proposal. [Attribute browser tests](../../../apps/web/tests/inventory-attributes.spec.ts) |
| Python and source gates | 26 Python tests passed, including 11 catalog tests. Scaffold, Ops, source lint, API and web type checks, and the local production build passed. The full Framework check reported zero errors and zero warnings. |

One parallel verification run returned `REQUEST_FAILED` for the viewer probe of the existing issue delivery route. The access matrix passed all seven cases when repeated without the concurrent build, browser and migration checks.

AP01 increased from 34 to **44 fully verified requirements out of 148**. The four layers are verified for `MER-001`–`MER-008`, `KAT-013` and `KAT-031` on the tested local build. `KAT-014`, `KAT-024` and `MER-009` remain partial for the broader requirements recorded above. [Generated progress report](audit/ap01-5a-progress.md)

Catalog validation confirmed 598 unique requirement IDs, 598 original source rows and 598 matching status entries. The workbook exported through the existing CLI retained all 598 IDs on both sheets. The existing-catalog import preview reported zero additions, updates or status differences. A fresh isolated roundtrip reproduced all requirement records and the status file. The archived original workbook and requirements JSON remained byte-identical to AP01.4.

```sh
node scripts/test-db-for-worktree.ts
node --import tsx scripts/test-inventory-attribute-migration.ts
pnpm exec vitest run apps/api/tests/inventory-attributes.integration.test.ts
python3 scripts/erp-requirements/cli.py validate
python3 scripts/erp-requirements/cli.py report
```

## Production release and recovery

1. Confirm the AP01.4 release and exact PostgreSQL migration history, then rerun the read-only attribute preflight against that baseline. Record the observed locks and load separately from the local synthetic results.
2. Take a fresh backup and restore it in isolation. Rehearse `202612020005_inventory_attributes` with the deployed PostgreSQL image and measure its foreign-key locks on `InventoryArticle`, `InventoryCategory` and `Project`, including concurrent access and the ten-second acquisition timeout. Its six new tables are additive and require no historical data backfill.
3. Recompute the schema bundle with `sh scripts/check-pve-schema.sh --print-hash` and obtain approval for the exact release and hash. Configure the approved value in Coolify before a push that starts production deployment. Verify migration status and grants, healthy services and authenticated attribute reads and writes with Inventory scope. [Coolify release runbook](../../deployment/COOLIFY.md)
4. For an application rollback, retain the additive tables and any committed values. Evaluate recovery and compatibility before any database reversal.

The locally prepared schema bundle SHA-256 is `e8249d7341f4b175255dd7988ee32b1c2abd78eb5c4ef3dde545065c3540ee93`.

## Next implementation slice

Continue with the variant identity and combination invariants in AP01.5b after reviewing this slice. Reuse scoped definition and option IDs, inherited attribute resolution and the existing Inventory ownership of stock. Decide sellable child identifiers and initial value overrides before adding generation. [AP01 slice D](implementation-plan.md#d-typed-attributes-and-variants)
