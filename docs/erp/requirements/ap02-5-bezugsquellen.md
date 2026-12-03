# AP02.5 Supplier sources and exact price revisions

Status: partial. The local scope covers the article/supplier link, selected preferred source, and append-only exact single-price revisions with Inventory-owned units.

## Data ownership and contracts

`PurchasingSupplierSource` (migration `202612030105_purchasing_supplier_sources`) owns procurement linkage. A source refers to one concrete `InventoryArticle.id` and one Purchasing supplier. AP01 variants are concrete child articles. A variant group, warehouse position or manufacturer cannot stand in for the article or supplier. One stable link per supplier and article is retained through archival. A supplier code is unique per supplier after NFC/case normalization. The original code preserves leading zeros and punctuation; the code itself is immutable in this slice. Different suppliers may have sources for the same article.

The Purchasing routes use narrow Inventory public contracts for article lookup, purchase eligibility and precise conversion. Both module and member gates apply. Article-oriented and supplier-oriented queries use the same source records. Source activation and preferred changes require a purchasable concrete article and an active supplier. A project transaction serializes changes. The partial unique index allows one preferred source per article. The write compares the expected current preferred source and the selected source's own version. Supplier archival clears its preferences and advances the affected source versions while preserving the relationships. No source operation books stock or posts Finance.

`PurchasingSourcePrice` (migration `202612030106_purchasing_source_prices`) appends a precise net amount with a currency, UTC effective date and frozen AP01 unit conversion. Each revision consumes a version of the source. It uses nonnegative bigint micros at up to six decimal places, validates the configured supported currency and permits an explicit zero amount. Base units and alternate units assigned the purchase role come from Inventory. The ratio snapshot preserves the meaning of older prices when the article unit definition changes. Effective price lookup chooses the newest effective date and then the highest source revision for the requested currency and unit, including same-day corrections. No comparison across currencies, unit conversion of price, rounding or FX fallback occurs. Price history is append-only for the application role. Version conflicts preserve existing revisions.

## HTTP and UI

- `GET /purchasing/articles` selects eligible articles. `GET /purchasing/articles/:id/sources` returns the article's source page and current preference. `GET|POST /purchasing/suppliers/:id/sources` and `PATCH /purchasing/suppliers/:id/sources/:sourceId` work on the same Purchasing records. All HTTP paths start with `/api/projects/:projectId`.
- A source also exposes `price-options`, `GET|POST prices` and `GET prices/effective` below the scoped supplier/source route. The response from the generic source route excludes all prices. Sensitive price operations require the separate Purchasing price capabilities and the underlying Inventory authorization.
- The supplier workspace shows Sources in quick and full view. Its picker uses the eligible article directory. Operators can add a link, edit the label, change status, select a preferred source, follow the Inventory record, and read or append price revisions. If Inventory is unavailable the source pane displays the error from the gated contract. The Inventory article view also shows the same source records when the Purchasing integration is available.

## Requirement evidence and remaining work

| IDs | Evidence or dependency |
| --- | --- |
| BEZ-001, BEZ-002, BEZ-003, BEZ-004, LIE-033 | Scoped source schema, supplier and article projections, supplier source editor and HTTP matrix. Concurrency selects only one preferred source. Historical links survive archival. |
| BEZ-005, BEZ-006, BEZ-016, BEZ-017 | Exact net, currency, as-of start and immutable history implemented for single prices. Explicit validity end dates and broader condition models remain open. |
| BEZ-007, BEZ-008, BEZ-009, LIE-021, LIE-022, LIE-050 | Quantity tiers, minimum/order-multiple rules and managed purchasing price lists require expanded Purchasing conditions and resolver. |
| BEZ-010 | Prices can use an authorized AP01 purchase unit with a frozen ratio. Source-specific commercial packaging or order quantities remain open. |
| BEZ-012, BEZ-013 | [AP02.7](ap02-7-lieferantendaten.md) applies authorized external observations with freshness and keeps them separate from on-hand Inventory. Live supplier adapters remain open. |
| BEZ-011, BEZ-015 | Source lead time and HTTP(S) product link round-trip in Purchasing and render in both authorized workspaces. |
| BEZ-014 | Source-specific dropshipping rules require an approved eligibility and fulfillment contract. |
| BEZ-018 | Compare on the same validated quantity/unit, effective date and currency. No ranking or FX conversion runs in this slice. |

Verification includes the scoped integration suite against the isolated migrated database. Chromium created a source using the eligible AP01 fixture article and preserved its vendor code with leading zeros. The price form saved and rendered `23.450001 EUR / piece` as revision 2. [Source full view at 2560 px](../../evidence/ap02/purchasing-sources-2560.png), [price revision at 1440 px](../../evidence/ap02/purchasing-price-1440.png). The [AP02 review](ap02-final-review.md) records combined check evidence.

## Native follow-up

The Inventory article section shows a paginated, price-free Purchasing projection. It links to the exact supplier workspace and the supplier row links back to the exact Inventory article. Lead time uses source calendar days first and the supplier default second. The UI distinguishes missing values and zero. The optional product link uses HTTP(S) without embedded credentials. Saving either detail advances the same source version that protects Purchasing mutation.

The article view changes the preferred source through the original Purchasing compare-and-set API. Choosing a replacement requires an explicit confirmation. Both the Purchasing role and Inventory reference rights still apply. The generic article source contract contains no purchasing prices. Disabling Purchasing hides the article section while the article stays accessible.

The [HTTP regression](../../../apps/api/tests/purchasing.integration.test.ts) keeps leading zeros, tests null/zero and unsafe inputs, projects supplier names in server order and covers concurrent preference and archive. [Chromium](../../../apps/web/tests/ap02-article-sourcing.spec.ts) verifies both directions, a preferred-source switch, source updates and fallback, module isolation and widths 320, 390, 760, 761 and 1440 px. [390 px](../../evidence/ap02/inventory-article-sources-390.png) and [1440 px](../../evidence/ap02/inventory-article-sources-1440.png).
