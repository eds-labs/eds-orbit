# AP01.5b Sellable article variants

## Baseline and ownership

AP01.5b builds on AP01.5a commit `826a57eea70aa90fb416b57840277eafaa5ecae6`. Inventory owns variant groups, their axes and the relationship to sellable articles. The groups have their own workspace and project scope. The existing Inventory licence and permissions govern the group and article workflows. [AP01.5a typed article attributes](ap01-5a-typed-item-attributes.md) · [AP01.1 identity and units](ap01-1-identity-units.md)

## Identity and combination rules

| Record | Identity and purpose |
| --- | --- |
| `InventoryVariantGroup` | Stable, scoped parent identity with a project-local code, name, base unit, active state and version. The parent describes a family and has no article, position or order-line identity. |
| `InventoryArticle` | Each sellable child receives its own article UUID and its own SKU. An optional GS1 GTIN uses the same identifier rules as an ordinary Inventory article, including preservation of leading zeroes. A child can use the established Inventory article and stock position workflows through its own UUID. |
| `InventoryVariant` | A scoped association between one child article and one group, including the canonical option UUIDs that identify this child's combination. |

A group has between one and five immutable axes. The group code and base unit are also fixed at creation. The group name and active state are versioned. At creation, each axis requires a typed single-choice definition that is active and enabled for variants. Canonical axis order is by definition UUID. A combination has exactly one option UUID for each axis in that order. Each option has to belong to the matching scoped definition. Two selections in different display orders with the same axis and option pairs resolve to the same combination. Translations, names and display order can change without altering group or child identity. A database constraint enforces uniqueness of the option tuple per group. The insert checks validate one active option from each matching scoped definition. Existing article creation enforces the project SKU and GTIN rules for new articles. [Migration](../../../packages/db/prisma/migrations/202612020006_inventory_variants/migration.sql) · [Prisma schema](../../../packages/db/prisma/schema.prisma)

An additive migration leaves existing article UUIDs, identifiers, positions and historical references in place. AP01.5b creates explicit group and child relationships. Group archival prevents further generation and preserves existing children and combinations. Historical choices remain readable after option or axis deactivation. An active group's existing combination can be replayed after its option is archived. New combinations require active definitions and choices. Moving children between groups and rewriting an established combination are outside this workflow.

## Generation and typed values

The preview computes up to 100 combinations from the selected options and identifies combinations already present. The operator selects rows for generation and supplies each new child's SKU and optional GTIN. Apply validates up to 100 selected rows again within one transaction. Repeating the same combination with the same SKU reuses the established child. A GTIN supplied on a replay has to match the stored GTIN. Replay preserves the child metadata and conflicting identities fail. [Inventory service](../../../apps/api/src/modules/inventory/variants.ts) · [Generator](../../../apps/web/src/modules/inventory/variant-generator.tsx)

The fixed axis values are written alongside article creation and are available through the existing typed attribute filters. Child-specific values outside the group's axes use the ordinary article editor and its validation. Each child can hold stock through its own position references. The parent has no stock balance of its own. [Article attribute write guard](../../../apps/api/src/modules/inventory/article-attributes.ts) · [Article variant detail](../../../apps/web/src/modules/inventory/article-variant.tsx)

## Boundaries

| Requirement | AP01.5b scope |
| --- | --- |
| `MER-010`, `MER-011` | A grouped parent and separately addressable sellable children with immutable combinations. |
| `MER-012`, `MER-013` | Preview and selected generation with distinct child SKUs and optional GTINs. |
| `MER-014` | Existing position and movement contracts use the child article UUID. |
| `MER-015` | Variant pricing needs the AP03 price resolver and historical document snapshots under `PRE-023`. |
| `MER-016` | Variant pictures depend on the Inventory article media relationship under `MED-001`. |
| `MER-017` | Group axes provide identity values. Dynamic inheritance and explicit empty or override behavior for parent values remain a separate contract. |
| `MER-018` | Channel-specific option and attribute mappings remain with the AP06 connector under `EC-012`. |

`ART-011` covers the broader article type system, and `ART-012` and `ART-013` cover general lifecycle and sale eligibility. The variant group has its own lifecycle and child creation policy within Inventory.

### Inventory routes

Paths are relative to the existing project-owned Inventory API.

