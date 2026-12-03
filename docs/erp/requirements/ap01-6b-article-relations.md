# AP01.6b article relations

Inventory owns links between existing sellable article identities, including concrete variants and AP01.6a trade sets. A link can describe an accessory, spare part, alternative, cross-sell, up-sell or compatible article. The item master continues to own the native successor reference used by ART-022 and REL-009.

## Relationship rules

| Relationship | Direction | Variant group default | Typical use |
| --- | --- | --- | --- |
| Accessory | Source to target | Yes | An add-on that can accompany the source. |
| Spare part | Source to target | Local only | Individual part and service lookup. |
| Alternative | Source to target. A reciprocal alternative comprises two explicit directed edges. | Local only | A replacement candidate for a Sales draft. |
| Cross-sell | Source to target | Yes | A related article to add as a separate draft line. |
| Up-sell | Source to target | Yes | A candidate with a different offering or specification. |
| Compatibility | One canonical pair, read in both directions. | Local only | A direct documented fit between the two articles. |

The same two articles can have distinct relationship kinds. Duplicate edges of the same kind and self links are rejected. Compatibility is recorded pairwise. A link between A and B together with a link between B and C makes no claim about A and C. Reverse usage exposes the relationship from the target's record.

The relation tables reference project and workspace scope as well as each article or source group. A concrete variant is a regular article-side identity. Compatibility canonicalizes its pair before writing, which makes the database uniqueness rule independent of the order in which the user selected the two articles. Version checks and the existing scoped project advisory transaction protect concurrent edits. Removal edits the relation and preserves the article identities and their operational references.

## Inheritance and provenance

Accessory, cross-sell and up-sell group assignments can be inherited by a child. The effective view resolves the current group at read time. It combines eligible group assignments with individual rows, collapses duplicate kind–target pairs and gives the individual relationship precedence. A child can replace inherited values for one eligible type with local values, merge the local and inherited values, or restore inheritance. An exclusion is identified by the child, kind and target, so removing and later recreating a group assignment keeps the child's decision. A parent relationship that would target the same child is suppressed in the effective child view. Existing variant membership keeps its group defaults when the group is inactive, following AP01.5c. Archiving an individual group relationship removes it from the effective projection.

Spare parts, alternatives and compatible pairs belong to their concrete articles. The inherited projection uses row-level security and applies filters before pagination. Relationship provenance, reverse usage and component discovery share this projection. An article's lifecycle, files, stock balances and reservations continue to use their existing owner contracts. The [AP01.5c field matrix](ap01-5c-variant-inheritance.md#field-matrix) records the inheritance boundaries.

## Inventory and Sales

The Inventory Relations section works through the shared article draft in the article page and quick view. Users can inspect the effective and local relation, navigate to the linked record, review inbound use and manage supported group defaults and exclusions. Existing Inventory role, module and project gates apply to these actions. File previews and media releases keep the file and media authorization checks of their original record.

Sales applies the relationship as an explicit action to a draft. The user can add a candidate or replace the selected line through the existing Sales draft controls. The normal Sales draft and offer paths continue to validate item identity, sales eligibility, quantity, unit, price, tax, document text and the warehouse context where a physical position or trade set requires it. This preserves issued documents, accepted offers, orders and their frozen AP01.6a bill-of-materials snapshots. The relationship records provide a candidate for the selected action and do not write stock, reservations, movements or BOM definitions.

See the [API contract](../../API_CONTRACT.md#inventory-article-relations) for route methods, input fields, role checks and the bounded Sales projection.

## Production prerequisites

Read-only preflight on 3 December 2026 confirmed the healthy Coolify VM102 Git application on AP01.5c commit `214de2c06294a0aa613568192e072eb255e3b036`. Its latest deployment completed on 2 December at 19:59 CET. The journal shows AP01 migrations `202612020001` through `202612020014` finished in order, and zero unresolved migrations. The local base is AP01.6a commit `4122d87e`. Its trade set migration `202612030001_inventory_trade_sets` precedes `202612030002_inventory_article_relations` in the candidate chain. The [aggregate preflight](../../../scripts/inventory-article-relations-preflight.sql) is safe for the older production schema.

The regular encrypted offsite archive `orbit-20261203T020001Z.dump.age` completed at 03:00:46 CET and contains 731,015,366 bytes. Its verified SHA-256 is `2e78942270d293b97b8259b746a36b81fb17dc5e8bbf06caa699fcbc90befd32`. The current production preflight found 168 active database files with matching blob rows and two Finance invoice rows that match the checkpoint's recorded digests. The archive is a rehearsal checkpoint and preserves its own captured rows and encrypted file contents. A cutover needs a new backup with the writes since that checkpoint included.

Before release, verify the journal and existing schema hash, take an authorized fresh encrypted offsite backup, and rehearse the exact ordered schema and current role grants on a new isolated target. Verify persisted records, file contents and SQL lock impact. Complete the approved Coolify schema guard change before pushing a candidate to main, whose webhook starts the deployment. The [Coolify runbook](../../deployment/COOLIFY.md) and [backup and recovery runbook](../../BACKUP_RESTORE.md) define the production procedure.

Use a separate release approval for the schema and image. If a rehearsal step fails before commit, roll back its transaction and verify the preceding schema and the recorded hashes. For a live failure, fence writes and reconcile accepted Sales and trade-set obligations before selecting a compatible image or a reviewed forward repair. Preserve both migration versions in the journal once they are committed.

## Catalog and acceptance

The six primary IDs are REL-006, REL-007, REL-008, REL-010, REL-011 and REL-012. The acceptance work covers the existing native successor, dynamic inheritance and commercial BOM flows. Use the [implementation status](implementation-status.json) for layer-specific evidence and the [progress report](audit/ap01-6b-progress.md) for catalog totals.
