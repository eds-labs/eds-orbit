# AP02.5 Supplier sources and exact price revisions

Status: partial. The local scope covers the article/supplier link, selected preferred source, and append-only exact price revisions, quantity conditions and a same-currency comparison using Inventory-owned units.

## Data ownership and contracts

`PurchasingSupplierSource` (migration `202612030105_purchasing_supplier_sources`) owns procurement linkage. A source refers to one concrete `InventoryArticle.id` and one Purchasing supplier. AP01 variants are concrete child articles. A variant group, warehouse position or manufacturer cannot stand in for the article or supplier. One stable link per supplier and article is retained through archival. A supplier code is unique per supplier after NFC/case normalization. The original code preserves leading zeros and punctuation; the code itself is immutable in this slice. Different suppliers may have sources for the same article.

The Purchasing routes use narrow Inventory public contracts for article lookup, purchase eligibility and precise conversion. Both module and member gates apply. Article-oriented and supplier-oriented queries use the same source records. Source activation and preferred changes require a purchasable concrete article and an active supplier. A project transaction serializes changes. The partial unique index allows one preferred source per article. The write compares the expected current preferred source and the selected source's own version. Supplier archival clears its preferences and advances the affected source versions while preserving the relationships. No source operation books stock or posts Finance.

`PurchasingSourcePrice` (migration `202612030106_purchasing_source_prices`) appends a precise net amount with a currency, UTC effective date and frozen AP01 unit conversion. Each revision consumes a version of the source. It uses nonnegative bigint micros at up to six decimal places, validates the configured supported currency and permits an explicit zero amount. Base units and alternate units assigned the purchase role come from Inventory. The ratio snapshot preserves the meaning of older prices when the article unit definition changes. Effective price lookup chooses the newest effective date and then the highest source revision for the requested currency and unit, including same-day corrections. Price history is append-only for the application role. Version conflicts preserve existing revisions.

## HTTP and UI

- `GET /purchasing/articles` selects eligible articles. `GET /purchasing/articles/:id/sources` returns the article's source page and current preference. `GET|POST /purchasing/suppliers/:id/sources` and `PATCH /purchasing/suppliers/:id/sources/:sourceId` work on the same Purchasing records. All HTTP paths start with `/api/projects/:projectId`.
- A source also exposes `price-options`, `GET|POST prices` and `GET prices/effective` below the scoped supplier/source route. The response from the generic source route excludes all prices. Sensitive price operations require the separate Purchasing price capabilities and the underlying Inventory authorization.
- The supplier workspace shows Sources in quick and full view. Its picker uses the eligible article directory. Operators can add a link, edit the label, change status, select a preferred source, follow the Inventory record, and read or append price revisions. If Inventory is unavailable the source pane displays the error from the gated contract. The Inventory article view also shows the same source records when the Purchasing integration is available.

## Requirement evidence and remaining work

| IDs | Evidence or dependency |
| --- | --- |
| BEZ-001, BEZ-002, BEZ-003, BEZ-004, LIE-033 | Scoped source schema, supplier and article projections, supplier source editor and HTTP matrix. Concurrency selects only one preferred source. Historical links survive archival. |
| BEZ-005, BEZ-006, BEZ-016, BEZ-017 | Exact net and currency, inclusive validity and immutable native history for flat and tiered prices. |
| BEZ-007, BEZ-008, BEZ-009 | The common resolver checks quantity tiers, minimum quantity and exact multiples through quotes, order drafts, issuance and comparison. |
| LIE-021, LIE-022, LIE-050 | Negotiated quantity-based prices are available. Managed price lists and separate percentage or rebate schedules and precedence remain open. |
| BEZ-010 | Prices can use an authorized AP01 purchase unit with a frozen ratio. Source-specific commercial packaging or order quantities remain open. |
| BEZ-012, BEZ-013 | [AP02.7](ap02-7-lieferantendaten.md) applies authorized external observations with freshness and keeps them separate from on-hand Inventory. Live supplier adapters remain open. |
| BEZ-011, BEZ-015 | Source lead time and HTTP(S) product link round-trip in Purchasing and render in both authorized workspaces. |
| BEZ-014 | Source-specific dropshipping rules require an approved eligibility and fulfillment contract. |
| BEZ-018 | The article compares exact net totals for the same base quantity, price date and selected currency. A separately timestamped stock report shows freshness and availability. |

Verification includes the scoped integration suite against the isolated migrated database. Chromium created a source using the eligible AP01 fixture article and preserved its vendor code with leading zeros. The price form saved and rendered `23.450001 EUR / piece` as revision 2. [Source full view at 2560 px](../../evidence/ap02/purchasing-sources-2560.png), [price revision at 1440 px](../../evidence/ap02/purchasing-price-1440.png). The [AP02 review](ap02-final-review.md) records combined check evidence.

## Native follow-up

The basic Inventory source list shows a paginated, price-free Purchasing projection. It links to the exact supplier workspace and the supplier row links back to the exact Inventory article. Lead time uses source calendar days first and the supplier default second. The UI distinguishes missing values and zero. The optional product link uses HTTP(S) without embedded credentials. Saving either detail advances the same source version that protects Purchasing mutation.

