# AP02.5 Supplier sources and exact price revisions

**Status `done_local`.** All 22 AP02.5 primary requirements are verified in the database, backend, frontend and tests. The local scope includes article/supplier linkage, preferred sourcing, exact price revisions, purchase packaging, volume rebates, supplier price lists, same-currency comparison and [dropshipping eligibility by source and destination](#dropshipping-source-eligibility).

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
| LIE-021, LIE-050 | Immutable, supplier-specific price list editions publish their entries through the canonical price ledger and link exact revision IDs. |
| LIE-022 | Quantity-triggered percentage rebates and their ordering relative to absolute net tiers share the native resolver. |
| BEZ-010 | A source can choose an article-specific Inventory package as its preferred purchase unit. Orders and receipts use the frozen exact price ratio. |
| BEZ-012, BEZ-013 | [AP02.7](ap02-7-lieferantendaten.md) applies authorized external observations with freshness and keeps them separate from on-hand Inventory. Live supplier adapters remain open. |
| BEZ-011, BEZ-015 | Source lead time and HTTP(S) product link round-trip in Purchasing and render in both authorized workspaces. |
| BEZ-014 | An owner approves supplier destinations. Each eligible source explicitly opts in and can narrow the destination list. Authorized destination-aware price comparison rechecks both policies and Inventory restrictions. |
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

## Packaging, price lists and rebates

### Source packaging and stock conversion

A Purchasing source can select an existing Inventory packaging unit for the exact article, including a concrete variant. The unit must be assigned to that article for purchasing. Inventory remains the owner of the exact rational conversion. Both source workspaces show the conversion to the base unit. The price and draft editors preselect the package while it is a valid purchase choice. Other explicitly priced units remain selectable. Removing the assignment in Inventory leaves a detectable stale selection that Purchasing can clear. Source reads and writes remain project-scoped and versioned.

A native price and issued order line retain the applicable unit ratio. The HTTP case verifies `2 × 5/2 = 5` base stock units. A receipt of 0.2 cartons is rejected because the result is below one whole stock unit. Partial receipts of 0.4 and 1.6 post exactly one and four units. An exact replay does not post again. Removing the live carton assignment after issuance leaves the issued ratio intact.

### Published price lists

The supplier workspace publishes immutable editions with a stable vendor code and currency, an edition name, dates in UTC and up to 50 distinct source entries. Each entry supplies the actual purchase unit, base net and optional quantity conditions. A new edition publishes the selected changes. Other source schedules retain their dates and precedence. Selecting a source used in the prior edition preloads its price and rules with the current source version.

The API under `/api/projects/:projectId/purchasing/suppliers/:id/price-lists` pages prior editions and opens each exact published record. Posting requires the expected prior revision and an idempotency key. A publication calls the existing append-price operation for every entry inside one scoped transaction. A failure on any line rolls back the edition and every price write. List entries link exact existing price IDs. Historical editions remain readable after manual price changes. Native draft, issuance and comparison still read the same authoritative ledger and date precedence. Generic document attachments and adoption of already applied external batches are separate provenance integrations.

### Discount precedence and precision

Percentage thresholds are positive purchase-unit quantities with exact discounts from 0.01 to 100 percent stored as integer basis points. The greatest qualifying discount threshold reduces the revision's base net. A qualifying absolute tier price takes precedence. Exactly one rule provides the net result. The percentage calculation rounds once to six places, half to even. Quotes, comparisons and draft and issue snapshots retain applied thresholds and discount rates. Old records without rebates retain their existing calculation.

### Migration review and evidence

Migrations 122–124 add the nullable package preference, immutable price list editions and exact entry references. Scoped composite constraints connect each entry to its supplier, edition, source and native price. A unique index supports that reference. Edition and entry tables have forced RLS and read/insert grants. The supplier-source grant adds only the new mutable column. Reference checks are deferred through scoped project teardown. PostgreSQL still enforces the relationships at transaction commit. The live Inventory unit assignment remains independently editable and historical ratios stay frozen.

The 109-to-112 upgrade rehearsal preserved the prior price UUID, micros, version and source preference. Existing sources start with an unset package, and the added list tables start empty. All 112 checksums and effective role grants passed. No backfill is required. Apply schema before application code. A compatible forward fix retains the new records. Pause pricing, imports and order writes when reverting to a binary that cannot apply the configured discounts.

The [packaging and receipt HTTP suite](../../../apps/api/tests/purchasing-order-receipts.integration.test.ts) tests allowed and foreign sources, exact quantities, removed assignments and replay. The [edition HTTP suite](../../../apps/api/tests/purchasing-price-lists.integration.test.ts) covers concurrent revision requests, exact replay, foreign supplier/project rows, role and license gates, scoped cleanup and transactional rollback. [Discount tests](../../../apps/api/src/modules/purchasing/price-discounts.test.ts) and native [order and comparison tests](../../../apps/api/tests/purchasing-order-drafts.integration.test.ts) verify arithmetic, precedence and issued prices. Chromium exercises [packaging selection](../../../apps/web/tests/ap02-supplier-packaging.spec.ts), [published price lists](../../../apps/web/tests/ap02-supplier-price-lists.spec.ts) and [percentage inputs](../../../apps/web/tests/ap02-supplier-price-tiers.spec.ts).

[Packaging at 390 px](../../evidence/ap02/supplier-packaging-390.png) · [Supplier price list at 390 px](../../evidence/ap02/supplier-price-list-390.png) · [Supplier price list at 1440 px](../../evidence/ap02/supplier-price-list-1440.png).

## Dropshipping source eligibility

In the Purchasing supplier workspace, a project owner approves or withdraws dropshipping for explicit destination countries. Supplier source editors can opt in and use the supplier's approved list or narrow it for a specific article. Both records must be active. A new or existing unconfigured supplier or source starts disabled. A source may keep a narrowed list when supplier approval is withdrawn. Its effective destinations immediately shrink to the current intersection, and the editor can remove the opt-in or update unrelated fields. Version checks protect supplier policy and source writes. Purchasing readers can view the policy, while the supplier write uses the separate owner-only `purchasing.dropshipping.manage` capability.

In the Inventory article price comparison, authorized users can select Dropshipping and enter a destination. The scoped Purchasing comparison filters sources before ranking and paging. Each eligible quote includes the exact supplier and source versions used during selection. Inventory also checks its native purchasing and destination restrictions through its read-only order assessment. Existing price comparison rules apply, including currency, quantity and unit checks, and ordinary comparison keeps its existing behavior. The selection records no order, reservation, regulatory event, shipment or stock movement. Supplier approval and source edits are audited using the existing project audit trail. The Sales handoff, direct dispatch, shipment tracking and delivery charges belong to AP02.4.

The authenticated supplier approval contract is `GET|PUT /api/projects/:projectId/purchasing/suppliers/:id/dropshipping`. Source edits accept optional `dropshipping` configuration, and the existing compare route accepts optional `dropshipCountry`. The generated machine API is unchanged. The additive [migration](../../../packages/db/prisma/migrations/202612030125_purchasing_dropshipping_policy/migration.sql) requires an approved country when supplier policy is enabled and gives the application only the required new column grants. Apply the migration before the new application. A binary rollback can retain the additive policy columns. Keep the candidate local pending a separate release decision.

The [HTTP suite](../../../apps/api/tests/purchasing.integration.test.ts) verified scoped owner, editor and reader access, denied foreign access, supplier and source version conflicts, revocation, different destination sets, filtering before paging, Inventory restrictions and no booking. The [RLS matrix](../../../apps/api/tests/rls-matrix.integration.test.ts) verifies effective grants and cross-project isolation. The isolated populated database upgraded from 112 to 113 migrations with the exact existing price, its source version and preferred-source relationship preserved. All 113 migration checksums matched. Six Chromium scenarios verified the existing workspaces and the new [source editor](../../../apps/web/tests/ap02-source-dropshipping.spec.ts) and [destination comparison](../../../apps/web/tests/ap02-dropshipping-comparison.spec.ts) using synthetic data.

[Source controls at 390 px](../../evidence/ap02/ap02-source-dropshipping-390.png) · [Destination comparison at 390 px](../../evidence/ap02/ap02-dropshipping-comparison-390.png) · [Destination comparison at 1440 px](../../evidence/ap02/ap02-dropshipping-comparison-1440.png).
