# AP01.7a product safety and evidence

Inventory records product safety data, evidence and the result of a scoped completeness check. The implementation uses the existing article, manufacturer, business partner, contact and file identities. A regulatory profile specifies which inputs a selected workflow checks for a market and language. The configured completeness outcome expresses the state of those inputs in Orbit. Product classification, legal applicability and conformity decisions remain the responsibility of the appropriate operator.

## Regulatory context

Articles 9 and 16 of the General Product Safety Regulation inform the field design for product identification, manufacturer contacts, instructions and the responsible economic operator. Article 19 specifies information for covered distance offers, including a product picture, type and other identifier, and any applicable warnings in a language understood by consumers as determined by the Member State. A profile for a workflow that requires a picture must require an eligible release. [Consolidated regulation of 29 May 2026](https://eur-lex.europa.eu/eli/reg/2023/988/2026-05-29/eng/pdf)

The European Commission describes CE as applicable where the relevant harmonised product legislation requires it. Orbit records the applicability decision, marking and declaration for review. The operator assesses conformity, document validity and authority to apply the mark. [European Commission guidance on CE marking](https://europa.eu/youreurope/business/product-rules-compliance/general-product-compliance/ce-marking/index_de.htm)

## Product and party identity

Product Safety uses the concrete article UUID and SKU. The model or type and optional GTIN describe the selected product without changing its master identity. A concrete variant must resolve to its own article. A variant group does not replace that identity. GTIN and an identified eligible image can be required by the selected profile. A released image points to the exact approved media version and scope.

The manufacturer is the article's effective Inventory manufacturer and its scoped business party. Its postal and electronic contacts use the existing address and contact identities. The EU responsible party is an explicit business party reference selected for the safety context. A manufacturer's internal staff assignment remains the independent HER-009 responsibility. Structured validation distinguishes the manufacturer from the explicitly designated responsible party. An external-channel assessment contains the purpose-selected name, postal address and email fields. It remains a scoped Inventory response. The manufacturer editor prevents deletion of a referenced responsible-party address or contact. Editing the existing identity updates the source context for the next check.

A set article keeps its own safety context and evidence. Resolving its current or frozen bill of materials can identify component context. It does not derive the set's decision from the components' individual completeness. Where an existing commercial snapshot has concrete references, the system can reassess those identities against current data. Historical order dates do not become historical safety decisions.

## Warnings and CE evidence

Warning reviews preserve the original language, revision and stated applicability. The selected locale is evaluated literally. A blank value is still incomplete, even if another locale contains warnings. A documented decision that warning text is unnecessary is distinct from an absent decision.

CE applicability distinguishes required, not required and undecided. The record carries the reasoning and the applicable marking evidence. A PDF upload is an attachment. Eligibility requires reviewed metadata and coverage of the assessed article under the selected profile. Evidence coverage explicitly stores selected concrete articles, so adding a new variant to a group does not expand an existing declaration's coverage.

The evidence reference pins a particular InventoryMediaVersion. Later attachment versions do not change the evidence selected for an earlier successful check. Permission to use a private document as review evidence and release of its bytes are separate decisions. The external assessment returns evidence references only for eligible releases. Profiles that require published evidence use `released_declaration` to make its absence an issue. Media access follows the existing Inventory permissions and release scope.

## Persistence

| Record | Purpose |
| --- | --- |
| `InventoryProductSafety` | Current settings for one concrete article and optional references to a scoped business party, its address and its contact. |
| `InventoryProductSafetyRevision` | An append-only settings snapshot keyed by article version, with actor and time. |
| `InventorySafetyWarningRevision` | An append-only sequence for a concrete article and exact language, with optional translation source and draft or ready status. |
| `InventoryProductDeclaration` and `InventoryProductDeclarationArticle` | A declaration with fixed assignment, asset and file version and separately scoped concrete coverage rows. Archival retains the original links. |
| `InventorySafetyProfile` | Immutable revisions of a profile key with a market, language, channel and configured rules. |

All six tables use forced row-level security. The application role can append settings history, warning revisions and profile revisions. Declaration changes through the application role are limited to archival metadata. Existing articles are assessed when a workflow asks for a contextual check.

## Completeness and regulated data sheets

The contextual completeness result uses one validator for the Product Safety work area and opted-in data sheet workflow. A missing profile or context yields `not_checked`. A successful preview ties the assessment, source fingerprint and generated PDF bytes to the requested document. A protected write reevaluates the context before rendering and in the transaction that creates the file reference. A changed source invalidates the preview. Evidence, role and file checks apply again wherever the version or release is used.

The shared article quick and full detail flows use the existing scoped record editor. Existing Sales history, stock and ordinary data sheet paths retain their original semantics. Commerce publishing is a separate integration. CMP-014 records the implemented preflight work and retains the remaining publication scope.

## Production prerequisites

The read-only production check on 3 December 2026 found a healthy Orbit Git application on Coolify VM102 at AP01.5c commit `214de2c06294a0aa613568192e072eb255e3b036`, matching remote main. The AP01 journal shows successful migrations `202612020001` through `202612020014` and zero unresolved migrations. The local base is AP01.6b `ce58e002`. The candidate chain adds `202612030001_inventory_trade_sets`, `202612030002_inventory_article_relations` and then `202612030003_inventory_product_safety`. The [aggregate preflight](../../../scripts/inventory-product-safety-preflight.sql) reads the deployed predecessor schema.

The regular encrypted offsite archive `orbit-20261203T020001Z.dump.age` completed at 03:00:46 CET and contains 731,015,366 bytes. Its verified SHA-256 is `2e78942270d293b97b8259b746a36b81fb17dc5e8bbf06caa699fcbc90befd32`. The production sample has one Inventory article without an assigned manufacturer, two business parties and 168 active file rows with matching encrypted blobs. It has no Inventory manufacturer, native party address or contact, Inventory media version or Sales line available to exercise these new paths. The isolated rehearsal uses the 166-file checkpoint. The synthetic probes supply the historical document, media and party fixtures. A cutover needs a fresh authorized backup that includes subsequent writes.

Restore to a new network-disabled PostgreSQL container with the running production image took 13.86 seconds. The rehearsal rolled back and then committed each of the three migrations in order on the isolated copy. Article, Sales and accounting digests and the digests of the two business parties and all 166 stored encrypted file blobs matched the checkpoint. The [archive fingerprint](../../../scripts/inventory-trade-set-fingerprint.sql) and [business identity fingerprint](../../../scripts/inventory-product-safety-fingerprint.sql) return aggregate counts and digests only.

The isolated DDL rehearsals measured 10.47 ms for AP01.6a, 7.54 ms for AP01.6b and 11.68 ms for AP01.7a. The AP01.7a rehearsal held `AccessExclusiveLock` on BusinessPartnerAddress and BusinessPartnerContact while establishing the scoped key constraints and `ShareRowExclusiveLock` on InventoryArticle, InventoryMediaAssignment and InventoryMediaVersion. The [synthetic migration probe](../../../scripts/test-inventory-product-safety-migration.ts) measured cancellation at 134.22 ms with a 125 ms lock budget and verified preservation on rollback. The uncontended step took 8.71 ms on its local fixture. Timings describe the measured database and host.

| Release input | SHA-256 |
| --- | --- |
| AP01.6a migration `202612030001_inventory_trade_sets` | `3509ca3fc3cddf643077fe777287e51f49cc8ee51a07ef03a56a084b7dbcf5f4` |
| AP01.6b migration `202612030002_inventory_article_relations` | `9a3078a50b216ef8a8df2777a4d0dec3c049060e184b897b10f39ac0e3cc021f` |
| AP01.7a migration `202612030003_inventory_product_safety` | `78db65782d96e8f7c54b90871d5c1c0c561139a54a3970dfeb156c35128f9cbd` |
| Combined candidate schema approval input | `4187848a8d6b990ce6676ad00f5c9af47a7c2971a0d87874fa3a3bd5d1c67ca9` |

Follow the [Coolify runbook](../../deployment/COOLIFY.md) and [backup and recovery runbook](../../BACKUP_RESTORE.md). Review the exact candidate schema hash, verify the journal and take a fresh protected backup before production approval. A Git push to main starts the established deployment webhook.

- **DDL before commit.** Roll back the active transaction and verify the preceding schema, migration journal and record fingerprints.
- **Committed schema before first use.** Check the new safety tables, assessments and regulated data-sheet history. If the feature has not been used, an approved application rollback can use the compatible AP01.6b image with the additive schema and journal retained.
- **Committed schema after first use.** Fence the affected writers and reconcile assessments, published documents, audit events and relevant commercial history. Preserve evidence and referenced immutable file versions. Prefer a reviewed forward repair. An approved recovery or cutover must agree how to preserve or reconcile writes made after the backup checkpoint.

## Verification

| Acceptance | Evidence |
| --- | --- |
| AC01–AC05 | The [Inventory PostgreSQL and HTTP suite](../../../apps/api/tests/inventory-product-safety.integration.test.ts) exercises canonical parties and native contact identities, the separate manufacturer member, the purpose-limited contact projection and profile-defined identity requirements. The [Inventory browser suite](../../../apps/web/tests/inventory-product-safety.spec.ts) covers explicit party designation and article identity in the shared editor. |
| AC06–AC10 | The Inventory API suite exercises exact warning language, empty or draft text, explicit nonapplicability, decision history and unknown or decided CE status. The declaration and [data-sheet API](../../../apps/api/tests/inventory-datasheet.integration.test.ts) scenarios check how the configured profile evaluates evidence and PDF releases. |
| AC11–AC13 | Scoped variant coverage stays explicit when a new child is added. The historical SQL and Inventory API probes check the pinned version, archival scope and distinct treatment of private and released evidence. The [restored media probe](../../../scripts/test-inventory-media-restore.ts) verified the original two versions, current and predecessor pointers, exact decrypted bytes, matching SHA-256 and refusal with an incorrect key. |
| AC14–AC15 | The [Sales PostgreSQL suite](../../../apps/api/tests/sales-trade-sets.integration.test.ts) passed nine tests, including a historic order that keeps the original component while the current set uses a different component. The review shows the original bill of materials with current safety data, leaves unknown set CE unresolved and preserves the commercial snapshot. |
| AC16–AC18 | The Inventory API and data-sheet suites exercise missing context, changed profile or contact sources, and the guard that reevaluates safety at save. The reviewed data-sheet tests passed four PostgreSQL integration cases and eight [PDF renderer cases](../../../apps/api/tests/inventory-datasheet-pdf.test.ts). |
| AC19 | The [RLS matrix](../../../apps/api/tests/rls-matrix.integration.test.ts) passed 25 cases and the [route access matrix](../../../apps/api/tests/access-matrix.integration.test.ts) passed seven. The Inventory API and migration probes cover project and role restrictions, direct access and media release checks. The generated OpenAPI adds seven paths and nine operations. Three existing data-sheet operations have optional safety extensions. All other declared routes are unchanged. |
| AC20 | Both [Inventory Chromium scenarios](../../../apps/web/tests/inventory-product-safety.spec.ts) passed on the optimized build. They cover quick and full detail, a common draft, a stale article write, native party selection, explicit A/B evidence coverage, and a protected PDF download. |
| AC21 | Four optimized [Inventory media and data-sheet browser cases](../../../apps/web/tests/inventory-media.spec.ts) and one [Sales browser case](../../../apps/web/tests/sales-trade-sets.spec.ts) passed. They include legacy documents, exact French warnings, the protected regulated output, and a historic set. Nine prior migration probes, the AP01.7a synthetic PostgreSQL probe and the isolated offsite archive rehearsal passed. |
| AC22 | The Excel export and import into a separate catalog reproduced all 598 IDs, original cell records and review data. Both sheets retain fixed headers and filters. See the [progress report](audit/ap01-7a-progress.md). |

The targeted candidate run passed all 63 cases across seven test files covering Product Safety, the RLS and route access matrices, manufacturers, data sheets, PDF rendering and Sales trade sets. The repository Python suite passed 26 tests. The marketing migration profile passed in a disposable local PostgreSQL database with the candidate grants. The production build, lint, typecheck and Framework Check passed. The final Framework Check also passed after removal of a transient Python cache created during catalog verification. The committed OpenAPI schema and TypeScript client regenerated byte for byte. The high-severity dependency gate passed with six low and twelve moderate findings and an unchanged lockfile. The optimized build at `7884bdf4` passed all seven Chromium cases in about one minute. It covers two Inventory, four media and data-sheet, and one Sales case. The protected document download returned HTTP 200 on the final build. The separate standard business sidebar and navigation/settings Chromium check passed 17 cases after its first startup encountered an occupied test port and ran zero cases. Before the final run, the RLS test expectation was corrected to match the sorted grants and the historic lookup moved to the registered scoped Sales contribution to satisfy the module boundary check.

The full Vitest manifest at `7884bdf4e6d5467d8cc54d5a92586850ff4a46fb` ran across four isolated PostgreSQL databases and Redis namespaces. The reports reconcile to 774 files and 8,733 cases. All 8,724 enabled cases passed. The nine conditional skips cover seven [live n8n customer-context cases](../../../apps/api/tests/customer-context-n8n.integration.test.ts), the opt-in [set availability benchmark](../../../apps/api/tests/inventory-article-master.integration.test.ts) and the opt-in [relationship paging benchmark](../../../apps/api/tests/inventory-article-relations.integration.test.ts). The earlier partition at `772f155b` was stopped after 18 suites had reported to rerun the complete manifest after the protected download-link adjustment.

## Catalog

CMP-001 through CMP-007 are verified across all four review layers. AP01 rose from 97 to 104 of 148 fully verified requirements. The catalog retains all 598 requirements. CMP-014 is partial because the scoped completeness check and regulated data-sheet gate are available while the Commerce publication gate remains open. The [implementation status](implementation-status.json) records evidence per requirement and the [progress report](audit/ap01-7a-progress.md) presents totals.

The review export `Orbit_ERP_Anforderungskatalog_AP01.7a.xlsx` has SHA-256 `70b1f669a96a3dee2890709c3fa0f860185884fb40d2c047405304e217cfe586`. Reproduce the migration and catalog checks in a worktree-scoped local environment.

```sh
node --import tsx scripts/test-inventory-product-safety-migration.ts
PYTHONDONTWRITEBYTECODE=1 python3 scripts/erp-requirements/cli.py validate
```
