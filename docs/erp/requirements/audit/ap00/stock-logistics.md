# AP00 evidence — Stock, logistics and reporting

Source `b8697c3d`. This frozen review is part of the [AP00 gap analysis](../../gap-analysis.md). The [status JSON](../../implementation-status.json) owns current status. Shared profiles appear after the individual findings. A passing profile test applies only to the scoped property identified in a row.

## BST

### BST-001

**Physischer Lagerbestand** · AP04 · P1

- Database `verified` · Backend / API `verified` · Frontend `implemented` · Tests `verified`.
- **Observed** Receipt and adjustment change FinanceStockItem.onHand and append signed movement. Article detail and list read per-location and total physical counts; code-verified UI renders both.
- **Remaining** Base physical count is covered. Warehouse-specific quarantine and transit remain separate BST-004/BST-006.
- **Persistence** `projection`, `process_ui`.
- **Dependencies** [BST-022](#bst-022), inventory
- **Evidence profile** [Inventory stock positions and article quantities](#stock-basic).

### BST-002

**Verfügbarer Bestand** · AP04 · P1

- Database `implemented` · Backend / API `verified` · Frontend `implemented` · Tests `verified`.
- **Observed** Article availability is derived from onHand minus reserved and uses the selected stock location. Executed tests assert persisted input or calculated output including the last-unit reservation scenario.
- **Remaining** Retain derived availability. Add independent blocked and channel policies only when BST-004 and BST-025 define scope.
- **Persistence** `computed`, `process_ui`.
- **Dependencies** [BST-001](#bst-001), [BST-003](#bst-003), [BST-004](#bst-004), [BST-025](#bst-025), inventory
- **Evidence profile** [Inventory stock positions and article quantities](#stock-basic).

### BST-003

**Reservierter Bestand** · AP04 · P1

- Database `verified` · Backend / API `verified` · Frontend `implemented` · Tests `verified`.
- **Observed** Sales reserve writes reservedDelta and per-order reserved in the same project transaction; inventory list/detail display current reserved values. Executed last-unit and synthetic replay cases exercise persistence.
- **Remaining** Core reserved quantity is covered. Expiry lifecycle is separately recorded in BST-026.
- **Persistence** `projection`, `historical_snapshot`, `process_ui`.
- **Dependencies** [BST-026](#bst-026), inventory, sales
- **Evidence profile** [Inventory stock positions and article quantities](#stock-basic).

### BST-004

**Gesperrter Bestand** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current invariant only protects reserved count. FinanceStockItem has no blocked balance, and a generic location string does not exclude stock from availability.
- **Remaining** Define quarantine/blocked state, change authority and available equation; carry onHand, reserved and blocked invariants through ledger, APIs and UI.
- **Persistence** `configuration`, `projection`.
- **Dependencies** [BST-002](#bst-002), [LAG-006](#lag-006), [LAG-012](#lag-012), inventory
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-005

**Bestand im Zulauf** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Receipt records stock already booked. No outstanding inbound quantity is derived from a procurement order or linked delivery schedule.
- **Remaining** Relate confirmed purchase lines/schedules to destination locations and compute outstanding inbound with partial receipts/cancel.
- **Persistence** `relation`, `projection`.
- **Dependencies** [LAG-015](#lag-015), purchasing, inventory
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-006

**Bestand in Umlagerung** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Signed movements operate on one stock position. Current stock data has no pending transfer or transit bucket.
- **Remaining** Define paired origin/destination transfer state and in-transit ownership; prevent double count on dispatch/receipt.
- **Persistence** `relation`, `projection`.
- **Dependencies** [LAG-017](#lag-017), [BST-001](#bst-001), inventory, wms
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-007

**Mindestbestand** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No minimum level on article or stock position; blocking below reserved implements a different invariant.
- **Remaining** Decide SKU/location scope and unit for minimum, then add editable policy and threshold boundary tests.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [BST-012](#bst-012), [BST-015](#bst-015), inventory
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-008

**Meldebestand** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No reorder point in Inventory settings, model or stock booking. Current availability offers one possible policy input.
- **Remaining** Define reorder-point formula versus explicit threshold, lead time and inbound credit; expose its state distinctly from minimum.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [BST-005](#bst-005), [BST-007](#bst-007), [BST-015](#bst-015), purchasing, inventory
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-009

**Maximalbestand** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current API bounds an individual movement request; it does not model a maximum stock target per location or article.
- **Remaining** Define allowed capacity versus procurement target and persistence/validation scope.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [BST-012](#bst-012), [LAG-009](#lag-009), [LAG-010](#lag-010), inventory
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-010

**Sicherheitsbestand** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Project stock uses physical minus reserved with no safety-stock term or allocation rule.
- **Remaining** Decide operational safety buffer versus sales channel publication policy; define location-aware thresholds and shortage behavior.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [BST-002](#bst-002), [BST-017](#bst-017), inventory
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-011

**Optimale Bestellmenge** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory/Sales stock paths contain quantities and movements but no inputs for order lot optimization, supplier multiples or lead time.
- **Remaining** Choose minimum/order multiple and economic order quantity policy; use procurement source conditions, demand and inbound projections.
- **Persistence** `computed`, `configuration`.
- **Dependencies** [BST-005](#bst-005), [BST-008](#bst-008), purchasing
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-012

**Mehrere Lager** · AP04 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Explicit multi-position article creation and exact text location filtering are implemented and covered by executed tests. Labels do not identify separate warehouse records.
- **Remaining** Add Warehouse identity and validated position/warehouse binding. Backfill text keys without merging separate stock-position IDs.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [LAG-001](#lag-001), [LAG-002](#lag-002), [LAG-004](#lag-004), inventory, wms
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-013

**Mehrere Lagerplätze** · AP04 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** One article can have multiple text location positions and item rows can be listed per label. No warehouse/bin distinction or topology is enforced.
- **Remaining** Introduce warehouse-scoped bin identities, valid bin selection and warehouse+bin query while preserving ledger/Sales references.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [BST-012](#bst-012), [LAG-007](#lag-007), inventory, wms
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-014

**Standardlagerplatz** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Positions list all locations and booking chooses one. Neither InventoryArticle nor position declarations reference a designated default location.
- **Remaining** Decide per article, warehouse or operation default and fallback for closed/unauthorized locations.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [BST-013](#bst-013), [LAG-014](#lag-014), inventory
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-015

**Nachbestellung bei Unterschreitung** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Stock booking changes quantity inside Inventory but has no low-stock event or supplier order creation path.
- **Remaining** Use threshold/input definitions to produce an idempotent replenishment suggestion and authorized purchasing action.
- **Persistence** `configuration`, `computed`, `process_ui`.
- **Dependencies** [BST-007](#bst-007), [BST-008](#bst-008), [BST-011](#bst-011), purchasing, inventory
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-016

**Überverkäufe erlauben / verbieten** · AP04 · P1

- Database `missing` · Backend / API `partial` · Frontend `missing` · Tests `partial`.
- **Observed** Inventory enforces a hard no-negative/no-overreservation rule and the concurrent-order test checks it. No intended toggle or backorder setting exists.
- **Remaining** Keep ledger invariant. Model intentional backorder as order policy without negative physical stock and add authorized controls and tests.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [BST-003](#bst-003), [BST-026](#bst-026), sales, inventory
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-017

**Verkaufskanalbezogene Bestandspuffer** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The availability query contains no sales-channel dimension; Inventory model contains no channel-specific stock allocation or buffer rule.
- **Remaining** Define scoped channel policy and protect publication against concurrent consumption and stale reads.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [BST-010](#bst-010), [BST-025](#bst-025), inventory, commerce
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-018

**Seriennummernverwaltung** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Article-level EAN and position movements identify articles and quantities, not serial units or lifecycle provenance.
- **Remaining** Introduce scoped serial identity with uniqueness policy, state/location trace and checked pick/return validation.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [LAG-025](#lag-025), inventory, wms, service
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-019

**Chargenverwaltung** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No batch/lot attribute or per-lot quantity in FinanceStockItem or movement payload. Operations are by position only.
- **Remaining** Introduce lot trace and lot-aware quantities, retention and receipt/withdrawal rules preserving position history.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [BST-020](#bst-020), [LAG-013](#lag-013), inventory, wms
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-020

**Mindesthaltbarkeitsdatum** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Timestamps in movements are event times. There is no batch expiry field or expiry check in stock mutation.
- **Remaining** Attach expiry to scoped lot rather than global article stock; define empty dates, time zone and consumption restriction.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [BST-019](#bst-019), [LAG-013](#lag-013), inventory, wms
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-021

**Bestandsbewertung** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Financial posted amounts and tracked stock deltas are available separately. No valuation method, per-movement cost layer or stock accounting linkage found.
- **Remaining** Agree unit costs, valuation method, event timing and replenishment/return reversal before adding valuation projection.
- **Persistence** `computed`, `projection`, `historical_snapshot`.
- **Dependencies** [AST-006](#ast-006), inventory, finance, purchasing
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-022

**Lagerbewegungshistorie** · AP04 · P1

- Database `implemented` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** FinanceStockMovement records signed physical and reservation deltas with timestamp, reason and stable project key. Single-key movement read and booking response do not expose chronological history.
- **Remaining** Add scoped per-position/article paginated ledger endpoint and visible history, covering sort, reversals, stable identifiers and archived references.
- **Persistence** `historical_snapshot`, `process_ui`.
- **Dependencies** [BST-001](#bst-001), [BST-003](#bst-003), [LAG-018](#lag-018), inventory
- **Evidence profile** [Inventory stock positions and article quantities](#stock-basic).

### BST-023

**Inventurhistorie** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory adjustments have reason and time but no count run, expected/observed session or signed closure history.
- **Remaining** Introduce count/correction linkage, recount/approval and evidence requirements for periodic and rolling counts.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [LAG-018](#lag-018), [LAG-019](#lag-019), [LAG-020](#lag-020), wms, inventory
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-024

**Reichweite des Lagerbestands** · AP04 · P2

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current positions and dated delivery/ledger are possible inputs, with no demand-window/stock-cover read model or product dashboard.
- **Remaining** Define demand rate, no-sales case, treatment of reserves and inbound, then compute scoped days-of-cover.
- **Persistence** `computed`, `projection`.
- **Dependencies** [BST-001](#bst-001), [AST-001](#ast-001), inventory, business-intelligence
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-025

**Veröffentlichbarer Bestand** · AP04 · P1

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Base available calculation consumes reservation once, but no buffer, mapping or external publishable-stock dimension exists.
- **Remaining** Define publishable projection max(0, eligible stock minus reservations minus effective policy buffer) and any reconciled connector ownership before publishing.
- **Persistence** `computed`, `projection`.
- **Dependencies** [BST-002](#bst-002), [BST-017](#bst-017), inventory, commerce
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

### BST-026

**Atomare Bestandsreservierung und Freigabe** · AP04 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Sales reserve/deliver/cancel uses stable movement keys and shared project lock. Executed tests prove single last-unit winner and synthetic replay. Source exposes reserve/deliver UI, with no general reservation release/expiry UI.
- **Remaining** Add reservation owner/reference and expiry semantics, automatic expiry release and multi-channel races. Do not equate aggregate reserved counter with autonomous expiring hold.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [BST-003](#bst-003), [BST-016](#bst-016), inventory, sales, commerce
- **Evidence profile** [Stock policy, reservations and future procurement](#stock-policy).

## LOG

### LOG-001

**Nettogewicht** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Item/stock model has no product net mass; carrier parcel weight is measured at shipment time.
- **Remaining** Choose authoritative article or variant net weight and canonical unit; validate edit and reuse in outbound calculation.
- **Persistence** `persisted_field`.
- **Dependencies** [LOG-002](#log-002), inventory
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-002

**Versandgewicht** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Existing weightGrams belongs to manually entered FinanceShipment.parcel, without article or packaging-weight source.
- **Remaining** Add article/pack-unit shipping weight or an explicit net+tare calculation, keeping actual booked weight separate.
- **Persistence** `persisted_field`, `computed`.
- **Dependencies** [LOG-001](#log-001), [LOG-009](#log-009), inventory, logistics
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-003

**Länge** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Parcel lengthMm is captured in Logistics only; article create/read/patch schema has no length.
- **Remaining** Model product length in base unit with dimensional validation and refresh full/quick display.
- **Persistence** `persisted_field`.
- **Dependencies** [LOG-006](#log-006), inventory
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-004

**Breite** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Parcel widthMm is captured in Logistics only; article create/read/patch schema has no width.
- **Remaining** Model product width in base unit with dimensional validation and controlled conversion in Logistics.
- **Persistence** `persisted_field`.
- **Dependencies** [LOG-006](#log-006), inventory
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-005

**Höhe** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Parcel heightMm is captured in Logistics only; article create/read/patch schema has no height.
- **Remaining** Model product height in base unit and expose alongside width/length.
- **Persistence** `persisted_field`.
- **Dependencies** [LOG-006](#log-006), inventory
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-006

**Verpackungsabmessungen** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Actual shipment parcel has three dimensions but reusable product packaging definitions have no dimensions or association.
- **Remaining** Model outer/inner dimensions on package type or item pack unit, preserving independent shipment snapshots.
- **Persistence** `relation`, `persisted_field`.
- **Dependencies** [LOG-009](#log-009), [VER-004](#ver-004), [VER-005](#ver-005), logistics
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-007

**Volumen** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Parcel numbers are validated; no product dimensions or volume calculation exists on article read, write or UI.
- **Remaining** Define volume source, precision and null/zero handling, computing from validated dimensions if appropriate.
- **Persistence** `computed`.
- **Dependencies** [LOG-003](#log-003), [LOG-004](#log-004), [LOG-005](#log-005), inventory
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-008

**Versandklasse** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipment service is a carrier string, without article classification or eligibility rules.
- **Remaining** Create scoped shipping-class definition and Inventory reference consumed through Logistics policy.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [VSR-007](#vsr-007), inventory, logistics
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-009

**Verpackungseinheiten** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Article unit is a single immutable key. No unit hierarchy, conversion factor, pack quantity or per-package link is available.
- **Remaining** Define packaging units distinct from stock base unit and preserve Sales/base quantity semantics.
- **Persistence** `relation`.
- **Dependencies** [LOG-010](#log-010), [LOG-016](#log-016), [VER-001](#ver-001), inventory
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-010

**EAN je Verpackungseinheit** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** InventoryArticle.ean is a single article value. No barcode assigned by pack level, packaging unit or conversion; parcel schema has no barcode.
- **Remaining** Put package GTIN on scoped packaging relation with validation and scanning semantics.
- **Persistence** `relation`.
- **Dependencies** [LOG-009](#log-009), [LAG-024](#lag-024), inventory
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-011

**Sperrgut** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Parcel dimension/weight validation caps sizes but stores no article bulky goods classification or service exclusion.
- **Remaining** Define bulky-service rule or managed attribute, thresholds and override audit separately from physical size capture.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [LOG-003](#log-003), [LOG-004](#log-004), [LOG-005](#log-005), [VSR-008](#vsr-008), logistics
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-012

**Gefahrgutkennzeichnung** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Article and parcel schemas expose no hazardous-goods classification. Weight and address constraints do not classify hazards.
- **Remaining** Define controlled dangerous-goods codes and authorities, then add eligibility checks on Logistics contracts.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [VSR-009](#vsr-009), inventory, logistics
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-013

**Versandbeschränkungen** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Logistics accepts chosen carrier/service and parcel schema. No article country, carrier, license or destination exclusion is enforced.
- **Remaining** Define permitted shipping restrictions and decision evidence, including cross-border and safety conditions.
- **Persistence** `configuration`.
- **Dependencies** [LOG-008](#log-008), [LOG-012](#log-012), [VSR-012](#vsr-012), logistics
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-014

**Separater Versand erforderlich** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipment supports multiple parcels against delivered capacity in service, while UI sends all delivery lines and no item-level separate shipment rule.
- **Remaining** Add separately-shipped rule and operational split/validation preserving delivery capacities.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [LOG-013](#log-013), [LAG-023](#lag-023), logistics
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-015

**Bevorzugte Verpackung** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The parcel form takes manual dimensions and no item recommendation/default packaging relation.
- **Remaining** Create article-to-pack preference, validate compatibility and allow manual override with historical actual parcel values.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [VER-001](#ver-001), [VER-010](#ver-010), [VER-011](#ver-011), inventory, logistics
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

### LOG-016

**Paletteneinheiten** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Single article unit and parcel measurements contain no pallet unit conversion, layering or quantity.
- **Remaining** Model pallet level as scoped unit conversion plus packaging definition and enforce consistent lower-level multiplication.
- **Persistence** `relation`.
- **Dependencies** [LOG-009](#log-009), [VER-003](#ver-003), inventory, logistics
- **Evidence profile** [Article physical data and shipment parcel snapshot](#article-logistics).

## AST

### AST-001

**Verkaufte Menge nach Zeitraum** · AP07 · P1

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceDelivery.deliveredOn/lines and Sales itemId can yield fulfilled units; no scoped article-by-period aggregate exists.
- **Remaining** Define sold versus delivered/invoiced/net-of-returns basis, join stable article identity and build read endpoint with date boundary tests.
- **Persistence** `computed`, `projection`.
- **Dependencies** [BST-001](#bst-001), [AST-007](#ast-007), sales, business-intelligence
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-002

**Artikelumsatz** · AP07 · P1

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Issued invoice snapshots retain line ID, unit net, quantity, tax and currency; reporting today is ledger grouped and not by article.
- **Remaining** Aggregate snapshot-referenced article lineage, credits and currency policy without recalculating prices from present day master.
- **Persistence** `computed`, `historical_snapshot`, `projection`.
- **Dependencies** [AST-001](#ast-001), sales, finance, business-intelligence
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-003

**Rohertrag** · AP07 · P1

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Issued revenue facts are available, but Inventory records quantity deltas without historical item cost or accepted costing policy.
- **Remaining** Agree gross profit method and matched sale/return cost layers, then combine with revenue across periods/currencies.
- **Persistence** `computed`, `projection`.
- **Dependencies** [AST-002](#ast-002), [BST-021](#bst-021), finance, business-intelligence
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-004

**Offene Kundenaufträge** · AP07 · P1

- Database `implemented` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** FinanceSaleLine itemId and native Sales outstanding formula preserve data source. Sales overview and executed order tests expose quantities per order, without article reverse drill-down.
- **Remaining** Expose outstanding order lines by stable article ID in Inventory/BI through authorized Sales query; cover cancel/partial delivery.
- **Persistence** `computed`, `process_ui`.
- **Dependencies** [BST-026](#bst-026), sales, inventory
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-005

**Offene Lieferantenbestellungen** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Stock receipts record completed physical movements; no supplier order line with open expected quantity is available.
- **Remaining** Build procurement orders/receipts and an authorized outstanding-supplier-lines projection keyed by article.
- **Persistence** `computed`, `projection`.
- **Dependencies** [BST-005](#bst-005), purchasing, business-intelligence
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-006

**Lagerwert** · AP07 · P1

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory can read current quantitative balance, but Finance ledger lookup has no accepted article stock cost layers or asset snapshot mapping.
- **Remaining** Define valuation and time/currency basis, then derive stock value without duplicating quantity balances.
- **Persistence** `computed`, `projection`.
- **Dependencies** [BST-021](#bst-021), [AST-003](#ast-003), finance, inventory
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-007

**Retourenquote** · AP07 · P2

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceReturnCase relates origin parcel and can mark received; movements capture returned quantities. No article return-rate benchmark/denominator is in service or UI.
- **Remaining** Define received vs requested numerator, shipped units/date cohorts and handling of partial/non-stock returns.
- **Persistence** `computed`, `projection`.
- **Dependencies** [AST-001](#ast-001), [VSA-015](#vsa-015), logistics, business-intelligence
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-008

**Absatz je Verkaufskanal** · AP07 · P2

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales and delivery lines are persisted; current externalKey idempotency is not a normalized sales channel dimension.
- **Remaining** Add channel identity/attribution contract and aggregate date/quantity with an explicit unknown channel cohort.
- **Persistence** `computed`, `external_mapping`, `projection`.
- **Dependencies** [AST-001](#ast-001), [EC-001](shared-platform.md#ec-001), sales, commerce, business-intelligence
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-009

**Absatz je Kundengruppe** · AP07 · P2

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales offer relates company, but no audited historical customer-group classification is attached for order-based article analytics.
- **Remaining** Choose snapshot vs current group definition with CRM and add authorized aggregation and unknown-group test cases.
- **Persistence** `computed`, `projection`.
- **Dependencies** [AST-001](#ast-001), crm, business-intelligence
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-010

**Absatzentwicklung** · AP07 · P2

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Dated deliveries and invoices provide period facts, but reports.ts groups ledger amounts rather than trend by article.
- **Remaining** Expose comparable historical time bins and units with period and quantity semantics from AST-001.
- **Persistence** `computed`, `projection`.
- **Dependencies** [AST-001](#ast-001), [AST-002](#ast-002), business-intelligence
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-011

**Lagerumschlag** · AP07 · P2

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Movement ledger includes time and change amounts needed for period stock reconstruction, but no average inventory/turnover query exists.
- **Remaining** Define consumption vs cost basis and opening/valuation treatment; make zero average inventory explicit.
- **Persistence** `computed`, `projection`.
- **Dependencies** [BST-021](#bst-021), [BST-022](#bst-022), [AST-001](#ast-001), business-intelligence
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-012

**ABC-Analyse** · AP07 · P2

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current ledger and Sales facts could feed ranking, but report paths lack article ABC thresholds, class retention or snapshot.
- **Remaining** Agree ranking dimension and tie/frequency policy, then compute class with reproducible period scope.
- **Persistence** `computed`, `configuration`, `projection`.
- **Dependencies** [AST-002](#ast-002), [AST-003](#ast-003), business-intelligence
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

### AST-013

**KI-gestützte Absatzprognose** · AP07 · P3

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Dated Sales/stock facts are possible signals. Existing non-ERP analytics and AI plumbing do not expose a product-demand forecast.
- **Remaining** Define training/validation cohort, permission, forecast freshness, error metric and source baseline before any AI call.
- **Persistence** `computed`, `projection`.
- **Dependencies** [AST-010](#ast-010), [BST-024](#bst-024), business-intelligence
- **Evidence profile** [Article facts, Sales snapshots and BI projections](#article-reporting).

## VSD

### VSD-001

**Dienstleistername** · AP04 · P1

- Database `missing` · Backend / API `partial` · Frontend `partial` · Tests `missing`.
- **Observed** FinanceShipment carrier is a code, while availableCarriers and the picker label expose a fixed synthetic name.
- **Remaining** Add a scoped provider registry and selectable display name lifecycle, preserving carrier code in booked records.
- **Persistence** `persisted_field`.
- **Dependencies** [VSA-002](#vsa-002), logistics
- **Evidence profile** [Logistics carrier adapter and provider account](#carrier-master).

### VSD-002

**Logo** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No logo relation on shipment/provider metadata or media selector in Logistics. Generic platform files do not attach branding to carriers.
- **Remaining** If required, add authorized carrier-to-file relation with controlled public scope and fallback.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [VSD-001](#vsd-001), logistics
- **Evidence profile** [Logistics carrier adapter and provider account](#carrier-master).

### VSD-003

**Kundennummer beim Dienstleister** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Provider reference is generated per shipment; no customer/account number is stored or accepted by the booking contract.
- **Remaining** Add distinct scoped provider-account number and protected integration binding, separate from runtime reference IDs.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [VSD-009](#vsd-009), [VSD-005](#vsd-005), logistics
- **Evidence profile** [Logistics carrier adapter and provider account](#carrier-master).

### VSD-004

**Vertragsinformationen** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Contracts module covers general business contracts but Logistics carrier/booking records have no contract link, rate version or effective period.
- **Remaining** Reference approved Logistics account/contract data and decide what pricing terms need historical snapshots without copying confidential records.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [VSD-009](#vsd-009), [VSA-005](#vsa-005), logistics, contracts
- **Evidence profile** [Logistics carrier adapter and provider account](#carrier-master).

### VSD-005

**API-Verbindung** · AP04 · P1

- Database `missing` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Synthetic carrier implements API-shaped book/lookup/track with executed replay/recovery evidence. Shared Connections can decrypt a credential, but Logistics has no real credential/provider binding or admin setup UI.
- **Remaining** Register approved live provider and encrypted scoped connection, contract and environment validation, audit and test-mode barrier. Verify provider-specific idempotency before enabling.
- **Persistence** `configuration`, `external_mapping`.
- **Dependencies** [VSD-006](#vsd-006), [VSD-009](#vsd-009), logistics
- **Evidence profile** [Logistics carrier adapter and provider account](#carrier-master).

### VSD-006

**Test- und Produktivumgebung** · AP04 · P1

- Database `missing` · Backend / API `partial` · Frontend `missing` · Tests `partial`.
- **Observed** Fixture registration is gated by global EXECUTION_MODE=test. There is no per-account production adapter or persisted environment and UI choice.
- **Remaining** Model environment and credentials per account and enforce distinct external endpoints and test validation on the production route before feature enablement.
- **Persistence** `configuration`, `external_mapping`.
- **Dependencies** [VSD-005](#vsd-005), [VSD-009](#vsd-009), logistics
- **Evidence profile** [Logistics carrier adapter and provider account](#carrier-master).

### VSD-007

**Tracking-URL** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Tracking number and event state are present; provider URLs or validated URL templates are absent from Logistics catalog, routes and display.
- **Remaining** Add validated provider tracking URL template/formatter without emitting arbitrary redirects or exposing extra identifiers.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [VSD-001](#vsd-001), [VSA-010](#vsa-010), logistics
- **Evidence profile** [Logistics carrier adapter and provider account](#carrier-master).

### VSD-008

**Unterstützte Versandprodukte** · AP04 · P1

- Database `missing` · Backend / API `partial` · Frontend `missing` · Tests `missing`.
- **Observed** The adapter accepts free-text service and UI text input. It has no provider products listing, availability or compatibility validator.
- **Remaining** Model supported service codes per adapter/account and filter picker choices with validity constraints.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [VSA-004](#vsa-004), [VSD-005](#vsd-005), logistics
- **Evidence profile** [Logistics carrier adapter and provider account](#carrier-master).

### VSD-009

**Mehrere Versandkonten** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Fixture lookup has one in-memory adapter; FinanceShipment has no carrier account ID or selection policy.
- **Remaining** Add distinct tenant-owned accounts and bind address/service/credential/contract usage to an authorized account per shipment.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [VSD-003](#vsd-003), [VSD-005](#vsd-005), [VSD-010](#vsd-010), logistics
- **Evidence profile** [Logistics carrier adapter and provider account](#carrier-master).

### VSD-010

**Absenderprofile** · AP04 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `missing`.
- **Observed** FinanceShipment.parcel.sender, parcelInput and ShippingView capture per-shipment sender snapshots manually. There is no reusable sender profile or account default.
- **Remaining** Add validated sender profile and version selection by account/site while retaining actual historical parcel sender.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [VSD-009](#vsd-009), [LAG-003](#lag-003), logistics
- **Evidence profile** [Logistics carrier adapter and provider account](#carrier-master).

## VSA

### VSA-001

**Bezeichnung** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Existing Logistics service is a free-text code and UI label identifies its input. There is no persisted independently named shipping method.
- **Remaining** Create scoped shipping method ID/name and authoring flow, preserving past raw service references.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [VSA-002](#vsa-002), [VSA-004](#vsa-004), logistics
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-002

**Zugeordneter Versanddienstleister** · AP04 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** FinanceShipment persists carrier and service together, and UI selects carrier on parcel. Executed tests use both in fixture booking but no master-to-provider relation.
- **Remaining** Attach reusable ShippingMethod to valid carrier/account and snapshot the chosen method on each parcel.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [VSD-009](#vsd-009), [VSA-001](#vsa-001), logistics
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-003

**Standard, Express, Spedition, Abholung** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Any service key is accepted. There is no standard/express/freight/pickup policy enum or pickup path that avoids carrier booking.
- **Remaining** Define method types and capability-specific execution including no-carrier pickup semantics.
- **Persistence** `configuration`.
- **Dependencies** [VSA-001](#vsa-001), [VSA-004](#vsa-004), logistics
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-004

**Versandprodukt / Servicecode** · AP04 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Shipment.service stores a free-text carrier service code passed to the test adapter; UI enters it manually. Executed book cases show the operable transaction representation.
- **Remaining** Add validated reusable provider product mapping and allowed method options with provider-specific code validation.
- **Persistence** `external_mapping`, `historical_snapshot`.
- **Dependencies** [VSD-008](#vsd-008), [VSA-002](#vsa-002), logistics
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-005

**Versandkosten** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Booking returns actual costMinor after selection. No shipping method rate or pre-booking estimate is stored, evaluated or displayed.
- **Remaining** Define rate quotation/basis and currency separately from actual booked fees, via scoped Logistics rules.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [VSA-006](#vsa-006), [VSR-001](#vsr-001), logistics, sales
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-006

**Tatsächliche Versandkosten** · AP04 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `partial` · Tests `missing`.
- **Observed** FinanceShipment.costMinor/currency are validated by validBooking and written with label by settleBooking. ShippingView formats the returned actual cost. Booking tests cover the transition but lack an explicit assertion of persisted/displayed cost and currency.
- **Remaining** Add exact amount/currency/read-projection assertions and settle display precision for currencies with non-two-decimal minor units. Verify real adapter once enabled.
- **Persistence** `historical_snapshot`, `process_ui`.
- **Dependencies** [VSD-005](#vsd-005), logistics, finance
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-007

**Steuerklasse** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceSaleLine can carry document tax basis points. Logistics method model and carrier fee carry no shipping tax class.
- **Remaining** Define shipping method tax policy and copy applied tax values at Sales pricing/issue time without rewriting historical values.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [VSA-005](#vsa-005), logistics, sales, finance
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-008

**Lieferzeit** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipment tracking records actual fulfillment events and timestamps. No expected delivery lead time or date policy exists by method.
- **Remaining** Capture method SLA/estimated transit and clarify calendar, origin/destination and carrier exceptions.
- **Persistence** `persisted_field`, `computed`.
- **Dependencies** [VSD-008](#vsd-008), logistics
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-009

**Versicherung** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No insurance amount/flag appears in parcelInput, adapter book carrier contract, shipment model or form.
- **Remaining** Extend method policy and parcel quote with carrier-supported insurance options and stable historic coverage values.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [VSD-008](#vsd-008), [VSA-005](#vsa-005), logistics
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-010

**Tracking erforderlich** · AP04 · P1

- Database `missing` · Backend / API `partial` · Frontend `missing` · Tests `partial`.
- **Observed** validBooking requires a nonempty tracking number for every current carrier booking. Tracking state is persisted, but no method-level required/optional setting exists.
- **Remaining** Define method capability and non-tracked modes such as pickup; enforce setting before completion and in UI.
- **Persistence** `configuration`.
- **Dependencies** [VSA-003](#vsa-003), [VSD-007](#vsd-007), logistics
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-011

**Versandmail aktivieren** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Tracking event has a boolean notified marker for monotonic state advancement and audit; no ShippingMethod email flag or tracked shipment-email delivery flow was found in Logistics.
- **Remaining** Define event subscription, recipients/template, idempotency and consent before optional operational mail sends.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [VSA-010](#vsa-010), logistics, platform
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-012

**Etikettenformat** · AP04 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Booking stores a generated PDF and label route downloads PDF. No reusable format selector, printer formats or per-method settings. Executed fixture shows PDF-label flow available.
- **Remaining** Model acceptable label formats per provider/method, validate storage and delivery capabilities, and test compatibility.
- **Persistence** `configuration`, `historical_snapshot`.
- **Dependencies** [VSA-013](#vsa-013), [LAG-026](#lag-026), logistics
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-013

**Versandlabel automatisch erstellen** · AP04 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Explicit book action triggers label generation, validated storage and reconciliation after ambiguous responses. Test-only adapter and no automatic trigger from shipping method or pack execution.
- **Remaining** Connect automatic behavior to explicit workflow configuration and keep intent/recovery idempotent and reviewable.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [VSD-005](#vsd-005), [VSA-012](#vsa-012), [LAG-026](#lag-026), logistics
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-014

**Mapping externer Versandarten** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceShipment.externalKey is a transaction idempotency key and service is provider text. No channel-level external method mapping exists.
- **Remaining** Map external shop method IDs to approved internal shipping methods/account per scope and log unmapped cases.
- **Persistence** `external_mapping`, `configuration`.
- **Dependencies** [EC-001](shared-platform.md#ec-001), [VSA-001](#vsa-001), commerce, logistics
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-015

**Retourenlabel erstellen** · AP04 · P2

- Database `implemented` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** FinanceReturnCase and return FinanceShipment bind an origin and invert parcel address. Existing routes/UI can book and download return label via the same adapter. Executed fixture proves origin binding, booking and one physical restock.
- **Remaining** Configure approved production adapter, define partial-return parcel handling and add exact production-eligible return-label validation.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [VSD-005](#vsd-005), [VSA-013](#vsa-013), logistics, inventory
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

### VSA-016

**Standardverpackung** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current shipment manually records measured parcel fields, and carrier service has no default Packaging relation.
- **Remaining** Attach compatible default package with override, snapshot actual measurements, and check capacity/service fit.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [VER-001](#ver-001), [VER-010](#ver-010), logistics
- **Evidence profile** [Shipment, carrier service, booked cost and return label](#shipping-parcel).

## VSR

### VSR-001

**Versandkostenregel nach Lieferland / Zone** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Destination country is validated in shippingAddress, yet no country or zone rate is applied.
- **Remaining** Provide country/zone membership and scoped rate evaluator with overlaps, precedence and currency tests.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [VSA-005](#vsa-005), logistics
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-002

**Versandkostenregel nach Gewicht** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** parcelInput bounds weight for validation only. No configured weight brackets or surcharge logic.
- **Remaining** Define chargeable weight and units, dimensional weight policy and boundary inclusivity, then evaluate rules.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [LOG-002](#log-002), [VSA-005](#vsa-005), logistics
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-003

**Versandkostenregel nach Bestellwert** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales unit net and quantity persist, but Logistics insertion checks delivered quantities and does not evaluate order value or rate.
- **Remaining** Define net/gross and currency basis for order-value rate thresholds with historical applied decision.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [VSA-005](#vsa-005), logistics, sales
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-004

**Versandkostenfreie Bestellgrenze** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Actual provider cost may be any valid nonnegative amount, without order-based free-shipping eligibility.
- **Remaining** Implement explicit price threshold and precedence against surcharges, per-channel currency/discount behavior.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [VSR-003](#vsr-003), [VSR-013](#vsr-013), logistics
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-005

**Regeln nach Postleitzahl** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** shippingAddress accepts postal code text, with no prefix/zone predicate or delivery eligibility evaluation.
- **Remaining** Implement locale-aware normalization, matching and precedence including ambiguous/missing postal codes.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [VSR-001](#vsr-001), [VSR-013](#vsr-013), logistics
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-006

**Regeln nach Kundengruppe** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipment derives company ID from Sales fulfillment. No CRM group predicate is evaluated during shipping rule selection.
- **Remaining** Add authorized historical or requested group input from CRM and define behavior with no group or license.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [VSR-013](#vsr-013), logistics, crm
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-007

**Regeln nach Versandklasse** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Chosen parcel service is independent of item shipping class, which Inventory has not modeled.
- **Remaining** Define class combination per parcel and shipping-method eligibility/cost based on that classification.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [LOG-008](#log-008), [VSR-012](#vsr-012), inventory, logistics
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-008

**Regeln nach Artikelabmessungen / Volumen** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** ParcelInput records and limits size but no dimensional-rate or eligibility algorithm exists.
- **Remaining** Align dimensional weight, volume and oversize inputs across article/pack/actual parcel with per-service rules.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [LOG-006](#log-006), [LOG-007](#log-007), [VSR-002](#vsr-002), logistics
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-009

**Regeln nach Gefahrgut** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Article/parcel have no controlled dangerous goods input. Existing carrier booking makes no hazard-class decision.
- **Remaining** Require an auditable controlled declaration and eligibility rules for destinations, account and service choices.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [LOG-012](#log-012), [LOG-013](#log-013), [VSR-012](#vsr-012), logistics
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-010

**Regeln nach Verkaufskanal** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipping create inputs carry no Commerce channel dimension or per-channel rate policy.
- **Remaining** Define channel identity and configured shipping-rule overrides with explicit fallback for internal orders.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [VSA-014](#vsa-014), [EC-001](shared-platform.md#ec-001), commerce, logistics
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-011

**Regeln nach Bestellmenge** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipment quantities are checked against Sales delivery, not used as a rule input for price or eligibility.
- **Remaining** Define group/line quantities eligible for shipping decision and unit conversion semantics.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [VSR-013](#vsr-013), [LOG-009](#log-009), logistics
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-012

**Automatische Auswahl zulässiger Versandart** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipping form currently chooses provider/service manually; insertShipment validates capacity but does not calculate eligible methods.
- **Remaining** Evaluate exclusion/eligibility then deterministic ranking with a user-safe no-valid-method state and reasons.
- **Persistence** `computed`, `process_ui`.
- **Dependencies** [VSR-001](#vsr-001), [VSR-007](#vsr-007), [VSR-009](#vsr-009), [VSR-013](#vsr-013), logistics
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

### VSR-013

**Regelprioritäten, Gültigkeit und Konfliktauflösung** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No configured predicate records or rule-resolution trace exist; historical price in FinanceShipment reflects provider result only.
- **Remaining** Define effective dates, deterministic precedence, conflict detection and snapshot release decisions for later audit.
- **Persistence** `configuration`, `historical_snapshot`.
- **Dependencies** [VSA-005](#vsa-005), [VSR-012](#vsr-012), logistics
- **Evidence profile** [Shipping methods, eligibility and rate selection](#shipping-rules).

## VER

### VER-001

**Verpackungsnummer** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceShipment ID and providerReference identify shipments only; no reusable packaging number exists.
- **Remaining** Create scoped package identity/key independent of provider labels and article IDs.
- **Persistence** `persisted_field`.
- **Dependencies** [VSA-016](#vsa-016), logistics
- **Evidence profile** [Packaging master, stock and pack selection](#packaging).

### VER-002

**Verpackungsname** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No named packaging entity or name in the shipping parcel snapshot.
- **Remaining** Add human-readable packaging name tied to stable package identity and archives.
- **Persistence** `persisted_field`.
- **Dependencies** [VER-001](#ver-001), logistics
- **Evidence profile** [Packaging master, stock and pack selection](#packaging).

### VER-003

**Verpackungstyp (Karton, Palette, Umschlag)** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Parcel dimensions do not classify carton, pallet or envelope; no type selector is present.
- **Remaining** Define controlled packaging types and per-type constraints, including pallet unit relationship.
- **Persistence** `configuration`.
- **Dependencies** [VER-001](#ver-001), [LOG-016](#log-016), logistics
- **Evidence profile** [Packaging master, stock and pack selection](#packaging).

### VER-004

**Innenabmessungen** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Actual shipment dimensions exist, but no internal usable dimensions on a pack definition.
- **Remaining** Store usable inner dimensions and define orientation rules for fit checks.
- **Persistence** `persisted_field`.
- **Dependencies** [VER-005](#ver-005), [VER-011](#ver-011), logistics
- **Evidence profile** [Packaging master, stock and pack selection](#packaging).

### VER-005

**Außenabmessungen** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Manual parcel form supplies actual external dimensions to shipment history. No packaging-master outer dimensions are stored or used.
- **Remaining** Maintain validated outer dimensions on packaging and copy actual accepted values to shipment.
- **Persistence** `persisted_field`.
- **Dependencies** [VER-004](#ver-004), [LOG-006](#log-006), logistics
- **Evidence profile** [Packaging master, stock and pack selection](#packaging).

### VER-006

**Eigengewicht** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Parcel weightGrams is total shipping weight; no package empty weight is available.
- **Remaining** Persist package tare in canonical unit, with optional independent measured parcel weight on the shipment.
- **Persistence** `persisted_field`.
- **Dependencies** [LOG-001](#log-001), [LOG-002](#log-002), [VER-001](#ver-001), logistics
- **Evidence profile** [Packaging master, stock and pack selection](#packaging).

### VER-007

**Maximales Ladegewicht** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Global parcel weight validation bounds adapter input. No max load on specific reusable package or fit check.
- **Remaining** Store package load rating and validate payload separately from legally/provider-bounded gross weight.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [VER-006](#ver-006), [VER-011](#ver-011), logistics
- **Evidence profile** [Packaging master, stock and pack selection](#packaging).

### VER-008

**Verpackungskosten** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Booked cost belongs to carrier shipment and does not represent packaging material cost.
- **Remaining** Choose package cost/currency/quantity-unit basis and record applied cost if downstream expenses need historical snapshots.
- **Persistence** `persisted_field`, `historical_snapshot`.
- **Dependencies** [VSA-006](#vsa-006), [BST-021](#bst-021), logistics, finance
- **Evidence profile** [Packaging master, stock and pack selection](#packaging).

### VER-009

**Verpackungsbestand** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Generic Inventory can book a stock item, but no packaging-definition stock/consumption workflow ties material to packing.
- **Remaining** Determine packaging inventory scope, point of consumption/reserve and authorized movement integration.
- **Persistence** `relation`, `projection`.
- **Dependencies** [VER-001](#ver-001), [LAG-023](#lag-023), logistics, inventory
- **Evidence profile** [Packaging master, stock and pack selection](#packaging).

### VER-010

**Passende Versandarten** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current shipping method input is free text and not linked to pack size/type restrictions.
- **Remaining** Add compatibility between governed packaging/item and shipping method, including conflict/fallback policy.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [VER-001](#ver-001), [VSA-001](#vsa-001), [VSR-012](#vsr-012), logistics
- **Evidence profile** [Packaging master, stock and pack selection](#packaging).

### VER-011

**Automatische Verpackungsauswahl** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipment form takes manual weight/dimensions; no fit or packaging recommendation service in Inventory or Logistics.
- **Remaining** Choose algorithm accounting for inner dimensions, gross/maximum load, packaging stock and compatible method with manual override.
- **Persistence** `computed`, `process_ui`.
- **Dependencies** [VER-004](#ver-004), [VER-007](#ver-007), [VER-009](#ver-009), [VER-010](#ver-010), logistics
- **Evidence profile** [Packaging master, stock and pack selection](#packaging).

## LAG

### LAG-001

**Lagernummer** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceStockItem.location text keys identify positions for one SKU and project. A separately managed warehouse number does not exist.
- **Remaining** Create Warehouse identity and scoped human-readable key; reconcile legacy strings before mandatory FK, keeping item and movement references.
- **Persistence** `persisted_field`.
- **Dependencies** [BST-012](#bst-012), [LAG-004](#lag-004), inventory, wms
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-002

**Lagername** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory lists location strings, with no warehouse display name or stable warehouse object used by other modules.
- **Remaining** Define independent warehouse name and lifecycle, editable through authorized Inventory/WMS surface.
- **Persistence** `persisted_field`.
- **Dependencies** [LAG-001](#lag-001), inventory, wms
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-003

**Lageradresse** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipping parcel keeps manually entered sender snapshots, but locations and article positions have no warehouse address association.
- **Remaining** Choose scoped address/site reference and retain historical shipping sender separately.
- **Persistence** `relation`.
- **Dependencies** [LAG-001](#lag-001), [VSD-010](#vsd-010), inventory, logistics
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-004

**Zugehörige Organisation / Standort** · AP04 · P1

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory positions already carry workspace/project and enforced cross-scope FKs. They do not link a real warehouse to an organization/site footprint.
- **Remaining** Decide whether each warehouse is project-owned or org master with explicit project authorization, then scope site references and licensing.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [LAG-001](#lag-001), platform, inventory
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-005

**Lagertyp (Standard, Außenlager, FBA, Dropshipping, Retourenlager)** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Stock location is one free-text selector. No standard/external/FBA/dropship/returns warehouse type feeds routing or reservation.
- **Remaining** Model warranted types, eligibility and editable semantics with physical versus virtual stock ownership.
- **Persistence** `configuration`.
- **Dependencies** [LAG-001](#lag-001), [EC-001](shared-platform.md#ec-001), inventory, commerce
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-006

**Lagerzonen: Wareneingang, Warenausgang, Kommissionierung, Quarantäne** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No independent warehouse or zone classification. A position manually named quarantine still enters available calculation.
- **Remaining** Introduce warehouse zones and excluded-state rules with authorized transitions/tests.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [BST-004](#bst-004), [LAG-001](#lag-001), [LAG-012](#lag-012), wms, inventory
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-007

**Hierarchische Lagerplätze (Regal, Fach, Ebene)** · AP04 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `missing`.
- **Observed** Current article positions can reference multiple text locations and Inventory can filter them. There is no parent/child bin hierarchy or scoped unique path.
- **Remaining** Add zone/bin scope, parent constraints, no cycles and archive handling for occupied positions.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [BST-013](#bst-013), [LAG-006](#lag-006), wms, inventory
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-008

**Lagerplatzbarcode** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Article EAN relates to article master. Location keys support exact text filtering, with no barcode field or scan resolver for bins.
- **Remaining** Define stable scoped alternate IDs and collision checks for barcode scanning in bin workflows.
- **Persistence** `persisted_field`, `process_ui`.
- **Dependencies** [LAG-007](#lag-007), [LAG-027](#lag-027), wms
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-009

**Lagerplatzvolumen** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current location cannot store static capacity/dimensions. Parcel measurements are a logistics snapshot elsewhere.
- **Remaining** Choose physical volume unit/capacity semantics per bin and use article/pack dimensions for capacity policy.
- **Persistence** `persisted_field`, `computed`.
- **Dependencies** [LAG-007](#lag-007), [LOG-007](#log-007), wms
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-010

**Maximales Lagerplatzgewicht** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No maximum weight tied to location. Movement quantity constraints guard units and reservation, not load.
- **Remaining** Define bin weight capacity and compute loaded weight from trustworthy item facts with unknown-weight handling.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [LAG-007](#lag-007), [LOG-001](#log-001), wms
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-011

**Lagerplatzbelegung** · AP04 · P2

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Current stock exists per position/location and tested read projections show units. No location-wide utilization/occupied/free capacity across articles.
- **Remaining** Define capacity dimensions and aggregate independent article stock without counting the same shared location twice.
- **Persistence** `computed`, `projection`, `process_ui`.
- **Dependencies** [LAG-009](#lag-009), [LAG-010](#lag-010), [BST-001](#bst-001), wms, inventory
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-012

**Für Verkauf und Reservierungen freigegeben** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales requests a position ID. Inventory bounds onHand/reserved but evaluates no location sellable or reservable flag.
- **Remaining** Set a policy per site/zone/bin plus behavior when disabling a location with outstanding reservations.
- **Persistence** `configuration`.
- **Dependencies** [BST-002](#bst-002), [BST-004](#bst-004), [LAG-006](#lag-006), inventory, wms
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-013

**FIFO / FEFO** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Stock deductions target a chosen position not lot/serial allocation. No dates enable FEFO, and no lot allocator shows FIFO.
- **Remaining** Choose FIFO/FEFO and treatment of expired/undated lots with deterministic tie-break and override recording.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [BST-019](#bst-019), [BST-020](#bst-020), [LAG-014](#lag-014), wms, inventory
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-014

**Bevorzugte Entnahmeplätze** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Booking chooses manual location and reserve uses line itemId. No preference ranking for pick location.
- **Remaining** Set valid ranking by article, location, operation and reservation policy with audit of exceptions.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [BST-014](#bst-014), [LAG-013](#lag-013), wms
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-015

**Einlagerung** · AP04 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory receipt adds units to a selected position and writes an idempotent movement. UI offers receipt and executed inventory test confirms persisted result. No directed putaway or inbound order association.
- **Remaining** Define optional purchasing reference, explicit receipt-to-zone-to-bin state and directed putaway validation.
- **Persistence** `process_ui`, `historical_snapshot`.
- **Dependencies** [BST-005](#bst-005), [LAG-006](#lag-006), inventory, purchasing, wms
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-016

**Auslagerung** · AP04 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory supports withdrawal against one location with reserve guard, and Sales delivery consumes reserved stock in same transaction. UI offers both basic paths; executed Sales cases cover delivery quantity.
- **Remaining** Define advanced pick/dispatch sequence and location/lot audit if WMS is enabled. Add explicit standalone withdrawal edge cases.
- **Persistence** `process_ui`, `historical_snapshot`.
- **Dependencies** [BST-026](#bst-026), [LAG-021](#lag-021), inventory, sales, wms
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-017

**Umlagerung** · AP04 · P1

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Multiple positions and independent signed movements exist. No paired stock-transfer entity or atomic operation links a withdrawal with receipt.
- **Remaining** Introduce transfer lifecycle, lock and monotonic received state; preserve in-transit math, lot IDs and idempotent replay.
- **Persistence** `relation`, `process_ui`, `historical_snapshot`.
- **Dependencies** [BST-006](#bst-006), [BST-013](#bst-013), wms, inventory
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-018

**Bestandskorrektur** · AP04 · P1

- Database `verified` · Backend / API `verified` · Frontend `implemented` · Tests `verified`.
- **Observed** Inventory adjustment permits signed qty respecting reservation and records movement/reason. Booking presents adjustment in article workspace. Executed Sales last-unit case applies a negative count correction and reconciles movements to aggregate availability.
- **Remaining** Generic correction is covered. Add approval/recount integration only as separate inventory-count workflow.
- **Persistence** `process_ui`, `historical_snapshot`.
- **Dependencies** [BST-022](#bst-022), [BST-023](#bst-023), [LAG-019](#lag-019), inventory
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-019

**Stichtagsinventur** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Movement timestamps support later history but no stock-count cutoff, freeze/session, observed counts or reconciliation screen.
- **Remaining** Add counted-as-of date, expected snapshots, variance approval and adjustment link for a scheduled stocktake.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [LAG-018](#lag-018), [BST-023](#bst-023), wms, inventory
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-020

**Permanente Inventur** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No rolling count schedule or count states exist in Inventory routes or the article UI.
- **Remaining** Model cycle count frequency, locational scope, reassignment, discrepancy review and idempotent adjustments.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [LAG-019](#lag-019), [LAG-018](#lag-018), wms
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-021

**Picklisten** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales order and delivery lines show quantities, without location/lot-directed pick tasks, ownership or picked confirmation.
- **Remaining** Add pick plan from eligible reservations and controlled per-line pick completion while keeping Sales delivery authoritative.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [LAG-013](#lag-013), [LAG-014](#lag-014), [BST-026](#bst-026), wms, sales
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-022

**Sammelkommissionierung** · AP04 · P3

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Existing Sales and Logistics flows use a sale order or selected fulfillment, with no grouped pick wave or aggregation/split allocation.
- **Remaining** Add wave grouping and owner-scoped consolidation with traceable order-level allocation and cancellation.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [LAG-021](#lag-021), wms
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-023

**Packstation: Artikelprüfung** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipping form sends all positions of chosen delivery; it validates capacity, without per-item pack check or scan attestation.
- **Remaining** Define pack session against picked and reserved lines with rejected mismatch handling and operator trace.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [LAG-021](#lag-021), [LAG-024](#lag-024), wms, logistics
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-024

**Packstation: Barcodeprüfung** · AP04 · P2

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** InventoryArticle.ean and persisted shipment lines are lookup inputs only; no pack barcode verification command or UI exists.
- **Remaining** Resolve article/pack identifiers under scope, match against expected lines, and record scans/rejected duplicates.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [LOG-010](#log-010), [LAG-023](#lag-023), wms, inventory
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-025

**Packstation: Seriennummern** · AP04 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current positions and shipment lines reference article/position and quantity only. No serial-unit pack allocation.
- **Remaining** Add serial-unit identity and attest correct read/pack/ship transitions for each expected item.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [BST-018](#bst-018), [LAG-023](#lag-023), wms, inventory
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-026

**Packstation: Versandlabel** · AP04 · P2

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Logistics can generate and retrieve a fixture-backed PDF after explicit booking. There is no pack-station workflow or automatic pack-to-label integration.
- **Remaining** Invoke Logistics booking from an authorized completed pack transition, preserve idempotency/recovery and verify approved provider.
- **Persistence** `configuration`, `process_ui`, `historical_snapshot`.
- **Dependencies** [VSA-012](#vsa-012), [VSA-013](#vsa-013), [LAG-023](#lag-023), wms, logistics
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

### LAG-027

**Scanner- und Smartphone-Unterstützung** · AP04 · P2

- Database `partial` · Backend / API `missing` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory has scoped article EAN and responsive Stock & logistics UI. No scanner input pipeline, dedicated device/permission contract or mobile WMS sequence.
- **Remaining** Reuse focused mobile layout, define scanner/barcode resolution, degraded-network queue and accessible verification before rollout.
- **Persistence** `process_ui`, `relation`.
- **Dependencies** [LAG-008](#lag-008), [LAG-024](#lag-024), [LOG-010](#log-010), wms, inventory
- **Evidence profile** [Warehouse identity, bin topology and execution](#stock-wms).

## Evidence profiles

### stock-basic

**Inventory stock positions and article quantities**

- **Database** packages/db/prisma/schema.prisma:3551 FinanceStockItem (onHand, reserved, location, version, workspaceId/projectId), :3604 FinanceStockMovement (delta, reservedDelta, requestHash, createdAt, itemId). packages/db/prisma/migrations/202611300002_sales_operations/migration.sql:35,98 adds scoped uniqueness, item FK and FORCE RLS. packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql:82 introduces composite article FK retaining position ID, SKU and unit. scripts/db-deploy.ts:298 grants app SELECT/INSERT only on movements.
- **Backend / API** apps/api/src/modules/inventory/routes.ts:55 GET /inventory/items, GET /inventory/articles/:id and POST /inventory/articles/:id/positions. apps/api/src/modules/inventory/articles.ts:42 articleDetails and :65 addPosition derive positions and validate scoped article/SKU conflicts. apps/api/src/modules/inventory/article-list.ts:92 sums onHand and reserved and calculates their difference after location filter. apps/api/src/modules/inventory/service.ts:59 moveStock checks signed quantity and refuses going below reserved, records idempotent movement and audit; :122 movementStatus reads only exact external key. packages/db/src/index.ts:62 scoped takes per-workspace/project advisory transaction lock. Inventory READ/WRITE and own activation govern access.
- **Frontend** apps/web/src/modules/inventory/manifest.tsx:5 InventoryView and InventoryArticleView; apps/web/src/modules/inventory/article-details.tsx:285 Overview, :359 Positions, :635 Booking use shared data and pending/error/recovery UI; apps/web/src/modules/inventory/article-booking.ts freezes command and polls exact external key. Location filter and quantity columns are in apps/web/src/modules/inventory/inventory.tsx.
- **Tests** Executed AP00 Vitest batch: apps/api/tests/inventory-articles.integration.test.ts:209 filters locations and category counts; :390 preserves the stock contract, confirms an exactly-once movement, and rejects changed retries, verifies 7+3 all/local quantities and persistent movement row; :490 checks role, project and activation. apps/api/tests/sales-operations.integration.test.ts:482 independently checks ledger sum and onHand minus reserved after concurrent reservation, return and adjustment. apps/web/tests/inventory-articles.spec.ts:167 found checks pending booking through tab/row changes with mocked API; see central execution register for browser outcome.
- **Scope** Inventory is quantity and movement authority within workspace/project. StockItem ID stays stable for Sales and Logistics. Persisted counters are a transactional balance projection. Availability is derived. Historical movement read, warehouse master and extended state policies are separate.

### stock-policy

**Stock policy, reservations and future procurement**

- **Database** packages/db/prisma/schema.prisma:3551 FinanceStockItem holds onHand/reserved/current location only; :3584 FinanceSaleLine records reserved/delivered/canceled against optional stock position; :3604 movement records signed deltas and scoped external-key uniqueness. packages/db/prisma/migrations/202611300002_sales_operations/migration.sql:35,72,98 binds model to workspace/project RLS and composite FKs. Reviewed Inventory, Sales and purchasing-related model declarations for status dimensions and reorder controls.
- **Backend / API** apps/api/src/modules/inventory/service.ts:59 moveStock, :152 reservationReplay, :165 applyStockDelta validate replay payloads and onHand/reserved bounds; packages/db/src/index.ts:62 locks a scoped transaction. apps/api/src/modules/sales/service.ts:273 reserve, :317 deliver and :381 cancelRemainder update Sales counters and call Inventory contract. Inventory requires its own access even cross-module. apps/api/src/modules/inventory/article-list.ts:92 applies onHand minus reserved. Reviewed Inventory/Sales routes, schemas and registry for replenishment, over-reservation policy, warehouse transit and order lifecycle.
- **Frontend** apps/web/src/modules/inventory/article-details.tsx:285 Overview, :359 Positions and Booking render counters and signed stock movements. apps/web/src/modules/sales/sales.tsx:273 displays outstanding/reserved quantities and supports reserve/deliver writes for authorized users. No separate procurement or WMS surface in packages/module-contracts/src/catalog.ts; current UI cannot manage a policy field without an Inventory contract.
- **Tests** Executed AP00 Vitest batch: apps/api/tests/sales-operations.integration.test.ts:482 tests two competing orders for the last unit and reconciles movement deltas; :1423 checks foreign Inventory writer role. apps/api/tests/customer-shipping.integration.test.ts:97 checks synthetic replay creates one reservation. apps/api/tests/inventory-articles.integration.test.ts:390 checks receive/position totals and exactly-once movement. These cases do not exercise scarcity buffers, reservation expiry, reorder or advanced WMS.
- **Scope** Sales owns obligation and cancellation state, Inventory owns stock mutation and protection. Future Purchase Order receipts should post via Inventory rather than directly editing stock. RLS project scope does not define a warehouse policy.

### stock-wms

**Warehouse identity, bin topology and execution**

- **Database** packages/db/prisma/schema.prisma:3502 InventoryArticle and :3551 FinanceStockItem link a stock position to a master with indexed free-text location and unique (projectId,sku,location). packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql:82 preserves existing IDs and same-project article FK. Reviewed schema for a Warehouse, bin, zone, count session, stock transfer, component-level unit trace and pick/pack execution entity.
- **Backend / API** apps/api/src/modules/inventory/articles.ts:65 addPosition and :102 createPosition take the location key; apps/api/src/modules/inventory/article-schemas.ts:66 validates it. apps/api/src/modules/inventory/article-list.ts:26 uses exact text location and exposes distinct keys. apps/api/src/modules/inventory/service.ts:59 supports receipt/return/withdrawal/adjustment against one position and checks reserved bounds. No dedicated WMS module registration in packages/module-contracts/src/catalog.ts. docs/architecture/MODULE_CATALOG.md:67 keeps advanced WMS future work. apps/api/src/modules/logistics/service.ts:145 booking begins after fulfillment and is independent of warehouse scanning.
- **Frontend** apps/web/src/modules/inventory/inventory.tsx uses location filter. apps/web/src/modules/inventory/article-details.tsx:359 Positions provides scoped rows, free-entry location and existing choices; Booking handles four movement kinds. apps/web/src/modules/logistics/shipping.tsx:46 ShippingView prepares a parcel from delivery and supports book/download without pick/check/pack UI. Inventory's responsive workspace uses its article positions and mobile section chooser.
- **Tests** Executed AP00 Vitest batch: apps/api/tests/inventory-articles.integration.test.ts:209 and :390 assert location filtering, explicit second position and different per-location balances. apps/web/tests/inventory-articles.spec.ts:167 found pending booking on original position and :277 German mobile boundary, appearance and page fit. apps/web/tests/inventory-article-detail.spec.ts:194 found deep link and viewport layout. Browser outcomes are recorded centrally. These cases contain no advanced warehouse operations assertions.
- **Scope** Inventory owns existing basic positions/movements without a separate WMS entitlement. Keep FK/backfill for historical text locations and ledger references. Future advanced WMS participates through authorized commands. Define reporting/site dimension before grouping historical ad hoc location strings.

### article-logistics

**Article physical data and shipment parcel snapshot**

- **Database** packages/db/prisma/schema.prisma:3502 InventoryArticle has SKU, name, unit, EAN and version; :3551 linked FinanceStockItem holds location/quantity with no physical measurements; :3914 FinanceShipment.parcel carries shipment-time measurements. packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql:4 defines title/identifier foundation; packages/db/prisma/migrations/202611300003_customer_shipping/migration.sql defines shipment records with project scope.
- **Backend / API** apps/api/src/modules/inventory/article-schemas.ts:59 create/patch and :107 articleDetail describe article fields. apps/api/src/modules/inventory/articles.ts articleDetails and patchArticle read/write those fields. packages/schemas/src/customer-shipping.ts:11 parcelInput validates grams and millimeters; apps/api/src/modules/logistics/service.ts:60 insertShipment keeps supplied parcel snapshot at fulfillment. No Inventory-to-parcel dimensions or transport attributes in these contracts.
- **Frontend** apps/web/src/modules/inventory/article-details.tsx:913 Stock & logistics sections render positions and bookings. apps/web/src/modules/logistics/shipping.tsx:122 ShippingView inputs actual parcel service, weight and length/width/height in the shipment form. No article form section exposes product dimensions or packaging policy.
- **Tests** Executed AP00 Vitest batch: apps/api/tests/inventory-articles.integration.test.ts:155 verifies SKU/name/unit/EAN versioned write. apps/api/tests/customer-shipping.integration.test.ts:120 uses parcel dimensions only as synthetic booking input. Neither exercises product measurements, compliance policy, packaging relations or unit conversions.
- **Scope** Inventory should own dimensional/default facts about the product and sellable packaging configurations. Logistics owns shipment-time physical measurements and shipping policy. Historical shipment parcel data needs validation before any product measurements backfill.

### article-reporting

**Article facts, Sales snapshots and BI projections**

- **Database** packages/db/prisma/schema.prisma:3551 FinanceStockItem links article to position, :3584 FinanceSaleLine holds quantity/unitNet/description and itemId, :3604 FinanceStockMovement keeps timestamp and deltas, :3619 FinanceDelivery keeps deliveredOn and lines, :3633 FinanceIssuedInvoice keeps immutable snapshot, :3959 FinanceReturnCase links return to origin shipment. Financial journal source is inspected via apps/api/src/modules/finance/reports.ts:69 posted cashflow/grouped ledger queries. Customer/order/stock facts are project-scoped.
- **Backend / API** apps/api/src/modules/sales/service.ts:243 orderView computes outstanding by order, :317 deliver saves dated line quantities, :407 onward issueDelivery composes historical invoice snapshot. apps/api/src/modules/logistics/service.ts:281 createReturn and :337 receiveReturn capture returned whole parcel and increment stock. apps/api/src/modules/finance/reports.ts:69 and :399 aggregate ledger/time/cost-center dimensions. No article aggregate endpoint in Inventory routes or the bounded Finance/Sales/Logistics reports examined.
- **Frontend** apps/web/src/modules/sales/sales.tsx:283 renders delivered/outstanding/reserved per order and delivery units. apps/web/src/modules/inventory/article-details.tsx:913 exposes current stock with no statistics view. apps/web/src/modules/logistics/shipping.tsx lists returns/tracking. Finance reports aggregate ledger business dimensions rather than articles.
- **Tests** Executed AP00 Vitest batch: apps/api/tests/sales-operations.integration.test.ts covers delivered/invoiced subset of an order; apps/api/tests/customer-shipping.integration.test.ts:212 verifies returned parcel and one restock movement. apps/web/tests/sales-operations.spec.ts:8 covers the order flow, outcome recorded separately. These source facts do not directly verify article statistics.
- **Scope** BI should consume scoped projections with declared article, period, channel and partner cohort semantics. Sales is authoritative for fulfillment and issued history, Logistics for return events, Inventory for quantity movements, Finance for accounting. Reuse scoped source facts before introducing separate projections.

### carrier-master

**Logistics carrier adapter and provider account**

- **Database** packages/db/prisma/schema.prisma:3914 FinanceShipment stores carrier, service, parcel and providerReference as scoped shipment facts. packages/db/prisma/migrations/202611300003_customer_shipping/migration.sql adds shipment/return constraints and FORCE RLS. No Logistics account/name/logo/credentials foreign reference. apps/api/src/platform/connections/connections.ts:53 decrypts a generic encrypted connection value for existing providers without a Logistics carrier binding.
- **Backend / API** apps/api/src/modules/logistics/carrier.ts:20 ShippingCarrier requires lookup, book and track; :31 restricts fixture injection to EXECUTION_MODE=test and :36,42 return only that fixture or no provider. apps/api/src/modules/logistics/service.ts:145 bookShipment commits intent before external I/O, validates adapter and uses database-backed file storage; :361 shippingOverview publishes fixture options. apps/api/src/modules/logistics/routes.ts:24 routes retain /finance/shipping spelling while Logistics permission and module checks own operations.
- **Frontend** apps/web/src/modules/logistics/shipping.tsx:92 shows no-provider state; :101 gated parcel form selects carrier options and submits service/manual sender details. apps/web/src/modules/logistics/access.ts:9 uses Logistics access. No carrier-account or environment editor in the Logistics manifest/views.
- **Tests** Executed AP00 Vitest batch: apps/api/tests/customer-shipping.integration.test.ts:120 loses the response after booking, survives adapter restart and reconciles to exactly one label using FixtureCarrier, and :212 uses fixture tracking. apps/web/tests/customer-shipping.spec.ts:8 found isolated EOP37 fixture flow and synthetic carrier. No case covers a real provider or credential contract.
- **Scope** External carrier configuration is a separate capability from licensed Logistics. A provider/account registry should use scoped credentials and explicit environment choice. Keep shipment historical providerReference/bookingId stable for recovery.

### shipping-parcel

**Shipment, carrier service, booked cost and return label**

- **Database** packages/db/prisma/schema.prisma:3914 FinanceShipment stores delivery/company scoped IDs, carrier/service, parcel, booking state/unique providerReference, trackingNumber, labelFileId, costMinor and currency; :3944 FinanceTrackingEvent and :3959 FinanceReturnCase maintain origin/event relations. packages/db/prisma/migrations/202611300003_customer_shipping/migration.sql adds FORCE RLS and same-project relations; shipment parcel and booked cost are snapshot values.
- **Backend / API** apps/api/src/modules/logistics/routes.ts:29 GET and POST /finance/shipping, POST /:id/book and /:id/tracking, GET /:id/label (PDF), POST /:id/returns and reconcile. apps/api/src/modules/logistics/service.ts:60 validates shipment quantities against Sales fulfilmentReference; :128 validBooking requires a tracking number and minor integer/currency; :145 bookShipment, :281 createReturn, :393 settleBooking persist label and cost, book uses test-only adapter. packages/schemas/src/customer-shipping.ts shipmentInput carries carrier and service without reusable method master. Module gate, scoped transaction, role and application Files authorize operational paths.
- **Frontend** apps/web/src/modules/logistics/shipping.tsx:101 parcel preparation selects carrier and types service, sender and dimensions; :194 displays booked cost and tracking ID; :203 exposes PDF download and :211 requires explicit booking action; :231 onward creates origin-linked returns and reuses booking UI. Existing ship form sends all delivery lines rather than letting user split quantity inside the form.
- **Tests** Executed AP00 Vitest batch: apps/api/tests/customer-shipping.integration.test.ts:120 verifies one reconciled label/download with synthetic service, :212 verifies second parcel, tracking ordering and origin-linked return, :657 covers independent Logistics history after disabling Sales. apps/web/tests/customer-shipping.spec.ts:8 found internal UI and label download with fixture server. Fixture-only coverage does not establish real carrier readiness or shipping-method/rate configuration.
- **Scope** Sales owns the delivery obligation/quantities and Logistics owns actual parcel booking, labels, tracking and logistical returns. Finance may consume actual shipping costs. An independently licensed Inventory mutation on physical receipt must remain scoped and authorized.

### shipping-rules

**Shipping methods, eligibility and rate selection**

- **Database** packages/db/prisma/schema.prisma:3914 FinanceShipment has carrier/service as shipment values plus parcel addresses/dimensions and cost snapshot; :3584 FinanceSaleLine carries quantity/unitNet and tax on Sales lines. InventoryArticle and FinanceStockItem give identifiers/counters. No reusable rate/method predicates, priority/effective-time or shipping-class references in the reviewed Logistics/Inventory/Sales model definitions.
- **Backend / API** packages/schemas/src/customer-shipping.ts:11 parcel validation and :20 shipment input handle data per shipment. apps/api/src/modules/logistics/service.ts:60 insertShipment validates Sales-backed parcel quantity, :145 bookShipment invokes chosen carrier/service, :393 settleBooking records actual fee. apps/api/src/modules/sales/service.ts:243 orderView provides line facts. No evaluation, pricing or eligible-method endpoint in apps/api/src/modules/logistics/routes.ts.
- **Frontend** apps/web/src/modules/logistics/shipping.tsx:101 user chooses a carrier and supplies a service and parcel fields manually. It shows booked costs and tracking later. No governed ShippingRule/ShippingRate editor, estimator or method recommendation surface in Logistics.
- **Tests** Executed AP00 Vitest batch: apps/api/tests/customer-shipping.integration.test.ts:120 and :212 cover booking/reconcile and shipped quantity/tracking. They do not evaluate rate, zone, destination/parcel thresholds, method ranking or validity conflicts. apps/web/tests/customer-shipping.spec.ts covers the fixture booking flow only.
- **Scope** Logistics should own rate and eligibility configuration. Sales and connector can consume decisions plus versioned financial snapshot. Inputs should reference scoped product/channel/partner facts. Past booking cost remains a separate snapshot.

### packaging

**Packaging master, stock and pack selection**

- **Database** packages/db/prisma/schema.prisma:3914 FinanceShipment.parcel records actual boxed dimensions/gross weight and addresses. :3551 FinanceStockItem represents a stock position and generic item unit without packaging definition or packaging stock relation; InventoryArticle in :3502 stores no package metadata. No reusable Packaging family/type or pack-stock table in the audited Logistics/Inventory schema.
- **Backend / API** packages/schemas/src/customer-shipping.ts:11 parcelInput validates actual shipment dimensions/weight. apps/api/src/modules/logistics/service.ts:60 insertShipment associates the entered parcel with delivered lines and provider. apps/api/src/modules/inventory/articles.ts:65 and apps/api/src/modules/inventory/service.ts:59 represent generic stock. No packaging master, item-to-pack relation, fit/load calculation or consumption path in either module's contracts.
- **Frontend** apps/web/src/modules/logistics/shipping.tsx:121 enters parcel weight and three dimensions manually for every shipment. apps/web/src/modules/inventory/article-details.tsx:913 provides Stock & logistics positions/bookings. No package master screen, packaging selection, fit warning or supply count.
- **Tests** Executed AP00 Vitest batch: apps/api/tests/customer-shipping.integration.test.ts:120 exercises parcel creation and booking through entered dimensions. No case verifies a packaging master, quantity, max-load, packaging substitution or selection. apps/web/tests/customer-shipping.spec.ts exercises labels/returns with synthetic parcels.
- **Scope** Logistics is a candidate owner for reusable packaging definitions and compatibility. Use Inventory movement authority if packaging material is a stock-tracked item. Persist chosen dimensions and packaging ID/value snapshots on shipment. Retain emitted parcel history.
