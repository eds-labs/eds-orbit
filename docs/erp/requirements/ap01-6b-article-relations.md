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

Spare parts, alternatives and compatible pairs belong to their concrete articles. The inherited projection uses row-level security and applies filters before pagination. Relationship provenance, reverse use and Sales recommendations use the effective relationship projection. BOM component discovery stays with the AP01.6a BOM contract. An article's lifecycle, files, stock balances and reservations continue to use their existing owner contracts. The [AP01.5c field matrix](ap01-5c-variant-inheritance.md#field-matrix) records the inheritance boundaries.

## Inventory and Sales

The Inventory article page and quick view share one versioned relation draft. Saving relations and changing unrelated article master fields are separate optimistic writes under the article revision. The editor advances its sibling draft only after a successful local write. Users can inspect the effective and local relation, navigate to the linked record, review inbound use and manage supported group defaults and exclusions. Existing Inventory role, module and project gates apply to these actions. File previews and media releases keep the file and media authorization checks of their original record.

Sales applies the relationship as an explicit action to a draft. The user can add a candidate or replace the selected line through the existing Sales draft controls. The normal Sales draft and offer paths continue to validate item identity, sales eligibility, quantity, unit, price, tax, document text and the warehouse context where a physical position or trade set requires it. This preserves issued documents, accepted offers, orders and their frozen AP01.6a bill-of-materials snapshots. The relationship records provide a candidate for the selected action and do not write stock, reservations, movements or BOM definitions.