| Path | Operation |
| --- | --- |
| `/variant-axes` | Read available single-choice axes and their localized options. |
| `/variant-groups`, `/variant-groups/:id` | List and create groups, read group details, rename or archive the group with its current version. |
| `/variant-groups/:id/preview`, `/variant-groups/:id/apply` | Preview option combinations and create selected variants using the current group version. |
| `/articles/:id/variant` | Read an article's group and its fixed combination. |

## Verification by requirement

The local API suite passed 10 cases, including five new cases for variants. It covered scoped single-choice definitions, localized choices, order-independent bounded preview, concurrent replay, transactional rollback, scanner-key collisions, leading-zero GTIN, read-only axis values, independent non-axis edits, archival, versions and Inventory permissions. It booked 3 and 8 units against different child UUIDs at the same location and checked both balances independently. [API cases](../../../apps/api/tests/inventory-attributes.integration.test.ts)

The new PostgreSQL history rehearsal compared complete row snapshots of 22 populated AP01.5a tables before and after the migration. It also checked the unique combination under a concurrent insert, same-scope references, immutable identity and row-level restrictions with the application and auth roles. [Migration rehearsal](../../../scripts/test-inventory-variant-migration.ts)

The local optimized Chromium build passed the variant case. It exercised explicit selection and generation, child and group navigation, retained focus, immutable axis controls, leading-zero GTIN, archival and access to historic combinations. It displayed separate child balances of 3 and 7 units at the same location. Layout was checked at 320, 390 and the 761-pixel desktop boundary. All 19 Inventory browser cases passed across the bundled run and an isolated repeat of an existing direct-link case after its temporary fixture path was corrected. Prisma validation, OpenAPI generation and the optimized build passed. [Browser case](../../../apps/web/tests/inventory-variants.spec.ts)

`MER-010` through `MER-014` are verified in all four layers for this local slice. `ART-011` is partial for the explicit variant role. The wider article type and sellability contracts remain covered by their own requirements. AP01 now has 49 fully verified requirements out of 148. [Layer evidence](implementation-status.json) · [Progress report](audit/ap01-5b-progress.md)

Catalog validation passed with 598 IDs. All 26 Python tests passed, including 11 catalog checks. The export preview proposed zero additions or updates. An isolated import restored all 598 requirement records and the byte-identical versioned status. Both exported worksheets retained every ID, filters and frozen panes. The archived original workbook retained its original bytes.

## Local verification and release

The local regressions passed 208 tests across 22 files, including the separately repeated access and row-level security matrices. The row-level security matrix checks populated groups and children in separate projects and the exact database grants. All 26 Python tests, lint, type checks, the Framework check and both Compose checks passed. [Access matrix](../../../apps/api/tests/access-matrix.integration.test.ts) · [Row-level security matrix](../../../apps/api/tests/rls-matrix.integration.test.ts)

All six historical migration test bodies passed. PostgreSQL's local server logging stalled on intentional SQL errors, so the repeat used logging thresholds scoped to the disposable test databases. The client received and asserted the original SQLSTATE codes. Deleting the temporary databases was deferred after PostgreSQL's local checkpointer stalled.

Prepare the repository's isolated local database for the current worktree and load its test environment before running the targeted test commands.

~~~sh
node scripts/test-db-for-worktree.ts
node --import tsx scripts/test-inventory-variant-migration.ts
pnpm exec vitest run apps/api/tests/inventory-attributes.integration.test.ts
pnpm exec playwright test apps/web/tests/inventory-variants.spec.ts --project=chromium
python3 scripts/erp-requirements/cli.py validate
python3 scripts/erp-requirements/cli.py report
~~~

`202612020006_inventory_variants` is additive and uses a ten-second per-lock timeout. The DDL adds two tables and scoped references to `Project`, `InventoryUnit` and `InventoryArticle`, then installs a trigger on `InventoryAttributeDefinition`. The trigger guards the definition kind and variant-axis flag for bound definitions. The migration has no article or position backfill. SQL SHA-256 is `85cbbf758c4e816fffb9fdd007ac3137b7633d0411ff61bec65d29c700d24b11`. The prepared schema input SHA-256 is `0c9c59629e28c597afcf3db1abc5df221319e6f10349d9805a1eced18c38924e`.

A production release needs a fresh production preflight, a recovery point and isolated rehearsal, lock checks on the referenced tables and trigger target, and explicit approval of the reviewed schema hash. An application rollback requires compatibility review. Retain the additive tables and existing identities if the new version has created variants. [Coolify deployment runbook](../../deployment/COOLIFY.md)
