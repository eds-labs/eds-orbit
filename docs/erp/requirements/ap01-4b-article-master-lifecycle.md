# AP01.4b Article master data and lifecycle

## Baseline and preflight

The isolated local branch `codex/orbit-erp-ap01-4b` uses AP01.5b commit `410c3edebb23672ad4ea9b180c29ecc9585732c3`. GitHub `main` and the latest healthy Coolify deployment were still AP01.5a `826a57eea70aa90fb416b57840277eafaa5ecae6` during this review. The read-only production preflight matched the five applied AP01 migration checksums, counted one article and one category assignment, and found zero unresolved migrations, stock positions, stock movements, reservations, offers, orders, invoices or shipments. The production Inventory schema was awaiting AP01.5b. [Aggregate preflight](../../../scripts/inventory-master-preflight.sql) · [AP01.5b variant architecture](ap01-5b-variants.md)

Inventory owns the master record, lifecycle, eligibility and article tax class assignment. The existing `InventoryArticle` UUID identifies both independent articles and variant children. The AP01.5b variant group is a separate parent record. Each child has its own lifecycle, eligibility and position references.

## Article types and operating eligibility

| Type | Supported workflow |
| --- | --- |
| `stock` | Ordinary sales and purchase eligibility when enabled. Uses physical stock when the article has `stockMode=tracked`. |
| `packaging` | Ordinary purchases and sales or internal physical stock, subject to the same separate controls. |
| `service` | A billable article using the established Sales path for nonstock lines. Its stock mode is `none`. |

Virtual fulfilment, trade bundles, voucher redemption and production processes need their own domain workflows. The current selectors offer the three supported types.

An article has separate sales and purchasing flags and a stock mode of `tracked` or `none`. `articleOperations` computes the eligibility of a new operation, with a reason when the article's status or flag prevents it. Both `active` and `discontinued` permit new sales and physically tracked operations when otherwise eligible. Discontinued articles can be sold down and the purchase decision is disabled. A draft, inactive article or archived article blocks new regular operations. The operating status and external channel publication belong to separate workflows. [Eligibility rules](../../../apps/api/src/modules/inventory/article-policy.ts)

## Lifecycle and article quality

| Current status | Available targets |
| --- | --- |
| Draft | Active, archived |
| Active | Discontinued, inactive, archived |
| Discontinued | Active, inactive, archived |
| Inactive | Active, archived |
| Archived | Inactive |

New articles and newly generated variants open as drafts by default. A caller can explicitly request activation on creation. Activation and reactivation require the SKU, name, effective base unit and applicable valid category attributes. A missing required value, unresolved required value conflict or invalid assigned value is reported through the Inventory quality rules. Optional category defaults can remain unresolved when they affect no mandatory or previously assigned value. The UI displays the existing article quality and missing requirements separately from operation eligibility.

The lifecycle preview reports positions, nonzero balances, reservations, open orders, pending deliveries, shipments, variant membership and historical references. The write repeats the impact checks using the current article version and records the transition. Archiving is blocked while nonzero stock, reservations, unfulfilled commitments or pending shipments exist. Existing orders can remain actionable after deactivation. Historical references and variant membership are displayed as impact information. An archived article returns to inactive before a reviewed reactivation.

The additive migration preserves the operating defaults of existing articles, including articles that have never had a position. They are read as stock articles with active lifecycle, tracked stock and both flags enabled. A null release timestamp identifies the absence of an explicit release record. New policy changes are made through Inventory and record explicit activation. An existing active article can still be edited and operated if a new category policy later exposes missing master data. A later reactivation runs the current checks. [Lifecycle and impact](../../../apps/api/src/modules/inventory/article-master.ts) · [Article routes](../../../apps/api/src/modules/inventory/routes.ts)

## Sales, stock, Logistics and tax

Sales validates commercial article references when creating an offer and checks them again when accepting an uncommitted offer. An accepted offer already counts as a commitment while it awaits order conversion. It remains convertible after deactivation and blocks archiving and incompatible stock-mode changes. The saved order and line references support fulfilment, reservations, returns and corrections according to the existing process contracts even after a later sales flag or status change. Stock operations are gated by physically tracked capability, and regular position creation and stock movements use the Inventory operating rule. Changing the type or stock mode is blocked while operational references require the current behaviour. Switching to nonstock is also blocked while a physical Sales line still references the article's position.

