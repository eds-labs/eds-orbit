# AP01.1 Article identity, identifiers and units

## Scope and decisions

The clean starting point was origin/main at 46daf863bc54d0d79dcc8a014eea753845cfcba9, including the AP00 audit. This slice implements ART-001, ART-003, ART-004, ART-017 and STD-004 in their stated scope and adds the standalone conversion foundation for STD-005. Catalog IDs and package assignments are unchanged. The dependency rows retain their AP00 assessments.

**One project is one Inventory article namespace.** A Workspace is Orbit's organization container. Every Inventory master, stock position, API scope and permission uses both the Workspace and its Project. The Project owns an independent stock and commercial record set. There is no workspace-wide shared item aggregate or shared membership implied by a matching code. The same SKU may be used in independent projects, including projects of the same workspace. Workspace and cross-workspace repeats are visible in a suitably privileged preflight so an actual future shared master can be designed deliberately.

**Stable identity.** InventoryArticle.id stays authoritative. Legacy copies of SKU and unit in FinanceStockItem remain part of its scoped foreign key. SKU, stored unit and assigned base-unit code are immutable after creation. New writes trim ASCII outer whitespace, compare ASCII letters without regard to case, reject empty/control values and preserve display capitalization. ASCII rules make SQL and TypeScript agree for all clients; non-ASCII spelling, including case and leading or trailing Unicode spaces, stays significant. A new location for an existing item uses its UUID and the explicit position route. The old stock route keeps exact replay for the same position; a different location with an already used SKU needs the item UUID. No SKU-based implicit merge takes place.

**Codes and packaging.** The current ean field remains the optional primary GTIN and stays text. Valid writes support 8, 12, 13 and 14 digits and check the GS1 check digit. The alternate table has GTIN, EAN, UPC-A, internal barcode, alternate SKU and external code kinds. For exact lookup, 8/12/13/14 digit codes normalize to the same fourteen-digit space, including differently padded representations. Non-digit variants use the SKU text-fold policy. A scan key cannot be assigned to different articles in the same project. Historical ambiguity is reported as a conflict. An alternative for a non-base unit cannot reuse that item's base SKU or primary GTIN in the article aggregate. Exact lookup returns an article and its identifiers. A later scanning workflow must select the matching identifier and its unit explicitly before booking a quantity.

**Units.** The Inventory-owned project catalog offers stable standard codes (piece, carton, pallet, m, cm, kg, g, l, ml, h) and managed custom units. Base unit is selected at creation and fixed thereafter. Known legacy aliases such as Stück and pcs can be shown as the effective built-in choice without rewriting the physical legacy unit or the existing position foreign key. Unrecognized old unit strings are preserved and do not participate in automatic conversion. Presets are materialized only when a record needs a foreign key. A conversion specifies sale, purchase and/or packaging roles and uses reduced integer numerator and denominator strings. It derives compatible physical ratios from the catalog and takes an explicit article ratio for packaging. Changing a used code's dimension or factor, or deleting a used code, is rejected. Two incompatible physical dimensions may not attach via a common package. The standalone conversion endpoint returns an exact rational quotient from non-negative decimal text with up to 18 fractional digits. Legacy booking and Sales still operate on their existing integer counts and do not use these ratios. That downstream work keeps STD-005 partial.

**Later slices.** A sellable variant can use its own article UUID and project SKU, without making legacy stock positions into variants. A manufacturer part number needs the later maker identity and an explicit project/manufacturer/MPN key, rather than a project-global alternate code. The article unit/code relation leaves room for packaging or supplier references. Procurement, WMS scanning, production, pricing, Commerce and manufacturer management have their own business and authorization contracts.

## Read-only preflight and historical result

Run the [preflight CLI](../../../scripts/inventory-identity-preflight.ts) with a deliberately selected read credential supplied through the environment. Report output is aggregate by default. Opt in to detailed synthetic or authorized results only when reviewing the affected records.

~~~sh
node --import tsx scripts/inventory-identity-preflight.ts --help
node --import tsx scripts/inventory-identity-preflight.ts --all
node --import tsx scripts/inventory-identity-preflight.ts --workspace "$WORKSPACE_ID" --project "$PROJECT_ID" --details
node --import tsx scripts/test-inventory-migration.ts
~~~

Set INVENTORY_PREFLIGHT_DATABASE_URL through the approved local environment. The preflight uses one read-only repeatable snapshot. A database-wide run fails closed when RLS can hide data. Explicit project mode records the selected visible scope and cannot claim cross-project coverage. The report checks within-project, within-workspace and cross-workspace normalized SKU groups, differing UUIDs and units, raw case/space and invalid values, GTIN duplicates/check digits/leading zeros, free unit spellings and historical references.

The actual historical rehearsal used an isolated synthetic database. It found two article UUIDs, one normalized SKU group with different spellings and units, one normalized GTIN collision group with two invalid check digits, two leading-zero GTINs and one outer-space variant. The complete before/after record snapshots matched. They included two positions (one reserved), one movement, one offer, one sale line (one reserved), one delivery, one issued invoice, two shipments and one return. Competing raw writes against the guarded new path yielded one successful insert and one SKU conflict. The legacy insert of a free SKU, redacted CLI output, explicit project results and denied global read also passed. Synthetic preflight unit tests cover cross-project and workspace groups. No representative production data was available for this review.