The article view changes the preferred source through the original Purchasing compare-and-set API. Choosing a replacement requires an explicit confirmation. Both the Purchasing role and Inventory reference rights still apply. The generic article source contract remains price-free. Disabling Purchasing hides the article section while the article stays accessible.

The [HTTP regression](../../../apps/api/tests/purchasing.integration.test.ts) keeps leading zeros, tests null/zero and unsafe inputs, projects supplier names in server order and covers concurrent preference and archive. [Chromium](../../../apps/web/tests/ap02-article-sourcing.spec.ts) verifies both directions, a preferred-source switch, source updates and fallback, module isolation and widths 320, 390, 760, 761 and 1440 px. [390 px](../../evidence/ap02/inventory-article-sources-390.png) and [1440 px](../../evidence/ap02/inventory-article-sources-1440.png).

## Tier prices and comparison

### Price and quantity precedence

Each `PurchasingSourcePrice` revision owns one currency and purchase unit. An optional minimum, exact multiple from zero and up to 20 strictly ascending quantity thresholds use that unit. The base net price applies below the first threshold. The highest threshold met provides the exact net price. Quantities use at most six fractional digits. Zero is allowed for prices. Quantities, minimums and multiples are positive.

The latest started revision for a source, currency and purchase unit takes precedence. Same-day corrections follow the source version. The optional UTC end date is inclusive. Once the selected revision expires, a predecessor stays superseded. The price editor appends an entire revision and displays its conditions in the native price history. Legacy requests omit the new data and legacy flat snapshots retain their earlier shape. On the existing `GET .../prices/effective` route, an optional `quantity` selects a tier and validates its minimum and multiple. Omitted quantity reads the catalog price.

A purchase draft freezes the selected revision, exact quantity, net, tier and applied conditions. Issuance rechecks the selected source and unit and compares the quote to the frozen draft. Successful request replays retain the stored result even after a later price change. Flat CSV/XML and feed batches can still create flat-price revisions for eligible schedules. A latest-started revision with structured conditions or an end date requires a manual full revision. The import preview and authoritative application both enforce that boundary under the native version check.

### Price comparison

`GET /api/projects/:projectId/purchasing/articles/:id/price-comparison` compares active Purchasing sources for one authorized, purchasable article. It takes the article's base-unit quantity, one currency, a UTC price date and page inputs. The server uses the frozen Inventory purchase unit ratio only while the unit is still eligible. Conversion must produce an exact allowed order quantity. The comparison uses the same validity, minimum, multiple and tier rules as a purchase draft.

Each supplier source contributes its cheapest eligible purchase unit. Sources are ranked by the exact net total for the same physical quantity. Multiplication retains up to twelve decimal places for the comparison with no intermediate rounding. Stable source IDs break ties. Failing reasons explain missing current prices, incompatible units and quantity conditions. Foreign-currency prices stay outside the ranking. The result links to the exact price revision. Freight, tax and early-payment terms belong to their separate calculations.

Reported supplier stock uses its own observation timestamp and age policy. The UI shows fresh, stale and missing reports and identifies zero when reported. Sufficient stock uses the frozen observation ratio when the base unit still matches. Stock context does not enter the net ranking or book Inventory. The read checks both Purchasing price and stock authority plus independent Inventory access. The basic source list stays available to its ordinary role. A quote is commercial evidence. AP02.6 issuance still uses its separate stock-tracked, whole-base-unit and approval gates.

### Migration review and evidence

Migration `202612030121_purchasing_quantity_prices` adds nullable `validUntil` and `conditions` values. SQL checks the date interval and object shape. The existing scoped index supports price lookup. The table keeps forced RLS and the runtime keeps append-only read and insert access. No backfill is required. The dedicated 108-to-109 upgrade preserved the price UUID, exact micros, version, preferred-source relationship and old date, with new values unset. All 109 migration checksums and effective role grants passed.

The [Purchasing HTTP tests](../../../apps/api/tests/purchasing.integration.test.ts) exercise tier amounts, expiry, version conflicts, flat import protection, paging, currency isolation, exact carton conversion, missing/zero/stale stock, foreign project denial and Inventory deactivation. The [order tests](../../../apps/api/tests/purchasing-order-drafts.integration.test.ts) cover both rules, fixed order snapshots, stale drafts and replay. Chromium covers [supplier tier editing](../../../apps/web/tests/ap02-supplier-price-tiers.spec.ts), [order draft pricing](../../../apps/web/tests/ap02-purchase-order-drafts.spec.ts) and [article comparison](../../../apps/web/tests/ap02-purchase-price-comparison.spec.ts) across desktop and phone widths.

[Synthetic tier history](../../evidence/ap02/purchasing-price-tiers-1440.png) · [tier editing at 390 px](../../evidence/ap02/purchasing-price-tiers-390.png) · [article comparison at 1440 px](../../evidence/ap02/purchase-price-comparison-1440.png) · [article comparison at 390 px](../../evidence/ap02/purchase-price-comparison-390.png).

Apply the migration before a compatible application. A code rollback retains the new revisions. Pause affected Purchasing pricing, import and order writes before serving an older code version that could ignore quantity conditions. Resume with a compatible forward fix and reconcile native request IDs and draft snapshots.
