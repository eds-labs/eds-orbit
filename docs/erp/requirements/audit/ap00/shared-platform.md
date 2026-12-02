# AP00 evidence — Shared capabilities and further modules

Source `b8697c3d`. This frozen review is part of the [AP00 gap analysis](../../gap-analysis.md). The [status JSON](../../implementation-status.json) owns current status. Shared profiles appear after the individual findings. A passing profile test applies only to the scoped property identified in a row.

## CMP

### CMP-001

**Hersteller mit vollständigen Kontaktdaten** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** InventoryArticle has no manufacturer partner/contact relationship. CRM ClientRecords contacts are company-scoped.
- **Remaining** Model a product-manufacturer role separately from brand and supplier and select required contact fields.
- **Persistence** `relation`.
- **Dependencies** [HER-001](inventory-catalog.md#her-001), [ARC-004](#arc-004)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-002

**Verantwortliche Person in der EU** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No responsible-party role binds an article to a named contact or jurisdiction.
- **Remaining** Define time-valid contact/jurisdiction, privacy and reuse of the minimal party model.
- **Persistence** `relation`.
- **Dependencies** [CMP-001](#cmp-001), [ARC-004](#arc-004)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-003

**Sicherheits- und Warnhinweise** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Article master only exposes name, SKU, unit and optional EAN and has no warning content.
- **Remaining** Add reportable/versioned warnings linked to the sellable identity and approval basis.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [CMP-005](#cmp-005), [CMP-014](#cmp-014)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-004

**Sicherheitshinweise je Sprache** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** There is no localized product warning relation in Inventory. CMS locale content is editorially owned.
- **Remaining** Add per-language safety content and explicit fallback/read validation for each output locale.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [CMP-003](#cmp-003), [CMP-014](#cmp-014)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-005

**Produktidentifikation** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Article UUID, SKU and optional text EAN identify the native record. AP00 passed leading-zero and versioned write coverage. SKU is nonunique at master scope.
- **Remaining** Approve the business product/variant and alternate identifier rules, including how compliance records identify the actual marketed product.
- **Persistence** `persisted_field`, `relation`, `external_mapping`.
- **Dependencies** [ART-001](inventory-catalog.md#art-001), [ART-003](inventory-catalog.md#art-003), [CMP-001](#cmp-001)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-006

**CE-Kennzeichnung (soweit relevant)** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The article schema has no applicability, marking or linked evidence for CE.
- **Remaining** Decide applicability conditions and provenance, and add typed values instead of an undifferentiated boolean.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [CMP-005](#cmp-005), [CMP-007](#cmp-007), [CMP-014](#cmp-014)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-007

**Konformitätserklärung** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Platform Files and CRM versions exist, without a product conformity declaration owner or article relation.
- **Remaining** Define versioned article documents, release rights, type, effective date and historical evidence.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [CMP-006](#cmp-006), [UX-014](#ux-014), [CMP-014](#cmp-014)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-008

**WEEE-Registrierungsdaten** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No scoped registration number or producer role exists in the Inventory article contract.
- **Remaining** Model applicable registration, issuer/jurisdiction and date plus validation at the correct organizational level.
- **Persistence** `relation`, `persisted_field`.
- **Dependencies** [CMP-001](#cmp-001), [CMP-005](#cmp-005), [CMP-014](#cmp-014)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-009

**Batterieinformationen** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Article and stock positions contain no battery classification or declared composition.
- **Remaining** Define typed battery attributes and boundaries with packaging/transport requirements.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [CMP-005](#cmp-005), [CMP-010](#cmp-010)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-010

**Gefahrgutdaten** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Logistics accepts carrier and parcel; there is no product dangerous-goods metadata exported to the shipment validator.
- **Remaining** Define product hazard classification, shipment derivation and operator confirmation.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [CMP-005](#cmp-005), [CMP-009](#cmp-009), logistics
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-011

**Energieeffizienzklasse** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No energy category, classification regime or valid scale lives on InventoryArticle.
- **Remaining** Design a typed classification with scheme/version and applicable scope, referencing media evidence if necessary.
- **Persistence** `persisted_field`, `configuration`, `relation`.
- **Dependencies** [CMP-005](#cmp-005), [CMP-014](#cmp-014)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-012

**Verkaufsbeschränkungen nach Ländern** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales/Inventory have no territorial eligibility policy on a sellable article or channel.
- **Remaining** Link geography, effective dates and rule evaluation to the authoritative sellable identity and ensure checkout and publish agree.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [CMP-005](#cmp-005), [CMP-014](#cmp-014), [EC-001](#ec-001)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-013

**Rückrufstatus** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** InventoryArticle has no lifecycle/recall state. Disabling a module is an access control.
- **Remaining** Design versioned recall, effective time and downstream handling for stock, sales references and publication.
- **Persistence** `persisted_field`, `historical_snapshot`, `process_ui`.
- **Dependencies** [CMP-005](#cmp-005), [ARC-010](#arc-010), [EC-007](#ec-007)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

### CMP-014

**Vollständigkeitsprüfung vor Veröffentlichung** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Article create/patch validates fixed native data. There is no product publish action or requirement completeness validator.
- **Remaining** Define scope-specific validation using the approved field/marking catalog before AP06 channel publication.
- **Persistence** `configuration`, `computed`, `process_ui`.
- **Dependencies** [CMP-003](#cmp-003), [CMP-006](#cmp-006), [CMP-007](#cmp-007), [CMP-012](#cmp-012), [EC-007](#ec-007), [CF-017](#cf-017)
- **Evidence profile** [Article identity and absent product compliance structures](#cross-compliance).

## PRO

### PRO-001

**Vertreternummer** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current CRM partners have UUID and CRM external key but no representative numbering contract.
- **Remaining** Define representative identifier lifecycle and project/organization uniqueness.
- **Persistence** `persisted_field`.
- **Dependencies** [PRO-003](#pro-003), [STD-013](#std-013)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-002

**Kontaktdaten** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CrmContact is tied to a CRM company. No identity marks it as the contact of a specific representative.
- **Remaining** Agree reusable party reference and representative communication fields without requiring a CRM license.
- **Persistence** `relation`.
- **Dependencies** [ARC-004](#arc-004), [PRO-001](#pro-001)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-003

**Interner oder externer Vertreter** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Project roles and CRM partner roles encode authorities but no internal/external representative classification.
- **Remaining** Define relationship type, login identity boundaries and onboarding/exit effects.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [PRO-001](#pro-001), [PRO-019](#pro-019)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-004

**Vertriebsgebiet** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No Representative–territory assignment exists in Sales, CRM or module registry.
- **Remaining** Define region master plus time-valid assignment and overlap policy.
- **Persistence** `relation`.
- **Dependencies** [STD-022](#std-022), [PRO-001](#pro-001)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-005

**Zugeordnete Kunden** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales orders pin a company through an offer. No company association names a representative.
- **Remaining** Add scoped effective-dated assignment with default, override and historical rules.
- **Persistence** `relation`.
- **Dependencies** [PRO-001](#pro-001), [PRO-020](#pro-020)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-006

**Standardprovisionssatz** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales line tax rates are persisted. No default commission rate exists.
- **Remaining** Persist versioned rate by representative with fixed units, currency basis and date validity.
- **Persistence** `configuration`, `historical_snapshot`.
- **Dependencies** [PRO-001](#pro-001), [PRO-020](#pro-020)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-007

**Provision je Artikel** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales lines can refer to stock IDs. Inventory article detail does not carry a representative rule.
- **Remaining** Place product-level rule in Representatives with an optional stable article reference contract.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [PRO-006](#pro-006), [PRO-020](#pro-020), [ART-001](inventory-catalog.md#art-001)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-008

**Provision je Warengruppe** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** InventoryCategory is a navigation classification. No merchandise-group commission override is registered.
- **Remaining** Define approved merchandise group, propagation and rate priority without coupling license to Inventory.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [STD-003](#std-003), [PRO-006](#pro-006), [PRO-020](#pro-020)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-009

**Provision je Kunde** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Shared partner projection has customer identity and accounting defaults without a representative commission override.
- **Remaining** Create scoped customer rule and document priority against representative/product/group rules.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [PRO-005](#pro-005), [PRO-006](#pro-006), [PRO-020](#pro-020)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-010

**Staffelprovision** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales accepts one unit price per line. Commission thresholds and settlement tiers are absent.
- **Remaining** Define amount/quantity/period tiers, effective validity and deterministic handling of boundaries.
- **Persistence** `configuration`, `relation`, `historical_snapshot`.
- **Dependencies** [PRO-006](#pro-006), [PRO-011](#pro-011), [PRO-020](#pro-020)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-011

**Umsatzbasierte Provision** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Issued Sales invoice captures line totals and tax, without deriving eligible representative revenue.
- **Remaining** Define net revenue basis, credits, FX and source events for once-only accrual.
- **Persistence** `computed`, `historical_snapshot`.
- **Dependencies** [PRO-006](#pro-006), [PRO-014](#pro-014), [PRO-020](#pro-020)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-012

**Rohertragsbasierte Provision** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Invoice snapshots include sales value. No commission accrual combines it with authoritative cost and landed margin.
- **Remaining** Decide cost source, adjustments, eligibility and reproducible margin-based rate snapshot.
- **Persistence** `computed`, `historical_snapshot`.
- **Dependencies** [PRO-011](#pro-011), [PRO-020](#pro-020), finance, inventory
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-013

**Provision erst nach Zahlungseingang** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinancePaymentAllocation and liveAllocations record invoice settlement; release of commission has no state transition.
- **Remaining** Base commission release on eligible allocated payments with partial, void and replay cases.
- **Persistence** `computed`, `historical_snapshot`, `process_ui`.
- **Dependencies** [PRO-011](#pro-011), [PRO-015](#pro-015), [PRO-020](#pro-020), finance
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-014

**Provisionsstorno bei Retouren** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance credit posting and Logistics returns exist. There is no compensating commission movement.
- **Remaining** Reference original accrual and decide reversal trigger, partial return and double-event deduplication.
- **Persistence** `computed`, `historical_snapshot`, `process_ui`.
- **Dependencies** [PRO-011](#pro-011), [PRO-013](#pro-013), [PRO-020](#pro-020), logistics, finance
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-015

**Monatliche Provisionsabrechnung** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance reports and annual exports aggregate ledger values with no representative payout batch.
- **Remaining** Define monthly statement closing, payout permissions and how later corrections roll into a new period.
- **Persistence** `computed`, `historical_snapshot`, `process_ui`.
- **Dependencies** [PRO-013](#pro-013), [PRO-014](#pro-014), [PRO-016](#pro-016)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-016

**Abrechnungshistorie** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales and Finance retain immutable commercial documents. No representative settlement history is recorded.
- **Remaining** Persist numbered append-only settlement versions tied to period, actor and accruals.
- **Persistence** `historical_snapshot`.
- **Dependencies** [PRO-015](#pro-015), [PRO-020](#pro-020)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-017

**Vertriebsziele** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Work goals and Sales documents do not establish representative sales targets.
- **Remaining** Define time and territory-scoped goals and permitted comparison metrics.
- **Persistence** `configuration`, `computed`, `process_ui`.
- **Dependencies** [PRO-001](#pro-001), [PRO-004](#pro-004), [PRO-018](#pro-018)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-018

**Vertreterstatistik** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance Reports can derive results from journal rows. No report groups by representative or commission state.
- **Remaining** Add representative-owned projection against assignment/accrual keys with distinct data scopes.
- **Persistence** `computed`, `projection`, `process_ui`.
- **Dependencies** [PRO-005](#pro-005), [PRO-015](#pro-015), [PRO-017](#pro-017)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-019

**Eigenes Vertreterportal** · AP07 · P3

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The external Customer Portal enforces per-company grants. It has no representative identity or entitlement.
- **Remaining** Design independent representative authorization and own-record views, covering revocation and isolation.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [PRO-003](#pro-003), [PRO-016](#pro-016), [ARC-003](#arc-003)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### PRO-020

**Historische Fixierung von Vertreter, Provisionssatz und Regel je Vorgang** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales/Finance snapshots preserve issuer, price/tax and source hashes but have no commission rule/agent provenance.
- **Remaining** Pin representative, rule revision, exact rate/basis and event identity before settlement.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [PRO-005](#pro-005), [PRO-006](#pro-006), [ARC-006](#arc-006)
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

## STD

### STD-001

**Kundengruppen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceCounterparty.roles classifies customer/supplier roles. Neither CRM company nor partner lookup exposes group-based segmentation.
- **Remaining** Define separate commercial group membership and use cases without granting access through labels.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [ARC-004](#arc-004), crm
- **Evidence profile** [Minimal partner identity and unchanged CRM boundaries](#cross-partners).

### STD-002

**Lieferantengruppen** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The supplier role exists on shared party identity, with no business supplier group persisted or searchable.
- **Remaining** Agree group semantics and its owning Procurement capability before wiring pricing and source selection.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [ARC-004](#arc-004), purchasing
- **Evidence profile** [Minimal partner identity and unchanged CRM boundaries](#cross-partners).

### STD-003

**Warengruppen** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory has scoped hierarchical category assignment. It has no separate merchandise-group identifier or rule/commission dimension.
- **Remaining** Decide whether a broadly assigned hierarchy satisfies part of merchandising, then define separate identity and product relations if needed.
- **Persistence** `relation`.
- **Dependencies** [KAT-001](inventory-catalog.md#kat-001), [PRO-008](#pro-008), inventory
- **Evidence profile** [Inventory workspace and shared UI primitives](#cross-inventory-ui).

### STD-004

**Mengeneinheiten** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Article and stock positions persist unit text under a scoped FK. Create validates the text and details show it. There is no shared coded unit master.
- **Remaining** Define canonical units and snapshotted base units and backfill existing free text before using unit references.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [STD-005](#std-005), [ART-001](inventory-catalog.md#art-001)
- **Evidence profile** [Inventory workspace and shared UI primitives](#cross-inventory-ui).

### STD-005

**Einheitenumrechnung** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory quantities are integers under the article's single unit, and no ratio/target unit exists in the source or position contracts.
- **Remaining** Define rational conversions, direction, precision and usage rules for purchasing, stock, price and document snapshots.
- **Persistence** `relation`, `configuration`, `computed`.
- **Dependencies** [STD-004](#std-004), [ARC-011](#arc-011)
- **Evidence profile** [Inventory workspace and shared UI primitives](#cross-inventory-ui).

### STD-006

**Zahlungsarten** · AP02 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance selects a payment account and extraction may suggest paymentMethod, without an ERP payment-method table or lookup CRUD.
- **Remaining** Define supported payment-method vocabulary and source module, keeping account references and processor codes separate.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [EC-017](#ec-017), finance
- **Evidence profile** [Finance currency, payment, calendar and cost master data](#cross-finance).

### STD-007

**Zahlungsbedingungen** · AP02 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `missing`.
- **Observed** Sales issue and Finance invoice paths retain assigned due dates. Due dates are explicitly entered, not resolved from a documented term.
- **Remaining** Define supported term rules, defaults/override order and store the accepted term or dates on the historical document.
- **Persistence** `configuration`, `historical_snapshot`.
- **Dependencies** [ARC-006](#arc-006), [STD-006](#std-006), finance, sales
- **Evidence profile** [Finance currency, payment, calendar and cost master data](#cross-finance).

### STD-008

**Mahnstufen** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance reads balances and incoming payment notices. The schema contains no level/order rules for a receivables dunning process.
- **Remaining** Define elapsed-day stages, permissions, dispatch/approval and history, using open items as the source.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [STD-007](#std-007), finance
- **Evidence profile** [Finance currency, payment, calendar and cost master data](#cross-finance).

### STD-009

**Steuerklassen** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Sales validates per-line tax basis points and retains them through typed line and invoice snapshots. It does not derive rates from article tax-class metadata.
- **Remaining** Approve a tax-class identity and effective rate selection policy independently of historic snapshot data. Cover override and effective date acceptance.
- **Persistence** `relation`, `configuration`, `historical_snapshot`.
- **Dependencies** [ARC-006](#arc-006), [ARC-011](#arc-011), inventory, sales, finance
- **Evidence profile** [Historical Sales documents and Inventory migration](#cross-snapshots).

### STD-010

**Währungen** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Finance project settings can manage allowed/base currencies and FX through the Finance UI. Sales validates its own accepted currency set.
- **Remaining** Decide a minimal currency-code capability for AP01 without Finance activation and avoid diverging validation or double configuration.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [ARC-002](#arc-002), [ARC-011](#arc-011), finance, sales
- **Evidence profile** [Finance currency, payment, calendar and cost master data](#cross-finance).

### STD-011

**Preislisten** · AP03 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales persists a submitted line amount and tax in offer/order/invoice. The registry does not define a sellable price-list master or resolver.
- **Remaining** Define authoritative price lists and precedence by effective dates, currency, customer and channel. Preserve historical snapshots.
- **Persistence** `relation`, `configuration`, `historical_snapshot`.
- **Dependencies** [EC-010](#ec-010), [ARC-006](#arc-006), sales
- **Evidence profile** [Historical Sales documents and Inventory migration](#cross-snapshots).

### STD-012

**Versandklassen** · AP04 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Logistics records carrier/service and parcel information. No reusable shipping class is exposed on Inventory article or the Sales/Logistics contract.
- **Remaining** Choose shipping class vocabulary and owner then bind it to supported shipping policies and channel methods.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [EC-016](#ec-016), inventory, logistics
- **Evidence profile** [Shipments and service selection](#cross-shipping-config).

### STD-013

**Nummernkreise** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** FinanceEntryCounter allocates locked year-specific journal numbers and Sales issueDelivery assigns a per-year invoice number. These are isolated rules.
- **Remaining** Define configurable scopes, prefixes, year resets and issuance atomicity per document without replacing historical identifiers.
- **Persistence** `persisted_field`, `configuration`, `historical_snapshot`.
- **Dependencies** [ARC-006](#arc-006), [PRO-001](#pro-001), finance, sales
- **Evidence profile** [Finance currency, payment, calendar and cost master data](#cross-finance).

### STD-014

**Kostenstellen** · AP07 · P2

- Database `implemented` · Backend / API `implemented` · Frontend `implemented` · Tests `verified`.
- **Observed** FinanceCostCenter has project-scoped code, optional compatible same-workspace project, archived state and version. Finance routes/settings handle validated edit/archive and allocations.
- **Remaining** Keep Finance authority and expose narrow references only for a documented owner need. Tests passed for same-workspace links and protection from referenced deletion.
- **Persistence** `relation`, `persisted_field`.
- **Dependencies** [ARC-010](#arc-010), finance
- **Evidence profile** [Finance currency, payment, calendar and cost master data](#cross-finance).

### STD-015

**Kostenträger** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceCostCenter measures cost center allocations and reporting. No independently maintained cost-object record or posting attribution exists.
- **Remaining** Define separate cost-object identity, period/lifecycle and allocation/ref semantics if required in addition to cost centers.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [STD-014](#std-014), finance
- **Evidence profile** [Finance currency, payment, calendar and cost master data](#cross-finance).

### STD-016

**Incoterms** · AP02 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales snapshots contain commercial fields but strict offer schema has no Incoterms attribute, current term group or structured place.
- **Remaining** Agree coded version/term and named place, then carry them as a historical commercial snapshot to purchasing/sales.
- **Persistence** `persisted_field`, `historical_snapshot`.
- **Dependencies** [ARC-006](#arc-006), purchasing, sales
- **Evidence profile** [Historical Sales documents and Inventory migration](#cross-snapshots).

### STD-017

**Retourengründe** · AP07 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** FinanceReturnCase stores a free-text reason. The Logistics return form accepts it and current integration proves origin linkage.
- **Remaining** Introduce an approved return reason taxonomy with archived options, optional note and historical interpretation if structured reporting is required.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [EC-020](#ec-020), logistics
- **Evidence profile** [Shared Inventory reservation and Sales reconciliation foundations](#cross-stock-order).

### STD-018

**Reklamationsgründe** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Logistics return reasons are free text. Separate Support taxonomy is ticket-owned and no Product complaint reason catalog is registered.
- **Remaining** Define a complaint-specific taxonomy and Service processing boundary distinct from a shipping return.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [STD-017](#std-017), service, logistics
- **Evidence profile** [Planned Service controls and native Logistics returns](#cross-service).

### STD-019

**Garantiearten** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The planned Service module has no owner model for warranty class, claim rules or warranty validity. Return receipt does not calculate warranty eligibility.
- **Remaining** Define warranty terms and effective dates under Service and preserve origin document and serial references.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [STD-018](#std-018), service
- **Evidence profile** [Planned Service controls and native Logistics returns](#cross-service).

### STD-020

**Dokumentenvorlagen** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales pdf.ts renders a fixed invoice payload; CRM stores exact uploaded versions. No editable/versioned ERP document-template master was found.
- **Remaining** Version authorized per-document template definitions and pin a template revision and field snapshot on issue.
- **Persistence** `configuration`, `historical_snapshot`, `process_ui`.
- **Dependencies** [CF-024](#cf-024), [ARC-006](#arc-006), sales, crm
- **Evidence profile** [Historical Sales documents and Inventory migration](#cross-snapshots).

### STD-021

**Textbausteine** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales invoice text is authored by renderer and entered per line. ERP modules provide no managed reusable snippets by locale or document.
- **Remaining** Define stable text-component keys and locale/approval policy, resolved when the historical document is issued.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [STD-020](#std-020), [ARC-006](#arc-006), sales
- **Evidence profile** [Historical Sales documents and Inventory migration](#cross-snapshots).

### STD-022

**Vertriebsgebiete** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No representative territory hierarchy, assignment or ordering is present in the planned module or CRM.
- **Remaining** Decide geographic/group definition, overlapping territories and time-bound assignments independent of project licenses.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [PRO-004](#pro-004), representatives, crm
- **Evidence profile** [Representatives and commissions boundary](#cross-representatives).

### STD-023

**Geschäftsjahre** · AP07 · P2

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Finance annual export and journal numbering use timestamp/calendar year and UI accepts a report period. No durable fiscal calendar/start/end/close master is exposed.
- **Remaining** Define fiscal year/period state, irreversible closing controls, and disable conflicting dates while preserving prior exports and counters.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [STD-013](#std-013), [ARC-011](#arc-011), finance
- **Evidence profile** [Finance currency, payment, calendar and cost master data](#cross-finance).

## EC

### EC-001

**Verkaufskanal: Shop, Marktplatz, Plattformkonto** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Connection holds generic provider grants without a commerce channel or shop/account role.
- **Remaining** Define project-scoped channel type, stable account identity and authorization across Orbit and Commerce Hub.
- **Persistence** `relation`, `configuration`.
- **Dependencies** commerce, [ARC-003](#arc-003)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-002

**Externe Produkt-ID** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory article UUIDs and SKU are internal identities and are not linked to any external product.
- **Remaining** Add channel/product identity mapping with a scoped uniqueness rule and a versioned lookup.
- **Persistence** `relation`, `external_mapping`.
- **Dependencies** [EC-001](#ec-001), [ART-001](inventory-catalog.md#art-001)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-003

**Externe Varianten-ID** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceStockItem.variant is legacy display text, with no associated external variant key.
- **Remaining** Establish the sellable variant identity and channel variant relation before publishing.
- **Persistence** `relation`, `external_mapping`.
- **Dependencies** [EC-001](#ec-001), [EC-002](#ec-002), inventory
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-004

**Externe Listing-ID** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales externalKey pins native order/offer idempotency and does not identify a listing.
- **Remaining** Map an external listing and its lifecycle independently of Orders and Products.
- **Persistence** `relation`, `external_mapping`.
- **Dependencies** [EC-001](#ec-001), [EC-002](#ec-002)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-005

**Externe SKU** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** InventoryArticle.sku is internal and has no corresponding channel-specific SKU alias.
- **Remaining** Version external SKU aliases per channel and handle duplicate or conflict cases.
- **Persistence** `relation`, `external_mapping`.
- **Dependencies** [EC-001](#ec-001), [ART-001](inventory-catalog.md#art-001)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-006

**ASIN / plattformspezifische Angebotsnummer** · AP06 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No marketplace offer number or ASIN is associated with an article or channel.
- **Remaining** Define provider-specific external identifiers and their scope, independent of GTIN.
- **Persistence** `relation`, `external_mapping`.
- **Dependencies** [EC-001](#ec-001), [EC-004](#ec-004), [EC-034](#ec-034)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-007

**Veröffentlichungsstatus (Entwurf, aktiv, veröffentlicht, Fehler)** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CMS has an editorial publication lifecycle and Inventory has no per-channel product publish state.
- **Remaining** Persist and expose the listing draft, active, published and error lifecycle with reconciliation.
- **Persistence** `configuration`, `persisted_field`, `process_ui`.
- **Dependencies** [EC-004](#ec-004), [EC-024](#ec-024)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-008

**Individuelle Texte je Kanal** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory has neither product channel text overrides nor a language-aware channel projection.
- **Remaining** Define per-channel/localized overrides with a fallback to the Inventory text owner.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [EC-001](#ec-001), [EC-002](#ec-002), inventory
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-009

**Individuelle Bilder je Kanal** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Files and editorial media exist independently of sellable article and listing media.
- **Remaining** Use stable authorized article media references and a per-channel ordered override.
- **Persistence** `relation`, `external_mapping`, `process_ui`.
- **Dependencies** [EC-002](#ec-002), [EC-007](#ec-007), inventory
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-010

**Individuelle Preise je Kanal** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales accepts explicit line prices, without a channel context or owned seller price table.
- **Remaining** Define channel price selection and override precedence, while preserving historical order prices.
- **Persistence** `configuration`, `relation`, `historical_snapshot`.
- **Dependencies** [EC-001](#ec-001), [STD-011](#std-011), sales
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-011

**Externe Kategoriezuordnung** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory category assignments model internal categories only.
- **Remaining** Create channel-scoped external taxonomy and deterministic category mapping before publish.
- **Persistence** `relation`, `external_mapping`.
- **Dependencies** [EC-001](#ec-001), [KAT-001](inventory-catalog.md#kat-001)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-012

**Mapping von Plattformattributen** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No article attribute has a commerce attribute-key or value mapping in the native API.
- **Remaining** Map Inventory attributes and option codes per provider with validation and version references.
- **Persistence** `configuration`, `relation`, `external_mapping`.
- **Dependencies** [EC-001](#ec-001), [EC-002](#ec-002), inventory
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-013

**Bestandspuffer je Kanal** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory stock sums onHand and reserved without a channel buffer input.
- **Remaining** Define non-negative channel buffer policy against owned Inventory availability and check allocations across channels.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [EC-001](#ec-001), [EC-014](#ec-014), inventory
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-014

**Veröffentlichbarer Bestand** · AP06 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory aggregates current available article units across authorized stock positions and displays them.
- **Remaining** Add channel eligibility, buffers, units and a contract for stale or degraded publication decisions.
- **Persistence** `computed`, `projection`.
- **Dependencies** [EC-013](#ec-013), [EC-015](#ec-015), inventory
- **Evidence profile** [Shared Inventory reservation and Sales reconciliation foundations](#cross-stock-order).

### EC-015

**Kanalübergreifende Bestandsreservierung** · AP06 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Native Sales allocates project-scoped Inventory units and prevents two competing orders reserving the last unit.
- **Remaining** Bring all authorized channel orders onto the same authoritative reservation command and scope. Cover cross-channel retries, release and capacity.
- **Persistence** `relation`, `computed`, `process_ui`.
- **Dependencies** [EC-001](#ec-001), [EC-018](#ec-018), [EC-031](#ec-031), sales, inventory
- **Evidence profile** [Shared Inventory reservation and Sales reconciliation foundations](#cross-stock-order).

### EC-016

**Versandart-Mapping** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Logistics records carrier/service and native shipment but no channel shipping-method translation.
- **Remaining** Define mapping from channel shipping key to authorized Logistics service with snapshot semantics.
- **Persistence** `relation`, `external_mapping`.
- **Dependencies** [EC-001](#ec-001), [STD-012](#std-012), logistics
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-017

**Zahlungsart-Mapping** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance records payments against accounts, with no channel payment normalization layer.
- **Remaining** Map channel payment keys to approved payment semantics, keeping external and internal identities.
- **Persistence** `relation`, `external_mapping`.
- **Dependencies** [EC-001](#ec-001), [STD-006](#std-006), finance
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-018

**Externe Bestellnummer** · AP06 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** A project-scoped Sales external key is persisted and the synthetic repeated order case reuses it.
- **Remaining** Distinguish provider order number from the native idempotency key and make uniqueness specific to channel/account.
- **Persistence** `relation`, `external_mapping`, `historical_snapshot`.
- **Dependencies** [EC-001](#ec-001), [EC-019](#ec-019), sales
- **Evidence profile** [Shared Inventory reservation and Sales reconciliation foundations](#cross-stock-order).

### EC-019

**Bestellimportstatus** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Native sales status tracks Order lifecycle, not whether an external message was received, transformed, accepted or rejected.
- **Remaining** Introduce a bounded import state machine with correlation, retry/error and viewing policies.
- **Persistence** `persisted_field`, `projection`, `process_ui`.
- **Dependencies** [EC-018](#ec-018), [EC-024](#ec-024), [EC-027](#ec-027)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-020

**Externe Retourennummer** · AP06 · P2

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** FinanceReturnCase.externalKey identifies a native origin-linked return, scoped to the project.
- **Remaining** Persist external return number together with its channel and native return relationship.
- **Persistence** `relation`, `external_mapping`.
- **Dependencies** [EC-001](#ec-001), [EC-018](#ec-018), logistics
- **Evidence profile** [Shared Inventory reservation and Sales reconciliation foundations](#cross-stock-order).

### EC-021

**Externer Retourenstatus** · AP06 · P2

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** FinanceReturnCase exposes native requested/received state with origin linkage.
- **Remaining** Keep raw external status and a versioned mapping to the Logistics lifecycle.
- **Persistence** `external_mapping`, `historical_snapshot`.
- **Dependencies** [EC-020](#ec-020), logistics
- **Evidence profile** [Shared Inventory reservation and Sales reconciliation foundations](#cross-stock-order).

### EC-022

**Verkaufsprovisionen / Marktplatzgebühren** · AP06 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales and Finance persist gross/net, taxes and payment facts. Marketplace fees are absent from these terms.
- **Remaining** Define source fees, refund corrections and accounting handoff without applying representative commission rules.
- **Persistence** `external_mapping`, `historical_snapshot`.
- **Dependencies** [EC-001](#ec-001), [EC-018](#ec-018), finance
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-023

**Letzter Abgleich** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Existing update and tracking times are native record facts without a channel synchronization watermark.
- **Remaining** Track last successful/attempted reconciliation by channel/data domain and expose an operator snapshot.
- **Persistence** `persisted_field`, `projection`.
- **Dependencies** [EC-001](#ec-001), [EC-025](#ec-025)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-024

**Synchronisationsfehler** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Carrier booking has its own lifecycle and generic jobs can fail. The Commerce registry does not own failure records.
- **Remaining** Store typed retryable/permanent channel errors and expose a redacted repair and retry surface.
- **Persistence** `persisted_field`, `projection`, `process_ui`.
- **Dependencies** [EC-019](#ec-019), [EC-023](#ec-023), [EC-027](#ec-027)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-025

**Versionsstand der synchronisierten Daten** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory optimistic versions and historical Sales revisions are local source versions.
- **Remaining** Track synchronized source and target versions separately to reject stale replay.
- **Persistence** `persisted_field`, `projection`, `historical_snapshot`.
- **Dependencies** [EC-002](#ec-002), [EC-023](#ec-023), [EC-027](#ec-027)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-026

**Führende Datenquelle je Datenbereich** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `not_applicable` · Tests `missing`.
- **Observed** Module boundaries name canonical Inventory, Sales and Logistics objects. There is no per-channel data authority policy.
- **Remaining** Agree field-by-field source ownership and reconciliation direction. A separate end-user screen is not required for this policy itself.
- **Persistence** `configuration`.
- **Dependencies** [EC-002](#ec-002), [EC-025](#ec-025), [ARC-002](#arc-002)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-027

**Wiederholungsversuche und Konfliktauflösung** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Native idempotency exists for Sales, Inventory and Logistics commands without marketplace inbox/outbox, retry or conflict review.
- **Remaining** Define queue deduplication, delayed backoff, permanent conflict handling and manual resolution ownership.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [EC-019](#ec-019), [EC-024](#ec-024), [EC-025](#ec-025), [EC-032](#ec-032)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-028

**Eigene versionierte Orbit API** · AP06 · P1

- Database `partial` · Backend / API `partial` · Frontend `not_applicable` · Tests `missing`.
- **Observed** Platform has API v1 authentication, keys and an owner/module scope gate with no published Commerce routes.
- **Remaining** Publish versioned Products, Availability, Reservation, Orders and callbacks, plus compatibility/retry tests. The API itself is a machine surface.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [ARC-003](#arc-003), [EC-015](#ec-015), [EC-018](#ec-018)
- **Evidence profile** [Existing versioned API foundation](#cross-commerce-api).

### EC-029

**Unabhängig betreibbarer Commerce Connector** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Orbit's registries contain a planned commerce key without a separate registered connector runtime. EOP #37 explicitly deferred adapters.
- **Remaining** Define separately operated Connector state, secret ownership, migrations and reconciliation contract.
- **Persistence** `configuration`, `projection`, `process_ui`.
- **Dependencies** [EC-028](#ec-028), [EC-030](#ec-030), [EC-031](#ec-031)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-030

**Persistenter Bestandscache bei ERP-Ausfall** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceStockItem is Orbit's durable stock source within its database, without a connector's last-confirmed cache.
- **Remaining** Persist per-channel cached availability, freshness and conservative offline selling limits in connector ownership.
- **Persistence** `projection`, `configuration`.
- **Dependencies** [EC-014](#ec-014), [EC-029](#ec-029)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-031

**Lokale Reservierungen und Auftragswarteschlange** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Native reservations are checked inside the Orbit project transaction. There is no connector-owned reservation queue.
- **Remaining** Define local durable intents, deadlines, idempotency, fallback capacity and explicit reconciliation ownership.
- **Persistence** `relation`, `projection`, `process_ui`.
- **Dependencies** [EC-015](#ec-015), [EC-029](#ec-029), [EC-030](#ec-030), [EC-032](#ec-032)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-032

**Abgleich nach Wiederverbindung ohne Doppelbuchung** · AP06 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `partial`.
- **Observed** An identical synthetic input returns one native Sales order and reservation with persisted identities. There is no reconnecting commerce transport.
- **Remaining** Test a disconnected queue, server commit with lost response, replay after reconnect and consistent channel/Orbit acknowledgments.
- **Persistence** `projection`, `process_ui`.
- **Dependencies** [EC-027](#ec-027), [EC-028](#ec-028), [EC-031](#ec-031)
- **Evidence profile** [Shared Inventory reservation and Sales reconciliation foundations](#cross-stock-order).

### EC-033

**Plattformadapter Shopware** · AP06 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No Shopware provider or ERP adapter is registered in the inspected Orbit runtime.
- **Remaining** Deliver sandbox adapter only after versioned API, channel mapping and credentials/retry policy.
- **Persistence** `configuration`, `external_mapping`, `process_ui`.
- **Dependencies** [EC-001](#ec-001), [EC-028](#ec-028), [EC-029](#ec-029)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-034

**Plattformadapter Amazon** · AP06 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Amazon appears in object storage code, without an Amazon marketplace listing or order adapter.
- **Remaining** Implement scoped Amazon channel auth, ASIN/listing handling, order/return map and controlled sandbox tests.
- **Persistence** `configuration`, `external_mapping`, `process_ui`.
- **Dependencies** [EC-006](#ec-006), [EC-028](#ec-028), [EC-029](#ec-029)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-035

**Plattformadapter eBay** · AP06 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No eBay capability, channel registration or platform replay suite is present.
- **Remaining** Implement scoped eBay channel auth, listing/order/return map and synthetic conflict coverage.
- **Persistence** `configuration`, `external_mapping`, `process_ui`.
- **Dependencies** [EC-001](#ec-001), [EC-028](#ec-028), [EC-029](#ec-029)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

### EC-036

**Plattformadapter Shopify** · AP06 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No Shopify capability, channel registration or platform replay suite is present.
- **Remaining** Implement scoped Shopify credentials/webhooks and product/order/return map with synthetic retries.
- **Persistence** `configuration`, `external_mapping`, `process_ui`.
- **Dependencies** [EC-001](#ec-001), [EC-028](#ec-028), [EC-029](#ec-029)
- **Evidence profile** [Unregistered Commerce Hub boundary](#cross-commerce).

## CF

### CF-001

**Zentrale wiederverwendbare Felddefinition je Entität** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory and CRM own fixed schemas; the CMS types/registry only validates editorial content.
- **Remaining** Adopt one versioned ERP field-definition contract with owner-registered entity kinds, limits and stable keys.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [ARC-002](#arc-002), [ARC-008](#arc-008)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-002

**Feldtyp: Text** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Article name is a validated built-in string, without user-defined text metadata.
- **Remaining** Provide bounded text field values associated with field definition and owner record.
- **Persistence** `persisted_field`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-017](#cf-017)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-003

**Feldtyp: Mehrzeiliger Text** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** InventoryArticle exposes no arbitrary multiline text type. CMS rich body belongs to a different content domain.
- **Remaining** Agree bounded plain multiline value and rendering/spacing semantics before offering it in ERP forms.
- **Persistence** `persisted_field`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-017](#cf-017), [CF-018](#cf-018)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-004

**Feldtyp: Ganzzahl** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** FinanceStockItem integer quantities are built-in typed facts without configurable integer fields.
- **Remaining** Add discrete min/max and no-loss import validation to the ERP field contract.
- **Persistence** `persisted_field`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-017](#cf-017)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-005

**Feldtyp: Dezimalzahl** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Known Finance quantities and FX rates use Decimal, with no user-defined precision or scale metadata.
- **Remaining** Use exact decimals and define per-field precision/scale and display rounding.
- **Persistence** `persisted_field`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-017](#cf-017), [ARC-011](#arc-011)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-006

**Feldtyp: Währung** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Finance money is typed by currency but there is no configurable amount/currency pair on an ERP record.
- **Remaining** Reuse exact Finance money arithmetic through a narrow contract, with currency binding on each value.
- **Persistence** `persisted_field`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-005](#cf-005), [STD-010](#std-010), [ARC-011](#arc-011)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-007

**Feldtyp: Ja/Nein** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** ProjectModule enabled flags control platform state. They are not values tied to a configurable boolean field.
- **Remaining** Provide a typed nullable/required boolean and define empty versus false in filter/import/API.
- **Persistence** `persisted_field`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-017](#cf-017), [CF-021](#cf-021)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-008

**Feldtyp: Datum** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Dates exist on business documents, without a configurable date-only field type.
- **Remaining** Define date-only wire format and reject timezone/time portions at writes and imports.
- **Persistence** `persisted_field`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-017](#cf-017)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-009

**Feldtyp: Datum und Uhrzeit** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Audit and version timestamps are system-owned datetime facts without an ERP configurable datetime value.
- **Remaining** Define timezone convention and date/time presentation across entry, API, filters and exports.
- **Persistence** `persisted_field`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-008](#cf-008), [CF-017](#cf-017)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-010

**Feldtyp: Einfachauswahl** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Built-in enumerations are statically validated. No project-managed ERP option list or value key is stored.
- **Remaining** Preserve stable option identities, active/archived state and selection validation.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-017](#cf-017), [CF-018](#cf-018)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-011

**Feldtyp: Mehrfachauswahl** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory category assignments are a dedicated many-to-many relation, without a reusable configurable choice value.
- **Remaining** Store option relations with unique membership, cardinality and archive validation.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [CF-010](#cf-010), [CF-017](#cf-017), [CF-021](#cf-021)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-012

**Feldtyp: URL** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Known domain URL inputs do not expose a configurable ERP URL type.
- **Remaining** Define allowed URI schemes/canonical form and safe rendering rather than using untrusted links as actions.
- **Persistence** `persisted_field`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-017](#cf-017)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-013

**Feldtyp: Datei** · AP05 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Platform files and CRM document release are scoped file capabilities. No custom ERP field has an authorized file reference.
- **Remaining** Use the existing File capability with owner-scoped references, attachment lifecycle and permission checks.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-019](#cf-019), [UX-014](#ux-014)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-014

**Feldtyp: Referenz auf andere Datensätze** · AP05 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory's article/category relation and CRM party reference projections are typed project relationships. Custom entity references have no owner resolver.
- **Remaining** Register allowed target types and preserve tenant and object authorization across stored references.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-013](#cf-013), [ARC-009](#arc-009)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-015

**Berechnetes Feld** · AP05 · P3

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Available stock is a fixed Inventory calculation without a configurable computed field or expression policy.
- **Remaining** Define controlled formula/reference behavior, cycle detection and authorized input projection before choosing persistence or cache.
- **Persistence** `computed`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-014](#cf-014), [ARC-011](#arc-011)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-016

**Anwendungsbereiche / Entitätszuordnung** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Each module declares entities and tables but has no configuration mapping field definitions to entity kinds.
- **Remaining** Support explicit owner-approved scopes, API entity IDs and version lifecycles per field target.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [ARC-002](#arc-002)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-017

**Pflichtfeld und Validierungsregeln** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory article-schemas.ts validates hard-coded values. No runtime ERP definition can attach requiredness or validation rules.
- **Remaining** Apply one domain-side validator to native UI, API and import, and handle incompatibility when rules tighten.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-016](#cf-016), [ARC-013](#arc-013)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-018

**Anzeige und Reihenfolge in Detailmasken** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** ArticleMasterFields and ArticleSections use authored groups; personal column settings do not control entity field positions.
- **Remaining** Persist ordered detail layout metadata, ensure safe fallback and display authorized fields only.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-016](#cf-016), [CF-019](#cf-019), [UX-006](#ux-006)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-019

**Rollen- und feldbezogene Bearbeitungsrechte** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Module role gates enabled business writes; configurable fields have no separate view/edit authorization policy.
- **Remaining** Model owner/role/object access, enforce read redaction and write authorization, including bulk and API paths.
- **Persistence** `configuration`, `relation`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [ARC-005](#arc-005), [UX-015](#ux-015)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-020

**Nutzung in konfigurierbaren Listen** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** ConfigurableTable supports registered base columns; Inventory's list allowlist has no ERP custom field projection or dynamic columns.
- **Remaining** Add authorized query projections and typed sorting before exposing a column definition.
- **Persistence** `configuration`, `projection`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-019](#cf-019), [UX-001](#ux-001)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-021

**Nutzung in Filtern** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory filters SKU/name/EAN and static category/location without a typed custom-field query predicate.
- **Remaining** Define authorized operators, search limits/indexes and missing/null semantics by field type.
- **Persistence** `configuration`, `projection`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-019](#cf-019), [CF-020](#cf-020), [UX-003](#ux-003)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-022

**Nutzung in Importen und Exporten** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CRM imports a contact schema and Finance exports own CSV; neither resolves custom ERP keys or schema versions.
- **Remaining** Map stable keys and types in imports/exports with preview, validation and permitted fields only.
- **Persistence** `configuration`, `external_mapping`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-019](#cf-019), [UX-010](#ux-010)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-023

**Nutzung über APIs** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory and ERP module routes reserve strict shapes for standard fields. No custom ERP write or read contract exists.
- **Remaining** Extend an owner-scoped versioned API payload with typed schema and forbidden-field denial.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-019](#cf-019), [ARC-013](#arc-013)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

### CF-024

**Nutzung in Dokumentenvorlagen** · AP05 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales pdf.ts renders a fixed invoice payload. It cannot resolve typed configurable ERP fields into safely versioned templates.
- **Remaining** Define field placeholders and snapshot binding only after template ownership and read permissions are approved.
- **Persistence** `configuration`, `historical_snapshot`, `process_ui`.
- **Dependencies** [CF-001](#cf-001), [CF-019](#cf-019), [STD-020](#std-020), [ARC-006](#arc-006)
- **Evidence profile** [ERP configurable-field boundary and adjacent CMS implementation](#cross-fields).

## UX

### UX-001

**Individuell konfigurierbare Tabellenspalten** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory ConfigurableTable reads per-user/project allowed columns and exposes optional EAN. The API persists approved visibility.
- **Remaining** Extend the proven list contract to other ERP list owners and define per-type column permissions for future fields.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [CF-020](#cf-020), [ARC-005](#arc-005)
- **Evidence profile** [Inventory workspace and shared UI primitives](#cross-inventory-ui).

### UX-002

**Spaltenbreite und Reihenfolge speichern** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** ProjectListPreference stores ordered columns with bounded width for inventory.articles. The API test validated write/read-back, isolation and reset.
- **Remaining** Provide the same typed provider for other record lists and cover ordering/width with their own entity contracts.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [UX-001](#ux-001)
- **Evidence profile** [Inventory workspace and shared UI primitives](#cross-inventory-ui).

### UX-003

**Gespeicherte Filter und Ansichten je Benutzer** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory persists a personal layout and sort. Search, category/location and page are remembered only in article-navigation.ts tab memory.
- **Remaining** Persist explicit named filters/views per user/list with safe schema evolution and independent sharing decisions.
- **Persistence** `configuration`, `projection`, `process_ui`.
- **Dependencies** [UX-001](#ux-001), [CF-021](#cf-021)
- **Evidence profile** [Inventory workspace and shared UI primitives](#cross-inventory-ui).

### UX-004

**Kategorie- oder Gruppenbaum links neben der Sidebar** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory CategoryNavigation sits in RecordWorkspace immediately right of the global sidebar. It uses authorized category IDs, counts and independent location filter.
- **Remaining** Reconcile approved navigation and group relations in CRM/Sales/Logistics where those records need a tree.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [KAT-001](inventory-catalog.md#kat-001), [UX-006](#ux-006)
- **Evidence profile** [Inventory workspace and shared UI primitives](#cross-inventory-ui).

### UX-005

**Schnellansicht mit Tabs unterhalb der Liste** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory mounts RecordTabs inside the lower resizable pane. Master-data and categories share a versioned save with the full article.
- **Remaining** Use the primitive in other ERP lists with their own categories of data, write paths and error handling.
- **Persistence** `process_ui`.
- **Dependencies** [UX-006](#ux-006), [UX-018](#ux-018), [UX-019](#ux-019)
- **Evidence profile** [Inventory workspace and shared UI primitives](#cross-inventory-ui).

### UX-006

**Detailansicht mit linkem Navigationsbaum** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** The Inventory detail deep link uses ArticleSections in the context slot. The full view shares the quick form/draft and returns to list context.
- **Remaining** Finish domain sections as their owner APIs land and roll the navigation/edit data pattern out to intended record types.
- **Persistence** `process_ui`.
- **Dependencies** [UX-004](#ux-004), [UX-005](#ux-005), [CF-018](#cf-018)
- **Evidence profile** [Inventory workspace and shared UI primitives](#cross-inventory-ui).

### UX-007

**Direkte Bearbeitung in Tabellen** · AP05 · P2

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `missing`.
- **Observed** Cells display values and select a row; only quick/full forms call the existing versioned patch.
- **Remaining** Implement edit-in-cell with an explicit field allowlist, role checks and conflict handling. Existing records supply values, so the interaction itself needs no dedicated persistence.
- **Persistence** `process_ui`.
- **Dependencies** [UX-001](#ux-001), [ARC-005](#arc-005)
- **Evidence profile** [Native article update versus catalog-wide edit workflows](#cross-inventory-workflow).

### UX-008

**Massenbearbeitung mehrerer Datensätze** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Native lists select one article or CRM row; individual PATCH operations and CRM contact import are separate from bulk update.
- **Remaining** Define selected/filtered scope, preview, permission per target, concurrency and partial failure handling before a bulk write.
- **Persistence** `process_ui`.
- **Dependencies** [UX-007](#ux-007), [UX-015](#ux-015), [ARC-013](#arc-013)
- **Evidence profile** [Native article update versus catalog-wide edit workflows](#cross-inventory-workflow).

### UX-009

**Datensätze duplizieren** · AP05 · P1

- Database `partial` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** SetupDialogs creates a blank new article. No action derives a copy from a selected article and previews which relationships carry over.
- **Remaining** Define copyable fields and relationship reuse for new IDs. A dedicated copy record is unnecessary if only validated create and scoped audit are needed.
- **Persistence** `process_ui`.
- **Dependencies** [ART-001](inventory-catalog.md#art-001), [UX-015](#ux-015)
- **Evidence profile** [Native article update versus catalog-wide edit workflows](#cross-inventory-workflow).

### UX-010

**CSV- und Excel-Import / Export** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** CRM validates a contact CSV preview and confirmation while Finance offers its own CSV exports. The Inventory UI provides neither a product file upload nor an XLSX exchange surface.
- **Remaining** Add ERP owner-scoped import/export schemas with validation and preview. Preserve formula-like text safely, immutable source IDs and explicit overwrite behavior.
- **Persistence** `external_mapping`, `historical_snapshot`, `process_ui`.
- **Dependencies** [CF-022](#cf-022), [ARC-005](#arc-005), [ARC-013](#arc-013)
- **Evidence profile** [Adjacent CRM, Finance, search and assistant UI](#cross-generic-ux).

### UX-011

**Globale Suche über mehrere Felder** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory search queries SKU, name and EAN with authorized category/location conditions. Settings searches navigation labels.
- **Remaining** Define an authorized cross-record search projection or federation strategy, including field scope and relevance.
- **Persistence** `projection`, `process_ui`.
- **Dependencies** [ART-001](inventory-catalog.md#art-001), [CF-021](#cf-021), [ARC-005](#arc-005)
- **Evidence profile** [Adjacent CRM, Finance, search and assistant UI](#cross-generic-ux).

### UX-012

**Farbliche Kennzeichnungen und Tags** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory displays categories and values with no separate color/tag authoring or assignment semantics. Standard UI badges do not define a tag master.
- **Remaining** Separate tags from categories and merchandising groups, then define label/color/a11y behavior and filter indexes.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [KAT-001](inventory-catalog.md#kat-001), [STD-003](#std-003), [CF-011](#cf-011)
- **Evidence profile** [Native article update versus catalog-wide edit workflows](#cross-inventory-workflow).

### UX-013

**Änderungshistorie mit Benutzer und Zeitpunkt** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `missing`.
- **Observed** AuditEvent stores actor and time for article/category changed events. Article details expose save conflict/version but no per-record readable change timeline.
- **Remaining** Define audit projection and old/new visibility by role with retention policy. Exercise edit-to-history behavior in a dedicated test.
- **Persistence** `historical_snapshot`, `process_ui`.
- **Dependencies** [ARC-012](#arc-012), [UX-015](#ux-015)
- **Evidence profile** [Actor-bound permissions and change evidence](#cross-audit-and-access).

### UX-014

**Verknüpfte Dokumente direkt öffnen** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** CRM links and opens exact released versions, with customer-shipping tests covering release and revocation.
- **Remaining** Add Inventory article-document links with owner permissions and safe release/download, then expose them in the appropriate detail sections.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [CMP-007](#cmp-007), [CF-013](#cf-013), [ARC-005](#arc-005)
- **Evidence profile** [Adjacent CRM, Finance, search and assistant UI](#cross-generic-ux).

### UX-015

**Rollen- und feldbezogene Berechtigungen** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory and shared module roles enforce viewer/editor differences, and portal protected objects use separate grants. No generic field access checks run on article actions.
- **Remaining** Define field policies as part of the server owner contract and validate listing, patches, exports and browser redaction.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [ARC-005](#arc-005), [CF-019](#cf-019)
- **Evidence profile** [Actor-bound permissions and change evidence](#cross-audit-and-access).

### UX-016

**Archivieren statt Löschen referenzierter Stammdaten** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Finance cost center archive preserves references and CRM rejects protected deletes. Inventory provides no archived article state.
- **Remaining** Add non-destructive domain archival with read compatibility for prior order/stock links, and decide archived search/default behavior.
- **Persistence** `historical_snapshot`, `relation`, `process_ui`.
- **Dependencies** [ARC-010](#arc-010), [CMP-013](#cmp-013)
- **Evidence profile** [Actor-bound permissions and change evidence](#cross-audit-and-access).

### UX-017

**Kontextbezogene KI-Assistenz** · AP05 · P2

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `missing`.
- **Observed** Finance contributes module-gated financial assistant queries and generic platform context exists. Inventory contributes routes without article-aware tools.
- **Remaining** Define read-only ERP record context with server authorization and explicit limits. Future changes require separate business approvals.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [UX-015](#ux-015), [ARC-003](#arc-003)
- **Evidence profile** [Adjacent CRM, Finance, search and assistant UI](#cross-generic-ux).

### UX-018

**Schnellansicht Artikel: Bestände und Lagerbewegungen** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Existing ArticleDetails exposes stock quantities and booking outcome scoped by original article and position. Movement history is persisted as FinanceStockMovement.
- **Remaining** Add an authorized read-only movement history query and position/period filtering in article quick view, distinct from booking reconciliation.
- **Persistence** `projection`, `process_ui`.
- **Dependencies** [UX-005](#ux-005), inventory
- **Evidence profile** [Shared Inventory reservation and Sales reconciliation foundations](#cross-stock-order).

### UX-019

**Schnellansicht Artikel: Preise, Lieferanten, Merkmale und Dokumente** · AP05 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Quick tabs cover overview, master, stock, booking and categories. They have no prices, suppliers, attributes or documents.
- **Remaining** Expose owner-provided read/edit projections only when each data contract and grant is available.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [UX-005](#ux-005), [STD-011](#std-011), [CMP-007](#cmp-007), inventory, purchasing
- **Evidence profile** [Inventory workspace and shared UI primitives](#cross-inventory-ui).

### UX-020

**Schnellansicht Kunden: Aufträge, Rechnungen, Angebote** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `missing`.
- **Observed** Sales offers reference a CRM company and project-scoped offers/orders/invoices are available in Sales. ClientRecords has no combined quick panel.
- **Remaining** Add permitted CRM reference projection over Sales, with independent module gate and no source table duplication.
- **Persistence** `relation`, `projection`, `process_ui`.
- **Dependencies** [ARC-004](#arc-004), [UX-005](#ux-005), sales, crm
- **Evidence profile** [Adjacent CRM, Finance, search and assistant UI](#cross-generic-ux).

### UX-021

**Schnellansicht Kunden: Kontakte, Konditionen, Service, Notizen** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** ClientRecords already shows contacts and linked documents. Konditionen, service work and generalized notes are not integrated in a quick view.
- **Remaining** Implement a visible contribution contract for each owner, with sensible unavailable and readonly states.
- **Persistence** `relation`, `projection`, `process_ui`.
- **Dependencies** [ARC-004](#arc-004), [UX-005](#ux-005), crm, service
- **Evidence profile** [Adjacent CRM, Finance, search and assistant UI](#cross-generic-ux).

### UX-022

**Modulabhängige Sichtbarkeit der Detailbereiche** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Effective module/role flags control sidebar availability and Inventory actions. Inventory full detail lists implemented native sections.
- **Remaining** Gate future cross-module sections individually by activation, current membership and object rights, and prove disabled-state omission.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [ARC-003](#arc-003), [ARC-005](#arc-005), [ARC-014](#arc-014)
- **Evidence profile** [Tenant, entitlement, module and route contracts](#cross-architecture).

## ARC

### ARC-001

**Mandantentrennung in Datenbank, API und Hintergrundjobs** · AP05 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `not_applicable` · Tests `partial`.
- **Observed** Scoped DB transactions, composite ownership and server role/module checks are present. Worker dispatch takes project scope and checks registered owner. Sales verifies tenant and workspace isolation for its new tables.
- **Remaining** Retain FORCE RLS and nullable/new-table coverage when extending ERP. The browser does not enforce DB/API/job isolation. RLS and route isolation passed, and the worker batch checks dispatch with a missing resource. It does not exercise every ERP worker scenario across tenants.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [ARC-003](#arc-003), [ARC-005](#arc-005), [ARC-009](#arc-009)
- **Evidence profile** [Tenant, entitlement, module and route contracts](#cross-architecture).

### ARC-002

**Modulgrenzen und klare fachliche Datenhoheit** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** The current registry explicitly owns Inventory, CRM, Sales, Logistics and Finance tables/routes. Boundary rules and existing contract integrations have tests.
- **Remaining** Approve missing ownership decisions for Purchasing/WMS/Production/BI and shared master-data policy. Commerce and Representatives are planned keys.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [ARC-003](#arc-003), [ARC-004](#arc-004), [ARC-008](#arc-008)
- **Evidence profile** [Tenant, entitlement, module and route contracts](#cross-architecture).

### ARC-003

**Modullizenzen serverseitig durchsetzen, UI allein genügt nicht** · AP05 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `implemented` · Tests `verified`.
- **Observed** Module enforcement checks entitlement and current scope independently of presentation. AP00 passed explicit dependency, unknown module and disabled legacy Sales path tests.
- **Remaining** Any new ERP endpoint, worker or connector must use its registered owner and entitlement. AP00 checked existing contracts and a synthetic local environment.
- **Persistence** `configuration`.
- **Dependencies** [ARC-001](#arc-001), [ARC-014](#arc-014)
- **Evidence profile** [Tenant, entitlement, module and route contracts](#cross-architecture).

### ARC-004

**Minimale Kunden- und Lieferantenstammdaten ohne volle CRM-Lizenz** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Sales/Finance retain bounded shared counterparty use without full CRM management. CRM full write and Finance's narrow identity creation are separated.
- **Remaining** Specify minimum standalone supplier/master address functions for Purchasing and Inventory without adding a full CRM activation requirement.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [STD-001](#std-001), [STD-002](#std-002), [ARC-002](#arc-002)
- **Evidence profile** [Minimal partner identity and unchanged CRM boundaries](#cross-partners).

### ARC-005

**Berechtigungen auf Entitäts- und Feldebene** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Module, role, project and released-object access is supported. Inventory fields are allowed by authored schema with no distinct field rights by role.
- **Remaining** Define server-readable and editable field ACLs for future standard and configurable fields and prove no disclosure through lists or exports.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [CF-019](#cf-019), [UX-015](#ux-015), [ARC-003](#arc-003)
- **Evidence profile** [Actor-bound permissions and change evidence](#cross-audit-and-access).

### ARC-006

**Historische Belegdaten als unveränderliche Snapshots** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Sales offer/invoice/delivery snapshots keep issued facts and prevent mutation through the scoped grant model; Finance retries use immutable provenance.
- **Remaining** Trace all future price, address, tax and commissions into native document snapshots with documented exact source/version and corrections semantics.
- **Persistence** `historical_snapshot`.
- **Dependencies** [PRO-020](#pro-020), [ARC-011](#arc-011), [STD-009](#std-009)
- **Evidence profile** [Historical Sales documents and Inventory migration](#cross-snapshots).

### ARC-007

**Migration bestehender Daten ohne Datenverlust** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** The retained Inventory migration creates one article ID per historical stock row and keeps Sales/Logistics references including duplicate-SKU production-like fixtures. Code keeps previous legacy stock routes.
- **Remaining** Perform an AP01 duplicate/merge reconciliation and validate foreign key, constraints and access before positive locking changes. Future migration paths are unverified.
- **Persistence** `relation`, `historical_snapshot`, `process_ui`.
- **Dependencies** [ARC-009](#arc-009), [ARC-010](#arc-010), [ART-001](inventory-catalog.md#art-001)
- **Evidence profile** [Historical Sales documents and Inventory migration](#cross-snapshots).

### ARC-008

**Relationale Strukturen statt unstrukturierter Einzelspalten** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory article/category/stock and CRM company/contact use explicit scoped relations. Approved display metadata and historical snapshots include JSON for their specific purposes.
- **Remaining** Keep configurable options, target entity references and purchase/channel mappings relational where integrity and query semantics require it.
- **Persistence** `relation`.
- **Dependencies** [CF-001](#cf-001), [CF-014](#cf-014), [ARC-009](#arc-009)
- **Evidence profile** [Tenant, entitlement, module and route contracts](#cross-architecture).

### ARC-009

**Mandantenbezogene eindeutige Schlüssel, Referenzen und Indizes** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Project, workspace and record keys exist across scoped migrations and Inventory. Stock SKU uniqueness is per project and location; InventoryArticle UUID is unique but master SKU has a nonunique lookup index.
- **Remaining** Approve SKU normalization and uniqueness scope, then handle existing duplicates without merging merely by text. Preserve primary IDs and historical references.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [ART-001](inventory-catalog.md#art-001), [CMP-005](#cmp-005), [ARC-007](#arc-007)
- **Evidence profile** [Tenant, entitlement, module and route contracts](#cross-architecture).

### ARC-010

**Berechtigte Archivierung und referenzielle Integrität** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Finance archives cost centers and protects references, and CRM rejects deletions of referenced counterparties. InventoryArticle lacks archivedAt and no archive action exists.
- **Remaining** Define archival transition and role, visibility of archived references, UI warning and rollback without deleting historical document links.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [UX-016](#ux-016), [CMP-013](#cmp-013), [ARC-005](#arc-005)
- **Evidence profile** [Actor-bound permissions and change evidence](#cross-audit-and-access).

### ARC-011

**Währungs- und mengenbezogene Dezimalpräzision / Rundung** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Finance exact amounts use minor/micro units and half-even arithmetic. Sales pins basis points and unit amount. Inventory uses integer positions, and article unit is text.
- **Remaining** Approve quantity/rounding and conversion rules shared by procurement, Inventory and historical documents, including future unit conversions and precision migrations.
- **Persistence** `computed`, `configuration`, `historical_snapshot`.
- **Dependencies** [STD-004](#std-004), [STD-005](#std-005), [STD-010](#std-010), [CF-005](#cf-005)
- **Evidence profile** [Finance currency, payment, calendar and cost master data](#cross-finance).

### ARC-012

**Audit-Log für Stammdatenänderungen** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** AuditEvent holds actor, timestamp, action and target. Inventory writes audit article/category operations and stock moves while general audit views are separate.
- **Remaining** Define audited field coverage, version diffs and an authorized record timeline for missing ERP masters. Prove rejected mutations leave no misleading success entry.
- **Persistence** `historical_snapshot`, `process_ui`.
- **Dependencies** [UX-013](#ux-013), [CF-019](#cf-019)
- **Evidence profile** [Actor-bound permissions and change evidence](#cross-audit-and-access).

### ARC-013

**Validierung und API-Verträge vor Frontend-Anbindung** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Inventory routes validate strict Zod business inputs, query and projected views. Backend registers explicit action permissions; browser uses matching types and handles failed writes.
- **Remaining** Apply the same contract-first guardrails to forthcoming owners. Keep generated OpenAPI and UI projections in sync and cover negative backend cases.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [CF-023](#cf-023), [UX-010](#ux-010), [ARC-005](#arc-005)
- **Evidence profile** [Tenant, entitlement, module and route contracts](#cross-architecture).

### ARC-014

**Keine ungewollte Aktivierung lizenzpflichtiger Module** · AP05 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `implemented` · Tests `verified`.
- **Observed** Organization entitlements, organization/project activation and user permissions are independent. AP00 passed no dependency license side effect, switch/default visibility and Licensing fail-closed cases.
- **Remaining** Keep exports, queue jobs and connector discovery on the same live policy when adding module contributions.
- **Persistence** `configuration`.
- **Dependencies** [ARC-002](#arc-002), [ARC-003](#arc-003), [UX-022](#ux-022)
- **Evidence profile** [Tenant, entitlement, module and route contracts](#cross-architecture).

### ARC-015

**Secrets geschützt speichern, nicht in Logs oder Frontend ausgeben** · AP05 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Provider ciphertext versions and a scoped grant model are present. Central Connections tests passed secret response exclusion and RLS-based project scoping. Logistics/connector readiness and the full future ERP provider log boundary have narrower evidence.
- **Remaining** Review masking and logs for the complete ERP credential workflow and ensure future adapters never serialize provider secrets to UI or audit events.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [ARC-003](#arc-003), [EC-029](#ec-029)
- **Evidence profile** [Provider credential lifecycle boundary](#cross-secrets).

## Evidence profiles

### cross-commerce

**Unregistered Commerce Hub boundary**

- **Database** packages/db/prisma/schema.prisma contains project-scoped InventoryArticle, FinanceSaleOffer, FinanceSaleOrder, FinanceShipment and FinanceReturnCase. No trade channel, listing, order import or synchronization record appears in the schema. Connection holds generic provider configuration and grants.
- **Backend / API** packages/module-contracts/src/catalog.ts marks commerce planned (optional Sales, Inventory and Logistics). apps/api/src/modules/registry.ts has no Commerce server contribution. apps/api/src/modules/inventory/routes.ts, apps/api/src/modules/sales/routes.ts and apps/api/src/modules/logistics/routes.ts are internal project contracts. apps/api/src/modules/cms/contract.ts owns editorial publication.
- **Frontend** apps/web/src/modules/registry.ts has no Commerce view. apps/web/src/modules/inventory/manifest.tsx, apps/web/src/modules/sales/manifest.tsx and apps/web/src/modules/logistics/manifest.tsx register the corresponding internal views.
- **Tests** AP00 passed apps/api/tests/customer-shipping.integration.test.ts. Its synthetic shop message case covers one native order and reservation for identical input. No connector or mapping coverage found. docs/plans/EOP_37.md records the deferred scope.
- **Scope** Orbit repository boundary. A separately managed Commerce Hub, live channel and provider credentials were outside this test environment. Catalog membership creates no runtime entitlements.

### cross-stock-order

**Shared Inventory reservation and Sales reconciliation foundations**

- **Database** packages/db/prisma/schema.prisma FinanceStockItem stores integer onHand/reserved and links to InventoryArticle. FinanceSaleOrder.externalKey, FinanceSaleOffer.externalKey/revision, FinanceStockMovement.externalKey/requestHash and FinanceReturnCase.externalKey/state give native project-scoped identity. packages/db/prisma/migrations/202611300002_sales_operations/migration.sql defines scoped relations/guards.
- **Backend / API** apps/api/src/modules/inventory/article-list.ts listArticles projects available stock. apps/api/src/modules/inventory/service.ts reservationReplay/applyStockDelta and apps/api/src/modules/sales/service.ts createOrder/reserve/deliver gate native writes. apps/api/src/modules/logistics/service.ts createReturn/receiveReturn manages the native return state. No channel capability is registered in apps/api/src/modules/registry.ts.
- **Frontend** apps/web/src/modules/inventory/inventory.tsx and apps/web/src/modules/inventory/article-details.tsx show native availability and stock booking. apps/web/src/modules/sales/sales.tsx shows native deals and apps/web/src/modules/logistics/shipping.tsx shows native returns.
- **Tests** AP00 passed apps/api/tests/customer-shipping.integration.test.ts, including one order and one reservation for a repeated synthetic shop message and the origin-linked return case. AP00 passed apps/api/tests/sales-operations.integration.test.ts including competing orders racing for one stock unit. These cases do not drive an external adapter.
- **Scope** Sales/Inventory/Logistics authorization and idempotency apply to the owning project. Channel keys and external import/return reconciliation remain separate model work.

### cross-commerce-api

**Existing versioned API foundation**

- **Database** packages/db/prisma/schema.prisma ApiKey and ApiIdempotencyKey hold scoped credential metadata and durable API command identities. Neither defines an ERP channel contract.
- **Backend / API** apps/api/src/platform/http/v1.ts V1_PREFIX and inV1 implement key scope and module gate. apps/api/src/modules/cms/delivery/routes.ts contributes versioned CMS reads. apps/api/src/modules/sales/routes.ts uses a native project session. apps/api/src/modules/registry.ts exposes no versioned Commerce contributions.
- **Frontend** An external machine API has no mandatory end-user frontend for this requirement. The eventual connector settings and operator views belong to channel registration and operations.
- **Tests** AP00 ran apps/api/tests/customer-shipping.integration.test.ts and proved native Sales replay with a synthetic source. No versioned Commerce route is tested there. Direct API acceptance remains open.
- **Scope** Reuse the v1 security model and publish a separate bounded Commerce contract. Provider licensing and grant semantics require an explicit design.

### cross-representatives

**Representatives and commissions boundary**

- **Database** packages/db/prisma/schema.prisma CrmCompany/CrmContact and FinanceCounterparty.roles represent customers and contacts. FinanceSaleOrder/FinanceSaleLine and FinancePayment/FinancePaymentAllocation carry business facts. None stores representative relationship, rule or settlement ledger.
- **Backend / API** packages/module-contracts/src/catalog.ts marks representatives planned, with optional CRM, Sales and Finance and no Inventory dependency. apps/api/src/modules/registry.ts has no registered implementation. apps/api/src/modules/sales/service.ts createOrder/issueDelivery, apps/api/src/modules/finance/payments.ts invoiceBalances/recordPayment and apps/api/src/modules/logistics/service.ts receiveReturn are canonical business event inputs.
- **Frontend** apps/web/src/modules/registry.ts has no representative views. apps/web/src/modules/crm/client-records.tsx, apps/web/src/modules/sales/sales.tsx and apps/web/src/modules/finance/reports.tsx display related native records without assigning or settling commissions. The existing Customer Portal does not confer any representative access.
- **Tests** AP00 passed apps/api/tests/sales-operations.integration.test.ts including idempotent invoices/credits. It tests Sales/Finance event production and contains no representative calculation, reversal, payable ledger or portal acceptance.
- **Scope** docs/architecture/MODULE_CATALOG.md and docs/architecture/MODULE_DEPENDENCIES.md describe the approved modular boundary. Choose identity, external visibility, accrual and settlement policies in AP07.

### cross-fields

**ERP configurable-field boundary and adjacent CMS implementation**

- **Database** packages/db/prisma/schema.prisma InventoryArticle, FinanceCounterparty and CrmCompany have fixed business fields. ProjectListPreference.preferences is display metadata. CmsDraft.fields and CmsRevision.fields are editorial data scoped to CMS content/properties.
- **Backend / API** apps/api/src/modules/inventory/article-schemas.ts createArticleInput/patchArticleInput/articleSort use explicit allowed keys. apps/api/src/modules/crm/counterparties.ts restricts CRM writes. apps/api/src/modules/cms/types/registry.ts enabledContentType/parseFields uses CMS registry schemas. No ERP field-definition, value or validator is registered through apps/api/src/modules/registry.ts.
- **Frontend** apps/web/src/modules/inventory/article-details.tsx ArticleMasterFields, apps/web/src/modules/inventory/api.ts ArticleIdentity and apps/web/src/platform/ui/record-workspace.tsx ConfigurableTable use supplied fixed fields. Display configuration does not create data or permissions.
- **Tests** AP00 passed apps/api/tests/inventory-articles.integration.test.ts, including persists validated column settings per authenticated member and project. It covers article layout and standard fields. No applicable ERP custom-field test found.
- **Scope** AP05 should define entity-owner validation and projections before AP01 needs configurable attributes. Inventory-owned structured product characteristics may need a distinct domain contract.

### cross-inventory-ui

**Inventory workspace and shared UI primitives**

- **Database** packages/db/prisma/schema.prisma InventoryArticle, InventoryCategory, InventoryArticleCategory and ProjectListPreference are project-scoped. packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql creates category/assignment FKs and the personal layout table. Preferences use project/user/list keys.
- **Backend / API** apps/api/src/modules/inventory/routes.ts exposes articles, categories, movement status and article-list-preference under /api/projects/:projectId/inventory. apps/api/src/modules/inventory/article-preferences.ts get/setArticlePreference handles validated visibility, width, order and sort for inventory.articles. apps/api/src/modules/inventory/article-list.ts listArticles applies q, category, descendants, location and paging. Article GET and PATCH use shared schemas and a scoped gate.
- **Frontend** apps/web/src/modules/inventory/inventory.tsx uses CategoryNavigation and ConfigurableTable with EAN. apps/web/src/modules/inventory/article-details.tsx ArticleDetails renders RecordTabs inside ResizableRecordPane for quick view and ArticleSections in the same RecordWorkspace slot for full view. apps/web/src/modules/inventory/article-view.tsx and apps/web/src/modules/inventory/article-drafts.ts share the scoped draft/PATCH. apps/web/src/modules/inventory/article-navigation.ts remembers filters and visits in a tab-local map.
- **Tests** AP00 passed apps/api/tests/inventory-articles.integration.test.ts (column settings for authenticated member/project, category search/count/pagination, whole-result sorting, patch, role and module denial). apps/web/tests/inventory-article-detail.spec.ts covers shared draft/back navigation and the mobile/full detail flow. Browser outcomes are recorded in the central AP00 run log.
- **Scope** The coherent code path is Inventory-specific. The reusable platform presentation has no automatic CRUD, authorization or saved filter model for other ERP domains.

### cross-inventory-workflow

**Native article update versus catalog-wide edit workflows**

- **Database** packages/db/prisma/schema.prisma InventoryArticle version, InventoryArticleCategory and FinanceStockItem ownership are stable. Article identity has no archive date or variant-copy pointer. Standard writes target a single article.
- **Backend / API** apps/api/src/modules/inventory/routes.ts has create/patch for one article, create for one stock position, list, category and per-user preferences. apps/api/src/modules/inventory/articles.ts patchArticle handles one versioned update. apps/api/src/modules/crm/client-records.ts importContacts is a CRM-specific ingestion route.
- **Frontend** apps/web/src/modules/inventory/inventory.tsx renders read-only cells with row selection. Editing is in apps/web/src/modules/inventory/article-details.tsx ArticleMasterFields and the categories panel. apps/web/src/modules/inventory/setup-dialogs.tsx creates one fresh article from a blank dialog. apps/web/src/platform/ui/record-workspace.tsx ConfigurableTable orchestrates visibility, ordering, width and selection.
- **Tests** AP00 passed apps/api/tests/inventory-articles.integration.test.ts covering single article creation/versioned patch and list preferences. apps/web/tests/inventory-articles.spec.ts and apps/web/tests/inventory-article-detail.spec.ts cover single-record quick and full edit. No test found for inline edit, bulk update or duplicating an article.
- **Scope** Pending copy/mass edit behavior needs permission, validation, version conflict and rule semantics for each entity. No separate durable domain object is required by an editor embedded in a table cell.

### cross-generic-ux

**Adjacent CRM, Finance, search and assistant UI**

- **Database** packages/db/prisma/schema.prisma contains CrmCompany/CrmContact/ClientDocument/ClientDocumentVersion, FinanceSaleOffer/FinanceSaleOrder/FinanceIssuedInvoice and FinanceExport. AuditEvent holds actor/action/resource/time. No Inventory tag field or general ERP search index appears in InventoryArticle.
- **Backend / API** apps/api/src/modules/crm/client-records.ts clientRecords/importContacts/versionFile own contacts/import/versioned documents. apps/api/src/modules/finance/routes.ts and apps/api/src/modules/finance/exports/csv.ts provide Finance exports; apps/api/src/modules/inventory/article-list.ts scopes search to its three article fields. apps/api/src/modules/inventory/contributions.ts contributes routes and has no article assistant tool; apps/api/src/modules/finance/tools.ts contributes financial queries.
- **Frontend** apps/web/src/modules/crm/client-records.tsx ClientRecords displays contacts/documents. apps/web/src/modules/sales/sales.tsx is the separate Sales workspace. apps/web/src/modules/finance/reports.tsx is the Finance report workspace. apps/web/src/platform/settings-center/settings-center.tsx searches settings. apps/web/src/modules/inventory/inventory.tsx renders article-only search.
- **Tests** AP00 ran apps/api/tests/customer-shipping.integration.test.ts including released document access. AP00 ran apps/api/tests/inventory-articles.integration.test.ts article search. apps/api/tests/finance-exports.integration.test.ts and apps/web/tests/finance.spec.ts are specific export coverage; execution for those is not assumed.
- **Scope** CRM, Finance, and Inventory rights remain independent, including released-document grants. Excel catalogue CLI is an engineering workflow, not an ERP data-import UI.

### cross-audit-and-access

**Actor-bound permissions and change evidence**

- **Database** packages/db/prisma/schema.prisma AuditEvent contains workspaceId/projectId/actorId/resourceId/action/createdAt. ProjectMemberModuleRole and OrganizationModule record independent role and activation. packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql supplies scoped Inventory references. InventoryArticle has version but no archive state.
- **Backend / API** apps/api/src/modules/inventory/http.ts project/actor scope, apps/api/src/platform/modules/enforcement.ts effective gate and apps/api/src/platform/tenancy/module-roles.ts scope prevent UI bypass. apps/api/src/modules/inventory/articles.ts audits created/updated at the record level. apps/api/src/modules/crm/counterparties.ts guards referenced deletes. apps/api/src/modules/finance/cost-centers.ts implements versioned archive and reference checks.
- **Frontend** apps/web/src/modules/inventory/access.ts and apps/web/src/modules/inventory/article-details.tsx gate forms by module write and display conflicts. apps/web/src/modules/finance/settings.tsx presents archive controls. apps/web/src/platform/administration/admin-area.tsx Audit renders system audit separately from the article UI. No per-article actor timeline or field-right editor was present in the article UI.
- **Tests** AP00 ran apps/api/tests/inventory-articles.integration.test.ts keeps project isolation, role checks and module activation authoritative, and apps/api/tests/customer-shipping.integration.test.ts for grant revocation. apps/api/tests/finance-master-data.integration.test.ts tests restricted deletion and review uses only the central execution record.
- **Scope** Actor/resource/time exists for audited writes. Complete domain coverage, field ACL and cross-entity archival policies require further design.

### cross-architecture

**Tenant, entitlement, module and route contracts**

- **Database** packages/db/src/index.ts scoped sets app.workspace_id/app.project_id transaction-locally. packages/db/prisma/migrations/202611300002_sales_operations/migration.sql and packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql add tenant constraints and FORCE RLS. packages/db/prisma/schema.prisma OrganizationEntitlement, OrganizationModule, ProjectModule, ProjectMemberModuleRole record distinct authorities.
- **Backend / API** apps/api/src/modules/registry.ts registers owned manifests and contributions. packages/module-contracts/src/catalog.ts records dependencies. apps/api/src/platform/modules/enforcement.ts asserts effective module enablement and apps/api/src/platform/jobs/enqueue.ts stages registered work, and apps/worker/src/main.ts calls jobModuleDecision from apps/api/src/platform/jobs/module-access.ts inside a scoped transaction. scripts/boundaries.mjs validates allowed imports. Inventory article routes use Zod route contracts and packages/schemas/openapi.json records the generated OpenAPI.
- **Frontend** apps/web/src/modules/registry.ts manifests and apps/web/src/platform/shell/sidebar-nav.tsx filter navigation. apps/web/src/modules/inventory/inventory.tsx and apps/web/src/modules/inventory/article-view.tsx use Inventory's owner contract and role hooks.
- **Tests** AP00 passed apps/api/tests/module-activation.integration.test.ts and apps/api/tests/module-licensing.unit.test.ts including explicit dependencies, fail-closed and no implicit license behavior. apps/api/tests/sales-operations.integration.test.ts passed the cross-project and snapshot grants case and the disabled legacy Sales path. apps/api/tests/rls-matrix.integration.test.ts, apps/api/tests/access-matrix.integration.test.ts and apps/api/tests/module-enforcement.integration.test.ts have their own run status.
- **Scope** docs/adr/0030-modular-architecture-licensing.md records approved modular-monolith ownership and licensing. Conclusions cover the pinned repository, not current live configuration or future ERP modules.

### cross-partners

**Minimal partner identity and unchanged CRM boundaries**

- **Database** packages/db/prisma/schema.prisma FinanceCounterparty stores scoped identity and roles, CrmCompany links it and has CrmContact children. packages/db/prisma/migrations/202612010002_modular_sales/migration.sql assigns roles and historical relationships. There is no purchasing partner group or address book entity in the ERP model.
- **Backend / API** apps/api/src/modules/crm/contract.ts partnerReference/partnerReferences projects identity without mutable delegation. apps/api/src/modules/crm/routes.ts gates management on CRM for both /crm and legacy /finance routes. apps/api/src/modules/finance/routes.ts exposes its limited accounting partner reference through the shared contract. Sales and Finance use the public contract and rebind their own permission.
- **Frontend** apps/web/src/modules/crm/client-records.tsx handles CRM clients and contacts; apps/web/src/modules/sales/sales.tsx and apps/web/src/modules/finance/booking-form.tsx use partner references through their own modules.
- **Tests** AP00 passed apps/api/tests/sales-operations.integration.test.ts runs service Sales without Inventory, CRM UI or Finance and hands off once after Finance activation, keeps Finance partner references usable without CRM management and restricts the common identity creation, and keeps independent CRM partner roles and Inventory writes available without Finance or Sales. Group segmentation and Purchasing have no such test.
- **Scope** Keep shared minimal identity under the accepted CRM public contract. Additional group/address information and authoring scope need owner/paywall decisions independent of activation.

### cross-snapshots

**Historical Sales documents and Inventory migration**

- **Database** packages/db/prisma/schema.prisma FinanceSaleOffer.snapshot, FinanceSaleLine.unitNet/taxBasisPoints, FinanceDelivery.lines, FinanceIssuedInvoice.snapshot/pdf/sha256 and FinanceDocumentHandoff retain transaction facts. packages/db/prisma/migrations/202611300002_sales_operations/migration.sql protects snapshot writes. packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql adds article links while retaining stock IDs and existing relations.
- **Backend / API** apps/api/src/modules/sales/service.ts createOffer/createOrder/issueDelivery/handoffIssuedInvoice consume pinned snapshots and idempotent identifiers. apps/api/src/modules/sales/routes.ts exposes historical reads. apps/api/src/modules/inventory/routes.ts keeps legacy position creation/movement paths using the new data.
- **Frontend** apps/web/src/modules/sales/sales.tsx opens issued invoice and PDF. apps/web/src/modules/inventory/article-view.tsx opens stable Inventory details and returns to list context.
- **Tests** AP00 passed apps/api/tests/sales-operations.integration.test.ts snapshot grants and idempotently posts sales invoices and credits and rejects changed replay content. scripts/test-inventory-migration.ts compares pre-existing duplicate-SKU stock, movement, Sales and logistics references in an isolated migration. The historic run is in docs/evidence/INVENTORY_ARTICLE_WORKSPACE_VALIDATION.md. The central AP00 log records current runs.
- **Scope** Preserve identity and use additive migrations around live document references. A future price or commission layer must pin its own historical inputs and provenance.

### cross-finance

**Finance currency, payment, calendar and cost master data**

- **Database** packages/db/prisma/schema.prisma ProjectModule.settings records project settings, FinanceAccount.currency/paymentAccount, FinanceFxRate.date/perEur, FinanceCostCenter.projectId/code/orbitProjectId/archivedAt, FinanceInvoice.dueDate, FinanceEntryCounter.year and FinanceJournalLine.costCenterId are existing related facts.
- **Backend / API** apps/api/src/modules/finance/settings.ts financeSettingsSchema/writeFinanceSettings manages current currency configuration with guarded changes. apps/api/src/modules/finance/cost-centers.ts list/create/update/archive/deleteCostCenter has project/organization checks. apps/api/src/modules/finance/ledger/post.ts nextNumber issues per-project/calendar-year journal numbers. apps/api/src/modules/finance/exports/year.ts singleYear uses calendar ranges. apps/api/src/modules/finance/payments.ts recordPayment persists cash movement and allocations without an ERP payment-method or dunning master.
- **Frontend** apps/web/src/modules/finance/settings.tsx provides cost center/settings and Currencies & FX views. apps/web/src/modules/finance/payment-form.tsx selects authorized accounts, exports and reports provide period selection. apps/web/src/modules/sales/sales.tsx uses document currency/tax inputs rather than common catalogs.
- **Tests** apps/api/tests/finance-master-data.integration.test.ts covers base/used currencies, cost centers, same-workspace links and referred deletion. AP00 ran apps/api/tests/finance-reports.integration.test.ts, including reports from booked Finance data. apps/api/tests/finance-fx.integration.test.ts and apps/api/tests/finance-exports.integration.test.ts add dedicated cases. Only explicit AP00 run results count. AP00 passed finance-master-data: base/used currencies, cost-center workspace link and referenced-delete cases.
- **Scope** Finance is separately licensed. apps/api/src/modules/sales/service.ts uses the shared static CURRENCY_DECIMALS contract without reading another module's settings. AP01 should define license-independent lookup and consistent code/precision semantics before new shared model work.

### cross-compliance

**Article identity and absent product compliance structures**

- **Database** packages/db/prisma/schema.prisma InventoryArticle stores project/workspace, UUID, SKU, name, unit, optional EAN and version; FinanceStockItem.variant is legacy position text. packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql preserves historic stock references and adds explicit article identity/category relations. No compliance relation, locale record, manufacturer contact role or recall state appears in Inventory's registered tables.
- **Backend / API** apps/api/src/modules/inventory/manifest.ts owns article/category/stock records. apps/api/src/modules/inventory/article-schemas.ts createArticleInput and patchArticleInput enumerate accepted values. apps/api/src/modules/inventory/routes.ts articles POST/GET/PATCH validates and scopes identity. No product publishing contribution in apps/api/src/modules/registry.ts. apps/api/src/modules/crm/client-records.ts and the Files service are independent capabilities.
- **Frontend** apps/web/src/modules/inventory/article-details.tsx ArticleMasterFields shows SKU, name, unit and optional EAN. Quick/full detail expose stock and categories. apps/web/src/modules/inventory/setup-dialogs.tsx validates initial identity. No regulatory forms/doc tabs or seller-channel publish gate exist in Inventory.
- **Tests** AP00 passed apps/api/tests/inventory-articles.integration.test.ts persists identity and a leading-zero GTIN and applies a versioned partial patch, and project isolation. No product-safety classification, recall, compliance document or Commerce publication test was found.
- **Scope** This is a product implementation review. AP01 should separate stable product IDs and scoped identifiers from business-specific required fields, actor roles and publication-time policy.

### cross-secrets

**Provider credential lifecycle boundary**

- **Database** packages/db/prisma/schema.prisma ConnectionSecret stores ciphertext with a key ID and version. Connection grants and owner scope are independently persisted. API keys store a secret hash in ApiKey.
- **Backend / API** apps/api/src/platform/connections/secrets.ts sealSecret/openSecret performs keyed encryption. apps/api/src/platform/connections/project-secrets.ts createProjectConnection/withProjectSecret defines project secret handling, and apps/api/src/platform/connections/project-connections.ts attachGrantedConnection applies grant checks. apps/api/src/modules/logistics/carrier.ts consumes the configured carrier adapter. App response and audit code remain an independent review surface.
- **Frontend** apps/web/src/platform/settings-center/integrations hosts the connection management UI. apps/web/src/modules/logistics/shipping.tsx reports carrier readiness and does not render carrier credentials.
- **Tests** AP00 passed apps/api/tests/connections.integration.test.ts, including creates a system connection without ever returning its secret and lets only the granted project read the connection, enforced by row-level security. The suite does not exercise future ERP connector logs/UI. The carrier run is synthetic.
- **Scope** Established credential mechanism is reusable. Future Commerce, WMS and carrier providers require re-checks to preserve their scope, public projections and redaction.

### cross-service

**Planned Service controls and native Logistics returns**

- **Database** packages/db/prisma/schema.prisma FinanceReturnCase has project/workspace and origin/shipment links plus free-text reason, state and timestamps. No warranty kind, repair order or complaint taxonomy exists in the inspected ERP models.
- **Backend / API** packages/module-contracts/src/catalog.ts marks service planned. apps/api/src/modules/registry.ts has no Service contribution. apps/api/src/modules/logistics/service.ts createReturn/receiveReturn manages the scoped Logistics return. Ticket taxonomies are separately owned by apps/api/src/modules/support/mcp-taxonomy.ts.
- **Frontend** apps/web/src/modules/logistics/shipping.tsx displays a free-text return reason form and lists the native return state. apps/web/src/modules/registry.ts has no Service view.
- **Tests** AP00 passed apps/api/tests/customer-shipping.integration.test.ts case tracks delivery once, rejects stale regression, creates a second parcel and an origin-linked return. There is no Service warranty or complaint taxonomy test on this path.
- **Scope** Separate logistics return receipt from service, complaint and warranty outcomes. docs/architecture/MODULE_CATALOG.md confirms Service remains planned.

### cross-shipping-config

**Shipments and service selection**

- **Database** packages/db/prisma/schema.prisma FinanceShipment records carrier, service, parcel and scoped Sales delivery reference. InventoryArticle lacks a shipping class relation or policy.
- **Backend / API** apps/api/src/modules/logistics/service.ts createShipment and apps/api/src/modules/logistics/routes.ts shipping routes validate native carrier/service input and the scoped delivery. No class resolver or product/shipping class contract is registered.
- **Frontend** apps/web/src/modules/logistics/shipping.tsx presents the Shipping service field when creating a shipment. apps/web/src/modules/inventory/article-details.tsx exposes no shipping class setting.
- **Tests** AP00 passed apps/api/tests/customer-shipping.integration.test.ts booking and origin-linked return with configured synthetic carrier/service. No shipping class lookup acceptance covered.
- **Scope** Carrier service selection and article classification are distinct. Logistics should own dispatch policies and consume published article facts.
