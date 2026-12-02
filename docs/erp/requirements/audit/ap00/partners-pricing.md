# AP00 evidence — Parties, sourcing and price

Source `b8697c3d`. This frozen review is part of the [AP00 gap analysis](../../gap-analysis.md). The [status JSON](../../implementation-status.json) owns current status. Shared profiles appear after the individual findings. A passing profile test applies only to the scoped property identified in a row.

## PRE

### PRE-001

**Standard-Einkaufspreis** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Item and stock models have no baseline buy price. Supplier offer and invoice lines do not form a default item-cost source.
- **Remaining** Decide default purchase-cost precedence and currency/unit instead of duplicating supplier source price.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [BEZ-005](#bez-005), [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-002

**Letzter Einkaufspreis** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Existing stock receipt movement has no purchase cost or supplier order link. Payable amount does not identify a received item.
- **Remaining** Derive latest accepted cost from governed receipt/price history plus ordering timestamp and unit normalization.
- **Persistence** `computed`, `historical_snapshot`.
- **Dependencies** [BEZ-017](#bez-017), [LIE-045](#lie-045)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-003

**Durchschnittlicher Einkaufspreis** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Stock balances and Finance documents have no item costing/valuation bridge.
- **Remaining** Agree valuation policy, reconcile historical costs/returns and define auditable aggregate or projection.
- **Persistence** `computed`, `projection`.
- **Dependencies** [PRE-002](#pre-002), [LIE-045](#lie-045)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-004

**Verkaufspreis netto / brutto** · AP03 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Sales stores user-entered net and rate, calculates tax and gross invoice totals and renders historical document endpoints; EUR/USD test confirms the document math.
- **Remaining** No current article sales net/gross rate or managed tax defaults. Finance rounding and Sales snapshots are reusable.
- **Persistence** `computed`, `historical_snapshot`.
- **Dependencies** [KUN-030](#kun-030), [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-005

**Unverbindliche Preisempfehlung (UVP)** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Offer unitNet is a transacted amount, not a separately labeled recommended retail price.
- **Remaining** Define currency, validity and publication policy for optional suggested retail value.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [PRE-004](#pre-004), [PRE-009](#pre-009)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-006

**Mindestverkaufspreis** · AP03 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Offer only rejects non-positive unit price, without item-specific selling floor or override policy.
- **Remaining** Persist effective floor/rules and audit approval for lawful overrides per item/channel.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [PRE-004](#pre-004), [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-007

**Kalkulationsaufschlag** · AP03 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance and Sales calculation primitives exist without a price markup rule or approved purchase-cost source.
- **Remaining** Define markup base, bands/rounding and exclusive/inclusive behavior before price automation.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [PRE-001](#pre-001), [PRE-003](#pre-003), [PRE-021](#pre-021)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-008

**Marge und Deckungsbeitrag** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance reports amount by period/category. Sales line lacks governed cost basis and fee/discount attribution.
- **Remaining** Calculate per-item/order margin from matched landed cost and frozen revenue/returns; design versioned metric definitions.
- **Persistence** `computed`, `projection`.
- **Dependencies** [PRE-003](#pre-003), [PRE-004](#pre-004)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-009

**Preislisten** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Offer revisions store commercial document values; no reusable price list/entity or authoring API.
- **Remaining** Add scoped/versioned list, membership/scope rules and currency, then make it input to resolver.
- **Persistence** `relation`, `configuration`, `historical_snapshot`.
- **Dependencies** [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-010

**Kundengruppenpreise** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CRM roles are not customer groups. No group and article/list price relation is consumed by Sales.
- **Remaining** Define segmentation and priority against specific customer pricing, including historic membership.
- **Persistence** `relation`, `configuration`, `historical_snapshot`.
- **Dependencies** [KUN-032](#kun-032), [PRE-009](#pre-009), [PRE-011](#pre-011)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-011

**Individuelle Kundenpreise** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Manually entering a Sales offer price is possible, without reusable item/customer agreement.
- **Remaining** Model scoped customer-specific pricing input and its promotion/edit controls.
- **Persistence** `relation`, `configuration`, `historical_snapshot`.
- **Dependencies** [KUN-035](#kun-035), [PRE-009](#pre-009)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-012

**Staffelpreise** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Line quantity and net do not select a tier. No persistent price bands were found.
- **Remaining** Specify inclusive boundaries, quantities/unit conversion and deterministic priority.
- **Persistence** `relation`, `configuration`, `computed`.
- **Dependencies** [PRE-009](#pre-009), [PRE-013](#pre-013)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-013

**Mengenrabatte** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales can enter net but cannot compute a quantity discount or explain it.
- **Remaining** Define discounts, stacking/exclusivity and retained discount reason separate from tier price.
- **Persistence** `configuration`, `computed`, `historical_snapshot`.
- **Dependencies** [PRE-012](#pre-012), [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-014

**Zeitlich begrenzte Sonderpreise** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales offer revision records prior offer content; no reusable date-effective item price promotions.
- **Remaining** Model time windows and timezone/promotion priority; do not change document snapshots on expiry.
- **Persistence** `configuration`, `relation`, `historical_snapshot`.
- **Dependencies** [PRE-009](#pre-009), [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-015

**Preise je Verkaufskanal** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales offer externalKey does not represent a sales channel or a price-by-channel rule.
- **Remaining** Define Commerce channel as optional scoped parameter to pricing, with fallback policy.
- **Persistence** `configuration`, `relation`, `external_mapping`.
- **Dependencies** [KUN-066](#kun-066), [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-016

**Preise in Fremdwährungen** · AP03 · P2

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Currency decimals/validation and foreign transaction amounts work; two-document scenarios exercise EUR and USD math.
- **Remaining** No persisted price list per currency, source rates/fallback or validated currency-specific item offer defaults.
- **Persistence** `configuration`, `persisted_field`, `historical_snapshot`.
- **Dependencies** [LIE-017](#lie-017), [PRE-009](#pre-009), [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-017

**Preisänderungshistorie** · AP03 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Immutable Sales offer/revision/order/issued history retains prices that actually applied, while Contracts has separate subscription terms history.
- **Remaining** No effective-dated item price book and before/after record/change history; preserve existing Sales snapshots.
- **Persistence** `historical_snapshot`, `projection`.
- **Dependencies** [PRE-009](#pre-009), [BEZ-017](#bez-017)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-018

**Grundpreis (z. B. EUR/kg)** · AP03 · P1

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** InventoryArticle.unit exists but lacks a reference quantity and measure conversion factor for displayed unit price.
- **Remaining** Define sale/base measure mapping and precision; calculate/format basic price rather than maintain two numbers.
- **Persistence** `computed`, `persisted_field`, `configuration`.
- **Dependencies** [PRE-004](#pre-004), [BEZ-010](#bez-010)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-019

**Provisionsfähiger Artikel** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Planned Representatives has no article commission eligibility flag; Sales line lacks commission policy reference.
- **Remaining** Define eligibility, commission owner and commercial snapshot terms across article/sales.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [KUN-049](#kun-049), [PRE-020](#pre-020)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### PRE-020

**Individueller Provisionssatz** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No representative/article commission rule, rate validation, effective window or historic amount is registered.
- **Remaining** Define priority/rate basis, settlement, cancellations and license boundary with Representatives.
- **Persistence** `configuration`, `relation`, `historical_snapshot`.
- **Dependencies** [KUN-049](#kun-049), [PRE-019](#pre-019)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### PRE-021

**Automatische Preiskalkulation** · AP03 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Offer validating and invoice tax calculation consume supplied unit prices. They do not derive article rates.
- **Remaining** Agree lifecycle and exact inputs/rounding for pricing proposal versus effective application.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [PRE-003](#pre-003), [PRE-007](#pre-007), [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-022

**Automatische Preisanpassung bei EK-Änderung** · AP03 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No event joins effective supplier purchase change to item price policy; existing snapshots are deliberately immutable.
- **Remaining** Add governed new price proposal/review with audit/idempotency and preserve prior orders and invoices.
- **Persistence** `relation`, `configuration`, `computed`, `process_ui`.
- **Dependencies** [BEZ-017](#bez-017), [LIE-042](#lie-042), [PRE-021](#pre-021)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### PRE-023

**Zentrale Preisermittlung mit Regelpriorität** · AP03 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Current Sales offer validates manually provided amount/currency/rate and freezes commercial values. Exact scenario tests confirm historical snapshots and tax arithmetic only.
- **Remaining** Build centralized precedence for scope, customer, qty, channel, date and cash/tax rounding; route consumers through resolved typed quote and keep immutable input trace.
- **Persistence** `configuration`, `computed`, `historical_snapshot`.
- **Dependencies** [PRE-009](#pre-009), [PRE-012](#pre-012), [PRE-014](#pre-014), [PRE-016](#pre-016), [KUN-030](#kun-030)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

## BEZ

### BEZ-001

**Mehrere Lieferanten pro Artikel** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** InventoryArticle and FinanceCounterparty have stable project identities but no many-to-many link.
- **Remaining** Define unique article/supplier sourcing edge, and preserve variant/stock-position separation.
- **Persistence** `relation`.
- **Dependencies** [LIE-033](#lie-033)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-002

**Bevorzugter Lieferant** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No preferred supplier metadata or evaluation rule can choose among source relations.
- **Remaining** Define one primary per item/scope or precedence across approved sources.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [BEZ-001](#bez-001), [BEZ-018](#bez-018)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-003

**Lieferantenartikelnummer** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory SKU/EAN identify our article. No supplier-scoped article key joins the same item.
- **Remaining** Record source identifier as supplier association attribute with agreed uniqueness and normalization.
- **Persistence** `persisted_field`, `external_mapping`.
- **Dependencies** [BEZ-001](#bez-001), [LIE-041](#lie-041)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-004

**Artikelbezeichnung beim Lieferanten** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales line description is captured for customers. No inbound supplier item name is retained for ordering.
- **Remaining** Store supplier-facing description on source edge, freeze wording in purchase line when necessary.
- **Persistence** `persisted_field`.
- **Dependencies** [BEZ-003](#bez-003), [BEZ-019](#bez-019)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-005

**Einkaufspreis je Lieferant** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Vendor invoice may show payable totals; there is no structured item/vendor purchase unit price.
- **Remaining** Own versioned supplier item prices and use commercial snapshot for accepted orders.
- **Persistence** `relation`, `configuration`, `historical_snapshot`.
- **Dependencies** [LIE-021](#lie-021), [BEZ-006](#bez-006), [BEZ-016](#bez-016)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-006

**Einkaufswährung** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance and Sales transactions carry currency. Supplier source relation and own purchasing currency are absent.
- **Remaining** Validate currency at supplier conditions source and preserve native currency in purchase agreements.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [BEZ-005](#bez-005), [LIE-017](#lie-017)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-007

**Einkaufsstaffelpreise** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No quantity band table or API resolving a price for one supplier and item.
- **Remaining** Represent boundary, unit, currency and rule validity; test overlaps.
- **Persistence** `relation`, `configuration`, `computed`.
- **Dependencies** [BEZ-005](#bez-005), [LIE-022](#lie-022)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-008

**Mindestbestellmenge** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Stock receipts validate movement quantities, not supplier item minimum quantity.
- **Remaining** Add positive supplier minimum and check proposed purchase line unit/quantity.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [BEZ-001](#bez-001), [BEZ-009](#bez-009)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-009

**Bestellintervall / Bestellvielfaches** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No ordering increment or recurrence model on a supplier-item association.
- **Remaining** Clarify minimum multiple versus calendar cadence and enforce with item unit conversion.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [BEZ-008](#bez-008), [BEZ-010](#bez-010)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-010

**Verpackungseinheit** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Article.unit and stock.unit are inventory unit strings, not supplier pack conversion.
- **Remaining** Define units and exact conversion ratios for inbound ordering/receipt.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [BEZ-008](#bez-008), inventory
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-011

**Lieferzeit** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipment dates and planned Sales operations cannot express source-specific lead time.
- **Remaining** Define item/vendor lead-time override and precedence against supplier default.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [LIE-027](#lie-027)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-012

**Lieferantenbestand** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory onHand/reserved are internal quantities. No supplier feed projection/source timestamp.
- **Remaining** Track external availability under supplier scope with explicit freshness and unavailable state.
- **Persistence** `projection`, `external_mapping`.
- **Dependencies** [BEZ-013](#bez-013), [LIE-040](#lie-040)
- **Evidence profile** [Supplier data intake and integrations](#partners-supplier-import).

### BEZ-013

**Letzte Bestandsaktualisierung** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceStockItem.createdAt and movement event time are local, not supplier snapshot freshness.
- **Remaining** Persist observedAt/import version for each feed-derived quantity and calculate staleness.
- **Persistence** `projection`, `persisted_field`.
- **Dependencies** [BEZ-012](#bez-012), [LIE-040](#lie-040)
- **Evidence profile** [Supplier data intake and integrations](#partners-supplier-import).

### BEZ-014

**Dropshipping möglich** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No source-specific dropshipping policy; existing Logistics flow requires a native Sales-linked delivery.
- **Remaining** Add per-source override of approved supplier policy, with handoff and traceability.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [LIE-030](#lie-030)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-015

**Lieferanten-Produktlink** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No supplier item reference entity or stored product URL. Existing email domains are partner matching metadata.
- **Remaining** Define validated supplier article link in source relation, handle disabled supplier visibility.
- **Persistence** `persisted_field`, `external_mapping`.
- **Dependencies** [BEZ-001](#bez-001), [BEZ-003](#bez-003)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-016

**Gültigkeitszeitraum der Konditionen** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Contracts has term timelines for subscriptions, but supplier item price/conditions are absent.
- **Remaining** Version agreement sets by effective period; define resolution and overlap behavior.
- **Persistence** `relation`, `configuration`, `historical_snapshot`.
- **Dependencies** [BEZ-005](#bez-005), [BEZ-007](#bez-007), [PRE-014](#pre-014)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-017

**Historie der Einkaufspreise** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales snapshot history contains outgoing prices; Finance has no supplier item permissioned purchase-price history.
- **Remaining** Store immutable revisions/receipt-unit cost linked to vendor and item with source conditions history.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [BEZ-005](#bez-005), [BEZ-016](#bez-016), [PRE-002](#pre-002)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-018

**Automatischer Lieferantenpreisvergleich** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No comparable vendor quotes or ranking over price, unit, freight or availability.
- **Remaining** Define ranking inputs, currency/date, minimum constraints and reason; avoid writing redundant price outputs.
- **Persistence** `computed`, `configuration`, `process_ui`.
- **Dependencies** [BEZ-002](#bez-002), [BEZ-005](#bez-005), [BEZ-012](#bez-012), [LIE-025](#lie-025)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### BEZ-019

**Lieferantenbestellungen zum Artikel** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Only Sales orders are bound to stock item lines; no purchase-order lines can be traversed from article.
- **Remaining** Link purchase order and supplier/item IDs, provide scoped article comparison/read projection.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [LIE-043](#lie-043), [LIE-045](#lie-045), inventory
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

## KUN

### KUN-001

**Kundennummer** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Partner UUID and CRM externalKey identify records inside a project; neither serves as a customer number.
- **Remaining** Agree customer number format, uniqueness and import behavior before extending the customer role.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [LIE-001](#lie-001)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### KUN-002

**Debitorennummer** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The ledger links a receivable to counterpartyId; FinanceAccount.code belongs to the chart of accounts.
- **Remaining** A customer-specific debtor account/number and migration from existing references are absent.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [KUN-001](#kun-001), finance
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-003

**Kundentyp (B2B/B2C)** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** B2B/B2C is accepted and snapshotted for an offer and invoice; Sales scenarios exercise both.
- **Remaining** The classification belongs to each transaction today. No editable customer default or customer-type validation exists.
- **Persistence** `persisted_field`, `historical_snapshot`.
- **Dependencies** [KUN-028](#kun-028), sales
- **Evidence profile** [Sales document chain](#partners-sales).

### KUN-004

**Status** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Partner has roles and version, and a Portal member can be revoked independently.
- **Remaining** Define customer master lifecycle, validation and implications for new transactions while retaining document history.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [KUN-070](#kun-070)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### KUN-005

**Kunde seit** · AP02 · P1

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceCounterparty.createdAt describes when the shared identity was saved.
- **Remaining** Business start date can precede import or differ from the supplier role. No customer-specific field or edit path.
- **Persistence** `persisted_field`, `historical_snapshot`.
- **Dependencies** [KUN-001](#kun-001)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### KUN-006

**Firmenname** · AP02 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `partial` · Tests `implemented`.
- **Observed** Partner name is saved, normalized and listed. CRM company import maintains a matching company display name.
- **Remaining** CRM create/display is present; editing and ownership of the duplicated company display name require resolution.
- **Persistence** `persisted_field`.
- **Dependencies** [KUN-001](#kun-001), crm
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### KUN-007

**Rechtsform** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Normalization strips known legal suffixes from names without retaining a legal-form field.
- **Remaining** Separate authoritative legal form from display name; derive document wording only where agreed.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [KUN-006](#kun-006)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### KUN-008

**Branche** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance category describes accounting, not business industry.
- **Remaining** Industry taxonomy and CRM read/write/search are absent.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** crm
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### KUN-009

**Website** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Partner email-domain matching does not store a company website URL.
- **Remaining** Add a separately validated URL and CRM affordance if needed.
- **Persistence** `persisted_field`.
- **Dependencies** [KUN-006](#kun-006)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### KUN-010

**Handelsregisterdaten** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No company registry identifier/domicile pair; project issuer identity applies only to Orbit's own organization.
- **Remaining** Define jurisdiction, register identifier and lawful disclosure before adding customer registration data.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [KUN-006](#kun-006), [KUN-028](#kun-028)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### KUN-011

**Anrede** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Contact import has one name string and email, no salutation field.
- **Remaining** Confirm salutation taxonomy and edit/import column.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [KUN-024](#kun-024)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-012

**Titel** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Contact name can contain a title as unstructured text.
- **Remaining** A separately searchable/editable honorific is missing.
- **Persistence** `persisted_field`.
- **Dependencies** [KUN-024](#kun-024)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-013

**Vorname** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `missing`.
- **Observed** CSV persists a full contact name that may contain a given name.
- **Remaining** Separate given/family names with optional values and explicit migration; do not guess split for legacy records.
- **Persistence** `persisted_field`.
- **Dependencies** [KUN-014](#kun-014), [KUN-024](#kun-024)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-014

**Nachname** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `missing`.
- **Observed** CSV persists a full contact name that may contain a family name.
- **Remaining** Separate surname supported by normalization/reconciliation rules that preserve historical full name.
- **Persistence** `persisted_field`.
- **Dependencies** [KUN-013](#kun-013), [KUN-024](#kun-024)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-015

**Geburtsdatum (optional, Zweck und Rechtsgrundlage prüfen)** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CrmContact and CSV do not collect date of birth.
- **Remaining** Confirm need, purpose, access and retention before adding optional birth date.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [KUN-068](#kun-068), [KUN-070](#kun-070)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-016

**Telefon** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Company/contact view and import provide name/email; a channel claim does not add phone to CRM.
- **Remaining** Typed CRM phone, format handling and display/edit are absent.
- **Persistence** `persisted_field`.
- **Dependencies** [KUN-027](#kun-027)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-017

**Mobiltelefon** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Neither contact CSV nor company controls provide a mobile number or consent.
- **Remaining** Store mobile separately if agreed and review visibility/normalization.
- **Persistence** `persisted_field`.
- **Dependencies** [KUN-016](#kun-016), [KUN-068](#kun-068)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-018

**E-Mail** · AP02 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `implemented` · Tests `partial`.
- **Observed** CrmContact stores normalized unique company email; confirmation and list return it and the CRM renders it.
- **Remaining** No individual email edit/merge; existing API test demonstrates import/replay, not browser edit.
- **Persistence** `persisted_field`.
- **Dependencies** [KUN-023](#kun-023)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-019

**Bevorzugter Kontaktweg** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Support intake channel and CRM email exist separately; no customer contact preference drives channels.
- **Remaining** Define marketing/support/transaction purposes and preference enforcement without conflating consent.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [KUN-018](#kun-018), [KUN-068](#kun-068)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-020

**Hauptadresse** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Sales records one billing address value in offer and issued snapshot; Logistics separately records parcel contact.
- **Remaining** No partner main address or address selection contract; retain issued values unchanged.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [KUN-021](#kun-021), [KUN-022](#kun-022)
- **Evidence profile** [Partner addresses versus transaction snapshots](#partners-address).

### KUN-021

**Mehrere Rechnungsadressen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** One manual billing address per offer is possible; no persistent per-partner collection is traversed.
- **Remaining** Add typed billing addresses, selection and historical print snapshot semantics.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [KUN-020](#kun-020), sales
- **Evidence profile** [Partner addresses versus transaction snapshots](#partners-address).

### KUN-022

**Mehrere Lieferadressen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipment input captures one recipient per parcel, not reusable customer delivery destinations.
- **Remaining** Add address role and explicit authorized shipment selection while retaining historical labels.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [KUN-020](#kun-020), logistics
- **Evidence profile** [Partner addresses versus transaction snapshots](#partners-address).

### KUN-023

**Mehrere Ansprechpartner** · AP02 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `implemented` · Tests `partial`.
- **Observed** CrmContact project/company/email key supports several contacts. Import loops through distinct emails; client list filters a contacts array.
- **Remaining** No dedicated interactive contact editor. Found case checks one contact and replay, not multi-contact setup.
- **Persistence** `relation`.
- **Dependencies** [KUN-024](#kun-024)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-024

**Name des Ansprechpartners** · AP02 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `implemented` · Tests `partial`.
- **Observed** Full contact name is stored independently from company name and shown in CRM after CSV import.
- **Remaining** No individual rename workflow. Work/CRM integration test covers exact import/readback rather than browser edit.
- **Persistence** `persisted_field`.
- **Dependencies** [KUN-013](#kun-013), [KUN-014](#kun-014)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-025

**Abteilung** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Contact schema has no organization department separate from company identity.
- **Remaining** Determine person department vs affiliation role; add field on right entity.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [KUN-023](#kun-023)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-026

**Position** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Contact schema has no title/position at the company.
- **Remaining** Add editable position with named or free-text policy distinct from salutation.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [KUN-025](#kun-025)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-027

**Kontaktdaten des Ansprechpartners** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Contact name and email are separately validated and displayed; multiple entries are representable.
- **Remaining** Phone/mobile and interactive editing are absent; exact CRM import test covers only name/email.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [KUN-016](#kun-016), [KUN-017](#kun-017), [KUN-018](#kun-018)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### KUN-028

**USt-IdNr.** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceCounterparty.taxId accepts an optional untyped string via CRM create/patch. Document issuer VAT ID is a separate profile.
- **Remaining** Distinguish VAT ID from national tax number, jurisdiction, verification and user entry; current CRM UI posts only name/roles.
- **Persistence** `persisted_field`, `historical_snapshot`, `configuration`.
- **Dependencies** [KUN-029](#kun-029), [KUN-030](#kun-030)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### KUN-029

**Steuernummer** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `missing`.
- **Observed** Generic taxId persists but cannot distinguish a national tax number from VAT ID or registry references.
- **Remaining** Define tax-number type, tenant access, validation and CRM editor without overloading taxId.
- **Persistence** `persisted_field`, `historical_snapshot`, `configuration`.
- **Dependencies** [KUN-028](#kun-028)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### KUN-030

**Steuerkategorie** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales line taxBasisPoints is supplied by caller; no partner tax category feeds it.
- **Remaining** Define authorized tax classifications, versioned rule inputs and defaults without mutating issued snapshots.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [KUN-028](#kun-028), [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### KUN-031

**Steuerbefreiungsgrund** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** A zero rate is representable on a sales line, but requires no exemption rationale.
- **Remaining** Persist validated reason and freeze it in documents where required; design different jurisdictions separately.
- **Persistence** `persisted_field`, `configuration`, `historical_snapshot`.
- **Dependencies** [KUN-030](#kun-030), [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### KUN-032

**Kundengruppe** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CRM roles distinguish customer/supplier; no price segmentation group.
- **Remaining** Model scoped customer group and its assignment/effective dates without dual authority over pricing.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [PRE-010](#pre-010)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### KUN-033

**Preisliste** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales receives unit prices directly; company has no pricing profile or list reference.
- **Remaining** Add scoped customer/list relation and precedence resolution in AP03.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [PRE-009](#pre-009), [PRE-023](#pre-023)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### KUN-034

**Individueller Rabatt** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Offered net price can be entered manually without recording a rule or discount reason.
- **Remaining** Customer-specific discount rule, bounds, precedence, approval and snapshot are absent.
- **Persistence** `configuration`, `relation`, `historical_snapshot`.
- **Dependencies** [PRE-011](#pre-011), [PRE-013](#pre-013)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### KUN-035

**Sonderpreise** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Offer captures negotiated price for one transaction without customer–article effective pricing.
- **Remaining** Persist negotiated rule scope and period, define override precedence and snapshot.
- **Persistence** `configuration`, `relation`, `historical_snapshot`.
- **Dependencies** [PRE-011](#pre-011), [PRE-014](#pre-014)
- **Evidence profile** [Price determination versus Sales snapshots](#partners-price).

### KUN-036

**Zahlungsart** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Payments reference an internal payment account, not the customer's default preferred payment method.
- **Remaining** Define payment method and required mandate/terms controls separately from ledger account.
- **Persistence** `configuration`, `relation`, `historical_snapshot`.
- **Dependencies** [KUN-044](#kun-044), [KUN-045](#kun-045)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-037

**Zahlungsziel** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Issued invoices retain explicit dueDate entered on delivery issuance and Finance aging consumes it.
- **Remaining** No master term or grace/rate calculator to propose a due date for new customer documents.
- **Persistence** `configuration`, `historical_snapshot`.
- **Dependencies** [KUN-038](#kun-038), finance
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-038

**Skonto** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Allocations and credit notes account for payment amounts but carry no early payment rate/window.
- **Remaining** Define discount base, eligibility and tax/settlement treatment with Finance ownership.
- **Persistence** `configuration`, `computed`, `historical_snapshot`.
- **Dependencies** [KUN-037](#kun-037)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-039

**Währung** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Sales/Finance support document currency, with explicit offer choice and configured currency set.
- **Remaining** No default currency stored and resolved per customer; document value remains historical.
- **Persistence** `configuration`, `historical_snapshot`.
- **Dependencies** [PRE-016](#pre-016), [PRE-023](#pre-023)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-040

**Offene Posten** · AP02 · P1

- Database `implemented` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Partner-linked invoices, allocations and credits supply recalculable receivable balances; Finance shows open items by counterparty name.
- **Remaining** Missing customer-scoped API and CRM drill-down aggregation; existing test covers invoice math, not per-customer query.
- **Persistence** `relation`, `computed`, `projection`.
- **Dependencies** [KUN-041](#kun-041), [KUN-076](#kun-076)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-041

**Kreditlimit** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Open exposures are calculated from finance entries; no customer credit cap exists.
- **Remaining** Decide cap currency, effective dates, role and authorization of release/override.
- **Persistence** `persisted_field`, `configuration`, `computed`.
- **Dependencies** [KUN-040](#kun-040), [KUN-042](#kun-042)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-042

**Kreditsperre** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Invoice status and module/user restrictions do not block credit to a particular customer in Sales.
- **Remaining** Define customer order gate with reason, concurrent exposure check, approvals and audit.
- **Persistence** `configuration`, `computed`, `process_ui`.
- **Dependencies** [KUN-041](#kun-041)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-043

**Mahnstopp** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Invoice overdue can be derived. No partner-specific dunning exclusion flag or dunning process in reviewed paths.
- **Remaining** Define reminder/hold workflow, reason, expiry and notification boundary.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [KUN-037](#kun-037), [KUN-040](#kun-040)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-044

**Bankverbindungen** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceAccount contains internal ledger payment account metadata. Issuer bank profile belongs to project's own organization.
- **Remaining** No customer bank-account relation. Assess access and need before collecting sensitive banking data.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [KUN-045](#kun-045)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-045

**SEPA-Mandate** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No mandate state or link to a customer bank instrument; booking amounts cannot authorize a debit.
- **Remaining** Define separate mandate lifecycle, authority, version and revocation without widening access.
- **Persistence** `persisted_field`, `historical_snapshot`, `relation`, `process_ui`.
- **Dependencies** [KUN-044](#kun-044)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-046

**Standardversandart** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Carrier/service are selected per shipment. CRM has no default route/service preference.
- **Remaining** Bind an optional eligible service to the customer only after the logistics rule model is known.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [KUN-047](#kun-047), logistics
- **Evidence profile** [Customer shipment and return versus supplier fulfillment](#partners-logistics).

### KUN-047

**Lieferbedingungen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales and Logistics snapshots do not model customer-specific delivery terms or Incoterm version.
- **Remaining** Define default and per-order override; retain agreed terms on documents.
- **Persistence** `configuration`, `historical_snapshot`.
- **Dependencies** [KUN-046](#kun-046)
- **Evidence profile** [Customer shipment and return versus supplier fulfillment](#partners-logistics).

### KUN-048

**Versandhinweise** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Parcel fields and return reason are transaction-specific; no reusable customer shipment instructions.
- **Remaining** Define instructions with edit/view privacy and whether an order snapshots them.
- **Persistence** `persisted_field`, `historical_snapshot`.
- **Dependencies** [KUN-046](#kun-046)
- **Evidence profile** [Customer shipment and return versus supplier fulfillment](#partners-logistics).

### KUN-049

**Vertreter** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Module catalog plans independent Representatives. No partner-to-representative relation or CRM projection is registered.
- **Remaining** Approve assignment scope/effective dates and retain commission basis on documents.
- **Persistence** `relation`, `configuration`, `historical_snapshot`.
- **Dependencies** [PRE-019](#pre-019), [PRE-020](#pre-020)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### KUN-050

**Vertriebsmitarbeiter** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Work assignees are users on tasks, not assigned customer Sales owners.
- **Remaining** Define scoped customer assignment and read-only views with effective sales membership.
- **Persistence** `relation`.
- **Dependencies** [KUN-049](#kun-049)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### KUN-051

**Vertriebsgebiet** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipments have destination data; no stable territory entity or company territory assignment.
- **Remaining** Set territory taxonomy, date/role requirements and whether derived from master address.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [KUN-020](#kun-020), [KUN-049](#kun-049)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### KUN-052

**Gesprächsnotizen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Support stores ticket messages/notes by its own scoped contact; CRM has no activity/manual call note relation.
- **Remaining** Decide CRM activity ownership and safe explicit Support links before showing customer conversation notes.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [KUN-053](#kun-053), [KUN-073](#kun-073)
- **Evidence profile** [Support contacts, account projections and planned ERP Service](#partners-service).

### KUN-053

**E-Mails** · AP02 · P2

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Support stores customer email conversations and Webmail mailbox data separately; CRM customer record has no link to either.
- **Remaining** Add tenant-aware confirmed linkage and permission-filtered thread references, with no background email body duplication.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [KUN-018](#kun-018), [KUN-052](#kun-052), support
- **Evidence profile** [Support contacts, account projections and planned ERP Service](#partners-service).

### KUN-054

**Aufgaben** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Work tasks and membership visibility were checked; CRM company or contact relation is absent.
- **Remaining** Link a permitted Work task through a bounded integration and keep Work as task authority.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [KUN-050](#kun-050), work
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### KUN-055

**Termine** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Collaboration/Work meeting data links participants and projects; CRM customer link absent.
- **Remaining** Design authorized customer appointment references while keeping private schedule data scoped.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [KUN-054](#kun-054), collaboration
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### KUN-056

**Angebote** · AP02 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `partial` · Tests `partial`.
- **Observed** Offer snapshots are keyed to CRM company and can be created/listed/accepted in Sales.
- **Remaining** CRM customer records do not show authorized existing offers; current tests prove Sales chain, not CRM view.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [KUN-057](#kun-057), sales
- **Evidence profile** [Sales document chain](#partners-sales).

### KUN-057

**Aufträge** · AP02 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `partial` · Tests `partial`.
- **Observed** Accepted offer turns into an order with linked lines and company via offer; native Sales UI shows order stage.
- **Remaining** No company-scoped order history projection or CRM link. Preserve immutable order relationships.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [KUN-056](#kun-056), [KUN-067](#kun-067)
- **Evidence profile** [Sales document chain](#partners-sales).

### KUN-058

**Rechnungen** · AP02 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `partial` · Tests `partial`.
- **Observed** Issued invoice relates to delivery and originating company via offer. Finance stores partner-linked receivable after permitted handoff.
- **Remaining** CRM record has no invoice timeline; preserve independent Sales-issued and Finance ledger permissions.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [KUN-057](#kun-057), [KUN-059](#kun-059), finance
- **Evidence profile** [Sales document chain](#partners-sales).

### KUN-059

**Lieferscheine** · AP02 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `partial` · Tests `partial`.
- **Observed** Sales delivery stores delivered lines versus order under project RLS; native Sales shows delivery note.
- **Remaining** No CRM company history view; Logistics shipment is a separate carrier record.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [KUN-057](#kun-057), logistics
- **Evidence profile** [Sales document chain](#partners-sales).

### KUN-060

**Gutschriften** · AP02 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `partial` · Tests `partial`.
- **Observed** Finance credit notes retain receivable partner/origin and reduce the invoice balance; Finance lists credit documents. Accounting replay is tested.
- **Remaining** CRM-facing link and native Sales credit issuance are absent; define legal source over accounting record.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [KUN-058](#kun-058), finance
- **Evidence profile** [Sales document chain](#partners-sales).

### KUN-061

**Tickets** · AP02 · P2

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Native Support ticket data and UI exist. SupportContact is separate from CrmContact and customer context reads an external verified subject.
- **Remaining** Add authorized CRM-to-ticket projection after identity, consent and inbox restrictions are settled.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [KUN-053](#kun-053), support
- **Evidence profile** [Support contacts, account projections and planned ERP Service](#partners-service).

### KUN-062

**Reparaturen** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Support ticket notes and physical returns are not ERP repair workflows; Service is planned.
- **Remaining** Design repair order lifecycle, product/serial/partner relationships, and commercial outputs.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [KUN-061](#kun-061), [KUN-063](#kun-063)
- **Evidence profile** [Support contacts, account projections and planned ERP Service](#partners-service).

### KUN-063

**Garantiefälle** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No ERP warranty case model or rights evaluation from sales/service history.
- **Remaining** Define warranty policy snapshots and link repairs/returns and the originating order/item.
- **Persistence** `relation`, `configuration`, `historical_snapshot`, `process_ui`.
- **Dependencies** [KUN-062](#kun-062), [KUN-064](#kun-064)
- **Evidence profile** [Support contacts, account projections and planned ERP Service](#partners-service).

### KUN-064

**Retouren** · AP02 · P2

- Database `implemented` · Backend / API `implemented` · Frontend `partial` · Tests `partial`.
- **Observed** Customer returns reference an original shipment and CRM company and resolve through Logistics return workflows.
- **Remaining** CRM customer history link remains absent; existing tests verify origin and receipt in Logistics, not CRM.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [KUN-059](#kun-059), [KUN-061](#kun-061), logistics
- **Evidence profile** [Customer shipment and return versus supplier fulfillment](#partners-logistics).

### KUN-065

**Externe Kunden-IDs** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Single project-scoped CrmCompany.externalKey and Support per-channel identities are reusable patterns, not Commerce customer mappings.
- **Remaining** Implement scoped source/channel↔partner mapping with conflict and privacy rules.
- **Persistence** `relation`, `external_mapping`.
- **Dependencies** [KUN-066](#kun-066)
- **Evidence profile** [External customer mappings and commercial history](#partners-commerce).

### KUN-066

**Verkaufskanäle** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales has externalKey/idempotency and single synthetic shop replay; Commerce has no registered channel master.
- **Remaining** Define configured sales channels and explicit permitted customer/channel relationship.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [KUN-065](#kun-065), [PRE-015](#pre-015)
- **Evidence profile** [External customer mappings and commercial history](#partners-commerce).

### KUN-067

**Bestellhistorie** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Sales order history and external-key replay exist; history is not attributable to a channel nor exposed per CRM partner.
- **Remaining** Combine authorized company and source mapping with order projection after Commerce contract exists.
- **Persistence** `relation`, `computed`.
- **Dependencies** [KUN-057](#kun-057), [KUN-065](#kun-065), [KUN-066](#kun-066)
- **Evidence profile** [External customer mappings and commercial history](#partners-commerce).

### KUN-068

**Einwilligungen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** OauthConsent governs an application token grant, not customer communication consent.
- **Remaining** Design purpose, channel, consent evidence and revocation/access handling with applicable policy.
- **Persistence** `relation`, `configuration`, `historical_snapshot`.
- **Dependencies** [KUN-069](#kun-069), [KUN-070](#kun-070)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### KUN-069

**Newsletterstatus** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Outbound marketing/channel account controls are not status history per ERP customer newsletter.
- **Remaining** Define external source, subscription purpose, effective source of truth and opt-out sync.
- **Persistence** `relation`, `configuration`, `historical_snapshot`.
- **Dependencies** [KUN-068](#kun-068)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### KUN-070

**Lösch- und Sperrstatus** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Support privacy erases Support contacts and Portal can revoke member access while partner hard delete is refused when referenced.
- **Remaining** No canonical ERP customer archive/lock/erasure lifecycle picking lawful retention across modules and documents.
- **Persistence** `configuration`, `relation`, `process_ui`.
- **Dependencies** [KUN-004](#kun-004), [KUN-068](#kun-068)
- **Evidence profile** [Support contacts, account projections and planned ERP Service](#partners-service).

### KUN-071

**Eigene Felder** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance allocation or existing JSON document fields are not typed configurable CRM custom fields.
- **Remaining** Design scoped extension definitions and values with typed validation/audit in AP05, then CRM assignment.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [CF-001](shared-platform.md#cf-001)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### KUN-072

**Tags** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** SupportTicket.tags describe tickets; they do not categorize CRM counterparties.
- **Remaining** Decide reusable tag contract and linking scope, distinct from pricing group KUN-032.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [KUN-032](#kun-032)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### KUN-073

**Interne Hinweise** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** SupportContact.notes is scoped to Support contact data, not a partner note surface.
- **Remaining** Add internal CRM note category and object rights with redaction/retention separation.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [KUN-052](#kun-052)
- **Evidence profile** [Support contacts, account projections and planned ERP Service](#partners-service).

### KUN-074

**Änderungshistorie** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `missing`.
- **Observed** AuditEvent records actor/entity/actions; partner writes emit changed field names, but no restorable field values or CRM history projection.
- **Remaining** Define appropriate historical detail and permissions without collecting sensitive before/after fields by default.
- **Persistence** `historical_snapshot`, `projection`.
- **Dependencies** [KUN-070](#kun-070)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### KUN-075

**Umsätze** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Finance posted totals and partner-linked receivables can feed turnover; existing reports aggregate by period/category.
- **Remaining** Define customer turnover measure (tax, currencies, credits, voids) and query authorized underlying history; no duplicate balance store.
- **Persistence** `computed`, `projection`.
- **Dependencies** [KUN-040](#kun-040), finance
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### KUN-076

**Zahlungshistorie** · AP02 · P1

- Database `implemented` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** FinancePayment and Allocation support durable per-invoice payments with void handling and customer via invoices.
- **Remaining** Customer drill-down and partner-scoped feed absent; test covers per-invoice payment updates only.
- **Persistence** `relation`, `historical_snapshot`, `projection`.
- **Dependencies** [KUN-040](#kun-040), finance
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

## LIE

### LIE-001

**Lieferantennummer** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Supplier can be a role on shared identity. UUID uniquely identifies it in project, no vendor number sequence.
- **Remaining** Agree stable role-specific number and import/backfill policy; preserve party UUID.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [KUN-001](#kun-001)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### LIE-002

**Kreditorennummer** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Payables use counterpartyId; account code describes a ledger account rather than supplier's creditor number.
- **Remaining** Create supplier creditor identity if bookkeeping requires it, linked to shared party.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [LIE-001](#lie-001), finance
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### LIE-003

**Eigene Kundennummer beim Lieferanten** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CrmCompany.externalKey is an inbound company identity, not our account number assigned by one supplier.
- **Remaining** Use a scoped counterpart reference typed by issuer/role.
- **Persistence** `persisted_field`, `external_mapping`.
- **Dependencies** [LIE-001](#lie-001)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### LIE-004

**Name** · AP02 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `partial` · Tests `partial`.
- **Observed** Business partner name and supplier role are created/displayed in CRM. API also supports versioned rename.
- **Remaining** UI is create/read-only and CRM company has a separate imported display name; align updates. Dual roles test does not assert rename.
- **Persistence** `persisted_field`.
- **Dependencies** [LIE-001](#lie-001), [KUN-006](#kun-006)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### LIE-005

**Rechtsform** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** normalizeCounterpartyName removes selected legal suffixes for matching only.
- **Remaining** Store independent optional legal form; leave current matching/full name stable.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [LIE-004](#lie-004), [KUN-007](#kun-007)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### LIE-006

**Adressen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shipment addresses are supplied per parcel. Partner and CRM company have no reusable supplier address collection.
- **Remaining** Define billing/order/return address roles and purchase snapshots.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [KUN-020](#kun-020), [BEZ-019](#bez-019)
- **Evidence profile** [Partner addresses versus transaction snapshots](#partners-address).

### LIE-007

**Website** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Partner array of emailDomains is for matching, not supplier web URLs.
- **Remaining** Expose a separately validated supplier website in partner extension.
- **Persistence** `persisted_field`.
- **Dependencies** [KUN-009](#kun-009)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### LIE-008

**Ansprechpartner Vertrieb** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Named contacts per company work via CSV; no sales relationship role or role lookup.
- **Remaining** Add several role assignments per supplier contact and edit/view policy; do not make contact record copies.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [KUN-023](#kun-023), [LIE-009](#lie-009)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### LIE-009

**Ansprechpartner Innendienst** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Company contact can be stored, but internal sales-office responsibility is unstated and unqueryable.
- **Remaining** Add structured sales-office role, optional primary/default per role.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [LIE-008](#lie-008)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### LIE-010

**Ansprechpartner Buchhaltung** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Name/email relation could point at an accounting contact manually, but no typed Accounting role.
- **Remaining** Define legal billing contact/role and permissions distinct from Finance merchant bank details.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [LIE-008](#lie-008), [LIE-014](#lie-014)
- **Evidence profile** [CRM company and contacts](#partners-contact).

### LIE-011

**Ansprechpartner Support** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Named contacts render in CRM. No support-service role or support queue mapping exists on supplier contacts.
- **Remaining** Add supplier-support role, with purpose-specific routing/notification optional.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [LIE-008](#lie-008), support
- **Evidence profile** [CRM company and contacts](#partners-contact).

### LIE-012

**USt-IdNr.** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `missing`.
- **Observed** Business partner taxId is available via strict CRM API regardless of role but type/jurisdiction are unspecified.
- **Remaining** Validate VAT ID with country/type; supplier view/editor and exact evidence missing.
- **Persistence** `persisted_field`, `historical_snapshot`, `configuration`.
- **Dependencies** [KUN-028](#kun-028), [LIE-013](#lie-013)
- **Evidence profile** [Project-scoped ERP partner identity](#partners-master).

### LIE-013

**Steuerkategorie** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance categorization is accounting. Tax amounts on invoices do not reference supplier tax classification.
- **Remaining** Define supplier tax rules/defaults and freeze applied tax in procurement/finance documents.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [LIE-012](#lie-012), [PRE-023](#pre-023)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### LIE-014

**Zahlungsziel** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Payables retain per-invoice dueDate and Finance aging consumes it; no vendor term defaults.
- **Remaining** Specify due-date source, effective term versions and PO/invoice snapshots.
- **Persistence** `configuration`, `historical_snapshot`.
- **Dependencies** [LIE-015](#lie-015), [KUN-037](#kun-037)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### LIE-015

**Skonto** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance can settle and correct payable amounts, without stored vendor early-payment terms.
- **Remaining** Add effective skonto schedules plus amount/tax/accounting policy.
- **Persistence** `configuration`, `computed`, `historical_snapshot`.
- **Dependencies** [LIE-014](#lie-014), [KUN-038](#kun-038)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### LIE-016

**Zahlungsart** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Internal payment account is selected on Finance payment; supplier cannot have a preferred method.
- **Remaining** Decide instrument/method, validity and who is allowed to see/change it.
- **Persistence** `configuration`, `relation`, `historical_snapshot`.
- **Dependencies** [LIE-018](#lie-018), [KUN-036](#kun-036)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### LIE-017

**Währung** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Payable or subscription document can carry transaction currency; supplier role lacks a currency default.
- **Remaining** Add supplier default and optional scope per source/price list with commercial history preserved.
- **Persistence** `configuration`, `historical_snapshot`.
- **Dependencies** [PRE-016](#pre-016), [BEZ-006](#bez-006)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### LIE-018

**IBAN** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance accounts are organization ledger instruments; bank profiles attached to the own issuer are separate.
- **Remaining** Define protected supplier bank account relation, verified change workflow and audit, before collecting IBAN.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [LIE-019](#lie-019), [LIE-020](#lie-020)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### LIE-019

**BIC** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No BIC is attached to supplier counterparties or payables. Internal Finance account code is unrelated.
- **Remaining** Add optional verified BIC with relevant country/instrument constraints if required.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [LIE-018](#lie-018)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### LIE-020

**Kontoinhaber** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceCounterparty.name represents the company, not its beneficiary or account holder.
- **Remaining** Persist account holder on verified supplier bank relation, restrict display and log only identifiers.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [LIE-018](#lie-018)
- **Evidence profile** [Partner receivables, payment records and conditions](#partners-finance).

### LIE-021

**Einkaufspreisliste** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No typed supplier buying price list or price-tier entity; Contracts document/terms and Sales transaction snapshots are unrelated.
- **Remaining** Model price list, scoped supplier/item identity, currency/version/effective dates; link supplier import preview.
- **Persistence** `relation`, `configuration`, `historical_snapshot`.
- **Dependencies** [BEZ-005](#bez-005), [LIE-039](#lie-039), [PRE-009](#pre-009)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-022

**Rabattstaffeln** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No supplier quantity/amount discount bands, nor application of bands in purchase pricing.
- **Remaining** Define tier thresholds, overlap/rounding and priority against item price schedules.
- **Persistence** `relation`, `configuration`, `computed`.
- **Dependencies** [LIE-021](#lie-021), [BEZ-007](#bez-007)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-023

**Mindestbestellwert** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No supplier minimum order value rule. A Sales amount validation is outgoing line-local and different.
- **Remaining** Define amount/currency calculation, exceptions and hold at PO validation.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [LIE-021](#lie-021), [LIE-043](#lie-043)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-024

**Mindermengenzuschlag** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No surcharge decision or line item linked to wholesale procurement minima.
- **Remaining** Define surcharge calculation from order context; snapshot selected terms on order and handoff.
- **Persistence** `configuration`, `computed`, `historical_snapshot`.
- **Dependencies** [LIE-023](#lie-023), [LIE-043](#lie-043)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-025

**Frachtkosten** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Carrier booking cost records Logistics shipment cost. No rule for freight charged by supplier.
- **Remaining** Model supplier inbound freight rule and settlement mapping separately from outgoing label cost.
- **Persistence** `configuration`, `computed`, `historical_snapshot`.
- **Dependencies** [LIE-026](#lie-026), [LIE-043](#lie-043)
- **Evidence profile** [Customer shipment and return versus supplier fulfillment](#partners-logistics).

### LIE-026

**Versandkostenfreie Bestellgrenze** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No procurement freight waiver threshold or ordering subtotal source.
- **Remaining** Define eligible spend/currency/override; test boundary and invoice discrepancy handling.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [LIE-023](#lie-023), [LIE-025](#lie-025)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-027

**Standardlieferzeit** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Warehouse receipt and deliveredOn records are events. They do not predict supplier delivery lead times.
- **Remaining** Set supplier default, units, exceptions and hierarchy against item-specific sourcing lead time.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [BEZ-011](#bez-011), [LIE-028](#lie-028)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-028

**Liefertage** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No supplier delivery calendar relation. Scheduling in Work is independent.
- **Remaining** Define calendar timezone, business-day semantics and exception source.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [LIE-027](#lie-027)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-029

**Lieferbedingungen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Contracts can store wording; no structured delivery term links to supplier order or receipt.
- **Remaining** Create reusable supplier delivery conditions with order snapshot where applicable.
- **Persistence** `configuration`, `historical_snapshot`.
- **Dependencies** [LIE-025](#lie-025), [LIE-043](#lie-043)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-030

**Dropshipping aktiv** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No supplier dropship policy/fulfilment mode. EOP #44 remains roadmap, Logistics fulfils native Sales deliveries.
- **Remaining** Specify eligibility and the Sales→Purchasing→supplier handoff with routing and permission rules.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [BEZ-014](#bez-014), [LIE-031](#lie-031), [LIE-032](#lie-032)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-031

**Dropshipping-Gebühren** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Outgoing shipment fees and vendor contract costs do not calculate supplier dropship fees.
- **Remaining** Define fee rules and snapshot on outsourced fulfillment/settlement.
- **Persistence** `configuration`, `computed`, `historical_snapshot`.
- **Dependencies** [LIE-030](#lie-030), [LIE-025](#lie-025)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-032

**Erlaubte Lieferländer** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales/parcel country is a recorded destination; supplier allowed destinations are missing.
- **Remaining** Define regional allowlist and enforce it when choosing supplier fulfillment.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [LIE-030](#lie-030)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-033

**Zugeordnete Artikel** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shared supplier and article IDs exist independently. No association joins supplier to item inventory.
- **Remaining** Model same-project supplier-item sourcing relation without duplicate article masters.
- **Persistence** `relation`.
- **Dependencies** [BEZ-001](#bez-001), [LIE-001](#lie-001), inventory
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-034

**API-Anbindung** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Platform connection/provider infrastructure exists without a supplier data adapter or scoped integration mapping.
- **Remaining** Define adapter capabilities, transport credential ownership, allowed operations and idempotent import contract.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [LIE-039](#lie-039), [LIE-041](#lie-041)
- **Evidence profile** [Supplier data intake and integrations](#partners-supplier-import).

### LIE-035

**CSV-Import** · AP02 · P2

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** CRM CSV preview/confirm can import a supplier's company/contact identity if linked to its partner; the same UI does not accept supplier product/price files.
- **Remaining** Add supplier dataset schema and staged import flow; CRM CSV test covers contact only.
- **Persistence** `external_mapping`, `relation`, `process_ui`.
- **Dependencies** [LIE-034](#lie-034), [LIE-039](#lie-039), [LIE-041](#lie-041)
- **Evidence profile** [Supplier data intake and integrations](#partners-supplier-import).

### LIE-036

**XML-Import** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Verified intake accepts CRM CSV identity; no supplier XML schema/adapter and job flow present.
- **Remaining** Define versioned XML contract, parser limits and staging; use same supplier import policy.
- **Persistence** `external_mapping`, `relation`, `process_ui`.
- **Dependencies** [LIE-034](#lie-034), [LIE-041](#lie-041)
- **Evidence profile** [Supplier data intake and integrations](#partners-supplier-import).

### LIE-037

**FTP/SFTP** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Platform has provider credential handling; no supplier FTP/SFTP registration or fetching workflow.
- **Remaining** Choose approved transport, authentication and encrypted credential use before implementing transfers.
- **Persistence** `configuration`, `relation`, `process_ui`.
- **Dependencies** [LIE-034](#lie-034)
- **Evidence profile** [Supplier data intake and integrations](#partners-supplier-import).

### LIE-038

**EDI** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No supplier EDI message profile or durable EDI receipt/acknowledgment domain.
- **Remaining** Decide partner message/format identity, versioning, retry and trace before integrating.
- **Persistence** `external_mapping`, `relation`, `process_ui`.
- **Dependencies** [LIE-034](#lie-034), [LIE-043](#lie-043)
- **Evidence profile** [Supplier data intake and integrations](#partners-supplier-import).

### LIE-039

**Automatischer Import von Lieferantenpreislisten** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CRM CSV is manually confirmed company/contact setup, not automated ingestion of versioned supplier price lists.
- **Remaining** Build a scoped job with source version, mapping, price-list candidate and reconciliation.
- **Persistence** `configuration`, `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [LIE-021](#lie-021), [LIE-034](#lie-034), [LIE-041](#lie-041), [LIE-042](#lie-042)
- **Evidence profile** [Supplier data intake and integrations](#partners-supplier-import).

### LIE-040

**Automatische Bestandsaktualisierung** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory movements update internal stock. No supplier stock feed or item/vendor projection update.
- **Remaining** Separate observed external availability, age and confidence from physical onHand.
- **Persistence** `projection`, `relation`, `process_ui`.
- **Dependencies** [BEZ-012](#bez-012), [BEZ-013](#bez-013), [LIE-034](#lie-034)
- **Evidence profile** [Supplier data intake and integrations](#partners-supplier-import).

### LIE-041

**Feldzuordnung und Artikelabgleich nach EAN / Lieferantenartikelnummer** · AP02 · P2

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** InventoryArticle.ean provides one existing candidate identifier. No supplier-item number relation or source column map is present.
- **Remaining** Define supplier number vs EAN precedence, ambiguity review and validated staging without overwriting canonical items.
- **Persistence** `external_mapping`, `relation`, `configuration`, `process_ui`.
- **Dependencies** [ART-003](inventory-catalog.md#art-003), [BEZ-003](#bez-003), [LIE-039](#lie-039)
- **Evidence profile** [Supplier data intake and integrations](#partners-supplier-import).

### LIE-042

**Prüfung und Freigabe von Preisänderungen** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Generic approval tooling and CRM identity preview exist. They do not bind review to a supplier price revision.
- **Remaining** Stage an exact diff; authorize approval e.g. by project purchaser; reject changed/replayed application.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [LIE-039](#lie-039), [PRE-017](#pre-017)
- **Evidence profile** [Supplier data intake and integrations](#partners-supplier-import).

### LIE-043

**Offene Bestellungen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Native Sales orders are outbound; Finance open liabilities and manual Inventory receipts cannot represent open supplier POs.
- **Remaining** Add PurchaseOrder/Line workflow, quantities, POs' states and secured outstanding view.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [LIE-023](#lie-023), [LIE-045](#lie-045), [BEZ-019](#bez-019)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-044

**Abgeschlossene Bestellungen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No receive/close history for supplier orders. Finance settlement is separate status.
- **Remaining** Define completion/closure criteria for received/cancelled/invoiced quantities and retain completed orders.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [LIE-043](#lie-043), [LIE-045](#lie-045)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-045

**Lieferungen** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory supports a receipt movement affecting onHand, but not a partial goods receipt against supplier/PO lines. Existing integration test verifies stock delta only.
- **Remaining** Link receipt lines to supplier order, enforce remaining-quantity and retry rules, reuse Inventory movements under scoped contract.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [LIE-043](#lie-043), [LIE-046](#lie-046), inventory
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-046

**Ausstehende Mengen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales order accrues outbound outstanding quantity. No purchase quantities exist to calculate unreceived supply.
- **Remaining** Derive from ordered minus accepted receipts/cancellations; avoid manually maintaining two authorities.
- **Persistence** `computed`, `projection`.
- **Dependencies** [LIE-043](#lie-043), [LIE-045](#lie-045)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-047

**Lieferantenretouren** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Existing Logistics return goes from customer to original Sales parcel and updates Inventory. No supplier return movement is linked to purchase line/receipt.
- **Remaining** Define outbound supplier RMA/return workflow, source receipt, credit and inventory reconciliation.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [LIE-045](#lie-045), [LIE-048](#lie-048), logistics
- **Evidence profile** [Customer shipment and return versus supplier fulfillment](#partners-logistics).

### LIE-048

**Ersatzlieferungen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Customer parcel retry/return is not supplier replacement receipt and no procurement reference exists.
- **Remaining** Represent replacement tied to approved supplier claim and receipt transaction with quantity/effect history.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [LIE-047](#lie-047)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-049

**Verträge** · AP02 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `implemented` · Tests `verified`.
- **Observed** Contracts supports a supplier contract linked to CRM company, optional released evidence, approval, revisions and same-project readers. Existing Sales-operations cases actually exercised supplier contracts.
- **Remaining** Supplier contracts remain managed in Contracts; if a supplier CRM drill-down is wanted expose a bounded reader-filtered view.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [LIE-004](#lie-004), contracts
- **Evidence profile** [Supplier contracts and released evidence](#partners-contracts).

### LIE-050

**Preislisten** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** A generic file can be uploaded/versioned and attached to approved supplier Contracts. It is not typed as a price-list document.
- **Remaining** Design typed supplier-specific artifact references and relationship to executable price-list versions.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [LIE-021](#lie-021), [LIE-049](#lie-049)
- **Evidence profile** [Supplier contracts and released evidence](#partners-contracts).

### LIE-051

**Konditionsvereinbarungen** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Supplier Contract revisions store approved wording and pinned original evidence. No structured conditions document type/group in supplier profile.
- **Remaining** Decide when a document is sufficient and when terms must be represented by enforceable rules linked to its approved revision.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [LIE-029](#lie-029), [LIE-049](#lie-049)
- **Evidence profile** [Supplier contracts and released evidence](#partners-contracts).

### LIE-052

**Lieferzuverlässigkeit** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No joint procurement order/receipt timestamps exist for supplier on-time or partial delivery scores.
- **Remaining** Define promised vs actual date, partial quantities and time window; derive view instead of duplicating receipts.
- **Persistence** `computed`, `projection`.
- **Dependencies** [LIE-027](#lie-027), [LIE-043](#lie-043), [LIE-045](#lie-045)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-053

**Qualität** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Work Quality instructions/checks and Support issues are separate. No supplier/receipt-linked defect or accepted quality score.
- **Remaining** Define accepted/failed provenance and versioned supplier scoring at the purchasing/quality boundary.
- **Persistence** `computed`, `relation`.
- **Dependencies** [LIE-045](#lie-045), [LIE-047](#lie-047)
- **Evidence profile** [Purchasing, sourcing and supplier accounting boundaries](#partners-purchasing).

### LIE-054

**Preisentwicklung** · AP02 · P2

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `missing`.
- **Observed** Some subscription terms are versioned in Contracts, and Finance stores invoices, but no supplier item price-list history or development metrics.
- **Remaining** Compute from supplier item terms/received cost over explicit time periods, normalized by currency and unit.
- **Persistence** `computed`, `historical_snapshot`, `projection`.
- **Dependencies** [LIE-021](#lie-021), [BEZ-017](#bez-017), [PRE-017](#pre-017)
- **Evidence profile** [Supplier contracts and released evidence](#partners-contracts).

### LIE-055

**Eigene Felder** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No typed supplier custom fields or definition assignment; CRM accepts strict payload fields.
- **Remaining** Depend on AP05 typed scoped framework rather than unvalidated JSON on partner master.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [CF-001](shared-platform.md#cf-001)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### LIE-056

**Tags** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Tags are available e.g. for Support tickets, not supplier counterparties.
- **Remaining** Add authorized supplier tagging and intended query/filter semantics after shared extension decisions.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [LIE-055](#lie-055), [KUN-072](#kun-072)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

### LIE-057

**Interne Notizen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** SupportContact notes and Contract wording have separate authority and audiences. No supplier note entity/editor.
- **Remaining** Define internal audience/author and retention with audited partner reference.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [LIE-049](#lie-049), [KUN-073](#kun-073)
- **Evidence profile** [ERP profiles, notes, assignments, privacy and audit](#partners-extensions).

## Evidence profiles

### partners-master

**Project-scoped ERP partner identity**

- **Database** packages/db/prisma/schema.prisma:739 FinanceCounterparty has UUID, name, normalizedName, optional taxId, domain list, accounting defaults, roles, dates and version. packages/db/prisma/migrations/202610230002_finance_core/migration.sql:85,581 has composite project FK and FORCE RLS. packages/db/prisma/migrations/202612010002_modular_sales/migration.sql:1 adds checked customer/supplier roles.
- **Backend / API** apps/api/src/modules/crm/routes.ts:153 exposes GET/POST/PATCH/DELETE /api/projects/:projectId/crm/counterparties and legacy Finance alias. apps/api/src/modules/crm/counterparties.ts:44,96,126,164 validates strict fields, normalizes name, scopes reads, versions writes and protects referenced partners. apps/api/src/modules/crm/http.ts:11 uses scopeFor, scoped and CRM module gate. apps/api/src/modules/finance/routes.ts:286 provides independently guarded minimal Finance identity reads and name-only creation.
- **Frontend** apps/web/src/modules/crm/manifest.tsx ClientRecords under CRM with legacy /finance/clients. apps/web/src/modules/crm/client-records.tsx:63 displays name and roles; ActionForm posts name/role and refreshes. The form lacks update, status and tax-profile controls.
- **Tests** apps/api/tests/sales-operations.integration.test.ts:1191 asserts dual roles without Finance/Sales; :1303 checks name-only Finance fallback and denied CRM access. apps/api/tests/finance-master-data.integration.test.ts:57 asserts name normalization. Execution is recorded in the AP00 test log. The Sales-operations suite passed in AP00.
- **Scope** CRM owns one common partner identity per project under workspace RLS. Finance and other permitted consumers hold references, not separate partner masters. UUIDs and the accounting chart are separate from configurable customer/vendor number series.

### partners-contact

**CRM company and contacts**

- **Database** packages/db/prisma/schema.prisma:3302 CrmCompany requires project-unique externalKey and counterpartyId; CrmContact has name/email, composite company FK and unique (projectId, companyId, email) via packages/db/prisma/migrations/202611290002_work_client_pilot/migration.sql:15,45. No structured personal name, department, role or phone fields in CrmContact.
- **Backend / API** apps/api/src/modules/crm/client-records.ts:13,48,136 accepts exact CSV externalKey/company/counterpartyId/contact/email, validates lowercased email, rejects batch/identity conflicts, performs preview/confirm, then lists arrays via apps/api/src/modules/crm/routes.ts:20 CRM-scoped /clients and /clients/import. Import creates missing records, not an update operation.
- **Frontend** apps/web/src/modules/crm/client-records.tsx:122,204 shows CSV preview/confirm/error and a company list with each contact name/email. No individual contact creation/edit form or richer fields.
- **Tests** apps/api/tests/work-routes.integration.test.ts:270,310 tests "hands only the approved text to a team and keeps the customer's evidence pinned to version one", including partner→company/contact CSV preview, changed duplicate 409, confirmation, identical replay and readback. The fixture has one contact and does not prove multiple contact creation in one company. Execution is recorded in AP00.
- **Scope** Model relation permits several contacts keyed by email and limits each CRM company to one common counterparty. A standalone B2C identity and PII field/lifecycle controls require a business decision.

### partners-address

**Partner addresses versus transaction snapshots**

- **Database** packages/db/prisma/schema.prisma:739,3302,3486,3634,3914: no address fields/relation in partner or company, but FinanceSaleOffer and FinanceIssuedInvoice retain JSON snapshots and FinanceShipment retains parcel data. packages/db/prisma/migrations/202611300002_sales_operations/migration.sql:17,137 and packages/db/prisma/migrations/202611300003_customer_shipping/migration.sql:5 enforce project FKs/RLS.
- **Backend / API** apps/api/src/modules/sales/service.ts:51,138 accepts recipient name/address/country in offer; issueDelivery:501 copies recipient into immutable issued snapshot. apps/api/src/modules/logistics/service.ts:60 resolves parcel source within the same project and binds shipment to company. Neither route resolves a typed reusable partner address.
- **Frontend** apps/web/src/modules/sales/sales.tsx:116 lets Sales enter billing address per offer; apps/web/src/modules/logistics/shipping.tsx:61,125 provides sender/recipient fields per shipment. CRM ClientRecords exposes name/email but no address editor.
- **Tests** apps/api/tests/sales-operations.integration.test.ts:352 exercises persisted original recipient/issuer snapshot while issuer address and company name change. apps/api/tests/customer-shipping.integration.test.ts:120 exercises carrier-label retries with a synthetic parcel. No address master/multiple-address test.
- **Scope** Purchase, billing and shipping address roles are master data/relations; issued invoice and shipment addresses remain historical transaction snapshots and need careful backfill/retention separation.

### partners-finance

**Partner receivables, payment records and conditions**

- **Database** packages/db/prisma/schema.prisma:687,1001,1048,1070  FinanceAccount is internal accounting/payment account; FinanceInvoice links counterparty and stores due date, currency, totals; FinancePayment and FinancePaymentAllocation persist posted settlement. packages/db/prisma/migrations/202610230002_finance_core/migration.sql:330,390,581 adds composite tenant constraints/RLS.
- **Backend / API** apps/api/src/modules/finance/queries.ts:192,209,243 lists project invoices and reads allocations; invoiceQuery supports direction/status/overdue/limit, no partner filter. apps/api/src/modules/finance/payments.ts invoiceBalances derives residuals/credits/voids. apps/api/src/modules/finance/routes.ts:561 exposes finance-guarded invoices and payments. apps/api/src/modules/finance/reports.ts:166,238,528 open items use original data, not separate CRM balances.
- **Frontend** apps/web/src/modules/finance/invoices.tsx:96,203 renders invoice detail, payment allocations and void controls; apps/web/src/modules/finance/reports.tsx:448 displays counterparty name in Finance reports. apps/web/src/modules/finance/payment-form.tsx:256 posts Finance account, date, currency and allocations. CRM ClientRecords has no credit/payment-profile views.
- **Tests** apps/api/tests/finance-reports.integration.test.ts:395,430,461 verifies overdue, standalone credits and voided payments. apps/api/tests/sales-operations.integration.test.ts:352 compares Sales open invoice with Finance after payment and credit. Neither suite covers partner credit flags or CRM customer aggregation. Execution is recorded in AP00. Sales-operations and Finance-reports integration suites passed in AP00.
- **Scope** Finance owns ledger, settlement and internal payment accounts. Sales owns commercial snapshots; contact billing preferences, dunning, SEPA and bank mandate collection are separate from project issuer profile and accounting chart. No customer state/right is inferred from invoice payment status.

### partners-sales

**Sales document chain**

- **Database** packages/db/prisma/schema.prisma:3486,3570,3584,3620,3634 FinanceSaleOffer ties to CRM company and project; order → offer, line → order/item, delivery → order, issued invoice → delivery with immutable JSON/PDF/hash. packages/db/prisma/migrations/202611300002_sales_operations/migration.sql:17,55,74,119,137 uses scoped FKs/FORCE RLS. packages/db/prisma/migrations/202612010002_modular_sales/migration.sql relaxes stock and accounting dependencies and adds FinanceDocumentHandoff.
- **Backend / API** apps/api/src/modules/sales/routes.ts:20–127 offers listing/creation, acceptance, order, reservation, delivery, invoice and handoff/read; apps/api/src/modules/sales/service.ts:138,187,210,317,407,559 snapshots and traverses the chain, validates same project and reloads module/permission. Finance credit notes use apps/api/src/modules/finance/invoices.ts createInvoice and postIssuedDocument; current Sales HTTP offers no native credit issuance.
- **Frontend** apps/web/src/modules/sales/sales.tsx SalesView shows create offer and Offers and Orders panels, reserve/deliver/invoice actions, invoice PDF; no company-centric timeline inside apps/web/src/modules/crm/client-records.tsx. Finance invoices/booking UI is independently gated.
- **Tests** apps/api/tests/sales-operations.integration.test.ts:352 "five accepted, three delivered, two open" EUR/B2B and USD/B2C through accounting/payment/credit; :1098 service Sales without Inventory/Finance or CRM management; :1239 idempotent accounting credit. apps/web/tests/sales-operations.spec.ts:8 drives offer-to-invoice drill. Execution is recorded in AP00. The Sales-operations suite passed in AP00. Browser acceptance is tracked separately.
- **Scope** Sales owns operational and commercial documents; Finance owns ledger receivables and notes. Company-linked access must recheck source and preserve snapshots. Creating an invoice or credit does not grant CRM UI access.

### partners-price

**Price determination versus Sales snapshots**

- **Database** packages/db/prisma/schema.prisma:3486,3502,3551,3584,3634: InventoryArticle stores identity/SKU/unit/EAN; FinanceStockItem is stock/reservations; sale offer snapshot, FinanceSaleLine.unitNet/taxBasisPoints and issued snapshots store transaction prices. No inventory price/cost/price-rule entities in schema and corresponding inventory or sales migrations. packages/db/prisma/migrations/202611300002_sales_operations/migration.sql:74,137 bears line/snapshot columns.
- **Backend / API** apps/api/src/modules/sales/service.ts:51,138 accepts user-provided unitNet and taxBasisPoints and validates currency/positive amount; createOrder:210 copies offer terms; issueDelivery:454 rounds tax per currency and snapshots totals. apps/api/src/modules/finance/contract.ts and apps/api/src/modules/finance/fx.ts expose accounting currency primitives. No catalog rate resolution in Sales routes or Inventory article read/write.
- **Frontend** apps/web/src/modules/sales/sales.tsx:110,140,170 posts currency, net unit and tax to offer, then displays order/invoice result. Inventory editor under apps/web/src/modules/inventory/ remains item/category and stock focused. Neither offers a price-rules list or per-article price schedule.
- **Tests** apps/api/tests/sales-operations.integration.test.ts:352 asserts EUR/USD scenario totals of 357.00 and stable invoice snapshot. apps/api/tests/finance-master-data.integration.test.ts:76 verifies half-even calculation. No catalog price rule, sourcing cost, commission or margin test identified. Execution is recorded in AP00. The Sales-operations suite passed in AP00; status remains partial where the exact catalogue field/rule is absent.
- **Scope** An AP03 price resolver should use immutable project-scoped inputs and versioned rule precedence, money precision, customer/channel/currency/tax context, and freeze resolved commercial terms into the existing SaleOffer/Line/Invoice chain. Receipts and per-item sourcing need AP02, valuation/fees need their own agreement. A ledger total does not supply item costs.

### partners-purchasing

**Purchasing, sourcing and supplier accounting boundaries**

- **Database** packages/db/prisma/schema.prisma:739,3502,3551,1001 and packages/db/prisma/migrations/202612010002_modular_sales/migration.sql:1 cover ERP supplier role, item/stock, and payable by partner. No item↔supplier relation, supplier offer, purchase order/line or goods receipt entity; FinanceStockMovement.kind receipt is an inventory movement, without vendor/order FK.
- **Backend / API** apps/api/src/modules/crm/counterparties.ts:44,96 supports supplier identities under CRM. apps/api/src/modules/inventory/service.ts, apps/api/src/modules/sales/service.ts and apps/api/src/modules/finance/invoices.ts cover movements, outgoing Sales, and AP accounting. Checked apps/api/src/modules/registry.ts registerModules and packages/module-contracts/src/catalog.ts: no Purchasing role/module contribution or supplier item/order CRUD. docs/architecture/MODULE_CATALOG.md future scope EOP #42 explicitly places supplier orders and partial receipts in planned work.
- **Frontend** apps/web/src/modules/crm/client-records.tsx:94 permits supplier role. The inventory stock workspace, apps/web/src/modules/sales/sales.tsx and apps/web/src/modules/finance/invoices.tsx show stock/other domain documents. No Purchasing menu, sourcing editor, supplier order board or receipt against PO is registered.
- **Tests** apps/api/tests/sales-operations.integration.test.ts:1191 checks a dual-role partner and an independent 4-unit stock receipt. It neither creates purchase orders nor connects that receipt to a supplier. No dedicated PO/sourcing test found in Inventory/CRM/Sales/Finance test groups.
- **Scope** Proposed AP02 use existing project-scoped supplier identity and item ID, own purchasing conditions/order state in Purchasing, make Inventory post/reconcile movements through its contract, and send payable handoffs to Finance. Avoid treating service subscriptions or manual receipts as stock procurement.

### partners-supplier-import

**Supplier data intake and integrations**

- **Database** packages/db/prisma/schema.prisma:3302,3314 and 3502 show CRM CSV identity fields and article EAN. Generic project connection metadata is implemented under apps/api/src/platform/connections/. No supplier feed/batch, source mapping table, supplier-item stock/status or price stage identified.
- **Backend / API** apps/api/src/modules/crm/client-records.ts:13,48 has CSV preview/confirm for company/contact identity only. apps/api/src/platform/connections/project-secrets.ts:28 handles registered providers through registry, and apps/api/src/platform/automation/workflows.ts defines an N8N provider; no supplier catalog import, XML/EDI/SFTP adapter, versioned mapping or scoped supplier workflow is registered in apps/api/src/modules/registry.ts.
- **Frontend** apps/web/src/modules/crm/client-records.tsx:123 renders identity CSV staging + confirmation. No supplier import surface, matching preview or price/stock admission controls.
- **Tests** apps/api/tests/work-routes.integration.test.ts:270 tests CRM CSV contact preview/idempotency and released file; no supplier feed ingestion, identity or price/stock reconciliation assertions. Execution is recorded in AP00.
- **Scope** Reuse explicit previews, project credentials, role checks and idempotent imports. Supplier mapping, encrypted external transport, reviewed acceptance and conversion from supplier feed to procurement data are future owners/contracts.

### partners-contracts

**Supplier contracts and released evidence**

- **Database** packages/db/prisma/schema.prisma:3652,3667,3686 plus 3325,3336: FinanceContract/Revision/Subscription linked by company; typed supplier/customer kind, optional fixed CRM document version and history. packages/db/prisma/migrations/202611300002_sales_operations/migration.sql:163,182,206 enforces project identity/RLS; packages/db/prisma/migrations/202611290002_work_client_pilot/migration.sql:29,37 secures client documents/versions.
- **Backend / API** apps/api/src/modules/contracts/routes.ts:23 exposes GET/POST /api/projects/:projectId/finance/contracts, revision approval and context under Contracts permission. apps/api/src/modules/contracts/service.ts:35,60 createContract/approveContractRevision validate kind, company, approved readers, actor, version and optional bound released document. CRM file bytes are gated through its source.
- **Frontend** apps/web/src/modules/contracts/contracts.tsx:100 creates supplier/customer contracts, shows revisions, and permits selection of released CRM document versions; CRM ClientRecords supports document creation/uploads/release. There is no structured sourcing price list or customer-specific folder taxonomy.
- **Tests** apps/api/tests/sales-operations.integration.test.ts:702 tests replacement deadlines, document versions and idempotent period/seat actions; :1342 tests independent Contracts. apps/web/tests/modular-contracts.spec.ts:9 executes standalone contract acceptance. Both Sales operations scenarios create kind supplier; all cases in that suite passed in AP00.
- **Scope** Contracts owns approved business terms and versions, CRM owns document identity/release, Platform Files owns binary storage. A file attachment or contract wording is not an executable procurement condition or a current rate.

### partners-logistics

**Customer shipment and return versus supplier fulfillment**

- **Database** packages/db/prisma/schema.prisma:3914,3945,3959 FinanceShipment, FinanceTrackingEvent, FinanceReturnCase are linked to Sales delivery and CRM company and retained by project. packages/db/prisma/migrations/202611300003_customer_shipping/migration.sql:5,49,66 adds tenant constraints and FORCE RLS. No customer shipping master preference or supplier return/order link.
- **Backend / API** apps/api/src/modules/logistics/routes.ts:29,65 POST /shipping and /shipping/:id/returns and :70 /returns/:id/receive, gated under Logistics. apps/api/src/modules/logistics/service.ts:96,284 binds Sales source, checks immutable origin/product relationship and return availability. It covers the customer return path, not supplier RMA.
- **Frontend** apps/web/src/modules/logistics/shipping.tsx:61,125 renders parcel and carrier/service fields and return actions. Customer Portal projection is per released object; CRM lacks default shipping controls and supplier return views.
- **Tests** apps/api/tests/customer-shipping.integration.test.ts:212 verifies tracking/regression, second parcel, an origin-linked return, non-duplication, and receipt behavior. :657 verifies readable history with Sales disabled. apps/web/tests/customer-shipping.spec.ts covers configured synthetic app logistics. Execution is recorded in AP00. The Customer-shipping integration suite passed in AP00. Browser acceptance is tracked separately.
- **Scope** Logistics owns transport and customer physical returns. Supplier reverse logistics requires procurement identity; commercial credit, warranty and service are independently owned and should consume bounded projections.

### partners-service

**Support contacts, account projections and planned ERP Service**

- **Database** packages/db/prisma/schema.prisma:559,575,589,626 defines project-scoped SupportContact, SupportContactIdentity, SupportTicket and SupportMessage. Ticket references Support contact; no foreign key to CRM company/partner. packages/module-contracts/src/catalog.ts and docs/architecture/MODULE_CATALOG.md define Service repair/warranty as planned.
- **Backend / API** apps/api/src/modules/support/routes.ts, apps/api/src/modules/support/privacy.ts, apps/api/src/modules/support/workspace.ts manage ticket/message/notes and support contact lifecycle. apps/api/src/modules/support/customer-context.ts:40 uses verified widget identity and external account context; it does not resolve CRM company. Work and Webmail issue/task/message paths checked without CRM contact relation.
- **Frontend** apps/web/src/modules/support/customer-context.tsx renders authorized external account summary; ticket workspace renders customer conversation separately; apps/web/src/modules/crm/client-records.tsx shows CRM contacts/documents only.
- **Tests** apps/api/tests/support-tickets.integration.test.ts and apps/api/tests/support-privacy.integration.test.ts cover Support behavior; none of those are customer-to-CRM identity or service warranty/repairs tests. Execution is recorded in AP00 if applicable.
- **Scope** Support owns its inbox-facing identity and ticket privacy. Shared identities need explicit verified linkage, cross-module purpose rights, retention and invalidation. Do not equate email matching, user login status or ticket tags with ERP customer master data.

### partners-commerce

**External customer mappings and commercial history**

- **Database** packages/db/prisma/schema.prisma:3302 CrmCompany.externalKey is single, unique within project. FinanceSaleOrder and FinanceSaleOffer have own externalKey; SupportContactIdentity keys externally verified users per inbox/channel independently. There is no commerce-customer/channel mapping table.
- **Backend / API** apps/api/src/modules/crm/client-records.ts:48 matches imported companies by externalKey/partner. apps/api/src/modules/sales/service.ts:138,210 supports idempotent sales revisions and order create. apps/api/src/modules/registry.ts and packages/module-contracts/src/catalog.ts define Commerce Hub as planned, without channel-specific account lookup, synchronization or order attribution.
- **Frontend** apps/web/src/modules/crm/client-records.tsx:122 accepts one externalKey in CSV. apps/web/src/modules/sales/sales.tsx has orders and Sales source context, no external channels/customer history view.
- **Tests** apps/api/tests/customer-shipping.integration.test.ts:97 asserts replay of the same synthetic shop message yields one order/reservation. It is not a connector or channel customer mapping test; apps/api/tests/work-routes.integration.test.ts:270 uses one CRM CSV externalKey.
- **Scope** Keep authoritative project partner identity inside ERP. Preserve shop-specific customer/order links in explicit source-system/channel mappings and an idempotency contract, with data lifecycle and replay controls. Distinguish Support aliases and portal members from canonical commercial identifiers.

### partners-extensions

**ERP profiles, notes, assignments, privacy and audit**

- **Database** packages/db/prisma/schema.prisma:739,3302,3314,1377 no universal customer/supplier extension maps, assignment history, tags, privacy grants or notes relationship on CRM identity. AuditEvent has actor/entity/event metadata; SupportContact notes/deletedAt and ProjectListPreference are separately scoped purposes.
- **Backend / API** apps/api/src/modules/crm/counterparties.ts:96,126,164 emits create/update/delete with identifiers/field names; apps/api/src/modules/crm/client-records.ts:122 emits contact import events. apps/api/src/modules/crm/routes.ts offers strict typed fields and CRM gate. Support privacy, OAuth consent, internal users/Work assignment and webmail are independent scopes. packages/module-contracts/src/catalog.ts lists Representatives as planned.
- **Frontend** apps/web/src/modules/crm/client-records.tsx does not display CRM notes/assignments/consents or contact timeline. Support notes/tags, profile/member administration, Audit UI and Sales forms are separate interfaces.
- **Tests** apps/api/tests/work-routes.integration.test.ts:270 covers customer document retention and role-scoped private approvals, not a CRM field revision/commercial assignment or consent workflow. No exact requirement coverage identified for absent CRM extensions.
- **Scope** Recommended framework uses AP05 typed definitions with scoped rights and audited field changes. Representative assignments require future role boundaries. Single-source ERP customer privacy lifecycle needs explicit retention, lawful purpose and retention of restricted commercial snapshots.