## Schema, API and editor

- [Additive migration](../../../packages/db/prisma/migrations/202612020001_inventory_identity_units/migration.sql) and [Prisma schema](../../../packages/db/prisma/schema.prisma) add InventoryArticle.baseUnitCode and the scoped InventoryUnit, InventoryArticleUnit and InventoryArticleIdentifier tables. Composite tenant keys and FORCE RLS apply. Existing master/stock identity and historical fields are untouched. The migration does not add a master SKU unique constraint over the grandfathered records. New writes use a transaction-scoped project advisory lock and a fresh conflict check. The new, empty alternate table also enforces its own canonical key index.
- [Article service](../../../apps/api/src/modules/inventory/articles.ts), [identifier validation and lookup](../../../apps/api/src/modules/inventory/identifiers.ts), [exact unit service](../../../apps/api/src/modules/inventory/units.ts), and [routes](../../../apps/api/src/modules/inventory/routes.ts) keep the existing Inventory permissions, module gate and optimistic version checks. Article PATCH accepts identifier and unit collections through the same transaction. The new routes cover exact code lookup, article quantity conversion, and project unit list/create/update/delete. The existing list search adds alternative and scanner-equivalent terms. OpenAPI changes are confined to Inventory and the separate public API v1 spec is unchanged.
- [Quick and full article fields](../../../apps/web/src/modules/inventory/article-details.tsx), [identifier and unit editor](../../../apps/web/src/modules/inventory/article-identifiers-units.tsx), [unit catalog dialog](../../../apps/web/src/modules/inventory/unit-catalog-dialog.tsx) and [draft hook](../../../apps/web/src/modules/inventory/article-drafts.ts) preserve one versioned draft and show validation/conflicts. Users can select the base unit, manage primary and alternative codes, define allowed additional units and inspect exact conversion. Category navigation, multi-assignment and personalized columns keep the existing behavior.

## Release and recovery

1. Obtain representative read-only access and run the complete preflight for the approved release scope. Record the role and scope, and keep the affected IDs and business data in the approved evidence surface. Legacy conflicts need explicit owner decisions. Do not silently repair them, add a master unique constraint or group records by SKU.
2. Review a restorable backup, the controlled release and the approved schema input hash using the [Coolify deployment procedure](../../deployment/COOLIFY.md). The additive migration preserves historical conflicts. Measure the transactional index and DDL lock window on a representative restore. Confirm the integration window for older writers. Once the migration installs its guards, a formerly accepted malformed new GTIN or duplicate new SKU can fail on an older binary too.
3. Apply schema and grants before running the new API and UI. Check old identifiers, position/ledger totals and historical snapshot references before and after the migration, then exercise the AP01.1 routes and list/full views with approved synthetic fixtures. A binary rollback retains the additive schema and grants. Reconcile writes and rehearse a restore before considering database reversal.
4. Production migration, deployment and the non-synthetic preflight remain release steps. The reviewed local schema input hash is 9e8d970bee448cf2c24f2fc225710f4bda55b074aeae7fcda655eb883938c87e. The release requires its own approved hash. A stricter master-unique constraint is a later step after the intended namespace is verified conflict-free and owners reconcile old records.

## Verification and AP01 progress

The final local regression run passed 167 Vitest cases in 16 files, including the AP00 suites, six preflight cases and seven cases in the reviewed route-role matrix. The historical migration rehearsal passed on the completed migration. Chromium in the local production build passed all seven Inventory cases, including the two new AP01.1 scenarios and populated small-screen checks. Lint, typecheck, build, Prisma validation and the Framework Check passed. The full monorepo suite and a representative production preflight were not part of this verification.

The [updated implementation status](implementation-status.json) tracks current evidence. The overall AP01 denominator is 148 requirements (592 layer assessments). The following counts are specific to AP01, using the existing status semantics.

| Layer | Missing | Partial | Implemented | Verified | Not applicable |
| --- | ---: | ---: | ---: | ---: | ---: |
| Database | 123 | 14 | 2 | 9 | 0 |
| Backend | 123 | 12 | 2 | 11 | 0 |
| Frontend | 129 | 7 | 5 | 7 | 0 |
| Tests | 127 | 10 | 0 | 11 | 0 |

AP01 has 5 fully verified requirements after this slice, up from 3 in AP00. Planned slices and production conditions remain explicitly recorded in the item status notes.

[Generated catalog report](audit/ap01-1-progress.md) covers the entire 598-item catalog. The editable Excel snapshot is generated via the same export workflow and validated with a no-change reimport.

Next increment after AP01.1 should extend the existing category/primary-assignment and manufacturer/brand relationships under the approved scope. Start with the shared party/contact decision and preserve existing category IDs and reference boundaries. [AP01 plan](implementation-plan.md)