See the [API contract](../../API_CONTRACT.md#inventory-article-relations) for route methods, input fields, role checks and the bounded Sales projection.

## Production prerequisites

Read-only preflight on 3 December 2026 confirmed the healthy Coolify VM102 Git application on AP01.5c commit `214de2c06294a0aa613568192e072eb255e3b036`. Its latest deployment completed on 2 December at 19:59 CET. The journal shows AP01 migrations `202612020001` through `202612020014` finished in order, and zero unresolved migrations. The local base is AP01.6a commit `4122d87e`. Its trade set migration `202612030001_inventory_trade_sets` precedes `202612030002_inventory_article_relations` in the candidate chain. The [aggregate preflight](../../../scripts/inventory-article-relations-preflight.sql) is safe for the older production schema.

The regular encrypted offsite archive `orbit-20261203T020001Z.dump.age` completed at 03:00:46 CET and contains 731,015,366 bytes. Its verified SHA-256 is `2e78942270d293b97b8259b746a36b81fb17dc5e8bbf06caa699fcbc90befd32`. The current production preflight found 168 active database files with matching blob rows and two Finance invoice rows that match the checkpoint's recorded digests. The archive is a rehearsal checkpoint and preserves its own captured rows and encrypted file contents. A cutover needs a new backup with the writes since that checkpoint included.

The archive was restored in 13.63 seconds into a new network-disabled PostgreSQL container with the running production image. Both migrations were rehearsed in transactions that rolled back and then committed in order on the isolated copy. The checkpoint's article, inventory, Sales and accounting fingerprints matched, including all 166 encrypted file blobs. The role rehearsal verified three tables with enabled and forced row security, an invoker-rights effective view, and column-level protection for relationship identity. The application role could read the scoped projection. The auth role lacked access to the relation tables and view.

The AP01.6a rehearsal held exclusive DDL locks on InventoryArticle, FinanceSaleOffer and FinanceSaleLine. Its observed statement time on the restored checkpoint was 12.14 ms. AP01.6b held `ShareRowExclusiveLock` on InventoryArticle, InventoryVariant and InventoryVariantGroup, with 20.26 ms observed across its rehearsal statements. A separate [synthetic PostgreSQL probe](../../../scripts/test-inventory-article-relations-migration.ts) held a competing article lock, observed cancellation at 126.92 ms with a 125 ms test budget, and confirmed schema and data rollback. The subsequent uncontended step took 5.13 ms and preserved the native successor, concrete variant, stock reservation, and historically committed set snapshot. These times describe the measured fixtures and host.

| Release input | SHA-256 |
| --- | --- |
| AP01.6a migration `202612030001_inventory_trade_sets` | `3509ca3fc3cddf643077fe777287e51f49cc8ee51a07ef03a56a084b7dbcf5f4` |
| AP01.6b migration `202612030002_inventory_article_relations` | `9a3078a50b216ef8a8df2777a4d0dec3c049060e184b897b10f39ac0e3cc021f` |
| Combined candidate schema approval input | `3e7a4357cd92ec2b86bb2fe5be0957addeea447be521e58671efd0a09ce9a150` |

Before release, verify the journal and existing schema hash, take an authorized fresh encrypted offsite backup, and rehearse the exact ordered schema and current role grants on a new isolated target. Verify persisted records, file contents and SQL lock impact. Complete the approved Coolify schema guard change before pushing a candidate to main, whose webhook starts the deployment. The [Coolify runbook](../../deployment/COOLIFY.md) and [backup and recovery runbook](../../BACKUP_RESTORE.md) define the production procedure.

Use a separate release approval for the schema and image. Recovery depends on the state at failure.

- **DDL before commit.** Roll back the active transaction and verify the preceding schema, migration journal and record fingerprints.
- **Committed schema before first use.** Verify that the relation, policy and exclusion tables are empty and that no new commercial state depends on AP01.6b. With a reviewed cutover, return the application to a compatible AP01.6a image while retaining the additive schema and committed journal entries.
- **Committed schema after first use.** Fence writes, reconcile new relations and revised or accepted Sales offers, and preserve the relationship, audit and order history. Prefer a reviewed forward repair. An approved restore or cutover must agree how to preserve or reconcile writes made after the backup checkpoint.

## Verification

| Acceptance | Evidence |
| --- | --- |
| AC01–AC05 | [Inventory PostgreSQL and HTTP suite](../../../apps/api/tests/inventory-article-relations.integration.test.ts) covers directional and incoming links, distinct kinds on the same pair, explicitly reciprocal alternatives, one concurrent canonical compatible pair, absence of transitivity and native successors. |
| AC06–AC11 | The Inventory API suite exercises live group changes, typed persistent exclusions, individual precedence, merge and replace, restoration, self suppression, excluded relation kinds and version conflicts. |
| AC12–AC13 | [RLS matrix](../../../apps/api/tests/rls-matrix.integration.test.ts) passed 25 tests and the [route access matrix](../../../apps/api/tests/access-matrix.integration.test.ts) passed seven. The Inventory scenarios check project and role gates, media context, and read-only warehouse availability. The normalized OpenAPI diff added four paths and six operations while preserving existing declared routes. The migration probe checks that relation writes leave stock, reservations, variant data and commercial snapshots intact. |
| AC14–AC18 | [Sales PostgreSQL and HTTP suite](../../../apps/api/tests/sales-article-relations.integration.test.ts) checks scoped deduplicated suggestions, sales eligibility, ordinary offer revisions, immutable documents and AP01.6a set fulfilment. The combined Inventory, Sales and AP01.6a fulfilment suite passed 15 tests. The final targeted PostgreSQL run passed 30 cases across relations, trade sets and the existing Sales operations. The optimized [Sales relation](../../../apps/web/tests/sales-article-relations.spec.ts) and [trade-set](../../../apps/web/tests/sales-trade-sets.spec.ts) Chromium scenarios both passed, including explicit add/replace actions and unchanged accepted drafts. |
| AC19 | Both [Inventory Chromium scenarios](../../../apps/web/tests/inventory-relations.spec.ts) passed. They cover shared quick/detail drafts, keyboard interactions, group precedence, reverse navigation, and compatible-pair editing and archival from either endpoint. The Inventory browser regression completed nine cases in total. |
| AC20 | The Inventory and Sales suites verify pagination, filter ordering, stable identities and deduplication. The reproducible local Inventory benchmark uses 80 links across 64 target identities, with 16 shared cross-sell targets. Twelve HTTP samples at a page size of 16 had a 25.68 ms median and a 27.84 ms maximum. |
| AC21 | Eight earlier PostgreSQL migration probes and the AP01.6b probe passed. They cover the earlier scoped data models and current grants, native successors, variant inheritance and historical trade set snapshots. The isolated production archive rehearsal is recorded above. |
| AC22 | The reviewed status export and isolated Excel import reproduce all 598 IDs, original cell records and review data. See the [progress report](audit/ap01-6b-progress.md). |

Run the relation-specific benchmark and migration probe in a worktree-scoped local environment.

```sh
ORBIT_AP016B_RELATION_BENCHMARK=.runtime/ap016b-relation-benchmark.json pnpm exec vitest run apps/api/tests/inventory-article-relations.integration.test.ts
node --import tsx scripts/test-inventory-article-relations-migration.ts
```

The full Vitest manifest at `f9f89f94` ran across four isolated PostgreSQL and Redis namespaces. The reports reconcile to 773 files and 8,726 cases, with 8,716 passed, nine skipped and one failed. Two benchmarks were opt-in. The AP01.6b relation benchmark was also run separately. Seven live n8n cases require a configured external fixture. The single failing legacy Sales assertion expected the older response shape without the new sale unit. The corrected expectation passed in the 30-case Sales rerun at `b7bad571`. That revision also passed lint, typecheck, Framework Check, the production build and the focused optimized Chromium cases after the Sales editor changes. The complete manifest was run at `f9f89f94`; the changes after that snapshot were checked by the targeted reruns.

The Python suite passed 26 tests. The standard marketing migration profile passed in a disposable local database with the candidate grants.

## Catalog

REL-006, REL-007, REL-008, REL-010, REL-011 and REL-012 are verified across all four review layers. AP01 rose from 91 to 97 of 148 fully verified requirements. Native successors and the existing verified inheritance and commercial BOM functions passed regression checks. REL-005 continues to depend on a supported cost source. The [implementation status](implementation-status.json) records evidence for each layer and the [progress report](audit/ap01-6b-progress.md) presents catalog totals.