A tracked line retains the scoped stock-position ID. A typed nonstock line links its article ID to the existing Sales line table, and the original invoice path carries this reference and the applied values. Free-text ad hoc lines remain available within Sales. Typed nonstock lines have no reservation or physical shipping operation. Existing physical Logistics orders and returns use their established Sales delivery and Inventory stock links.

Purchasing can consume the same effective decision when the procurement process is connected. The master flag, lifecycle and backend contract are available in this slice. An actual purchasing order gate is pending AP02. [Inventory contract](../../../apps/api/src/modules/inventory/contract.ts) · [Stock service](../../../apps/api/src/modules/inventory/service.ts) · [Sales lifecycle](../../../apps/api/src/modules/sales/service.ts) · [Logistics service](../../../apps/api/src/modules/logistics/service.ts)

The project-scoped `ErpTaxClass` identifies a classification by stable code and name. Inventory readers can select active classes and Inventory settings permission manages the directory independently of Finance activation. The class record carries no rate, effective period, jurisdiction or transaction rule. Sales keeps its existing validation of explicit basis points and writes the applied rate to the document snapshots. The Finance/ERP rule owner will supply jurisdiction, dates, rate applicability and authorised overrides when it implements resolution. Category standard tax class is a later rule. [Tax-class routes](../../../apps/api/src/modules/inventory/routes.ts) · [Tax-class constraints](../../../packages/db/prisma/migrations/202612020007_inventory_article_master/migration.sql)

## Extended fields and possible future variant defaults

| Field | Immediate behavior | Future inheritance and history |
| --- | --- | --- |
| SKU, article UUID, GTIN and base unit | Existing article identities and validated units remain authoritative per child. | Individual identity and physical unit semantics. Sales and Inventory keep their transaction references. |
| Article type | Selects the supported workflow for this article. | Individual process classification. A template can suggest a type for a new draft. |
| Lifecycle and release timestamp | Versioned activation, transition and archive controls. | Individually decided. A parent lifecycle has no implicit authority for child operations. |
| Sales flag and purchasing flag | Two independently saved decisions. | Individual process controls and current eligibility. A recorded commitment continues from its own references. |
| Stock mode and stock quantities | Explicit article rule with existing position, movement and reservation identities. | Individual operational settings and ledgers. Stock is attached to each child UUID. |
| Tax class | Optional validated project reference. | A possible future per-field default. Each document keeps the rate applied at its business event. |
| Internal note | Private text available in authorised Inventory detail and the shared draft. | Individual text with sensitive visibility. Commercial and public projections retain their existing fields. |
| Appearance and discontinuation dates | Optional calendar days, with ordered ranges and the project timezone used for display comparisons. | Possible defaults on creation. These dates report planning information. Lifecycle and release are explicit operations. |
| Successor article | One explicit scoped article reference with direct navigation, no self or cyclic chain. | Individual relationship. Existing item references and ledger transfers remain explicit. ART-022 and REL-009 share this relation. |
| Origin country and customs code/system | ISO alpha-2 origin. Customs identifiers remain text and preserve leading zeros. | Possible reference defaults only after domain review. Later Logistics snapshots own any legal classification or shipment evidence. |
| Condition | The article's sellable condition, defaulting to unknown. | Individual article classification. Physical quality, quarantine, return state and WMS remain separate. |

Article origin uses the general-purpose two-letter country identifiers from ISO 3166-1. Inventory validates the identifier's shape and membership. Legal classification and integration into customs documents belong to a later Logistics slice. [ISO 3166 country codes](https://www.iso.org/iso-3166-country-codes.html)

The full editor and quick view use the same draft and versioned save. The list exposes configurable columns and combined server-side filters for type, lifecycle, condition, the operating flags and stock mode, tax class, origin, customs, planning dates and data quality. The existing personal table preference mechanism stores those choices. [Master editor](../../../apps/web/src/modules/inventory/article-master-fields.tsx) · [Shared article draft](../../../apps/web/src/modules/inventory/article-drafts.ts) · [Inventory listing](../../../apps/api/src/modules/inventory/article-list.ts)

## Verification by requirement

The PostgreSQL rehearsal compared complete prior-schema rows for 24 populated AP01.5b tables, including variant identities, stock positions, movements, offers, orders, issued invoice snapshots and shipments. It checked the default shape for a legacy writer, tenant-safe tax and successor references, concurrent cycle rejection and scoped native nonstock line constraints. All seven historical migration probes, Prisma validation and the 25-case RLS matrix passed. The previously stalled local engine recovered after the identified stopped test containers were started. Nine positively identified, unused AP01.5b scratch databases were removed. The current rehearsals used the normal logging configuration and completed with their own scratch cleanup. [Historical migration cases](../../../scripts/test-inventory-article-master-migration.ts) · [RLS matrix](../../../apps/api/tests/rls-matrix.integration.test.ts)

