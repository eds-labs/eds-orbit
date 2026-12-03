# AP01.5c variant inheritance

This slice extends the Inventory variant group introduced in AP01.5b and the media model in AP01.4d. The group is a real, non-orderable parent. Each child retains its existing Inventory article identity, combination and operational lifecycle. The target environment is an isolated local worktree on `18a184d9`. The migration and authorization changes are high-risk.

## Field matrix

| Fields | Resolution and permitted child states |
| --- | --- |
| UUID, SKU, GTIN, scan identifiers, manufacturer part number | Individually owned. The generator can propose values under its existing identity checks. |
| Canonical operational name and SKU search | The saved article name remains authoritative operationally. Localized product names may use the group as a language fallback. |
| Manufacturer, brand, item group | Own concrete value, explicit empty, or dynamic group default. Absent legacy overrides use the default when configured. |
| Country of origin, customs code and system | Own value, explicit empty, or dynamic group default. Resolve customs code and system as one editable pair. |
| Category and tag links | Union individual additions and group links, subtract explicit inherited exclusions. Individual links take precedence over group exclusions. A child can suppress the inherited set. |
| Accessories, cross-sells and up-sells | AP01.6b resolves group defaults dynamically. For each kind, the child can merge or replace, exclude a stable target or restore inheritance. Spare parts, alternatives and compatibility remain local. See [article relations](ap01-6b-article-relations.md#inheritance-and-provenance). |
| Primary category | Individual selection or eligible group primary. An excluded group primary yields no primary and a visible conflict. |
| Technical values | Fixed axis members first. Then own value, intentional empty, group value, and category proposal. Category proposals stay unsaved. |
| Shared localized name, short/long/technical/sales/purchase/internal copy, keywords and SEO | Resolve by requested language before project language, with child before group within each language. Deliberate empty stops fallback. Internal and purchasing fields remain in their own projections. |
| URL slug | Unique per article and language. |
| Images | Direct child, matching scoped options and generic group sources. Stable assignment exclusions, group replacement and main-image policy are independent controls. |
| Documents and videos | Child and group assignments, with per-use exclusions. Versions remain owned by the original assignment. |
| Product Safety decisions, warning revisions and declaration coverage | AP01.7a keeps these records with the concrete article. A scoped check can use the effective manufacturer's contacts and eligible media under their existing rules. The record's own warning locale, responsible-party choice, CE decision and explicit evidence coverage govern the result. See [Product Safety](ap01-7a-product-safety-evidence.md). |
| AP01.7b registrations, battery, transport, energy, restrictions and recalls | Concrete variant identities and explicit article coverage. Existing set fulfilment checks the frozen component IDs. [Regulatory data and holds](ap01-7b-registrations-restrictions-recalls.md). |
| Stock, locations, reservations, movements, type, lifecycle, condition, approvals, price, currency, selected tax class, units, successors, internal operational note | Individually owned. Tax and pricing remain governed by their commercial and accounting contracts. |

## Resolution, revisions and data quality

The group stores scoped defaults and associations separately. The sellable article retains typed local fields and links. Views `InventoryEffectiveArticleMaster`, `InventoryEffectiveArticleCategory` and `InventoryEffectiveArticleTag` run with the invoker's rights under RLS on the source tables. They provide deduplicated and current values for list filters, sort keys, category facets and source lookups. The original article and category edit contracts still read and write local assignments. A dedicated variant panel exposes local and effective contexts and can reset an override, store an explicit blank, exclude a shared link or suppress a whole inherited set. A matching local link remains an individual addition. Exclusion identity survives removal/readdition of a group link. The effective primary remains a member of the effective set. Excluding the sole inherited primary leaves it unset with a conflict notice.

Group master and technical edits use the group revision. Child classification suppression compares both article and group revisions. Local text saves compare the saved article version and the fingerprint of the shared locale row versions when the editor was opened. Group text saves compare the selected locale version. Media association and gallery edits use fingerprints of their applicable sources. Group edits never rewrite children. Missing legacy values have no inferred source. Explicit AP01.4d media attached to a group are eligible as group defaults from the new resolver.

Technical values use the existing typed definition, unit, translation and option contracts. The fixed variant axes are drawn from the actual combination. A zero value, false, a deliberate empty selection and an absent value have different semantics. Group and child impact checks use effective category paths with cumulative required attributes. The group master preview compares quality in a savepoint and rolls back the hypothetical changes. A new failure on an active child blocks an incompatible shared edit. Existing problems remain visible for correction.

## Text, Sales and purchasing

Group copy uses the same restricted OrbitDoc and locale validation as article copy. The ordered chain is child requested, group requested, child default, group default and eligible canonical name. Null resumes fallback and deliberate empty text, keywords or an empty OrbitDoc stop it. Group names do not overwrite the canonical operational article name or its unique slug. The Sales and Purchasing projections request only the name and their respective description. No internal description or other purpose value enters these projections. The existing Sales snapshot captures resolved values when a new offer is saved. The existing WinAnsi limitation remains part of ART-028.

List content summaries use shared localized descriptions and SEO values. Search considers normalized inherited group name and keyword terms when the child's corresponding field is absent. The child retains one independently managed localized slug. Master, category and tag filters run before pagination, and category facets count each child at most once per category.

## Options, documents and access

Option images reference an existing group assignment and a valid option on one of that group's immutable axes. The order and optional primary within an option are local to the group. Cross-axis priority is configurable, with the immutable definition code order as the default. Selection is child image, matching options, then generic group. One stored file wins once for images and one logical asset wins once for documents and video. The winning assignment supplies its localized metadata. An option-mapped image is grouped under its matching choice rather than shown as a generic group image. The first marked candidate wins as main. The child can replace inherited images, explicitly suppress the main image, or exclude a stable individual source. Excluding safety-related documents produces a review indication for AP01.7.

Original assignment/version pairs remain under the Inventory and Platform access rules. Inherited previews and downloads require membership in the effective child view and recheck inclusion after retrieving bytes. The parent release remains a release of that exact parent version. The child view creates no release. Data sheets can use eligible and approved inherited materials under the authenticated flow. A resulting data sheet with inherited material is internal so a source grant cannot extend to a child deliverable. Existing immutable bytes and released version IDs are preserved.

## Lists, browser and performance

Filters and sort execute before pagination. Effective category and tag relations are deduplicated in PostgreSQL. The variant attribute data-quality read batches one group at a time, and the media gallery projection is selected for each page unless a media filter requires earlier evaluation. The group overview exposes individual deviations and effective attribute quality. Generator previews show the shared data classes, missing required definitions and applicable image versions with their order, provenance and main image per combination. The options editor shows the effective gallery of a saved child with source labels and main image.

The local benchmark in `inventory-localized-content.integration.test.ts` creates 240 synthetic children in six groups sharing one manufacturer. Six 40-item pages returned 240 distinct IDs. A cold query hit a JIT compilation outlier in the development database. The list therefore disables JIT for its own request transaction. With this adjustment the measured median was 141.9 ms and the slowest of the six pages took 147.1 ms. The fixture and timing are reproducible by setting `ORBIT_AP015C_BENCHMARK_OUTPUT` to an ignored local output path. These times describe this data and host.

## Migration and later release

The read-only production check on 2 December 2026 confirmed main and Coolify running `18a184d9`. The journal had successful, matching checksums for `001` through `010` and zero unresolved migrations. The aggregate found one article and one category link, no variant groups/children or Inventory media versions, and 166 active files with database blobs. [Aggregate preflight](../../../scripts/inventory-variant-preflight.sql)

Migrations `011`–`014` add scoped relations, views and update grants. No historical article, combination, stock, document or media rows are rewritten. The PostgreSQL migration probes preserve the previous relationships and cover project cascades. The local file restore also verified two original versions, their current and predecessor pointers, exact decrypted bytes, SHA-256 and wrong-key refusal.

A later release needs explicit approval under the [Coolify runbook](../../deployment/COOLIFY.md). Rerun the preflight, take a fresh protected backup including the referenced encrypted content and independently recoverable key, and rehearse the exact approved migrations with measured locks on a restored isolated target. Verify existing record fingerprints, original bytes and version/release controls after the rehearsal. Before a compatible image rollback, freeze writes to shared data and review how the earlier image displays children once there are inherited values. Retain the additive schema and use reviewed forward fixes or an independently approved recovery.

| Migration input | SHA-256 |
| --- | --- |
| `202612020011_inventory_variant_attributes` | `fbb12967c785e937faa02e6ace5c63962bd6425f0cc2a4bc0c4e40faa8835ab4` |
| `202612020012_inventory_variant_media` | `eb6e83ce8f33a8026c04a4919ae53ffaa9e28904ec7366b53f8299c7ea6be271` |
| `202612020013_inventory_variant_content` | `57e18e348c0894aa46af442efcb6858a7aee525ccdc18b5fc2952cea137f3807` |
| `202612020014_inventory_variant_master` | `e1056f0934397b8af1d8e4f8de32497ff1779228d72477163e749a2b16140896` |
| Combined schema approval input | `5c90d92aa1297c50c36812c3f14609a0dd61f95b0c33dd928995d33ded81b3c5` |

## Catalog review

MER-017 is verified in the database, backend, frontend and tests. The seven-ID review includes existing MER-010 through MER-014 and MER-016 regression evidence. AP01 now has 87 of 148 fully verified requirements. The catalog retains all 598 IDs and the original source workbook. Exporting and importing into a fresh isolated catalog reproduced the canonical requirement and review records. [Catalog review](implementation-status.json) · [Progress report](audit/ap01-5c-progress.md)