The five Inventory master API cases passed. They exercised draft activation and required attributes, separate operating controls, stock and archive rules, project-scoped tax classes, authorised note visibility, date and customs roundtrips, server-side filtering and concurrent successor rejection. Thirty Sales and Logistics integration cases passed, including denial of new business after deactivation, completion of a prior order, invoicing of a typed nonstock service with its rate preserved and exclusion of that service from physical shipment creation. The adjacent operations run passed 179 cases across 20 specs, including those 30. The master integration, adjacent operations, RLS matrix and access matrix runs passed 216 distinct Vitest cases. The Python tooling suite passed 26 tests. [Inventory master API cases](../../../apps/api/tests/inventory-article-master.integration.test.ts) · [Sales cases](../../../apps/api/tests/sales-operations.integration.test.ts) · [Logistics cases](../../../apps/api/tests/customer-shipping.integration.test.ts)

The two Chromium master scenarios passed against the optimized local web build. One created a service draft, edited general fields and a private note in quick view, saved the shared draft in full view, and exercised the required-attribute gate. It also checked combined filters and personal column visibility after reload. The commercial section fit at 320 pixels. The other confirmed the archive blocker, retried a stale preview after a concurrent change and preserved the stock balance during deactivation. [Chromium scenarios](../../../apps/web/tests/inventory-article-master.spec.ts)

Across the main and targeted reruns, 23 distinct Chromium cases passed against the optimized local build. They covered 21 Inventory cases, one Sales case and one Shipping case. The Inventory rerun updated a heading locator to include the new status badge. Sales exercised reservations, partial delivery, repeatable invoice issuance and six routes at five viewport widths. Shipping ran against the fake carrier. [Sales browser case](../../../apps/web/tests/sales-operations.spec.ts), [Shipping browser case](../../../apps/web/tests/customer-shipping.spec.ts)

| Requirement IDs | Database | Backend/API | Frontend | Tests |
| --- | --- | --- | --- | --- |
| ART-012, ART-013, ART-015, ART-018, ART-020–ART-025, REL-009 | Verified | Verified | Verified | Verified |
| ART-014, ART-016 | Verified | Partial | Verified | Partial |
| ART-011, KAT-014, STD-009, UX-016, ARC-010 | Partial | Partial | Partial | Partial |

AP01 advanced from 49 to 60 of 148 requirements verified in every applicable layer. The catalog validator confirmed all 598 requirements, source rows and status entries. The Excel export preview produced zero catalog updates. Importing into a separate empty catalog recreated all 598 IDs, requirement values and source records. The importer reordered JSON object keys and recreated the status JSON byte for byte. The archived original workbook was byte-identical to the base revision. [Layer evidence](implementation-status.json) · [AP01.4b progress report](audit/ap01-4b-progress.md)

## Release preparation and remaining work

`202612020007_inventory_article_master` extends `InventoryArticle` and `FinanceSaleLine` and creates a project-scoped tax class directory. Existing data needs no backfill. The migration applies regular indexes and scoped foreign keys within a transaction with a ten-second per-lock timeout. Plan for exclusive locks on both altered tables and measure lock acquisition on the exact restored production dataset. The checksum is `afd635f10e11c52d867530ee6f1eeddb178c0183054ac2c59bfd9a63066ab810`. The schema input hash is `2c094c90ddf9522640aa90fda0dff7c7e0a4b164995369de3f58046d38ebc628`.

A production release needs AP01.5b on the intended base, its verified migration in production, a fresh preflight and backup, a recovery rehearsal with measured locks, and explicit release approval for the reviewed schema hash. A rollback of the application needs a compatibility review of newly written master records and typed nonstock lines. The additive relations, article identities and historical values are retained. [Coolify deployment runbook](../../deployment/COOLIFY.md)

The next independent slice can extend article copy and media through the existing scoped article and platform-file contracts. Procurement enforcement, jurisdictional tax resolution and category tax defaults, bindings to customs documents, trade recipes, vouchers, general AP05 required fields and dynamic variant inheritance keep their own domain prerequisites.
