## ERP AP06.09 E-commerce workspace

The [AP06.09 implementation](erp/requirements/orbit-erp-ap06/AP06.09.md)
adds the ERP Commerce workspace, live dashboard, unified clarification list,
Studio layouts and scoped links to native ERP records. It uses existing
schema and retains the default-off Commerce feature configuration. The
package evidence records the completed local repository and canonical ODS checks.

## ERP AP06.08 order follow-up

The [AP06.08 implementation on main](erp/requirements/orbit-erp-ap06/AP06.08.md)
adds channel method approvals, shipment and tracking projections,
external financial evidence, Sales cancellation and Logistics return requests.
It retains native authorization and posting controls. Commerce flags default
off. Published Studio layouts, connector and operational acceptance are
tracked separately.

## ERP AP06.07 order intake and Sales integration

The [AP06.07 implementation on main](erp/requirements/orbit-erp-ap06/AP06.07.md)
adds the order inbox, mapping review, native AP08.38 drafts and the optional
AP08.39 reservation handoff during manual WF.05 release. Commerce flags
default to off. Studio publication and the external connector pilot have
separate acceptance gates.

## ERP AP06.00–06 Commerce integration on main

Orbit includes the approved Commerce architecture, connector identities and
channel registry, article and variant assignments, catalog and taxonomy
publication, channel pricing, and Inventory-owned channel stock and
reservations. The [AP06 package index](erp/requirements/orbit-erp-ap06/AP06.00.md#repository-status)
links each implementation. The [integration record](erp/requirements/orbit-erp-ap06/AP06.06.md#main-integration-and-release-boundary)
records the source commits, migration and contract checks, and activation boundary.

All Commerce flags default to off. Complete the remaining Studio acceptance
and validate platform behavior and capacity with a separately approved
connector pilot. See the [ERP rollout roadmap](erp/ROADMAP.md).

## ERP AP08-WF.10.3 DEMO pilot closeout

The [EDS-Labs pilot record](erp/requirements/ap08-wf10-3-eds-labs-pilot-extension.md)
documents the live acceptance and pause of the pilot automation. See the
[ERP rollout roadmap](erp/ROADMAP.md) and the separate
[production activation proposal](erp/requirements/ap08-wf10-3-production-activation.md).

## ERP AP08-WF.10.2 release acceptance

The [release acceptance record](erp/requirements/ap08-wf10-2-release-acceptance.md)
covers the dedicated CI checks, isolated worker and booking scenarios, and the
separate Serverdiscounter sign-off.

## ERP AP08-WF.10.1 dispatch operations

The [dispatch operations contract](erp/requirements/ap08-wf10-1-dispatch-operations.md)
traces released stock redistribution, durable order and delivery batches,
workflow preflight and dependency-driven continuation.

## ERP AP08-WF.10 acceptance

The [internal ERP acceptance matrix](erp/requirements/ap08-wf10-erp-acceptance.md)
traces scenarios A1–A7, automated evidence, role checks and release criteria.
It covers AP08-WF.01–08 with isolated fixtures.

## ERP order workflow acceptance (local)

The integrated Sales, Inventory, Logistics and synthetic Commerce workflow is
covered by a single order lifecycle, supported by focused regression and
browser checks. See the [acceptance record](erp/requirements/sales-order-workflow-acceptance.md)
for the six criteria, fixes, verification results and pilot boundaries.

## AP DESKTOP 01 Orbit Packtisch foundation

The local Tauri station runs two synthetic packing views, shares ODS with Web,
and exposes restricted mock device ports. See [architecture and follow-up
handoff](desktop/packtisch-foundation.md) and
[verification](evidence/AP_DESKTOP_01.md).

## ERP AP08-WF.08 document output (local)

WF.08 adds the project print queue and separately activated Finance output
rules to the existing ERP workflow engine. See the [document output contract](erp/requirements/ap08-wf08-document-output.md)
for local acceptance, activation and the Tauri/Print Agent handoff.

## ERP AP08-WF.07 workflow designer (local)

ERP Administration offers a guided workflow editor and run visualization
using the WF.06 engine. The [designer contract](erp/requirements/ap08-wf07-workflow-designer.md)
documents branch decisions, editable templates and the controlled rollout.

## ERP AP08-WF.06 workflow engine (local)

ERP Administration can configure, simulate and publish ordered workflows.
The dispatch workspace and order records can start runs under the same
Sales, Inventory, Logistics and Finance rules. The
[workflow contract](erp/requirements/ap08-wf06-erp-workflows.md) records
the pilot switch, durable run behavior and adapter boundaries.

## ERP AP08-WF.05 order review (local)

Sales can review new warehouse-order drafts and retain imported exceptions.
Versioned rules in ERP Administration govern source-specific automatic
release. Existing Sales checks, reservations and shipping readiness own the
released order. The Commerce adapter boundary and the independent default-off
switch are documented in the [order review contract](erp/requirements/ap08-wf05-order-review.md).

## ERP automatic release of imported Commerce orders (local)

The Sales contract `autoReleaseImportedCommerceOrder` accepts a normalized
AP06 order and a separate trusted actor and project context. The caller
must retain source and line identities across delivery attempts. The
registered Commerce authority verifies the acting account, shop, channel
and mapped draft in that project. Automatic release requires explicit
authorization for the source and Orbit ownership of reservations. The actor
must still have current Sales write access and satisfy native Inventory
checks. A paused project rejects new releases. Invoke the handoff after the
source transaction commits so it can acquire its own project lock.

Sales invokes the same save-and-release command as the native order editor.
Order validation, discount approval, pricing, process profiles and available
stock reservations follow the native rules. A stock shortfall leaves an open
balance. Invalid input or a failed release returns its reason and leaves no
new order, reservation or release receipt.

The release snapshot retains shop, channel, external order ID and revision
along with the request fingerprint. Exact retries return the same Sales
order after rechecking authorization. A changed payload or external revision
for the same order identity raises `COMMERCE_ORDER_IMPORT_CONFLICT`.
Existing Sales revisions remain a separate action. Successful handoffs are
audited with project, order, shop and channel attribution.

This is the internal handoff slice of SAL-019. Local tests register a
synthetic Commerce authority. The live AP06 adapter, public intake and
reconciliation of externally held stock remain separate. No migration or
new production settings are required for this slice.

## ERP shipping readiness and warehouse handoff (local)

Sales shows a separate shipping state on the order record. An open released
warehouse order can be blocked even with stock reserved. The state accounts
for the explicit per-order partial delivery policy, complete matching
shipping address, available shipping method, current commercial revision
and payment coverage, and the native stock, product and transport checks.
The setting defaults to false for existing orders and is versioned without
changing the commercial revision. Confirmed picking protects the setting
until the active pick is resolved.

The project-scoped `GET /api/projects/{projectId}/finance/sales/shipping-readiness`
queue serves ship-ready quantities by order line. Use its cursor until
`nextCursor` is null, including after an empty page. `includeBlocked=true`
also exposes blocked and picking orders with reason codes. The per-order
`GET .../orders/{id}/shipping-readiness` provides the same view to Sales.
Readiness reads leave orders, reservations and payment records intact.

The order detail stock indicator excludes the generated shipping charge
(SAL-001, SAL-006). The charge remains a commercial line in the delivery
preview. The shipping readiness integration suite covers a released order
with reserved goods and a priced shipping method.

Dispatch and packing consumers can submit the current readiness token and a
request ID to `POST .../orders/{id}/shipping-readiness/confirm-pick`.
The claim rechecks current conditions and uses the existing pick journal.
The confirmation supplies warehouse, bin, trace and quantity details for
the pack table. `GET .../orders/{id}/pick-list/active` exposes the active
pick and its outstanding confirmed quantities. A booked or canceled pick
can leave open order quantities eligible again. This slice provides the
handoff contract and Sales controls. It requires no schema migration.

## ERP AP08-WF.04 shipment workflow (local)

Dispatch and Sales delivery records share the Logistics parcel panel. The
workflow groups parcels by booked delivery and supports label import and
reprint, separate handover, controlled cancellation and individual batch
results. The automatic carrier path uses a test fixture. The migration and
independent default-off feature flag are described in the
[shipment workflow contract](erp/requirements/ap08-wf04-shipment-workflow.md).

## ERP AP08-WF.03 dispatch workspace (local)

ERP → Shipping offers a Studio workspace for warehouse dispatch. The
project-scoped worklist combines reservation-backed readiness with confirmed
picking, delivery documents and outbound parcel evidence. The native
assistant serves single-order bookings, and batch selection performs a
read-only eligibility check. Delivery notes use browser print, invoice drafts
remain available to Finance, and parcel actions use the existing Logistics
workflow. The workspace flag defaults to off and is independent of receipt
allocation. See the [API, scope and pilot notes](erp/requirements/ap08-wf03-dispatch-workspace.md).

## ERP single-order delivery confirmation (local)

Sales prepares a warehouse delivery in one dialog (SAL-003, SAL-005, SAL-006).
It displays the order's shipping method and lets the operator override it in
the delivery details. One explicit booking action validates the selected
positions through the existing preview endpoint and submits its approval hash.
A failed preview leaves the dialog open before any booking request. An
uncertain booking reuses the original request key. Success closes the dialog
and shows the delivery note link in the order or list workspace.

## ERP automatic backlog allocation from receipts (local)

Native positive receipts can allocate stock to open Sales backlog in the
same project transaction. The allocation uses the current promised delivery
date, earliest first, followed by the oldest release. Orders without a date
follow dated orders. Legacy orders without a release timestamp use their
order creation time. Stable order and line IDs complete the sort. Existing
reservations remain in place and each received position contributes at most
its eligible quantity in the recorded receipt. A Purchasing receipt posts all
physical lines before allocating against a single ordered candidate list, so
a set and a single-item order compete on the same priority regardless of
receipt line order.

`ORBIT_SALES_AUTO_RESERVE_RECEIPTS` defaults to `false`. With it enabled and
Sales and Inventory active, the native Inventory, manual or tracked
warehouse, and Purchasing receipt workflows use the same allocation.
Withdrawals, stock adjustments, transfers, returns, and historical receipts
are outside this trigger. Order rules for units, sets, availability, custody,
and product eligibility still apply. Sales and Inventory audit the receipt
outcome by movement ID. Bounded automatic processing preserves the posted
receipt when an allocation attempt exceeds its budget or fails. The existing
backlog allocation action handles exceptions that need operator review. An
exact receipt replay can also retry a recorded allocation failure without
repeating the warehouse movement.

This is the receipt-driven slice of SAL-005 and BST-026.

## ERP released order editing and confirmed pick protection (local)

Sales can save ordinary changes to a released order in its record workspace.
`POST /api/projects/{projectId}/finance/sales/orders/{id}/revisions/save`
stores a versioned revision and reconciles commercial totals and related stock
reservations in one transaction. Historical confirmations, deliveries and
invoice sources retain their original revision and position values. The native
flow surfaces locked historical data and keeps Finance coverage tied to the
current revision.

A confirmed pick locks its selected quantities and shipping details. Native
delivery closes the matching pick. An authorized cancellation records a new
journal receipt and leaves existing stock movements and confirmation evidence
intact. The read and cancellation routes are scoped under
`/api/projects/{projectId}/finance/sales/orders/{id}/pick-list`.

This completes the local direct revision slice of SAL-004 and the relevant
reservation and fulfillment checks in SAL-005, SAL-006 and BST-026.

## ERP standard order save and release (local)

The native standard Sales draft editor offers Save draft and Save & release.
The latter calls `POST /api/projects/{projectId}/finance/sales/order-drafts/save-and-release`.
It commits the draft, release and available native stock reservations in one
project transaction. It keeps existing Sales and Inventory authorization and
discount approval checks. The immutable release snapshot carries the request
receipt for exact replay. The remaining quantity stays open when stock is
short. Standard release can still prepare the existing B2B delivery suggestion
when configured. Order confirmations continue through the existing document
output flow.

This is the first local slice of SAL-002, SAL-004 and SAL-005/BST-026. Direct
post-release editing, automatic allocation after warehouse receipts, shipping
readiness and the Commerce handoff are documented in the sections above.

## ERP Sales workflow follow-ups (local)

The ERP sidebar supports a browser-local width preference per account. Sales
editors derive VAT from the shipment and customer context, and document flows
carry shipping methods, customer references and article numbers. See the
[behavior and migration notes](erp/requirements/2026-12-21-sales-workflow-followups.md).

## ERP CSV import and export (local)

The ERP dashboard provides scoped CSV data transfer for master data, article
relationships, prices and warehouse stock. The assistant maps source fields,
checks changes before confirmation and keeps the normal price approval and
inventory movement workflows. The local ODS update adds a permission-aware ERP menu entry and
optional header-only AI suggestions for the selected dataset. The AI switch
defaults off. See the [transfer contract and pilot
instructions](erp/ERP_CSV_DATA_TRANSFER.md).

## ERP PR07.9 price management and VAT

The shared price editor uses country- and date-specific VAT, while the
project VAT directory separates official validity from recording and source
verification. Sales routes supported transactions through the existing
invoice evidence and snapshot workflow and surfaces cases requiring review.
See the [PR07.9 acceptance report](erp/Orbit_ERP_Preismanagement/PR/PR07_9_ACCEPTANCE.md).

## ERP country VAT and cross-border Sales (local)

The project VAT directory and article selection support dated rates for 30
reference countries. Sales freezes server-resolved rates and requires
delivery evidence before issuing an eligible German intra-Community or export
invoice. See the [implementation and rollout notes](erp/requirements/country-vat-and-cross-border-sales.md).

## ERP PR07.8 article pricing acceptance (local)

The daily article workspace separates the standard list from additional lists,
unifies supplier selection and first purchase terms in the same dialog, and
formats sale and purchase prices for the interface language. The exact
synthetic article acceptance covers net and gross, supplier costs, margin and
native offer, order and purchase document handoff. See the [PR07.8 report](erp/Orbit_ERP_Preismanagement/PR/PR07_8_ACCEPTANCE.md).

## ERP PR07.7 article pricing UX (local)

The article price overview and Quick Edit share the fixed-price editor, first
standard-list setup and purchasing workflow. The standard article layout puts
pricing after master data. Published and personal customizations retain their
placement. The cross-role business partner directory is reachable from CRM.
See the [implementation and release notes](erp/Orbit_ERP_Preismanagement/PR/PR07_7_ARTICLE_PRICING.md).

## ERP PR07.6 workflow navigation (local)

ERP moves articles, suppliers and customers into their own functional areas.
Administration contains configuration destinations and the CRM directory stays
reachable under Customers. Existing favorites and deep links keep their stable
targets. See the [available destinations, exclusions and verification](erp/requirements/navigation-dashboard-favorites.md#pr076-workflow-navigation).

## Studio layout title localization (local)

Studio renders known standard navigation, group and tab titles in the current
interface language, including saved layout revisions and profiles. The
designer keeps title edits as fixed captions and projects default labels for
the canvas, outline and preview. See [layout title compatibility](ORBIT_STUDIO.md#how-layout-titles-follow-the-interface-language).

Local verification on 2026-12-19 covered 297 Studio unit and integration
tests and four Chromium scenarios. The browser exercised live language
changes in the record and editor, mobile navigation, a fixed title edit,
draft continuity and the existing profile and layout update workflows.

## Versioned Studio layout updates (local)

Studio can add newly released pricing components to a project or profile
layout draft. Publication uses the existing version history and optimistic
revision check. Project defaults, role and user profiles, and applied
organization templates use the same release recipe. Personal layouts rebase
against append-only changes while retaining their policy validation. See
[updating a published layout](ORBIT_STUDIO.md#how-to-update-a-published-layout).

Local verification on 2026-12-19 covered 54 Studio unit and integration
tests and three Chromium scenarios. The browser exercised revision history,
a previously pinned profile, a new organization template snapshot and the
private form rebase. Lint, typecheck, build and ERP catalog validation passed.

## ERP AP04.01 warehouse structure and stable positions (local)

Inventory now has project-owned warehouses and bins. Stock positions keep
their existing identities, quantities, original location values and linked
movements. The ERP warehouse workspace exposes scoped defaults, preferences,
structured filters, and Studio tables and details. See the [AP04.01
implementation and acceptance record](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.01_IMPLEMENTATION.md).

## ERP AP04.02 stock holds and movement history (local)

Inventory uses the existing position balance and ledger for generic blocks,
standalone reservations and gated availability. The Inventory worker expires
due standalone holds without releasing Sales commitments. ERP articles show
physical, inspection, reserved, blocked and local publishable stock, with
paged history and authorized hold actions. See the [AP04.02 evidence](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.02_IMPLEMENTATION.md).

## ERP AP04.06 lot, serial, expiry and rotation tracking (local)

Inventory supports article-level trace policy, reconciled trace balances
and exact origin-linked inspection returns. Sales reserves and fulfils
specific units for stock articles and frozen set components. The stock
workspace and Studio show expiry and trace history. The [AP04.06 evidence](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.06_IMPLEMENTATION.md)
records the local tests, legacy-stock activation gate and AP02/AP08 limits.

## ERP AP04.04 manual stock movements and pick lists (local)

Inventory confirms standalone receipts and withdrawals with expected and
actual quantities, discrepancies and position and tracking evidence.
Sales previews, prints and confirms picks for full and partial deliveries.
Orbit Studio exposes the workflow in the native article and order views.
Purchasing receipts and Sales delivery retain authoritative posting.
[AP04.04 acceptance, owner boundaries and release status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.04_IMPLEMENTATION.md)

## ERP AP04.05 transfers and corrections (local)

Inventory moves stock directly between positions or through explicit project
transit and partial receipt. Positions retain their native journal, and
article project totals include the outstanding transit. Orbit Studio offers
the workflow and preview-based corrections. Existing holds, reservations
and lot/serial integrity are enforced throughout.
[AP04.05 acceptance, owner boundaries and release status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.05_IMPLEMENTATION.md)

## ERP AP04.03 replenishment and coverage (local)

Inventory applies versioned article and warehouse policy to eligible free
stock, qualified Purchasing inbound and unreserved Sales demand. Orbit Studio
offers the policy, proposal and coverage view. Purchasing explicitly adopts a
current proposal into its native draft.
[AP04.03 acceptance, owner boundaries and release status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.03_IMPLEMENTATION.md)

## ERP AP04.07 stock counts and valuation readiness (local)

Inventory and Orbit Studio support scheduled and manual cycle counts with
scoped positions, blind entry, reassignment, recount and immutable close.
Approved stock differences link to native Inventory correction movements.
Stock value remains unvalued pending the Finance/AP03 method and currency
contract.
[AP04.07 acceptance, owner boundaries and release status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.07_IMPLEMENTATION.md)

## ERP AP04.08a article logistics and shipping classes (local)

Inventory models product and packaging measurements, shipping estimates
and variant overrides based on existing AP01 units and identifiers.
Logistics manages scoped shipping classes and checks frozen order
positions before carrier booking. Carrier capabilities, method rules
and operational parcel splitting remain in AP04.08c, AP04.09 and AP04.10.
[AP04.08a acceptance and release status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.08a_IMPLEMENTATION.md)

## ERP AP04.08b packaging master and material (local)

Logistics owns reusable package definitions, article/unit preferences and
an immutable package snapshot on each selected shipment. The operator
confirms any material consumption through the native Inventory ledger
and confirms physical recovery before a counter-entry. Existing
shipment service codes are checked for compatibility.
[AP04.08b acceptance and release status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.08b_IMPLEMENTATION.md)

## ERP AP04.08c shipping providers, accounts and methods (local)

Logistics governs carrier, account, sender and method records. Native
shipments retain the selected method and can confirm manual dispatch
or collection within the existing parcel and tracking model. Tracking
hosts are explicitly configured. Real carrier enablement, Sales tax
application and opted-in shipping mail have separate prerequisites.
[AP04.08c acceptance and release status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.08c_IMPLEMENTATION.md)

## ERP AP04.09 shipping rules and tariff decision (local)

Logistics owns scoped zones and append-only rule revisions. A preview
uses the actual parcel and exact committed Sales source. It evaluates
native safety before pricing and retains the accepted decision on the
managed shipment. Sales order pricing stays with its native owner.
[AP04.09 acceptance and release status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.09_IMPLEMENTATION.md)

## ERP AP04.10 shipments, tracking and return labels (local)

Native parcel lines show actual delivered, assigned and remaining
quantities. Separately shipped items require dedicated parcels.
Manual handoff captures exact actual shipping fees and authorized
tracking updates. Origin-bound partial returns support protected
manual PDF labels. Inventory receipts and inspection remain separate.
[AP04.10 acceptance and release status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.10_IMPLEMENTATION.md)

## ERP AP04.11 warehouse and shipping workspaces (local)

ERP has direct links to native stock, purchasing receipt, pick, transfer,
count and shipping configuration workspaces. Orbit Studio provides scoped
operating counts with native drilldown. The integrated acceptance reconciles
the standard warehouse lifecycle across Purchasing, Inventory, Sales and
Logistics. Actual shipping fees follow the existing Logistics settings role.
[AP04.11 acceptance and release status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.11_IMPLEMENTATION.md)

## ERP AP04.12 local Commerce boundary and MCP contracts

Inventory and Logistics expose scoped, versioned availability and
eligibility snapshots. Explicitly consented MCP tools read stock, ledger,
planning and shipment facts. A project owner approves an exact stock-block
proposal through the existing decisions inbox.
[AP04.12 acceptance and release status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.12_IMPLEMENTATION.md)

## ERP AP04.F warehouse execution and device architecture

ADR 0032 defines the proposed WMS, pack station, mobile and print boundaries
over the native Inventory, Sales and Logistics owner contracts. The six
runtime requirements remain deferred.
[AP04.F source recheck and architecture status](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.F_IMPLEMENTATION.md)

## Unified Studio article navigation (local)

The full article uses one Studio rail for Inventory, Purchasing and Sales.
Pricing destinations share the confirmed article price context. Older profiles
retain their saved placement and receive missing registered destinations at runtime.
Legacy pricing and safety links resolve by registered component. Native recovery
covers disabled or unusable layouts, unreachable direct links and validation.
See the [Studio runtime contract](ORBIT_STUDIO.md#article-pricing-in-full-and-quick-layouts).

Local verification on 2026-12-19 covered 265 Inventory and Studio tests,
70 API integration tests and 12 Chromium scenarios, including profiles and
the expanded catalog. Lint, typecheck, build and ERP catalog validation passed.

## AP08-UX.26 Sales end-to-end acceptance (local)

The local acceptance records a linked stock sale through offer acceptance,
order confirmation, delivery and invoice, with pinned PDF and reviewed
test email for each issuable document. The regression matrix covers
service and consolidation variants, Studio, project scope, roles and
entitlements. See the [acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.26.md),
[operator guide](erp/requirements/orbit-erp-ap08-ux/AP08-UX.26-user-guide.md),
and [pending live protocol](erp/requirements/orbit-erp-ap08-ux/AP08-UX.26-live-acceptance.md).

## AP08-UX.25 Document email composer (local)

Offers, issued confirmations, deliveries and invoices share a dedicated email
composer and scoped dispatch history. The review binds the verified sender,
explicit recipient, full plain-text message, template version and PDF digest.
An unresolved response can be reconciled after reload against the same request.
Sales owners can save per-kind, per-language defaults using existing project
module settings. See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.25.md).

## AP08-UX.24 PDF output and browser printing (local)

Offers, issued order confirmations, delivery documents and issued invoices use
the same scoped PDF viewer, download and print entry. The viewer identifies
the selected document and uses the existing PDF fingerprint to pin that version.
The authorized download uses the server file name. Printing continues in the
local browser PDF viewer. See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.24.md).

## AP08-UX.23 Fulfillment to billing (local)

Order and delivery records expose their eligible invoice sources while previously
saved or issued invoices stay linked by exact source ID. The native delivery preview
identifies the order revision and the receipt lists booked and remaining quantities.
The established Sales, Inventory and Finance writers still own release, stock issue,
invoicing and settlement. See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.23.md).

## AP08-UX.22 Offer, order and confirmation (local)

Accepted offers expose the stored commercial snapshot before conversion. The
existing writer creates a released order, which links back to the exact source
revision. The Order Output action opens the exact current confirmation after
issuance and preserves earlier archived documents in the revision history. See
the [local verification record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.22.md).

## AP08-UX.21 Unified Sales workspaces (local)

Sales list filters sit above the table in Offers, Orders, Delivery notes and
Invoices. Delivery and Invoice rows have dedicated full-record links and
independent Quick selection. Shared headers expose existing follow-up and
output actions and use the confirmation archive identity. See the [local
verification record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.21.md).

## AP08-UX.20 Sales workflow and output baseline (local)

AP08-UX.20 records the current Sales, Inventory, Finance and Email boundaries,
the local reference fixture, and the next-step ownership through .26. The
Sales regression passed after aligning the synthetic fixtures with the existing
invoice jurisdiction checks. AP08-UX.21 is next. See the
[verification record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.20.md).

## AP08-UX.19 stable Sales order draft references (local)

Order drafts receive a persistent project and UTC-year reference on the
first successful save. Orders, full and Quick views, work tabs, published
Studio layouts and customer history share that display reference. Search
resolves both draft references. Release and direct sale booking display the
official order reference. The additive migration backfills existing drafts.
See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.19.md)
for RLS, compatibility and browser verification.

## AP08-UX.18 compact Sales draft workspaces (local)

Full standard Order and Offer drafts put the heading, common conditions,
save actions, positions and one calculated summary in the same workspace.
Extended conditions preserve the grid position and keyboard focus. Published
Studio layouts and Quick retain their own placements. The [local acceptance
record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.18.md) includes
matched 20- and 50-position measurements and real draft and lifecycle checks.

## AP08-UX.17 Orders filters and workspace context (local)

Orders groups search, status and work-group filters above the native table at
every width and in each favorite state. Standard full Order and Offer editors
open with collapsed section navigation. Studio table preferences and published
layout navigation use the existing registry and permissions. See the [local
acceptance](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.17.md).

## Single ERP sidebar (2026-12-18, local)

The ERP shell uses one navigation rail and an Orbit switcher in the header.
At 900 px and below, the rail opens over the full-width list. The shared tree
retains scoped favorites and authorized routes, and native record contexts
remain available within their views. See the [implementation and browser
scenario](erp/requirements/navigation-dashboard-favorites.md#single-erp-sidebar-2026-12-18).

## ERP PR07 Article navigation, pricing and Quick edit (local)

Full Article Studio integrates all article pricing destinations. Existing
layout profiles support versioned additions and central default-title
localization. The full article and Quick edit publish governed Sales and
Purchasing changes from the current record. The
[PR07 browser acceptance](erp/Orbit_ERP_Preismanagement/PR/PR07_ACCEPTANCE.md)
records the tested layouts, languages, permissions and responsive flows.

## ERP PR06 Studio pricing and controlled integrations (local)

The Inventory article and Quick views use the native Sales and Purchasing price
services. Studio registers pricing sections and configurable table projections
with effective access checks. The MCP gateway has independent pricing grants and
a versioned proposal reviewed in the Orbit action inbox. The versioned
Commerce handoff provides scoped list and quote reads. A synthetic channel
covers the optional authority while Commerce remains planned.

The [PR06 acceptance record](erp/Orbit_ERP_Preismanagement/PR/PR06_ACCEPTANCE.md)
lists local verification, permissions, historical evidence and rollout limits.

## ERP PR05 Central price management (local)

Sales Pricing and Purchasing Price lists expose scoped filters and governed
price batches in their native workspaces. A preview freezes the selection and
its expected revisions. Approval and publication are distinct actions.
Bounded commits record progress and native revision results so a paused batch
can be reviewed and resumed. Versioned UTF-8 CSV supports scoped Sales list
and rule exchange plus authorized Purchasing edition and source-price exchange.

An opt-in Sales cost watch compares the selected native purchase cost for an
article, target list and sale unit. The cost change from 40.00 to 50.00 at a
20% target margin produced a single 62.50 suggestion while the native sale
price stayed 55.00. Local PostgreSQL and browser evidence includes cost-watch
roles, variants, set composition and a missing cost basis. The
[PR05 acceptance record](erp/Orbit_ERP_Preismanagement/PR/PR05_ACCEPTANCE.md)
records the local verification, operational limits and rollback.

## ERP PR04 Article pricing and calculation (local)

The article workspace reads and edits native Sales prices, Purchasing sources and
their revision histories. Scoped calculation combines the selected purchase cost,
effective sale price and published set composition. Reviewed proposals bind the
native target revision and check its applicable price terms before publication.
Explicit variant policies select inherited, own or excluded Sales values.
[Direct article pricing](erp/Orbit_ERP_Preismanagement/PR/PR04_ARTICLE_PRICE_ENTRY.md)
supports daily Sales price and supplier cost edits through the native revision
actions. Advanced rules, tiers and preview inputs remain available on demand.
[PR04 acceptance](erp/Orbit_ERP_Preismanagement/PR/PR04_ACCEPTANCE.md) records
the commercial rules, access boundaries and local verification.

## ERP PR03 Central Sales price resolution (local)

Native Sales quotes, offers and order drafts share the authoritative price
decision. Explicitly released price-list formulas, discount groups and matrix
rules add to the existing price order. A reviewed price stays attached to its
document revision as it moves through fulfillment and invoicing.
[PR03 acceptance](erp/Orbit_ERP_Preismanagement/PR/PR03_ACCEPTANCE.md) records
the release, migration, tax and access contracts and the local verification.

## ERP PR02 Purchasing prices and cost basis (local)

Native Purchasing sources and price editions share exact supplier price
comparison, dated history and publication evidence. Eligible preferred and
globally cheapest quotes are separate. The cost resolver combines native issued
purchase prices with posted receipts and linked reversals, projects allocated
purchase charges, and exposes separately confirmed manual calculation costs.
[PR02 acceptance](erp/Orbit_ERP_Preismanagement/PR/PR02_ACCEPTANCE.md) records
verification and the handoff contract for subsequent ERP packages.

## ERP PR01 Sales price management (local)

Sales pricing extends the native price book with versioned list formulas,
customer and article discount groups, assignments, and matrix drafts. The
Sales customer record separates its group, group defaults, customer-specific
native list assignments, and draft discount group. Native Sales rules remain
operational through the existing pricing services. Approval and operational
resolution for formulas and matrix drafts are outside the PR01 release.
The [PR01 acceptance record](erp/Orbit_ERP_Preismanagement/PR/PR01_ACCEPTANCE.md)
contains the local verification and release state.

## Configured agent scheduler recovery (2026-12-17, local)

Configured agents have a durable, project-scoped slot decision and bounded recovery policy on the existing worker pump. The active configuration, activation and resume boundaries, current sponsor authority and spend gates determine whether a slot may have a work order. Orbit displays scheduling readiness and decision history in the agent workspace and read-only API/MCP. The API can report overdue work independently of the worker. CMS recovery preserves the planned timestamp and enforces the editorial lead time on publication proposals.

The [incident and rollout runbook](deployment/AGENT_SCHEDULER_RECOVERY.md) records the verified automation flag block for the FamilyPlan slot on 15 December, along with isolated acceptance and production approval requirements. The [agent platform reference](AGENT_PLATFORM.md#scheduling-status-and-recovery) describes the policies and slot states.

## Native Analytics browser visitor and session quality (local, 2026-12-26)

The local AP01 follow-up implements opt-in browser continuity, durable v2 observation handling and explicit v1/v2 traffic reports. FamilyPlan uses a separate 30-day recognition choice and measures the existing website-to-app entry event within the same eligible origin. Existing browser-only, server and provider contracts retain their defaults. The v2 pilot activation and live parallel window are separate release steps. [Metrics and compatibility](ANALYTICS.md#browser-visitor-and-session-quality-v2).

The local AP02 business-conversion follow-up adds versioned micro and macro goals, typed authenticated outcomes, exact currency totals and report versions shared by REST and MCP. The default-off FamilyPlan pilot uses purpose-specific consent, the first committed family, and a Stripe checkout and verified-invoice integration patch. The FamilyPlan Stripe baseline and production acceptance require a separate release review. [Conversion contract](ANALYTICS.md#confirmed-business-conversions), [operations](../infra/analytics/OPERATIONS.md#confirmed-business-conversion-rollout).

The local AP03 data-quality and comparison follow-up adds durable, site-scoped operational evidence, test sites and stored Matomo reads. Provider comparison v2 reports separate scope and coverage per metric without participating in provider selection. [Contract and release notes](plans/orbit-analytics/AP03_DATA_QUALITY_COMPARISON.md).

## Native Analytics production activation (2026-12-16)

AP01–AP04 are deployed on the current Hostinger infrastructure. The FamilyPlan project module and consent-required native site are active alongside Matomo. Real Chromium/WebKit checks and scoped native reports confirm capture, goals and withdrawal; queues/quarantine are empty. No primary-provider switch; seven complete comparison days remain pending. [Production release](plans/orbit-analytics/PRODUCTION_RELEASE.md), [independent infrastructure](plans/orbit-analytics/PRODUCTION_INFRA.md). Earlier local entries below are historical.

## Native Analytics AP04 (2026-12-16, local technical acceptance)

AP01–AP03 are complete locally; AP04 implementation and technical acceptance are complete. Historical Matomo transfers preserve source definitions, correction revisions and resumable checkpoints under a dedicated database role. Authorized preview/import/history/comparison UI and Studio tables, seven-consecutive-closed-day review gating, explicit primary selection and Matomo rollback are implemented. The separate FamilyPlan pilot is committed (`3a5a0a06`), default off and requires fresh additional consent. Full Orbit lint/typecheck/build, isolated SQL/process/browser acceptance and affected regressions pass. See [AP04](plans/orbit-analytics/AP04.md), [validation](plans/orbit-analytics/VALIDATION.md) and [release/rollback plan](plans/orbit-analytics/RELEASE_PLAN.md).

Nothing is deployed or switched. Seven real completed comparison days are not started and cannot be replaced by local fixtures. Production deployment and provider selection require the separate approvals Mario reserved. Existing explicit consumer bindings remain unchanged; only the new `/primary-report` route follows a saved primary selection.

## Native Analytics AP03 (2026-12-16, local)

AP01–AP03 are locally complete and tested. Versioned goals, authenticated conversions, exact currency totals, ordered funnels, native/Matomo provider contracts, SEO/Marketing/Social/Ads/CMS consumers and fourteen consent-scoped MCP reads are implemented. Studio conversion/funnel tables preserve identity and ordered/money semantics. [AP03](plans/orbit-analytics/AP03.md), [MCP guide](ANALYTICS_MCP.md), [validation](plans/orbit-analytics/VALIDATION.md). Existing Matomo regressions pass. Ads cost-derived metrics remain unavailable without trustworthy matching cost facts. No deployment or provider switch; AP04 migration and live-observation preparation follows.

## Native Analytics AP02 (2026-12-16, local)

AP01 and AP02 are locally complete and tested. Native reports, exact range identities, hourly/day aggregation, comparisons, realtime, optional trusted coarse geography, 11 widgets and Studio tables/layouts are implemented. Durable aggregate retries preserve independent raw capture. [Product/API guide](ANALYTICS.md), [metrics](plans/orbit-analytics/METRICS.md), [acceptance evidence](plans/orbit-analytics/VALIDATION.md). Full build/typecheck/lint and targeted SQL, browser, access and regression suites pass. Not deployed; AP03 integrations and AP04 migration/parallel observation follow in sequence.

## Native Analytics AP01 (2026-12-16, local)

[Plan](plans/orbit-analytics/README.md) and [verification](plans/orbit-analytics/VALIDATION.md).
AP01 adds an opt-in licensed module, site/app administration, durable configuration
and revocation synchronization, independent collector/worker/PostgreSQL lifecycle,
consent-aware browser SDK and authenticated server events. Local browser/Core-outage,
real-role isolation, restart, bounded load and backup/restore acceptance passed.
Stale refresh deadlines warn without stopping capture; explicit synchronized suspension
blocks it. AP02–AP04 follow. Nothing is deployed, live-enabled or switched from Matomo.

## AP08-UX.16 Sales workflow acceptance (local)

The integrated Sales UX check exercises scoped order intake, long position
lists, list-to-draft navigation, offer conversion, fulfilment, invoice and
Finance settlement, service billing, concurrent drafts and Studio fallback.
The local [acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.16.md)
lists the persisted results, interaction comparison and visual evidence.
Warehouse and external Commerce dependencies retain their separate ownership
and acceptance.

## AP08-UX.15 shared offer and order editing (local)

The Offers list opens the current writable draft directly. The shared Sales
position editor supplies direct intake, explicit multiple selection and keyboard
editing in full and Quick offer drafts. The standard form keeps existing
offer conditions, validity and totals. Save preserves the immutable offer
revision model and opens the saved draft revision. Review exposes the
protected native lifecycle operations. The existing accepted-offer conversion
uses the stored conditions and preserves document and line references. See
the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.15.md).

## AP08-UX.14 fast order entry and keyboard editing (local)

Full and Quick Sales order drafts support direct article intake and an explicit
insert action for staged selections. Quantity receives focus after insertion,
and the row controls support keyboard correction. The order uses native
availability, AP03 prices and server-calculated row and document amounts.
Ctrl/Cmd+S uses the native draft save and validation from within the active
order form. The existing Studio line-editor placement provides the same flow in
compatible publications and the standard layout. See the [local acceptance
record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.14.md).

## AP08-UX.13 order defaults, pricing and commercial snapshots (local)

Sales order drafts carry authorized addresses, currency, payments and dispatch
terms into the native editable record and release snapshot. The AP03 Sales
catalogue resolves scoped customer, group and tier prices. The order line editor
shows the price source, retains manual changes and verifies selected prices on
save. Authorized overrides and order pricing evidence stay in the native Sales
workflow. Studio uses the existing address, terms and position components. See
the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.13.md).

## AP08-UX.12 integrated order workspace (local)

The order list opens a position-first Quick view or resolves the full
workspace from the current order state. Editable drafts open directly with
customer, address, terms, positions and live totals. Save and close restores
the originating list visit. Released orders display stored values alongside
their eligible native actions. Studio uses the existing record layout resolver
and an integrated standard form. See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.12.md).

## AP08-UX.11 article and customer search (local)

Order and offer drafts use paginated native master-data searches, with
keyboard selection and independent stock-position assignment. Customer
selection can return from contextual CRM creation into the same draft.
Studio uses the existing draft field, line editors and layout resolver.
See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.11.md).

## AP08-UX.10 article selection in offers and order drafts (local)

The shared Sales line catalogue includes available-for-sale article masters
regardless of physical stock balances. Commercial drafts retain their native
article and unit references. Warehouse position allocation is performed when
a draft is released or an accepted offer is converted. See the
[local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.10.md).

## AP08-UX.09 integrated Sales UX acceptance (2026-12-17, local)

The six Sales scenarios link the native records from quote and order to
delivery, billing, settlement and returns, with separate module and role
checks. The review brought Backlog's next action into the default viewport,
distinguished duplicate Finance category controls, made customer payment
rows readable and corrected the strict Sales clarification projection. The local record links the results to the
original AP08 references and the remaining AP06 and shipping dependencies.

See the [integrated local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.09.md)
and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.09-coverage.json).

## AP08-UX.08 Sales standard layouts and work profiles (2026-12-17, local)

The standard Sales tables bring offer status, delivery type and invoice status
into view near the document identity. Sales, Warehouse and Shipping, and
Accounting starters include the existing work tables available to the project
and actor. The project profile picker is available from the full order.
The list owns profile selection during Quick editing and uses the existing
draft guard. Published layouts and personal preferences keep their saved scope.

See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.08.md)
and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.08-coverage.json).

## AP08-UX.07 Sales cockpit worklist (2026-12-17, local)

A compact count strip filters the existing Sales worklist. Open tasks show
the document, available customer, reason, responsibility, due date and next
action. Cockpit and backlog shortages can open the exact position in the
owning order. The scoped count and list follow the real source state and
the current project and permissions.

See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.07.md)
and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.07-coverage.json).

## AP08-UX.06 Sales follow-up documents (2026-12-17, local)

Sales delivery and invoice assistants start from eligible source quantities.
Compact reviews leave the underlying positions available by disclosure.
Existing confirmation and retry controls lead to the verified delivery
note or invoice. The order document flow and source list link to the
actual related Sales and authorized Finance records.

See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.06.md)
and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.06-coverage.json).

## AP08-UX.05 Sales quick workspaces (2026-12-17, local)

Sales offers, orders, delivery notes and invoices share a resizable quick pane
with the selected document, authorized actions and a full-record link. Native
and Studio layouts keep the existing versioned editors. Order quick views show
related deliveries and authorized transport data when available. The customer
workspace restores row focus and scroll on return from the full record.

See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.05.md)
and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.05-coverage.json).

## AP08-UX.04 Sales position editor (2026-12-16, local)

Offer and direct order drafts share a compact desktop matrix and a
stacked form for narrow workspaces. The matrix keeps adding positions
and totals accessible while scrolling. Per-line details retain the
native fields, actions and validation. The editor uses the existing
server amounts and Studio components. Browser acceptance covered
drafts with 1, 20 and 50 positions.
See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.04.md)
and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.04-coverage.json).

## AP08-UX.03 Sales document headers (2026-12-16, local)

Offers, orders, deliveries and invoices share a compact header in Quick
and detail. It shows the amount basis, independent states, blockers and
the next authorized action. Native assistants retain confirmations and
recovery. Five optional Studio fields preserve existing publications.
See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.03.md)
and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.03-coverage.json).

## AP08-UX.02 Operational order list (2026-12-16, local)

Sales orders show net values, delivery dates, stock coverage, line progress
and clarification reasons. Work groups count matching orders before paging.
Recorded shipments and source are optional Studio columns. Stock coverage
alone never authorizes dispatch.
See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.02.md)
and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.02-coverage.json).

## AP08-UX.01 Sales navigation (2026-12-16, local)

Sales opens the cockpit. One ERP context tree links to the document lists,
backlog, native operations and authorized Logistics workspaces. The original
Sales operations favorite and offer draft URLs still open the native editor.
See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.01.md).

## Orbit Studio 04 table designer (2026-12-09, local)

Studio table registries and project publications cover the Inventory article
list, CRM partner directory and the stock-position list within the article
workspace. The native adapters keep domain queries and operations. Personal
preferences use a separate user revision. The feature flag defaults off.
See the [implementation record](plans/ORBIT_STUDIO_04.md).

## Orbit Studio 03 full article workspace (2026-12-09, local)

The full Inventory article workspace registers existing fields, panels and safe
placement for domain actions behind `ORBIT_STUDIO_ARTICLE_FULL`. Protected
record controls and the authorized native fallback preserve existing validation
and independent save boundaries. Earlier article pilot publications retain
their original registered view. See the [implementation record](plans/ORBIT_STUDIO_03.md).

## Orbit Studio 02 detail layouts (2026-12-09, local)

The article master-data and business partner contact pilots use the shared Studio
runtime for detail trees and tabs. Both retain their domain draft, save and
permission contracts. Inventory contributes the existing read-only stock summary.
CRM uses its existing preferred-channel validation in the contact form and API.
The two new flags default off. See the [Studio architecture](ORBIT_STUDIO.md#studio-02-detail-layouts)
and the [implementation record](plans/ORBIT_STUDIO_02.md).

## Orbit Studio 01 Inventory reference (2026-12-09, local)

Orbit Studio stores and publishes project-scoped layouts for eight registered
fields in the full article master-data area. The self-hosted designer uses
Puck Core and the article form uses Inventory's existing draft and save
contract. The article integration defaults off. See the [architecture and
field registration guide](ORBIT_STUDIO.md) and [focused test
evidence](ORBIT_STUDIO.md#focused-local-verification).

## ERP navigation, dashboard and favorites (2026-12-06, local)

The business sidebar opens one project ERP dashboard and an ERP tree composed of
current, authorized destinations. The tree and dashboard share personal favorites
backed by an existing scoped preference row. Article categories and record sections
use the same context rail. The project Home widget is opt-in. See the [route mapping,
contracts and local verification](erp/requirements/navigation-dashboard-favorites.md).

## Full Inventory article editor (2026-12-01, local)

The article list opens a dedicated project-scoped record page for General,
Stock & logistics, and Categories. List and detail views share the persisted
record, master-data draft and booking state. Returning restores the active
list context with focus on the original row where available.
See the [article workspace contract](plans/INVENTORY_ARTICLE_WORKSPACE.md#full-article-editor).

## Inventory article workspace (2026-12-01, local)

Inventory has a persisted article master with location-specific stock positions, an
internal category hierarchy and personal article table preferences. The quick pane
uses versioned master-data edits and a separate reconciled stock booking flow.
Existing stock IDs, Sales and Logistics references, quantities and movement history
retain their original contract. The implementation is based on the ERP guidance
from PR #200. See the [contract and release plan](plans/INVENTORY_ARTICLE_WORKSPACE.md)
and [verification evidence](evidence/INVENTORY_ARTICLE_WORKSPACE_VALIDATION.md).
Production migration and deployment require release approval.

## Modular Architecture V2 (2026-12-01, local validation)

Ten business domains extracted from Finance/Work; shared catalog, public contracts,
organization activation, signed entitlement evidence and runtime enforcement implemented
on `codex/orbit-modular-architecture-v2`. Additive compatibility migrations retain physical
tables, explicit role denies and existing IDs. Grouped navigation and canonical module
roots retain old bookmarks. Service remains planned. Representatives is registered without a project view. Commerce lists its own project views when enabled.

Local validation: 8,555 unit/integration tests passed in the full run plus consolidated
correction and post-review runs (latest result per file),
7 optional n8n tests skipped; 93 browser cases passed, 48 explicitly skipped. Lint,
typecheck, build, framework, migration/RLS/access/worker gates passed. No unresolved test
failures remain; skip details and raw-versus-corrected counts are in the evidence report.
This entry is local implementation status, not deployment or commercial activation.
See [phase plan](plans/ORBIT_MODULAR_ARCHITECTURE_V2.md),
[ADR0030](adr/0030-modular-architecture-licensing.md),
[actual checks and release gates](evidence/MODULAR_ARCHITECTURE_V2_VALIDATION.md).

## EOP #37: shipping, returns and external customer access (2026-11-30, deployed)

The Finance pilot links existing #22 orders/reservations and delivery positions to
reconciled shipping labels, deduplicated tracking and origin-linked returns.
External customers use invitation-bound accounts and explicit per-object grants;
source withdrawal and grant revocation are rechecked on every read and download.
The open portal refreshes current access without requiring sign-out. Native
shipping/customer-access views and the standalone customer page have local
integration and browser acceptance. Mario authorized push/deployment; the application,
additive migration and customer portal flag are deployed and read-only production
checks passed. Real carrier acceptance remains open; see the
[production record](deployment/EOP_37.md). Mario explicitly deferred **all #28 implementation** to a later REST
API/external e-commerce module; its duplicate event exists only in test fixtures.
The selected #23 path is a return; full repair/warranty processing remains open.
See [pilot guide](CUSTOMER_SHIPPING_PILOT.md), [plan](plans/EOP_37.md) and
[validation evidence](evidence/CUSTOMER_SHIPPING_VALIDATION.md).

## EOP #36: sales and internal operations pilot (2026-11-30, deployed)

The Finance and Work slices now cover accepted offers, reservations, partial
shipment and immutable invoice issuance with exactly-once Finance handoff; explicit
issuer releases reuse the protected company profile. Separate fixtures cover HR
corrections, commercial contract amendments, managed seats and period drafts,
equipment history, and quality actions with independent effectiveness review.
Mario confirmed B2B/B2C, initially EUR/USD, configurable tax with 19% in the pilot,
and an eight-hour schedule. Jurisdiction and HR location remain open. This is a
technical pilot. Mario approved its production rollout; commit `909270ab` and the
additive migration are deployed, with authenticated read-only production checks passed.
Real invoice dispatch and country-specific compliance acceptance remain outside this
pilot. See the [production record](deployment/EOP_36.md), [pilot guide](SALES_OPERATIONS_PILOT.md),
[change plan](plans/EOP_36.md) and [validation](evidence/SALES_OPERATIONS_VALIDATION.md).

## Reusable Blog & SEO agent (2026-11-30, local)

The native `cms.blog_seo` template prepares CMS article drafts and linked translations
for a separately configured website, audience and languages in each project.
Optional SEO reads, bounded web research, Social draft proposals and exact image
generation approvals reuse existing module services. Public fact evidence is
checked again before publication; publication remains a human CMS decision.
No migration, production deployment, agent activation or paid acceptance run is
part of this checkpoint. See [setup and limitations](BLOG_SEO_AGENT.md) and
[validation evidence](evidence/BLOG_SEO_AGENT.md).

## ChatKit presentation (2026-11-29, local)

Project chat and both personal assistant surfaces have an opt-in OpenAI ChatKit
presentation over the existing Orbit chat storage and execution paths. The
TypeScript adapter, trusted review cards, persistent personal frame, voice bridge
and disabled-flag fallback are described in [Orbit ChatKit](ORBIT_CHATKIT.md).
See [local validation](evidence/CHATKIT_VALIDATION.md) for checks and remaining
production acceptance. `ORBIT_CHATKIT` defaults to false. Mario authorized
production deployment and activation on 2026-11-29; see the
[release record](deployment/CHATKIT.md). No chat data migration is required.

## Project company data (2026-11-29, local)

The settings center provides an owner-only company profile per project. The local EDS-Labs acceptance uses synthetic company data. See [Project company data](PROJECT_COMPANY_DATA.md) for the session endpoints, encryption and migration recovery. Production deployment and migration have not been performed.

## SEO MCP read interface (2026-11-29, local)

The SEO module exposes eleven standardized read reports plus the existing website
list to MCP and internal agents. Shared provider services support filtered Search
Console performance/comparisons, sitemaps and URL inspection; imported Matomo stays
an optional, independently authorized source. Audit/recommendation storage is not
present and is explicitly unavailable. No new migration or dependency is required.
See [contracts and client update steps](SEO_MCP.md), [implementation report](evidence/SEO_MCP_IMPLEMENTATION.md)
and [security review](evidence/SEO_MCP_SECURITY_REVIEW.md) for actual validation and
live acceptance limits. This checkpoint does not deploy or enable any production tool.

## SEO Core and Google Search Console (2026-11-28, local)

SEO is an independent opt-in project module with organization entitlements, project roles, website and provider property binding, a central Google Search Console OAuth app, and scoped Search Analytics reads. Both read operations are available through Orbit's capability registry for assistants, configured agents and external MCP consent. The [repository analysis and implementation plan](plans/SEO_CORE.md) records ownership, reuse and migration. The [SEO guide](SEO.md) describes setup and limits.

## Personal project dashboard (2026-11-23, local)

The project home has a personal widget catalog and responsive layout editor.
See [Home dashboard](HOME_DASHBOARD.md) for the widget contract, layout API,
migration and rollout. The default-off `ORBIT_HOME_WIDGETS` flag preserves the
original home until activation. The database change is additive and needs a
new approved schema hash before a production push. Local verification covered
the migration under the restricted role, member and project isolation,
conflicting saves, three browser scenarios, the existing assistant prompt,
and a flag-off browser smoke test.

## Drive connection watch: no silent Drive outage before an assignment (2026-11-19)

Status: on main 06c3f2cb, deployed to production 2026-11-20 13:32 UTC (Coolify deployment 4bhktgo5…), `ORBIT_DRIVE_WATCH=true` set with Mario's approval and applied by redeploy oonom3n2… (13:34 UTC). First pass 13:37 UTC: verified local copies of the approved Drive-only images (FamilyPlan logo and icon, uLiquid logo), no outage notice (both connections healthy). Trigger: Google rejected uLiquid's Drive refresh on 2026-11-18 (`invalid_grant`, the seven-day expiry of an OAuth app in "Testing", as on 2026-10-19), and the owner learnt it only through a failed assignment. Root cause fixed outside the code on 2026-11-19 with Mario's approval: the Google Cloud project `eds-orbit` (Branding: homepage and privacy link added) is published ("In production", unverified), and both projects were reconnected; a live health check of uLiquid and FamilyPlan passed afterwards. Risk medium (background writes of asset records, owner notices), environment production on delivery. Flag `ORBIT_DRIVE_WATCH` (default `false`); no migration, no schema hash.

- **Watch** (`apps/api/src/modules/marketing/brand/drive-watch.ts`, task `drive-watch` in `periodic.ts`): a token refresh per connected project at most every six hours, reuse of failures recorded by other Drive calls, transient errors ignored, own state in entity kind `drive_watch` (registered in the Marketing manifest).
- **Notices:** member kinds `marketing_drive_reconnect_required` (e-mail default on) and `marketing_drive_reconnected` (e-mail default off), Telegram kinds `drive_reconnect` / `drive_reconnected`, audits `drive.reconnect_required` / `drive.reconnected` with the error code only.
- **Local copies:** with each live check (or right after a recovery), up to five approved Drive-only raster images (at most 5 MB, pinned by `md5Checksum`) per pass get a verified stored copy (`base64`, `sha256`, `localCopySource: "drive"`); every reader already prefers stored bytes, so banners, creatives and posts no longer need Drive for them. A re-import that finds a changed file drops the copy (`drive-assets.ts` `importDriveFile`).
- **Tests:** `drive-watch.test.ts` (17: transitions, due times, eligibility, outage and recovery once each, recorded failure without a Google call, transient error, throttle, copies and refused versions, copies only with a live check, per-pass limit, wake-up, Telegram message and its staleness), `google-drive.mock.test.ts` (re-import drops a stale copy, keeps a generated image's own bytes), `module-contributions.test.ts`, `notifications.integration.test.ts`.
- **Deployment / rollback:** delivery to `main` needs Mario's go-ahead; switching the flag on is his decision (restart only). Rollback: flag off and restart; records and copies stay.
- **Not done:** a real outage notice and its all-clear in production.

## Released-post watch: early warning before a released post is lost (2026-11-18)

Status: on main 8d1c3ed3, deployed to production 2026-11-18 (Coolify deployment uli8hqah…) with `ORBIT_RELEASED_POST_WATCH=true` (Mario's approval 2026-11-18); live acceptance (first real warning) pending. Design [superpowers/specs/2026-11-18-released-post-watch-design.md](superpowers/specs/2026-11-18-released-post-watch-design.md), plan [superpowers/plans/2026-11-18-released-post-watch.md](superpowers/plans/2026-11-18-released-post-watch.md). Trigger: the FamilyPlan posts of 2026-11-12 and 2026-11-17 were released and then blocked at the slot by `LIVE_RAG_EVAL_REQUIRED` after a corpus re-read, with no earlier notice. Risk medium, environment production on delivery. Flag `ORBIT_RELEASED_POST_WATCH` (default `false`); no migration, no schema hash.

- **Watcher** (`apps/api/src/modules/marketing/publishing/released-post-watch.ts`, task `released-post-watch` in `periodic.ts`): read-only preflight at the slot, mirroring the slot-time claim (including the package approval's expiry), for live publications within 48 h (cap 20, 15-minute fallback), own state in entity kind `publication_watch`, grouped notices per pass, all-clear when publishable again.
- **Notices:** member kinds `marketing_post_at_risk` (e-mail default on) and `marketing_post_at_risk_cleared` (e-mail default off), Telegram kinds `at_risk` / `at_risk_cleared`, content-free audit `publication.at_risk`.
- **Before a knowledge change:** route `GET /api/projects/:projectId/knowledge/release-impact` (`PROJECT_WRITE`; `count` for all allowed callers, `dependents` only with Marketing access), module contribution `releaseGateDependents`, confirmation dialog before corpus-changing Knowledge actions in the web app, asked inside the action's mutation lock so a double click starts nothing twice (`source-audiences` excluded), MCP `releaseImpact` on `knowledge_add_document` / `knowledge_import_url`.
- **Unchanged:** slot preflight, `reportBlockedPost`, Social's cancellation of held posts, the `LIVE_RAG_EVAL_REQUIRED` gate itself.
- **Deployment / rollback:** delivery to `main` needs Mario's go-ahead; switching the flag on is his decision (restart only). Rollback: flag off and restart.
- **Not done:** live acceptance (release a post, change the corpus, confirm bell and e-mail within one pass, activate an index, confirm the all-clear).

## Content Hub and SEO publishing: architecture review and plan (2026-11-14, branch `claude/orbit-content-hub-architecture-0894a4`, docs only)

Plan [CONTENT_HUB.md](plans/CONTENT_HUB.md), [ADR 0029](adr/0029-content-module.md) (proposed). Work package CH0.1 of the plan. Mario answered E-1 to E-4 on 2026-11-14: the website rendering variant (ISR or rebuild) and the hosting of EDS Labs and uLiquid are decided later; the editor is TipTap with Orbit's own block JSON; publishing is approved by the owner or a content editor.

- **Risk / environment:** documentation only (local). No code, schema, migration, dependency, flag or production change.
- **What the plan contains:** a new opt-in module `cms` (headless articles, revisions, taxonomies, authors, media, sites, publications, redirects), three platform capabilities (API keys, an `/api/v1` frame, outbound webhooks), a pure package `packages/content-doc`, website integration for FamilyPlan (pilot), EDS Labs and uLiquid, and the Phase 4 SEO workflow in Marketing; work packages CH0.1 to CH4.11 with dependencies, MVP marks and sizes.
- **Found during the review:** the earlier GitHub pull-request blog delivery (branch `claude/uliquid-blog-publishing-c9a252`) is not merged and is superseded by this plan; all three websites are Next.js static exports; the FamilyPlan production container holds two hotfixes that are not on its `main`.
- **Verification:** path and reference checks of the new documents, `git diff --check`. Runtime checks are skipped because nothing executable changed.
- **CH0.2 (2026-11-14, spike, docs only):** [CONTENT_HUB_CH0_2_TIPTAP_SPIKE.md](plans/CONTENT_HUB_CH0_2_TIPTAP_SPIKE.md). A throw-away prototype in the session scratch directory showed a lossless TipTap ↔ orbit-doc-v1 roundtrip through the ProseMirror schema, safe paste handling (scripts, handlers, `javascript:`/`http:` links, iframes and external images removed) and an editor cost of about 129 KiB gzip on top of React. Proposal D-B: `@tiptap/react`, `@tiptap/core`, `@tiptap/pm`, `@tiptap/starter-kit` and `@tiptap/extensions` at exactly 3.32.2 (51 packages, all MIT); Mario approved D-B and the start of phase 1 on 2026-11-16. No Orbit package manifest or lockfile changed.
- **CH1.5 (2026-11-16, local commit, not pushed):** `packages/content-doc`, pure and without dependencies: orbit-doc-v1 types and limits, strict validator with stable problem codes (the security boundary for stored rich text), canonical form and canonical JSON for hashing, depth-limit flattening for pasted lists, an escaping HTML renderer with heading anchors, plain text, table of contents, reading time, excerpt, and a TipTap mapping that reports what it removed. Unit, XSS-corpus and seeded property tests.
- **CH1.4 (2026-11-16, local, not pushed):** module `cms` behind `ORBIT_CMS` (default `false`) and the project row: manifest without tables, permissions (`cms.publish.decide` for owner and editor; setting `publishApprovers` default `owner_or_editor`), settings (`fourEyes`, `timeZone`, `lateWindowHours`), `GET status` and `PUT settings`, boundary zones, web overview in the sidebar group "Content" (group order 11), access-matrix rows (two routes, both 404 while the module is off), OpenAPI regenerated, `docs/MODULE_ACTIVATION.md`.
- **CH1.1 (2026-11-16, local, not pushed; contains migration `202611160001_api_keys`, needs a new schema hash before `main`):** project API keys behind `ORBIT_API_V1` (default `false`): tables `ApiKey` (orbit_auth, FORCE RLS, immutable after creation by trigger, SHA-256 of a 256-bit token only) and `ApiIdempotencyKey` (for CH1.2), the module contribution `apiScopes` (Content registers five `cms:*` scopes), owner-only routes to create (token shown once; write scopes need `confirmWrite`), list and revoke keys, content-free audit entries, `GET /api/v1/key`, uniform 401 `API_KEY_INVALID`, the Origin exemption only for `/api/v1/*` requests carrying `Bearer ok_…`, and the web proxy forwarding `Authorization` without cookies under `/api/v1/`.
- **CH1.2 (2026-11-16, local, not pushed, no migration):** `/api/v1` frame in `apps/api/src/platform/http/v1.ts`: `inV1` (key, scope, module availability and enablement, project transaction), per-key rate limits (delivery 600, management 120, preview 60 per minute), `sendCached` (ETag, `If-None-Match` → 304, cache headers instead of no-store), `idempotent` (Idempotency-Key stored in the write's own transaction, replay, 422 on reuse, 409 on a concurrent first use), keyset pagination with opaque cursors, `X-Request-Id`, hourly cleanup of expired answers, and `packages/schemas/openapi-v1.json`. Integrator documentation: [API_V1.md](API_V1.md).
- **CH1.3 (2026-11-16, local, not pushed; contains migration `202611160002_webhooks`, needs a schema hash before `main`):** outbound webhooks behind `ORBIT_WEBHOOKS` (default `false`): tables `WebhookEndpoint` (secret AES-256-GCM encrypted, no DELETE grant) and `WebhookDelivery` (one per event and endpoint, 30-day retention), contribution `webhookEvents` (Content registers five `cms.*` events), `emitWebhookEvent` in the caller's transaction, queue `webhook_delivery` with `v1=` HMAC signatures (two during the 24-hour rotation overlap), backoff with jitter up to 12 attempts, disabling on 410 or 20 consecutive failures, test-mode `skipped`, owner-only routes for list, create, change, rotate, ping, deliveries and replay, content-free audit. Receiver documentation: [OUTBOUND_WEBHOOKS.md](OUTBOUND_WEBHOOKS.md).
- **CH1.6 (2026-11-16, local, not pushed; migration `202611160003_cms_core`, the third and last migration of phase 1):** eleven tables `CmsEntry`, `CmsDraft`, `CmsRevision`, `CmsTaxonomyTerm`, `CmsAuthor`, `CmsAsset`, `CmsSite`, `CmsEntrySite`, `CmsPublication`, `CmsPublicationAttempt`, `CmsRedirect` with composite tenant keys and FORCE RLS. Revisions and attempts are insert-only (trigger, no UPDATE/DELETE grant); an entry that was ever published can only be archived (trigger); the status CHECK follows the live and scheduled revision pointers, which must belong to the same entry; bodies must be orbit-doc objects; assets are PNG, JPEG, WebP or GIF only (no SVG); one active redirect per path; project deletion cascades. `cms-schema.integration.test.ts`, RLS matrix with seeded rows for every table.
- **CH1.7 (2026-11-16, local, not pushed, no migration):** content types as code in `apps/api/src/modules/cms/types/`: `article` active (fields: FAQs, checklist, related links, call to action), `faq`, `help_doc`, `changelog` and `product` defined and switched off; SEO field schema with hard limits and recommended ranges; site route patterns per type and locale with `{slug}` and the trailing-slash rule; schema.org JSON-LD (BlogPosting or the type's own, FAQPage, BreadcrumbList) and script-safe JSON-LD escaping.
- **CH1.8 (2026-11-18, local, not pushed, no migration):** entry service and internal routes in `apps/api/src/modules/cms/entries/` (26 operations under `/api/projects/:projectId/cms/`, `cms.read` to read, `cms.compose` to write). Entries with their draft (only enabled types; slug from the title with `-2` steps; one entry per locale and translation group). Draft autosave with an optimistic version (`CMS_DRAFT_STALE`): bodies validated and stored in canonical orbit-doc form (`CMS_BODY_INVALID` names problem paths only), type fields and SEO fields validated, referenced authors, terms of the entry's locale and assets must exist (`CMS_REFERENCE_UNKNOWN`). Revisions as immutable snapshots with a content hash (an unchanged draft returns the latest revision), block-level diff against another revision or the draft, restore into the draft. A slug stays reserved while a published revision uses it. Translations copy text, map terms to the target locale and keep the sites that serve it. Archive only for content that is not live or in review (`CMS_ENTRY_LIVE`; withdrawal goes through approval in CH1.10). Categories (nested, cycle-free) and tags with translation groups; authors; site assignment by locale; manual redirects per site plus the helpers the publishing core will use for 301 on slug changes and 410/301 on withdrawal. Audit entries carry ids and field names, no content; draft saves are coalesced to one record per member and 15-minute editing session. `cms-entries.integration.test.ts`, access matrix (26 rows, all 404 while the module is off), OpenAPI regenerated.
- **CH1.9 (2026-11-18, local, not pushed; changes the not yet delivered migration `202611160003_cms_core`):** media library in `apps/api/src/modules/cms/media/`. Upload (raw bytes, membership, module and permission checked before the body is read) and import from the project's Drive folder or an Orbit file the member may read. `prepareWebImage` (`packages/creative`) stores a normalized original (no metadata, orientation applied) plus WebP variants `w480`/`w960`/`w1600` and a 1200×630 Open Graph JPEG in the platform file storage; identical images are stored once. Alt text and caption per locale, credit, license, focal point (stored; the Open Graph crop does not use it yet), archive. AI images (ADR 0028) are labelled before normalizing; a rendition on which the label no longer verifies is not stored, an unlabelled generated image is refused (`AI_LABEL_MISSING`). Private preview route for members; public URLs `/api/public/cms/media/<signed token>/<rendition>` (public ingress only, no expiry, one day cache) that serve only images used by a live revision (hero, Open Graph, body image, byline avatar) and never an AI rendition without its label. Found while testing: references to assets, parent terms, a revision's base revision and an asset's file could block or fail a project deletion depending on cascade order (a SET NULL would have changed an immutable revision); they are now checked at commit (`DEFERRABLE INITIALLY DEFERRED`), redirects to an entry cascade with it, and `cms-schema.integration.test.ts` deletes a project with every reference. `cms-media.integration.test.ts`, `web-image.test.ts`, access matrix (9 rows; the public route is on the public list), OpenAPI regenerated.
- **CH1.10 (2026-11-19, local, not pushed, no migration):** publishing core in `apps/api/src/modules/cms/publishing/`. Action types `cms.entry.publish` (publish, update, schedule, reschedule or roll back to a revision) and `cms.entry.unpublish` (withdraw): W2, editor-decided with `inbox: "editors"`, no mandate, not MCP-proposable. Decision E-4 through the module settings: `publishApprovers` (`owner_or_editor` by default, or `owner`) and `fourEyes`; the request records the settings for the Decisions list, and the settings at decision time apply (`CMS_DECIDER_NOT_ALLOWED`). A member who may decide publishes directly; anyone else's request waits in Decisions (one open request per entry, `CMS_REQUEST_PENDING`). The approval binds the immutable revision (content hash), the entry's sites and the time; a publication in between or changed sites make it stale (`CMS_REQUEST_STALE`). Preflight (on asking, on deciding and on going live): enabled type, title, at least one active site serving the locale, free slug, existing references, alt text in the entry's locale for body and hero images, AI label for every shown image including byline avatars; `GET …/preflight` shows the issues of the current draft. Going live switches `publishedRevisionId` in one transaction per batch, records 301 on a slug change and 410 (or 301 to a live replacement) on withdrawal (the entry is then archived), writes one `CmsPublication` per site with a step log, publishes content-free domain events (`cms.entry.published|updated|unpublished|scheduled`, `cms.publication.needs_attention`) and signed webhook events per site with cache tags. Immediate publications run in the approving transaction; scheduled ones on the worker (`cms_publish`) at their time; more than `lateWindowHours` late, or with changed sites, a publication needs attention instead. A sweep re-queues due publications whose job was lost; resuming a paused project re-queues them too. Cancel withdraws an open request and a schedule. The entry's status keeps its live state; an open request is read from the request itself (`pendingRequest`), so a rejection or expiry leaves nothing stale. `cms-publishing.integration.test.ts`, access matrix (6 rows), OpenAPI regenerated.
- **CH1.11 (2026-11-19, local, not pushed, no migration):** sites in `apps/api/src/modules/cms/sites/` (8 operations). The owner creates, edits (optimistic version), archives and restores sites; members read them. A site has an HTTPS origin, locales, routes per type and locale, an adapter and its settings, notifiers and editorial rules. Adapter registry: `orbit_pull` (the site reads the delivery API) is available; `wordpress` is named for phase 3 and refused (`CMS_ADAPTER_UNAVAILABLE`). Notifiers: `webhook` (one platform webhook endpoint of the module) is available; `coolify_rebuild` and `github_dispatch` are named for phase 2 and refused (`CMS_NOTIFIER_UNAVAILABLE`). Events about one site go to the endpoints that site names and to module endpoints no site names (project-wide subscribers), never to another site's endpoint (`emitWebhookEvent` gained an endpoint filter). A publication whose notifications were queued becomes `notified`; the step log records `notify`. Editorial rules per site (forbidden phrases, plain-text profile, title length, required excerpt or hero image) are part of the preflight (`CMS_CONTENT_RULE` with the site and the broken rules, no content). Live check (opt-in per site, `adapterConfig.liveCheck`): the worker (`cms_live_check`) fetches the canonical page on the site's schedule and looks for `<meta name="orbit-revision">` with the live revision id or number; a withdrawn page must answer 404/410 or redirect away. Success sets `live_verified` (and the site's verification), the last miss marks the publication `CMS_LIVE_CHECK_FAILED` and publishes `cms.publication.needs_attention`. `POST …/verify` checks that Orbit reaches the origin (`read_verified`); a new origin resets the verification. A route change on a site with live entries leaves a 301 from each old path; dropping a locale that live entries use is refused. Archiving is refused while publications are scheduled for the site. `cms-sites.integration.test.ts`, access matrix (8 rows), OpenAPI regenerated.
- **CH1.12 (2026-11-19, local, not pushed, no migration):** delivery API v1 in `apps/api/src/modules/cms/delivery/` under `/api/v1/cms/sites/:siteId/…` (key scope `cms:delivery.read`, the key's site filter applies, archived sites and other projects' sites answer 404): `entries` (type, locale, category or tag slug, keyset cursor), `entries/:type/by-slug/:slug` (default locale of the site), `taxonomies/:kind` with live counts, `authors` (only those named on live content), `redirects`, `sitemap` (indexable pages with lastmod and hreflang alternates), `feed` (JSON or RSS 2.0) and `manifest` (one revision hash over live revisions and redirects, for build snapshots). Decision on the open point from CH1.10: an entry shows on a site when its live revision went live there (a visible publication of that revision on that site), so changing an entry's sites takes effect with its next publication; a site the update leaves out gets a 410 at the old address and an `unpublished` event. Entry views carry path and URL, title, excerpt, reading time, hero with renditions and `srcset`, `aiGenerated` for labelled AI images, authors, terms, body as orbit-doc, escaping-rendered HTML sanitized again with `sanitize-html`, plain text, table of contents, type fields, SEO (title, description, canonical, robots, Open Graph), hreflang alternates with `x-default` and JSON-LD (main type, FAQPage, BreadcrumbList); nothing internal (editors, approvals, focus keyword, hashes). A miss on an old slug answers 404 with the resolved redirect; a 301 to an entry that is no longer live resolves to 410. Answers have ETags (304) and `stale-if-error`. Previews: a member creates a 30-minute signed token for an entry on a site (`POST …/entries/:id/preview`, with a ready link when the site sets `adapterConfig.previewPath`); the site's server reads the current draft with `cms:preview.read` (`GET /api/v1/cms/preview/entries?token=`, never cached); draft images load through `/api/public/cms/preview-media/:assetId/:file?token=` only while the draft shows them. `cms-delivery.integration.test.ts`, access matrix (11 rows; the preview media route is on the public list), OpenAPI regenerated including `openapi-v1.json`.
- **CH1.13 (2026-11-19, local, not pushed, no migration):** management API v1 in `apps/api/src/modules/cms/management/` under `/api/v1/cms/…` (24 operations, management rate limit): entries (list, create with origin `api`, read, draft save, sites, translations), revisions (list, create, read), preflight, publications, terms, authors, sites (read), assets (list, read, alt/caption edit, raw-byte upload checked before the body is read; an identical image is stored once). Scopes: `cms:manage.read`, `cms:manage.write`, `cms:publish.propose`; keys with a site filter are refused here (`API_KEY_SITE_FILTER_UNSUPPORTED`, the filter is for delivery). Writes replay by `Idempotency-Key` (CH1.2). Platform change in `action-requests.ts`: a new requester kind `api_key` (key id and prefix, no secret) and the definition flag `apiProposable`; only types that set it accept key proposals (`cms.entry.publish` and `cms.entry.unpublish` do), creation is audited as `action_request.proposed` with the key prefix, a key's proposal never counts for a mandate, and an approval executes only while the key is neither revoked nor expired (`API_KEY_ENDED`). The web Decisions view shows the kind `api_key`; a friendlier label follows with CH1.14. `cms-management.integration.test.ts`, access matrix (24 rows), OpenAPI regenerated.
- **CH1.15 (2026-11-19, local, not pushed, no migration):** `apps/api/src/modules/cms/contract.ts`, the content module's interface for other modules; `scripts/boundaries.json` now allows `module:marketing → module:cms`. `submitOriginDraft` creates an entry once per origin record (origin `marketing`, `originRef` with module, type, id, version), updates the same entry's draft for a newer version and ignores an equal or older one; a different locale or type for the same record is refused (`CMS_ORIGIN_MISMATCH`). `requestOriginPublication` goes through the content approval with the origin's requester (an agent never publishes directly); `cancelOriginRequest` withdraws the open request. Reads: `entryStatus` (state, live revision, open request, live URLs per site), `publishedEntries` (live title, excerpt, terms and URLs, no body; for internal links and novelty checks), `entryUrlMap` (URL → entry for page metrics), `cmsAvailable`. The domain events other modules may subscribe to are listed in the file (`CMS_EVENTS`). Nothing in Marketing uses it yet (phase 4). `cms-contract.integration.test.ts`.
- **CH1.16 (2026-11-19, local, not pushed, no migration):** assistant and MCP tools in `apps/api/src/modules/cms/tools.ts` with the new explicit, unchecked MCP content scope `orbit:cms` (registered in the authorization server's scope list, the resource metadata, discovery, the consent screen with de/en texts and `MODULE_CONTENT_SCOPES` for delegated tasks). Reads (R0): `cms_sites`, `cms_entries`, `cms_entry_get` (draft, live state, URLs and preflight issues), `cms_publication_status`, `cms_media`. Internal writes (W0, MCP only, with `orbit:write`): `cms_draft_create` (orbit-doc JSON or plain text converted to orbit-doc; origin `mcp`; a retry with the same idempotency key and arguments returns the same entry, other arguments under the key are refused), `cms_draft_update` (optimistic draft version), `cms_media_import` (Drive or Orbit file, alt text per language). Proposal (P_proposal, with `orbit:propose`): `cms_publish_propose` creates the module's own `cms.entry.publish` request with the MCP requester (or an agent requester from the assistant); the publication types are now `mcpProposable` with `mcpScopes: ["orbit:cms"]`, so the gateway's grant checks apply at decision time; a retry with the same arguments returns the open request. The owner or a content editor decides in Orbit; no mandate covers it. `cms-mcp.integration.test.ts`; the gateway metadata test lists the new scope.
- **CH1.17 (2026-11-19, local, not pushed, no migration):** attention for the home page (`apps/api/src/modules/cms/attention.ts`, web texts in `apps/web/src/modules/cms/attention.tsx`): entries whose latest publication of the last week stopped for a person (`cms_publication_stopped`) and live checks a site failed (`cms_live_check_failed`); open requests stay in Decisions. Retention: content is a business record kept until the project is deleted (revisions and publication logs are insert-only); the platform keeps webhook deliveries 30 days and idempotency answers 24 hours. Pause and resume were covered in CH1.10. No module export contribution exists in the platform; the management API reads entries, revisions and media. Docs: new `docs/CMS.md` (switches, permissions, publishing, sites, live check, MCP tools, operations, draft rollout runbook) and `docs/CMS_API.md` (delivery, preview, webhooks, management, errors); `docs/API_V1.md` points to it.
- **CH1.14a, first part (2026-11-19, local, not pushed):** web view "Entries" (`/p/:id/cms/entries`, `apps/web/src/modules/cms/entries.tsx`): list with status, language and title search filters and paging, an "in review" badge for open requests, a "New article" form for editors (title, language from the project's sites, sites serving that language), and per entry (`?entry=<id>`) its state (live and latest version, schedule, sites, translations, unsaved draft changes) with the preflight issues in plain words. Writing the body waits for the editor (CH1.14b). `entries.test.tsx`. Not checked in a browser yet.
- **Review fixes (2026-11-19, local, not pushed):** an independent review of CH1.11–CH1.17 found one high and six low issues, all fixed with tests. High: a withdrawal named the entry's current site assignment, so an entry unassigned or moved after publishing stayed live on its old site (or the 410 landed on the wrong one); withdrawals now target the sites that show the entry (`showingSites`, the delivery rule), checked again at decision time, and an entry shown nowhere is still archived. Low: a stored API-key filter this version cannot read now refuses the key (401) instead of allowing every site; the delivery manifest hash includes the latest change of terms, authors and media; site route and locale changes use the entries the site shows; concurrent `cms_draft_create` retries are serialized by an advisory lock; the module contract refuses a member requester (another module never publishes directly); the live check's meta parser no longer reads `data-name`/`data-content`.
- **CH1.14b (2026-11-19, local, not pushed, no migration):** TipTap 3.32.2 installed in `apps/web` (five packages pinned as approved in D-B; 51 packages with dependencies, all MIT; only this worktree's `node_modules` and the lockfile changed). Editor under `apps/web/src/modules/cms/editor/`: the node and mark set of orbit-doc-v1 (`schema.ts`: StarterKit with headings 2–4, no strike or underline, the content-doc link rule; `callout` and the asset-referencing `orbitImage`; Tab stops at the nesting limit), pasted HTML reshaped (`paste.ts`: h1 → h2, h5/h6 → h4, tables as rows; removed foreign images and disallowed links are reported), a lazily loaded canvas without SSR (`canvas.tsx`, toolbar, link form, callout tone, image caption), the page (`entry-editor.tsx`: title, excerpt, canvas; autosave with the draft version, a conflict asks to reload; client-side validation and notices about adjusted content; media picker) and the side panel (`panels.tsx`: publishing with sites, preflight, now or scheduled, change note, cancel, withdraw and preview; SEO with slug, URL, length meters, snippet and deterministic hints from `seo.ts`; hero and social image; categories and authors; translations). Tests: roundtrip of every block through the real editor schema, nesting guard, paste, SEO hints, draft fields, site paths, preview rendition, editor and read-only rendering (`pnpm`-equivalent vitest runs: cms web and content-doc 75 passed). Browser check (local stack against this worktree's own database, synthetic owner, `ORBIT_CMS=true` only there): create an article, write paragraph, heading and list, autosave and reload, publish directly as owner, SEO tab, paste of hostile HTML (script, handler, `javascript:` link and foreign image removed, notice shown), callout, schedule for the next day, cancel the schedule, preview token without a preview path. Three findings fixed in `05a0786b` (title shown twice, empty document without a paragraph, long URL widening the side panel). Not checked: the media picker with real images (CH1.14c adds uploading), a second member in parallel (conflict path is covered by code only), small screens.
- **CH1.14c–f (2026-11-19, local, not pushed, no migration):** media library (`media.tsx`: raw-byte upload, search, archived filter, alt text and caption per project language, credit, license, AI label, archive; the editor's picker uploads too), categories and tags (`taxonomies.tsx`: tree per language, parent, translation of another term, archive) and authors (`authors.tsx`: bio per language, profile links) in `4793b540`; history (`editor/history.tsx`: versions, difference against the draft or the live version, restore into the draft, publication log) and Decisions views for `cms.entry.publish`/`cms.entry.unpublish` (`action-requests.tsx`, with the difference against the live version; the publish summary now carries the content-free revision ids) in `50c9c200`; the calendar (`calendar.tsx` and the new read route `GET /cms/calendar?from=&to=`, at most 62 days, access-matrix row and OpenAPI path added) in `1fa0c82f`; settings center sections in `d0071e74`: Content → Websites and Publishing at `/manage/p/:id/modules/cms/sites` and `…/publishing` (the plan's `/manage/p/:id/cms/…` was wrong), Integrations → API keys and Webhooks at `/manage/p/:id/integrations/cms/…`. API keys and webhooks are platform capabilities, but only Content registers scopes and events, so the Content manifest contributes these two sections; they can move to the platform once a second module uses them. Tests: cms web and settings center 384 passed; API tests for the calendar, publishing, MCP and management passed. Browser check (local stack against this worktree's own database with `ORBIT_CMS`, `ORBIT_API_V1`, `ORBIT_WEBHOOKS` and database file storage on only there, a synthetic owner; the temporary configuration was removed afterwards): upload through the web proxy, alt text, image in the editor, category and author pages, website edit, publishing rules, API key and webhook endpoint (each secret shown once), calendar, difference and restore. Found and fixed during it: confirmations lost when a dialog or form remounted after saving, and registered descriptions arriving as `{en, de}` (crashed the API key page). Not checked in the browser: the Decisions views (a second member is needed), small screens.
- **CH1.18 acceptance (2026-11-20, local, not pushed, no new migration):** browser acceptance `apps/web/tests/cms.spec.ts` (skipped unless `E2E_CMS=1`; `scripts/seed-e2e.ts` gained `E2E_CMS=1`: content module on and one synthetic `.invalid` website): the owner creates an article, a taken address is refused while the text keeps saving, publishes, schedules an update, sees it in the calendar, cancels it, compares and restores version 1 and withdraws the article; with approvals set to the owner alone, an invited editor's publication waits under Decisions, shows version, websites and time, and goes live after the owner's approval. `navigation.spec.ts` knows the content group under `E2E_CMS=1`. Two independent reviews (backend security; web UI) found no critical or high issue; all findings fixed with tests:
  - v1 rate limits are counted per client address before and per authenticated key after authentication (the route bucket followed the unchecked key prefix, so forged prefixes escaped the limit or spent a real key's quota);
  - the web proxy now passes `Idempotency-Key` and `If-None-Match` on `/api/v1/*` and keeps the API's `Cache-Control`/`ETag` there and on the public media route (it forced `no-store`);
  - an API key cannot change authors, terms or asset texts that live content shows (`409 CMS_LIVE_REFERENCE`; they are read live, without an approval);
  - a manual redirect cannot start at a live path (`409 CMS_REDIRECT_LIVE_PATH`);
  - four-eyes also excludes the member who created a proposing API key (`accountableUserId` in the request);
  - the delivery taxonomy lists only terms live content on the site uses, with their parents;
  - editor: a refused field no longer blocks every later autosave (the batch is split, refused fields are named and kept apart, the canonical address waits until it is a full https URL); after a conflict the editor stops taking input; an invalid text blocks publishing and warns on leaving; back and translation links save first and navigate in place; creating a translation and comparing with the draft save first; schedules send the zone shown next to the time; images and dividers chosen inside a list or quote go after it and the canvas shows what orbit-doc stores; history pages append; raw error codes on the entry, API key and webhook pages are worded; the upload button shows the focus ring; an archived parent stays shown in the term form; saving a website keeps routes of other types, other notifier kinds and other rules.
  Checks: `tsc` (root and web) and source and boundary checks clean; `pnpm api:generate` without diff; web tests (cms, settings center, proxy) 403 passed; full suite 699 files, 8051 tests passed, 7 skipped (with this worktree's own test database; a first run failed 19 module-activation tests only because the temporary E2E configuration with `ORBIT_MODULES`/`ORBIT_CMS` on was still in the worktree, removed afterwards); browser: both acceptance tests and the navigation walk passed against this worktree's own database, and entries, editor, calendar, media and website settings show no horizontal scrolling at 390 px. `pnpm build` compiles, type-checks and renders, then Next.js 16.4.3 stops it with `SecurityFatalError` (a known advisory of that version; unrelated to this branch and true for `main` as well); the upgrade to 16.4.5 is prepared on `claude/frosty-cannon-825012`.
- **Delivered (2026-11-22):** after Next.js 16.4.5 reached `main` (`350cfd70`), `origin/main` was merged into the branch (`c008eb2d`; build green, full suite 8117 passed). With Mario's approval the Coolify build command now carries the schema hash `1afea5f1f796bad174dcf75d901058d5182bfd65b514efc2c593b80ac3c572dc` (was `299e837a…`), and `c008eb2d` went to `main` as a fast-forward. Coolify deployment `e22uxzgxwcd8wrtkgiqsvhnb` finished at 10:17 UTC: the migrate service ran the three migrations before the API started, the application is `running:healthy`, `/api/setup` answers 200 and `/api/v1/key` answers 404 (`ORBIT_API_V1` off). Every content flag (`ORBIT_CMS`, `ORBIT_API_V1`, `ORBIT_WEBHOOKS`) is off; nothing is live-accepted. Rollback: flags stay off (the new tables stay unused); a code rollback needs the old hash back in Coolify.
- **Next:** switching the flags on and enabling Content for a first project (each with Mario's approval), then phase 2 (CH2.0: website variant per site, FamilyPlan hotfixes first).

## System & Administration V2, row 5.4: one settings surface, old pages and rollout flag removed (2026-11-13, branch `claude/settings-center-row-5-4`; delivered to `main` on 2026-11-13, not live-accepted)

Plan [SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) §5.3, §5.7, §10 row 5.4, §13 and §14, implementation plan [2026-11-12-settings-center-row-5-4.md](superpowers/plans/2026-11-12-settings-center-row-5-4.md), [ADR 0027](adr/0027-settings-center.md). Mario confirmed the plan, its decisions P54-D1 to P54-D7 and his acceptance of the flag value `on` on 2026-11-13. The branch is implemented, reviewed task by task and as a whole branch ("ready to deliver", no Critical or Important finding left), and delivered to `main` on 2026-11-13 with Mario's approval, after a merge with `main` (two documentation commits; one conflict in this document, both sides kept) and a repeat of the type checks, the source and compose checks, the secret scan, the framework check and the web unit suite on the merged tree. Until this delivery production ran the phase 5 code with `ORBIT_SETTINGS_CENTER=on` (since 2026-11-12 18:47 UTC). The check of old links with a session in production is Mario's, so the delivery is not live-accepted.

- **Risk / environment:** medium (pages and the flag are removed; every old address must still end somewhere sensible). Environment: local. No schema, migration, dependency, role or permission change; no write path changed; no stored setting or data changed; the access and RLS matrices have no changed row. Delivery to `main` needs no schema hash approval; it changes `docker-compose.pve.yml` by one variable (its source hash file is the regeneration guard only).
- **What was removed:**
  - Page shells: `ProjectSettings` (with its "AI providers" pointer panel and its `/mcp-grants` request) and the page head and the `embedded` and `groupMailboxes` props of `Connectors` in `apps/web/src/components/management.tsx`; `AiSettings` and `AiSettingsView` in `apps/web/src/components/ai-settings.tsx`; the `PublicKeys` modal and the keys button of `ProjectAdministration`; `AdminArea` with its own navigation and mobile select; the `OrganizationIntegrations` component (the file is deleted; the type of that name under `settings-center/integrations/` stays); `collectSettingsTabs`, `groupSettings` and `sectionFromSearch` in `settings-nav.tsx`; the page components of the routes `settings`, `connectors`, `account` and `account-assistant` in `apps/web/src/modules/registry.ts` (the route entries and legacy paths stay, so the route table still recognises the old addresses); the CSS rules `.settings-layout`, `.admin-mobile-nav` and `.admin-stack-spaced`. The panels that the center mounts stay and are unchanged in behaviour. `/account/confirm-email` stays a page.
  - Nothing was lost with the shells: the review found a center equivalent for every piece. Three things existed only in a shell and have a ruling: the "AI providers" pointer panel was a link only and is dropped; the keys modal is replaced by the Public access section; the old page head texts are dropped.
  - The flag `ORBIT_SETTINGS_CENTER`, in `packages/config/src/index.ts`, the former apps/api/src/platform/management/flag.ts (and its rule test), the 404 hook for `/api/management/*` and the `settingsCenter` stage in `server.ts`, `stage` in the capabilities answer, `.env.example`, `docker-compose.yml`, `docker-compose.pve.yml` (regenerated, with its source hash), `scripts/check-coolify-compose.mjs`, the CI variable, the CI job `browser-settings-center-on` with its guard step, the former scripts/e2e-stage-check.mjs, and every branch on the stage in the web (identity, redirect context, link helpers, user menu, capabilities state `off`) and in the Playwright suite (the `stage` helper). `/api/management/*` is always registered; each route authenticates and authorizes on its own (a request without a session answers 401). An unknown `ORBIT_SETTINGS_CENTER` in the environment is ignored (the config schema strips unknown keys).
- **What an old address does now** (`apps/web/src/platform/settings-center/redirects.ts`, `apps/web/src/platform/shell/former-address.tsx`; the table of old to new addresses is unchanged and permanent): it forwards to its center section (`go`, one history entry, as with `on` before); it waits while the member's capabilities or the target project's module states load (loading screen); it shows "Not available" ("Nicht verfügbar") with the sentence "You cannot open this area." and a link "Go to the start page" when the member cannot open any section of the target scope (`closed`); it shows "Settings could not be loaded." with a "Try again" button when the capabilities request failed (`failed`; the button refetches the capabilities, and refreshes the identity too when the failure was a 401 after session expiry). The fallback to the first area of the scope the member can open stays (P5-D5). No old page renders any more. An address that is not an old address (center addresses, `/account/confirm-email`, module pages) is left alone. An old project address of a project the member does not have shows the shell's own not-available or not-found answer. A system administrator who is not an owner of the organization and opens `/o/:id/settings` lands on `/manage/system/organizations/:id` (P54-D4; search and hash dropped); the organization's connections and AI panels are no longer reachable for them.
- **Links:**
  - The API sends center addresses (P54-D7): `apps/api/src/platform/management/links.ts` builds them (`projectCenterLink`, `moduleSectionLink`, `inProject`, `aiBudgetLink`, `googleDriveReturnLink`) and each module keeps its own constants. Budget signals, provider budget and spending-authority attention items go to `ai/budget`; the Marketing publishing-rules item to `modules/marketing/policy`; the Finance items to `modules/finance/mailboxes` and `modules/finance/currencies`; the Social account item and notification to `integrations/social/accounts`; Marketing's "resume project" recovery and its Telegram button to `overview`; the Google Drive callback to `/manage/p/:id/integrations/google-drive?googleDrive=ready` or `choose-root` (absolute with `APP_ORIGIN`). Attention items keep their `navKey`.
  - The web's own links name the center directly (`projectCenterHref` in the shell context, `manageHref`, the table `admin-places.ts` for the administration sections): assistant and account links, the budget notice, the Drive page, Support action requests, Marketing's overview and policy editor, the system section's links, the exception texts and the agent permissions note (now `ai/agents`). A link whose address comes from data (stored notification links, old relative attention links) still maps through the table; a link that already starts with `/manage/` is passed unchanged (and the assistant's cross-project link helper no longer double-prefixes it).
  - The fixture `apps/api/tests/fixtures/center-links.json` lists every address the API sends; `apps/api/tests/center-links.test.ts` compares the producers with it (`UPDATE_CENTER_LINKS=1` rewrites it) and `apps/web/src/platform/settings-center/api-links.test.tsx` resolves each one over the real section registry (an owner's capabilities, all modules shown): each must end on an existing section, and a link that names a section must equal that section's id. The Drive callback address is checked in `drive-callback.integration.test.ts`.
  - Stored notification links and messages already sent are not rewritten (P54-D5); a Google Drive sign-in started before the delivery still returns to the old callback address, which the table resolves. The Social OAuth return keeps landing on the module's accounts page, which forwards to the center (P54-D6).
- **Texts:** a text that sends the reader to a place names it as the center shows it ("Administration & settings → <area> → <section>", German "Verwaltung & Einstellungen → …"), and a text that already links to the place loses the path words. The rule is pinned by tree scans: `scripts/place-words-scan.ts` is the one scanner, used by `apps/web/src/platform/settings-center/place-words.test.tsx` (web sources) and `apps/api/tests/center-links.test.ts` (API sources); both have self-tests. They flag "Settings → ", "Einstellungen → " and "in the administration" style phrases unless the phrase continues a path that starts with the center's name; two exact link labels of the Social accounts view ("Open organization settings") are the only allowlisted literals. The changed sentences (33 in the first pass, 62 web literals and one API literal flagged by the scans and fixed in the second, eight more in the last wave) are listed in the local review ledger, which is git-ignored.
- **One-release constant (ruling R54-5, a deviation from P54-D2):** `/api/me` still sends `settingsCenter: "on"` (comment in `apps/api/src/server.ts`; named in `docs/API_CONTRACT.md`). A browser tab that still runs the previous web bundle after the deploy reads that field after its next `/api/me`; without it that bundle would treat the center as off and show "not found" for an open `/manage` page. Nothing in the new bundle reads it. It is to be removed in the next delivery; that removal is one follow-up.
- **Decisions and rulings:** P54-D1 to P54-D7 and R54-1 to R54-5 are listed in [SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) §10. R54-1: Task 3's absence test reads the module's export names. R54-2: the stale Drive callback sentence in `docs/API_CONTRACT.md` was fixed with the API change. R54-3: Finance's empty-state "Open settings" keeps the table's target (the project overview); a Finance section would be a behaviour change and is a follow-up. R54-4: the scoped re-review of Task 8's fix was folded into the whole-branch review. R54-5: above.
- **What changes for users at delivery, compared with production today (`on`):**
  - Where an old page used to stay, "Not available" shows: a member without any section of the target scope (a non-administrator on `/admin`, an invitee on `/o/:id/settings`, a member on the old settings or connectors address of a scope they cannot open). A failed capabilities request shows an error with "Try again" instead of the old page.
  - A system administrator who owns no part of an organization lands on that organization's system page instead of the old organization page; a foreign organization's connections and AI panels are not reachable for them. A foreign project and an unknown project are not shown, as before.
  - Link targets became more exact (budget, publishing rules, Finance mailboxes and currencies, Social accounts, Google Drive, agent permissions, "resume project"), and links the API sends no longer pass through a redirect.
  - Reworded texts that name settings places (emails, briefings, Telegram messages, hints, blockers, tooltips); the old project page, the old keys modal and the "AI providers" panel are gone.
  - Nothing else: the sidebar entry, the user menu, the redirect table, every panel and every write path are as with `on` today.
- **Verification (controller, 2026-11-13, local):**
  - Whole unit and integration suite on a fresh worktree test database, at 41449fa9 (the commits after it are this document set and a rename of three files): 673 test files passed, 1 skipped; 7832 tests passed, 7 skipped, 0 failed.
  - After the rename (649c6dd6): the shell's unit tests (17 files, 182 tests), type checks at the root and in `apps/web`, source and boundary check, both compose checks, secret scan, framework check (0 errors) and the web build passed. Against `main` the branch changes no schema, migration, grant script, package manifest or lockfile.
  - Whole browser suite on fresh seeds at 649c6dd6: with the CI flags (ADMINISTRATION, ACCOUNT) 51 passed, 36 skipped, 0 failed; with ADMINISTRATION, ACCOUNT, CONNECTIONS, MODULES 55 passed, 32 skipped, 0 failed. The skips are the specs' own feature gates and the two seeded-stack skips (no attention item with a settings link; Social not installed).
  - Walk by hand over twelve old addresses in both flag sets: each ends on its center section with one history entry and no write; without the connections flag `/admin/ai` and `/o/:id/settings#assistant-budget` end on the scope's overview (first open area), with it on `system/ai` and `ai/budget#assistant-budget`. The sidebar shows the module's settings link and the one entry "Administration & settings" ("Verwaltung & Einstellungen" in German); 390 px has no horizontal scroll.
  - Reviews: one per task, a whole-branch review ("ready to deliver", no Critical or Important finding), one fix wave and its re-review.
  - Not checked locally: the six module specs that skip by their feature gates (their center addresses pass as rows of the redirect walk), a real Google Drive round trip, a stored notification or a sent Telegram message with an old address, and a browser tab on the previous bundle across the deploy.
- **Review and implementer runs (not the controller's acceptance):** each of the eight code tasks had its own review (tasks 1, 7 and 8 each needed one fix round); the whole-branch review traced no blank screen or loop, found nothing lost with the shells, confirmed that all six management routes are self-protected and that no route was removed, and its minors were fixed in one wave (`41449fa9`) with a scoped re-review dispatched. Implementers' runs, as the ledger records them: whole web unit suite at the last commit 196 files, 2019 tests passed; root and `apps/web` type check, source and boundary check (0 new violations) and the web build passed; the API integration files touched by each task passed (among them the access matrix, 7 tests, and the RLS matrix, 19 tests, with no fixture change); both compose checks and `pnpm api:generate` (no diff) at the flag commit. Browser runs on the local stack with the module flags (spec results passed/skipped): `settings-center-on.spec.ts` 13/2 twice, `settings-center.spec.ts` 13/3, `settings-center-ai.spec.ts` 3/2, `navigation.spec.ts` 6/1, `workspace.spec.ts` 7/1, `administration.spec.ts` 1/0, `chat.spec.ts` 10/0, recorded before the later fix rounds (the ledger records no browser run after them); six module specs skip here on their own gates. The whole suites, the whole browser suite and the hand walk are the controller's.
- **Commits** (grouped so a part can be reverted alone, P54-D1): links `7d9e7034`, `bfaa0ea1`; old addresses `28553651`, `740f355c`, `858aecd2`; deletions `6da70072`; flag `b2e0e6fa`; texts `2815e5bd`, `a4606b9f`; browser tests and CI `0ed447e0`, `691269db`; final review items `41449fa9`.
- **Known limits and parked minors:**
  - Guard blind spots (M-6): the producers in the links fixture are listed by hand, and the link and text scans cover `apps/api` and `apps/web` sources only.
  - `/admin` for a non-administrator shows "Not available" while `/manage/system` shows "not found" (accepted, P54-D3). A legacy address (`/settings`, `/connectors` without a project) stays in place on `closed` and `failed` instead of navigating to its project address first.
  - Task 2 test minors: the `onRetry` test is fragile, and one failed render is possible after the retry click.
  - `statesSettled` and `lastStates` are not cleared on sign-out (as before the branch).
  - After "Try again" led to a new sign-in (expired session), the center can show its error message for one frame before the section loads (found by the re-review of the fix wave; a one-line follow-up).
  - Two texts name only the system's "Central connections" although the connection can also be an organization's: the Issues text about an invalid GitHub App connection and the Marketing blocker about a missing AI key. They are true for a system connection and incomplete otherwise (wording for Mario).
  - Thin browser coverage: the order of the center's section list and its history behaviour are not pinned in a browser; the sidebar being identical and the AI panels' order in the center are not pinned by a test.
  - Scan weaknesses: "The administration" as an actor is deliberately not flagged; the tab titles "AI & budget" in `platformSettingsTabs` are never rendered and were left; some code comments still say "Settings → AI & budget" (agent mandates, spend policy, Marketing, the API's spend policy); the scan allowlist of two exact labels.
  - Finance's empty-state link leads to the project overview, not to a Finance section (R54-3).
  - The phase 5 known limits that this plan excluded stay as they were (M-2 and M-5 to M-8, N-1 to N-3 of phase 5; mailboxes shared across projects, D-5; the D-8 confirmation copy).
- **Security / privacy / operations:** no new route, no access change. The redirect never writes and decides only with the member's own capabilities; `/api/management/*` keeps authentication and its own checks (401 without a session). The web follows a stored link that starts with `/manage/` only after the same character check it applies to every stored link (`safeLink`: an Orbit path, nothing that browsers read as another host); stored links keep their old form.
- **Deployment / rollback:** delivery is a push to `main`, with Mario's approval; no schema hash is needed. After delivery: Coolify deployment finished and healthy, `/api/setup` 200, `/api/management/capabilities` 401 without a session, and an old address forwards in production (Mario's session). Rollback is a revert of the delivery's commits (grouped as above, so a part can be reverted alone); there is no flag any more to set back. The variable `ORBIT_SETTINGS_CENTER` in Coolify is unused and can be deleted by Mario after the delivery is accepted (a revert brings the flag back with its default `off` unless the variable is set). An older browser tab keeps working until it reloads, because `/api/me` still carries the constant and no API route that an old page used was removed.
- **Open points for Mario:** (1) whether GitHub branch protection requires the deleted CI job `browser-settings-center-on` (if it does, that required check has to be removed there; the ledger could not check the GitHub setting); (2) the wording review of the changed sentences (about ten of them name a path with "your organization" or only a module, or rely on an adjacent link); (3) deleting the unused variable in Coolify after the delivery; (4) the removal of the `settingsCenter` constant in the next delivery.

## AI image labelling "KI erstellt" and central provenance (2026-11-13, branch `claude/ai-image-labeling`; delivered to `main` 6063c147; flag `on` in production since 2026-11-13 14:36 UTC, not live-accepted)

[ADR 0028](adr/0028-ai-image-labeling.md), guide [AI_IMAGE_LABELING.md](AI_IMAGE_LABELING.md). Risk high (new table with RLS, publish gates on every outbound image path, privacy of embedded metadata). Environment: production. Delivered to `main` (fast-forward 1f175af9 → 6063c147) on Mario's approval 2026-11-13; schema hash `299e837a687348f7a27ea24b8c3633341ee6109a95cce3a415f2a7700a0332b1` set in Coolify before the push. The flag `ORBIT_AI_IMAGE_LABELS` defaults to `false` in code and is `true` in production (see Production below). No new dependency (sharp 0.35.5 already present).

- **Engine** (`packages/creative/src/ai-label.ts`): exact text "KI erstellt" from fixed vector glyphs at the bottom right of the finished image, size and margin relative to the short side, automatic contrast (≥ 4.5:1 against the worst 5 % of the plate), protected boxes (logo, plate, copy, product) and safe insets, idempotent, IPTC `DigitalSourceType` + Orbit fields in XMP (PNG, JPEG, WebP), C2PA detection (PNG `caBX`, JPEG APP11, WebP `C2PA`), pixel verification with a geometry guard against forged boxes.
- **Central record** (`ImageProvenance`, platform, FORCE RLS, app role `SELECT`/`INSERT` only) and service with the publish gate (`apps/api/src/platform/provenance/`).
- **Creation**: raw generation (unlabelled source, C2PA kept), Creative Studio renditions, brand banner, template render, labelled derivatives for raw art attached to posts, Marketing uploads that declare AI, Social ingest.
- **Gates**: Marketing preflight (no audit), Marketing export for Postiz, Social handoff, draft handoffs and content bundle, Postiz verification, Social validation and Social delivery before every network send.
- **Verification (controller, final head)**: full `vitest run` 667 files / 7811 tests passed, 7 skipped, 0 failed (1703 s, this worktree's own test DB); `tsc --noEmit` for root and `apps/web` clean; `source-check` and import boundaries clean; `next build` of `apps/web` passes; `pnpm test:coolify-compose` checks pass. End-to-end test `apps/api/tests/ai-label-e2e.integration.test.ts` drives generation → provenance → label → media library → Social delivery to a faked Facebook/Instagram → export, plus legacy negative cases.
- **Review**: an independent review found two high defects (CPU cost of a forged label box; self-check failing on two-tone backgrounds) and five medium/low ones; all fixed with tests (commits `7204c935`, `30f60134`, `64ad8bd2`).
- **Production (2026-11-13)**: the first webhook deploy (11:11 UTC) ran in parallel with an Orbit Webmail build of the same push and hung VM102 for about 1 h 20 min (worker, then API down; Coolify unreachable) until Mario restarted the VM. The Orbit image had built completely; the hang was host load, not the change. A BuildKit cache layer damaged by the hard restart then failed the backup image build (`exec /bin/sh: exec format error`); after `docker builder prune -af --filter type=regular` the deploy finished at 14:34 UTC (migration applied: api and worker start only after `migrate` succeeded), health `ok`. `ORBIT_AI_IMAGE_LABELS=true` set in Coolify and redeployed at 14:36 UTC, health `ok`. Before switching on, a read-only check found no scheduled or pending Social posts in any project for the next 30 days. Builds are decoupled since `bed610c6` (Webmail watch paths, one build at a time). Not live-accepted yet: the first real labelled post (FamilyPlan daily run) is still to be observed.
- **Open**: older Social library media (before the flag) cannot be recognised as AI (decision pending); C2PA not re-signed (needs certificate and `c2pa-node`, separate approval); browser e2e not run (UI change limited to error texts).

## System & Administration V2, phase 5: flag `on`, module sections, public access (2026-11-12, branch `claude/settings-center-phase-5`; delivered to `main`; flag `on` in production since 2026-11-12, not live-accepted)

Plan [SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) §5.3 and §10, implementation plan [2026-11-12-settings-center-phase-5.md](superpowers/plans/2026-11-12-settings-center-phase-5.md), [ADR 0027](adr/0027-settings-center.md). Risk medium (changed write paths on public keys: the revoke path and two Support flows, "Widget key" and removing the widget channel). Environment: local, delivered to `main` on 2026-11-12 with Mario's approval. No schema, migration, dependency, role or permission change; no stored setting or data is deleted. The production flag `ORBIT_SETTINGS_CENTER` was `off` at delivery and is `on` since 2026-11-12 18:47 UTC (see Production below). Row 5.4 (API-sent links, removal of the old pages and of the flag) is implemented on its own branch and not delivered; see the entry "System & Administration V2, row 5.4" at the top of this document.

- **What the flag value `on` does (nothing changes with `off` or `preview`):**
  - Old settings addresses open their section of the center (`/admin…`, `/o/:id/settings`, `/account…`, `/p/:id/settings` with `?section=` and `?googleDrive=`, `/p/:id/connectors`, the Social accounts return with `connected` or `error`, and the legacy `/settings…` and `/connectors`), with one history entry, search and hash kept where the table keeps them. The rows and the differences from the printed table are in SYSTEM_MANAGEMENT_V2.md §5.3.
  - The redirect needs the member to be able to open the target (P5-D5): without the target area it goes to the first area of that scope they can open; if the scope is not available to them, the old page stays. While capabilities load a loading screen is shown.
  - The sidebar has one entry "Administration & settings" and no Connectors entry; the user menu has that one entry; links built through the workspace's link helpers (the workspace, the attention list and the module pages) to old settings addresses are written as center addresses (the same table, so links and redirects agree). The raw links listed under M-3 (among them the assistant's) are not rewritten and rely on the redirect.
  - A module group's sidebar "Settings" link opens the module's own section (`/manage/p/:id/modules/<module>/<section>`, the center's id rule), so Webmail's link opens its section and not the integrations catalog (P5-R6).
  - The redirect decides on the location of the committed navigation: during a client navigation the browser still shows the previous page's search and hash until the commit, so an old address that may map waits one render and is decided after the commit. Reaching `/o/:id/settings#assistant-budget` from a center page lands on the budget section, and a previous page's search no longer reaches the target (P5-R6).
  - The redirect's loading screen renders inside the assistant provider, the root of every page, so a client navigation that waits for its location (or a redirect) keeps the assistant mounted (an open panel, an unsent draft and a running reply survive; N-1 below names the case in which the reply's stream does not), and a waiting render starts no capabilities request of its own.
  - After a failed module-states load, links and the redirect count a module as shown exactly when the shell shows it (every module but an opt-in one), so Marketing's "Settings" link keeps leading to its section while the failure lasts (P5-R6).
  - The Social accounts page forwards an OAuth result to the center section and otherwise shows the live accounts and a link; the Knowledge "GitHub App" tab shows whether the App is configured (owners) and a link. Neither shows an editor.
- **Module settings sections** carry their own descriptions and search words. This shows only in the center, that is under `preview` and `on`; with `off` nothing shows it.
- **Changes that reach production in every flag state once the branch is delivered:**
  - Revoking a public key releases the module's reference in the same project transaction: a Support inbox forgets its widget key (audit `support.inbox.widget_key_released`). A revocation is never refused because a module uses the key; a failing release revokes nothing.
  - Support's two key flows ("Widget key" and removing the widget channel) now forget or replace the inbox's key before revoking, and tolerate only `NOT_FOUND` and `OWNER_REQUIRED` from the revocation; any other error surfaces.
  - `GET /api/projects/:projectId/public-keys` carries `usedBy` per key (`{moduleId, label}` or null; for Support the inbox name). OpenAPI is unchanged; `docs/API_CONTRACT.md` describes the answer.
  - The public keys panel and the keys modal on the old project page read German for German members and ask before revoking, naming the user of the key. The old modal's German view was English before; this is a text change on an old page.
  - Support's inbox form and Finance's mailbox section say "Mailboxes are added and checked in the project's connections." ("Postfächer werden unter Verbindungen angelegt und geprüft.") and link to the project's connections (the old connectors page with `off` and `preview`, the connections section only with `on`). Finance's "no mailbox yet" text names the same place: "No e-mail connection yet. Connect a mailbox in the project's connections first." ("Noch keine E-Mail-Verbindung. Verbinde zuerst ein Postfach unter Verbindungen."); it replaces the wording "…under Integrations first." ("…unter Integrationen."). Finance's mailbox hint no longer ends with its own "Add mailboxes under Integrations." sentence, which the note replaces.
  - `useResource` returns an additional `errorPath` (the path an error belongs to); existing callers are unaffected.
- **Center sections new in this phase, by flag value:** the project's "Public access" section (`integrations/public-access`, capability `project.integrations`, owners list keys) and Knowledge's "GitHub App" section (`integrations/knowledge/github`, only while the installation's Knowledge workspace feature is on) appear with `preview` and with `on`, because the center shows them from its section lists; the profile section no longer names public keys or shows the keys button in the center under `preview` too. The state-and-link pages (Social accounts, Knowledge GitHub tab), the redirects, the navigation and the link mapping appear only with `on`. The old project page keeps its keys button and modal.
- **Deviations and rulings:** P5-D1 to P5-D6 and P5-R1 to P5-R7 are listed in [SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) §10. P5-R2 differs from the spec's table (connectors lands on the connections section); P5-R4 added an optional `feature` to an integration contribution; P5-R7 words the English mailbox sentence without a page title, because the old page is titled "Connectors" and the center section "Connections".
- **Browser acceptance (implementer runs; `apps/web/tests/settings-center-on.spec.ts` plus the adapted specs):**
  - Measured at commit 7d8cecc6, before the final fix wave: with `on` and the flags ADMINISTRATION, ACCOUNT, CONNECTIONS, MODULES on a fresh seed, the new spec 9 passed and 2 skipped twice and the whole suite 51 passed, 37 skipped, 0 failed. With the CI flags and `on` (ADMINISTRATION, ACCOUNT): 48 passed, 40 skipped, 0 failed. With `preview` (the same four flags): 47 passed, 41 skipped, 0 failed. The new spec walks 24 old addresses with the CI flags and more with the module flags, each landing on its section with one current navigation entry, one history entry and no write. A whole web unit suite run by the Task 3 implementer: 184 files, 1915 tests passing (before the later tasks).
  - The final fix wave's own runs (implementer): round 1 (code commit 0092028f): `settings-center-on.spec.ts` 10 passed, 2 skipped twice, `navigation.spec.ts` 6 passed, 2 skipped, web unit tests under the touched folders 88 files, 998 tests passed. Round 2 (commit a03410dc): `settings-center-on.spec.ts` 11 passed, 2 skipped; `navigation.spec.ts` 6 passed, 2 skipped; web unit tests under `platform/shell/`, `platform/settings-center/`, `modules/finance/` and `components/` 74 files, 735 tests passed. These are runs of single specs and folders, not whole suites.
  - Whole-suite runs at the final head are the controller's and are recorded in the verification entry. An early whole-suite run with `on` and all flags, started on 3228e377 while round 2 edits were in the working tree, gave 52 passed, 37 skipped, 0 failed; it overlapped with those edits and is an early signal, not the acceptance.
  - The new spec's scenario "a client navigation that waits for its location keeps the assistant mounted" proves in a browser that across an app-router navigation to the project's Social accounts path the assistant status request is read zero times (it was read twice before the round 2 fix). That an open assistant panel, an unsent draft and a running reply survive is argued from the code only: the local stack does not offer the assistant, so none of the three was seen in a browser.
- **Verification (controller, 2026-11-12, local, on the final tree; the unit and integration run on 870462bd, the browser runs on d257dfc7, which differs from it only by a test comment and this document):**
  - Whole unit and integration suite on a fresh worktree test database: 650 test files passed, 1 failed, 1 skipped; 7565 tests passed, 1 failed, 7 skipped. The failed test is `social-media-mcp.integration.test.ts` "stores one image when identical calls arrive at the same time" (`SOCIAL_MEDIA_BUSY`), a load-sensitive test that other checks ran beside; the file alone passed three times (26 of 26), and this branch changes neither Social's API code nor that test.
  - Type check at the root and in `apps/web`, the web build, the source and boundary check, both compose checks, the secret scan and the framework check (0 errors, 0 warnings) passed. Against `main` the branch changes no schema, migration, grant script, package manifest or lockfile.
  - Whole browser suite, each on a fresh seed: with `off` (flag ADMINISTRATION) 28 passed, 62 skipped, 0 failed, the same 28 as before this phase; with `preview` (ADMINISTRATION, ACCOUNT) 44 passed, 46 skipped, 0 failed; with `on` (ADMINISTRATION, ACCOUNT, the CI job's set) 49 passed, 41 skipped, 0 failed. With `on` and the flags ADMINISTRATION, ACCOUNT, CONNECTIONS, MODULES the new spec passed twice with 11 passed and 2 skipped (the attention and the Social scenario skip on the seeded stack). A first `off` run without the flag ADMINISTRATION failed one test that needs it for an invitation (26 passed, 63 skipped, 1 failed); that was the controller's configuration, not a finding.
  - Walk by hand over twelve old addresses in each stage (project settings with and without `?section=`, the connectors page, organization settings with and without `#assistant-budget`, the account page, `/admin`, `/admin/ai`, the legacy `/settings` and `/connectors`). With `off` and `preview` every address stays on its old page (the two legacy addresses forward to the project pages as before), the sidebar keeps "Marketing Settings", "Connectors" and "Settings", and the old pages send no management request and no write. With `on` every address ends on its center section with one history entry and no write, the sidebar shows the module's settings link and the one entry "Administration & settings" ("Verwaltung & Einstellungen" in German), and 390 px has no horizontal scroll. With the CI flags `/admin/ai` and `/o/:id/settings#assistant-budget` end on the scope's overview, because the system and organization AI areas are open only with the connections flag (the P5-D5 fallback); with CONNECTIONS on they end on `system/ai` and `ai/budget#assistant-budget`.
  - After the merge with `main` (Ads A3, 30 commits, no conflict; no schema, migration or package difference to `main`), on the merged tree: whole unit and integration suite 7699 tests passed, 1 failed, 7 skipped (the same `social-media-mcp` test; alone it passed in 6 of 7 runs; the branch has no difference to `main` in Social's code or that test); type checks, source and boundary check, both compose checks, secret scan and web build passed; whole browser suite with `off` (ADMINISTRATION) 28 passed, 62 skipped, 0 failed. The framework check reports one error that comes from `main`: the Ads A3 plan names a test support file by a path without its `apps/api/` prefix; it is not part of this phase and was left as it is.
  - Not repeated on the final tree: the check that no old page heading shows during a redirect (done by hand before the final fix wave; the spec's redirect rows and the round 2 re-review cover the loading screen since).
- **Known limits and open findings:**
  - The key revocation is not atomic: the key row is written over a separate connection as the last step. A failed commit after it leaves the key revoked with the inbox still pointing at it; a second `POST …/public-keys/:keyId/revoke` releases the reference, but the keys page shows no Revoke button for a revoked key, so in the interface it is repaired through Support's "Widget key" or by removing the widget channel.
  - Inside "Widget key", a failed revocation of the old key leaves the new key without a user; it shows on the keys list with no user.
  - A Support settings manager who is not an owner can clear the inbox's pointer by removing the widget channel, but cannot revoke the key; an owner revokes it under public keys.
  - The new CI job `browser-settings-center-on` (its start step, stage guard scripts/e2e-stage-check.mjs and suite step) has not run in CI yet; it relies on a background process surviving into later steps.
  - Not proven in a browser (unit tests only): the keys list with keys (the public ingress is off on the local stack), the Knowledge GitHub section and the Knowledge tab summary, the Social accounts summary and the forward, the mailbox notes in Support and Finance, and the redirect of the moved key `policy` while Marketing is off. The attention scenario and the Social scenario of the new spec skip on the seeded stack (no attention item with a settings link; Social not installed). Before the final fix wave (at 7d8cecc6), the controller checked by hand with `on` that no old page heading shows during four redirects and that 390 px has no horizontal scroll.
  - Deferred minors: `redirects.ts` imports the client file `settings-nav.tsx`; `validateModuleSections` runs in tests only and does not check that an id's first segment is the section's module; no click-level test of confirm then revoke; `statesSettled` records a failed refetch as failed even after an earlier success; the Finance mailbox link also shows to non-owners; the Social summary lists live accounts only (archive, last check and write verification are in the center section); the CI wait loops cannot fail on a timeout (the guard step covers the new job); the guard script's `fetch` has no timeout.
  - Final review minors, not fixed (known limits):
    - M-1: the Drive page's "to settings" link (a plain link, full reload) and Social's "open settings" for an app not granted to the project land one level above the exact section (the integrations catalog, the organization's overview); one more click reaches it.
    - M-2: a settings link shown to a member without the target area (for example the AI area for an editor) leads to the section, which says "not permitted", while the same address typed in falls back to the first open area.
    - M-3: a few raw links (the assistant panel's and page's "My context", the account page's assistant link, the personal context's back link, the assistant's budget notice) bypass the link mapping and rely on the redirect: each shows a loading screen on the way.
    - M-5: two concurrent "Widget key" requests can leave a live key that no inbox points at (also before this phase).
    - M-6: a key revoked between creating the new widget key and writing the inbox's pointer leaves the inbox pointing at a revoked key; the next "Widget key" heals it.
    - M-7: two revocations of the same key racing (keys page and an inbox update) can write a second `public_key.revoked` audit entry and overwrite the first `revokedAt`.
    - M-8: a revoked key has no Revoke button, so an inbox that was left pointing at a revoked key before this change is repaired through Support's "Widget key" or by removing the widget channel, not on the keys page. A read-only production check for such inboxes is Mario's.
    - M-10: with `on`, a member with no scope at all (only with `ORBIT_ACCOUNT` off and no project) gets a user-menu entry that leads to "not found".
  - Minors from the re-review of the final fix wave's second round, not fixed (all with `on` only):
    - N-1: the assistant stays mounted during a redirect, but its workspace is taken from the address. On a redirect between an organization's old settings address and its center address, when the member's last project belongs to another organization (or there is none), the workspace changes for the loading screen and back: the assistant status is read again, the bubble and panel disappear for a moment and a running reply's stream is dropped. An unsent draft and the open state survive. The workspace derivation is older than this phase.
    - N-2: the assistant's bubble, and an open panel, show around the redirect's loading screen, which was bare before; on a phone the bubble moves down and back for one render when the redirect starts on a project page.
    - N-3: the shell renders once more when the known address changes between a center or mapped address and any other page.
  - Wording chosen by the controller, for Mario to change: the German texts of the public keys panel and modal, the German hint on allowed origins, the section descriptions of the modules, the mailbox sentences and links, the Social and Knowledge state sentences, and the label "Administration & settings" for the one sidebar entry (the user menu's existing label).
- **Production:** on `main` since 2026-11-12 18:35 UTC (deployed with the flag `off`); the changes listed above for every flag state are in force from that deploy. Before delivery the branch was merged with `main` (Ads A3) and checked again, see the last verification line. On Mario's instruction the flag was then set in Coolify and the application redeployed: `preview` at 18:39 UTC, `on` at 18:47 UTC; both deployments finished and the application is healthy. Checked from outside without a session: `/api/setup` answers 200 and `/api/management/capabilities` answers 401 (404 while the flag was `off`). Not checked in production with a session: the redirects, the navigation and the OAuth returns; the regression walk over old links is Mario's, so `on` is live and not yet live-accepted. Next: row 5.4, implemented on its own branch (see the top entry). Rollback: set the flag back to `preview` or `off` and redeploy; the key release and the German texts are reverted only with the branch's commits; no data or schema to undo.

## System & Administration V2, phase 4: central AI configuration (2026-11-12, branch `claude/settings-center-phase-4`; delivered to `main` with the flag off; flag `on` since 2026-11-12, see phase 5)

Plan [SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) §5.9 and §9, implementation plan [2026-11-11-settings-center-phase-4-ai.md](superpowers/plans/2026-11-11-settings-center-phase-4-ai.md), [ADR 0027](adr/0027-settings-center.md); replaces phase D of [ai-central-management.md](plans/ai-central-management.md). No schema, migration, dependency, role or permission change; no change to routing, key rules, budget enforcement or the route version. The one changed write path is additive (`expectedVersion` on the AI profile `PUT`). Environment: local. Everything new is behind `ORBIT_SETTINGS_CENTER` (`off` in production); the organization and system AI areas also need `ORBIT_CONNECTIONS`, and the sections word their notices by `ORBIT_AI_CATALOG`, `ORBIT_AI_DEFAULTS` and `ORBIT_AI_ORG_BUDGET`. The safe-save fixes also reach the old pages, on purpose.

- **Built, API:**
  - The project view `GET /api/projects/:projectId/openai-configuration` carries `stored`: the fields a dialog may write, as saved (null for a project without a saved row).
  - One read of a project's AI layers (`aiConfigurationState`, `platform/ai/effective-configuration.ts`), shared by the MCP model view and the settings center.
  - `GET /api/management/projects/:projectId/ai/effective` (project owners): every value with `stored`, `effective` and `origin`, task routes with `explicit`, keys with their connection's label and status, provider budgets, and a three-state readiness per provider (stored, verified, ready) with reasons. Origins follow the runtime's merge (P4-R5); the image key follows the text key as image calls do.
  - `GET /api/management/organizations/:workspaceId/ai/projects` (organization owners): per business project the routing mode, overrides, own keys and spending authority; `unreadable` counts projects whose read failed (P4-R6).
  - Both new management routes have a row each in the access matrix, regenerated OpenAPI and client, and an entry in `docs/API_CONTRACT.md`.
  - `GET /api/management/capabilities` carries `flags: {connections, aiCatalog, aiDefaults, aiOrgBudget}` (P4-R2).
  - `PUT /api/admin/ai/profile` and `PUT /api/organizations/:workspaceId/ai/profile` take `?expectedVersion`; a stale save answers 409 `AI_PROFILE_VERSION_CONFLICT` and stores nothing.
- **Built, web:**
  - Project AI area at `/manage/p/:id/ai/{overview,providers,models,budget,usage,agents}`: the overview shows the routing mode (and, for a project on the standard while neither the organization nor the system has set one, says so, P4-R12), the exceptions, the readiness per provider and every value with an origin badge ("Exception" only where the API lists one, P4-R7; readiness marks with "yes"/"no" for screen readers, P4-R8); the other sections mount the panels of the old AI tab one per section, with the models' "Models, prices and task routes" in a disclosure that is read-only while the project follows the standard. The project link panel is gone.
  - Organization AI area at `/manage/o/:id/ai/{standard,models,budget,usage,projects,advanced}` and system AI area at `/manage/system/ai/{standard,models,advanced}`: the existing panels one per section, `advanced` (the AI profile editor) in a closed "Advanced" disclosure, an "affected projects" notice before each save that says how many projects it touches (count-neutral wording, P4-R11; route-only wording while standard models are off, P4-R10), and the organization's projects list (project names as stored) with the model choice, own keys, overrides and spending authority per project (P4-R9 when a project could not be read).
  - Module AI ceilings as a contribution (`WebModule.aiCeilings`: Finance, Issues, Support, Work), listed read-only with links in the project's budget section (P4-R1).
  - German and English for every new text (`settings-center/ai/texts.ts`).
- **F-8 save risks (safe-save work, Tasks 1 to 4):**
  1. A first save freezes environment values into the project. Not fixable without changing what a first save is (it must create a whole configuration). Guarded: every form that writes the model, provider or routing section of an unsaved project (OpenAI and Claude dialogs, provider budget, task routes, models and prices, the setup wizard's key and models steps, the model choice form for "Organization standard" and a preset) shows a required, unticked first-save confirmation with the consequence and sends no request without it (P4-R13, review I2). Two wordings (review I3): the forms that show models, prices or tiers say these are copied; the Claude dialog, the provider budgets, the wizard and the model choice say that the settings are created without models and prices of their own and that inherited values can stop applying. P4-R3: the Claude dialog's first save still sends the view's Claude tiers when its tier fields are empty.
  2. The effective `defaultProvider` was saved as stored. Fixed: the dialogs read `view.stored`.
  3. Hidden task routes were deleted. Fixed: the task-route dialog, the model choice and the organization and system standard keep the stored route of every task they do not show.
  4. Writing preselections. Fixed: catalog apply and "price checked today" unticked; Claude tiers empty and sent only when all three are filled, or the suggested tiers when the member ticks "Add the suggested … and tiers" and no tiers exist (review I1); a provider budget without a stored one empty and required; a stored value a select no longer offers joins its options (the OpenAI dialog's image model; review I4: the standard models form's image and task models and the model choice's task models), and the standard models form offers "Change" only after the models list loaded and shows its error.
  5. The setup wizard replaced an existing spending authority (budget preselected at USD 10) and its key step was an unconfirmed first save. Fixed: the budget step exists only for a project without an authority and starts empty; the key step carries the first-save confirmation; the models step keeps existing per-task overrides.
  6. Re-saving a monthly spending authority restarted its year. Fixed: a monthly choice with an unchanged amount sends nothing while the stored window is open; an expired monthly authority, and every re-save of "test" or "off", is sent and opens a new window (review C1: the first fix also skipped those, so an expired authority could not be renewed with the same choice); a changed amount says that day and run limits are derived anew and a new year starts; without a record the choice starts empty.
  7. The profile editor wrote a stale copy (standard included) back; a half-filled route or tier set removed it. Fixed: `expectedVersion` (409 on a stale save) and form errors for half-filled sets.
  8. The organization budget `PUT` replaces monthly amount, provider caps and credits together. Not fixed, on purpose: the one form shows all three and is mounted whole, so nothing is lost today; a characterization test pins the full replace so a later split cannot drop a part unseen.
- **Deviations from the plan:** rulings P4-R1 to P4-R13, listed in [SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) §9.
- **Open findings:**
  - Pre-existing, outside this phase: two simultaneous first saves of the system AI profile can create two system rows (a NULL `workspaceId` is not unique in Postgres); `saveProfileDefaults` reads and writes the profile without a version, so a standard save racing a profile editor save can overwrite it; an image call served by a connection granted only for `text` (image falls back to the text key) is, by a code reading not verified at runtime, not charged to that grant's and connection's budget counters (the grant lookup uses purpose `image`), which needs a decision; a monthly spending authority chosen with an empty amount sends a monthly budget of 0; unverified whether the prefilled amount of a platform record always equals the record's amount (if not, an untouched save still sends).
  - Of this phase, for Mario: Claude and OpenAI tier ids show raw in the German view ("Claude-Stufe: quality"); the wording of these copy keys was chosen by the controller: `markYes`, `markNo`, `standardNone`, and the count-neutral notices `affectedOrgProfile`, `affectedOrgRouteOnly`, `affectedOrgCatalog`, `affectedSystemProfile`, `affectedSystemRouteOnly`, `affectedSystemCatalog`, `projectsUnreadable` (P4-R11). The first-save hint ("From then on the environment's key no longer serves it") is exact for the OpenAI key always and for the Claude key only under key rule v2 (`ORBIT_AI_KEY_RULE_V2`); under rule v1 the environment's Claude key still applies after a save. The wording of the second first-save hint (`settings`) and of `defaultsOff`, `affectedOrgProfile`, `affectedOrgRouteOnly` and the models read-only note was chosen by the controller (P4-R13).
  - Final review minors left open: the old pages `/admin/ai` and `/o/:id/settings` answer 409 to the profile editor's next save after a standard save or clear on the same page until reload (Minor 1); Claude tiers cannot be removed (clearing all three keeps them, Minor 2); `/ai/effective` answers 500 when a stored key cannot be opened, where the old view degrades (Minor 4); a project on a preset edits task routes and sees a stored default provider that do not apply (Minor 9); `flags.connections` and `flags.aiOrgBudget` are sent and never read by the web (Minor 10).
  - Known limitation: an open monthly spending authority cannot be extended with the same amount, because an untouched save sends nothing; choose another profile or amount first, or wait until it has expired.
  - Deferred minors: the MCP model read issues about twice the profile and grant queries it did before; the setup wizard's step list depends on when the spending authority loads; Work's two ceilings issue two identical reads; no own test file for the origin badge (covered in `effective-view.test.tsx`); no test of the section-to-notice mapping (the containers render nothing in server-side rendering); `ownAiKeys` has no explicit return type.
- **Browser acceptance (`apps/web/tests/settings-center-ai.spec.ts`, implementer runs):** with `ORBIT_ADMINISTRATION`, `ORBIT_ACCOUNT`, `ORBIT_CONNECTIONS`, `ORBIT_AI_CATALOG`, `ORBIT_AI_DEFAULTS`, `ORBIT_AI_ORG_BUDGET` and `ORBIT_SETTINGS_CENTER=preview` on a freshly seeded local stack without provider keys, 6 of 6 passed twice in a row: stored AI configuration (project configuration, spending authority, agent mandates, organization profile, standard, budget and model list, system profile) byte-identical before and after opening all fifteen AI sections of the three scopes, with no write request in between; an organization owner sets the standard (Claude, Balanced) and a second person (organization member, owner of the project, invited by link) sees "Follows the organization's standard.", the default provider from "Organization", the model choice with "Change", no "Task routes" and the read-only note, and is refused the organization's settings; the organization's projects list shows "Organization standard"; the old AI pages; the assistant budget anchor; 390 × 844 without horizontal scroll. Each scenario gates on the flags it needs (`flags` of the capabilities) and skips otherwise. The organization connection is synthetic and never checked; no provider was reached. Not proven in a browser: an editor or viewer of the project, and the readiness states "verified" and "ready" (the synthetic connection is never checked). The skip paths were run by the controller under the flag-off and the CI flag sets (see Verification).
- **Verification (controller, 2026-11-11 to 2026-11-12, on the final tree `5cb4659b`, worktree test database, test execution mode):**
  - Whole Vitest suite on a freshly reset test database: 643 files (639 passed, 1 skipped, 3 failed), 7370 tests (7360 passed, 7 skipped, 3 failed). The three failures are in marketing test files this branch does not touch (`assignment-postiz-drafts`, `assignment-shared-posts`, `marketing-reports`: daily and periodic reports) and depend on the time of day: the run crossed midnight, they fail between 23:00 and 24:00 UTC (the UTC day and the Europe/Berlin day differ) and passed when re-run at 00:02 UTC (3 files, 77 tests). An existing weakness of those tests, not caused here.
  - An earlier whole run found a real order dependence in this phase's own tests: `connections.integration.test.ts` (existing) leaves a system AI profile behind, and `ai-models-read.integration.test.ts` asserted there was none. Fixed in `5cb4659b`: the two new files remove the system profile for their duration and restore the recorded row.
  - Whole Playwright suite, settings center off (`ORBIT_ADMINISTRATION=true`), fresh seed: 28 passed, 49 skipped. By hand in that state: `/api/me` reports `settingsCenter: off`, no menu entry, the `/api/management/*` paths answer 404, `/manage/...` shows "Page not found", the old AI pages render, and no page sends a management request or a write on opening.
  - Whole Playwright suite with the CI flags (`ORBIT_ADMINISTRATION`, `ORBIT_ACCOUNT`, `ORBIT_SETTINGS_CENTER=preview`), fresh seed: 44 passed, 33 skipped; `settings-center-ai.spec.ts` there: 2 passed, 4 skipped. The skip paths are therefore run, under both flag sets.
  - `settings-center-ai.spec.ts` with the AI flags of the browser acceptance above, fresh seed: 6 of 6, twice in a row. `settings-center.spec.ts` on that stack: 14 passed, 4 skipped (a first attempt directly after the two runs hit the API's rate limit; run alone it passed).
  - By hand on the AI-flag stack (German): all fifteen AI sections render in the product's style without horizontal scroll at 1280 and 390 pixels and send no write on opening; on a project without own AI settings the model choice with "Own level" shows the required first-save confirmation and sends nothing while it is unticked.
  - `tsc --noEmit` (root and `apps/web`), source guard and import boundaries, Coolify and PVE Compose checks, secret pattern scan, `git diff --check`, `next build`: all pass. No migration, schema or dependency file is in the branch.
  - Reviews: each of the twelve tasks by a separate reviewer with fix rounds; a whole-branch review (verdict "ready after fixes": one critical and four important findings, all in the web AI forms, fixed in `c545bbcd` and re-reviewed without open findings).
- **Production:** delivered to `main` on 2026-11-12 with Mario's approval (no schema hash needed); `ORBIT_SETTINGS_CENTER` stays `off`, so the new area is not visible, while the safe-save changes on the old AI pages are in force. Rollback: keep `ORBIT_SETTINGS_CENTER` `off`; the safe-save fixes on the old pages are reverted only with the branch's commits; no data or schema to undo.

## Agent review authority over Creative Studio posts (2026-11-11, branch `claude/eds-orbit-tasks-13129a`; local only, not on `main`, not deployed)

Spec [2026-11-11-agent-review-creatives-design.md](superpowers/specs/2026-11-11-agent-review-creatives-design.md). Risk high: widens what the review agent may release in the owner's place. Environment: local. No migration, no schema hash change, no new dependency or provider.

- **State:** implemented and tested locally on the branch (commits `27a8ea7b` to `a13bb00b` plus the documentation commit). Nothing pushed; a push to `main` deploys production and needs Mario's approval. The flag defaults to off, so production behaviour does not change on delivery.
- **Built:**
  - Flag `ORBIT_AGENT_REVIEW_CREATIVES` (default `false`, effective only with `ORBIT_AGENT_REVIEW_AUTHORITY=true`) in config, both Compose files, the compose check, `.env.example` and `docs/OPERATIONS.md`.
  - `creativeAuthorityProblem` (eight codes, `agents/agent-review.ts`) used by `agentReviewAccepted`, so scheduling, preflight, claim and handoff (the kill switch) and draft delivery all apply it; CS-D7 in `docs/MARKETING_CREATIVE_STUDIO.md` and `docs/AUTONOMY_POLICY.md` describe it.
  - Integration tests: veto window of 180 minutes, a positive control handing over after the window with the flag on, and a hold at claim with the flag off or after a recompose.
  - Content field `agentAuthorityProblem` shows as `waitingReason` on pending drafts (German and English); the assignment overview and detail carry `creativeAuthority: {flag, visionReview} | null` with two read-only lines.
  - Review eval v3 (`evals/agents/review-v3.json`: 38 cases, the 26 v2 cases plus 12 German creative cases for the fictional brand "Familienzeit"), `REVIEW_REQUEST_BYTES` 16,000, ceiling 3 USD, run on production's Anthropic route (`review-route-v2.json`: `claude-opus-5-5`, effort medium, 5000 output tokens; key `ORBIT_EVAL_ANTHROPIC_API_KEY` or keychain). Vision eval (`evals/creative`, 8 cases, ceiling 0.50 USD, `pnpm eval:creative-vision`, route `claude-sonnet-5-5`, 1500 tokens).
  - Rate card refreshed (`verifiedAt` 2026-11-11, Claude prices from the `provider.ts` catalog): live runs must happen by 2026-12-12 or the card is refreshed again. Dry runs: v3 worst case 13.68 USD against the 3 USD ceiling (early-stop note; Mario decides the ceiling at the dry run), vision 0.2311 USD against 0.50 USD. The support and work-pm eval tests pinned an older clock and now use 2026-11-12.
- **Verification (local, this worktree's own test database):** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test:coolify-compose`, `pnpm framework:check`, `pnpm secrets:check` pass. Full `vitest run`: 6973 passed, 4 failed (support and work-pm eval plan tests rejecting the refreshed rate card as dated in the future against their pinned clock; fixed by moving the clock, then `evals/support` and `evals/work-pm` pass); `rls-matrix`, `access-matrix` and `queue-dispatch` passed. `git diff --name-only origin/main -- packages/db/prisma packages/db/prisma.config.ts scripts/db-deploy.ts` is empty. No live provider call was made.
- **Production steps (spec section 9; each needs Mario's approval):**
  1. Deliver to `main` with the flag off.
  2. Mario runs the live evals on the deployed commit after their dry runs: review eval v3 (decides the ceiling) and the vision eval. Both must pass.
  3. Mario sets `ORBIT_AGENT_REVIEW_CREATIVES=true` in Coolify and redeploys.
  4. FamilyPlan brand kit: turn on the vision review and set `providerUse` on the logo.
  5. Check that FamilyPlan has a Telegram bot bound to a current owner (otherwise Stop works only in Orbit).
  6. Change "FamilyPlan Testwoche" to `delegated_review` with `vetoMinutes: 180` (Mario confirms the card).
  7. First-day watch of both slots: vision verdict, agent approval, 15:30 deadline, publication at 18:30, no `blocked` notice.
- **Rollback:** flag off and redeploy (already scheduled creative posts stay scheduled, also as a held entry in the Social calendar, until their slot; then the claim blocks them with `APPROVAL_REQUIRED` and a `blocked` notice, the slot is not caught up and the owner cannot release them because a veto-scheduled post is `reviewed`; only drafts of later runs wait for the owner's release); assignment back to `human_each`; revert on `main` and redeploy. No data or schema to undo.
- **Open points:**
  - Production's `agent_review` route on FamilyPlan (read 2026-11-11) is `claude-opus-5-5`, but Approval J's PASS was on `gpt-6.1-sol`; v3 is the first evaluation of the current route.
  - The v2 harness sent the case id as the draft title, a label leak that also affected Approval J's run 3 on 2026-10-10; fixed in v3.
  - The waiting reason on a draft is a snapshot taken at review time (controller Ruling R13); it is stored only for a delegated assignment with authority on and a linked bot, so `human_each` and other blockers show none.
  - `pnpm api:generate` gives no diff: the assignment routes use a generic `additionalProperties: true` response schema.
  - Follow-up for the owner (controller Ruling R12): the Sonnet 5.5 cache-read price in `packages/ai/src/provider.ts` (catalog 0.10 USD/MTok) differs from the current Anthropic pricing table (0.20, 0.1x input); neither `provider.ts` nor the rate card was changed.
  - One draw per defect kind, first format only (other formats wait for the owner), synthetic brands only; nothing is live-accepted.

## System & Administration V2, phase 3: integrations center (2026-11-11, branch `claude/settings-center-phase-3`; delivered to `main` with the flag off; flag `on` since 2026-11-12, see phase 5)

Plan [SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) §5.6, §5.8 and §8, implementation plan [2026-11-11-settings-center-phase-3-integrations.md](superpowers/plans/2026-11-11-settings-center-phase-3-integrations.md), [ADR 0027](adr/0027-settings-center.md). No schema, migration, dependency, role or permission change; no new write path. Environment: local. Everything is behind `ORBIT_SETTINGS_CENTER` (`off` in production); the integrations parts also follow `ORBIT_CONNECTIONS` and `ORBIT_ADMINISTRATION` as before.

- **Built, API:**
  - One uniform state for every integration (`not_set_up`, `stored`, `verified`, `ready`, `needs_attention`, `disabled`), derived on the server from the existing vocabularies; a failed, revoked or disabled record never reaches `ready`.
  - Providers declare category and auth type; integrations outside the provider registry (Google Drive, Telegram owner bot, Orbit MCP server, system e-mail, Knowledge GitHub, webmail) are integration descriptors of their owners.
  - `GET /api/management/integrations/catalog`: every integration that has code, `available` only when its owner module is installed and its own switch is on (Knowledge GitHub: `ORBIT_KNOWLEDGE_WORKSPACE`); `centralUsable` says whether its central connections work in this installation (`ORBIT_CONNECTIONS` and, for a provider with a project path, the cutover); an entry stored centrally only is unavailable without it.
  - `GET /api/management/projects/:projectId/integrations`: the project's integrations with the uniform state for every member, nothing beyond the existing reads; Social accounts and Knowledge GitHub come as module contributions under the member's module role, each in its own savepoint. `unavailable` names the catalog entries this member cannot use in the project (module off or hidden, owner-only state).
  - `GET /api/management/organizations/:workspaceId/integrations`: which projects hold and bind each connection, for organization owners only (404 for system administrators, D-4).
  - `GET /api/admin/overview` adds the server environment (names and booleans only); central connection answers add `state` and `checkedAt`.
  - The Google Drive callback returns to `/p/<projectId>/settings?googleDrive=…` of the project it was started for (id from the validated OAuth state).
- **Built, web:**
  - Integrations area in the system, organization and project scope opens on the catalog "All integrations": cards by category with state badges in words, last check, "Used by" in the organization, the server environment in the system, and a "Not available yet" group (switched-off providers, TikTok, MCP servers of other providers) without actions.
  - Module integration sections (`WebModule.integrations`): Social accounts appears under the project's Integrations while Social is shown for the member.
  - Guided setup at `…/integrations/setup/<provider>` in every scope: steps with a link to the section that edits the entry (system and organization: the `connections` section; project: the section the card's "Manage" leads to). It mounts no form; every write happens in that section (decided by the owner on 2026-11-11: one canonical place, the `connections` section). A planned, switched-off, foreign or, in a project, not usable provider shows "Not available".
  - Final fix wave (P3-R28): a project shows no card and no setup for what the member cannot see or use (module off or hidden, the owner-only Telegram owner bot and Knowledge GitHub for editors and viewers); the central path (authorize, assign, "Managed in the organization.", the central setups in the system and organization) is offered only where the installation supports it, otherwise an entry with project storage behaves as project-only and a central-only entry (OpenAI, Anthropic, n8n, GitHub App, social developer apps) shows as "Switched off in this installation."; headings one level below the frame (`h3` groups, `h4` cards); the MCP switches have names in the environment panel.
  - The project's connections section groups mailboxes by mail server and offers a new mailbox on the same server with its host, port and TLS (D-5); the old connectors page stays flat.
- **Deviations from the plan (ledger rulings):**
  - P3-R20: a card links to "Manage" only where that page manages the provider (project-stored entries only when owned by the platform or offered by a module on the connectors page; system only for system providers; organization only for workspace providers); without the link the card says why (P3-R26).
  - P3-R22: the setup emits only the steps that apply ("Authorize" only for providers with central storage and not for a project running its own record); steps the scope cannot observe (system: assign and validate; organization: validate) say "Follows in the project" and are never current. The setup is a step list with a "Refresh state" button and one link to the section that edits the entry, not a click-through wizard (P3-R3, owner decision of 2026-11-11).
  - P3-R14: `/api/projects/:projectId/operations` returns exactly its old fields; the new environment status does not reach members through it.
  - P3-R9: each module contribution of the project list reads in its own savepoint, so one failing contribution does not truncate the list.
  - P3-R17: installation entries (environment storage) appear in the system scope only.
  - P3-R25: a card offers "Set up" only to a member who holds a step of their own in that scope (a project viewer or editor sees states without the link; the setup address stays reachable); inside the system setup the old admin page head is no longer repeated.
  - P3-R26: a card without a "Manage" link says why: "Set on the server." (environment entries), "Managed in the organization." (a central connection seen from a project, or an organization-only provider in the system), "Managed in its module." (otherwise). Environment entries show no state badge on their card; their state is in the environment panel. A step done in another scope links there ("Open") whenever the member may open that scope, also when the step is their own. A card offers "Set up" only where the setup page has a place to act: its link to the section that edits the entry, i.e. only where the card also has "Manage" (P3-R28).
- **Known and accepted:** the same connection can read "Verified" in its organization and "Ready" in a project where it is granted and bound, because the state's inputs differ by scope (the organization sees no project's binding as its own state); a disabled central connection disappears from the project list (the business role cannot read it).
- **Not in phase 3:** the public-access section, redirects of old addresses (`on` still behaves like `preview`), mailboxes shared across projects, project AI keys in the integrations list, the organization's name on system catalog cards (system cards show each connection by its label only).
- **Known finding F-5 (not fixed here):** Support widget keys and public keys are one store shown on two pages; revoking a widget key on the public keys page leaves the Support inbox pointing at the revoked key. Recorded in the plan; the fix belongs to phase 5.
- **Browser acceptance (`apps/web/tests/settings-center.spec.ts`, implementer runs):** with `ORBIT_ADMINISTRATION`, `ORBIT_ACCOUNT`, `ORBIT_SETTINGS_CENTER=preview`, `ORBIT_CONNECTIONS`, `ORBIT_MODULES` and `ORBIT_CONNECTIONS_CUTOVER=postiz,matomo` on this worktree's seeded test database (head `22956777` plus the spec changes of this round), the whole file twice in a row: 18 of 18 passed both times, none skipped (10 phase 2 tests, 8 new).
  - The new scenarios: the catalog in each scope (system and organization only with their connections capability; a project's OpenAI card says "Managed in the organization.", the system's "System e-mail" card "Set on the server." without a state badge); no setup for TikTok, OpenAI or another scope's provider in a project; a Matomo connection created, checked, granted and bound from the organization to a project; a system Postiz connection granted to the organization and on to a project, with the project's organization-owner steps linking ("Open") to the organization's Postiz setup; states in words and the dummy key in no page (as the owner); a disabled module's integration section; the Drive return into its project; the old connectors page without mail server groups.
  - **What the browser proves and what it does not:** the two provider check answers and the reads after them (the connection lists, the organization usage and the project integrations, for the checked connection only) are supplied by the test, because no Matomo or Postiz runs locally. So "Ready", the verified rows and the "Done" steps they drive prove the web's rendering of a server-sent state, not the server's mapping. That a verified, granted and bound connection is `ready` on the server is proven only by `apps/api/tests/management-integrations.integration.test.ts` and `apps/api/tests/integration-state.test.ts`. Create, grant, bind, revoke and remove go to the real API, and each scenario removes what it created.
  - The bindings go into a project of their own ("Integrations acceptance project"), because a binding cannot be undone in the product. Social is not installed on that stack, so only the absence of its section is checked; hiding it is unproven there. The seed has no viewer: the viewer and editor rule for "Set up" is covered by the unit tests `scopes.test.tsx` and `scopes-containers.test.tsx`, not in the browser.
  - Gates: the setup scenarios skip unless `ORBIT_CONNECTIONS` is on, the member owns an organization with connections, the provider is in `ORBIT_CONNECTIONS_CUTOVER` (read from the system overview; skipped when the member cannot read it), the Postiz scenario's member is a system administrator, and Marketing is on in the project they use. With the CI browser flags (`ORBIT_ADMINISTRATION`, `ORBIT_ACCOUNT`, `ORBIT_SETTINGS_CENTER=preview`) the three setup scenarios skip, the catalog scenario checks the project scope only, and the module scenario checks the Social absence only.
- **Verification (controller, 2026-11-11, on the final tree `44d6f01f`, worktree test database, test execution mode):**
  - Whole vitest suite on a freshly reset database: 627 files passed, 1 skipped; 7209 tests passed, 7 skipped (the same file and tests are skipped on `main`).
  - Whole Playwright suite with the flag off (`ORBIT_ADMINISTRATION=true` only): 28 passed, 43 skipped.
  - Whole Playwright suite with `ORBIT_ADMINISTRATION`, `ORBIT_ACCOUNT`, `ORBIT_SETTINGS_CENTER=preview` (the CI browser step's flags): 42 passed, 29 skipped, run on `52acb3d8`; after the last commit (test gates and a comment only) `settings-center.spec.ts` was repeated under these flags: 14 passed, 4 skipped.
  - `settings-center.spec.ts` with additionally `ORBIT_CONNECTIONS`, `ORBIT_MODULES`, `ORBIT_CONNECTIONS_CUTOVER=postiz,matomo`: 18 of 18, twice in a row.
  - Flag off by hand: `me.settingsCenter` is `off`; `/api/management/capabilities`, `/integrations/catalog`, `/projects/:id/integrations` and `/organizations/:id/integrations` answer 404; the `/manage/…/integrations` and setup addresses are not found; `/p/<id>/settings?googleDrive=ready` opens "Integrations · Google Drive" of that project; `/p/<id>/connectors` renders; no request to `/api/management`.
  - `tsc --noEmit` (root and `apps/web`), import boundaries and source guard, Coolify Compose check, secret pattern scan and `next build`: passed.
  - Reviews: each of the twelve tasks by a separate reviewer with fix rounds; a whole-branch review with no critical finding and three findings on untrue card or step text, fixed in one wave and re-reviewed; the catalog, the setup pages and the phone view were looked at in a browser.
  - Not proven in a browser: the rule that a viewer or editor sees no "Set up" (the seeded installation has no viewer; unit tests cover it), a hidden Social module (Social is not installed on the local stack), mailboxes grouped by server with a real mailbox (e-mail is off on the local stack; unit tests cover the grouping).
- **Production:** delivered to `main` with Mario's approval (no schema hash needed); the flag stays `off`, so nothing is visible. Rollback: keep the flag `off`, or revert the branch's commits; no data or schema to undo.

## FamilyPlan Matomo: public DNS and scoped VM102 loopback route (2026-11-11)

- Critical production configuration fix, explicitly approved by Mario: remove only the two analytics private-address overrides in the generated VM102 Compose adapter. The canonical stack, schema approval hash, credentials, feature flags, volumes and connector protections remain unchanged.
- Host helper in `infra/network/` maintains a dedicated, source/bridge-paired NAT table for this installation's API/MCP/worker containers to the existing public HTTPS ingress. It survives container replacement, excludes unrelated services, fails closed and never modifies Docker's or Proxmox's firewall tables. Runbook and approval/rollback record: [Matomo public DNS change](deployment/MATOMO_PUBLIC_DNS_CHANGE.md).
- Validation: Coolify/PVE Compose and schema-guard checks, lint/import boundaries, root/web typecheck, production build, 32 mocked connector/Matomo tests, six host-helper tests, secret scan and diff checks passed. No database/integration suite: no application/domain/schema/canonical Compose change. Host-side unit validation and authenticated-certificate public HTTPS probes passed; service/timer active. Application rollout and the stored Matomo credential's read verification remain separate post-deployment checks.

## System & Administration V2, phase 2: settings center frame (2026-11-11, branch `claude/system-management-v2`; delivered to `main`, flag off, not live-accepted)

Plan [SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) §7, implementation plan [2026-11-11-settings-center-phase-2.md](superpowers/plans/2026-11-11-settings-center-phase-2.md), [ADR 0027](adr/0027-settings-center.md). No schema, migration, dependency or role change. Environment: local.

- **Built:** rollout flag `ORBIT_SETTINGS_CENTER` (`off` default, `preview`, `on`; reported in `/api/me`); `GET /api/management/capabilities` (what the member may manage per scope, 404 while the flag is off); the web place `/manage` with four scopes: system (`/manage/system`, administrators), organization (`/manage/o/:id`, owners), project (`/manage/p/:id`, by project role and module access) and account (`/manage/me`). Each scope has a frame with scope switcher, search, grouped section list and overview cards; the sections mount the existing panels unchanged, the AI areas link to the current AI pages. Module settings appear under `p/:id/modules/<module>` while the module is on. In `preview` the only change to existing UI is the account-menu entry "Administration & settings". A system administrator acting in an organization confirms every change that grants access ("Assign this role as system administrator?", D-8); the old `/admin` page is unchanged.
- **Verification (local, this worktree's own test database; implementation head `be17e906`):**
  - Whole vitest suite: 613 files passed, 1 skipped; 7,031 tests passed, 7 skipped; 0 failed; repeated after merging `main` `51313782` (merge `9bfc650f`): 613 files passed, 1 skipped; 7,038 tests passed, 7 skipped; 0 failed (incl. `rls-matrix`, `access-matrix` with exactly one new entry `GET /api/management/capabilities`, `administration-boundary`, `management-capabilities`). `tsc --noEmit` (root and web), the source and boundary check (0 violations), the Coolify compose check, the secret scan and `next build` pass.
  - Playwright, whole suite, fresh `scripts/seed-e2e.ts` seed each time: with `ORBIT_ADMINISTRATION`, `ORBIT_ACCOUNT` and `ORBIT_SETTINGS_CENTER=preview` 37 passed, 26 skipped, 0 failed; with `ORBIT_ADMINISTRATION` only (flag off, the CI flags before this branch) 28 passed, 35 skipped, 0 failed. The skipped tests need their own switches (`E2E_FINANCE`, `E2E_ISSUES`, `E2E_SOCIAL`, `E2E_AGENTS`, module switching).
  - `apps/web/tests/settings-center.spec.ts` with `ORBIT_CONNECTIONS` and `ORBIT_MODULES` on as well: 10 of 10 passed (four scopes through the menu and the switcher, section by address with `aria-current`, search, foreign project, foreign organization and unknown section, a disabled module's sections hidden, old pages incl. `/connectors`, 390 × 844 and 768 × 1024 without horizontal scroll, keyboard order, German, D-8 confirmation in the center and none on `/admin`). The D-8 test failed as expected with the confirmation removed.
  - Flag off in the browser: `/api/me` reports `off`, the capabilities route answers 404, the account menu has no new entry, `/manage`, `/manage/system`, `/manage/p/<project>` and `/manage/me/profile` show the not-found page, and no request goes to `/api/management`.
  - Viewer and editor visibility is covered by `apps/api/tests/management-capabilities.integration.test.ts` and the unit tests, not in the browser (the seeded user is owner and administrator).
  - Reviews: one review per task and one of the whole branch; their findings are fixed. The CI browser step now sets `ORBIT_ACCOUNT` and `ORBIT_SETTINGS_CENTER=preview`, so the new spec runs there; one existing spec (`administration.spec.ts`) matches the account-menu entry "Administration" exactly since the new entry contains that word.
- **Open for Mario:** the D-8 confirmation also shows to an administrator who owns the organization and on a role downgrade, where its wording is not exact.
- **Not in phase 2:** redirects of old addresses, the integrations catalog, the central AI area, the organization pause and the split of the account page. `on` behaves like `preview` until then.
- **Production:** pushed to `main` with Mario's approval of 2026-11-11 (no schema hash needed). The flag stays `off` (default), so nothing is visible; `preview` and `on` each need his approval.
- **Rollback:** set `ORBIT_SETTINGS_CENTER` back to `off`; no data or schema to undo.

## Marketing: Orbit's objection goes to the owner, not to a closed draft (2026-11-11, branch `claude/review-owner-fallback`; on `main` `d9eb4ac8`, deployed 2026-11-11 09:33 UTC, not live-accepted)

Mario's decision of 2026-11-11: when Orbit's review objects to an assignment draft, the draft must not be closed; it waits for the owner, who rejects, edits or releases it. Risk medium (approval flow of assignment drafts, one new owner-only route); no schema, migration, flag, provider or dependency.

- **Cause:** FamilyPlan run `f1ed316e` (2026-11-11, 18:30 slot) closed both drafts. Round 1: the review model asked to replace the required App Store call to action ("not backed by facts", although it is an official profile link) with a website link its brief mentioned. Round 2: the revision failed `PRIMARY_CTA_REQUIRED` (the call to action must be one of the profile's `primaryCtas`) and was rejected for Facebook and Instagram. A rejected draft is closed for good (`CONTENT_CLOSED`), so nothing could be released.
- **Review prompt:** each draft now carries its required `cta` (the mission's target action); the instructions say it needs no fact and must never be removed, replaced or reworded, nor another call to action asked for. This changes the review prompt hash used by the review eval.
- **Owner instead of closed:** a `reject` verdict (model, second round, deterministic problems, a failed revision) now leaves the draft `needs_review` with the decision, reasons and problems (`objectForOwner`, audit `content.agent_objected`, notice `needs_owner` with "Orbit hat Bedenken: …"). A shared text waits on every channel of its slot. Only a draft replaced by its revision, or one barred by the owner's own rules (`MANUAL_CALENDAR_BLOCK`, `QUIET_HOURS`, `CHANNEL_LIMIT_EXCEEDED`, `SCOPE_NOT_ALLOWED`, `ASSIGNMENT_SCOPE_NOT_ALLOWED`) or not this run's draft, is still closed. The release keeps every deterministic blocker absolute at handoff. The daily report adds "Mit Bedenken an dich".
- **Owner edit:** `POST /api/projects/:projectId/assignment-drafts/:id/edit` (owner only, `owner-edit.ts`) changes the text of a waiting draft and keeps it `needs_review`, so the release still works (the content form would move it back to `draft`). It drops any agent review, records `ownerEdit` (who, when, previous body hash) and audits `content.owner_edited` without text. The approvals page shows Orbit's concerns and an "Bearbeiten" button (one text for a Facebook/Instagram pair).
- **Verification (local, this worktree's own test database):** new and changed tests were RED before and GREEN after the change (review, shared posts, banners, veto, notifications, owner release and edit, routes, approvals list, review eval replay); whole vitest suite 598 files passed, 1 skipped, 6,920 tests passed, 7 skipped, 0 failed (incl. `rls-matrix` and `access-matrix` with the new route); `tsc --noEmit` (root and web), source and boundary check, `next build --webpack`, `pnpm api:generate` (only the new route added). Not run: Playwright and a browser check of the approvals page (rendered markup covered by unit tests); no live review run.
- **Not changed:** drafts closed before this change stay closed (the 2026-11-11 FamilyPlan post was scheduled by hand).


## Administration: a project owner sees only their project's part of an invitation (2026-11-11, branch `claude/tenancy-pause-invitations`; delivered to `main`, not live-accepted)

Found while planning System & Administration V2 (finding F-13). Risk high (tenant metadata in an administration route); no schema, migration, flag or dependency.

- **Cause:** `GET /api/projects/:projectId/invitations` kept the invitations that cover the project but returned each with every project it covers. A project owner who is not an owner of the organization could read the names and roles of other projects.
- **Change:** such a caller gets only the requested project's part; the organization's owner still gets the whole invitation. Resend and revoke were already limited (`assertManageable`).
- **Verification (local, this worktree's own test database, fix `4aa82f83`):** new integration test in `administration.integration.test.ts` RED before and GREEN after the change; whole vitest suite 597 files passed, 1 skipped, 6,895 tests passed, 7 skipped, 0 failed (incl. `rls-matrix`, `access-matrix`, `personal-space`); `tsc --noEmit` (root and web), source and boundary check, `next build`. Not run: Playwright and `pnpm api:generate` (no UI change, response schema unchanged).
- **Not changed:** the organization pause also pauses members' personal spaces. That is ADR 0022's decision, not a defect.
- **Production:** pushed to `main` with Mario's approval of 2026-11-11 (no schema hash needed). Rollback: revert the fix commit and redeploy.

## Knowledge: search index display (2026-11-11, branch `claude/live-rag-eval-error-3b5651`; local only, not on `main`)

Risk low: read-only display, no schema, migration, provider call or flag. Environment: local.

- **Cause:** Knowledge → search index showed FamilyPlan generation 3 as "735 of 108 text passages embedded" and as plain "Active" while its live check no longer allowed releases (`LIVE_RAG_EVAL_REQUIRED` on 2026-11-10).
- **Change:** `describeIndexGenerations` counts only embeddings of chunks in the generation's own manifest. `GET /indexes` adds `liveEvaluation` (`valid`, `reasons`) from `validateActiveIndexEvaluation` to the active generation; the page shows "Active · check not valid" as a warning badge with the reason and the steps that restore releases.
- **Verification (local, this worktree's own test database):** new integration test (a document added after the build leaves the generation's coverage unchanged) and two UI tests (warning badge and reason in German and English, missing or expired check) RED before and GREEN after the change; whole vitest suite 597 files passed, 1 skipped, 6,898 tests passed, 7 skipped, 0 failed; `pnpm lint` (import boundaries 0 known, none new), `pnpm typecheck` and `pnpm build` pass. The route has no response test (none existed); typecheck and the UI tests cover its shape.
- **Production:** not changed; a push to `main` needs Mario's approval (no schema hash needed).

## Knowledge: evidence survives index activation (2026-11-10, branch `claude/live-rag-eval-error-3b5651`; delivered to `main`, not live-accepted)

Spec [2026-11-10-evidence-across-index-generations-design.md](superpowers/specs/2026-11-10-evidence-across-index-generations-design.md), plan [2026-11-10-evidence-across-index-generations.md](superpowers/plans/2026-11-10-evidence-across-index-generations.md). Risk medium: relaxes a shared integrity check; no schema, migration, provider call or flag.

- **Cause:** on 2026-11-10 activating FamilyPlan index generation 5 made every pending draft fail with `EVIDENCE_INVALID` (`index_generation_changed`), although nothing it cited had changed.
- **Change:** `validateEvidence` accepts evidence from a non-active generation when `evidenceOriginEvaluated` holds (passed, `live`, own manifest, at most 30 days old at creation). Item checks and the `LIVE_RAG_EVAL_REQUIRED` publication gate are unchanged.
- **Verification (local, this worktree's own test database, implementation `199ef870`):** new integration test with 11 cases (switch, rollback, broken citation, expired, later or malformed evaluation, other manifest, synthetic, undated evidence, unknown origin) RED before and GREEN after the change; marketing, knowledge, `rls-matrix` and `access-matrix` suites 516/516; whole vitest suite 582 files passed, 1 skipped, 6,731 tests passed, 7 skipped, 0 failed; `pnpm lint` (import boundaries 0 known, none new), `pnpm typecheck` and `pnpm build` pass. Independent review: no critical findings. Known edge: evidence created while the active generation's evaluation had expired fails after the next activation (open owner decision).
- **Production:** not changed; a push to `main` needs Mario's approval (no schema hash needed).

## Marketing, Social, AI budget and project UX consolidation (2026-11-10, branch `claude/eds-orbit-tasks-13129a`; on `main` `6789f835` and deployed 2026-11-10 18:56 UTC; autopilot switch on `main` `f82b8e19` and deployed 2026-11-11 06:19 UTC; not live-accepted)

Plan, findings and decisions: [plans/2026-11-10-marketing-social-budget-consolidation.md](plans/2026-11-10-marketing-social-budget-consolidation.md) (owner task package of 2026-11-09 with eight FamilyPlan screenshots). Risk high (AI cost and settlement, authorization of new reads, publishing readiness), no migration, no new dependency, no flag. Environment: local; nothing changed in production.

- **State:** implemented and tested locally on top of `main` `43bc4fdd`, then pushed as a fast-forward to `main` (`6789f835`) with Mario's approval on 2026-11-10. Coolify deployed it at 18:56 UTC (Orbit Production `ngpsqtcaqzgh1xitc5dlilsd`, Orbit Webmail `gnve3ixsj6hr5lql5fotvmg6`, both finished); no schema hash change (none of the hashed schema, migration or compose files changed). Post-deploy check (read-only, Mario's session): `/health` and `/api/health/ready` 200; FamilyPlan's approvals page shows the lanes without the Postiz queue notice, three open actions matching the home count, the 08.11 drafts under clean-up; Operations shows readiness "Ready for live use" without the Postiz blocker and explains the unclear $0.42 as a Claude assistant chat of 07.11 that ended with `CHAT_OUTPUT_LIMIT`. Not live-accepted by Mario; the read-only SQL checks were not run.
- **Autopilot switch delivered:** the owner switch and the status updates (`8c7a0972`…`9d36d374`, merged with `main` `6c0ac035` and `f92deb64`) went to `main` as a fast-forward (`f82b8e19`) with Mario's approval on 2026-11-11; Coolify deployed it at 06:19 UTC (Orbit Production `6skiazpewndkw9tlri5oe1el`, Orbit Webmail `ahmoqjchl8deddp4j4zcinti`, both finished); no schema hash change. Before the push after the second merge: `pnpm typecheck` and the knowledge index plus marketing Social backend tests (42) pass. Post-deploy check (read-only): `/health` and `/api/health/ready` 200; FamilyPlan's Publishing rules show "Autopilot through Social" with status Off under policy v6 in assisted mode. Nothing was switched; FamilyPlan stays in assisted mode until Mario turns the switch on and activates autopilot.
- **Built (per package):**
  - WP1 publishing backend: readiness, action readiness (`publish_*` actions added, `postiz_*` kept), project status (MCP) and the Postiz queue watch follow `publishingBackend`. Social projects are checked against their native accounts; Postiz output is unchanged (pinned). The queue watch stops on Social without Postiz backlog and resolves its open `POSTIZ_QUEUE_*` notices with an audit event, never deleting them. Live autopilot through Social needs the owner's per-project switch "Autopilot through Social" (Marketing setting `socialAutopilot`, off by default, audited; Mario's decision of 2026-11-10, deployed 2026-11-11): without it activation is refused (`LIVE_ACTIVATION_BLOCKED:AUTOPILOT_ON_SOCIAL_NOT_APPROVED`) and preflight falls back to per-post approval, so turning it off holds pending autopilot posts on Social; a Postiz drain keeps Postiz's behaviour. Autopilot posts have no stop window yet (the veto window belongs to assignment runs).
  - WP2 AI budget: personal assistant explains a missing per-member cap before sending, with a deep link for organisation owners (`/o/{id}/settings#assistant-budget`) and a role explanation for members; the organisation AI page shows organisation limit, assistant cap and project limits with state and origin; new read route `GET /api/projects/:id/ai-reservations` (cost diagnosis per reservation, derived `stale`); `settle-unknown-reservations` now needs explicit ids, a reason (note required for `other`) and confirmation; the Operations band splits the month into in flight, stale and unclear. `AGENT_PROVIDER_NOT_ALLOWED_FOR_DATA` is explained in words with the setting to change; the allow-list is unchanged and no provider is switched automatically; Settings → AI warns about routes a data class does not allow.
  - WP3 approvals: read-time lanes (open actions, reviewed, released and scheduled, history, cleanup); badge counts only open decisions and a Facebook/Instagram pair once; cleanup preview names each draft with its reason; Social posts carry a read-only `originRef` and show "Freigegeben über Marketing" instead of a missing native approval; Content Studio groups channel variants and shows channel names; new read route `GET /api/projects/:id/marketing/channels`.
  - WP4 media and accounts: disconnected Social accounts in a collapsed "Archivierte Konten" section (MCP `social_accounts` lists them in `archivedAccounts`); brand asset library as responsive tiles with readable size, source, status, rights and a collapsed technical section; explicit `projectId` on reads that relied on RLS alone. No cross-project read path was found; the "uLiquid images" are most likely FamilyPlan's own banners from before `0f61b24d` (to prove read-only).
  - WP5 UX: localized status badges and table headers; the policy list shows versions, the active one, validity and history instead of `unknown`; the Marketing calendar is the "Redaktionsplan" (route, key and legacy path unchanged) with "Sperrzeiten" and a link to the Social calendar; capability names and live blockers in words.
- **Verification (local, this worktree's own test database, head `4bc7246b`):** `pnpm lint` (0 boundary violations), `pnpm typecheck`, `pnpm build` and `scripts/check-secrets.py` pass; whole vitest suite 597 files passed, 1 skipped, 6,893 tests passed, 7 skipped, 0 failed (incl. `rls-matrix`, `access-matrix`, `queue-dispatch`, `administration-boundary`); `navigation.spec.ts` and `workspace.spec.ts` 15 passed, 2 skipped, 0 failed (full `pnpm test:e2e` not run); local browser acceptance with synthetic data in DE/EN at 1440 and 390 px; independent security and correctness reviews with their findings fixed. Details, open points and the read-only production SQL in the plan's "Results" section.
- **Production:** remaining steps each need their own approval: read-only checks (SQL in the plan), owner settings (assistant cap, legacy banners, unclear reservations, the autopilot switch per project). Follow-up seen on production: `ASSIGNMENT_REVIEW_BACKLOG_FULL` has no readable text yet and no `lastSeenAt`. Rollback: revert the merge on `main` and redeploy; no data or schema to undo. Open queue notices resolved on Social stay resolved (history kept).

## Webmail module: Roundcube and mail-to-ticket (2026-11-09, branch `claude/roundcube-webmail-ticket-integration-a2dd99`; on `main` and `ORBIT_WEBMAIL` on since 2026-11-10, no grants yet, not live-accepted)

[ADR 0026](adr/0026-webmail-module.md), contract [plans/WEBMAIL.md](plans/WEBMAIL.md), rollout [deployment/WEBMAIL.md](deployment/WEBMAIL.md), proof of concept `infra/webmail/poc/REPORT.md`. Risk high: mail credentials, auth, a migration and a new internet-facing service. Environment: production code path present, nothing enabled.

- **State:** implemented and tested locally. Mario approved the schema hash and the push to `main` on 2026-11-10; the push deploys the additive migration with `ORBIT_WEBMAIL` unset (false) and `ORBIT_WEBMAIL_REPLICAS` unset (0), so no webmail container starts. Not enabled, not live-accepted.
- **Rollout attempt 2026-11-10 (approved by Mario):** `WEBMAIL_ORIGIN` set and DNS for `webmail.orbit.eds-labs.io` created; `ORBIT_WEBMAIL_REPLICAS=1` deployed. `deploy.replicas` works under Coolify, but the blocking network check failed: Coolify attaches every Compose service to the application's own network, so Roundcube reached `api`, `web`, `mcp`, `postgres` and `redis`. Rolled back to 0 at 07:20 UTC; `ORBIT_WEBMAIL` was never set. The domain had not been stored on the service, so Roundcube answered on its generated sslip.io host over HTTP for 55 minutes (403 page, flag off, no session possible). Enabling needs an isolation change with its own review; details in `docs/deployment/WEBMAIL.md`, "Results on production".
- **Isolation change (2026-11-10, approved by Mario):** Roundcube and its database moved into their own Coolify application (`docker-compose.webmail.yml`); Orbit keeps the bridge and creates the two fixed-name networks `orbit-webmail-link` (bridge only) and `orbit-webmail-backup` (backup only). The shared bridge secret and database password are required in the webmail application and come from the Coolify environment's shared variables (created 2026-11-10, referenced in Orbit). No `SERVICE_URL_*` variable, so Coolify generates no public sslip.io host. The local suite runs two projects and models Coolify's per-application network; `scripts/check-coolify-compose.mjs` checks both files. ADR 0026 has an amendment. A read-only review by a separate agent found no path from Roundcube or its database to Orbit beyond the bridge; its test and documentation findings are fixed.
- **Rollout of the separate application (2026-11-10, approved by Mario):** pushed to `main` (`90daf8b2`), Coolify application `Orbit Webmail` (`gopun295wm2mijc2gyqusw6e`) created with domain `https://webmail.orbit.eds-labs.io:8000` and build-argument injection off. Replicas 1 in both applications. Production checks passed (isolation by name and by IP from `webmail` and `webmail-db`, bridge only on `orbit-webmail-link`, backup login, TLS and headers, no sslip.io host, `deploy.replicas`); details in `docs/deployment/WEBMAIL.md`. `ORBIT_WEBMAIL=true` since 10:08 UTC, and Orbit redeployed cleanly while the webmail application ran. Mario then connected `support@familyplan.cloud` as the first mailbox and reported on 2026-11-10 that it works; the interface still needs polishing. Not done: the remaining checks of enabling step 9 as a recorded list, real Safari, a test mail, the data-protection review. The first attempt left an unused volume and two networks in Orbit's application.
- **Built:**
  - Module `webmail` (`apps/api/src/modules/webmail/`), internal bridge `apps/api/src/webmail-bridge-main.ts`, web module `apps/web/src/modules/webmail/`.
  - Roundcube 1.7.6 pinned by digest with the plugin `orbit_bridge` and the skin `orbit` (`infra/webmail/`), on its own origin, in a sandboxed iframe, with its own database and networks.
  - Per-mailbox grants (read, send, organize, convert, manage; default none; Finance-owned mailboxes also need `finance.settings`), checked on every Roundcube request.
  - Platform contribution `emailImport`, implemented by Support: new ticket or append, idempotent, server re-reads the message, no customer mail and no AI run.
  - Sync safety behind the flag and a per-mailbox marker: ingest barrier before move and delete, backlog snapshot, UIDVALIDITY recovery, hash dedupe without Message-ID.
  - One additive migration `202611090001_webmail_core`. Schema hash on the branch: `7003d212a05fb497af8935f4606e21dd6bb8910cd942e710e837837b9e12fee1`.
- **Verification (local, this worktree's own test database, head `296b31a9`, integrated with `origin/main` at `a83ba99f`):**
  - `pnpm lint` (import boundaries 0 known, none new), `pnpm typecheck` and `pnpm test:coolify-compose` pass; `pnpm test:migration-profile` and `pnpm audit --audit-level high` (exit 0) passed on `6838e992`.
  - Whole vitest suite: 582 files passed, 1 skipped; 6,726 tests passed, 7 skipped, 0 failed (includes `rls-matrix`, `access-matrix`, `queue-dispatch`).
  - `pnpm build` passes.
  - `pnpm test:webmail` on the real stack: 51 of 51 in Chromium, Firefox and WebKit (17 each), 2 of 2 with the flag off.
  - With `ORBIT_WEBMAIL_REPLICAS` unset a deployment starts none of the three services and needs no new variable (Coolify generates the secrets), but it still builds the `webmail` image (`infra/webmail/Dockerfile`, including `npm ci` for the skin), so a failing build would stop the whole deployment.
  - `pnpm test:e2e` (on `6838e992`): 24 passed, 4 failed, 25 skipped by their own feature gates. Unmodified `origin/main` (`e62decb0`) gives the same totals: 24, 4, 25. Most failures hang on "Loading workspace…" and which tests fail varies between runs. `workspace.spec.ts:704` alone failed 6 of 6 on the branch and 6 of 6 on `main`. The cause is not established; heavy read pacing is a candidate. Not a regression of this branch, but this suite gives no clean signal locally.
  - `scripts/check-secrets.py` reported 3 findings outside this branch on that head; `main` fixed them in `5b2e3903`.
  - Re-integrated with `origin/main` at `3b6675d1` (test pacing, secret-scan fixtures and docs, no schema change; hash unchanged): `scripts/check-secrets.py`, `pnpm framework:check` and its unit tests, root and web `tsc`, source and boundary checks and `pnpm test:coolify-compose` pass. The framework check had failed on the two webmail test overlays; it now reads Compose's `!override` and `!reset` tags, and `GREENMAIL_OPTS` is one line with the identical value.
  - Not tested: attachment to Coolify's proxy, whether Coolify's network lets Roundcube reach `api:4311` (blocking rollout check), `deploy.replicas` under Coolify, real Safari with Intelligent Tracking Prevention, a real AI draft, UIDVALIDITY and messages above 10 MB on the real stack (UIDVALIDITY is covered by integration tests).
- **Production:** push to `main` and the schema hash in Coolify approved 2026-11-10. Each remaining step needs its own approval: DNS and TLS for the webmail host, secrets, `ORBIT_WEBMAIL` and `ORBIT_WEBMAIL_REPLICAS`, any mail to real recipients, and the data-protection review of the mail processing. Rollback: `ORBIT_WEBMAIL=false` and `ORBIT_WEBMAIL_REPLICAS=0`; the migration is additive and can stay.

## Knowledge: one row per source, grouped knowledge and plain language (2026-11-09, delivered to `main`, not live-accepted)

Spec [2026-11-09-knowledge-structure-and-language-design.md](superpowers/specs/2026-11-09-knowledge-structure-and-language-design.md); behaviour in [KNOWLEDGE_WORKSPACE.md](KNOWLEDGE_WORKSPACE.md). Package 3 of the Knowledge review. Risk medium: web only (no API change, action, migration, dependency or access-matrix change), but the main owner flow for confirming knowledge changes and bulk confirm can put many statements into use with one click.

- **State:** delivered to `main` on 2026-11-09 with Mario's approval, integrated with `origin/main` at `e62decb0`. On the integrated tree: lint, typecheck, build and boundaries pass; 569 test files passed, 1 skipped; 6,259 tests passed, 7 skipped, 0 failed; browser spec 2 of 2. Web and docs only: no migration, no schema hash, no flag change. Not live-accepted: nobody has used the new pages on production data yet.
- **Built:**
  - One row model for every source on the Sources page (`source-rows.ts`, `source-list.tsx`): one status, one sentence, at most one primary action, the rest under "More"; a 30-day reminder for GitHub and single-page website drafts.
  - Knowledge and To review grouped by the five topics; review cards with rights line and Adjust; bulk confirm with a bar that states its effect, partial failure handling and one refresh at the end.
  - Plain language (source, proposal, knowledge, statement) in German and English, and a technical area with its own navigation.
- **Verification (local, this worktree's own test database):**
  - `pnpm lint` passes (source guard; import boundaries 0 known, none new); `pnpm typecheck` passes; `node scripts/boundaries.mjs` exit 0; `git diff --check` clean.
  - Whole vitest suite after the final fix wave: 560 files passed, 1 skipped (561); 6,116 tests passed, 7 skipped, 0 failed (an earlier run under machine load had one unidentified failure; the rerun was clean).
  - `pnpm build` passes.
  - `apps/web/tests/knowledge-workspace.spec.ts` on the isolated stack at 1440 px and 390 px: 2 of 2 passed. It covers the More menu (inside the viewport, closes after a choice), bulk confirm through the UI, a partial failure answered with a stubbed 409 `VERSION_CONFLICT`, the bar in view and above the bottom navigation, that an Adjust edit is what is sent, no horizontal overflow with a long source name and quote, the technical area link and its way back, and Update on a website draft (confirm dialog, then the Use step with the preview stubbed).
  - Impeccable detector on `apps/web/src/modules/knowledge`: 0 findings.
- **Browser coverage gaps:** the browser spec exercises one topic only. Multi-topic grouping, the Other group, Reject, and Keep using / Remove in the Changed group are covered by unit tests, or not at all in the browser.
- **Not verified:** production behaviour; the Knowledge flag state in production; a real GitBook or GitHub source in the new rows.

## Knowledge: whole sites and a short add flow (2026-11-09, delivered to `main`, not live-accepted)

Spec [2026-11-08-knowledge-sites-and-add-flow-design.md](superpowers/specs/2026-11-08-knowledge-sites-and-add-flow-design.md); behaviour and first-read steps [KNOWLEDGE_WORKSPACE.md](KNOWLEDGE_WORKSPACE.md). Risk high: a background job reads outside sites and changes content automatically. No schema change, no migration, no schema hash, no new dependency. Existing flag `ORBIT_KNOWLEDGE_WORKSPACE`.

- **State:** delivered to `main` on 2026-11-09 together with Knowledge package 1 (`04d5992b`, recoverable refresh, remove and edit, deep links). A push to `main` deploys; no migration, no schema hash, no flag change. Not live-accepted: the first GitBook read in production has not happened.
- **Built:**
  - Reading sites: same-origin `robots.txt` redirects, XML only through `fetchDiscoveryDocument`, sitemap discovery (one index level, 200 pages), Markdown with HTML fallback.
  - Durable runs in batches of 20 (`knowledge_site_runs`, queue class `knowledge_site_sync`), weekly update (`syncEveryHours` 168, `maxAgeHours` 336), `retireDocument`, the D-6 removal guard and the attention item `knowledge_site_review`.
  - Six owner-only actions: `knowledge-site-discover`, `knowledge-site-start`, `knowledge-site-refresh`, `knowledge-site-settings`, `knowledge-content-accept`, `knowledge-analysis-preflight`.
  - Own task class `knowledge_analysis` (12,000 output tokens, up to 13 statements). The start button is the consent (`confirmModelUse`).
  - New add flow (what, Content, Use, Result), GitHub App setup on `knowledge/github`, and site runs and analysis outcomes on Sources.
- **Rulings that shape behaviour:**
  - A run stopped by a paused source or changed generation ends `failed` with `SOURCE_INACTIVE` (R13).
  - D-6 counts only pages missing from discovery; when it trips nothing is retired, owner exclusions included (R14).
  - An `initial` run retires only owner exclusions (R15).
  - Site sources use authority `official` (R16).
  - Only AI-configuration blockers link to Settings → AI; `MODEL_USE_FORBIDDEN` links to Sources (R17).
  - Rights stay on the Use step for all ways; for statements they are review defaults on the draft.
- **Verification (local, this worktree's own test database):**
  - `pnpm lint` passes (source guard; import boundaries 0 known, none new), and so does `pnpm typecheck` (API and web).
  - Whole vitest suite on the branch before integrating `main`: 557 files passed, 1 skipped; 5,988 tests passed, 7 skipped, 0 failed (includes `rls-matrix`, `access-matrix`, `queue-dispatch`).
  - `pnpm build` passes.
  - `apps/web/tests/knowledge-workspace.spec.ts` on the isolated stack at 1440 px and 390 px: 2 of 2 passed. The worker runs for real; `knowledge-site-discover` and `knowledge-site-start` are stubbed at the network.
  - Design detector on `apps/web/src/modules/knowledge`: no findings.
  - Read-only sweep of the real FamilyPlan GitBook through `discoverSite` and `readSitePage`: 74 of 74 pages clean (37 de, 37 en).
  - Not covered: a run on the real worker against a real site (site runs are covered by integration tests with stubbed fetches), a paid model call, a real Support test question. Compose and MCP were not changed, so their conformance tests were not run.
- **Production:** no flag changed. After deployment the owner starts the first GitBook read with "Read in content" on the existing source and checks page count, language split and a Support test question. Weekly updates can be switched off per source, and pausing a source stops a run at once. Rollback needs the pre-revert step in [KNOWLEDGE_WORKSPACE.md](KNOWLEDGE_WORKSPACE.md): remove `knowledge_analysis` from stored task routes first. Documents already read stay searchable until `maxAgeHours` passes, then the existing freshness warning appears.

## Marketing posts in the native Social calendar (2026-11-09, branch `claude/marketing-social-handoff`, not merged, not deployed)

The first FamilyPlan run (2026-11-09, run `a12f94ef`) did not fail: both released posts were Marketing publications waiting for their 18:30 Berlin job (`intent_created`, `test: false`, no blockers), and Social only received a post when that job ran, so its calendar stayed empty. A released post is now announced in Social within seconds (`docs/SOCIAL.md`, "Announcement"), the slot's hand-off releases that same post and keeps its time, and a publication nobody claimed in time is blocked with `SLOT_EXPIRED`. A temporary error or a worker restart gives the claim back instead of failing or leaving an unknown outcome. `marketing_campaigns` and `marketing_content` report `delivery.state`, because `completed` and `reviewed` say nothing about delivery. ADR 0020 S9 is amended. No migration.

## Ads module A3: Meta connection and ad accounts (2026-11-11, branch `claude/eds-orbit-ads-module-plan-3228d2`; implemented and tested locally, not pushed, flag off)

Step A3 of [superpowers/plans/2026-11-07-ads-module.md](superpowers/plans/2026-11-07-ads-module.md) ([step plan](superpowers/plans/2026-11-11-ads-a3-meta-connection.md)); commits `be477f49` to `970c6bc6`, `595a823a` (OpenAPI document and client), the documentation commits `d3bac40a` and `d18a60d0`, and the final review fix wave from `4548daa5`. Docs: [ADS.md](ADS.md), "Meta connection and ad accounts (A3)". Risk high (OAuth tokens, cross-project claims, public callback), no migration, no new flag, no new dependency. Environment: local; nothing changed in production.

- **Built:** providers `ads.app.meta` (system connection, secret fields `appId`, `appSecret`, `configId`, purpose `ads_oauth`) and `ads.account.meta` (module-managed project connection, purpose `ads_manage`); Facebook Login for Business connect with POST code exchange and identity and scopes from `/me` and `/me/permissions` (no `debug_token`); token type by `expires_in` (user, 60 days) or its absence (system user, no expiry); one connection per (project, Meta user, app); one project per ad account and organization through the platform helpers `claimExclusiveConfigValue` and `releaseExclusiveConfigValue` (disabled connections keep their claims, `revokeProjectConnection` gains an optional `forget`); assignment, unlink, check and revoke routes; DSA fields and an inert `writesEnabled` switch; health task `ads-account-health` (6 hours, expiry warning 14 days ahead once per expiry date, refused token or lost permission flips all accounts once, outages only recorded, `reconnect_required` accounts probed and restored); clean-up `ads-oauth-state-cleanup`; Meta data-deletion callback, public status route and web page `/data-deletion/ads`; web view "Konten & Verbindungen". OpenAPI document and client regenerated (only new ads routes). Final review fix wave: the reconnect restores only rows still waiting (provider status, recomputed capability); revocations finish despite concurrent unlinks or revocations and a data-deletion request answers without a code only when something truly failed (500 `ADS_DATA_DELETION_INCOMPLETE`); every Ads revocation forgets the person (label "Meta (deleted)", `metaUserId` null); "unused" revocations use the new platform option `onlyIfConfigEmpty` and leave a connection with a claim alone, the clean-up waits 10 minutes after a connection's last change, and an assignment re-checks its connection after commit; admin-disabled connections are refused (`ADS_CONNECTION_DISABLED`), noted by health without flip or notice, and marked in `GET /connections` and the web view; the web view lists the connections with per-connection picker and revoke; `writesEnabled` is cleared when writing becomes impossible; label lookups use own keys only; row controls name their account.
- **State:** implemented and tested locally on the branch. Not pushed, not merged, not deployed. The data-deletion routes answer 404 `ADS_DISABLED` while `ORBIT_ADS` is off. A3 changes no schema file; the schema hash equals current `origin/main`'s (`7003d212a05fb497af8935f4606e21dd6bb8910cd942e710e837837b9e12fee1`, which moved through other sessions' migrations on main), so A3 needs no Coolify approval of its own. No live Meta call was made (fake Graph only).
- **Open:** A0 questions Q20–Q24 (live check L1); Mario's legal wording check of the de/en data-deletion status page texts; independent security review before the first production use (A12); follow-up for Social: it keeps the person's name and id on revoked Social connections after a deletion request; the ad-blocker test (A1 Task 0) still gates enabling `ORBIT_ADS`; A2 Task 6 still waits for the A0 spike. Next: A4 (structure and status sync).

## Ads module A2: provider seam, Meta transport and money (2026-11-08, branch `claude/eds-orbit-ads-module-plan-3228d2`; on `main` since 2026-11-09, no flag)

Step A2 of [superpowers/plans/2026-11-07-ads-module.md](superpowers/plans/2026-11-07-ads-module.md) ([step plan](superpowers/plans/2026-11-08-ads-a2-provider-seam.md)), stacked on A1; commits `078ca199` to `2e6864ef` (and this documentation commit). Docs: [ADS.md](ADS.md), "Meta transport".

- **Built:** `packages/money` (decimals-based exact arithmetic, `MoneyError`, exact helpers; `apps/api/src/modules/finance/money.ts` is a thin wrapper, Finance behaviour, currency set and error codes unchanged); `apps/api/src/modules/ads/providers/` (provider types, registry, Meta client pinned to `v27.0` with `appsecret_proof` on every call, token only in the `authorization` header, cursor-only paging, ten-row error classification, usage buckets, Meta currency offsets with the `spend_cap` read-minor/write-major asymmetry, test hook `setMetaAdsFetchForTests`); in-memory fake Graph `apps/api/tests/support/fake-meta-graph.ts`.
- **State:** pushed to `main` on 2026-11-09; no schema change of its own, no flag; no Meta call from code or tests.
- **Open:** Task 6 (contract tests on sanitized A0 recordings) waits for the A0 spike's groups G2 and G4; A1 Task 0 (ad-blocker test) is open and gates enabling `ORBIT_ADS`; v27.0 was re-checked on 2026-11-08 (changelog lists it as newest).
- **Deviations:** in-memory fake instead of a server (`boundedFetch` refuses loopback); Meta currency table in the adapter; A2 stacked on A1 on one branch.
- **Rollback:** revert the commits; nothing persists. The Finance wrapper keeps its public signatures.

## Ads module A1: module skeleton (2026-11-08, branch `claude/eds-orbit-ads-module-plan-3228d2`; on `main` since 2026-11-09, flag off)

Step A1 of [superpowers/plans/2026-11-07-ads-module.md](superpowers/plans/2026-11-07-ads-module.md) ([step plan](superpowers/plans/2026-11-08-ads-a1-module-skeleton.md)). Docs: [ADS.md](ADS.md).

- **Built:** installation switch `ORBIT_ADS` (default `false`; config, both compose files, `.env.example`, compose checks); `apps/api/src/modules/ads/` (manifest, eight permissions, gate with 404 `ADS_DISABLED`, settings, `GET /api/projects/:projectId/ads/status`); migration `202611080001_ads_core` (`AdAccount`, `AdOAuthState`, `AdSyncState`, `AdProviderThrottle`, forced RLS, no DELETE grant on `AdAccount`); boundary zones `module:ads` and `web-module:ads` and a ban on ads SDK and n8n imports; opt-in web module with six placeholder views and an ad-blocker hygiene test; tests in `ads-module`, `ads-schema`, `ads-routes`, RLS and access matrices, boundaries and web `ads.test.tsx`.
- **State:** pushed to `main` on 2026-11-09 on Mario's go, with the schema hash below set in Coolify on his instruction; the deployment applies the migration; `ORBIT_ADS` stays off, no provider call.
- **Schema hash for Mario's approval (production, from `sh scripts/check-pve-schema.sh --print-hash`):** `e3cb3759169fde49c7aaf6b859b7b9f0fb80e1b0164cb7e3e2eabd32f03f5dd0`. It must be approved in Coolify before any push to `main` that contains the migration.
- **Open:** Task 0 (A-D1 ad-blocker test of `ads` in uBlock Origin, AdGuard and Brave in Mario's browsers) has no valid result yet: the checks on 2026-11-08 and 2026-11-09 ran without an active blocker (the BAIT probe loaded) and proved nothing. Mario decided on 2026-11-09 that the test gates enabling `ORBIT_ADS`, not the push to `main`. The implementation uses `ads` by a recorded ruling; the plan's rename table applies if the test says `advertising`. Next: A2 (provider seam; implemented, see above).
- **Rollback:** revert the branch; after a deployment the tables are inert and empty while the flag is off.

## Daily social automation on assignments (2026-11-07, branch `claude/familyplan-social-media-automation-d7ff4e`, not merged, not deployed)

Spec [2026-11-07-daily-social-automation-design.md](superpowers/specs/2026-11-07-daily-social-automation-design.md); rollout [deployment/FAMILYPLAN_DAILY_SOCIAL.md](deployment/FAMILYPLAN_DAILY_SOCIAL.md). Extends assignments (no parallel automation); no schema change, no migration, no new dependency.

- **Built:**
  - G1: an owner release at or after the slot fails with `SLOT_EXPIRED` (409) for all deliveries; agent-approved drafts past their slot are dropped; awaiting drafts carry `expired`, raise no release attention item and show "Abgelaufen".
  - G2: a Marketing publication whose job runs more than 30 minutes late becomes `blocked_dependency` with `SLOT_EXPIRED` (all Marketing publications, ruling R3).
  - G3: Social never sends more than 30 minutes late (`SOCIAL_SLOT_EXPIRED`, never retried; claim, throttle wait, after-delay retry).
  - G4: `historyDays` (14 to 60) on assignments and the card; strategy gets `recentTopics` (bounded) and native Social posts with a coverage marker; topic holds follow it.
  - G5: `importOriginMedia` reuses a non-archived asset with the same sha256.
  - G6: owner retry of a failed or partial run at least 60 minutes before the open slot (route, `assignment_change` action `retry`, web button, `runRetryRefusal`); retired runs are never scheduled.
  - G7: `GET /api/projects/:projectId/assignments/:id/detail` and the web detail view (`?assignment=<id>`).
  - G8: owner attention items `marketing_policy_expiring` and `platform_spend_authority_expiring`, 7 days ahead.
  - G9: `social:<accountId>` channels on the Social backend (platform-enabled check, lowercase only, refused on Postiz, listed in `marketing_policy_get` options; no web picker, ruling R5).
- **Deviation (R2):** a failed image leaves the run `partial` (nothing delivered), not `failed` as the spec table says.
- **Verification (local):**
  - Lint, API and web typecheck, `node scripts/boundaries.mjs` (0 new violations) and `git diff --check` pass.
  - Full vitest suite on this worktree's own test DB after merging `origin/main` (`c2bafb41`): 554 files passed, 1 skipped; 5618 passed, 7 skipped, 0 failed (includes `rls-matrix`, `access-matrix`, `queue-dispatch`). The merge unified the owner release refusal on `SLOT_EXPIRED` (at or after the slot) and the draft list on `state: pending | expired`.
  - `tsc --noEmit` and `next build` pass; `pnpm db:generate` was not run (no schema change).
  - Browser check on a synthetic fixture (worktree test DB, mocked providers, no worker, test mode, no external call): assignment detail, approvals list and counter, approval of a future slot, retry with confirmation. Direct API calls for an expired draft returned 409 `SLOT_EXPIRED` and for a replaced draft 409 `DRAFT_NOT_AWAITING_OWNER`. Not covered: a real Creative Studio image, a real Facebook or Instagram post, and the 08:00/18:30 timers in a running worker.
  - Browser re-check on the merged code (same synthetic fixture): approvals page shows expired drafts with reject and archive only and pending drafts with release; approval moves the post to the 18:30 list; a late release returned 409 `SLOT_EXPIRED`.
  - No flags or production configuration were changed.
- **Production:** nothing deployed. Rollout steps 1 to 6 each need Mario's explicit approval; the first real post happens only when he releases it.

## Ads module: plan and decisions (2026-11-07; documentation only, nothing implemented)

Plan: [superpowers/plans/2026-11-07-ads-module.md](superpowers/plans/2026-11-07-ads-module.md) (programme for a standalone `ads` module: Meta Ads, then ChatGPT Ads, then Google Ads; decisions A-D1–A-D19 accepted as recommended by Mario on 2026-11-07). ADR: [adr/0025-ads-module.md](adr/0025-ads-module.md) (proposed). [ADR 0008](adr/0008-action-approvals.md) gains the addendum of 2026-11-07 (F1/F2 may be proposed over MCP, chat and agents; owner decides in the web UI with recent authentication) and `plans/orbit-modularization/09-mcp-gateway.md` §6.1 follows it; both take effect with the ads steps A7 and A10. Next: step A0's spike ([guide](superpowers/plans/2026-11-07-ads-a0-spike.md): own Meta app in development mode, no spend; needs Mario), then A1. On 2026-11-08 Mario decided that the app belongs to a new Meta business portfolio "EDS Labs" with its own Page; an older Meta test app is not used. Step plans for A1 ([module skeleton](superpowers/plans/2026-11-08-ads-a1-module-skeleton.md)) and A2 ([provider seam](superpowers/plans/2026-11-08-ads-a2-provider-seam.md)) written 2026-11-08. No code, migration, flag, developer app or provider call exists.

## Social media over MCP: library list, import and upload (2026-11-07, live since 19:44 UTC via `a4b25ced`)

Mario's task 2026-11-07: make the native Social module's media library usable through MCP (ChatGPT, Claude) without a second media store. Docs: [SOCIAL.md](SOCIAL.md) ("Media over MCP").

- **Built:** `social_media_list` (R0, `orbit:social`, `social.read`: name search, type/MIME filter, newest/oldest, cursor pages, dimensions, sizes, preview link); `social_media_import` (W0, `orbit:write` + `orbit:social`, `social.compose`: project Google Drive through Orbit's own connection, HTTPS URL through the connectors' SSRF-safe transport with checked redirects, Orbit file under the file route's read rule); `social_media_upload` (W0: inline base64 ≤ 160 KB, a client-held file via `openai/fileParams`, or a signed one-time upload session `PUT /api/public/social/media-uploads/<token>`, 15 minutes). Idempotency receipts and upload sessions are `Entity` rows; identical images are recognized by the hash of their normalized bytes. Platform additions: `OrbitTool.mcpMeta`, `readMemberFile` (shared file-route read rule), `boundedFetchWith` (response cap), exported `modelParameters`/`serviceArgs`. No migration, no new dependency, no new flag.
- **Follow-ups done (same day):** identical concurrent calls store one image and one receipt (re-check under the project lock, losing copy's files deleted); periodic `social-media-mcp-cleanup` (sessions after a day, receipts after 30 days); read tool `social_drive_files` (Drive folder browse through Orbit's connection, `social.compose`, MCP only).
- **Decision (Mario, 2026-11-07):** library imports and uploads run without an ActionRequest (like the native upload for editors), gated by the explicit `orbit:write` consent; drafts and publications that use the images keep their owner approval.
- **Verification (local):** `social-media-mcp.integration.test.ts` (Tests A–E with synthetic FamilyPlan images, Drive mocked, no provider or Google call, no post published), the full suite (access matrix with the new public PUT route, unexported entity kinds `social_media_receipt`/`social_media_upload`), lint, typecheck (API and web), regenerated OpenAPI/client; `next build` not run (no web source change). Full suite after merging main: 5,529 passed, 7 skipped; 2 failures came from a Node 20 shell (child processes need Node 24) and pass under the pinned Node 24.
- **Live acceptance (2026-11-07, Claude connector, owner token, FamilyPlan):** A: `social_media_list` finds both V2 images, `social_drive_files` finds the PNGs in `04_Website_und_Marketing/02_Social_Media_und_Kampagnen`. B: Drive import by id and by Drive link through Orbit's connection returns the existing media ids as duplicates (no second copy). C: upload session with a 1.9 MB synthetic PNG: wrong type 415, tampered token 404, upload 201, reused URL 404, `sessionId` call returns the media (test image `orbit-mcp-livetest-2026-11-07.jpg` stays in the library). D: `social_validate` passes Facebook and Instagram with different images; `social_draft_create` created owner approval request `2eb0aabe-…`, nothing saved or published. E: metadata-address and http URLs `SOCIAL_MEDIA_URL_NOT_ALLOWED`, reused key with other arguments `IDEMPOTENCY_KEY_CONFLICT`, FamilyPlan media and session from the uLiquid project `NOT_FOUND`, uLiquid list empty. Role refusals (viewer/editor) are covered by integration tests only.
- **ChatGPT follow-up (2026-11-07 evening):** ChatGPT listed only the reads: its token lacked `orbit:write` (the grant had it), because ChatGPT asks only for the scopes its listed tools declare and discovery hid `orbit:write` tools. Discovery now assumes `orbit:write` like the content scopes; a call without it gets the `INSUFFICIENT_SCOPE` step-up challenge (`mcp-2-gateway.integration.test.ts`). `social_drive_files` failed with `GOOGLE_DRIVE_REQUEST_FAILED` when ChatGPT passed a folder name as `folderId`; it now accepts Drive folder links, a `path` of folder names, falls back from an unreadable `folderId` to a name, and answers `SOCIAL_DRIVE_FOLDER_NOT_FOUND`. All 44 MCP/access-matrix test files pass (862 tests).
- **ChatGPT file input (2026-11-08):** `social_media_upload` advertised `file` as a nullable union of `{download_url, file_id}`, and the object refused `mime_type` and `file_name`, so it did not meet the `openai/fileParams` contract. Fixed with an MCP-only published schema (`OrbitTool.mcpParameters`); `file` alone is now enough, retries are identified by the file id (the signed URL rotates), the bytes decide the type, and a sandbox path answers `SOCIAL_MEDIA_FILE_REFERENCE_INVALID`. Deployed 2026-11-08 19:34 UTC (`353d5a13`). Live-accepted the same day after refreshing the connector's tools: an image generated in ChatGPT (1254 x 1254 px) was imported into the EDS-Labs library through `file` (`completed`, `mediaId` returned, found again with `social_media_list`, stored as a 74 KB JPEG because the library normalizes opaque PNGs). Not checked live: the refusal paths, and a by-eye comparison of the stored image.
- **Production config:** `ORBIT_MCP_CIMD_HOSTS=chatgpt.com,claude.ai` (Mario, 2026-11-07, redeploy 19:58 UTC) so Claude connectors can sign in; DCR stays off.

## Brand-true assignment banners and draft decisions (2026-11-07, branch `claude/orbit-creatives-approval-management-64303d`, not merged)

Mario's report of 2026-11-07: the FamilyPlan assignment "FamilyPlan Testwoche" produced a dark fintech banner with cyan waves and glass cards (another brand's look), and the approvals page offered only "Freigeben". The plan with causes and design is in [plans/marketing-brand-banners-and-draft-decisions.md](plans/marketing-brand-banners-and-draft-decisions.md).

- **Cause 1:** the legacy assignment banner (`banner: brand_landscape`, R78) used a hard-coded background prompt (`DEFAULT_BANNER_STYLE`: navy, cyan light waves, frosted glass cards) and fixed compositor colours. The owner's style notes were only appended. No asset or cache crosses projects; every lookup is project-scoped.
- **Cause 2:** the mobile "Freigaben" tab is marketing's approvals page. Its list of assignment drafts waiting for the owner had only "Freigeben", and no backend route existed to reject, discard or archive one draft. Also, a late release moved a passed slot to later that day, and `reviewContent` could reopen rejected content.
- **Built:**
  - Banner art prompt from the project's brand kit (`bannerBackgroundPrompt(banner, visualIdentity)`): base tone, palette, imagery, design rules, avoid list; the owner's notes take precedence.
  - Banner palette from the brand kit (`bannerPalette`, contrast-checked text and accent) in `renderBrandBanner`; without a palette the renderer is unchanged.
  - Deterministic brand-tone check of the background (`brandToneCheck`) stored on each banner (`brandCheck`); a mismatch is the review finding `BANNER_BRAND_MISMATCH`, which leaves the draft for the owner.
  - Owner decisions `reject` (optional reason), `discard` and `archive` (`pipeline/content-decisions.ts`), with routes `POST …/assignment-drafts/:id/{reject,discard,archive}` and actions `reject-content`, `discard-content` and `archive-content`. They change only the status and add audit records; nothing is deleted. An assignment draft frees its run slot.
  - Closed content (`rejected`, `archived`) is refused by `reviewContent`, `approve` and the release (`CONTENT_CLOSED`), and blocked by preflight.
  - A release whose slot has passed is refused (`SLOT_EXPIRED` since the daily social automation merged; the archive reason stays `SLOT_PASSED`); nothing is caught up.
  - `GET …/assignment-drafts` returns `state` (`pending` or `expired`) and a 30-day `history` (released, rejected, archived; archived ones on request).
  - The approvals page has status badges, all actions visible and wrapping on phones, a reject dialog with an optional reason, a discard/archive confirmation, disabled actions with an explanation for non-owners, a history section and readable refusal texts. The content detail has the same reject and discard. A link points to "App-Freigaben".
- **Deviation:** CS-D3 ("uLiquid banner frozen byte for byte") no longer holds. uLiquid's banners now follow its own brand kit, which is dark navy/cyan per profile v3. The earlier glass-card motif belongs in uLiquid's imagery or the assignment's banner style notes, if wanted.
- **Verification (local):**
  - Typecheck (API and web), source guard, import boundaries, `git diff --check` and `pnpm build` pass.
  - Full suite: 5,513 passed, 7 skipped. The 3 failures were the expected pins of the new routes and actions: access matrix, the module action list, and the `assignment-drafts` response shape. All three are updated and pass.
  - Access matrix (security review): the four new routes refuse viewers and editors (403). Owners reach the handler, which answers 400 for the empty body, or 404 for the decision route's placeholder parameter.
  - Creative package: 170 tests passed, plus 3 new.
  - Banner integration tests: 25 passed, among them FamilyPlan-like light and uLiquid-like dark kits, a tone mismatch left for the owner, and another project's logo refused.
  - Owner-release and decision integration tests: 24 passed.
  - Web marketing tests: 155 passed.
  - Mobile layout checked at 375 px on a static render with the app CSS: no overflow, 44 px targets.
  - OpenAPI regenerated.
- **Not done:** a live run on a real brand kit (a paid image, needs Mario); an end-to-end browser flow against a running stack; a tone check for Creative Studio art (it has palette-driven art and the optional vision review).
- **Production:** nothing deployed. No migration and no flag. Rollback: revert the commit.

## Google Drive page and Social Drive picker (2026-11-05, live on `main` since `b6e98e93`, follow-ups on branch `claude/dreamy-grothendieck-0cf6ec`)

Decisions DB-1 to DB-4 (Mario, 2026-11-05): own Drive page in the "Project" group, images only (videos stay S3b), existing actions plus "Add to Social media", server-side ancestry with a 60 s cache. Design: [spec](superpowers/specs/2026-11-05-drive-browser-design.md), [plan](superpowers/plans/2026-11-05-drive-browser.md). Docs: [integrations/google-drive.md](integrations/google-drive.md) ("Drive page"), [SOCIAL.md](SOCIAL.md) ("From Google Drive").

- **Built:** `ancestry()` with a per-process cache and `GET …/google-drive/folders`; `path`, `rootName`, `sort` and `kind` on `GET …/google-drive/files`; `POST …/social/media/from-drive`; shared web Drive tree and browser (`apps/web/src/platform/drive/`); the Drive page with `WebModule.drive` contributions (Marketing import and upload moved from the settings card, Social "Add to Social media"); the composer's Drive tab and the library's "Add from Google Drive". No migration, no new dependency, no flag.
- **Deviations:** see the plan's ledger rulings (the post editor keeps imported images locally instead of reloading the page library; search applies on submit).
- **Follow-ups (review minors):** one Drive metadata read per file and per Social import; grid previews from Drive thumbnails (`GET …/files/:fileId/thumbnail`); the navigation entry follows the status after a connect; search per folder; reachable tree tab stop; the tree starts closed on phones.
- **Verification (local):** full suite, lint, typecheck and build pass; no real Google calls (Drive is mocked in tests). Deployed 2026-11-05 11:42 UTC (Coolify, `b6e98e93`); not yet checked in the browser against a real Drive.

## Support and shell UI improvements (2026-11-05, branch `claude/support-ui-improvements-77a270`, not merged)

Mario's list of 2026-11-05; his decisions: hide resolved and closed tickets by default, AI notes in the reader's language, external work orders on a page of their own. GitHub for Issues (WP3.10), a UI spacing audit and Google Drive (tree, Social picker) run in separate sessions.

- **Built:**
  - Support inbox: without a chosen status every view asks for `openOnly=true`; resolved and closed tickets appear only when their status is selected ("All open" / "Alle offenen").
  - A global `select` style (border, chevron, hover, focus, disabled); scoped rules still override it. Support's ticket fields get clearer labels.
  - Triage writes its summary in English (`bodyText`) and German (`SupportMessage.bodyTranslations.de`) in the same model call; the knowledge-gap note has a German version. The ticket timeline shows the reader's UI language; MCP, agents and exports keep the English body. Migration `202611050003_support_message_translations` (one nullable JSONB column). The contact export includes the translations.
  - The shell renders from `app/(shell)/layout.tsx` instead of the page under `[[...route]]`, which Next.js remounted on every path: no boot screen, refetch or sidebar scroll reset per click. New pages start at the top (`useScrollTopOnNavigate`); back/forward keeps the browser's position. `scripts/boundaries.json` moves the `root:web` zone to the layout.
  - Activity log `/p/:projectId/activity` (sidebar group Project) for external work orders, replacing the panel above Orbit Chat; `/modules` advertises `features.workOrders` (`ORBIT_MCP_TASKS`).
- **Verification (local):** `pnpm lint`, `pnpm typecheck` and `pnpm build` pass. The full suite: 5,314 passed, 7 skipped, 1 failed (`work-pm-monitor` "at most one scan per five minutes", timing-dependent; passes 3 of 3 runs alone, untouched area). Browser check on this worktree's web server: the sidebar element and its scroll position survive navigation, new pages start at the top, back works, the inbox requests `openOnly=true`, the select style and the activity log (with injected sample data) render. Not run: Playwright (the shared dev port 4310 was taken by another stack), a live triage model call.
- **Production:** nothing deployed. The migration needs a newly approved schema hash in Coolify before the `main` push.

## Web shell: session reads cached across navigation (2026-11-03, branch `claude/shell-session-cache`, draft PR #197; not merged, superseded)

Goal: no "Loading workspace…" boot screen and no refetch of `GET /api/setup` and `GET /api/me` on every in-app navigation, while the shell remounted per path (ruling R15).
- **Superseded (2026-11-05):** `main` now renders the shell from `app/(shell)/layout.tsx` (73bbcb7b, entry above), so it no longer remounts on navigation and loads setup and identity once per page load. The cache below then only serves a remount, which no longer happens inside the app, so it adds no visible behavior on top. Recommendation: close the draft PR rather than merge it. The secret-scan fix for the `sk-` fixture in `apps/api/tests/personal-context.integration.test.ts` landed on `main` separately (5b2e3903); this branch now carries `main`'s version.
- **Web** (`platform/shell/session.ts`, `components/orbit.tsx`): `useSessionResource` reads both through a module-level cache (30 s, stale-while-revalidate, shared request in flight), like the attention cache. A failed recheck keeps the cached answer, except a 401. `refresh()` forgets the answer. A project the cached identity does not list is confirmed with the server before "not found".
- **Invalidation** (`lib/api.ts` `onApiEvent`, `connectSessionCache`): a 401 from `api`, `remove` or `patchNoContent`, and every `/auth/*` write, forget all answers, also in other tabs (`BroadcastChannel("orbit.session")`); any other write marks them stale; sign-out clears the cache directly.
- **Tests:** `platform/shell/session.test.tsx` (TTL, stale, in-flight sharing, refresh/drop, clear with requests in flight, 401/sign-out/sign-in/other-tab/write events through the real `api`, state transitions). CI acceptance on 4a1dc14d: `navigation.spec.ts` and `workspace.spec.ts` passed in the push run; `assistant-panel.spec.ts:161` (phone) fails on `main`'s code (the panel focuses its composer on open, and `globals.css` hides the bottom bar while it has focus); `navigation.spec.ts:140` failed once in the PR run while the module states loaded (passed in the push run).

## Agent platform, Phase 4: proactive notices and voice (2026-11-05, branch `claude/agent-platform-architecture-128114`, not merged; `ORBIT_PROACTIVE` and `ORBIT_VOICE` off)

Decisions D-18 (per-user Telegram in this phase), D-19 and D-20 (Mario, 2026-11-04; [ADR 0023](adr/0023-proactive-signals.md), [ADR 0024](adr/0024-speech-port-voice.md)). Plan: [Phase 4](plans/agent-platform-phase-4.md). Docs: [ORBIT_ASSISTANT.md](ORBIT_ASSISTANT.md) ("Proactive notices and briefings", "Voice"), [EMAIL_AND_NOTIFICATIONS.md](EMAIL_AND_NOTIFICATIONS.md), [MODEL_ROUTING.md](MODEL_ROUTING.md) ("Speech").

- **Built:**
  - WP4.0: ADRs 0023 and 0024.
  - WP4.1: notification dedupe (migration `202611050001_notification_dedupe`); a delivery job with user preferences in the personal space (quiet hours, digest, severity modes); the digest e-mail through system SMTP; per-user Telegram through the owner-bot flow in the personal space. The Phase 1 failure guard is replaced while the flag is on.
  - WP4.2: `platform/signals/` (registry, event and periodic adapters, per-project switches). The budget threshold event comes from `reserve`. Initial signals; Support and Marketing are mappings.
  - WP4.3: `GET /api/notifications/summary`, a content-free wake-up and SSE stream with a polling fallback, the bell "All projects" tab and the bubble badge.
  - WP4.4: briefings (personal-space scheduler, deterministic notice in a "Briefings" conversation, optional e-mail, opt-in AI summary) and the Work template `work.weekly_report`.
  - WP4.5: speech port and OpenAI adapter (injectable fetch, no SDK), dependency-free audio duration measurement, unit prices (migration `202611050002_ai_price_units`), speech catalogue entries and the admin catalogue UI, and audio budget helpers.
  - WP4.6/WP4.7: the transcription route (raw body, caps, nothing stored), the speech route (streamed, character cap, card titles only), voice settings, the microphone button and read aloud in the panel and page.
  - Flags `ORBIT_PERSONAL_ASSISTANT`, `ORBIT_PROACTIVE` and `ORBIT_VOICE` are wired into the config schema, `.env.example` and both Compose files.
- **Deviations:**
  - The briefing summarizer runs on the bounded task host without an agent definition, because a personal space has no agents.
  - `task_due_soon` maps the existing daily due notice.
  - The 100 % threshold means "limit reached or the next equal reservation would not fit".
  - Organization-level thresholds deduplicate per reserving project.
  - `delegation_done` always writes a notice.
  - The transcription route takes the raw body (no multipart plugin installed).
  - `synthesize` streams.
  - Speech routing uses the first active priced catalogue model (no persisted speech route yet).
  - Budget codes keep their existing names.
  - WP4.8 (realtime voice spike) was not built: it is optional, not merged and needs paid test minutes.
- **Verification (local):** the full suite (API, worker, packages, evals, web) ran over 534 files: 5,303 passed and 7 skipped. Three Marketing tests failed (`assignment-postiz-drafts`, `assignment-shared-posts`, `marketing-reports`). They fail identically on the commit without Phase 4 when run between 00:00 and 01:00 CET, when the local day and the UTC day differ, and they passed in the Phase 3 run the same evening, so this is a time-window artifact rather than a regression. New suites: proactive signals, delivery, briefing and summary; voice, speech and audio duration; web components. Evidence per acceptance criterion is in `REQUIREMENTS_TRACEABILITY.md`.
  - The access matrix gained 10 reviewed rows; no existing row changed.
  - OpenAPI only adds 7 paths.
  - API and web typecheck, boundaries, source checks and Compose checks are clean.
  - Every speech test uses a fake adapter.
  - Playwright (2026-11-05, local dev server on this worktree's own database):
    - **Flags on:** `assistant-panel.spec.ts` and `chat.spec.ts` pass after one real fix (Escape did not close the panel while a reply streamed; `a11fc163`) and two spec corrections.
    - **Flags off (as in CI), full suite:** 24 passed, 25 skipped, 4 failed. On re-run `chat.spec.ts:629` and `workspace.spec.ts:172` pass, and `navigation.spec.ts:140` passes on a fresh database. `workspace.spec.ts:944` stays red in automation: after switching to a newly created project it waits on "Loading workspace…". The same steps work by hand in the browser. No server error; not resolved here.
  - Not run: a live STT/TTS call (needs Mario's approval), the device check on iOS Safari and Android Chrome.
- **Before rollout:**
  - An administrator checks and saves the speech prices; they come from the subagent's knowledge as of 2025-03 and are marked "please check".
  - The system SMTP sender is configured for digests.
  - Confirm that Work task titles in digest e-mails are acceptable.
- **Production:** nothing deployed. **Migrations `202611040001` to `202611050002`: schema hash `f641f3f978fa15b05d4b750000be02b1cf4d846cd11f1445152317335cd5b234` (on `main` `469b1dae`; supersedes `de4a5324…`) must be approved in Coolify before the `main` push.** The Compose files change too (three new flags, default off).

## Agent platform, Phase 3: personal Orbit Assistant (2026-11-04, branch `claude/agent-platform-architecture-128114`, not merged; `ORBIT_PERSONAL_ASSISTANT` off)

Decisions D-08, D-09, D-10 as recommended; D-17 automatic memory with guardrails (Mario, 2026-11-04; [ADR 0021](adr/0021-agent-platform.md) addendum, [ADR 0022](adr/0022-personal-space-assistant.md)). Plan: [Phase 3](plans/agent-platform-phase-3.md). Docs: [ORBIT_ASSISTANT.md](ORBIT_ASSISTANT.md).

- **Built:**
  - WP3.0: ADR 0022.
  - WP3.1: personal space (`Project.kind = 'personal'`, migration `202611040003_personal_space`). Only its user has access; no implicit org-owner or administrator access. It is filtered from every business list, and the organization's AI usage shows it as one sum. Spend authority is a read-only projection of the new org per-member cap, which the user cannot change. Org owners have a per-member switch. The space is kept 30 days after its user leaves (daily clean-up, restored on rejoin) and deleted with the user.
  - WP3.2: cross-project capability layer shared with MCP (`platform/agents/project-calls.ts`: target-project authorization, uniform refusals, test-mode nested-call guard). User tools `projects_list`, `my_overview`, `pending_approvals`, `agents_list`, `agent_work_order_status`. Taint rule (`requestedBy.crossProjectContext`, `CROSS_PROJECT_CONTEXT` blocks mandate auto-approval).
  - WP3.3: provider-neutral staged loading. A stable user-tool list plus `load_project_tools` and a focus preload of at most 6; loaded definitions are appended for OpenAI and Claude. Project mode is unchanged.
  - WP3.4: personal mode in the chat runner (versioned instructions, project list, focus, scoped context, a gate at send and run time, page-context hints, persisted taint, per-project card checks, `steps[]`). `GET /api/assistant`.
  - WP3.5: decision cards with `actionRequest {id, version, packageHash, decidable, inline}` on the unchanged decide route; governance and full-page types link out.
  - WP3.6: `agent_delegate` batches (requester ∩ sponsor ∩ allowlist, fan-out ≤ 10, one requester-only, non-mandatable `platform.agent.delegate` confirmation). Notice messages (`ChatMessage.role = 'notice'`, migration `202611040004_chat_notice_role`) when a batch finished, with no model call. New MCP tasks are stored as `AgentWorkOrder (target: assistant)`; legacy `orbit_tasks` stay readable.
  - WP3.7: personal context store and routes, deterministic screen, grounding check, `context_remember` with a "Remembered" notice and Undo, or proposal cards when automatic memory is off.
  - WP3.8: web bubble, non-modal panel and phone sheet, `/assistant`, `/account/assistant` ("My context"), decision buttons, project badges, readable errors, org cap field and member switch. `chat.tsx` is split into a hook and views with unchanged project behaviour.
  - WP3.9: [ORBIT_ASSISTANT.md](ORBIT_ASSISTANT.md); `ORBIT_CHAT_V1.md` points to it.
- **Deviations:**
  - `search`/`fetch`/`orbit_projects` stay native MCP tools (unchanged contract).
  - `work_order_status` is named `agent_work_order_status` (the `work_` prefix belongs to the Work module).
  - `context_list` was dropped: the context is in the prompt, and the user-tool budget stays at 8.
  - Delegation batches are sibling work orders sharing a `batchId` instead of a parent row.
  - `platform.agent.delegate` is not mandatable, because a mandate cannot be limited to one agent; the optional per-agent start mandate of D-06 stays a follow-up.
- **Verification (local):** full suite (API, worker, packages, evals, web) 525 files: 5,218 passed and 7 skipped. Two characterization checks did not yet know the new user tools and a kind spelled through a constant; both were fixed and re-run (26/26). Access matrix: a new probe calls every project route of a personal space as org owner and system administrator, and none lets them in; only the 8 new routes were added to the reviewed fixture. RLS matrix passes. The membership rule is mutation-checked. API and web typecheck are clean; source and boundary checks are clean. OpenAPI only adds paths. Playwright and the browser check ran later with Phase 4 (see there). Not run: paid live turns.
- **Before rollout:**
  - Set the per-member cap in the test organization.
  - Verify the production state of `ORBIT_MCP_TASKS` and the number of live MCP tasks. A code rollback after the fold-in leaves table-backed MCP tasks unreadable to the old reader.
- **Production:** nothing deployed. **Migrations `202611040001` to `202611040004`: schema hash `de4a53246950f1c685033dbf0ce539afc46e247b9c13dcf299b21a538103b01b` (on `main` `469b1dae`; supersedes `4dfc5ec0…`) must be approved in Coolify before the `main` push.**

## Agent platform, Phase 2: Support agent (2026-11-04, branch `claude/agent-platform-architecture-128114`, not merged; flags off)

Decisions D-11, D-15, D-16 accepted by Mario on 2026-11-04 as recommended ([ADR 0021](adr/0021-agent-platform.md) addendum). Plan: [Phase 2](plans/agent-platform-phase-2.md). Docs: [SUPPORT.md](SUPPORT.md) "Support agent", [AGENT_PLATFORM.md](AGENT_PLATFORM.md).

- **Built:**
  - WP2.1: content-free `support.ticket.created` and `support.message.received` events, declared triggerable with an inbox/channel filter; hard-rule hits, unverified widget visitors and non-agent inboxes never start an agent.
  - WP2.2: Support tools for agents (reads with placeholders plus platform redaction, `support_similar_tickets`, paid `support_triage_suggest`/`support_draft_generate` inside the agent's budget, `support_apply_triage`, `support_hand_off`, notes, reply drafts, ticket changes, issue reports, send as proposal only); agent actor on timeline events, notes and drafts; inbox rule excluded for agents; `support_prepare_reply` runs the draft checks for every requester.
  - WP2.3: platform redaction and subject screening in Support's model inputs (also for `draft` inboxes); data-class provider allow-list (OpenAI only) for agent routes and the Support pipelines; erasure and retention delete the ticket's work orders and runs.
  - WP2.4: inbox AI mode `agent` (migration `202611040002_support_inbox_agent_mode`), no automatic jobs there, manual draft kept, attention item for an uncovered agent inbox; template `support.ticket_agent`.
  - WP2.5: issue reports as owner-approved proposals; agents never acknowledge sensitive tickets; ticket detail `agent` summary.
  - WP2.6: web inbox AI mode, ticket agent panel, agent timeline labels, apply-triage approval renderer, attention text, guided setup for the Support template.
  - WP2.7: scenario suite `support-agent.integration.test.ts`, unit rules, offline eval `evals/support/agent-v1.json`; the live eval scores screened sensitive cases as hand-offs.
- **Behaviour changes for existing `draft` inboxes:** subject hard-rule screening, platform redaction before the model, provider allow-list, draft checks in MCP `support_prepare_reply`, one extra content-free domain event per ticket and customer message.
- **Not done:** paid live agent eval (needs Mario's approval, cap USD 3); owner notification for an uncovered agent inbox (attention item only); Support-specific work-order output schema; Playwright `support-agent.spec.ts` or a browser check; `support_list_tickets` deliberately not offered to agents; query-embedding cost of an agent's draft is not attributed to the work order.
- **Verification (local):** API, worker, package and eval tests 403 files / 4,259 passed (7 skipped); web 104 files incl. 14 new Support agent tests; after rebasing onto `origin/main` `469b1dae` the web, Support, agent, access-matrix and RLS-matrix suites passed again (131 files, 1,093 tests); API and web typecheck clean; `next build` succeeds; source and boundary checks clean; the redaction assertion is mutation-checked. OpenAPI unchanged by Phase 2 (no new routes; the ticket detail is not in the generated contract). Not run: Playwright or a browser check, a paid live eval.
- **Before rollout:** check that no project routes `support_triage`, `support_draft` (or a Support agent's `agent_custom`) to Anthropic; D-11 would refuse those calls.
- **Production:** nothing deployed. **Migrations `202611040001` and `202611040002`: schema hash `4dfc5ec0…62d99d` (computed after rebasing onto `469b1dae`; supersedes `5c88c46e…`) must be approved in Coolify before the `main` push.**

## Agent platform, Phase 1 (2026-11-04, branch `claude/agent-platform-architecture-128114`, not merged; `ORBIT_AGENT_PLATFORM` and `ORBIT_AGENT_AUTOMATION` off)

ADR [0021](adr/0021-agent-platform.md) (accepted; Mario's decisions D-01 to D-07 and D-12 to D-14 of 2026-11-04). Plans: [architecture](plans/agent-platform-architecture.md), [Phase 1](plans/agent-platform-phase-1.md). Guide: [AGENT_PLATFORM.md](AGENT_PLATFORM.md).

- **Built:**
  - WP1.1: shared capability layer for chat, MCP and the task host; behaviour unchanged except JSON-safe output caps.
  - WP1.2: agent principal (sponsor ∩ requester ∩ allowlist, re-checked per call), central agent attribution of ActionRequests, mandate agents channel, MCP proposal quotas for delegated work orders.
  - WP1.3: principal mode of `runStructured`; `runSpecialist` delegates to it with unchanged reservation keys; task class `agent_custom`.
  - WP1.4: `AgentWorkOrder` table (FORCE RLS), `agent_work` run kind, `BudgetReservation.agentId`, entitlements port, definition schema, retention.
  - WP1.5 to WP1.7: definitions service, builder catalogue, routes, work-order execution on the worker, schedule and event triggers, delegation core, failure notice.
  - WP1.8: web agent management (`/p/:id/agents` overview, builder, versions, executions, execution detail; `/o/:orgId/agents`; sidebar entry *Agenten*; mandate form agents channel).
  - WP1.9: Marketing specialists act on behalf of the assignment's confirming owner (**behaviour change:** a demoted or removed confirming owner blocks the specialists with `AGENT_PRINCIPAL_FORBIDDEN` and opens an exception); `agentListings` contribution and `GET /agents/managed` for module-managed agents.
- **Not done:**
  - A periodic retention sweep: retention runs through the owner retention action only.
  - Organization-wide agent counting for `agentsMax`: counted per project until the entitlements table exists.
  - Module agent templates: Support's template followed in Phase 2.
- **Verification (local, own worktree test DB, 2026-11-04):** full `vitest run` 506 files, 5,074 tests passed (7 skipped); API and web typecheck clean; `next build` succeeds; source and boundary checks clean (0 violations); Coolify and PVE compose checks pass; OpenAPI and client regenerated (only the 18 new agent routes). Not run: Playwright e2e and a real browser check of the new pages.
- **Before rollout:** check that every active production assignment has a `confirmation.userId` of a current owner (WP1.9 would otherwise block its specialists).
- **Production:** nothing deployed. **Migration `202611040001_agent_platform`: the schema hash is now the one in the Phase 2 entry above (`4dfc5ec0…`), which includes Phase 2's migration.**

## Social module follow-ups P3 (2026-11-03, branch `claude/social-p3` on top of `claude/social-s10`, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-03-social-p3-polish.md](superpowers/plans/2026-11-03-social-p3-polish.md).

- **Fixed:** the calendar keeps its grid while the same range reloads and restarts the list after a move; only the organization calendar route is exempt from the administration gate; a write verification confirmed by read-back or by the owner verifies the account; Social draft notices name Social; a draft update without a title keeps it; Facebook `/feed` answers that are no Graph error are unclear; uploads carry neutral file names; the analytics view says when X figures are off and when figures were read.
- **Not done:** `editor_each` (needs a governance hook "decider per request"; still refused), the larger deferred items listed in the plan.
- **Production:** nothing deployed. No migration; schema hash unchanged (`12cf3d02…`).

## Social module phase S10 (2026-11-03, branch `claude/social-s10` on top of `claude/social-s9`, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-03-social-s10-postiz-migration.md](superpowers/plans/2026-11-03-social-s10-postiz-migration.md). Runbook: [SOCIAL_POSTIZ_MIGRATION.md](SOCIAL_POSTIZ_MIGRATION.md).

- **Built (S10):** Postiz channel mapping, read-only history mirror, draining mode (`postiz_draining`), inventory (panel and `scripts/postiz-inventory.ts`), the "Move from Postiz" section on Social → Accounts with the backend switch.
- **Not done (operations, each with Mario's go):** the per-project cutover (uLiquid, FamilyPlan, others) and the decommissioning of Postiz (§9.6, §9.7).
- **Production:** nothing deployed. No migration; schema hash unchanged (`12cf3d02…`).

## Social module phase S9 (2026-11-03, branch `claude/social-s9` on top of `claude/social-s8`, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-03-social-s9-marketing.md](superpowers/plans/2026-11-03-social-s9-marketing.md).

- **Built (S9):** Social's contract for Marketing; Marketing's `publishingBackend` setting (owner, default `postiz`); on Social: package binding of the Social account, Social blockers and duplicates in preflight, handoff at the slot as an origin-authorized Social post, reconciliation from Social, assignment drafts as Social drafts. Postiz projects unchanged (package input pinned; Marketing suites green).
- **Not built:** channels for projects without Postiz (`social:<accountId>` in policies and assignments), the analytics tool and history sync on Social, a web control for the switch (S10 brings the migration screens).
- **Production:** nothing deployed. No migration; schema hash unchanged (`12cf3d02…`).

## Social module phase S8 (2026-11-03, branch `claude/social-s8` on top of `claude/social-s7`, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-03-social-s8-analytics.md](superpowers/plans/2026-11-03-social-s8-analytics.md).

- **Built (S8):** metric readers for Facebook, Instagram and X; periodic task `social-metrics` (six-hourly, 50 calls per project and run, 30 days, failed reads retried later); setting `xMetrics` (default off, X reads are paid); `postMetrics` for Marketing (S9); routes for one post and the last 30 days; Social → Analytics and the figures in the calendar panel. OpenAPI regenerated (also adds the P1 data-deletion status route).
- **Not built:** retention of snapshots (24 months, spec §11), Instagram insights (needs `instagram_manage_insights`), figures in the MCP tools.
- **Production:** nothing deployed. No migration; schema hash unchanged (`12cf3d02…`).

## Social module phase S7 (2026-11-03, branch `claude/social-s7` on top of `claude/social-p1`, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-03-social-s7-mcp.md](superpowers/plans/2026-11-03-social-s7-mcp.md).

- **Built (S7):** five reads (`social_accounts`, `social_calendar`, `social_post_get`, `social_post_status`, `social_validate`) and five owner-decided proposals (`social_draft_create`, `social_draft_update`, `social_cancel` as W0 with mandate cost 0; `social_schedule`, `social_publish_now` as W2, never mandatable) for Orbit Chat and MCP; scope `orbit:social` in the gateway, the authorization server and the consent screen; Decisions renderers for drafts and cancellations; schedule proposals carry the exact package and their approval is the post's approval.
- **Not built:** direct MCP publishing for owners (`mcpOwnerPublishWithoutApproval` refused), analytics tools (S8).
- **Chat budget:** with the support, finance, Creative Studio and agents features on, the fixed part of a Claude chat leaves 24.3 KB instead of 33.3 KB with social on; with every module on, only about 6 KB (15.2 KB without social). The limit test counts only modules switched on in the test environment.
- **Production:** nothing deployed. No migration; schema hash unchanged (`12cf3d02…`). A client needs a reconnect to get `orbit:social`.

## Social module follow-ups P1 (2026-11-03, branch `claude/social-p1` on top of S5b, not merged; `ORBIT_SOCIAL` off)

- **Built:** the public status page of Meta data-deletion requests (`/data-deletion?code=…`, standalone, no session; `GET /api/public/social/data-deletion/:code`, public ingress only) with self-verifying confirmation codes (no stored request); media tokens accept only the canonical spelling of their signature (the S3 test that tampered with the last characters failed about once in 256 runs); the e2e seed marks its synthetic Telegram account as checked, so the six-hourly health read (no secret) no longer flags it; `navigation.spec.ts` knows the social group on a stack seeded with `E2E_SOCIAL=1`.
- **Verified locally:** the S6 Playwright spec `social-calendar.spec.ts` passes against the worktree's own test database (`E2E_SOCIAL=1`, `ORBIT_ADMINISTRATION=true`). In a full local run, single workspace specs time out intermittently while the fixture holds reads under the API's 600 per minute limit (the shell waits on `/api/setup`); each passes when run alone.
- **Production:** nothing deployed. No migration; the schema hash stays `12cf3d02df39280e332edba3cf7c5b35a2a1fafd09418084076e7dcdff3b49d9`. The Meta app's Live mode still needs a privacy policy URL (outside Orbit) and the data-deletion callback URL.

## Social module phase S5b (2026-11-03, branch `claude/social-s5b` on top of S6, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-03-social-s5b-facebook.md](superpowers/plans/2026-11-03-social-s5b-facebook.md).

- **Built (S5b):** Facebook Page sending through an own small Graph adapter (`adapters/facebook.ts`: unpublished multipart photos, one `/feed` call, Graph error mapping, read-back from `/{page}/posts`); `facebook` allowed in `ORBIT_SOCIAL_PLATFORMS` and sendable; Facebook photo rule 4 MB; read-back of unclear sends for every platform whose sender can read back.
- **Not built:** Facebook video and stories (S3b), link-only options (`link` parameter), first comments.
- **Production:** nothing deployed, no live post. No migration; the schema hash stays `12cf3d02df39280e332edba3cf7c5b35a2a1fafd09418084076e7dcdff3b49d9`. Live Facebook needs the Meta app in Live mode, `facebook` in `ORBIT_SOCIAL_PLATFORMS` and an approved write verification per Page.

## Social module phase S6 (2026-11-03, branch `claude/social-s6` on top of S5, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-03-social-s6-calendar.md](superpowers/plans/2026-11-03-social-s6-calendar.md).

- **Built (S6):** project calendar endpoint and post filters (accounts, platforms, origins) for the list; organization calendar across the member's readable projects; web calendar with month, week (half hours across clock changes) and list views, filters and scope in the address, preview panel, moving by drag and drop (pointer, touch, keyboard) or "Move to…" with the S-D6 approval rules and the clock-change choices; synthetic e2e seed (`E2E_SOCIAL=1`) and a gated Playwright flow.
- **Not built:** an organization page of its own (the scope switch lives on the project calendar), Facebook sending (S5b), MCP tools (S7), analytics (S8).
- **Not verified:** the Playwright flow `apps/web/tests/social-calendar.spec.ts` has not run against a stack (the local stack shares its database with other worktrees, which do not have the social migrations).
- **Production:** nothing deployed. No migration; the schema hash stays `12cf3d02df39280e332edba3cf7c5b35a2a1fafd09418084076e7dcdff3b49d9`.

## Social module phase S5 (2026-11-02, branch `claude/social-s5` on top of S4, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-02-social-s5-dispatch.md](superpowers/plans/2026-11-02-social-s5-dispatch.md).

- **Built (S5):** delivery gates and the new switch `ORBIT_SOCIAL_PLATFORMS`; Telegram connector albums, silent sends and link previews; `SocialProviderState` store with compare-and-set and leases; sender interface with X, Instagram (durable container workflow, quota) and Telegram adapters; queue classes `social_dispatch`, `social_deliver` (claim with fence, send outside transactions, lease expiry → `outcome_unknown`, throttles, test mode) and `social_reconcile` (Instagram processing, read-back of unknown X/Instagram sends); cancel of publishing posts, pause blocking and resume within 30 minutes, owner resolution of unclear sends; approved write verification per account; worker re-dispatch of jobs lost from Redis; web publication list, resolve buttons, posting test and renderers; events and attention.
- **Not built:** Facebook sending (no SDK adapter; decision for S5b), calendar (S6), MCP tools (S7), analytics (S8), the health endpoint.
- **Production:** nothing deployed, no live post was sent. No migration; the schema hash stays `12cf3d02df39280e332edba3cf7c5b35a2a1fafd09418084076e7dcdff3b49d9`. Going live needs, per platform: `ORBIT_SOCIAL_PLATFORMS`, live mode and external writes, and an approved write verification per account (a real post).

## Social module phase S4 (2026-11-02, branch `claude/social-s4` on top of S3, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-02-social-s4-posts.md](superpowers/plans/2026-11-02-social-s4-posts.md).

- **Built (S4):** DST-safe local times (`platform/time/zoned-time.ts`, `posts/schedule-time.ts`); posts with base text and images and inheriting per-account variants (migration `202611020003_social_post_base`); validation per platform without network (SDK `prepareTarget` for X and Instagram text, Orbit limits for Facebook and Telegram, S3 media rules); X long posts per account; package hash; owner approvals as ActionRequests `social.post.schedule` / `social.post.publish_now` (W2, owner decides, never mandatable); schedule, publish-now, reschedule, cancel, archive; post routes; web posts list, editor and approval renderer; OpenAPI and client regenerated.
- **Held back:** `editor_each` is refused until the platform has a per-project decider hook.
- **Not built:** sending (S5), calendar (S6), MCP tools (S7).
- **Production:** nothing deployed. The migration changes the approved schema hash to `12cf3d02df39280e332edba3cf7c5b35a2a1fafd09418084076e7dcdff3b49d9`; a deploy needs Mario's approval of it.

## Social module phase S3 (2026-11-02, branch `claude/social-s3` on top of S2, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-02-social-s3-media.md](superpowers/plans/2026-11-02-social-s3-media.md).

- **Built (S3):** image preparation in `packages/creative` (`prepareSocialImage`: normalized original and an Instagram-ready JPEG rendition, metadata removed, no new dependency); table `SocialMediaAsset` (migration `202611020002_social_media`); media library service and routes (raw upload, list, inline content, alt text, archive-or-delete); platform media rules (`renditionFor`, `mediaIssues`, `carouselIssues`); signed public media URLs `GET /api/public/social/media/<token>` behind the new switch `ORBIT_SOCIAL_MEDIA_PUBLIC`; web media library view.
- **Not built:** video (S3b), posts and the editor (S4), publishing (S5).
- **Production:** nothing deployed. The migration changes the approved schema hash to `c5f55a419726a69ce8dcc02e5b493d0e2842c5d031192eeb491eec8a9e6c89da`; a deploy needs Mario's approval of it. Media need `ORBIT_FILES` in production.

## Social module phase S2 (2026-11-02, branch `claude/social-s2` on top of S1, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-02-social-s2-accounts.md](superpowers/plans/2026-11-02-social-s2-accounts.md). Module doc with setup steps: [SOCIAL.md](SOCIAL.md).

- **Built (S2):** developer apps `social.app.meta`/`social.app.x` (system connections, administration); module-managed project connections for accounts (`platform/connections/project-secrets.ts`, flag `managedByModule`); single-use OAuth state with sealed PKCE verifier; X connection through the SDK OAuth provider; Meta (Facebook Login for Business, Graph v26.0) for Pages and linked Instagram accounts; Telegram publishing channels with a separate bot (`getMe`/`getChat`/`getChatMember` added to the connector); locked X token refresh; `reconnect_required` with attention and owner notification; account list, health check, disconnect and the six-hourly health task; Meta data-deletion callback on the new provider-callback path `POST /api/callbacks/<module>/<name>`; accounts view in the web; OpenAPI and client regenerated.
- **Dependency:** `@opencoredev/social-sdk` 0.5.0, approved by Mario on 2026-11-02 (`DEPENDENCY_RISKS.md`).
- **Not built:** media, posts, publishing (S3–S5) and everything after; the data-deletion status page.
- **Production:** nothing deployed; no migration in S2 (the S1 schema hash stays). Live acceptance needs the developer apps (Meta app, X app with pay-per-use credit) and a test project.

## Social module phase S1 (2026-11-02, branch `claude/social-module-plan`, not merged; `ORBIT_SOCIAL` off)

Plan: [superpowers/plans/2026-11-02-social-module.md](superpowers/plans/2026-11-02-social-module.md) (programme, decisions S-D1–S-D9 by Mario on 2026-11-02) and [superpowers/plans/2026-11-02-social-s1-module-skeleton.md](superpowers/plans/2026-11-02-social-s1-module-skeleton.md). ADR: [adr/0020-social-module.md](adr/0020-social-module.md) (proposed). Module doc: [SOCIAL.md](SOCIAL.md).

- **Built (S1):** opt-in module `social` (manifest, seven permissions, gate, versioned settings with `owner_each` default, `GET …/social/status`, `PUT …/social/settings`); installation switch `ORBIT_SOCIAL` in config, both Compose files, `.env.example` and the Compose checks; ten `Social*` tables with forced RLS (migration `202611020001_social_core`, grants in `db-deploy.ts`); boundary zones and the `forbiddenImportPrefixes` guard against `@opencoredev/social-sdk/cloud…`; web module with an overview and five placeholder views.
- **Not built:** platform adapters, OAuth, media, posts, dispatcher, calendar, MCP tools, analytics, Marketing integration, Postiz migration (S2–S12). No dependency was added.
- **Production:** nothing deployed. The migration changes the approved schema hash to `a60afc352cdcac29a43ee22aa2e67fd42069739526a4dd12531133df102ca6dc` (`scripts/check-pve-schema.sh --print-hash`); a deploy needs Mario's approval of that hash in Coolify. Rollback before deploy: drop the branch; after deploy the tables stay empty and inert while the flag is off.

## Approval UX v2 and agent mandates (2026-10-28, on `main` and deployed; `ORBIT_AGENT_MANDATES` on since 2026-10-30)

**Pushed to main on 2026-10-28 with Mario's approval** (fast-forward `aaed3d47..fa13f631`). The Coolify webhook deployed `fa13f631`, and the deployment finished at 17:43 UTC. Afterwards `/api/health/ready` reported database ok and worker ready, `/mcp/healthz` answered 200, and the new routes answered 401 without a session. The flag stays off, so no mandate can be granted. Live as of this deploy: the Support fix (G5), per-operation risk classes, the approval UX and the cross-project summary.

**Flag on in production, 2026-10-30, at Mario's request** (D-1 and D-2). `ORBIT_AGENT_MANDATES=true` was set on the coolify-pve application `Orbit Production (GitHub)` and went live with the webhook deployment of this record's commit. D-3 and D-5 keep the implemented defaults: a mandate covers only the owner who grants it, and the mandatable list is the pinned one below. No mandate exists until an owner grants one under Settings → AI & budget → Agent permissions. Rollback: set the variable to `false` and redeploy; stored mandates then stay inert.

**Live test, 2026-10-30, project uLiquid (Mario's session in Chrome, with his OK):**
- Mandate `fb4cb46d`: creative preview, assistant only, no MCP, art `none` only, at most USD 0.50 per preview, 1 per day, 1 day, no rights consent.
- First request in Orbit Chat: the run stopped with `CHAT_TOOL_LIMIT` before it proposed the preview. It was the model-call bound, not the tool calls: agent run `ab4a74f4` used all 8 model calls for 7 tools, one per step (`project_status`, four `tool_search`, `marketing_creative_options`, `knowledge_search`), and the runtime reports a turn that still wants tools after its last model call as `CHAT_TOOL_LIMIT`. Each tool search returned at most three tools, so the model searched again for the next one. The mandate was not used (`usedToday` 0). The successful direct run (`bb54e311`) also needed 7 of 8 model calls.
- **Fix (2026-10-30, on the branch):** `searchTools` loads every tool the goal names exactly, beyond the three best matches; the tool search line asks for one search naming every needed tool and for independent tools in the same step; the creative instructions call `marketing_creative_options`, `knowledge_search` and `recent_content` in one step. The flow then needs about four model calls (search, reads, create, answer). The limits are unchanged, since the work-order cost ceiling multiplies the model-call bound. Not yet verified live.
- Second, more direct request: the assistant reported that the mandate approved the preview without a separate approval. Preview `1903dd6b` finished (`completed`) at USD 0 and was not published, scheduled or sent to Postiz. The approvals list had no open request, and the mandate counted 1/1.
- The mandate was revoked afterwards (13:58 UTC; `inForce: false`).

Plan: [plans/APPROVAL_UX_V2.md](plans/APPROVAL_UX_V2.md). ADR: [adr/0019-agent-mandates.md](adr/0019-agent-mandates.md) (accepted 2026-10-30).

- **Authorization core:**
  - `ActionDefinition.riskClass` has the full ADR 0008 set.
  - Every assistant/MCP operation states its class: 37 operations, previously all `W2`; `riskClass` is required for `approvedOperation`.
  - The new `mandate` descriptor is allowed only for `W0`/`C1`/`C2`.
  - New entity kind `agent_mandates` (no migration), with the service in `platform/governance/agent-mandates.ts` (grant, revoke, read; audit `agent_mandate.granted`/`revoked`).
  - One decision function, `resolveAuthorization`/`approveUnderMandate` in `platform/governance/authorization.ts`, returns `auto_within_policy` or `approval_required` with reason codes.
  - It is applied in `approvedOperation` to new requests only. The existing `decideActionRequest` runs with the channel `mandate`. The request records `authorization`, and the audit event is `action_request.auto_approved`.
  - Owner-only web routes: `GET/POST …/agent-mandates` and `POST …/agent-mandates/:id/revoke`. There is no MCP or assistant tool for them.
- **Security fix (G5):** a delegated MCP 2.0 work order carries an MCP channel (`chat-runner.ts`). An owner's delegated `support_send_reply` therefore ran under the inbox rule `mcpOwnerRepliesWithoutApproval`, although the rule covers only the owner's own MCP calls (`docs/SUPPORT_MCP.md`). Requests recorded with a `taskId` now keep their approval. Regression test: `mcp-2-workflows.integration.test.ts` (it failed without the fix: the reply was `consumed`).
- **Creative pilot:**
  - `marketing_creative_preview_create` is `C2` and mandatable. A grant can limit the art modes, sets a cost limit per preview (at most USD 2) and the actions per day. It can also carry a separate rights consent, bound to the image model and ceiling at grant time.
  - Under a mandate, the preview job checks the mandate again before it starts and in the reservation transaction (`AGENT_MANDATE_ENDED`, nothing paid).
  - Generated art becomes approved only with the consent and an unchanged image route (`rightsSource.kind = "agent_mandate"`); otherwise it stays `needs_rights`. The preview renditions stay internal references.
  - The result adds `qa.scope: "technical"`, `rights.explanation` and `approval.generationApprovedBy`. The MCP proposal output adds `approvedBy` (all additive).
- **Further mandatable internal types (reviewed list, pinned by a test):**
  - `support_add_note`, `support_prepare_reply`;
  - `knowledge_propose_fact`;
  - `marketing_create_campaign`, `marketing_update_campaign`;
  - `work_propose_initiative`, `work_propose_tasks`, `work_propose_task_update`, `work_propose_comment`.

  Publishing, sending, external writes, coding dispatch, verification, budget, model, policy and configuration changes stay unmandatable. So do `platform.task.start` and delegated orders.
- **Approval UX:**
  - Inbox items carry `presentation {module, effect, internal, mandatable}`.
  - Every request now shows a readable title (no raw action type), module and effect badges (inside Orbit, paid, leaves Orbit, public, rules and budget), why it waits, the cost limit and the remaining time. Technical facts are in a collapsed area. Operation arguments appear as labelled values instead of raw JSON.
  - New Marketing renderer for creative previews: exact post text, image copy, the chosen image or the exact art prompt, and what the approval does not do.
  - The attention badge counts the same decidable requests as the list, so editors see their editor-decided items too.
  - New cross-project overview: `GET /api/action-requests/summary` returns counts per project, each read in that project's own transaction. The Approvals page lists the other projects with links; decisions stay on the project route.
  - Settings → AI & budget → Agent permissions.
  - The creative panel shows usage rights apart from technical quality.
- **Budget cleanup:** the assistant's `project_status.policy.modelBudget` showed the Marketing policy's legacy budget copy. It now shows the effective spending authority (`requireSpendMandate`); the shape is unchanged. `marketing_policy_get` adds `budgetsAuthoritative`. No limit changed. The Marketing heuristics that read their own monthly value (assignment and plan fit, batch sizing) are unchanged; `reserve` stays the authority.
- **Verification:** see the final report of this task in the session. In short: the new `agent-mandates.integration.test.ts` (12 tests: A, B, D incl. parallel, E, F, G, H, flag off, registry), the G5 regression, the web tests for the inbox frame, the creative renderer and the cross-project list, the access matrix (3 owner-only routes added) and OpenAPI (3 paths added, none removed).
- **Open:** D-6, the read-only production audit check for G5 (plan §7); a live re-run of the creative preview flow after the tool search fix (see the live test); a live MCP run with a real client against a deployed stack (G was covered in-process through `authorizeMcpCall`).

## Creative previews over MCP and the assistant (2026-10-28, branch `claude/orbit-creative-studio-v2-3ae0b3`, local)

Cause of the missing capability: the Creative Studio was reachable only through its HTTP routes (web UI) and needed an existing post; no MCP tool wrapped it. `marketing_prepare_package` composes creatives only for projects with the automatic opt-in (`visualIdentity.creative.enabled`, off) and then still needs the owner's image rights and a manual attach; `marketing_assignment_propose` only offers `publish` and `postiz_draft`; no MCP tool listed assets, named the usable primary logo or returned an image (MCP results were text only). Not a cache or deployment issue: the gateway builds its catalog per request.

- **Added:** tools `marketing_creative_options`, `marketing_creative_preview_create` (owner approval), `marketing_creative_preview_status`, `marketing_creative_preview_result` (feature `creative_studio`, listed while `ORBIT_CREATIVE_STUDIO` is on); entity kind `creative_previews`; worker queue `creative_preview` (one attempt); MCP image content for tool results (`ToolResult.images`, cap 512 KB); assistant instructions. Decisions CP-D1..CP-D3 and the flow: [MARKETING_CREATIVE_STUDIO.md](MARKETING_CREATIVE_STUDIO.md#internal-previews-over-mcp-and-the-assistant-2026-10-28).
- **Reused:** brand kit resolution, brief, copy and rights checks, trial composition, owner image generation with reservation/settlement, composition and `storeComposed` (now also for a preview subject), approved operations with idempotency keys and exact owner approval.
- **No** migration, dependency, new flag, route or OpenAPI change.
- **Tests:** `apps/api/tests/creative-preview-mcp.integration.test.ts` (listing on/off, options, 4:5 preview after approval with one paid image even on a repeated job, no post/mission/assignment/package/publication/Postiz row, budget and owner refusals, tenant isolation, image content), gateway test for image content.

## Marketing Creative Studio v2 (2026-10-27, on `main` and deployed; `ORBIT_CREATIVE_STUDIO` off)

Spec: [superpowers/specs/2026-10-26-marketing-creative-studio-design.md](superpowers/specs/2026-10-26-marketing-creative-studio-design.md); plan: [superpowers/plans/2026-10-26-marketing-creative-studio.md](superpowers/plans/2026-10-26-marketing-creative-studio.md); guide: [MARKETING_CREATIVE_STUDIO.md](MARKETING_CREATIVE_STUDIO.md). Branch `claude/orbit-creative-studio-v2-3ae0b3` (from `ad29a197`, current `main` merged in): plan tasks 1–21 are done (Task 21: documentation); the whole-branch review found four Important issues and ten minor ones, fixed in the final fix wave (Rulings R61–R66), whose re-review found all of them addressed; Mario approved the push: `main` at `a17163af`, deployed 2026-10-27 17:38 UTC by the Coolify webhook (health ok), with the flag off, so production behaviour is unchanged. Task 22 ran on Mario's go-ahead (below). Nothing is enabled.

- **Engine (`packages/creative`):** formats and channel mapping, seven declarative templates with variants, Pango text fitting (never cut), one-pass composition with exact-byte logo and screenshot placement, deterministic QA with calibrated thresholds, grain-insensitive art analysis. No new dependency, no migration.
- **Flag off (CS-D6, R64):** no creative route, tool or UI; the draft and strategy prompts and schemas and the assignment and MCP configuration tool schemas are pinned by SHA-256 to `ad29a197` (`creative/flag-off.test.ts`); Instagram/Facebook rules, `MEDIA_REQUIRED`, the Postiz Instagram `post_type`, draft thumbnails, the vision review task row, `carriesPackageImage` and `acceptQaFindings` exist only with the flag on. The one intended change with the flag off: partial MCP configuration changes no longer carry zod defaults (a data-loss fix). The API accepts the asset types `screenshot`/`product` and the `asset-status` field `providerUse` either way (no UI or tool sends them while off).
- **Enable sequence (R65):** the flag turns on the manual studio (with a brand kit) and the channel rules; automatic creatives (copy craft, the strategy's art plan, composed package images, assignment `creative`) need the project's opt-in `visualIdentity.creative.enabled` (Settings → Brand, owner; `CREATIVE_STUDIO_NOT_ENABLED_FOR_PROJECT` otherwise).
- **Brand kit and assets:** optional `visualIdentity` fields (logo variants, product images, imagery, typography, forbidden designs, `creative` settings with the opt-in `enabled`), asset types `screenshot` and `product` (offered by the upload forms and the Drive import with the flag on, R61), `providerUse` gating the bytes sent to a provider (reference images, vision review; the owner's toggle "May be sent to AI providers" in the asset library and the brand kit, I2).
- **Service:** creative brief and art direction, pipeline with bounded free and paid corrections, persistence as `creatives` entities and bound renditions, vision review (task class `creative_review`; not for a superseded creative or one that needs rights), eight routes behind the flag with strict bodies and content-free error details. Image copy follows the banner copy rules everywhere (R66): invisible characters and links are refused, figures, promises and bare hosts leave the creative for the owner.
- **Integration:** strategy and copywriter creative output, review checks, assignment field `creative` (exclusive with `banner`; CS-D7: agent authority covers no creative, also one attached in the studio), package image composition per draft, Instagram and Facebook channel rules with `MEDIA_REQUIRED` (flag on), rendition rights in preflight and the Postiz draft handoff.
- **UI:** creative panel in the content detail, Brand kit section in Settings (with the project opt-in and provider use), creative row and consent in the assignment card, rendition thumbnails for drafts awaiting the owner (flag on).
- **Acceptance A–E** pass offline with two fictional demo brands (0 USD); a Playwright flow ran against a local stack.
- **Live acceptance (Task 22, 2026-10-27, local isolated database):** `scripts/creative-live-run.ts --pay`, started by Mario with his key from the keychain (never stored). Per brand (Lumora Home, Kestrel Analytics): one `gpt-image-2.5-flare` image (1536×1024, medium, no references), owner rights approval, recompose, one `gpt-6.1-sol` vision review. Both: `needs_rights → composed`, deterministic QA pass with no failed check, vision verdict pass (Lumora brand fit 5, message fit 3; Kestrel brand fit 5, message fit 4). Cost booked: USD 0.510 (2 × 0.250 image ceiling + reviews 0.0054 and 0.0051); worst case was 0.70, cap 1.00. Quality gaps (follow-ups): a manual brief takes the motif from the post title, so Lumora's art shows a mug in daylight instead of lamps at dusk; the vision reviewer suggests readable dashboard metrics, which the art rules forbid (its instructions should say the art never carries text or UI); compositions of detailed art are about 1 MB PNG for 1200×630.
- **Rollout note:** compose changes alter rendered bytes; stored creatives recompose differently after a deploy. uLiquid's `brand_landscape` banner is unchanged (CS-D3); migrating it to a generic template is a follow-up.
- **Open:** flag decision, the follow-ups from the live run, creative cases in the review eval set (CS-D7), migrating uLiquid's `brand_landscape` banner (CS-D3).

## Assignments in Claude chats (2026-10-26)

The assignment tools (`assignment_intake`, `assignment_propose`, `assignment_change`, `assignment_list`, `run_status`, and the marketing plan tools of the same feature) were deferred and offered only with tool search, which only OpenAI models from GPT-5.4 have. A project whose chat runs on Claude (FamilyPlan) therefore could not propose an assignment. The chat runner now tells modules `fullTools` when the chat model is Anthropic's; Marketing then turns the `agents` feature on and sends the assignment instructions with "call … first" instead of "find … with tool search". OpenAI chats without tool search keep the previous answer ("not available in this setup"). The tools stay within `CHAT_MAX_INPUT_BYTES` (the size bound already counts every tool in full). No migration, flag or API change.

## Claude specialist calls: streaming and named cut-offs (2026-10-26)

Claude calls through `respond` (structured runs, marketing specialists, Support AI, finance extraction, knowledge workspace) and draft `generate` now stream to the final message, so the 45/60-second client timeout no longer limits a long answer. A cut-off answer is named: `AGENT_OUTPUT_LIMIT` for structured runs and specialists, `MODEL_OUTPUT_LIMIT` for drafts, each with its cost settled. Found while preparing the FamilyPlan end-to-end test (`docs/plans/familyplan-p4-e2e-test.md`): FamilyPlan's Claude routes had 1,800–3,000 output tokens. No migration, no flag, no API change.

## Issue center phase 3 (2026-10-26, pushed to main with Mario's approval; `ORBIT_ISSUES` off)

Plan: [plans/issue-center-phase-3.md](plans/issue-center-phase-3.md); ADR: [adr/0018-issue-center.md](adr/0018-issue-center.md); guide: [ISSUES.md](ISSUES.md); privacy assessment in [SECURITY_REVIEW.md](SECURITY_REVIEW.md#issue-center-adr-0018-prepared-2026-10-26-local-only). Mario's decisions Q-P3-1 to Q-P3-6 of 2026-10-25 apply. Scope: the plan's MVP (WP3.0–WP3.9, WP3.11 with manual records, WP3.12, WP3.13, WP3.15). The GitHub App (WP3.10) and Sentry/monitoring (WP3.14) are not built.

- **Platform:**
  - redaction profiles (`strict`, `standard`) with IBAN, Luhn card, IP, JWT, credential-URL and name detectors;
  - `moveLinks` for merges;
  - `scrubWebhookBody`, which drops a processed webhook's raw body;
  - handoff targets that name the object types they take, and `handOff` for internal targets;
  - task class `issue_triage` and run kind `issues`;
  - MCP scope `orbit:issues`.
- **Issues module:** `ORBIT_ISSUES` (default off); six permissions (diagnostics and GitHub sensitive); settings with Mario's defaults (36/12 months, `autoFixReady` on, AI triage off).
  - The status machine, intake with a daily cap, manual and signed webhook/n8n sources (contract `issues.report.v1`), stage 1–3 duplicates and person-only merges.
  - AI triage suggestions, `work.task_from_issue` and loop-free sync rules S1–S7, manual delivery records, a releases view, attention items and retention.
  - Four reads and four proposals for the assistant and MCP; 26 routes, and three Support routes for the hand-in.
- **Support:** report a ticket as an issue (redaction preview, sensitive acknowledgement, ticket unchanged), issue chips, an internal note and attention on release, `support.contact.erased` on erasure, and `support_report_issue` over MCP (both scopes).
- **Web:** dashboard, list with issue detail, triage queue, releases, settings with inbound sources (secret shown once), home card, attention texts, approval renderers; the Support ticket action.
- **Migration (additive):** `202610260001_issues_core` (eight tables, and `AgentRun_kind_check` widened by `issues`).
- **Eval:** `evals/issues-dedupe/` v1, 62 labelled queries: recall@5 1.0, top-1 1.0, and no suggestion for the 14 unrelated reports. The numbers are optimistic: the glossary was extended on the misses of the first run (0.792).

**Deviations from the plan:**

- `IssueDelivery` ships in the core migration, because the MVP needs manual records; there is no `0002_issues_github` yet.
- `pg_trgm` is not used: duplicate search is full-text and Dice scoring only (R-P3-11).
- The AI suggestion is stored in `Issue.aiTriage`; history rows keep keys only.
- The work module's PM subscriber for issue recommendations is not built; the triage suggests whether to create a task instead.
- The `issue_dedupe` task class, the vector stage and the AI judge are not built.
- S6 shows an attention item instead of an ActionRequest; the issue center never changes a task.
- Tasks need a confirmed issue.
- One report per Support ticket (a second hand-in returns the existing report).
- No attachment routes.
- The e2e spec covers the UI flow without the Support hand-in, which needs an inbox; the integration test `issues-sync` covers the full chain including the Support note.

Verification (local, worktree database): 
- Full suite: 3,888 passed / 2 failed / 7 skipped, with no paid call (models scripted). The two failures were expected registration lists (module order; scopes of the new `support_report_issue`); both were fixed and the two files rerun green.
- Root and web `tsc`, the source check, boundaries (0 violations), the Coolify compose check, `next build` and `git diff --check` pass.
- OpenAPI regenerated: 29 new operations, none removed.
- Access matrix reviewed: only additions; every new route answers 404 while the module is off.
- RLS matrix with the eight new tables.
- The e2e spec `apps/web/tests/issues.spec.ts` was not run, because it needs a stack with the flags on.

**Pushed to main on 2026-10-26 with Mario's approval.** The push deploys the additive migration `202610260001_issues_core`. Before the push, `origin/main` (`925b6798`, `bd26490b`: the task class `knowledge_evaluation` next to `issue_triage`) was merged in and everything was checked again. The full suite passed with 3,908 tests, 7 skipped and 0 failed. Root and web `tsc`, the source check, boundaries, the Coolify compose check and `next build` were green, and OpenAPI was unchanged after the merge. `ORBIT_ISSUES` stays off; nothing was enabled and no paid call was made. Further rollout steps (`ORBIT_ISSUES`, `ORBIT_MODULE_ROLES`, enabling it in projects, AI triage routes and the first live run, an n8n source with `ORBIT_PUBLIC_INGRESS`, GitHub App, Sentry) each need their own approval ([ISSUES.md](ISSUES.md#rollout-runbook-each-step-needs-marios-approval)).


### Issues, GitHub slice 1 (WP3.10a, 2026-11-05, branch `claude/jolly-haslett-d18222`)

Spec: [superpowers/specs/2026-11-05-issues-github-design.md](superpowers/specs/2026-11-05-issues-github-design.md); guides: [integrations/github-app.md](integrations/github-app.md), [ISSUES.md](ISSUES.md#github).

- **Implemented and tested on the branch:** the platform `github_app` connection provider and client, the issues `github` settings allow-list, preview/create/link/refresh/unlink/reconcile routes, the `issues_github` worker job with marker-based exactly-once, the owner-decided proposal `issues_propose_github_issue`, web block and settings, OpenAPI and client regenerated.
- **Not merged, not deployed, not enabled:** `ORBIT_ISSUES_GITHUB` is off; no GitHub App exists yet, no connection or grant, no live acceptance. No migration, so no schema hash approval is needed.
- **Not built:** inbound PR/check linking via repository webhooks (10b) and release detection (10c) are planned. Sentry and monitoring sources (WP3.14) and the vector and AI judge duplicate stages remain not built.

## Index check without JSON (2026-10-26, local)

Knowledge → search index: a fully embedded generation offers "Check" (German UI: "Prüfen"). Orbit writes the test questions itself (task class `knowledge_evaluation`, one batch of 15 passages per `index_evaluation_set` job, paid within the AI budget, estimate shown first), builds the control questions without a model, shows everything for review (untick questions), and starts the normal live evaluation (`start-evaluation-set`). The panel shows phase, progress and the result in words and is translated (en/de); the JSON field is gone. New owner actions `generate-evaluation-set` and `start-evaluation-set` (access matrix reviewed: owner only, editors and viewers forbidden). No migration, no flag, OpenAPI unchanged. The questions are model-written from the passages, not independently labeled (Mario's decision, 2026-10-26).

## FamilyPlan work orders and index status (2026-10-26, local branch `claude/eds-orbit-familyplan-errors-dcacbc`, not deployed)

Analysis and plan: [plans/familyplan-marketing-knowledge-fixes.md](plans/familyplan-marketing-knowledge-fixes.md).

- **`CHAT_MODEL_OUTPUT_LIMIT`:** a chat or work-order call cut off by the route's output limit is settled with the reported usage (no unclear outcome), recorded with its tokens, and continued in the next model call (at most two continuations per turn). A turn that still ends blocked keeps its full text as the work-order result; `orbit_get_task_result` returns up to the turn's 8,000 characters (was 4,000). Work orders are told to keep the final answer under about 1,000 words.
- **Index generations:** `knowledge_evaluation_get` and `GET /indexes` report a phase per generation (`embedding`, `ready_for_evaluation`, `evaluation_failed`, `evaluated`, `active`, `retired`, `corpus_changed`) and the next step; the web view shows embedded/total chunks and only that step. The `evaluate` proposal names dataset chunk ids outside the generation's corpus before approval (`EVALUATION_CHUNKS_NOT_IN_INDEX:<ids>`).
- No migration, no API contract change (the routes are untyped), no flag. Production configuration (the FamilyPlan `chat_operator` route), the paid index steps and the knowledge clean-up are open owner steps.

## AI project manager phase 2 (2026-10-26, merged to main with Mario's approval; `ORBIT_WORK_PM` off)

Plan: [plans/ai-project-manager-phase-2.md](plans/ai-project-manager-phase-2.md); ADR: [adr/0017-ai-project-manager.md](adr/0017-ai-project-manager.md); guide: [WORK.md](WORK.md#ai-project-manager-phase-2-adr-0017). Mario's decisions Q-P2-1 to Q-P2-6 of 2026-10-25 apply.

- **Platform:**
  - `runStructured` for bounded, schema-validated agent runs (read tools only, per-call reservation, unclear calls never resent);
  - task classes `pm_plan` and `pm_analysis` and run kind `work_pm`;
  - the handoff registry with the event `platform.handoff.status_changed`;
  - `platform/privacy/redact.ts`;
  - strictly validated automation callback results per event;
  - MCP scopes `orbit:work.pm` and `orbit:work.coding`.
- **Work module:** `ORBIT_WORK_PM` (default off); PM settings (budget USD 2 per day, propose-only autonomy, coding budget, repositories); per-initiative state; planning with an editor-approved apply; nine monitoring rules without AI; reports and re-prioritization proposals; research and analysis handoffs; coding work orders (manual provider, and the automation provider tested against a fake endpoint); four assistant reads, two in-app requests and four MCP proposals; 26 routes.
- **Web:** PM panel per initiative, plan review, handoffs and coding runs per task, PM settings, renderers for every PM approval type, attention texts.
- **Migrations (additive):** `202610250007_work_pm_run_kind`, `202610250008_work_pm`, `202610250009_work_handoffs`.
- **Eval:** `evals/work-pm/`, with a dry-run worst case of USD 0.91 for 6 goals under a USD 2 ceiling. No live run.

**Also fixed (affects Phase 1; shipped separately to main as `17baf6a9`, live 2026-10-26 04:22 UTC, see the entry below):** the approvals list (`GET /action-requests`) showed only owner-decided requests and only to owners. Work proposals that an editor decides therefore appeared nowhere, so MCP work proposals could not be approved in the UI. It now also lists editor-decided types that opt in (`inbox: "editors"`: the work types) to members who write in the module. For MCP types, the module's summary now wins over the raw arguments, so the work renderers match. Access matrix: editor `GET /action-requests` 403 → 200; viewers still 403.

**Deviations from the plan:**

- A `WorkHandoff` table records handoffs; the plan had no handoff record.
- The MCP request tools are named `work_pm_propose_plan` and `work_pm_propose_report`, and their action types are `work.mcp.*`, not `work.pm.run`. The in-app tools keep the names `work_pm_request_*`.
- The MCP coding proposal's owner approval is the dispatch; there is no second approval.
- The monitor debounces in five-minute buckets instead of ten.
- Prompt texts are versioned constants in `pm/instructions.ts`, not `.md` files.
- No Playwright spec `work-pm.spec.ts`: there is no server-side test transport for the model. The views were checked in the browser on a local stack with seeded data: initiative panel, plan review, approval in the inbox, the applied plan, the redacted coding brief, PM settings, and no overflow at phone width.

Verification (local, worktree database): full suite 3,812 passed / 7 skipped / 0 failed (no paid call; models scripted); root and web `tsc`, source check, boundaries, Coolify compose check, `next build`; OpenAPI regenerated (26 new PM routes, nothing removed or changed); access matrix reviewed (26 new routes, all 404 while the module is off; editor `GET /action-requests` 403 → 200); eval dry run. A self-review found two problems, both fixed with tests: an editor's MCP coding proposal failed at the owner's approval, and the opened approvals list would have shown Marketing's chat confirmations. E2e was not run (see above).

**Pushed to main on 2026-10-26 with Mario's approval (the push deploys the three additive migrations). `ORBIT_WORK_PM` stays off; no paid call was made.** After the merge with main the migrations were renumbered after `202610250006_ai_organization_budget`, the PM task classes were added to the new model choice, and the full suite ran again: 3,830 passed / 7 skipped / 0 failed. Each further rollout step (routes, live evaluation within its budget, the flag, budgets, an n8n coding workflow) needs its own approval.


## Approvals list for editors (2026-10-25, fix for project management phase 1)

The approvals list (`GET /api/projects/:id/action-requests`, Approvals page) showed only owner-decided requests, and only to owners. Project management proposals, which an owner **or editor** decides (ADR 0016 D-7), therefore appeared nowhere in the UI. That includes MCP work proposals, whose approve link points to this page. It now lists every pending request the member may decide, with their role in the type's module:

- owner-decided types: for owners;
- editor-decided types that opt in with `inbox: "editors"` (every editor-decided `approvedOperation`, today the work proposals): for members who write in the module.

Marketing's editor-decided package confirmations stay in chat, as before. For MCP action types the module's summary now wins over the raw arguments, so the work renderer matches. Access matrix: editor `GET /action-requests` 403 → 200 (filtered per type); viewers stay 403. Tests: `work-mcp`, `content-packages`, `mcp-proposal-flow`, `decisions.test.tsx`, access matrix.


## Central AI management phase C: organization budget, monthly project budget, usage (2026-10-25, branch `claude/eds-orbit-architecture-audit-00cc6b`, local; not pushed, `ORBIT_AI_ORG_BUDGET` off)

Plan: [plans/ai-central-management.md](plans/ai-central-management.md), section 7. Phase B is live since 2026-10-25 18:24 UTC (`d8871fa7`).

- **Organization budget and provider caps.** New table `OrganizationAiBudget`; routes `/api/organizations/:id/ai/budget`.
- **Organization month counters.** Table `OrganizationSpendCounter`, enforced in `reserve` and moved on settle. Seed script: `scripts/ai-org-budget-seed.ts`.
- **Spending authority profile `monthly`.** Derived day and run limits (D-4).
- **Organization usage across projects.** Route `/api/organizations/:id/ai/usage`.
- **Refusal codes as sentences.**
- **Migration** `202610250006_ai_organization_budget` (additive). Access matrix +3 rows.

Verification (local, worktree database, migration applied with `scripts/test-db-for-worktree.ts`):
- full suite 3,767 passed / 7 skipped / 0 failed;
- new `ai-org-budget.integration.test.ts` 6/6;
- access matrix regenerated with additions only;
- RLS matrix with both new tables classified;
- root and web `tsc`, boundaries, source check, Coolify compose check;
- OpenAPI client regenerated (two new paths).

Not checked in a browser.

## Central AI management phase B: standard models and guided setup (2026-10-25, branch `claude/eds-orbit-architecture-audit-00cc6b`, local; not pushed, `ORBIT_AI_DEFAULTS` off)

Plan: [plans/ai-central-management.md](plans/ai-central-management.md), section 7. Phase A (price catalog) is live since 2026-10-25 16:17 UTC (`f263dfea`, save fix `517a5030`).

- **Model presets.** A provider plus a level (Günstig / Ausgewogen / Beste Qualität) chooses the models.
- **Organization standard.** The organization's (and system's) standard is stored on the AI profile.
- **Project model choice.** Organization standard, own level or own settings, with per-task deviations.
- **Guided first setup.** Key, models, budget.
- **New routes.** `/api/admin/ai/defaults` and `/api/organizations/:id/ai/defaults` (access matrix +6 rows), and section `routing` of `ai-configure`.
- **No migration.**

Verification (local, worktree database):
- full suite 3,759 passed / 7 skipped / 0 failed;
- new `ai-defaults.integration.test.ts` 7/7;
- related AI, connection, RLS and paid suites 154/154;
- access matrix regenerated with additions only;
- web preset test 2/2;
- root and web `tsc`, boundaries, source check, Coolify compose check;
- OpenAPI client regenerated (two new paths).

Not checked in a browser.

## Project management phase 1 (2026-10-25, deployed via `5f89cc00`; `ORBIT_WORK` off)

Plan: [plans/project-management-phase-1.md](plans/project-management-phase-1.md); ADR: [adr/0016-project-management-links-events.md](adr/0016-project-management-links-events.md); guide: [WORK.md](WORK.md). Mario's decisions Q-P1-1 to Q-P1-5 of 2026-10-25 apply.

- **Platform:** object links (`ObjectLink`, link types contributed by modules, permission redaction, weekly prune) and domain events (`DomainEvent`, queue `domain_event`, origin filter, depth limit, 30-day retention). `approvedOperation` gains `deciderRole`; `ToolFeature` gains `work`; content scope `orbit:work`.
- **Module `work`:** opt-in behind `ORBIT_WORK`; initiatives, milestones, tasks, subtasks, checklists, dependencies, comments, attachments, watchers, history; 43 routes; attention, notifications, daily due scan; link types also in Support (tickets), Marketing (campaigns, assignments) and Knowledge (documents).
- **Web:** overview, initiatives, board (`@dnd-kit` 6.3.1/10.0.0/3.2.2, approved), list, detail, milestones, my tasks, settings, home card, decisions renderer.
- **Assistant/MCP:** five reads, four proposals decided by owners or editors.
- **Migrations (additive):** `202610250004_platform_links_events`, `202610250005_work_core`.

Verification (local, worktree database): final full suite 3,717 passed / 7 skipped / 18 failed in 8 files; those 8 files failed only because a dev-stack env file in the worktree switched `ORBIT_WORK`, `ORBIT_SUPPORT` and `ORBIT_MODULES` on for the test process, and pass without it (101/101); web tests 574 passed; root and web `tsc`, boundaries, `next build`, Coolify compose check; Playwright `work.spec.ts` 2/2 on a local stack. Four other e2e tests (`navigation`, `workspace`) fail on this stack for reasons outside this branch (the settings label "AI" from `8a3295d9`, rate limits after repeated sign-ins, fixture state).

Code review before delivery (security, RLS, permissions, MCP): eight findings, all fixed with regression tests in `15ee8c21`. Link checks start from the project role and the member's own module roles. A module's route removes only links with one of its objects on a side. Released attachments and deleted tasks free their files. Proposals are checked at proposal time, and MCP hides those clients may not propose. A status's category change records history, completion time and events. Task pages are sorted and paged in the database, and the board says when it truncates.

After merging `origin/main` (migrations renumbered after `202610250002_ai_model_prices`): full suite 3,748 passed / 7 skipped / 0 failed on a reset worktree database; root and web `tsc`, source check, boundaries, Coolify compose check, `next build`; OpenAPI client regenerated without changes. E2e was not rerun after the merge.

**Deployed 2026-10-25 16:32 UTC** (Mario's approval; push `f263dfea..5f89cc00`, Coolify deployment `iuj3cmcs4jl19th18jssgpkb`): application healthy, `/api/health/ready` reports database and worker ready, MCP metadata lists `orbit:work`, work routes answer 404 with the module off. The deploy log was not read (token lacks `read:sensitive`). **`ORBIT_WORK` stays off;** enabling it needs Mario's separate approval.

## Architecture clean-up phases 1 and 2: AI spending authority on the platform (2026-10-24, branch `claude/eds-orbit-architecture-audit-00cc6b`, local; not pushed)

Plan and decisions: [plans/orbit-architecture-cleanup.md](plans/orbit-architecture-cleanup.md); ADR: [adr/0015-ai-spend-policy.md](adr/0015-ai-spend-policy.md).

**Phase 1**
- AI key status as calls use it.
- Routes without a key.
- Neutral readiness texts.
- Fallback assistant prompt.
- Support boundary zones.

**Phase 2**
- The AI spending authority as a platform record (`ai_spend_policies`), with:
  - a dual read of the Marketing policy budget;
  - `reserve` enforcing it;
  - owner action, route, MCP tools and backfill script;
  - rollback flag `ORBIT_SPEND_POLICY_SOURCE`.
- Approval requirements per type.
- Settings → AI & budget.
- Readiness by enabled module.
- `ORBIT_TELEGRAM` and `ORBIT_MARKETING`.

**Phase 3**
- Key rule v2 behind `ORBIT_AI_KEY_RULE_V2`, with a dry-run report.
- Claude-only projects: full-text search, and no unknown-outcome reservations for missing embedding keys.
- Capability status for text, search and images.
- Provider budgets for OpenAI, inherited from AI profiles.
- One save path (`ai-configure`).
- One AI settings place.
- Platform files moved to `platform/`.

3.7 closed on 2026-10-25: the integrations admin and Slack stay in Marketing, and Drive waits for Q-06 (see the plan). 3.8 is done locally on 2026-10-25: strict `platform` is the default, and `fallback` and `marketing` are the rollback levels. The backfill ran in production on 2026-10-25, and `ORBIT_AI_KEY_RULE_V2` has been on since 2026-10-25 09:01 UTC.

**Not deployed.** Production needs the deploy approval and, separately:
- the spending-authority backfill run;
- the key rule report before `ORBIT_AI_KEY_RULE_V2`.

## Finance: AI extraction for documents received while AI was off (2026-10-24, branch `claude/finance-extraction-recovery`)

- **Cause:** documents that arrived while `aiExtraction` was off were left in review with `ai_off`, and nothing could start their extraction later (switching AI on did not pick them up, Retry refused documents in review). EDS-Labs also has no active policy, so paid calls stop at `POLICY_REQUIRED`. Details: `docs/FINANCE.md`, "Incident 2026-10-24".
- **Fix:** backlog queue when AI is switched on, manual start for documents without an AI result (consent, policy, no hand edits), processing status and error list (API, review page), failure codes on the document.
- **MCP:** `finance_list_documents`, `finance_get_document`, `finance_get_processing_status`, `finance_list_processing_errors` (scope `orbit:finance.read`) and the owner-approved proposal `finance_retry_extraction` (scopes `orbit:propose` + `orbit:finance.extract`); MCP 2.0 tasks naming finance need `orbit:finance.read`.
- **Verification (local, rebased on `9268c198`):** full suite 340 files / 3647 tests passed (7 skipped), root and web `tsc` clean, `git diff --check` clean. Not yet deployed; the affected invoices still need an active EDS-Labs policy and a manual "Run AI extraction" to be retested.

## Live: finance, global administration and central connections (2026-10-23)

- **Deploy:** `main` at `d20b587`, Coolify deployment `pz2aqs8syjum7hlre5fl38ew`, finished 14:59:52 UTC.
- **Earlier failures:** three deployments (14:27, 14:42, 14:44) failed in the image's `runtime-base` `apt-get` step with exit 100. The cause was on the server (disk/apt); Mario fixed it there and no code changed.
- **Verified:**
  - readiness ok (database, worker);
  - new code live (`/api/setup` has `passwordReset`, the anonymous finance route answers 401);
  - administration, account, connection and share routes answer 404 before authentication, so their flags are off;
  - the migrations are inferred from `migrate` completing before api and worker start, not read from the database.
- **First system administrator:** granted by Mario on 2026-10-23 with `scripts/system-admin.ts grant` in the api container (user `78f3cf78-9021-432a-b8ea-315cb1eaf5a1`, audited as `system:cli`); `list` shows exactly this administrator.
- **Flags on (2026-10-23):** Mario set `ORBIT_ADMINISTRATION=true` and `ORBIT_ACCOUNT=true` in Coolify. The first redeploy failed while fetching Git (server DNS), and the second ran with the old values. The third, deployment `5uibd39hvay37rkbxkmnc9pd` at 15:29 UTC, made them effective.
  - Verified anonymously: the account and admin routes answer 401; central connections still answer 404.
  - Verified with Mario's session: `systemAdmin: true`, `/admin` overview (1 user, 1 admin, 1 organization, 2 projects, system mail missing), the audit shows `system_admin.granted` by `system:cli`, `/account` lists 4 sessions with the current one marked, and the account menu shows Account, Organization settings and Administration.
  - Not exercised, because each would change a real account: invitations, deactivation and role changes.
- **Next, each separately approved:** optional system SMTP, then `ORBIT_CONNECTIONS`.

## Knowledge indexing and RAG search repair (2026-10-23, local; not pushed)

Branch `claude/knowledge-indexing-repair`, root cause and operations in `plans/knowledge-indexing-repair.md`. FamilyPlan's 12 imported documents (84 chunks) could not be found, for two reasons. First, their source is classified `authority: generated`, which every retrieval excludes. Second, MCP `search`/`fetch` required `publicUse`, and the source is internal. `embedded: 0` is expected (`knowledge_add_document` never buys embeddings; full-text retrieval works without them). Latent defects found and fixed: any source settings change (rights, pause/resume) left stored documents on the old generation and permanently unsearchable, and manual sources expired after 7 days unnoticed.

Changes:
- `restampSource` backfill: idempotent, keeps content and import time, carries embeddings, runs automatically after every settings change.
- Owner actions `source-settings` (authority, freshness window) and `source-reindex`.
- Per-source index status (pending/indexing/ready/failed/stale, blockers, counts, jobs, last error) in Knowledge → Sources, `knowledge-health`, MCP `knowledge_sources` and the `knowledge_add_document` receipt.
- MCP reads with `purpose: "internal"` (model right only; decision Mario 2026-10-23). Internal evidence is never public-ready; marketing, assistant and support stay public.
- Full-text retrieval ranks passages with all terms first and fills with partial matches, so natural-language questions find answers.

Risk: medium-high (retrieval eligibility of the MCP surface; evidence validation). Evidence:
- Full suite 3,581 passed / 7 skipped / 0 failed.
- New `apps/api/tests/knowledge-indexing.integration.test.ts` (9 scenarios: import → searchable, update without duplicates, failed job, retry/backfill idempotency, generated → official, pause/revoke, modelUse false, publicUse false never public, project isolation).
- Gateway case in `mcp-read-surface` (internal content found with citation, generated not); updated `mcp-knowledge-read` (internal readable, evidence never public-ready); web test for the status panel.
- Access matrix: two new owner-only rows, no existing cell changed.
- Root and web typecheck, boundaries, Next build.

Production: after deploy the owner sets the FamilyPlan source to `official` (freshness 8760 h); no migration.
## Project administration over MCP (2026-10-24, LIVE via aaab5a65 09:25 UTC; flag on since 09:39 UTC)

- **MCP tools** (see `docs/MCP_PROJECT_ADMINISTRATION.md`):
  - Reads (`orbit:read`): `marketing_policy_get`, `ai_models_get`, `integrations_get`, `knowledge_evaluation_get`, `project_readiness_get`.
  - Owner proposals (`orbit:propose`, executed only after approval in Orbit): `marketing_policy_update`, `ai_models_update`, `integrations_configure`, `knowledge_evaluate`.
  - The owner-only read check `integration_verify`.
- **Safety:**
  - Every proposal stores and re-checks the exact settings it changes (`approvalContext.changes`), with a version lock and an idempotency key.
  - Policies over MCP are `observe` or `assisted` (`human_each`), never autopilot.
  - Only verified, catalogued or profile-priced models can be selected; no keys pass through MCP.
  - Postiz write verification (a real post) stays in Orbit.
- **Readiness fixes:** it now reads the effective AI configuration (central profiles and granted keys), so projects on central keys no longer report `VERIFIED_OPENAI_MODELS_REQUIRED` and image blockers wrongly. Bound Postiz connections count their organization-assigned channels.
- **Claude projects:** chat and text drafting count as ready when their routes resolve to a verified, priced Claude model with an Anthropic key, not only with an OpenAI key (found on FamilyPlan live, 2026-10-24).
- **Claude chat refused with `MODEL_REQUEST_NOT_ACCEPTED` (2026-10-24):** Anthropic refused the assistant's strict tool set ("compiled grammar is too large", first above its documented limits of 20 strict tools and 16 union-typed parameters). Tools now go to Claude without `strict`; the services validate every input. A refused call's span records the provider's status, error type, message start and request id.
- **Assistant tool loop (2026-10-24):** up to 16 tool calls per turn (model calls stay at 6); Claude calls tools in parallel and stopped at 8 with `CHAT_TOOL_LIMIT` before it could act. Claude gets the full tool schemas with their bounds, and any invalid tool input returns `TOOL_INPUT_INVALID` with the fields to fix instead of a bare error code.
- **Assistant limits (2026-10-24, `platform/assistant/chat-limits.ts`):** 8 model calls, 16 tool calls and 128 KB input per call for the chat and delegated work orders (were 6, 8 and 64 KB), 96 KB for agent specialists (was 48 KB). The work-order cost ceiling uses the same constants. Spend stays bounded by the policy budgets; the size check now assumes every feature on and every tool in full (Claude) and requires 48 KB of room.
- **Facts of found proposal passages:** a search that finds the passage of a verified-facts source (a reviewed knowledge proposal: its quote) also returns that source's verified facts, under the same rights, validity and size rules. Their generated keys (`knowledge.<topic>.<id>`) are never named by a question, so the assistant saw the website quotes but no fact and the draft tool refused with `FACTS_REQUIRED`. Explicit `factKeys` requests stay exact.
- **Draft cost without a query embedding:** draft proposals price a query embedding only when the active index holds embeddings (`indexHasEmbeddings`, the rule the search uses). FamilyPlan's Instagram draft failed with `CURRENT_PRICE_REQUIRED` because the estimate priced `text-embedding-3-small`, which a full-text search never buys.
- **Knowledge analysis keeps exact proposals:** proposals whose quote does not match the source word for word are dropped and counted (`droppedProposals`); the run fails only when no quote matches. Before, one inexact quote among 13 discarded the whole paid run (FamilyPlan website, `KNOWLEDGE_EVIDENCE_INVALID`).
- **Website knowledge import:** a page may have up to 1 MB of HTML and 100,000 characters of text, the bounds of an uploaded file; familyplan.cloud's home page (174 KB of HTML, 11,656 characters of text) failed the former 100 KB HTML limit with `DOCUMENT_TOO_LARGE` before any model call.
- **In-app chat without MCP module operations:** the `mcp_tasks` operation tools (~22 KB of schemas) are offered only in delegated MCP work orders; a Claude chat on FamilyPlan hit `CHAT_CONTEXT_LIMIT` after three model calls with them loaded.
- **`CHAT_CONTEXT_LIMIT` with configuration/administration on:** the MCP proposal tools (configuration, policy, AI models, integrations, evaluation) are offered to outside clients only; the assistant keeps the read tools. The input size check counts these features.
- **Knowledge search without embeddings (2026-10-24):** an active index without a single embedding is searched full-text without buying a query embedding. Before, the assistant's and Support's searches on such a project (FamilyPlan) failed with `CURRENT_PRICE_REQUIRED`, since the project had no embedding price or OpenAI key. Indexes with embeddings keep the paid hybrid path and its checks.
- **Global models in `ai_models_update`:** models verified in the deployment configuration or a system or organization AI profile can be selected again by a project with its own settings, with their global prices.
- **FamilyPlan RAG dataset:** `evals/knowledge/familyplan-knowledge-2026-10-24.v1.json` (56 positive, 14 negative cases; review sheet beside it), checked by `knowledge-eval-datasets.test.ts`.
- **Shared services:** the policy save, connector attach/check and index build moved into functions shared by Orbit and MCP, unchanged.
- **Flag:** `ORBIT_MCP_PROJECT_ADMINISTRATION` (default off); proposals also need `ORBIT_MCP_PROPOSALS`. No migration.
- **Tests:** `project-administration-mcp.integration.test.ts` (9 cases, FamilyPlan-like project on central Postiz, Matomo and OpenAI connections).

## Project configuration over MCP, campaign-type fields (2026-10-23, local; not pushed, flags off)

- **MCP tools:** `project_configuration_get` (`orbit:read`) and `project_configuration_update` (`orbit:propose`, owners, executed only after owner approval). See `docs/MCP_PROJECT_CONFIGURATION.md` and `plans/project-configuration-mcp.md`.
- **Required fields depend on the campaign types:** `campaignTypes` in the Marketing profile; `presaleStrategy` is required only with presale enabled, `productStrategy` only with product. Stored profiles keep their behaviour (presale stays on where a presale strategy is stored), so no migration is needed. Presale campaigns are refused where presale is off.
- **Profile editor:**
  - a campaign type choice hides strategies that are not needed, and a hidden strategy stays saved;
  - saving sends the version it started from, so a change made meanwhile (for example over MCP) is refused instead of overwritten;
  - the profile reloads when the window regains focus.
- **Mission form:** offers only the enabled campaign types, with labels from `labels` en/de.
- **Configuration sections:** modules contribute `configurationSections` (platform: project, read-only; marketing: profile). Operation tools take their own feature and proposal switch. Action types may set `policyRequired: false`.
- **Flag:** `ORBIT_MCP_PROJECT_CONFIGURATION` (default off); the update also needs `ORBIT_MCP_PROPOSALS`.
- **Tests:** `project-configuration-mcp.integration.test.ts` (10 cases) and the web `profile-fields` tests.

## Project configuration: content languages, profile links, i18n (2026-10-23, local; not pushed)

Branch `claude/eds-orbit-config-i18n-a781a4`, plan and decisions in `plans/project-configuration-i18n.md` (Mario 2026-10-23: one project-wide link list that Marketing picks fact-backed target links from; any language tag for project, knowledge, missions and content, automatic agents stay English/German; local delivery, ask before pushing).

- Migration `202610250001_project_languages_and_links` (additive): `Project.contentLanguages` and `Project.links`, filled from `language`, the Marketing profile language and its official links. The profile and its version are untouched, so no pending content or assignment is invalidated. Checked against seeded data both as a bypassing migrator and as a non-bypassing owner (RLS lifted only inside the migration's transaction, then forced again).
- Owner action `project-settings` takes languages, default and links; the old `language`-only payload still works; content-free audit `project_settings.update`. No new route or permission (access matrix unchanged).
- Settings → Project: content languages (multi-select, free default, other codes), profile links (19 types incl. Instagram, Facebook, TikTok, YouTube, Threads, Bluesky, Pinterest, Discord, App Store, Google Play, custom; host validation; clearly not publishing channels). Marketing profile localized, target links from project links with a public verified fact. Knowledge/Marketing forms offer project languages. English fallback for missing UI labels. Modular wording replaces "self-hosted marketing workspace".

Risk: medium (schema migration, campaign language rule, assistant prompt/tool schema). Evidence: full suite 3,567 passed / 7 skipped / 0 failed (329 files); new tests in `packages/schemas/src/project-settings.test.ts`, `apps/api/tests/project-settings.{unit,integration}.test.ts`, `apps/web/src/platform/project-settings/project-configuration.test.tsx`, `apps/web/src/modules/marketing/profile-fields.test.tsx`; intended updates of the assistant characterization snapshot (one prompt sentence, `propose_campaign.language` without the en/de enum) and the MCP `project_status` expectation; root and web typecheck, source and boundary checks, Next production build (webpack), OpenAPI regenerated (plan spec language), browser check desktop and mobile (375 px) in German and English. A push to `main` deploys and runs the migration.

## Integration: finance module with global administration and central connections (2026-10-23, local; not pushed)

Branch `claude/orbit-global-admin-6a9484` merges the finance module at `bd04ecb`, which is also the current `main` (pushed separately), so the branch is a fast-forward of `main`. Before the merge, administration and connections took ADR 0013 and 0014 (the finance module keeps ADR 0012). Their migrations were renamed to `202610240001`–`202610240003`, so they run after the finance migrations `202610230001`/`202610230002`; they had run only in local test databases.

Conflicts were documentation only, plus one RLS test block where both checks are kept. Generated files were rebuilt: the OpenAPI contract (238 paths, the union of both branches) and the access matrix (439 routes, the union, no cell changed; a system administrator gets 404 on all 57 finance routes).

Verification on the merged tree:
- full suite: 3,532 passed, 7 skipped, 0 failed (325 files);
- web tests: 537;
- root/web typecheck, lint, import boundaries, Next production build, Compose check, secrets scan;
- `git diff --check` is clean, except trailing whitespace already present in the finance plan document (`docs/superpowers/plans/2026-10-23-finance-module.md`, line 347).

A push to `main` deploys production and applies the three additive migrations `202610240001`–`202610240003`. All new flags stay off.

## Central connections — cutover, migration, MCP administration, n8n (2026-10-23, local; not deployed, flags off)

WP3.4–3.7 of `docs/plans/CENTRAL_INTEGRATIONS_AI_KNOWLEDGE.md`:
- **3.4 Cutover:** Postiz, Matomo and customer context can use a granted central connection through `connectionAccess` and `connector-attach` (per provider, `ORBIT_CONNECTIONS_CUTOVER`).
- **3.5 Migration:** `scripts/connections-migrate.ts` with a read-only inventory using keyed fingerprints, consolidation with a dry run, and rollback.
- **3.6 MCP administration:** clients with disable, all grants, revocation.
- **3.7 n8n:** connection, `WorkflowBinding` (migration `202610240003`), signed triggers and callbacks, runs without payload.

Mailboxes, Slack, GitHub and Drive are not cut over (see plan).

Risk: high. Evidence:
- 14 new integration scenarios (cutover 3, migration 3, MCP administration 3, automation 5);
- access matrix with 17 new routes and no existing cell changed;
- full suite 3,212 passed, 2 failed and 7 skipped in 294 files. Both failures were this change's own registry expectations (export kinds, provider order); after the fix they pass (19/19).

Lint, boundaries, root and web typechecks, the web tests (431), the Next production build, the Compose check, the secrets scan and `git diff --check` passed. Rollout: `docs/deployment/ADMINISTRATION_ROLLOUT.md`.

## Central connections, AI profiles and shared knowledge — phase 3 core (2026-10-23, local; not deployed, flags off)

ADR 0014 (accepted; decisions E1–E4) and `docs/plans/CENTRAL_INTEGRATIONS_AI_KNOWLEDGE.md`. Built: WP3.0 hooks, 3.1 connection core (tables, row-level security for use only with an active project grant, versioned secrets with key ring, resolver), 3.2 administration and organization connection APIs and UI, 3.3 AI profiles (system, organization, project override), granted provider keys and grant/organization/connection budgets on locked counters, 3.8 organization knowledge libraries shared with projects (Support and assistant; origin-checked validation). Flags `ORBIT_CONNECTIONS` and `ORBIT_KNOWLEDGE_SHARES` default off. Not built yet: 3.4 provider cutovers (Postiz, Matomo, customer context/n8n, GitHub, Drive, Slack, mailboxes), 3.5 migration tooling, 3.6 MCP administration, 3.7 n8n bindings, 3.9 core clean-up, 3.10 external MCP client.

Risk: high (secrets, cross-tenant use, spend). Evidence: 9 connection and 5 knowledge-share integration scenarios, RLS and access matrices (33 new routes, no existing cell changed), AI/budget/registry/support/knowledge regressions, browser check. Full suite: 3,198 passed / 1 failed / 7 skipped in 290 files; the failure was this change's own provider-order expectation and passes after the fix (19/19). Lint, boundaries, root/web typecheck, Next production build, Compose check and `git diff --check` passed. Rollout: `docs/deployment/ADMINISTRATION_ROLLOUT.md` (phase 3 section).

## Global administration, invitations and accounts — phases 1 and 2 (2026-10-23, local; not deployed, flags off)

ADR 0013 and `docs/plans/GLOBAL_ADMINISTRATION.md` (approved by Mario 2026-10-23, decisions D1–D4). A system administrator role (`user.role='admin'`, Better Auth admin plugin fields, HTTP routes of the plugin still blocked), `/admin` with overview, users, invitations, organizations, projects and audit log (metadata only), organization settings at `/o/:id/settings` with a person × project role matrix and module roles, `/account` (profile, language, password, sessions, e-mail change) and one-time link pages for invitations and password reset. Invitations replace owner-set passwords (`add-member` no longer accepts a password). Deactivation bans, ends sessions and MCP grants, and is refused by the shared membership check (API, worker, MCP). Optional system SMTP (`ORBIT_SYSTEM_SMTP_*`) for authentication mail; without it links are shown once. Flags `ORBIT_ADMINISTRATION` and `ORBIT_ACCOUNT` default off. Migration `202610240001_system_administration` is additive; a fresh `/api/setup` user becomes administrator, existing installations use `scripts/system-admin.ts`.

Risk: high (authentication, authorization, schema, outbound mail). Validation (Node 24.18.0, worktree test DB): full suite 3,182 passed / 4 failed / 7 skipped in 289 files on the first run; the four failures were this change's own expectations (plugin list, table ownership) and pass after the fix (24/24 in those files); 19 administration integration scenarios, invitation semantics in `add-member`, access matrix with a new `sysadmin` column (40 new routes, no existing cell changed, reviewed), RLS matrix, boundary test, web unit tests, Playwright `administration.spec.ts` against a local preview, manual desktop and phone check. Lint, import boundaries, root/web typecheck, Next production build, Compose check and `git diff --check` passed. Not run: the other Playwright specs against a seeded 4310 stack. Rollout and rollback: `docs/deployment/ADMINISTRATION_ROLLOUT.md` (each production step needs approval).

## Finance module phase 1 (2026-10-23, local; flag off; not pushed, not deployed)

New opt-in module **Finance** (`apps/api/src/modules/finance/`, `apps/web/src/modules/finance/`), default-off `ORBIT_FINANCE`, implemented on the branch `claude/eds-orbit-finanzmodul-2426af` (base `9ef5ac8`, one commit per work package). Receipts arrive by mailbox (owner-routed, archived after acknowledgement) or upload; an optional AI extraction (consent off by default, `finance_extraction`, file input, spend mandate plus a finance daily ceiling, no tools, `store: false`) produces a draft that a person reviews and books into a double-entry journal (invoices, credit notes, receipts, payments, contributions, withdrawals, transfers) with bigint-micro amounts, ECB or manual rates, categories, cost-center splits and recurring costs. Corrections are reversals and voids; the database enforces immutable, balanced entries and has no DELETE grants. Overview, review, bookings, invoices, recurring, reports and settings pages; CSV, receipt ZIP and year-overview exports; four read-only Assistant tools (MCP off); attention items and a review notification. Platform additions: mailbox owner routing (with owned-only inbound consumers and mailbox-use checks), IMAP archive job, file retention lock, private module files, XML/ZIP storage-only types, a web `minAccess` (finance hidden from viewers), PDF/image input for OpenAI and Anthropic. Final-review rulings (open credits, currency locks, duplicate originals stored once, exports without lock): ADR 0012 items 14–19. Behaviour, rulings and the owner runbook for `payment@eds-labs.io`: `docs/FINANCE.md`; decisions F-D1–F-D4 and assumptions: `docs/adr/0012-finance-module.md`.

Risk: high (financial data, documents to an AI provider, platform e-mail and file changes, two migrations `202610230001`, `202610230002`). Environment: local only. **No production action:** no push, merge, deployment, production migration, flag change, mailbox connection, credential, provider call or paid AI call. Pushing to `main` deploys production and needs Mario's approval; the activation steps are in `docs/FINANCE.md` ("Configuration guide").

Verification (finished branch, Node 24.18.0, worktree test database): full vitest suite 316 files passed / 1 skipped, 3,466 tests passed / 7 skipped, 0 failed; root and web typecheck, source and import-boundary check (0 violations), Coolify Compose check, `git diff --check` and `next build` passed; finance Playwright spec 3/3 twice on a private local stack. Two whole-branch reviews (server/platform and web) and one scoped re-review of their fix wave found no open Critical or Important issues. Not done: a visual browser check by a person on desktop and phone. Open: Mario's confirmation of the assumptions (USD base, USDC peg, accrual basis, 10-year retention), IMAP credentials, cost centers and categories as data, AI consent and ceiling, DATEV details; known limitations are listed in `docs/FINANCE.md`. Rollback: leave the flag off, or revert the commits; nothing was deployed.

## n8n integration layer — customer context phase 1 (2026-10-21, local; not deployed)

`integrations/n8n/customer-context/` adds three versioned n8n workflows generated from tested JavaScript (`build.mjs`): **A** a gateway (bearer token hash + HMAC + timestamp + request id, integration→adapter allowlist, strict v1 check of every answer), **B** a uLiquid Desk adapter over Desk's existing Customer Context API (subscription, entitlements, AI credits and limits) and **C** a FamilyPlan adapter over the new read-only FamilyPlan Edge Function `support-customer-context` (familyplan PR #1, branch `claude/support-customer-context`, not deployed; most favourable access over the account's families, family counts only). ADR 0011 addendum: n8n translates product APIs (decision 7 amended). Orbit runtime is unchanged.

Risk: high (customer data across three systems). Validation: 55 unit/contract tests for the layer; end-to-end `apps/api/tests/customer-context-n8n.integration.test.ts` **7/7** with Orbit API/DB/Support AI (model replaced) → local n8n 2.44.5 running the generated workflows → Desk stand-in (fixtures from Desk's builder, `f92364b`) and FamilyPlan's real handler (`2f9765b`); FamilyPlan 165/165 Deno tests. Findings fixed on the way: n8n's Code node sandbox has no global `URL`; n8n 2.x activates a published version asynchronously. Not done: the Coolify n8n was not inspected or changed, no product token activated, no deployment, flag still off. Runbook and activation order: `docs/deployment/N8N_CUSTOMER_CONTEXT.md`.

## Universal customer context in Orbit (2026-10-21, local; flag off)

Default-off `ORBIT_CUSTOMER_CONTEXT` implements `customer_context.read` on contract v1 (ADR 0011 and its addendum). Platform: a `customer_context` connection with owner actions `customer-context-connect`/`-disconnect` (token and signing secret encrypted together, never returned), a signed connection check, and a client over `boundedFetch` with HMAC and bearer, 1–8 s deadline, 64 KB cap, echo check, circuit breaker and concurrency cap, no retry and no storage. Support: an owner-bound inbox rule, lookups only for widget tickets whose contact has exactly one verified identity of that inbox, the route `GET /support/tickets/:id/customer-context` with an on-demand "Customer account" card (owner, editor), the read tool `support_customer_context` (Assistant/MCP, `orbit:support`), and Support AI drafts that cite live account facts for plan, feature and credit questions and hand off with an `account:status` notice when the account cannot be read. No schema migration, n8n workflow, product change, provider call or flag change. Configuration: `docs/CUSTOMER_CONTEXT.md`; behaviour: `docs/SUPPORT.md`.

Risk: high (customer data, external calls, tenant mapping); flag off, per-inbox owner binding, verified-only lookups. Rollback: unbind inboxes, remove integrations or set the flag off; revert the commits; nothing is stored. Validation (local stack, Node 24.18.0): 14 integration/security tests, 21 unit tests, 15 contract tests; access matrix (additive, reviewed) and OpenAPI/client regenerated; full suite 2,929 passed / 4 failed in 272 files, of which two were registry catalog expectations now updated and passing, the chat real-time p95 latency test passes in isolation (load during the full run), and I7b is the known baseline failure reproduced on `333231f`. Lint, import boundaries, root/web typecheck, production build, Compose and secrets checks passed. No production activation without a passed end-to-end integration test (plan, rollout step 2).

## Marketing Agent v2 — MA-09 (2026-10-21, local preparation)

Current main `b9288c85` was integrated into the MA-08 chain with merge `221cdc5`.
Read-only Orbit/Coolify inspection found that the recorded live deployment does not
contain MA-00–08. Native uLiquid readiness remains `test_ready`, blocked by live RAG
and channel-write evidence. Existing policy limits are not a new pilot spend grant.

The concrete release/pilot runbook, sanitized snapshot, rollback and pending real
weekly-cycle worksheet are in `docs/plans/marketing-agent-v2-ma09.md` and
`docs/evidence/marketing-agent-v2-ma09-preflight.json`. No runtime feature was added. Upstream main acceptance failed its dependency audit;
local commit `8af5d09` pins Vite 8 to patched 8.3.3 and regenerates its related lock
entries. The high-severity audit passes locally; remote candidate CI is not run.
Final local verification: **3,052 tests in 280 files passed** (594.84 seconds),
five isolated desktop/mobile browser scenarios, lint, root/web typecheck, build,
contract regeneration, high-threshold audit, framework/secrets/import/diff checks.
All 1,009 tracked manifest source files match pre-run commit `8af5d09`; the raw
manifest also includes an ignored TypeScript build cache, documented in the runbook.

**MA-09 is prepared but NOT accepted.** No pilot assignment, paid call, external write,
production flag change, push or deployment was performed. Release approval, exact
runtime/readiness/source/cost evidence, two real weekly cycles, exact post releases,
reconciled publication and a delivered report remain prerequisites.


## Marketing Agent v2 — MA-08 (2026-10-21, local)

Project home and Marketing now lead into the existing Orbit Assistant, saved plans
and deliberate content release. Module-owned templates/navigation retain the single
assistant; prompts are editable drafts and start no work. Saved plans explain their
next review step. Direct manual tools/legacy URLs and shared Support/App approvals
remain available. Navigation and controls use advertised feature/module roles.

One additive read-only module-status field advertises the existing agents guard;
no flag/default/authority change. Details, limits, changed files, verification and
MA-09 preparation only: `docs/plans/marketing-agent-v2-ma08.md`.

Final MA-08 verification: **3,037 tests in 279 files passed** (595.49 seconds),
plus five isolated desktop/mobile Playwright scenarios. Lint, root/web typecheck,
production build, regenerated contracts, framework/secret/diff checks and zero
import-boundary violations pass. No paid call, provider write, migration, push,
deployment or live pilot was performed.



## Marketing Agent v2 — MA-07 (2026-10-21, local)

Versioned closed-period reports now persist source/plan/coverage provenance and
native owner receipt, with one optional notification key per period. Corrections
invalidate reports and report-derived proposals; historical strategy snapshots stay
fixed. Exact source grouping preserves missing counters, overlap and sampling limits.
The existing assistant and Analytics UI expose evidence and prepare a separate native
strategy proposal without changing active work. Report assignments remain disabled.

No paid/live provider write, production flag/migration, push or deployment. Detailed
bounds, acceptance evidence, changed files and MA-08 preparation only:
`docs/plans/marketing-agent-v2-ma07.md`.

Final MA-07 verification: **3,026 tests in 278 files passed** (514.93 seconds),
plus the isolated desktop/mobile Playwright scenario. Lint, root/web typecheck,
production build, regenerated API contracts, framework/secret/diff checks and zero
import-boundary violations pass. MA-08 is prepared only; no live acceptance is claimed.


## Marketing Agent v2 — MA-06 (2026-10-20, local)

A shared operational projection now separates saved execution lifecycle from
current degraded/failed/unknown/approval/capacity state across plans, assignments,
chat, `run_status` and recent attention. Detailed views show separate scoped ledger
settled, held, unknown-exposure and released totals. Existing event-keyed run notices
carry one targeted project action link. Interrupted visual work can finish local
attachment from its exact committed/settled image, without another provider call;
revoked, missing or uncertain evidence stops recovery. Other paid work is not replayed.

No migration, paid API, live Postiz write, production flag, push or deployment.
Verification, bounds, exact changed files and MA-07 preparation only:
`docs/plans/marketing-agent-v2-ma06.md`.

Final MA-06 verification: **3,006 tests in 276 files passed** (474.22 seconds),
plus the extended desktop/mobile Playwright scenario and isolated required-review
scheduling smoke. Lint, root/web typecheck, production build, regenerated contracts,
framework/secret checks and zero import-boundary violations pass. Local implementation
and testing are complete; no production/pilot acceptance is inferred.

## Marketing Agent v2 — MA-05 (2026-10-20, local)

Common bounded source-aware history now feeds assistant/strategy/all generation
entry points. Scoped exact topic/angle/channel holds serialize competing assignments;
manual and generated outputs participate. Shared facts alone no longer establish a
duplicate angle. Explicit optional owner-confirmed review limits bind plan children,
reserve admitted capacity, and stop new paid work while full. Native cards/management
show the configuration and counts; unsent work resumes safely after capacity returns,
while expired slots stop. Legacy absent fields preserve their hashes and behavior.

No migration, paid provider call, live Postiz write, production flag, push or deployment.
Verification, exact bounds, changed files and MA-06 preparation (not implementation):
`docs/plans/marketing-agent-v2-ma05.md`.



Final MA-05 local verification: **2,995 tests in 275 files pass**, including 17
MA-05 integration cases. The unchanged final application/test source manifest was
verified after the complete run. Affected desktop/mobile Playwright, lint, root/web
typecheck, production build, generated contracts, framework/secret checks and zero
import-boundary violations pass. No production/pilot acceptance is inferred.

## Marketing Agent v2 — MA-04 (2026-10-20, local)

A separate exact owner activation now applies at most six bounded standing-assignment
create/adopt deltas atomically under the existing project lock. Strategy review starts
nothing. Current authority, immutable strategy/source/asset snapshots, expected child
versions, full child envelopes, replacement budgets and generated-image consent are
rechecked. Exact retries/concurrent decisions create one child set without synthetic
child approvals. Legacy assignment hashes and independent assignment/mission links stay
intact; reverse plan/revision/ActionRequest origin follows owned assignments, runs,
generated missions and content.

Pause/revision stops owned runs and withdraws unsent work through existing services.
Resumption requires a fresh exact child mandate. Scheduler and paid/delivery boundaries
revalidate active plan authority and finite horizon. Current delivery projection keeps
provider-owned or unknown outcomes visible. Native plans, chat and generic decisions
share the exact activation review and existing EDS Labs UI. No migration, new runtime,
production flag, paid provider call, real publication or deployment. Checks, limits,
changed files, rollback and MA-05 preparation: `docs/plans/marketing-agent-v2-ma04.md`.
MA-05 remains prepared only; implementation and tests are local evidence.
Local regression: 2,976 tests in 274 files pass; 121 targeted publishing/activation
tests pass after the final delivery-time guard. Desktop/mobile browser, final
production build, lint, root/web typecheck, generated contracts, framework/secret
checks and import boundaries pass. No previous access-matrix row changed.

## Marketing Agent v2 — MA-03 (2026-10-20, local)

Versioned `marketing_plans` persist reviewed strategic proposals independently of
chat. Deferred context/propose/status/change tools, native read/revise/export routes
and Marketing → Plans share scoped services, existing Entity/EntityVersion, budgets
and exact owner ActionRequests. Current fact/source/profile/policy/work versions,
source rights/audience, channel assignment, horizon and budget bounds are checked.
Revisions invalidate prior strategic review; current drift is visible on read.

Strategic approval never activates a plan or creates assignments, jobs, reservations,
content or external writes. MA-04 activation remains unavailable. Native decisions
and chat cards show the exact scope and source snapshot; persistent status includes
actual independent linked work. The new route matrix preserves authentication before
validation and adds only the five reviewed route rows. No schema migration, paid
provider call, production flag, push or deployment. Implementation, limits, API,
rollback, checks and MA-04 prerequisites: `docs/plans/marketing-agent-v2-ma03.md`.
Final local checks: 2,946 tests in 273 files pass; desktop/mobile Playwright,
production build, lint, root/web typecheck, generated API contracts, framework and
secret scans pass. The five-route access-matrix delta was reviewed; no pre-existing
route rule changed. MA-04 is prepared only.

## Marketing Agent v2 — MA-02 (2026-10-20, local)

The shared assistant now discovers a read-only assignment intake through existing
tool search. It reads profile language, timezone, policy/connected channel intersection
and existing work, and asks one budget or language question when unresolved. Equivalent
native-chat proposals reuse the same non-ended assignment and exact ActionRequest
under the project lock; MCP client/grant origins retain their separate proposal path.
Changed mandates still use the existing versioned change/confirmation service.

Assignment chat cards project saved latest runs, text/image/publication/draft IDs,
recorded costs and blockers on reload, with links to owner review and assignment
management. Publishing and Postiz handoff remain behind MA-01 human approval.
No new main agent, schema, dependency, paid provider call, production flag or deployment.
Implementation/validation/rollback and MA-03 prerequisites:
`docs/plans/marketing-agent-v2-ma02.md`. Free-form model selection and live pilot
acceptance remain untested. I7b was traced to its positive fixture's expired fixed
slots; a test-only future-slot correction passes all 20 specialist-runner cases,
including the unchanged expired-slot cancellation case. Production recovery rules
are unchanged.

## Universal customer context contract v1 (2026-10-21, contract only)

ADR 0011 answers Q-09: one product-neutral, read-only capability `customer_context.read` that external products provide (n8n as optional gateway, products emit v1 natively). Published as zod source (`packages/schemas/src/customer-context.ts`), generated JSON Schemas and provider OpenAPI 3.1 (`packages/schemas/contracts/customer-context/v1/`, `pnpm contract:customer-context`), reviewed examples and invalid fixtures, the integration guide `docs/CUSTOMER_CONTEXT.md` and the work plan `docs/plans/CUSTOMER_CONTEXT_INTEGRATION.md`. No runtime route, table, migration, flag, n8n workflow or product change; no new dependency.

Risk: medium (security-relevant contract without runtime effect). Rollback: revert the commit. Validation: contract tests (drift, examples, invalid fixtures, problem mapping, echo checks, forbidden-field canary) passed; lint, typecheck and secrets checks are reported in the delivery summary.

## Claude-only configuration bootstrap fix (2026-10-20)

The Claude settings dialog saves credentials, its reviewed model catalog and prices in one owner-only `ai-provider-configure` transaction. It no longer calls `openai-configure` first, which rejected new Claude-only projects with `OPENAI_API_KEY_REQUIRED`. The optional `applyAnthropicCatalog` input defaults to false; existing prices, registered model overrides and task routes remain intact. Failed validation persists neither credentials nor partial catalog changes. No schema migration, provider call, budget mandate or production key modification is required.

Risk: high (provider credential configuration); local verification uses synthetic keys and the isolated worktree database. Rollback: revert this code patch; existing stored configuration remains compatible. Checks: provider and OpenAI configuration integration tests, lint, typecheck and production build. The separate baseline I7b failure remains recorded below.

## Marketing Agent v2 — MA-00 / MA-01 (2026-10-20, local)

New chat/native/MCP assignment proposals default to explicit `human_each`.
Existing rows without the field and explicitly confirmed `delegated_review`
assignments retain their review/veto semantics and legacy confirmation hashes.
Exact human package approval is enforced for publishing and Postiz drafts,
independently of agent-review flags or Telegram. Text/media, schedule, profile,
assignment, connector/policy and owner-right changes are rechecked; a human-gated
image failure cannot silently deliver a text-only post. Existing Owner Release,
ActionRequests, policy, budgets, scheduler and worker services are reused.

Synthetic service E2E covers chat through recurring worker execution and delivery;
real-stack browser coverage checks desktop/mobile management and approval cards.
244 focused tests, 2 characterization tests, desktop/mobile browser acceptance,
source boundaries, typecheck and build pass. The final full suite records 2,897
passes and only the known I7b pause/resume failure is independently reproduced on unchanged `e67cb71`;
no all-green or live-provider acceptance is claimed. Exact results, imported-plan
provenance, changed files, rollback and MA-02 prerequisites are recorded in
`docs/plans/marketing-agent-v2-ma00-ma01.md`.

No schema migration, real paid model/image request, genuine Postiz post,
production flag change or deployment. MA-02 is prepared only.

## Reviewed knowledge workspace (2026-10-20, local)

Default-off `ORBIT_KNOWLEDGE_WORKSPACE` adds Project knowledge, Sources and To review; guided resumable project setup and non-JSON imports; versioned proposals and review decisions; and private GitHub App sources with user-authorized installations, repository-scoped tokens and commit-pinned bounded reads. Only reviewed evidence is promoted through the shared knowledge engine. Changed evidence withdraws dependent knowledge; paid analysis retains model routing, spend reservations and uncertainty handling. No schema migration, production credential, live repository import, paid call or feature activation is included. Design/risk/rollback: `docs/plans/KNOWLEDGE_WORKSPACE.md`; setup and API: `docs/KNOWLEDGE_WORKSPACE.md`. Final local validation: 124 targeted tests in 11 files and two real-stack desktop/mobile Playwright cases passed; build, typecheck, lint/import boundaries, Compose, secret and framework checks passed. The broad suite recorded 2,864 passes, the independently reproduced baseline I7b failure and two transient upstream Support renderer imports; those Support tests pass in the fresh integrated run. No whole-suite-green claim. Full evidence: `docs/KNOWLEDGE_WORKSPACE.md`.

## Support category/tag administration through MCP (2026-10-20)

Eight shared Support tools list categories/tags and propose individual create,
label/colour update and unused-definition deletion operations. Native schemas,
versioned settings, sensitive owner permissions, exact ActionRequests, project
locks and audit are reused. Snapshot revalidation protects same-key changes;
current-state merges retain unrelated settings and independent batch proposals.
Ticket/inbox references block deletion. Stable keys keep ticket assignments intact.
These actions always require approval, irrespective of inbox direct-reply settings.
Native App approvals show before/after labels/colours and a Support settings link.
No production definitions, inbox rules, provider configuration or messages are
changed by implementation/testing. Plan: `docs/plans/MCP_SUPPORT_TAXONOMY.md`.

Validation: 18 focused tests in three files passed, including the real HTTP/OAuth
wire catalog, same-list batch merges, current-owner demotion and escaped approval
labels. Local browser creation/approval of both definitions persisted in native
Support settings with Marketing disabled; zero public replies, no worker/provider.
Lint, root/web typecheck, production build, API generation, Compose, secrets and
framework checks passed. Full suite: 2,824 passed / one previously reproduced
agent-resume I7b failure in 265 files (620 seconds). The final focused run also
passes the subsequently added current-owner demotion regression.

## Inbox-specific MCP reply authorization (2026-10-20)

The standing owner authorization now belongs exclusively to `SupportInbox.rules`.
Settings → Support → Inboxes → Edit exposes the default-off toggle for each
inbox; badges show direct replies vs approval required. Only the current ticket
inbox's explicit true permits execution. The deprecated project flag is ignored,
including already stored true values. Moving tickets and archived inboxes cannot
inherit an opt-in from another inbox. Decisions/audits name inbox id/version.
Other inbox rules survive edits; sensitive owner/version checks are unchanged.
No production inbox is enabled and no real customer send is performed.

Validation: 59 focused tests in six files passed; the final Support and wire-catalog checks passed (29 and six tests). Full suite: 2,815 passed / one known baseline agent-resume I7b failure. Build, typecheck, lint, API generation, Compose, secrets and framework checks passed. Browser opt-in/reload and a deduplicated synthetic direct reply versus a pending Admin reply passed without a worker or real send.

Plan, tests and compatibility rollback: `docs/plans/MCP_SUPPORT_INBOX_POLICY.md`.
The project-wide setting section below is the superseded historical checkpoint.

## Owner MCP replies and independent app approvals (2026-10-20)

Default-off Support setting `mcpOwnerRepliesWithoutApproval` lets owners authorize
their own new exact MCP customer replies without another individual Orbit decision.
The existing ActionRequest, destination/grant revalidation, native outbox and
idempotency remain; audit records decision source and settings version. Other
callers/operations and old pending requests retain individual decisions.

Generic app/ticket requests now live at `/p/:projectId/decisions`, independently
of Marketing. The Support renderer shows the exact reply, recipient and ticket.
Marketing's content approvals keep their original route. No production setting
is enabled and no customer message is sent by this implementation.

Validation: 2,810 full-suite tests passed; the sole failure is the already reproduced baseline agent-resume I7b regression. The final MCP/authorization regression passed 79 tests in five files, including owner demotion between authorization and execution. Local browser opt-in/reload/opt-out and Support approval with Marketing off passed against a synthetic project with no worker. Build, lint, typecheck, API generation, Compose, secrets and framework checks passed.

Design, verification and rollback: `docs/plans/MCP_SUPPORT_DIRECT_SEND.md`.

## Persisted MCP resource scope upgrade (2026-10-20)

A real failing ChatGPT ticket authorization requests `orbit:support` correctly. The remaining upgrade defect is reproduced against a pre-existing synthetic OAuthResource: Better Auth defaults to `resourceSeedMode: insertOnly`, retaining the original `allowedScopes` ceiling across deployments and stripping newly consented Support scope during token issuance. Fresh-resource tests missed this upgrade state. The explicit `merge` configuration now reconciles only the configured resource's code-owned scope list while preserving unspecified disabled/TTL/DPoP/signing/custom-claim policy. Stored consent and token/grant intersection remain separate. The regression fails before the configuration fix and passes after it; real HTTP/OAuth ticket exchange and refresh now start from a legacy resource fixture. Focused validation: 242 tests in five files pass. Plan, persistent-policy rollback and live acceptance: `docs/plans/MCP_RESOURCE_SCOPE_UPGRADE.md`; runtime evidence in ignored `.runtime/mcp-resource-scope-validation.json`. Real ChatGPT acceptance remains pending until the existing ticket request succeeds.

## Support per-tool OAuth scope declarations (2026-10-20, local)

Marketing reads succeeded in ChatGPT while ticket reads prompted repeated reconnection; the reported token lacked effective `orbit:support` despite saved consent. A separate wire-contract defect is reproduced: the catalog contained only `_meta.securitySchemes`, which OpenAI defines as a legacy mirror, and lacked the top-level declaration. SDK 2.3.1 drops that extension from `registerTool` configuration. The adapter now uses the SDK's public `tools/list` handler to publish both from the same authorized tool definitions; SDK call validation remains unchanged. Support step-up challenges preserve existing identity/refresh scopes. The actual HTTP regression fails on the previous code and passes with the fix for both protocol revisions, including explicit consent, ticket reads and refresh. Stored grants never widen an old token. Plan, risk and rollback: `docs/plans/MCP_SUPPORT_SCOPE_INTEROP.md`. Validation: 227 focused tests and lint/typecheck/build/Compose/secrets/framework pass. Full suite: 2,798 passed / 1 failed, with the identical agent-resume failure reproduced on unchanged base code. Evidence: `docs/evidence/mcp-support-scope-validation.md`. Deployment and real ChatGPT ticket acceptance remain separate.

## MCP client authentication-method list compatibility (2026-10-20, local)

Plan and risk/rollback: `docs/plans/MCP_OAUTH_METHOD_INTEROP.md`; pinned patch maintenance: `patches/README.md`. A harmless production token-endpoint probe demonstrates that a ChatGPT client offering both `none` and `private_key_jwt` was pinned to its singular preference: public PKCE requests failed with `invalid_client` before validating a code. This is a server interoperability defect; correlation with Mario's particular reconnect-loop request is still unverified because raw production logs are not available to this connector.

Pinned pnpm patches retain the bounded CIMD method set and accept a request-local selection from it while keeping the library's signature, PKCE, replay, consent and resource/scope checks. Legacy single-method and managed/DCR clients remain strict. Method-set changes revoke existing grants, including complete removal of the list. JSON-text and parsed-object callback metadata are both compared. The Docker build includes the patches before dependency installation. No migration, production secret, feature flag, customer action or paid call is involved. Both ES256 and RS256 signed flows, public PKCE exchange/refresh, synthetic Support reads, re-consent after revocation and negative authorization cases are tested. Local validation passed: 2,799 tests across 261 files; focused OAuth/CIMD/gateway coverage including 30 metadata-policy tests; lint, root/web typecheck, production build, Compose, secret and framework checks. Fresh frozen offline development and production-only installs using pinned pnpm 11.19.0 both load the patches. Evidence: `docs/evidence/mcp-oauth-interop-validation.md`. Deployment and live ChatGPT acceptance remain separate.

## Support discovery after a scope upgrade (2026-10-20)

An older access token can remain in use after explicit expanded Support consent.
Previously `tools/list` returned 200 with a reduced catalog, hiding ticket tools
from the client. The profile read now distinguishes effective token/grant scopes
from stored consent. Discovery exposes tool schemas under all other current authorization/activation
checks so a client can learn the needed scope. Content calls with a missing
scope return a tool-level OAuth challenge, without reading customer data. Actual calls retain the original
token/grant intersection and exact owner approvals. No migrations or flags.
The real HTTP/OAuth regression covers a 200 catalog of authorized schemas and a tool-level insufficient-scope challenge, including denied consent, disabled features/module and restricted-grant cases. The earlier transport-level 403 experiment was superseded. Relevant regression: 257 tests in four files, lint,
typecheck and build pass. Full suite and live-client completion tracked separately.


## Native Support MCP completion (2026-10-19)

Branch `codex/orbit-support-mcp` from merged `main` at `c232ecb`. Plan:
`docs/plans/SUPPORT_MCP.md`; tool contracts, privacy, approval, deployment and
client-test instructions: `docs/SUPPORT_MCP.md`. Adds canonical list/detail/
message/reply/internal-note tools and extends partial ticket updates over the
existing Support services and registered main-agent tools. No new tables,
providers or dependencies.

Replies snapshot project/ticket/contact/channel/recipient/mailbox into the
hash-bound owner ActionRequest; changed destinations are refused. New/legacy
aliases share idempotency. Current delivery receipts read native message state.
Owner/editor-only `support.notes.read` protects native and MCP internal content
before search/pagination. Complete long bodies use bounded Unicode chunks.
Feature flags and explicit OAuth consent still apply. No production flag,
customer action or paid call was changed/performed. The implementation was
integrated with current main `6dac139` (including Knowledge fix `f1827f5`)
for authorized direct-main delivery; activation/live-client acceptance remain
separate from code deployment.

Validation: 2776 tests in 260 files passed before integration; the final
integrated regression passed 145 tests in 12 files. Lint, typecheck, build,
Compose, secret and framework checks passed. Verification evidence:
`docs/evidence/support-mcp-local-validation.md`.
The older sections below retain their historical checkpoint wording.

## Verified-facts source freshness fix (2026-10-19, local)

- Manually maintained `verified_facts` sources have no synchronization expiry. Sidebar attention, Knowledge overview and health diagnostics use this distinction; revoked sources remain excluded.
- The overview keeps these sources visible as "Manually maintained" / "Manuell gepflegt", with "No synchronization required". Website and GitBook freshness and individual fact validity checks are unchanged.
- Regression coverage: server/web freshness parity, overview rendering, and attention plus health integration. No migration or stored-data rewrite is needed; deployment remains separate from local validation.


## MCP 2.0 delegated work orders (2026-10-19, local; flag off)

Branch `codex/orbit-mcp-2`, rebased onto `6028312` after Anthropic PR #179 merged. Scope and architecture:
`docs/plans/MCP_2_0.md`; API, examples, consent, events and rollout:
`docs/MCP_2_0.md`. Tasks are durable private conversations/runs over the existing
chat worker, with owner start approval, idempotency, real status/artifact
projections and cooperative cancellation. Support, Marketing and Knowledge add
typed read/approved-operation tools through their existing native services.
The original gateway tools stay compatible.

New opt-in switch `ORBIT_MCP_TASKS` defaults to false. New optional OAuth scopes
`orbit:write` (internal execute mode) and `orbit:support` (sensitive ticket
content) are unchecked in consent until chosen. Existing grants gain no scopes.
MCP 2.0 adds no migration or dependency. No production deployment or
configuration change, paid call, customer reply or publication was performed. Standalone direct operations and
child workflows still need their native approvals, budgets and readiness.

Local verification includes synthetic A–G integration workflows, real OAuth
and gateway restart/resource/stream tests, the native mobile cancellation flow,
reviewed access-matrix additions and export/erasure/retention checks. The final
integrated suite passed **2739 tests across 256 files**; the targeted regression
passed 89 tests, including an approved MCP work order on the native Claude
adapter. Native Playwright acceptance passed. Lint, typecheck,
build, Compose, secret and framework checks passed; details are recorded in
`docs/evidence/mcp2-local-validation.md`; historical provider and Track M
entries below retain their original checkpoint wording. Live ChatGPT/dots/Claude and
paid generation acceptance remain separate operator steps.

## Open production issues of 2026-10-19 (branch `claude/open-issues-fixes`)

Seven observations from production uLiquid, each traced to its cause before a change; three were configuration, four needed code.

- **Google Drive loses its connection (code `invalid_grant`, 2026-10-12 connected, 2026-10-19 rejected).** The seven-day refresh-token expiry of an OAuth app in Google's **Testing** publishing status; Orbit's refresh and recording work as designed. The Drive card now shows the recorded error code with this hint (`refreshFailureText` in `components/google-drive.tsx`); [integrations/google-drive.md](integrations/google-drive.md) documents the cause and the fix (publish the app in the Google Cloud Console, reconnect once).
- **"AI cost unclear: $2.60" for 17 days.** Eight image reservations (two at the 1.00 USD ceiling before the cap, six at 0.10 USD) that `brand/image-generation.ts` settled as `unknown` by design, because the provider reports no price per image. Now a call whose provider returned settles at the confirmed ceiling (`maxCostMicrosPerImage`), the amount the month already counted; the span carries the same amount, the audit says `costState: "ceiling"`. Only a provider that threw leaves an unknown outcome. For reservations left unclear, the owner action `settle-unknown-reservations` (platform; owner permission) settles this budget month's `unknown` rows at their reserved amount, audited as `budget.unknown_reservations_settled`; Operations shows the month's unclear amount with the button (`components/unclear-ai-cost.tsx`). The month's total does not change.
- **"Removed source dependency" could not be removed from the approvals.** Revoking the verified-facts source invalidated its content with purge (`pipeline/knowledge-impact.ts`): every related content row became `needs_review`, including archived drafts, and its local publication `blocked_dependency`, which the draft cleanup treats as a publication that may still go out. Now archived content stays archived, purged content is archived (`archiveReason: "SOURCE_REMOVED"`, nothing left to review), a local publication of purged content is `canceled` (no slot held), and the cleanup no longer keeps a draft for a publication blocked by an invalidated dependency (`dependencyInvalidated`, nothing resumes it). The characterization snapshots of the invalidation cascade changed accordingly.
- **Required configuration (`CURRENT_PUBLIC_KNOWLEDGE_REQUIRED`, `LIVE_RAG_EVAL_REQUIRED`, `CHANNEL_WRITE_VERIFICATION_REQUIRED`) and the blocked Marketing actions.** Configuration, not code: the project has 0 verified public facts since the two fact sources were revoked (text draft and knowledge search depend on them), the active index's corpus changed with the website re-sync of 2026-10-17 (a new build and live evaluation are needed), and the new Telegram channel has no write verification (a real test post). Operations now shows these blockers in the member's language with their reason (`blockerReason`) instead of the raw codes.
- **AI runs list.** Operations shows ten runs, "Show n more" for the rest of the loaded page and "Load older runs" for the API's next page (`components/agent-runs.tsx`).
- **Assignments under Marketing.** The assignments moved from the project settings (section `agents`) to a Marketing page `/marketing/assignments` after the missions (`modules/marketing/assignments-page.tsx`); the settings keep policy & budget and brand. Without Orbit Agents the page says so instead of hiding.

## Anthropic Claude provider (2026-10-19, local; no flag, no migration)

Branch `claude/anthropic-claude-integration-5cfce4` from `main` at `10c2b0b`. Plan and architecture report: `docs/superpowers/plans/2026-10-19-anthropic-provider.md` (decisions D-A1…12); ADR 0010; contract in `docs/MODEL_ROUTING.md` ("Anthropic Claude provider"), `docs/API_CONTRACT.md` (`ai-provider-configure`, `GET /ai-budget`, `ai-cost?groupBy=provider`), `docs/OPERATIONS.md`; prepared security notes in `docs/SECURITY_REVIEW.md`; acceptance rows AP01–AP12 in `docs/REQUIREMENTS_TRACEABILITY.md`. Risk: high (second paid external provider, budget enforcement, owner configuration). Environment: local only; nothing deployed, no production key, no paid call; the suite runs with a mocked SDK.

- **Provider adapter** (`packages/ai/src/providers/anthropic.ts`, `openai.ts`; `@anthropic-ai/sdk` 0.135.0 pinned): `generate`, `streamChat` and `respond` dispatch on the route's provider (`providerOfModel`: owner registry, else `claude-` prefix). Orbit's Responses item list stays the internal format; the adapter converts to Messages API blocks and back (thinking and server-tool blocks verbatim, tool results in one user message, synthetic `web_search_call` items with sources), caches the system prompt and prefix, maps `reasoningEffort` to `output_config.effort` (`none` refused: `ROUTE_EFFORT_UNSUPPORTED`), reduces strict schemas to Anthropic's subset, uses `web_search_20260209` (direct, `max_uses`), no SDK retry, no forced tool, no prefill. Usage is priced as uncached + cached + written tokens; 400/401/403/404/413/422/429/529 are unbilled; a refusal is billed and ends a draft with `MODEL_REFUSAL` (never retried: worker and chat regexes) and a chat turn with `CHAT_MODEL_CONTENT_FILTER`. Tool search stays OpenAI-only; images and embeddings stay on OpenAI.
- **Configuration** (`platform/ai/openai-configuration.ts`, same entity `openai_configuration`): owner action `ai-provider-configure` saves the encrypted Anthropic key, `defaultProvider`, `anthropicTierRoutes`, the model registry, `providerBudgets.anthropic` and `fallback`; the view adds provider status, `effectiveRoutes[cls].provider` and the dated Claude suggestion (`anthropicCatalog`, prices read 2026-10-19 from the official pages; never applied without an owner save). `ANTHROPIC_API_KEY` / `AI_DEFAULT_PROVIDER` are bootstrap fallbacks (config, `.env.example`, compose files).
- **Budget** (`platform/ai/provider-budget.ts`, `budget.ts`): per project and billing period (anchor day), thresholds 75/90/95 of 100 USD by default; `reserve` refuses Anthropic models past the stop with `PROVIDER_BUDGET_STOP` under the project lock (parallel calls serialize); `GET /ai-budget`, `ai-cost?groupBy=provider`, attention item `platform_provider_budget`. Credit balance is a manually verified value (`creditSync: "manual"`); no API returns it for this account type.
- **Fallback** (`platform/ai/call-plan.ts`): `planCall` in chat, specialists, support and drafts routes a call the Anthropic budget stops to the task's OpenAI tier only with the owner's saved `fallback.onProviderBudgetStop: "openai"`, only before transmission; spans say `(fallback)`. Spans are named per provider (`messages.*` / `responses.*`).
- **UI**: Settings → AI (owner tab `ai`; `apps/web/src/components/ai-settings.tsx`): providers, models (price, provider, task classes), Claude budget form and gauge, usage and costs (today, period, by provider/model/task class). The OpenAI modal moved there unchanged (title now names the routes).
- **Tests**: `packages/ai/src/providers/anthropic.test.ts` (33), `provider.test.ts` (10), `apps/api/tests/ai-provider.integration.test.ts` (5: owner-only save without key echo, tier/effort validation, parallel budget stop 3 of 4, settle/unknown/grouping/route/attention, fallback on/off, HTTP action), `anthropic-chat.integration.test.ts` (2: Orbit Chat tool loop on Claude with real budget, settlement and spans; refusal). Contract tests updated: access matrix, module contributions, permission catalogue, public view.
- **Smoke**: `scripts/anthropic-smoke.ts` (one Haiku call, 64 output tokens) prepared, not run (no key locally).

**Verification (local, 2026-10-19, worktree database `orbit_test_anthropic_claude_integration_5cf_dc8235`).** `tsc --noEmit` (root and `apps/web`), `next build` (`apps/web`), `scripts/source-check.mjs`, `scripts/boundaries.mjs` (0 known violations, none new), `scripts/check-coolify-compose.mjs`, `docker compose config -q` (placeholder approval), `python3 scripts/check-secrets.py`, `python3 scripts/check_framework.py --require-full-validation` (0 errors) pass. Full `vitest run`: 253 files, 2716 of 2721 tests passed; the 5 failures were the contract tests that list every action, route and the public view (access matrix, module contributions, permission catalogue, unit view) and were updated for `ai-provider-configure`, `GET /ai-budget` and the `provider` field; those 4 files then pass (43 of 43). Not re-run as one suite after that fix.

**What a merge changes in production.** Code only, no migration, no flag: nothing calls Anthropic until an owner saves a key and routes a task class to a Claude model (or sets `defaultProvider` with Anthropic tiers). OpenAI routes and spend are unchanged; the span name of OpenAI calls stays `responses.*`. The settings gain the AI tab. Rollback: redeploy the previous image; the saved provider fields are ignored by the old code (point Claude routes back to OpenAI models first, otherwise the old build sends them to OpenAI, which refuses them unbilled).

**Known limitations.** Credit balance manual; budget per project (split the credit across projects sharing a key); live refusal categories and web search with structured output on Claude unverified until the smoke test or the first run; Haiku long-context prices not modelled (unreachable under the input limits); dynamic search filtering, batch, 1-hour cache, task budgets and fast mode unused; the `(fallback)` suffix lives in the span name only.


## Track M WP-M5: rollout preparation (2026-10-19, local; flags off)

Branch `claude/track-m-wp-m5`, stacked on #172 (`claude/track-m-wp-m4`); retarget its PR to `main` after #172 merges. Plan: `docs/superpowers/plans/2026-10-19-track-m-wp-m5-rollout.md` (decisions D-M5-1…10). Risk: high (prepares a public endpoint and OAuth changes). Environment: local only. Nothing was pushed, merged or deployed, no flag was changed, no production call was made and no external tool was downloaded. Every production step is an approval in the runbook `docs/deployment/MCP_ROLLOUT.md` ("Approvals needed", A1…A9). Prepared security review: `docs/SECURITY_REVIEW.md`, "MCP gateway prepared review". Acceptance mapping: `docs/REQUIREMENTS_TRACEABILITY.md` ("Track M WP-M5 acceptance").

- **Task 1: deploy-safe gateway service (D-M5-1…5).** With `ORBIT_MCP_GATEWAY` or `ORBIT_MCP_OAUTH` not `"true"`, `apps/api/src/mcp-main.ts` starts a disabled app (`apps/api/src/platform/mcp/bootstrap.ts`): `GET /healthz` answers `{"status":"disabled"}`, every other request an empty 404 before any body is read; auth, database and SDK code are never loaded. New compose service `mcp` (same image, port 4312 pinned, health check on `/healthz`, `stop_grace_period: 15s`, `SERVICE_URL_MCP_4312: /mcp`, no host port), asserted by `scripts/check-coolify-compose.mjs`. The gateway serves the endpoint at `/mcp` and `/` (in case Coolify strips the prefix). The web `.well-known` route forwards exactly the two Protected Resource Metadata paths to `ORBIT_MCP_ORIGIN` (default `http://mcp:4312`). New config key `MCP_JWKS_URL` (empty = `${APP_ORIGIN}/api/auth/jwks`; compose sets `http://api:4311/api/auth/jwks` for `mcp`).
- **Task 2: gateway hardening (D-M5-6).** Unauthenticated limit keyed by IPv6 /64 and counted before token verification (a token this process verified is not counted per address); separate address and key limiters with a 50 000-key cap each; pre-validation follows the SDK's element cap and async refinements; forced exit after 10 s in shutdown; DPoP-bound tokens tested and `dpop_signing_alg_values_supported` advertised; per-project concurrency (R-10: 2 slots per project and process, queue 16, 10 s wait, then `BUSY`; a busy project is skipped in a multi-project search); canonical URLs over 2048 characters fall back to the Orbit deep link and `fetch` text is clipped by its JSON-escaped size; query text absent from logs, audit, grant events and runs (tested); support list sync test.
- **Task 3: OAuth pre-flip hardening (D-M5-7).** `MCP_RESOURCE` normalized at load and in the authorize and token comparisons; migration `202610190001_mcp_grant_constraints`: `CHECK` on `McpGrant.status`, index on `McpGrant.sessionId` and a nullable column `McpGrant.requestHash`; the pending selection is bound to its authorization request (hash of the stable parameters); a `/oauth2/token` after-hook deletes tokens minted for a non-active grant; any `token_endpoint_auth_method` change revokes the client's grants; tests for deny after a replacement, `GRANT_CONFLICT` and the sign-in continuation; expired pending selections are deleted on the user's next selection; RFC 7009 revocation keeps the grant (decided).
- **Task 4: proposal controls (D-M5-8).** Quotas keyed on (user, client, workspace) (`proposalsPerHour`, `proposalsPerDay`), the hourly bucket charged before the call, a daily "used up" cache until UTC midnight; `mcp.proposal` recorded centrally by the adapter after the tool commits; registration requires every MCP-exposed `P_proposal` tool to report `deduplicated` and `actionRequestId`; the requester derived centrally (`mcpProposalOrigin`, `mcpRequester`); the inbox list and the project export trim an MCP requester to `{ kind, userId, clientId }`; cancellations run as an explicit system actor, one transaction per request, failures logged as `MCP_PROPOSAL_CANCEL_FAILED` while the sweep continues.
- **Task 5: smoke, runbook, prepared review.** `scripts/mcp-conformance.ts` and the CLI `scripts/mcp-smoke.ts` (raw JSON-RPC for 2026-07-28 and 2025-11-25, disabled mode, the token never printed), run in-process by `apps/api/tests/mcp-conformance.integration.test.ts`; the runbook; the prepared security review; the web forwarding drops `Set-Cookie` from the gateway.
- **Task 6: this entry,** the ticks in the WP-M1…M4 checklists below, the WP-M5 traceability rows, the final approvals table and the full check.

**What a merge changes in production (approval A2).**
- The migration `202610190001_mcp_grant_constraints` (additive: constraint, index, nullable column), through the `migrate` service and its release gate. Read-only pre-check before the merge (A2a): no `McpGrant` row with a status outside pending, active and revoked (the table is expected to be empty with the flag off).
- The new `mcp` container in disabled mode: health only, everything else 404. It receives the whole API environment and the `database` and `egress` networks (a least-privilege follow-up). Coolify may generate a public domain for the path-only `SERVICE_URL_MCP_4312`; clearing it is sub-step A2b.
- Live without any flag:
  - Web: `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` are no longer answered 404 by web itself but forwarded to the `mcp` service. In disabled mode the gateway answers 404 (as before); when the `mcp` service is unreachable or down, web answers 502 with the shared `API_UNAVAILABLE` body (also in the non-Coolify `infra/compose.yml`, which has no `mcp` service). Cookies from the gateway are never passed on; the API's obsolete `Set-Cookie2` header is no longer passed either.
  - The owner inbox list and the project export show an MCP requester as `{ kind, userId, clientId }`; other requesters are unchanged. Production has no MCP requests, so nothing visible changes.
  - Tool registration (API startup) refuses an MCP-exposed `P_proposal` tool without `deduplicated` and `actionRequestId` in its output schema; the only such tool, `marketing_assignment_propose`, satisfies it.
  - Config: `MCP_RESOURCE` is normalized at load (empty in production, so the default `<APP_ORIGIN>/mcp` in canonical form); `MCP_JWKS_URL` is validated in the shared base config (http or https URLs only; empty = unset; an invalid value would stop the API and worker too).
  - The decide guard (`mcpGrantStillProposes`) is unchanged from WP-M4 and only applies to MCP requests. The cancellation actor runs only on a grant revocation, a proposal stop or a client change, all of which need `ORBIT_MCP_OAUTH`.
- Flag-gated, inactive until the approvals: the OAuth pre-flip hardening (A4), the gateway hardening and the read tools (A5), the proposal controls (A8).

**Verification (local, 2026-10-19, after Task 6).** Full suite on the per-worktree test database (`node scripts/test-db-for-worktree.ts`, which applies `202610190001`): `vitest run` with the local env file, 248 files, 2653 of 2653 tests passed. `tsc --noEmit` (root and `apps/web`), `next build --webpack` (`apps/web`), `scripts/check-coolify-compose.mjs`, `docker compose config -q` (with a placeholder `ORBIT_RELEASE_APPROVAL`; without one it fails by design, the release gate), `scripts/source-check.mjs` and `scripts/boundaries.mjs` (0 known import violations, none new) and `python3 scripts/check-secrets.py` pass. `python3 scripts/check_framework.py --require-full-validation` reports 0 errors in the repository; its only errors come from the git-ignored local `.superpowers/` work folder. Not done (approvals): MCP Inspector (A7), ChatGPT developer mode (A6), the smoke against the deployed endpoint (A3, A5), a load test and the independent security review.

**Known limitations and deferred findings (accepted for WP-M5).**
- Coolify behaviour is not verified locally and is written as runbook checks: the render of the `<<:` merge key in the `mcp` environment, a domain generated from the path-only `SERVICE_URL_MCP_4312` before A3, whether `/mcp` is stripped (then `/mcp/healthz` shows the gateway mode publicly), router priority, `stop_grace_period`.
- The `mcp` container gets the whole API environment and the `database` and `egress` networks, also while disabled; the compose check does not assert the hardening keys for `mcp`.
- Forwarding errors for the PRM paths reuse the API's 502 body (`API_UNAVAILABLE`, "workspace service").
- Limits: the address limiter refuses new keys when full (a holder of a /48 could fill it), and under such a flood a legitimate client with an expired token from a new address gets 429 instead of the 401 challenge; after a restart the verified-token cache is empty, so clients behind shared addresses can see 429 for a minute; limits are per process (a second replica needs Redis-backed limits).
- Concurrency slots: a registry tool call takes its project's slot before the project is authorized (bounded by 2 slots and 10 s); a `BUSY` single-project search still starts an AgentRun.
- Proposal counting: the daily quota can be overshot by calls in flight; it undercounts when the `mcp.proposal` write fails (`MCP_PROPOSAL_RECORD_FAILED`) and when a tool saves and then throws (its place is given back and no event is written). `assertMcpToolContracts` does not see modules unavailable at startup (registration checks all tools anyway). Cancellation reason codes are now `mcp_grant_ended`, `mcp_proposals_stopped` and `mcp_client_changed`, and `canceledBy` is always `system`.
- OAuth: existing pending selections (none expected in production) need a new selection after the merge; the token-endpoint resource rewrite covers a single `resource` value; the token after-hook relies on the provider's token body shape and the element counter copies MCP SDK 2.3.1 internals (re-run `mcp-oauth-preflip` and `mcp-hardening.unit` on every upgrade).
- Open security items: no central client disable (`09` §7); the CIMD fetch timeout, address pinning and caching are library behaviour without an Orbit test; the JWKS rotation is not rehearsed; the dependency advisory re-check before A2 is open (no network in this work); the independent security review is pending.
- Hygiene: `apps/api/src/platform/mcp-auth/plugins.ts` is about 730 lines, `limits.ts` and the gateway audit test are large; the disabled-mode test duplicates a port helper; the conformance `search` check validates the result shape only.

**Production rollout (2026-10-19).** Mario approved merging, deploying and switching MCP on in one message ("Alles mal auf Main mergen und deployen und MCP dann auch einschalten").
- Dependency advisory re-check: no GitHub advisory affects `better-auth` / `@better-auth/*` 1.7.10 or `@modelcontextprotocol/server` 2.3.1.
- A1: #172 merged (`f6b6766`), live 11:36 UTC. A2: #175 merged (`5403033`), live 11:41 UTC (about 35 s of 503 while containers switched). The read-only pre-check (A2a) was not run: `McpGrant` rows are only written by the OAuth routes, which had never been enabled in production. With the flags off, both PRM paths answered 404 (web reached the disabled `mcp` service).
- A3 and A4: Mario set the `mcp` domain `https://orbit.eds-labs.io/mcp` and `ORBIT_MCP_OAUTH=true` in Coolify. They took effect only after a later redeploy. Authorization server metadata: issuer `https://orbit.eds-labs.io/api/auth`, `S256` only, `iss` response parameter, no registration endpoint (DCR off), client ID metadata documents supported, scopes `openid email profile offline_access orbit:read orbit:propose`. JWKS 200; `/api/mcp-grants` 401 without a session.
- A5: `ORBIT_MCP_GATEWAY=true` was live at 14:04 UTC. Coolify strips the `/mcp` prefix: `<APP_ORIGIN>/mcp/healthz` publicly answers `{"status":"ok"}`. `scripts/mcp-smoke.ts` without a token: `RESULT PASS` (6 passed, 11 skipped): health, both PRM paths, the 401 challenge with and without an invalid token, `GET` 405. Client address check: from one network the limit refused requests after 30 a minute, and a forged `X-Forwarded-For` was still refused (429 with `Retry-After`). Not yet checked: a second network, the stop grace period on the server, and the `<<:` environment render in Coolify (indirectly fine: the enabled gateway started).
- A6, about 16:08 Berlin: Mario connected ChatGPT (developer-mode connector, OAuth, read only) to `https://orbit.eds-labs.io/mcp`. ChatGPT listed the workspace and the uLiquid project with Knowledge, Support and Marketing. `marketing_project_status`, `search`, `fetch` (a full knowledge document) and `support_insights` all succeeded; nothing was written. ChatGPT pointed out that Orbit's marketing readiness reports the internal knowledge search as not fully configured, although MCP `search` works. This is expected: MCP search falls back to lexical retrieval when no paid mandate applies. The revoke check (runbook A6 step 5) has not been run yet.
- A9, decided by Mario the same day: `marketing_project_status` keeps all its fields over MCP ("ChatGPT darf alles sehen"). The remaining A9 items follow the recommendations he did not object to: no CORS for browser clients, URL elicitation, owner notification and per-request deep links later, the quota numbers as they are, no `argsHash` salting.
- A8 approved by Mario the same day ("Vorschläge von außen sollen natürlich auch funktionieren"): `ORBIT_MCP_PROPOSALS=true`, to be verified with one test proposal from ChatGPT that is rejected in the owner inbox.
- Open: the A6 revoke check, A7 (Inspector) and the authenticated smoke.

**Rollback.** After A2: redeploy the previous `main` commit; the migration stays (additive). After A3: remove the `/mcp` domain. After the flag flips: flags off in reverse order (runbook "Rollback").

## Track M WP-M4: MCP proposal surface (2026-10-18, local; flags off)

Branch `claude/track-m-wp-m4`, built from `main` after WP-M2 (#165) and WP-M3 (#169). Plan: `docs/superpowers/plans/2026-10-18-track-m-wp-m4-proposals.md` (decisions D-M4-1…12 below). Risk: high (a write path for external agents). Environment: local only. **Merging:** WP-M4 adds no migration and no dependency. The code deploys, but the gateway stays off in production (`ORBIT_MCP_GATEWAY` is `false`, no compose service runs it) and `ORBIT_MCP_PROPOSALS` defaults to `false`, so nothing MCP-related runs until WP-M5. Two changes reach running code on deploy: the `requestedBy` union and `createActionRequest` gain the `mcp` variant (every existing requester is unchanged), and `assignment_propose` gains an MCP branch that the assistant path never takes (its output and checks are unchanged).

- **What it adds.** An MCP client can propose an assignment (`marketing_assignment_propose`) and poll its fate (`orbit_action_status`). A proposal is a pending ActionRequest that only an Orbit-side decision can carry out: the project owner decides in the approval inbox, and the existing deterministic executor runs on approval. Client-side confirmation never counts (AD-22). There is no other write path.
- **ActionRequest contract (D-M4-2, D-M4-3).**
  - `requestedBy` gains `{ kind: "mcp", userId, clientId, grantId, agentRunId: string | null, argsHash }` (strict; `argsHash` is 64 hex).
  - `ActionDefinition.mcpProposable?: true` is the allowlist. `createActionRequest` refuses an `mcp` requester for any type without it with `ACTION_TYPE_NOT_PROPOSABLE` (403), checked after the type lookup and before the payload parse. Only `assignment.confirm` sets it, and `apps/api/tests/mcp-proposals-contract.integration.test.ts` asserts through `registeredActionTypes()` that no other registered type is proposable. Deletion, budget, governance and infrastructure types can never be created from MCP, whatever tools exist.
  - Creating an `mcp` request writes the project audit `action_request.proposed` (action type, package hash, client id, grant id; never the payload).
  - `findPendingMcpProposal` returns the newest pending, unexpired request of the same user and client (any grant of theirs in the workspace, the identity rule of the cancellation), action type and `argsHash` (dedupe, D-M4-4). The proposal service accepts a hit of an earlier grant only while the decide guard accepts that grant's line, otherwise it creates a new proposal.
  - The approval inbox (`apps/web/src/components/action-request-inbox.tsx`) shows "via MCP client <host>" (German: "über MCP-Client <host>") above a request that came from MCP.
- **`marketing_assignment_propose`** (`apps/api/src/modules/marketing/tools/assignment-tools.ts`, `P_proposal`, `orbit:propose`; `exposure: { assistant: true, mcp: true }`).
  - MCP path (`context.channel.kind === "mcp"`, service `proposeAssignmentFromMcp` in `apps/api/src/modules/marketing/agents/assignments.ts`): no conversation lookup, the draft is stored with `conversationId` null, and `requestedBy` is the `mcp` variant with `agentRunId` = the call's `mcp` AgentRun (null when the gateway had none). The existing domain checks all run: editor role, `ORBIT_AGENTS`, the argument schema `assignmentInput`, and the spend mandate (`ASSIGNMENT_BUDGET_EXCEEDS_PROJECT`, `SCOPE_NOT_ALLOWED`). They answer as `isError` results with `retryable: false`.
  - Inside the proposal transaction the grant is checked again with the decide guard (`mcpGrantStillProposes`): a grant revoked or stopped after the gateway resolved the principal refuses with `MCP_GRANT_ENDED` (409) and creates nothing. A stop that commits after this check runs its sweep under the same project lock, so it cancels what the transaction commits; no orphan proposal remains.
  - Output (strict `outputSchema`, D-M4-5): `{ status: "pending_approval", actionRequestId, assignmentId, expiresAt, approveUrl, deduplicated }` with `approveUrl = ${APP_ORIGIN}/p/<projectId>/approvals` (no per-request deep link exists). The `deduplicated` field exists so the quota can count creations only.
  - `argsHash` = hash of `{ tool: "marketing_assignment_propose", projectId, args }` with the arguments as `assignmentInput` normalized them, so a retry that spells out a default still matches, and a second tool on the same action type would get its own dedupe key. Only the hash is stored.
  - Each created proposal writes one `McpGrantEvent` `mcp.proposal` (no arguments). A deduplicated call writes none. WP-M4 wrote it (action type and request id) as the last step of the proposal transaction; since WP-M5 (Task 4) the adapter writes it centrally after the tool commits, with the detail `{ tool, actionRequestId }` (a failed write is logged as `MCP_PROPOSAL_RECORD_FAILED` and the daily count is then one short).
  - No side effect before the decision: the draft assignment has no confirmation and schedules no runs. The decision revalidates the assignment (hash, policy, budget), so a stale or replayed decision does nothing.
  - The assistant path is unchanged: same conversation check, `requestedBy: agent`, same output. The MCP adapter alone validates against `outputSchema`; the chat runner never reads it.
  - MCP visibility now computes module features with `toolSearch: true` (`apps/api/src/platform/mcp/visibility.ts`). Marketing offers its `agents` tools only then, and MCP lists every tool directly. It affects only MCP-exposed tools (`project_status`, `support_insights`, `assignment_propose`); the same role and permission checks apply. With Orbit Agents off, or for a viewer, the tool is unlisted and a call answers JSON-RPC -32602 (the WP-M2 behaviour for unknown tools).
- **`ORBIT_MCP_PROPOSALS`** (D-M4-9; `packages/config/src/index.ts`, `.env.example`, `docker-compose.yml`, `scripts/check-coolify-compose.mjs`). `"false"` (default, compose-safe: empty means unset) or `"true"`. While off, every `P_proposal` tool is dropped from the principal's visible tools: not listed, and a call is refused. The same gate backs listing and `authorizeMcpCall` (which throws `MCP_TOOL_NOT_ALLOWED` 403; the adapter does not register a hidden tool, so a client sees -32602). The flag is read per request, so turning it off acts at once. It gates the WP-M2 fixture tool `tasks_suggest_task` too. `orbit_action_status` does not depend on it.
- **Quotas (D-M4-8, as amended by WP-M5 Task 4)** keyed on (user, client, workspace), not on the grant id, so a re-selection (a new grant) does not reset them. Enforced in the adapter for every `P_proposal` registry tool before its run starts. Numbers are `proposalsPerHour: 20` and `proposalsPerDay: 100` in `MCP_RATE_LIMITS` (WP-M4 named them `proposalsPerHourPerGrant` and `proposalsPerDayPerGrant`), so the existing `rateLimits` option can override them.
  - Hourly: a fixed one-hour window in the in-process limiter (`RateRule.windowMs`, `check()`, `charge()` and, since WP-M5, `refund()`); it resets on restart and is per gateway process.
  - Daily: the count of the key's `mcp.proposal` events (all grants of that user, client and workspace) since the start of the UTC day, read from `McpGrantEvent`, so it survives restarts and also counts a creation whose call timed out. Since WP-M5 a key that reached the limit is cached as used up until the next UTC midnight (`McpProposalDayCache`, at most 10 000 keys), so further refusals need no count.
  - Charge first (WP-M5; WP-M4 checked before and charged after): `reserveProposal` checks and charges the hourly bucket in one synchronous step before the tool runs, and gives the place back on `deduplicated: true`, on a thrown call, on a daily refusal and on a failed count. A dedupe hit does not count, and every MCP-exposed P tool must report `deduplicated` (registration contract, WP-M5).
  - Refusal: an `isError` result `PROPOSAL_QUOTA_EXCEEDED`, fixed text "the proposal quota of this connection is used up for now", `retryable: false`, audited with that outcome.
  - Concurrency: concurrent calls of one key cannot pass the hourly quota together (charge first); the daily quota can still be overshot by calls already in flight (no database guard). It undercounts when the `mcp.proposal` write fails and when a tool saves and then throws.
- **Non-retryable failures (D-M4-11).** `TIMEOUT`, 429 and 5xx answers carry `retryable: false` for `P_proposal` and `W0_internal` tools (`transientRetryable` in `apps/api/src/platform/mcp/errors.ts`); read tools keep `retryable: true`. A timed-out proposal may still complete, and the client finds it through the dedupe or `orbit_action_status`.
- **`orbit_action_status`** (D-M4-12; native tool, `R0_read`, `orbit:read`; `apps/api/src/platform/mcp/native/action-status.ts`).
  - Input (strict): `{ projectId: uuid, actionRequestId: uuid }`. Output (strict): `{ actionRequestId, actionType, status, createdAt, expiresAt, decidedAt: string | null, approveUrl }` with `status` in `pending | approved | rejected | consumed | canceled | expired`.
  - Scoped to the calling user and client: the request must be in a granted project, have `requestedBy.kind === "mcp"` and the caller's `userId` and `clientId` (any grant of theirs, so a re-selection that replaced the grant keeps the client's own proposals visible; the same identity rule as the dedupe and the cancellation). A human's request, the same user's other client, another user of the same client, another project, an ungranted project and an unknown id all answer one byte-identical `NOT_FOUND`. A malformed id never reaches the tool: the SDK's input validation answers an `isError` "Invalid UUID" result.
  - `expired` is derived, and only for a `pending` request past `expiresAt`; an approved request stays `approved`. No payload, hash, policy, requester or user id leaves the tool (schema snapshot and scan in `apps/api/tests/mcp-proposal-controls.integration.test.ts`). It is audited in the polled project when that is one of the grant's, otherwise without a project.
- **Owner controls (D-M4-10).**
  - `PATCH /api/mcp-grants/:grantId` with the strict body `{ "proposals": false }` answers 204 (404 while `ORBIT_MCP_OAUTH` is off). `setGrantProposals` in `apps/api/src/platform/mcp-auth/grants.ts` has the authorization of revoking (the grant's user or a workspace owner; 404 for an unknown grant or a non-member, 403 for another member). It removes `orbit:propose` from `McpGrant.scopes` and, in the same auth transaction, from the consent Better Auth stored for (user, client, workspace), and records `grant.proposals_disabled`. The next request resolves the principal with the smaller scopes, so the P tools disappear from that grant at once. It is idempotent: a retry cleans the consent and runs the cancellation again.
  - Re-enabling goes only through a new consent. Because the stored consent no longer covers `orbit:propose`, the next connect that asks for it shows the consent step (instead of skipping it and copying the reduced scopes), and accepting `orbit:propose` there gives the new grant the scope again (`activateGrant`). WP-M1 pre-ticks the default scopes, so `orbit:propose` is preselected on that step.
  - Revoking a grant, stopping its proposals, and `revokeClientGrants` (all grants of a client whose registration changed; actor `system`) cancel the pending `mcp` ActionRequests (`cancelMcpProposals`, reason recorded) in every project of the grant's workspace, matched by user and client so a replaced predecessor grant is covered. The grant change commits first; cancellation follows best effort (batches of 100, at most 20 rounds), a failure per project is logged as `MCP_PROPOSAL_CANCEL_FAILED` (error name only) and the sweep continues. Each project's sweep runs in `scoped()`, which holds the project's advisory lock that a decision holds too, so the pending query and the cancellations are one locked transaction: an approval cannot land between them and be cancelled afterwards (`cancelActionRequest` with `pendingOnly` keeps that defensively).
  - Decide guard (`mcpGrantStillProposes` in `apps/api/src/modules/action-requests.ts`): `decideActionRequest` refuses the approval of an `mcp` request with `MCP_GRANT_ENDED` (409) unless its grant, or the active grant that replaced or superseded it for the same user, client and workspace, is active with `orbit:propose`, covers the request's project (`allCurrentProjects` or the project id), and its user is still a member of the workspace (and of the project, unless an owner). A successor never revives an old proposal: no grant of (user, client, workspace) may have ended for another reason than a replacement (a revocation, a denial, a client change) since the request was created, and no `grant.proposals_disabled` event may exist since then. It is a fixed handful of single-row queries on the auth database. This holds even if the cancellation never ran. Rejecting stays possible.
  - Connected apps (`apps/web/src/platform/connect/connected-apps.tsx`): a "Stop proposals" action with a confirmation, shown when the grant has `orbit:propose`; its hint says the next connect asks for consent again with proposing preselected.
  - The approval inbox shows a short sentence (German and English) for a refused approval with `MCP_GRANT_ENDED` instead of the raw code (`decisionErrorText` in `apps/web/src/components/action-request-inbox.tsx`).
- **Audit summary.** `action_request.proposed` (project), `mcp.proposal` (`McpGrantEvent`, per created proposal), `grant.proposals_disabled` (`McpGrantEvent`) and the existing `mcp.tool_call` per call. Argument values are stored nowhere.
- **Decisions D-M4-1…12** (controller rulings, reported in the PR):
  1. `assignment_propose` is the first and only exposed proposal tool. `propose_campaign` (a ChatProposal bound to a conversation), `request_content_package` (an editor decides, so it is not in the owner inbox) and `propose_schedule` (the package is resolved by conversation) stay unexposed.
  2. `mcpProposable` allowlist; only `assignment.confirm`.
  3. `requestedBy` gains the `mcp` variant.
  4. Dedupe per grant, tool and arguments. Amended: the hash covers the MCP tool name and the project too, a full hourly bucket refuses even a would-be dedupe hit (the check runs before the tool), and the match is per user and client (not grant id), accepted only while the hit's grant line stands.
  5. Proposal output with `approveUrl`. Amended: the MCP shape carries `deduplicated`.
  6. URL-mode elicitation deferred to WP-M5: support in ChatGPT and dots is undocumented, a legacy client cannot receive it statelessly, and it needs an HMAC-protected `requestState`. The fallback is `approveUrl` plus `orbit_action_status`.
  7. Stricter mode: every action type is already `approval_required` with a human decider, the strictest mode implemented; no `auto*` mode exists, so there is no code. If a looser mode is ever added, MCP requests must stay one step stricter (ADR 0008 §4).
  8. Quotas of 20 an hour and 100 a day. Amended: the daily number counts UTC days and creations only; WP-M5 (D-M5-8) keys both on (user, client, workspace) instead of the grant.
  9. Central switch `ORBIT_MCP_PROPOSALS` and the per-grant "stop proposals".
  10. Revocation and stopping cancel pending proposals. Amended: best effort after the grant change, plus the decide guard.
  11. `TIMEOUT` and transient failures are not retryable for P and W0 tools.
  12. `orbit_action_status`. Amended: malformed ids are rejected by the SDK's input validation, `expired` is derived for pending requests only, and the lookup matches the caller's user and client (not grant id).

  Rulings beyond the plan: the visibility `toolSearch: true` above; the MCP `agentRunId` falls back to null when the gateway had no AgentRun; the `mcp.proposal` event is the last step inside the proposal transaction (a failed commit after it overcounts the quota by one, never undercounts; superseded in WP-M5 by central recording after the commit, see above); the guard accepts the active successor of a replaced grant, so a re-consent does not strand pending proposals, but only while no non-continuing revocation and no stop happened since the request was created; `toolFailure` and `timeoutResult` require the tool's risk (a missing risk must never read as retryable).
- **Tests** (all under `apps/api/tests/` unless noted).
  - `mcp-proposals-contract.integration.test.ts` (17): the `requestedBy` union, the registry-wide allowlist, `ACTION_TYPE_NOT_PROPOSABLE` for non-proposable types, `action_request.proposed` without payload, `findPendingMcpProposal`.
  - `mcp-proposal-flow.integration.test.ts` (8): real WP-M1 tokens end to end. Proposal → owner inbox → owner approves → assignment confirmed by the existing executor; `mcp proposal: decide, replay and hash mismatch`; dedupe; domain refusals; the assistant path; agents off.
  - `mcp-proposal-controls.integration.test.ts` (21): the central switch, hourly and daily quotas, dedupe not counting, non-retryable failures (also `timeoutResult` per risk), `orbit_action_status` (schema snapshot, every status, identical `NOT_FOUND`, the same user and client across grants).
  - `mcp-proposal-owner-controls.integration.test.ts` (10) and `mcp-oauth-revoke.integration.test.ts`: stopping proposals, cancellation on revoke, the decide guard, re-consent (status and dedupe after a re-selection), authorization; stop → reconnect shows the consent step and accepting `orbit:propose` restores proposing while the pre-stop proposal stays refused; a client change revokes the successor grant, cancels its proposals and a later grant never revives them; project coverage and membership in the guard; the in-transaction re-check refusing `MCP_GRANT_ENDED`.
  - Web: `apps/web/src/components/action-request-inbox.test.tsx`, `apps/web/src/platform/connect/connected-apps.test.tsx`; `config-compose-empty.test.ts` for the new key.
  - Mapping to the roadmap acceptance: `docs/REQUIREMENTS_TRACEABILITY.md` ("Track M WP-M4 acceptance").

**Verification (local).** Full suite on a per-worktree test database (`node scripts/test-db-for-worktree.ts`): `vitest run` with the local env file, 231 files, 2396 of 2396 tests passed (after the final fix wave, with `main` #171 merged in). `tsc --noEmit` (root and `apps/web`), `scripts/source-check.mjs` and `scripts/boundaries.mjs` (0 known import violations, none new), `python3 scripts/check-secrets.py`, `scripts/check-coolify-compose.mjs`, `python3 scripts/check_framework.py --require-full-validation` (0 errors, 0 warnings) and `next build --webpack` pass (`next build` not re-run after the final fix wave). Not done: a ChatGPT or dots run, MCP Inspector conformance, a load test and the independent security review (WP-M5).

**Known limitations (accepted for WP-M4).**
- Only one proposal tool is exposed (D-M4-1). `propose_campaign`, `request_content_package` and `propose_schedule` are follow-ups: each needs its own review of how its ActionRequest or ChatProposal couples to a conversation or a different decider, and its own `mcpProposable` decision.
- No URL elicitation (D-M4-6): the client gets `approveUrl` and polls `orbit_action_status`. The link goes to the project's approval inbox, not to the request.
- The owner is not notified when a proposal is created (no Telegram or e-mail); it appears in the inbox. The inbox lists the newest 50 requests.
- Expiry is not materialized: a request past `expiresAt` stays `pending` in storage and is only reported as `expired` by the status tool (and refused by the decision with `ACTION_REQUEST_EXPIRED`). The dedupe ignores it by time.
- A cancelled proposal leaves its draft assignment (`draft`, a dead `actionRequestId`, no runs, no confirmation) in place; the owner UI does not hide it.
- Re-consent pre-ticks `orbit:propose` again (the WP-M1 default scopes), so a user who stopped proposals must untick it on the consent step the next connect shows. Stopping proposals is not remembered across a new grant beyond that consent step.
- The hourly window is fixed, not sliding (up to twice the limit across a boundary), in process, and resets on restart; the daily quota is the durable one. A full hourly bucket also refuses a call that would have been a dedupe hit.
- A dedupe hit does not re-run the mandate check; the decision revalidates the assignment, so the client learns of a changed mandate only at decision time or from the status.
- The owner inbox list returns the full assignment payload; it reaches owners only (`listActionRequests` authorizes `PROJECT_OWN`). WP-M4 also returned the raw `requestedBy`; since WP-M5 (Task 4) the list and the project export show an MCP requester as `{ kind, userId, clientId }` only.
- Resolved in WP-M5 (Task 4): the cancellation used a fabricated owner role and its failure path had no test. It now runs as the system actor (`canceledBy: "system"`, reason, `initiatedBy`), one transaction per request, and a failure is logged (`MCP_PROPOSAL_CANCEL_FAILED`) while the sweep continues (tested).
- Resolved in WP-M5 (Task 4): the daily count ran on every call and both quotas keyed on the grant id, so a re-selection reset them. They now key on (user, client, workspace), and a used-up day is cached until UTC midnight.
- Resolved in WP-M5 (Task 4): the requester was derived in the tool. It now comes from the central helpers `mcpProposalOrigin` and `mcpRequester` (`apps/api/src/platform/mcp/proposals.ts`), which refuse an incomplete channel.
- Smaller test gaps: the dedupe tests lack approved-then-same-args, pending-but-expired, an event-write rollback and a null `agentRunId`; `channels` order is not normalized in `argsHash`.

**WP-M5 checklist additions (on top of the WP-M2, WP-M3 and WP-M1 lists).**
- [x] Cache "daily quota used up" per (user, client, workspace) until UTC midnight, so calls stop counting a day of events each time. WP-M5 Task 4.
- [x] Add a registry assertion (or a test) that every `P_proposal` tool writes `mcp.proposal`, and reports `deduplicated`; the daily quota relies on both. `tasks_suggest_task` (a fixture) does neither. WP-M5 Task 4: the adapter records `mcp.proposal` centrally, registration requires `deduplicated` and `actionRequestId`, and the fixture now reports both.
- [x] Trim `requestedBy` (grant id, `argsHash`, agent run id) in the owner inbox list output. WP-M5 Task 4 (the project export too).
- [x] Add a test for a failing cancellation (logged, sweep continues, the guard still refuses the approval), and give the cancellation scope an explicit system role instead of a fabricated owner role. WP-M5 Task 4.
- [x] Key the proposal quotas on (user, client, workspace) rather than the grant id, so a re-selection does not reset them; cache the daily count (see above). WP-M5 Task 4.
- [x] Derive the MCP requester centrally (adapter or `ToolContext`) from `context.channel`, so a future proposal tool cannot forget it. WP-M5 Task 4.
- [ ] Decouple `apps/api/src/modules/action-requests.ts` from the auth grant table and `apps/api/src/platform/mcp-auth/grants.ts` (about 1,000 lines) from the cancellation: ports between action requests and MCP auth. Open: a refactor, recommended for later (D-M5-9, A9).
- [ ] Decide whether to implement URL-mode elicitation, an owner notification on creation and a per-request deep link. Open: Mario decision A9 (recommendation: later).
- [ ] Review the wording and numbers of the quotas with real client behaviour (dots loops) and decide whether the hourly window should be sliding or durable. Open: Mario decision A9 (recommendation: keep for A6, review before A8).

**Follow-ups for the other proposal tools.**
- `propose_campaign`: a ChatProposal bound to a conversation; needs either a conversation-less variant or an ActionRequest type.
- `request_content_package`: the editor decides and the request is not in the owner inbox; the decider must be the requester, which an MCP proposal cannot satisfy as is.
- `propose_schedule`: resolves the package by conversation.
- Each needs `mcpProposable` on its action type, an `argsHash` with its own tool name, an `mcp.proposal` event, a `deduplicated` output field and the controls above.
- Stricter mode (D-M4-7): if a looser mode than `approval_required` is ever added to ADR 0008, MCP-originated requests must default one step stricter.

## UI restructure, phase 5: grouped settings (2026-10-19, local; no flag) - restructure complete

Spec §3.4 and §5.4. No schema change, no migration, no new permission, no new dependency, no new endpoint. Rollback is a revert and redeploy. With this phase the UI restructure is complete: phase 1 grouped sidebar (#167), phase 2 module overviews (#171), phase 3 attention (#173), phase 4 attention-first home (#174) are live; phase 5 is #176.
- **Settings page** (`platform/shell/settings-nav.tsx`, `components/management.tsx`): the settings tabs become a grouped section list. The group "Project" holds the platform's sections (Project, Members & roles, Integrations, Retention, Modules, Connected apps), then one group per module in sidebar order with the sections the module contributes. Members and Retention are offered to owners only; Connected apps only while the MCP grants answer. Marketing contributes Policy & budget, Brand and, with Orbit Agents on, Assignments (order 40, last); Support contributes one section, "Support". Knowledge has none.
- **URL sections** (ruling R29): the open section is read from `?section=<key>` on every render, a choice replaces the URL in place (no new history entry, no remount), and in-app links between sections and browser back/forward work on the same page. `/settings` without a section, an unknown key, or a section that is hidden for the member (for example `members` for a non-owner) opens Project. `settingsSectionHref` is the one helper that builds the URL.
- **Sidebar**: each module group ends with a subdued "Settings" link to the module's first section (`ShellModule.settingsSection`: Marketing -> `policy`, Support -> `support`); Knowledge and the Project group have no such link (the Project group's own Settings entry opens `/settings`). Marketing's "Review setup" and the budget readiness link to `?section=policy`; the paused-project issue links to operations, where pause lives.
- **Ruling R28**: module groups list exactly the sections the module contributes today; module settings content is not split further in this phase (Support has one entry, not "Mailboxes & widget" and "SLA").
- **Phones**: at 760 px and below the section list is a labelled select ("Section") above the content; a choice replaces `?section=` the same way. The mobile drawer closes on any link click inside it (a settings link to the open page changes only the search). The section list is sticky below the 64 px topbar on desktop.
- **Tests**: `platform/shell/settings-nav.test.tsx` (tabs by role and stack, grouping, URL parsing, href helper), `modules/marketing/settings-sections.test.tsx`. e2e: `navigation.spec.ts` "module settings links open their section of the grouped settings" (sidebar links, group order, in-place section changes, back/forward, unknown section); `workspace.spec.ts` "settings open by ?section and the legacy path forwards" (`?section=policy`/`brand` by URL; bare `/settings` opens Project; the legacy path keeps a section), the 390 px select (and a module "Settings" link closing the drawer while its section is already open), and the owner-only sections for a non-owner. A unit test pins that each module's first section, the sidebar link's target, is never a conditional one. The 390 px keyboard check for Tabs moved to the analytics tabs (ruling R8b: the settings tabs no longer exist). The e2e "an old support notification link opens the ticket" finds the Tickets entry by its badge-tolerant name ("Tickets 2 to do").
- **Post-deploy smoke** (uLiquid):
  1. `/p/:id/settings` opens Project; the list shows Project, Marketing and Support groups.
  2. `/p/:id/settings?section=policy` opens Marketing "Policy & budget" with the policy form.
  3. The sidebar's Marketing "Settings" link opens the same section; the Support "Settings" link opens the Support section.
  4. The Support section shows the mailboxes and the website widget.
  5. As owner, Members & roles and Retention are listed; as editor or viewer they are not, and their URLs open Project.
  6. At 390 px the section list is a select, a choice changes the URL's `?section=`, and the page has no horizontal scroll.

## UI restructure, phase 4: attention-first home (2026-10-19, local; no flag)

Spec §5.1 and §5.2. No schema change, no migration, no new permission, no new dependency, no new endpoint. Rollback is a revert and redeploy.
- **Home** (`platform/shell/home.tsx`): greeting by local time with the member's first name and "N things need you today" (critical and warning items), the assistant prompt (hands the text to Orbit Chat as a draft, sends nothing), the status strip from the attention `status` (the project's mode in the words of the marketing overview's mode band through one map, `modeLabel` in `lib/i18n.ts`, ruling R25; the AI budget of the month only for owners and editors, "—" for the limit while the policies are hidden, ruling R26), and the attention list (due pills keep minutes under two hours, "in 1 Std. 59 Min.", and round hours and days above) (at most 8 rows, "Show all"; a failed load shows an error row and never blocks the cards). The module tiles are gone.
- **Cards** (§5.2): below the list, `homeSections(modules, enabled)` (`platform/shell/routes.ts`) orders the enabled modules' `home` by `homeOrder` — Support 5, Marketing 10, Knowledge 20 — in a responsive grid, followed by the platform's `SystemStatusCard`. All share `HomeCard` (`platform/ui/home-card.tsx`, title plus "Go to overview →"). The full marketing overview is no longer embedded (its `embedded` mode and the old home heading labels are removed).
  - **Support** (`modules/support/home.tsx`): open, unassigned, at-risk and overdue counts from `/support/summary` and the three latest open tickets (`/support/tickets?openOnly=true&limit=3`), each linking to `/support/tickets?ticket=<id>`.
  - **Marketing** (`modules/marketing/home.tsx`, `MarketingHomeCard`): the agents' current or latest run from `/agent-activity` (assignment, today's or last run, steps done of total, cost, state; hidden while the route answers 404 = Orbit Agents off), the next three posts of the coming week (`/assignment-posts`, else the `publications` collection through `nextPosts`, read only when the assignment posts are unavailable), active missions and open approvals (`counts.approvals` of the attention response; "—" while it is unknown; the marketing overview's "Open approvals" metric uses the same number, ruling R27). The card refreshes `/agent-activity` every 15 s only while the newest run is planned or running (`pollsRun`).
  - **Knowledge** (`modules/knowledge/home.tsx`, `KnowledgeHomeCard` from phase 2): now registered as the module's home.
  - **System status** (`platform/shell/system-status.tsx`, ruling R24): never reads `/operations`. Worker "running" unless a `platform_worker_down` attention item exists, "Worker: —" while attention loads or failed; one line per configured connection provider that an enabled, visible module contributes (`shell.connectors.providers`, as the Connections page lists them) from the `connectors` collection that page reads (connected, not verified, failing; revoked ones left out), the owner's mailboxes from the same collection (provider `email`; no extra read), and the unclear-cost line from a `platform_cost_unknown` item (owner only, filtered by the API). The Telegram bot (its own owner-only route) is not shown.
- **Requests**: one home load reads support summary and tickets, missions, agent activity, assignment posts (publications only as fallback), the four knowledge reads and the connectors collection, besides the shell's reads. Under `next dev` (React Strict Mode doubles effect fetches) a whole local e2e suite from one IP can reach the API's 600 GET/min limit; the affected tests pass alone.
- **Tests**: `platform/shell/home.test.tsx` (greeting, prompt, strip, list, `homeSections` order), `modules/marketing/home.test.tsx`, `platform/shell/system-status.test.tsx` (worker states, connectors, mailboxes, cost line, no `/operations` request), `modules/support/overview.test.tsx` (support card). e2e: `workspace.spec.ts` "the home shows the module cards and each leads to its overview" (order, R24, every card link's href rather than a click-through so the home loads once, 390 px single column and 44 px links); `navigation.spec.ts`, `chat.spec.ts` and the workspace helpers wait for the greeting instead of the old marketing heading.
- **Post-deploy smoke** (uLiquid):
  1. The status strip's mode equals the marketing overview's mode band.
  2. The strip's budget line equals the overview's "AI budget, month" card for an owner and an editor, and is absent for a viewer.
  3. The card counts equal the Support, Knowledge and Approvals pages (open, unassigned, at-risk and overdue tickets; sources, verified facts and conflicts; open approvals = the Approvals badge).
  4. The system status card shows the Postiz/X connections and, for the owner, the support mailbox.
  5. At 390 px the cards stack in one column without horizontal scroll and every card link is a 44 px target.

## UI restructure, phase 3: attention (2026-10-18, local; no flag)

Spec §4 and §3.3 (badges). No schema change, no migration, no new permission, no new dependency. Rollback is a revert and redeploy.
- **API** (`apps/api/src/platform/attention/`, contributions in `modules/{support,marketing,knowledge}/attention.ts`): `GET /api/projects/:id/attention` returns `{items, counts, status}` (see `API_CONTRACT.md`): SLA-breached and at-risk tickets (at most 5 named per kind, the rest aggregated) and the other unassigned ones, each ticket counted once (R20); draft releases, content review, open exceptions (one per code, affected resources as a param, R19), paused posts and run problems (health-only reads, R21); stale and expiring sources (at most 3 named per kind, the rest aggregated, ruling R18), conflicts and failed imports; worker down, unclear AI cost and open action requests. Counts sum `count ?? 1` per navKey over all items (R17).
- **Web data** (`platform/shell/attention.tsx`): `useAttentionLoad` in the shell loads it once per project and workspace revision and again on navigation, through a module-level cache with a 30 s TTL that outlives the shell's remount on every navigation (ruling R15); a revision bump or an expired entry fetches again, a request in flight is shared, errors are not cached. `useAttention()` reads it from `ShellContext`, for the sidebar and the home page (phase 4).
- **Texts** (§4.3): `WebModule.attention` and `WebRegistry.attention` (platform, in `modules/registry.ts`) map each kind to `{title, detail?, action}` in EN and DE; `renderAttention` falls back to a generic row (module name, kind, "Open") for kinds this build does not know. Texts carry only what params carry (ticket number and subject, channel, names, codes); due times are left to the home page's pill.
- **Badges**: the sidebar shows `counts` per entry (navKey = route key) and the sum on a collapsed group header; an entry with a critical item uses the warning colour. Screen readers hear "3 to do" / "3 zu erledigen", plus "urgent" / "dringend" for the warning colour (replaces "open", which clashed with the group's "collapsed"). The mobile bottom bar shows the same badge on its entries (Tickets, Approvals). Loading or a failed load shows no badges; navigation is unaffected.
- **Tests**: `platform/shell/attention.test.tsx` (generic row, every kind in EN and DE, badges from counts, failed load, the cache).

## UI restructure, phase 2: module overviews (2026-10-18, local; no flag)

Spec §5.3 and §6. Each module root becomes an overview page; no schema change, no migration, no new permission. Rollback is a revert and redeploy.
- **Marketing** (`/p/:id/marketing`, `modules/marketing/overview.tsx`): head with "Module" eyebrow and actions, mode band, four metrics (active missions, open approvals, published in 7 days, AI budget of the month), agent run, next posts, missions and readiness. The project home shows a compact card instead (phase 4). The budget card counts what the monthly limit enforces: settled plus reserved, in-flight and unclear reservations of `/ai-cost` over the UTC calendar month (ruling R11, as `budgetMonthStart`); without a limit it shows the spend with "No monthly limit set".
- **Support** (`/p/:id/support`, `modules/support/overview.tsx`): five metrics, open tickets by due time, inboxes with open counts, new tickets per day, "My tickets"; the inbox moved to `/support/tickets`, and `/support?ticket=<id>` redirects there (a skeleton until replaced; nothing is requested). On the mobile bar, Tickets is current on every support page (rulings R12/R12b: with no exact match, the module root on the bar counts, else the module's only own bar entry; a platform page in the group, such as Approvals in Marketing, never stands for other pages). API additions: `sort=sla`, `openOnly`, `volume.byDay`, `openByInbox` (see `API_CONTRACT.md`, `SUPPORT.md`).
- **Knowledge** (`/p/:id/knowledge`, `modules/knowledge/overview.tsx`): four metrics (sources, verified facts, conflicts, active index generation for owners), source freshness sorted by expiry (stale first; `sourceExpiry`: stale without a sync or past `lastSuccessfulSyncAt + maxAgeHours`, expiring within 48 h), open conflicts, index quality of the active generation (owners; a 403 or 404 from `/indexes` hides it) and links to Health, Impact and Inspector. Reads only existing endpoints (`/knowledge-health`, the `sources` collection, `/indexes`, and the exact `counts.verifiedFacts` of `/dashboard`, ruling R13). The knowledge tab bar is gone: the sidebar entries replace it, and every sub-page shows a back link to the overview. The index generations (`IndexManagement`) live on the Health page only. `modules/knowledge/home.tsx` (`KnowledgeHomeCard`) is the module's home card since phase 4.
- **Shared:** `platform/ui/metric.tsx` is the one metric tile of the three overviews.
- **Shell fix (found with support on):** a page now waits for the project's module states before it mounts, and a refresh keeps the last known states while it refetches them (`knownModuleStates`); after a failed first load it keeps rendering with the defaults (`waitsForModuleStates`). Before, with the opt-in support module on, every page first rendered with support hidden and remounted once the states loaded: support pages flashed "Module turned off", each page loaded its data twice, and the home prompt's draft was lost on its way to Orbit Chat. A failed states load still falls back to the defaults.
- **Tests:** unit tests per overview and for `Metric`; `workspace.spec.ts` reaches the knowledge pages through the sidebar and the overview links, and its 390 px keyboard check now uses the settings tabs (ruling R8; `components/ui/tab-focus.ts` stays for any tab bar that navigates). `navigation.spec.ts` also runs on a support-enabled stack (`E2E_SUPPORT=1`: support pages in the sidebar list, Tickets on the bar).
- **Post-deploy smoke** (uLiquid, support on):
  1. `/p/:id/support` shows the overview: five metrics, open tickets by due time, inboxes, tickets per day, "My tickets".
  2. `/p/:id/support/tickets` lists the inbox and opens a ticket.
  3. An old notification link `/p/:id/support?ticket=<id>` lands on `/support/tickets?ticket=<id>` with that ticket open, without the overview showing first.
  4. At 390 px the bottom bar shows Home, Orbit Chat, Tickets, Approvals, and Tickets is current on `/support`, `/support/tickets`, `/support/contacts` and `/support/stats`.
  5. The marketing "AI budget, month" card against Operations: its amount is settled plus reserved (incl. in flight and unclear) since the first of the current month, 00:00 UTC, its detail names the active policy's monthly limit and the reserved part. Operations shows Spend and Reserved over all time, so the two agree only when all spend falls into the current month; otherwise the card must be the smaller figure.

## Track M WP-M3: MCP read surface (2026-10-18, local; flag off; stacked on WP-M2)

Branch `claude/track-m-wp-m3`, stacked on `claude/track-m-wp-m2` (draft PR #165). Plan: `docs/superpowers/plans/2026-10-18-track-m-wp-m3-read-surface.md` (decisions D-M3-1…11 below). Risk: high (Orbit knowledge reaches external models). Environment: local only. **Merging:** WP-M3 adds no migration and no dependency; it merges only after #165. It adds no service, the gateway stays off (`ORBIT_MCP_GATEWAY` is `false` and no compose service runs it), and nothing MCP-related runs until WP-M5. It is still a production code change on deploy: (1) the shared passage-retrieval SQL moves into `eligiblePassages()` in `packages/knowledge/src/index.ts`, byte-identical to the previous inline fragment and covered by the existing retrieval tests, and `knowledgeSearch` gains an optional trace parameter; (2) the assistant tools `project_status` and `support_insights` gain strict output schemas and MCP exposure, with their assistant output unchanged (the suite includes the assistant parity test).

- **What it adds.** MCP clients (ChatGPT developer mode first) can search and cite Orbit knowledge and read project state through the WP-M2 gateway: the native tools `search`, `fetch` and `orbit_profile` (`apps/api/src/platform/mcp/native/`) and the first two reviewed registry tools, `marketing_project_status` and `support_insights`. Every call keeps the WP-M2 grant, membership, module and permission checks.
- **`search`** (`R0_read`, `orbit:read`, read-only).
  - Input (strict): `{ query: string (trimmed, 1..2000), projectId?: uuid }`. Output (strict, the OpenAI shape): `{ results: [{ id, title, url }] }`, at most 30 results. The per-project retrieval mode (hybrid or lexical) is **not** returned, because the OpenAI contract is the strict `{ results }` object.
  - Which projects (D-M3-5): without `projectId`, the principal's granted projects where the knowledge module is visible and the role can read it, ordered by name then id, at most 5. With `projectId`, only that project: outside the grant the answer is `NOT_FOUND`, and a granted project whose knowledge the member cannot read (module off, module role `none`, grant restricted to other modules) gives `{ results: [] }`.
  - Ordering: results of the searched projects are interleaved round-robin and capped at 30, so one project cannot fill the list. Projects are searched one after the other, inside the 25 s tool timeout.
  - Ids (D-M3-6): `p:<projectId>:chunk:<chunkId>` and `p:<projectId>:fact:<factId>`; the parse is strict (both ids must be UUIDs).
  - `url` (D-M3-7): the source's safe canonical URL (query string and fragment stripped by `safeCitation`); otherwise the Orbit deep link `<APP_ORIGIN>/p/<projectId>/knowledge/library` (passages) or `/knowledge/facts` (facts). Never empty. Facts never have a canonical URL, so a fact URL is always the facts tab. Titles are the passage's version title or the fact key, clipped to 160 characters.
- **`fetch`** (`R0_read`).
  - Input (strict): `{ id: string (<= 200) }`. Output (strict): `{ id, title, text, url, metadata: { projectId, kind: "chunk" | "fact", sourceId, documentVersionId?, fetchedAt?, truncated? } }`.
  - Re-authorization: every call parses the id, then re-checks the grant, membership, the visible knowledge module and `PROJECT_READ` for the project named in the id, and then re-checks eligibility against the database. Malformed, unknown, ineligible, foreign and kind-swapped ids all answer the identical `NOT_FOUND` body, and the audit row stays in the granted project only.
  - A passage returns the active document version's text, truncated to 48 KB of UTF-8 on a character boundary (`metadata.truncated`); a fact returns `key: value` followed by its unit and currency.
- **`orbit_profile`.** Input `{}`; output `{ id }`, the opaque user id and never an e-mail. Its tool definition carries `_meta["openai/profile"] = true`. A native tool's `_meta` is merged before `securitySchemes`, so it cannot replace them.
- **Eligibility (single source of truth).** Search and fetch return only what `retrieve(… forModel: true, purpose: "public")` could return: source active, not generated, `publicUse` and `modelUse` true, not embargoed, open to all consumers, current generation, valid and fresh; document version active and current. The passage SQL was extracted from the engine as `eligiblePassages()` in `packages/knowledge/src/index.ts`; `retrieve` and `eligiblePassage` (fetch) both use it, so they cannot drift. Facts must be usable under K-1 (`usableFactsByIds` in `apps/api/src/platform/knowledge/facts.ts`) and their source must serve the no-consumer audience; search filters fact hits through the same check, so every hit is fetchable. MCP knowledge calls pass no consumer (D-M3-4): marketing-only and support-only sources stay internal. Services: `searchForModel`, `fetchChunkForModel`, `fetchFactForModel` in `apps/api/src/platform/knowledge/mcp-read.ts`.
- **Budget and fallback (D-M3-2, D-M3-3).**
  - A paid search needs an active spend mandate. Per project and call: `retrievalJobKey = mcp:<grantId>:<requestId>:<callId>:<projectId>` and `budgetRunKey = mcp:<grantId>:<requestId>:<callId>` (the full reservation key is `<projectId>:query:<retrievalJobKey>`); the category stays `query_embedding`. The call id is a fresh UUID per tool call, so no two calls share a key. The project's daily and monthly caps still apply.
  - Attribution: a search over exactly one project (explicit `projectId`, or only one of the granted projects has readable knowledge) is audited in that project, and its paid embedding is attributed to that call's `mcp` AgentRun (`trace.agentRunId`, task class `search`), so it shows in the AI cost views. A multi-project search is project-less (`McpGrantEvent`), and each paid embedding opens its own `retrieval` run for that project.
  - No usable mandate: lexical search, no reservation. The mandate is checked first (active policy that approves paid tests, now inside its window, project not paused), so no retrieval run is opened for an attempt that would fail before any spend.
  - Lexical fallback happens only before any spend, for these codes: `POLICY_REQUIRED`, `PAID_MANDATE_EXPIRED`, `BUDGET_NOT_APPROVED`, `BUDGET_EXCEEDED`, `RUN_BUDGET_EXCEEDED`, `PROJECT_PAUSED`, `NO_ACTIVE_EMBEDDING_INDEX` (see below), `OPENAI_API_KEY_REQUIRED`, plus the two price-configuration codes `VERIFIED_PRICE_CONFIGURATION_REQUIRED` and `CURRENT_PRICE_REQUIRED` (thrown by the cost estimate before a reservation; added by ruling in `d2a358a`). The fallback never happens once a reservation exists for the call's key; every other error fails the call.
  - Per-project unavailability: lexical retrieval needs the same embedding index, so `NO_ACTIVE_EMBEDDING_INDEX` cannot actually fall back. A project whose search raises a `KnowledgeError` (such as `NO_ACTIVE_EMBEDDING_INDEX`) is skipped (zero hits, logged as `MCP_SEARCH_PROJECT_UNAVAILABLE` with the code and request id, never the query), so that error alone never fails a multi-project search; a single-project search returns `{ results: [] }`. Every other error fails the whole call, by design: `QUERY_EMBEDDING_COST_UNKNOWN` and the other failures after possible spend (no fallback after possible spend), a malformed policy, evidence drift. `fetch` can still return eligible content of such a project.
- **Gateway plumbing** (Task 1).
  - Native tools receive `run(principal, args, ctx)`; the context carries the request id, a per-call id, client and grant ids, `agentRunId`, `setAuditProject(projectId)`, `startRun(projectId)` and a logger. Both ignore a project outside the grant. **First attribution wins:** a call has one audit project and at most one run; a later attribution to another project, or after the call was answered, changes nothing.
  - The `mcp` AgentRun is started before a tool executes: registry tools after authorization and argument parsing (no run before authorization), natives lazily through `startRun`. The run id becomes `ToolContext.runId` (the request id is the fallback if the run cannot be created, so telemetry stays best effort); conversation and channel keep the request id.
  - Every tool call has a 25 s timeout (D-M3-11, `MCP_TOOL_TIMEOUT_MS`): the client gets an error result with code `TIMEOUT` (`retryable: true`), the outcome is audited as `TIMEOUT` and the run finishes failed. The work may still finish server-side; a late result is dropped and a late attribution is ignored.
  - `search` has its own bucket, 30 calls a minute per grant (D-M3-10), charged only for `tools/call` of `search`, in addition to the WP-M2 limits.
  - **JSON-RPC batches are refused.** An array body answers HTTP 400 `{"jsonrpc":"2.0","error":{"code":-32600,"message":"Batch requests are not supported"},"id":null}` after token verification and the limits, and before principal resolution and the SDK. Batching was removed from MCP in revision 2025-06-18 and no target client sends batches. A batch without a valid token still gets 401, and one with a revoked grant now gets 400 instead of 401 (the principal is not resolved). Nothing in a refused batch executes, is audited or spends. Earlier, the SDK accepted all-legacy batches and answered each `tools/call` as an unknown tool; a probe showed that no `search` could run, so the shared-key and bucket-bypass risk was latent only.
- **Registry tools** (Task 4; `exposure: { assistant: true, mcp: true }` plus a strict `outputSchema`; the assistant output is unchanged).
  - `marketing_project_status` (`apps/api/src/modules/marketing/tools/read-tools.ts`, the `project_status` tool): strict, nested-strict schema with bounded arrays (approvals and drafts 15, channels 200, links and CTAs 20, blockers 30). Exposed fields: project name, language, timezone, mode and paused flag; profile summary with official links and CTAs; channels (Postiz channel ids, names and provider); policy including `modelBudget` (daily, monthly and per-run spend limits in micros, mandate window); up to 15 draft titles; pending approvals with content ids; and the readiness state with blocker and action codes (so setup state such as "Postiz connected?" is visible). Not exposed: credentials, post bodies, customer data, `readiness.capabilities`. **The spend limits and draft titles are flagged for the WP-M5 review.** The schema pins formats (uuid content ids, `status: "pending"`, a URL for official links): a legacy row that violates it makes the call fail as `REQUEST_FAILED` (logged `MCP_OUTPUT_INVALID`) instead of leaking.
  - `support_insights` (`apps/api/src/modules/support/tools.ts`): counts only (open total, by status, by priority, by category with a key pattern and a 100-key cap), never ticket text, subjects or e-mail addresses. Still gated by `ORBIT_SUPPORT`, the project's module row and `SUPPORT_STATS_READ`. `{ available: false }` is accepted by the schema but practically unreachable through the gateway, because the tool is hidden when support is off. With `ORBIT_SUPPORT` on, tool listing reads module activation rows per project.
  - Both tools carry a double-parse note in the tool file: the SDK and then the adapter parse the arguments, so the parameter schemas must have no transforms or non-idempotent defaults.
- **Decisions D-M3-1…11** (controller rulings, reported in the PR):
  1. MCP `resources` (`orbit://…`) are deferred; everything is reachable through `fetch`.
  2. Budget keys per call (above) instead of the spec's daily `mcp:<grantId>:<date>` run key, which would accumulate against `perRunBudgetMicros`. Amended: the key also carries a per-call UUID, not only the request id.
  3. Lexical fallback before any spend, never after a reservation. Amended: two price-configuration codes added; the mode per project is not reported (strict OpenAI shape).
  4. No consumer: only sources open to all modules.
  5. At most 5 projects per call, or the explicit `projectId`.
  6. Self-describing ids; `fetch` re-authorizes from the id.
  7. Canonical URL or the Orbit deep link, never empty.
  8. Fetch truncates at 48 KB (`metadata.truncated`).
  9. First registry tools: `marketing_project_status` and `support_insights`; nothing else.
  10. Search bucket 30 a minute per grant.
  11. Tool timeout 25 s; per-project concurrency (R-10) stays a WP-M5 item.

  Rulings beyond the plan: batches refused; the passage SQL shared as `eligiblePassages()`; fact hits filtered through K-1 and audiences; registry runs start after authorization; the lexical-fallback guard "never after a reservation"; single-project attribution as defined above.
- **Tests.**
  - `apps/api/tests/mcp-read-surface.integration.test.ts` (22 tests): the pinned schemas of the three native tools, the profile, lexical fallback without spend, paid search attributed to the `mcp` run, `modelUse=false` absent end to end, the 5-project cap, project-less multi-project calls, `projectId` handling, empty and oversized queries, fetch of a passage and a fact, "fetch ids cannot cross projects" (16 cases), module and role hiding, batch refusal.
  - `apps/api/tests/mcp-knowledge-read.integration.test.ts` (51 tests): the ineligibility matrix for search and fetch (14 passage and 15 fact cases), truncation at 48 KB, the search modes and the fallback codes.
  - `apps/api/tests/mcp-registry-tools.integration.test.ts` (16 tests): listing, schemas, parity with the assistant output, counts only for support.
  - Updated: `mcp-gateway.integration.test.ts` (native context, run before execute, first attribution wins, `TIMEOUT`), `mcp-gateway-audit.integration.test.ts` (search bucket, batch refusal), `mcp-principal.integration.test.ts`, `module-contributions.test.ts`.
  - Mapping to the roadmap acceptance: `docs/REQUIREMENTS_TRACEABILITY.md` ("Track M WP-M3 acceptance").

**Verification (local).** Full suite on a per-worktree test database (`node scripts/test-db-for-worktree.ts`): `vitest run` with the local env file, 216 files, 2216 of 2216 tests passed. `tsc --noEmit` (root and `apps/web`), `scripts/source-check.mjs` and `scripts/boundaries.mjs` (0 known import violations, none new), `python3 scripts/check-secrets.py`, `scripts/check-coolify-compose.mjs`, `python3 scripts/check_framework.py --require-full-validation` (0 errors, 0 warnings) and `next build --webpack` pass. Not done: a ChatGPT developer-mode run, MCP Inspector conformance, a load test and the independent security review (WP-M5).

**Known limitations (accepted for WP-M3).**
- No MCP resources (D-M3-1) and no per-entity deep links: `url` is the canonical source URL or the library or facts tab. A fact URL is always the facts tab.
- The retrieval mode per project is not visible to the client.
- A multi-project search that falls back opens one `retrieval` run per project, and a run whose paid path fails before spend is recorded as failed. Single-project calls open none.
- A project without an active embedding index is silent in search (and cannot fall back to lexical), while `fetch` still returns its eligible content.
- `OUTPUT_TOO_LARGE` risk: a very long canonical URL on many hits can push `search` over the 64 KB cap, and a `fetch` text near 48 KB can exceed it after JSON escaping (no clipping yet).
- A tool that is still running after `TIMEOUT` is not cancelled; a run whose start was still in flight is awaited without a bound (only a database hang would delay it).
- `TIMEOUT` is reported as retryable, which is wrong for proposal tools (WP-M4).
- `fetchFactForModel` loads all of the project's facts and sources, like `listUsableFacts`.
- `support_insights` and `project_status` have duplicated local lists and two schemas (see the WP-M5 items); the published JSON schema of `support_insights` is weaker than the zod refinement and key cap.
- Other deferred review findings (tests and hygiene only): the `_meta` merge is covered but a late rejection after a timeout is not; the search-side negative passage assertions are partly vacuous (`topK` and a shared token); the fact cases lack "generated authority" and "not yet valid"; `projectLanguage` raises a Prisma error instead of `NOT_FOUND` for a vanished project; `modelFacts` queries the sources twice; of the readiness states only `not_configured` is exercised end to end for `marketing_project_status`; the registry test's schema walker skips `patternProperties`.

**WP-M4 items (write path).**
- Proposal tools go through ActionRequests with `requestedBy` of kind `mcp`, with quotas (per grant in WP-M4, keyed on user, client and workspace since WP-M5), the central kill switch and `orbit_action_status`.
- `TIMEOUT` must be `retryable: false` for proposal tools.

**WP-M5 checklist additions (on top of the WP-M2 and WP-M1 lists).**
- [ ] Review the fields `marketing_project_status` exposes (AI spend limits, draft titles, pending approval content ids, readiness blockers and actions, channel ids, names and providers, official links), and decide whether any should stay internal. Open: Mario decision A9 (recommendation in `docs/SECURITY_REVIEW.md`: keep for the read-only start).
- [x] Clip long canonical URLs and escape-heavy text so `search` and `fetch` cannot hit `OUTPUT_TOO_LARGE`. WP-M5 Task 2.
- [x] Add a test that the query text is absent from logs, audit rows and run data (arguments are stored nowhere today; only the hash and the error code are logged). WP-M5 Task 2.
- [x] Add a sync check for the support status and priority lists that `support_insights` duplicates (a new status makes the tool fail its schema until it is updated). WP-M5 Task 2.
- [x] Per-project concurrency (R-10) for searches and the other tools; searches run sequentially over at most 5 projects today. WP-M5 Task 2 (2 slots per project and process, 10 s wait, then `BUSY`).
- [ ] Run the ChatGPT connector end to end (search, cite, fetch) against the deployed gateway. Open: approval A6.

## Track M WP-M2: MCP gateway core (2026-10-18, local; flag off)

Branch `claude/track-m-wp-m2` (from `main` at `89c4694`). Plan: `docs/superpowers/plans/2026-10-18-track-m-wp-m2-gateway.md` (decisions D-M2-1…7 and the Task 0 findings). Risk: high (new public endpoint). Environment: local only. Mario approved the MCP SDK 2.3.1 on 2026-10-18. There is no production service: nothing starts `apps/api/src/mcp-main.ts` yet (compose service and Traefik route are WP-M5). At the end of WP-M2 no module tool was exposed to MCP and the only listable tool was the native `orbit_projects`; WP-M3 (above) adds `search`, `fetch`, `orbit_profile`, `marketing_project_status` and `support_insights`.

- **Merging is a production change.** A merge to `main` auto-deploys, so it applies to production regardless of the flag:
  - the migration `202610180010_mcp_run_kind` widens `AgentRun_kind_check` so `'mcp'` is a valid run kind (drop and re-add of a check constraint on `AgentRun`; the table is locked briefly while the check is validated, and every existing row already satisfies the wider check);
  - the dependency `@modelcontextprotocol/server` 2.3.1 (exact pin, with its `@modelcontextprotocol/core`);
  - three config keys that pass through the compose file to the api and worker (`ORBIT_MCP_GATEWAY`, `MCP_PORT`, `ORBIT_MCP_ALLOWED_ORIGINS`), all inert while no service runs the gateway.

  Nothing else runs: no compose service starts `mcp-main.ts`, there is no Traefik route, and the web proxy and the API server are unchanged. The merge needs Mario's explicit approval (production migration, new dependency).
- **What runs.** `apps/api/src/mcp-main.ts` is a separate process (`pnpm mcp:start`, `tsx apps/api/src/mcp-main.ts`) with its own Fastify app, built by `buildMcpServer` in `apps/api/src/platform/mcp/server.ts`. It is the composition root of that process (registers the modules), binds `BIND_HOST`:`MCP_PORT`, and on SIGINT or SIGTERM closes the app and then the database once and exits 0, or 1 when a close step fails (the failing step is logged by error name; `platform/mcp/shutdown.ts`). It imports only config and the guard before checking the flags, so with a flag off it exits 1 with a clear message and the API and web are untouched. Isolation from the UI API: a separate process and event loop; it shares the database (and the JWKS refresh through the public origin) with the API, so heavy MCP load can still reach the API through those.
- **Flags and config.**
  - `ORBIT_MCP_GATEWAY` (default `false`): the gateway starts only when this and `ORBIT_MCP_OAUTH` are both `true`; `buildMcpServer` throws otherwise. The API and web ignore it.
  - `MCP_PORT` (default 4312) and `ORBIT_MCP_ALLOWED_ORIGINS` (comma list, empty allows none) use the `unset()` helper, so an empty compose value means unset.
  - Decision: `MCP_PORT` stays validated in the shared base config (`packages/config`), like every other key, so the API and worker also reject an invalid value at start. The compose default (`${MCP_PORT:-4312}`) keeps it valid; setting a non-numeric or out-of-range value in Coolify would stop the API and worker, not only the gateway. Moving the check into the gateway guard was not chosen, so a typo fails at deploy instead of silently.
  - All three are in `docker-compose.yml` (`x-api-environment`), `.env.example` and `scripts/check-coolify-compose.mjs`.
  - `MCP_RESOURCE`, the issuer and the OAuth flags are the WP-M1 keys.
- **Routes.**
  - `POST /mcp` (body limit 256 KB; 413 above it).
  - `GET /mcp` and `DELETE /mcp` answer 405 with `Allow: POST`; there is no route for other methods.
  - Protected Resource Metadata (RFC 9728) at `/.well-known/oauth-protected-resource/mcp` and at the root `/.well-known/oauth-protected-resource`; both describe the same resource, the issuer and the scopes.
  - `/healthz`.
  - A request with an `Origin` header is refused with 403 (before any token use) unless the origin is in `ORBIT_MCP_ALLOWED_ORIGINS`; no CORS headers or `OPTIONS` handling exist. Cookies are ignored.
- **Protocol.** SDK `@modelcontextprotocol/server` 2.3.1 through `createMcpHandler(factory, { legacy: "stateless" })` (D-M2-7): one factory serves revision 2026-07-28 and the legacy era (2025-11-25 and older revisions the SDK accepts), without sessions (no `mcp-session-id`). A fresh `McpServer` is built per request for the resolved principal. `subscriptions/listen` is refused with JSON-RPC -32601 after authentication; every JSON-RPC batch is refused with HTTP 400 and -32600 since WP-M3; `listChanged` is false (events are WP-M6).
- **Authentication.** `requireMcpAuth` from the Better Auth MCP plugin checks signature, `iss` (`${APP_ORIGIN}/api/auth`), `aud` (must include `MCP_RESOURCE`), `exp` and DPoP, with a `jwksUrl` that defaults to `${APP_ORIGIN}/api/auth/jwks` and is fetched over HTTP (5 minute cache). The principal is resolved on every request (`platform/mcp/principal.ts`): effective scopes are the token `scope` ∩ the grant's scopes; the grant must be active, unexpired and its user still a workspace member (`activeGrantForToken`); each granted project is re-checked with `actorScope` (`projectMembership`, so module roles apply: SECURITY_REVIEW O-6). A missing, invalid or foreign token gets 401 with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp"`. A verified token whose grant was revoked in between gets that challenge on every method except `tools/call`; a `tools/call` is answered with an `isError` `UNAUTHENTICATED` result carrying the challenge in `_meta["mcp/www_authenticate"]`.
- **Permission intersection** (`authorizeMcpCall`, matrix in `mcp-principal.integration.test.ts`). Effective permission = tool permission ∩ the user's current role in the project (including module roles) ∩ the grant (projects, scopes, modules) ∩ module activation. Scope mapping: `R0_read` needs `orbit:read`, `P_proposal` needs `orbit:propose`; `W0_internal` needs `orbit:write`, which is not offered, so such tools never appear. Hard floors never appear. A grant restricted to modules is fail-closed for platform-owned tools (hidden unless `platform` is listed).
- **Registry adapter** (`platform/mcp/adapter.ts`). A tool is exposed only with `exposure.mcp === true` and an `outputSchema` that is a zod object (`defineTool` and `registerContributions` refuse an MCP-exposed tool without one, or with an array, scalar or union output schema, naming the tool; `exposure.assistant === false` also keeps a tool out of the in-app assistant). Names are `<owner>_<name>` unless the name already has the owner prefix or the owner is the platform. The input schema is the tool's parameters as a strict object plus `projectId` (a uuid, optional when the principal has exactly one project); a tool that declares its own `projectId` is left out. Annotations follow `09` §5.1 with `openWorldHint` always explicit; `_meta.securitySchemes` names the scopes. A call runs `authorizeMcpCall`, parses the arguments, and calls `execute` with the module scope and `channel: "mcp"`. The result's `structuredContent` is the output parsed against `outputSchema` (output that does not parse, including extra keys, is `REQUEST_FAILED` and never sent), `content` is a JSON text copy, cards are dropped, and output above 64 KB is `OUTPUT_TOO_LARGE`. Handlers never throw: a `DomainError` or `KnowledgeError` becomes an `isError` result with the code, the REST message and `retryable`; a tool's own `ZodError` becomes `VALIDATION_FAILED: <paths>`; anything else is the fixed text `request failed (request id <uuid>)`. Arguments refused by the SDK's schema check come back as an `isError` "Invalid arguments" result naming paths, not values (HTTP 200, not JSON-RPC -32602). Module activation rows are read only when needed: the read is skipped while `ORBIT_MODULES` is off and no available opt-in module owns an MCP-exposed tool, because the answer is the same.
- **Native tool.** `orbit_projects` (R0, `orbit:read`; `platform/mcp/native-tools.ts`) returns the grant's workspace and projects (name order) with each project's enabled modules, visible to the role and within the grant. Native tools are for workspace-level data that needs no project scope (D-M2-4); WP-M3 adds `orbit_profile`, `search` and `fetch`.
- **Audit and telemetry** (`platform/mcp/audit.ts`, awaited before the response, never failing the call). A call within a project writes `AuditEvent` `mcp.tool_call` (resource id = the gateway's request id; metadata: tool, client id, grant id, outcome code, duration, `argsHash`). A project-less call writes `McpGrantEvent` `mcp.call` (D-M2-3, no new table). `argsHash` is an unsalted SHA-256 of the key-sorted arguments; argument values, results and error messages are stored and logged nowhere. Calls the SDK refuses (unknown or unlisted tool, invalid arguments) are audited as `INVALID_PARAMS`. A client-supplied tool name is stored (audit metadata, call log, run task class, span name) only when it matches the registry name pattern and names a native or registered tool; anything else is stored as `<unknown>`. Each call with a project also records an `AgentRun` of kind `mcp` (agent name `mcp:<clientId>`, task class = tool, one `tool_call` span), except a refused call to an unknown tool, which gets its audit row only; project-less calls get no run (`AgentRun.projectId` is required). `McpGrant.lastUsedAt` is updated at most once a minute per grant.
- **Limits** (`platform/mcp/limits.ts`, in process, fixed one-minute window, D-M2-5). Per grant 120, per user 240, per client 600, and 30 per client IP for requests without a valid token. Every authenticated request counts, not only `tools/call` (a stateless client sends about two or three requests per interaction). The grant, user and client buckets are keyed from the verified claims (`grant:<sub>|<azp>|<orbit_workspace_id>`, the tuple the grant is looked up by, `user:<sub>`, `client:<azp>`) and charged before the principal is resolved, so a refused request runs no grant or membership query. All refusals are HTTP 429 with `Retry-After`, answered before the SDK (no tool-level `RATE_LIMITED`) and logged by bucket label only; they write no database rows. `resolvePrincipal` checks the granted projects' memberships at most four at a time (`MEMBERSHIP_CHECK_CONCURRENCY`), never as an unbounded fan-out. The client IP is the right-most `X-Forwarded-For` entry, honoured only from a trusted peer.
- **Decisions D-M2-1…7** (controller rulings, reported in the PR):
  1. The production `mcp` compose service and the Traefik `/mcp` route are WP-M5 (Q-22 placement unchanged).
  2. Token verification uses the library's `requireMcpAuth`; amended: it verifies against the JWKS over HTTP, not in process (Better Auth 1.7.10 has no in-process key path). An internal JWKS URL is a WP-M5 decision (`buildMcpServer({ jwksUrl })` is the seam).
  3. Project-less call logging reuses `McpGrantEvent` instead of a new `McpCallLog` table.
  4. Gateway-native tools live in `platform/mcp/native-tools.ts`; module tools come only through the adapter.
  5. Rate limits are in process, per gateway.
  6. Origin policy as above; amended: no CORS (browser MCP clients are out of scope for WP-M2).
  7. `legacy: "stateless"`, from the Task 0 findings.

  Amendments: a tool outside the principal's scopes is neither listed nor callable ("Tool not found"), with no 403 step-up challenge (stricter than `09` §6.4; re-consent works); all refusals are 429 before the SDK; every authenticated request counts toward the limits.
- **Task 0 findings** (details at the end of the plan; characterization tests in `mcp-sdk.characterization.test.ts`). `createMcpHandler` takes a factory called once per request; a tool handler's thrown error text reaches the client, so handlers must not throw; invalid tool arguments are an `isError` result, not -32602; the legacy leg of the SDK serves 2025-11-25 and older revisions without sessions; 2026-07-28 has `server/discover` instead of `initialize`.
- **Tests.**
  - `mcp-sdk.characterization.test.ts`: the SDK's behaviour.
  - `mcp-principal.integration.test.ts`: the permission matrix and claims without an active grant.
  - `mcp-gateway.integration.test.ts` (29 tests): transport, discovery, tokens (foreign `aud`/`iss`, revoked grant), `tools/list`, `tools/call`, the legacy revision, the process, the observer.
  - `mcp-gateway-audit.integration.test.ts` (32 tests): audit, call log, telemetry, `lastUsedAt`, argument values stored nowhere, client-supplied tool names (`<unknown>`, no run), rate limits (including: a 429 resolves no principal; the grant bucket is per grant), `subscriptions/listen`, shutdown.
  - `apps/api/src/platform/mcp/gateway-guard.test.ts`, `registry.test.ts`, `module-contributions.test.ts`, `config-compose-empty.test.ts`: flag guard, exposure rules, config.
  - Mapping to the roadmap acceptance: `docs/REQUIREMENTS_TRACEABILITY.md` ("Track M WP-M2 acceptance").

**Known limitations (accepted for WP-M2).**
- No module tool is exposed to MCP yet; the gateway lists `orbit_projects` and nothing else in production code. Only test fixtures expose tools (`task_digest`, `suggest_task`). (WP-M3 adds `search`, `fetch`, `orbit_profile`, `marketing_project_status` and `support_insights`; see "Track M WP-M3" above.)
- Browser MCP clients cannot read responses (no CORS). ChatGPT calls server-side without an `Origin`.
- A stateless client's `tools/list` polling consumes the call budget (every authenticated request counts).
- The `argsHash` is unsalted, so low-entropy arguments could be guessed from the hash by someone with read access to the audit table.
- A SDK-refused call is audited as one code, `INVALID_PARAMS`; other SDK refusals are not audited. A refused batch (WP-M3) is not audited either.
- Project-less calls have no `AgentRun`; they appear in `McpGrantEvent` only.
- JSON-RPC batches: the WP-M2 gateway let the SDK answer a batch containing `tools/call` as an unknown tool. Since WP-M3 the gateway refuses every batch with HTTP 400 and -32600 after the token check and the limits (see "Track M WP-M3" above).
- The DPoP-bound token path has no gateway-level test; the protected resource metadata omits `dpop_signing_alg_values_supported`.
- Per-call tool visibility is computed over all granted projects, and `resolvePrincipal` runs one membership query per granted project on each request (at most four at a time, and only after the request passed the rate limits).
- Other deferred review findings, none of which changes the security properties above:
  - the assistant's static byte estimate ignores `exposure.assistant === false` (inert today);
  - `parseAllowedOrigins` rejects a non-normalised origin with a generic message and accepts `http` origins for any host;
  - `exposure: { assistant: false, mcp: false }` is accepted silently;
  - the Origin policy also covers the metadata and health routes;
  - a `KnowledgeError` is always reported as not retryable;
  - a module role raise is not a case of the permission matrix.

**WP-M5 checklist (before `ORBIT_MCP_GATEWAY=true` and the WP-M1 pre-flip checklist below).**
- [x] The compose service `mcp` (same image, command `tsx apps/api/src/mcp-main.ts`, healthcheck on `/healthz`) and the two Protected Resource Metadata paths (Q-22, `https://orbit.eds-labs.io/mcp`, no subdomain). WP-M5 Task 1: the service runs in disabled mode while a flag is off, and the web origin forwards the PRM paths to it (D-M5-4), so no Traefik route outside `/mcp` is needed.
- [ ] The Coolify/Traefik route for `/mcp` on the `mcp` service. Open: approval A3 (runbook "Coolify setup").
- [x] Decide an internal JWKS URL config key, so verification does not hairpin through the public origin (`buildMcpServer({ jwksUrl })` is the seam; a JWKS outage answers 503 without detail). WP-M5 Task 1: `MCP_JWKS_URL`, compose default `http://api:4311/api/auth/jwks` for `mcp`.
- [ ] Redis-backed limits if more than one gateway runs (limits are per process today). Open: not needed for the single replica of A2–A8; a follow-up before a second replica.
- [ ] Verify peer trust and the right-most `X-Forwarded-For` behind Traefik, including docker-proxy published ports where the TCP peer looks like a private bridge IP (`isTrustedPeer` would then trust a forwarded header the proxy did not set). Prepared in WP-M5 Task 1 (the `mcp` service publishes no host port, asserted by `scripts/check-coolify-compose.mjs`) and Task 5 (runbook check). Open: the production check after approval A5.
- [ ] Tune the limits for shared client egress IPs (ChatGPT calls from a few addresses): 401 polling by many users fills one IP bucket of 30 per minute, and every authenticated request (also `tools/list`) counts toward the grant, user and client buckets. Partly WP-M5 Task 2: a token this process verified no longer counts against its address, and the address limiter has its own cap. Open: the numbers are Mario decision A9, checked with real traffic after A5/A6.
- [x] Keep the compose default for `MCP_PORT` (validated in the shared base config, so an invalid value stops the API and worker too; see "Flags and config"). WP-M5 Task 1: the `mcp` service pins `MCP_PORT: "4312"` (its expose, health check and `SERVICE_URL_MCP_4312` depend on it).
- [x] Key the unauthenticated limit by the IPv6 /64 prefix and cap the limiter map size (IPv6 address rotation evades the per-IP limit today; the map only drops expired windows). WP-M5 Task 2.
- [x] Verify before the IP limit: a request with a bad token is verified (JWKS work) before it is counted. WP-M5 Task 2: requests are counted before verification.
- [x] The adapter's pre-validation skips the SDK's `maxToolInputElements` and would throw on async schema refinements; align it or use the SDK's own check. WP-M5 Task 2.
- [x] A test with a DPoP-bound token, and advertise `dpop_signing_alg_values_supported` if DPoP is supported. WP-M5 Task 2.
- [ ] MCP Inspector conformance for both revisions (2026-07-28 and 2025-11-25), plus the ChatGPT developer-mode run (Q-21, Q-23). Prepared in WP-M5 Task 5 (local conformance of both revisions, `scripts/mcp-smoke.ts`). Open: approvals A7 (Inspector) and A6 (ChatGPT).
- [ ] Decide CORS for browser clients (today none). Open: Mario decision A9 (recommendation: none).
- [x] A forced-exit timeout in the shutdown path (a hung `app.close()` would block the exit). WP-M5 Task 2 (10 s).
- [ ] Salt or key the `argsHash` if audit read access is wider than needed. Open: Mario decision A9 (recommendation: not needed while audit access stays narrow).
- [ ] The independent security review (`09` §9), including the O-6 check that the scope is built through `projectMembership`. Prepared in WP-M5 Task 5 (`docs/SECURITY_REVIEW.md`, "MCP gateway prepared review"). Open: the independent review is not one of the approvals A1–A9; Mario decides whether it must come before A5.

**WP-M3 items (status after WP-M3; details in "Track M WP-M3" above).**
- Expose reviewed read tools with `outputSchema`s; filter results by `modelUse` and hard floors; render cards as Orbit links; add the native `search`, `fetch` and `orbit_profile`; add `orbit:propose` tools through ActionRequests. Delivered: `search`, `fetch`, `orbit_profile`, `marketing_project_status`, `support_insights` with the `modelUse` and eligibility filtering. Not delivered: cards as links (results carry a `url` instead) and the `orbit:propose` tools (WP-M4).
- Start the `mcp` `AgentRun` before `execute` and pass its id as `runId`. Delivered.
- Channel-aware budget keys `mcp:<grantId>:<date>` per `09` §6.3 instead of `chat:${runId}`. Superseded by D-M3-2: paid search uses per-call keys `mcp:<grantId>:<requestId>:<callId>[:<projectId>]`, not a daily key.
- ActionRequests from MCP carry `requestedBy: { kind: "mcp", clientId, grantId }`. Moved to WP-M4.
- Refuse MCP exposure of tools that need a conversation (the package and proposal tools key rows by `conversationId`; the adapter passes a synthetic `mcp:<requestId>`). Open for WP-M4: the two WP-M3 registry tools are read-only and do not key rows by conversation.
- Review per tool that its arguments are parsed twice (the SDK's schema check, then the adapter's `parameters.parse`). Delivered for the two WP-M3 tools (a note in each tool file).
- `09` §7 global concurrency per project (R-10) and tool-execution timeouts. The 25 s timeout is delivered (D-M3-11); concurrency is delivered in WP-M5 (Task 2).

**Final review fixes (2026-10-18).** Limits are charged from the verified claims before `resolvePrincipal` (a 429 costs no database read) and membership checks run at most four at a time; refused calls store a client-supplied tool name only when it is a known tool name (`<unknown>` otherwise, and no `AgentRun` for an unknown tool); MCP exposure requires an object output schema. Test counts and the full run are in the verification below.

**Verification (local).** Full suite on a fresh per-worktree test database deployed from this branch (`node scripts/test-db-for-worktree.ts`, which applies `202610180010`): `vitest run` with the local env file, 212 files, 2107 of 2107 tests passed (after the final review fixes, on the database refreshed after merging `main`). `tsc --noEmit` (root and `apps/web`), `next build --webpack`, `scripts/source-check.mjs` (0 known import violations, none new), `python3 scripts/check-secrets.py` and `scripts/check-coolify-compose.mjs` pass. Not done: MCP Inspector conformance, a ChatGPT developer-mode run, a load test and the independent security review (WP-M5).

**Rollback.** Do not run `mcp-main.ts`, or keep `ORBIT_MCP_GATEWAY=false` (the process then refuses to start); nothing in production depends on it. Reverting the PR removes the code and the SDK dependency. The migration only widens a check constraint: leave it in place on a revert (it is unused without `mcp` runs); narrowing it again would fail on any existing `mcp` run row.

## UI restructure, phase 1: grouped sidebar (2026-10-18, local; no flag)

Spec `docs/superpowers/specs/2026-10-18-orbit-ui-restructure-design.md`, plan `docs/superpowers/plans/2026-10-18-orbit-ui-restructure.md`. Phase 1 changes the navigation only; the home page, the module overviews, settings and the attention endpoint follow in later phases, each as its own PR. There is no feature flag; rollback is a revert and redeploy.
- The route contract gets `ViewDef.navGroup` (`top`, `project` or a module id), `WebModule.groupOrder` and `NavEntry.mobileRank`. `routeTable` rejects other groups (`WEB_ROUTES_INVALID`).
- `platform/shell/nav-groups.ts`: `buildNavGroups` (top, enabled modules by `groupOrder`, project; a module counts as enabled when the shell's `moduleShown` says so, so disabled modules and modules with access `none` are left out) and `mobileEntries` (first four by `mobileRank`).
- `platform/shell/sidebar-nav.tsx` replaces the flat list: group headers are buttons with `aria-expanded` and `aria-controls`, a collapsed group shows the sum of its badges. Approvals sit in the Marketing group; the Knowledge tabs (Sources, Facts, Conflicts, Import, Library) have their own entries.
- The collapsed groups are kept per browser in `localStorage` (`orbit.nav.collapsed`, `platform/shell/nav-collapse.ts`). All groups are open by default. Navigating to a page opens its collapsed group (ruling R6); the open page's group is not locked, so its header still collapses it.
- The bottom bar on mobile is capped at four entries plus More. With support off it is Home, Orbit Chat, Approvals and Content; with support on (uLiquid in production) it is Home, Orbit Chat, Tickets and Approvals, and Content leaves the bar. The drawer shows the grouped sidebar.
- **Tests:** unit tests for the navigation model, the collapse helpers and the sidebar; `navigation.spec.ts` covers the grouped order of every page, collapse that survives a reload, a collapsed group opening on navigation, and the 390 px bar and drawer.
- **Run locally:** the e2e suite needs `.runtime/e2e-user.json` (`scripts/seed-e2e.ts`) and the app on the configured base URL.

## Several mailboxes per project (2026-10-18, local; draft PR)

Mario decided on 2026-10-18 that a project connects several real mailboxes (support@, partnerships@, hello@, maybe admin@ of uliquid.vip) and that each support inbox answers from its own address. Branch `claude/multi-mailbox-462e85`, draft PR, not merged; no flag is switched. Guides: `docs/EMAIL_AND_NOTIFICATIONS.md`, `docs/SUPPORT.md`.
- **Risk:** high. A production migration with a backfill, and the routing of customer mail. Tenant isolation is kept by a same-project composite foreign key.
- **Platform (`platform/email`).**
  - One mailbox per address: `email-connect` adds a mailbox for a new address and updates a known address in place (same id, back to `configured` until "Check login").
  - The default mailbox (member notifications, mail that names none) is the verified mailbox connected first. Today's single-mailbox projects keep the row they used (the oldest verified).
  - `queueEmail` takes an optional `connectionId`; the job sends From that mailbox with its Message-ID domain, and `EMAIL_NOT_CONNECTED` when it is not a verified mailbox of the project.
  - `email-inbound` fetches every verified mailbox with its own `email_inbound_state` and its own first sync (the #164 backlog rule); one failing mailbox does not stop the others. A bounce marks only messages the receiving mailbox sent.
  - New owner action `email-disconnect`: removes a mailbox and its state; refused with `EMAIL_MAILBOX_IN_USE` while a module uses it (`emailInbound.mailboxUse`).
  - `GET /api/projects/:id/email` lists `mailboxes` (status, default, in-use count, receiving state); `connection` and `inbound` still show the default mailbox.
- **Support.**
  - Migration `202610180005_support_inbox_mailbox` (additive): `SupportInbox.emailConnectionId`, a composite foreign key to `Entity("projectId", id)`, and a partial unique index (one live inbox per mailbox). Its backfill binds each live e-mail inbox to the mailbox of its own address.
  - An e-mail inbox must be bound to a verified mailbox of the project; its address is the mailbox's (`INBOX_MAILBOX_INVALID`, `INBOX_ADDRESS_NOT_MAILBOX`, `INBOX_MAILBOX_TAKEN`).
  - Routing goes by the receiving mailbox, then by To/Cc among the inboxes bound to it. Unbound inboxes from before keep the old rule, only for the default mailbox and only while no inbox is bound to it.
  - Replies, acknowledgements and ticket mail go through the ticket inbox's mailbox. New route `GET /support/mailboxes` (settings permission) for the inbox form.
- **Web.** The connectors page lists the mailboxes (status, default, in use, last fetch) with add, update, check login and remove (disabled while in use). The inbox form picks its mailbox instead of typing an address. German and English copy.
- **Tests:**
  - `email-mailboxes.integration.test.ts`: add versus update, the default rule, a named mailbox's From/password/Message-ID, a foreign connection refused, two mailboxes fetched separately with their own first sync, bounces per mailbox, removal.
  - `support-mailboxes.integration.test.ts`: routing by the receiving mailbox despite a copied To, replies and acknowledgements from the bound address, refused claims, removal refused while in use, the legacy single-mailbox setup before and after the backfill, and no routing by a typed address on a new mailbox.
  - The RLS matrix covers a cross-project binding (foreign key) and the project delete with a bound inbox. The existing support tests bind their inboxes, and the access matrix and OpenAPI are updated (`openapi.json` was stale on main and is regenerated in full).
- **Rollout (after approval).**
  1. Merge; the deploy runs the migration. The existing inbox "Support" (support@uliquid.vip) is bound to its mailbox by the backfill. Without a backfill match it keeps working on the old rule.
  2. Check: `SELECT name, "emailAddress", "emailConnectionId" FROM "SupportInbox"` shows the binding, and new mail to support@ still opens tickets in "Support".
  3. Mario adds partnerships@ and hello@ under Connectors → E-mail mailboxes → Add mailbox, then runs "Check login" for each. Each new mailbox's first sync takes only its unread mail as backlog, without acknowledgements.
  4. Support settings → New inbox → pick the mailbox (e.g. "Partnerships" on partnerships@uliquid.vip).
- **Rollback.** Redeploy the previous main commit. The column, key and index stay unused. The old code routes by address and sends through the oldest verified mailbox, which is support@ as today. Added mailboxes are then neither fetched nor used, and their inboxes stop receiving. Dropping the column would need its own approved migration.

## Support tags like Chatwoot labels (2026-10-18, local)

Mario asked for this on 2026-10-18.
- **Tag list.** The support settings get `tags`: a key, a label and a colour from a fixed palette (gray, blue, green, yellow, orange, red, purple, pink), at most 50. Settings saved earlier get an empty list from the defaults.
- **On tickets.** Tickets take several tags. A newly added tag must be listed (`TAG_UNKNOWN`). A tag the list later dropped may stay. Renaming a tag keeps its key, so tickets keep it.
- **Filters and statistics.** `GET /tickets` and `GET /stats` filter by `tag`. Volume counts tickets `byTag`.
- **Web.**
  - The settings get a tag editor (label and colour; the key comes from the label when it is saved).
  - The ticket view toggles coloured tags and gets the category select it lacked.
  - The ticket list filters by category and tag and shows tag chips.
- **Release.** No migration, because `SupportTicket.tags` already exists. Rolling back is a redeploy.

## E-mail first sync takes unread mail only (2026-10-18; ORBIT_EMAIL on)

Mario asked for this on 2026-10-18 while connecting support@uliquid.vip, whose INBOX already held old mail.
- Before this change, the first sync fetched every INBOX message from UID 1, read or not. Support would also have acknowledged each one.
- The first sync, and the first after a UIDVALIDITY change, now takes only the unread mail up to the INBOX's highest UID at that moment. It takes it in batches of 25 and marks it `backlog`; afterwards, every new message is fetched.
- Support opens tickets for backlog mail but sends no acknowledgement.
- `MailboxReader` gains `scan()` (UIDVALIDITY, the highest UID, the unread UIDs) and `fetchUids()`.
- **Tests:** in `email.integration.test.ts`, the first sync takes only unread mail over two passes, then new read mail is fetched; a UIDVALIDITY change does the same. In `support-email.integration.test.ts`, backlog mail gets no acknowledgement.
- **Production:** in the uLiquid mailbox, nothing has been fetched yet (`FILES_NOT_CONFIGURED`), so its first sync uses the new rule once `ORBIT_FILES` is on.

## Support module release (2026-10-18; flag off)

Mario approved on 2026-10-18 the merge and deploy of the whole support stack: WP5.1–WP5.8 and the review fixes (#145, #154, #156–#162). It is released as one merge of #162 into main, so production deploys once. The stacked PRs are closed as merged through #162.
- Migrations `202610180001`–`202610180004` are additive. The support tables are new. The `File` table gets a `(projectId, id)` unique key, and the `SupportMessage` and `AgentRun` check constraints are widened.
- `ORBIT_SUPPORT` stays `false`, so the support routes, the public widget API, the jobs and the tools stay unavailable.
- Before the pilot, the open items of `plans/orbit-modularization/10-support-pilot-decisions.md` remain:
  - the legal checks;
  - the Desk-side embed and HMAC PR;
  - the pilot mailbox;
  - a separate approval to switch the flag on.
- **Rollback:** redeploy the previous main commit `fe6594f`. The new tables and constraints stay; they are unused while the flag is off.

## Support review fixes (2026-10-17, local; flags off)

Branch `claude/support-review-fixes`, stacked on WP5.8. A fresh review of WP5.2–WP5.8 found no critical issue and 12 important ones. All 12 are fixed, each with a test that failed first:
1. Claimed addresses are never mailed. Header and token threading need the ticket contact's own address.
2. Tickets of two contacts are not merged. Erasure also removes the contact's messages in other tickets.
3. Placeholders cover every form of the name and the e-mail local parts.
4. Triage screens before calling the model.
5. A job's paid call is keyed to the job and never repeated.
6. A daily support AI cap applies, and anonymous widget visitors get no AI.
7. Raw-mail retention keeps only dedupe fields, drops the history, and does not stall.
8. Erasure covers unlinked inbound mail and contact tombstones; the evidence query is scrubbed after a draft.
9. The delivery sync is ordered and bounded.
10. The widget key's origins follow the inbox, and the key is revoked with the widget.
11. An agent's draft request works after a handoff.
12. Last-seen is throttled and unversioned.

The minor findings are deferred and listed in the PR.

## Support privacy and operations: WP5.8 (2026-10-17, local; flag off)

Branch `claude/wp58-support-privacy`, stacked on WP5.7. Guides: `docs/SUPPORT.md` (Privacy and operations) and `docs/OPERATIONS.md` (Support runbook).

- **Export and erasure per contact** (owners). Erasure covers the rows, the files, the mailbox rows of sent and received mail with their raw files, the identities and the widget sessions.
- **Daily retention by the Q-12b settings** (closed tickets, AI drafts, sessions, orphan contacts, raw mail files).
- **Abuse caps** for widget conversations and messages, and for e-mail tickets per sender.
- **The canary test**: no text in audit, events, telemetry or notifications.
- **A runbook** for mail outage, widget abuse, the AI kill switch and privacy operations.
- **Tests.** `support-privacy.integration.test.ts`, 5 tests: export, erase, retention, canary, sender cap. Plus the widget conversation cap.
- **Blocks the pilot until done; now done.** The pilot (WP5.9) still needs the legal checks in the decision note.

## Support statistics: WP5.7 (2026-10-17, local; flag off)

Branch `claude/wp57-support-stats`, stacked on WP5.6. Guide: `docs/SUPPORT.md` (Statistics).

- **Aggregation.** `modules/support/stats.ts` computes on read over tickets, events, messages and reservations: volume, first-response and resolution medians and means, backlog ages, reopen rate, SLA attainment and breaches, AI use (drafts used, unchanged or edited, withheld, handoffs) and AI cost. It applies the filters for range, inbox, category and agent.
- **Routes.** `GET /stats` and `GET /stats/export` (CSV).
- **Web.** Support > Statistics.
- **Tests.**
  - `support-stats.integration.test.ts` checks a hand-computed fixture with 4 tickets, the filters and the CSV.
  - The web helper tests cover the range, durations and rates.

## Support AI: WP5.6 (2026-10-17, local; flags off)

Branch `claude/wp56-support-ai`, stacked on WP5.5. Guide: `docs/SUPPORT.md` (Support AI). Decisions: Q-12a option B (OpenAI with safeguards) and Q-17 (drafts only).

- **Task classes.** `support_triage` and `support_draft`, in the routing and the routing settings.
- **Run kind.** `support`, from migration `202610180004_support_ai`, which widens a check constraint.
- **`modules/support/ai.ts`.**
  - Personal-data placeholders, and a paid call with reservation, settlement and telemetry that is never retried after a transmit.
  - Triage, and drafts grounded in `support`-audience evidence with citation and evidence checks.
  - The handoff state, the jobs, `queueSupportAi` on new tickets and customer messages, the cost per ticket, and an agent-requested draft.
- **Hard rules.** `modules/support/hard-rules.ts`, with the offline eval `evals/support/hard-rules-v1.json` (20 customer and 7 draft cases).
- **Assistant.** The tool `support_insights` (counts only).
- **Web.** AI draft cards with "Use draft", an "AI draft" button and the AI cost on the ticket.
- **Tests:**
  - `support-ai.integration.test.ts`, 7 tests, with a mocked model and retrieval, mutation-checked for placeholders;
  - the eval (3 tests);
  - the render test.
- **Paid eval.** Approved by Mario on 2026-10-17, capped at 3 USD. `pnpm eval:support` (`evals/support/live.eval.ts`) ran once on commit `15eacc3`, with real model calls only and synthetic evidence. Result: **FAIL** (`docs/evidence/support-ai-eval-2026-10-17.json`), cost **$0.0227**.
  - Triage: category 12/12, language 12/12, sensitive recall 4/4.
  - Drafts: 6/6 answered with citations; 0 forbidden phrases; 0 errors.
  - Handoff on unanswerable questions: 1/2, which missed the pre-registered rule. D04 ("Solana deposits?") produced a draft that cites the supported-networks fact instead of handing off. The case note allows a draft that says Solana is not listed, but the pass rule demanded a handoff. The rule was not changed afterwards.
  - Run 2 on commit `ed6096b`, after the review fixes and a sharpened instruction (never answer from what the evidence does not name; hand off). Result: **FAIL** (`docs/evidence/support-ai-eval-2026-10-17-run2.json`), cost **$0.0221**. The total spent so far is $0.0448.
    - Handoff: 2/2, so D04 is fixed. Drafts: 6/6 with citations; 0 forbidden phrases; 0 errors; sensitive recall 4/4.
    - Triage category and language: 10/12. The misses are T09 (`trading`) and T11 (`billing`). Review fix 4 hands both off before the model is called, so they have no model category or language. This was checked locally with `screenCustomerText`. The eval's scoring predates fix 4. The rule was again not changed afterwards.

## Support notifications and automations: WP5.5 (2026-10-17, local; flags off)

Branch `claude/wp55-support-automations`, stacked on WP5.4. Guide: `docs/SUPPORT.md` (Notifications and automations).

- **Notifications.** Seven member notification kinds (WP4.7). Their titles carry no text; e-mail is on by default only for assigned, breached and handoff.
- **Automations.**
  - Auto-assign (fixed, round robin).
  - A scheduler contribution for SLA at risk and breach (once per clock) and auto-close, with `nextDueAt`.
  - The hooks in ticket creation, customer replies, assignment, mentions and handoff.
- **Per-inbox switches.** `rules` on the inbox, from migration `202610180003_support_inbox_rules` (additive), with checkboxes in the inbox form.
- **Tests.** `support-automations.integration.test.ts`, 7 tests, with the sweep run at given times. They cover recipients, auto-assign, mentions, replies, SLA once each, auto-close with its switch, the inbox rules, a muted kind, and the sweep while support is off.

## Support livechat widget: WP5.4 (2026-10-17, local; flags off)

Branch `claude/wp54-support-widget`, stacked on WP5.3. Guides: `docs/SUPPORT.md` (Livechat widget) and `docs/SUPPORT_WIDGET.md` (app teams, Desk pilot checklist for Q-20).

- **Public API.** Identify (anonymous or HMAC-verified), conversations, messages, handoff and a stream with resume. Visitors see only their own conversations.
- **Widget.** `apps/web/public/widget/v1.js`: framework-free, Shadow DOM, DE/EN, keyboard, stream with a polling fallback, silent on failure. 5.6 KB gzip.
- **Delivery.**
  - A reply is `sent` in the widget while the visitor is online, else mailed through WP5.3.
  - Mail threading now also finds widget messages, and the subject token also accepts the claimed address.
- **Platform.**
  - `PublicRoute.stream`, with `serveEventStream` headers.
  - The web proxy forwards `Authorization` under `/api/public/`. This fixes WP4.2b behind the proxy.
- **Web.** An owner "Widget embed" button with a snippet (`embedSnippet`, JSON-escaped).
- **Tests:**
  - `support-widget.integration.test.ts`, 6 tests: visibility, HMAC, notes never shown, handoff, stream with CORS and resume, identity required, foreign origin, off;
  - widget script tests, 5;
  - the snippet test;
  - the proxy test;
  - the access matrix.
- **Not run:** `apps/web/tests/support-widget.spec.ts`, the cross-origin embed and agent reply plus H05. It needs a support-enabled stack (`E2E_SUPPORT=1`).
- **Not in the MVP:** widget attachments, because the public API takes JSON only.

## Support e-mail channel: WP5.3 (2026-10-17, local; flags off)

Branch `claude/wp53-support-email`, stacked on WP5.2. Guide: `docs/SUPPORT.md` (E-mail channel).

- **Inbound.** A `support_email_inbound` job on the WP4.7 mailbox:
  - routing, threading by headers or by subject token (only from the ticket's contact), and reopening;
  - attachments from the raw MIME;
  - dedupe, loop protection and capped acknowledgements.
- **Outbound.** `deliverMessage` queues replies through `queueEmail`, and the periodic `support-email-delivery` maps the outcome. Migration `202610180002_support_bounced` widens one check constraint.
- **Tests.** `support-email.integration.test.ts`, 9 tests, with IMAP and SMTP stubs and an object store double.
- **Production.** Receiving needs `ORBIT_EMAIL`, `ORBIT_FILES` and the mailbox, plus `ORBIT_SUPPORT` and the module. Each is a separate approval.

## Support agent workspace: WP5.2 (2026-10-17, local; flag off)

Branch `claude/wp52-support-workspace`, stacked on WP5.1. Plan: `docs/superpowers/plans/2026-10-17-phase5-support-mvp.md`. Guide: `docs/SUPPORT.md` (Agent workspace).

- **API.**
  - Ticket lists with views, filters, search and a cursor; the timeline.
  - Replies (pending until the channels deliver them) and internal notes.
  - Field changes with events, and SLA recomputed on a priority change.
  - Ticket and contact merges, agents and the summary.
  - Attachments, inbound ones included, must be live support files of the project.
- **Web.**
  - The `support` module: inbox, ticket view, composer, contacts, settings tab and home tile.
  - New: `WebModule.optIn` and `moduleShown`. A module the loaded states do not list is hidden, and opt-in modules stay hidden until the states load. Before, such a module counted as enabled.
- **Tests:**
  - `support-workspace.integration.test.ts`, 8 tests;
  - the web helper and render tests, 6 tests (mutation-checked);
  - shell visibility and navigation;
  - the access matrix (12 new closed routes).
- **Not run:** the Playwright support flow. It comes with WP5.4, the first public channel that creates tickets.

## Support module skeleton: WP5.1 (2026-10-17, local; flag off)

Branch `claude/phase-5-support-mvp-pilot-201bc2`, the first work package of Phase 5. Plan: `docs/superpowers/plans/2026-10-17-wp51-support-skeleton.md`. The decision note is `plans/orbit-modularization/10-support-pilot-decisions.md`.

Mario decided on 2026-10-17:
- Q-12a option B: OpenAI with mandatory safeguards for support;
- Q-12b: 24-month retention;
- Q-13: the uLiquid project with module roles;
- the pilot starts with the mailbox and the Desk widget.

The operating guide is `docs/SUPPORT.md`.

- **Module.** `modules/support`:
  - the manifest, which is off by default;
  - seven permissions, `support.settings.manage` owner-only;
  - the settings schema with the Q-12b defaults.
- **Opt-in twice.**
  - `ORBIT_SUPPORT` (default `false`) must be on. New: `ModuleContributions.available`. While a module is unavailable, it is left out of the module list, enabling and module roles, and `ownerEnabled` refuses its contributions.
  - Modules that are off by default count only where an owner enabled them, even while `ORBIT_MODULES` is off (`enabledModules`).
  - The project needs an explicit enabled `ProjectModule` row.
- **Data.** Migration `202610180001_support_core` adds eight tables, including a per-project ticket counter:
  - FORCE RLS and `orbit_app` grants;
  - same-project composite foreign keys, plus a new unique key on `File` (`projectId`, `id`);
  - a full-text trigger on messages.

  It is additive.
- **API.** Settings (`platform/modules/settings.ts`, generic, versioned, audited without values) and inbox management. The widget secret is encrypted, shown once and never audited.
- **Domain.** `createTicket`:
  - numbers from the per-project counter, never reused;
  - contacts by identity or e-mail; a verified user id joins a contact by e-mail only when the e-mail is verified too;
  - idempotent per channel message;
  - SLA due times from the settings;
  - attachments only from the same project's files.

  The `SupportChannelAdapter` contract consists of types only.
- **Tests:**
  - `support-inboxes.integration.test.ts`, 8 tests: the gate states, the secret shown once and dropped with the widget channel, validation, versions, settings (older saved settings filled with defaults) and roles;
  - `support-tickets.integration.test.ts`, 10 tests: parallel numbering, no reuse after deletion, contacts, verified-only e-mail binding, idempotency, SLA, the gate, the opt-in enabled set, attachments, and no text in audit or event rows;
  - `settings.test.ts`;
  - the RLS matrix: eight tables seeded, a cross-project insert, a foreign key across projects refused, and a project deleted with its support rows;
  - the access matrix: seven new routes, all closed;
  - the module activation and roles tests, while support is unavailable.
- **Production.**
  - Merging brings the migration, which needs approval. `ORBIT_SUPPORT` stays `false`.
  - Enabling it belongs to the WP5.9 pilot, after WP5.2–WP5.8 and the legal checks in the decision note.

## Platform files in the database: WP4.6 backend B (2026-10-17, local; flag off)

Branch `claude/files-database-backend`. Mario chose on 2026-10-17 to keep files, including raw inbound e-mail, on the server instead of in an R2 bucket for the pilot, inside the database.

- **Data.** Migration `202610170010_file_blob` (additive) adds `FileBlob(key, workspaceId, projectId, data)`:
  - FORCE RLS project policy and `orbit_app` grants;
  - a check constraint ties the key to its project;
  - the content is deleted with the project.
- **Backend.** `platform/files/db-store.ts` implements the same `ObjectStore` interface as the S3 client; it refuses another project's key. `FILES_BACKEND=database` is the default, and `s3` keeps the bucket path.
- **Configuration.** The database backend needs only `FILES_ENCRYPTION_KEY`; Compose fills it from Coolify's generated `SERVICE_HEX_64_FILESKEY`. So switching files on needs no manual secret, only the flag after the review.
- **Tests.**
  - `files.integration.test.ts` runs the S3 path explicitly (`FILES_BACKEND=s3`) and adds the database backend: encrypted at rest, round trip, isolation, deletion, project cascade. A mutation check confirmed it: without the cascade, the test fails.
  - The RLS matrix seeds and isolates `FileBlob`.
  - The compose check pins the generated key.
- **Production.** Merging brings the migration (approval). Coolify generates the key on that deploy. `ORBIT_FILES` stays `false` until the WP4.6 security review is done.
- **Security review (2026-10-17).** Section 7 of `docs/SECURITY_REVIEW.md`:
  - D-1: a project quota, `FILES_PROJECT_QUOTA_BYTES` (default 100 MB), bounds the database and the backup, whose work space is a 512 MB tmpfs;
  - D-2: the restore runbook requires a copy of `FILES_ENCRYPTION_KEY`.
  - Mario must copy the generated key into the password manager after the first deploy.

## Track M WP-M1: OAuth authorization server, consent and grants (2026-10-17, local)

Branch `claude/track-m-mcp-gateway-phase-4-657900`. Plan: `docs/superpowers/plans/2026-10-17-track-m-wp-m1-oauth.md` (decisions D1–D7 approved by Mario on 2026-10-17; Task 0 findings are at its end). Risk: high (new authentication surface). Environment: local only so far. There is no MCP endpoint yet (WP-M2).

- **Merging is a production change.** A merge to `main` auto-deploys, so it applies to production regardless of the flag: the additive migration `202610170009_mcp_oauth` (ten new tables, one partial unique index, `orbit_auth` grants from `db-deploy`) and the Better Auth patch upgrade 1.7.5 → 1.7.10 (with `better-call` 1.4.2 and `@better-auth/utils` 0.5.0). AGENTS.md treats both as needing explicit approval (production migration, dependency change): the merge itself needs Mario's explicit approval. The flag flip, the Traefik and route decisions and the ChatGPT run remain WP-M5.
- **Post-deploy smoke test (after the merge, flag off).** Sign in; `GET /api/auth/get-session` returns the session; a request after the renewal threshold sets a renewed (sliding) session cookie; sign out; Settings loads and the Connected apps tab is hidden; `GET /api/health/ready` is ok.
- **Flags (all default off).**
  - `ORBIT_MCP_OAUTH=false`: no OAuth plugin, route or table access is registered; session login and the `/api/auth/*` responses are unchanged, with these exceptions: the Better Auth dependency upgrade above applies anyway; `disabledPaths: ["/token"]` is set unconditionally (no effect, `/api/auth/token` is only registered by the `jwt()` plugin); the web proxy always sends the proxy-only `x-orbit-sec-fetch-mode` header, which the API strips; the `/connect` web pages exist and render a generic failure; Settings probes `GET /api/mcp-grants` (404) to decide whether to show Connected apps.
  - `ORBIT_MCP_DCR=false`: dynamic client registration stays closed; when on, Better Auth limits registration to 5 per minute per IP.
  - `MCP_RESOURCE` (blank): token audience and resource, default `${APP_ORIGIN}/mcp`; must be https (loopback http only) without query, fragment or credentials. Every configured resource needs `allowedScopes` (Prisma list `null` caveat).
  - `ORBIT_MCP_CIMD_HOSTS=chatgpt.com`: hosts (exact or subdomain) whose client metadata documents Orbit may fetch.
  - All four pass through `docker-compose.yml` (api and worker share the anchor); `scripts/check-coolify-compose.mjs` pins the defaults and the follow-through.
- **Endpoints (flag on).** Issuer `${APP_ORIGIN}/api/auth` (D2); `/api/auth/oauth2/*` (authorize, token, userinfo, consent, continue, revoke, introspect; register only with DCR); `/api/auth/jwks`; metadata at `/.well-known/oauth-authorization-server/api/auth` and `/api/auth/.well-known/openid-configuration`. `/api/auth/token` stays disabled and sign-in responses carry no `set-auth-jwt` header. Machine endpoints (token, revoke, introspect, and register only with DCR on) skip the browser Origin check and accept form bodies; authorize, consent, continue and userinfo are not exempt. Ingress is the existing web proxy plus a Next route for the root `/.well-known/*` paths (D3); the proxy forwards `Authorization` only for `/api/auth/oauth2/*` and sends the browser's `Sec-Fetch-Mode` as `x-orbit-sec-fetch-mode` so authorize answers 302 instead of JSON; the API strips that header with the flag off.
- **Orbit routes (flag on, else 404).** `GET /api/mcp-connect/request`, `POST /api/mcp-connect/selection`, `POST /api/mcp-connect/consent`, `GET /api/mcp-grants`, `GET /api/workspaces/:id/mcp-grants`, `DELETE /api/mcp-grants/:id`.
- **Web.** `/connect` (workspace, project and scope selection with consent), `/connect/login` (login that continues the authorization; plain sign-in is unchanged), `/connect/error`, and Settings → Connected apps (own grants, owner section for the workspace).
- **Data.** Migration `202610170009_mcp_oauth` (additive): the ten auth tables `jwks`, `oauthClient`, `oauthAccessToken`, `oauthRefreshToken`, `oauthConsent`, `oauthClientAssertion`, `oauthResource`, `oauthClientResource`, `McpGrant`, `McpGrantEvent`. They belong to `orbit_auth` (listed in `scripts/db-deploy.ts` `authTables`, owner entries in the module registry); `orbit_app` has no access.
- **Dependencies (D1).** `better-auth` 1.7.5 → 1.7.10; new `@better-auth/mcp`, `@better-auth/oauth-provider`, `@better-auth/cimd`, all exactly 1.7.10. Transitive: `better-call`, `@better-auth/core` and the adapters.
- **Decisions.** D2 issuer path as above; D3 ingress through the web proxy, the Traefik route is decided with `/mcp` in WP-M2; D4 scopes `openid email profile offline_access orbit:read orbit:propose` (no `orbit:write`); D5 CIMD host allowlist; D6 DCR off; D7 `email_verified` is `false` (Orbit has no e-mail verification).
- **Tokens.** Authorization code with PKCE S256 only plus `refresh_token`. Access token: JWT, 600 s, `aud` = `[MCP_RESOURCE, <userinfo endpoint>]` (WP-M2 checks that it includes `MCP_RESOURCE`), claim `orbit_workspace_id` from the consent reference. Refresh token: opaque, hashed, rotated, 30 s reuse window; a replay revokes the user's tokens of that client (stricter than per grant) and is audited as `token.refresh_replay`. Client authentication: `none` and `private_key_jwt`.
- **Security mechanisms.**
  - The workspace is Better Auth's consent reference, so consent, tokens and refresh families are per (user, client, workspace) (fixed upstream in 1.7.10, #11801).
  - One partial unique index allows a single active grant per (user, client, workspace); a selection replaces the active one and copies its scopes.
  - A code is issued only for an active grant (pending selections never yield one; refused redirects withhold the code; consent with claims is refused). This is not fail-closed without exception: consuming a selection is a read-then-update without a row lock (same-user concurrent replace window), and an abandoned selection can be reused once by the same client and session within 600 s (see limitations).
  - `resource` is required on authorize and must equal `MCP_RESOURCE` (400 `invalid_target`); the signed query is checked for expiry (`OAUTH_REQUEST_EXPIRED`) and tampering.
  - A refresh needs an active grant and `refreshAllowed` (no revocation of the same grant lineage at or after the token's creation, except replaced or superseded).
  - Revocation (user, owner, deny, client change) deletes the grant's outstanding authorization codes, consent and refresh tokens in one transaction and writes a `McpGrantEvent`.
  - CIMD: host allowlist and URL policy (https, no credentials, fragment, loopback or IP literal) run before any fetch; the bundled `@better-auth/cimd/node` transport resolves once, rejects special-use addresses, pins the address and allows no redirects, 5 s and 5 KB; secret or symmetric auth methods are refused.
  - A change of redirect URIs or JWKS in a client document revokes that client's grants and pending selections (`client.refreshed`).
  - The gateway lookup `activeGrantForToken` re-checks the current membership on every call.

**Verification (local).**
- Full suite (`vitest run` with the local env file) after merging `main` (WP4.1–WP4.5): 172 files, 1552 of 1553 tests passed. The one failure, `rls-matrix` "classifies every table", came from a `PublicClientKey` table that another worktree's unmerged migration had left in the shared local test database; on a fresh isolated local database deployed from this branch, `rls-matrix` and `access-matrix` pass (2 files, 14 tests). `tsc --noEmit` (root and `apps/web`), `next build --webpack`, `scripts/source-check.mjs`, `python3 scripts/check-secrets.py` and `scripts/check-coolify-compose.mjs` pass.
- The local Docker VM had been reset, so the local databases were recreated with the isolated local setup steps (init-db, then db-deploy on the dev and test databases) before the full run.
- New test files: `mcp-oauth-{config.unit,schema.integration,http.integration,flow.integration,revoke.integration,cimd.integration,browser-redirect.integration,hooks.characterization.integration}`, plus web tests for the proxy, `/.well-known` route, routes table, `connect-view` and `connected-apps`. The access matrix and RLS matrix include the new surface and tables.
- Mapping to the acceptance criteria: `docs/REQUIREMENTS_TRACEABILITY.md` ("Track M WP-M1 acceptance").
- Not done: a live ChatGPT developer-mode run, MCP conformance and the independent security review (WP-M5).

**Security review notes (WP-M1, checklist `09` §9).**

| §9 item | Status | Evidence |
|---|---|---|
| Token audience binding | partly: issuing side met; verification and the REST API refusal come with WP-M2 | `mcp-oauth-flow` (full flow: `aud` includes `MCP_RESOURCE`, missing or other `resource` is `invalid_target`); WP-M2 must verify `aud` inclusion on every call |
| PKCE required, exact redirect, `iss`, no skipped consent | met | `mcp-oauth-http` (S256 only, `iss` parameter advertised), `mcp-oauth-flow` (wrong verifier, unregistered redirect, new client always reaches consent) |
| CIMD fetch is SSRF-safe | partly | `mcp-oauth-cimd` (host and URL policy before fetch, size limit, no secret methods), `mcp-oauth-config` (production uses the bundled pinned transport). The address pinning itself is the library's and has no Orbit-side test |
| Refresh rotation with reuse detection, immediate revocation | met | `mcp-oauth-flow` (rotation, replay after 30 s), `mcp-oauth-revoke` (revoked grant fails on the next call, revocation beats the reuse window), `mcp-oauth-cimd` (refresh needs an active grant, codes die with the grant) |
| Membership and module activation re-checked, intersection never exceeds UI rights | partly: membership met, the rest WP-M2 | `mcp-oauth-revoke` (`activeGrantForToken` accepts only an active grant of a current member); token scopes are not yet intersected with grant scopes |
| Results respect `modelUse`, hard floors, ActionRequests | WP-M2 and later | no tool surface in WP-M1 |
| Rate limits, quotas, kill switch | partly | `mcp-oauth-http` (token endpoint limited per client IP), `mcp-oauth-cimd` (DCR 5 per minute); the flag is the kill switch; per-grant gateway limits come with WP-M2 |
| Dependency pinning past known advisories | met | exact 1.7.10 pins; advisory query on 2026-10-17 (plan D1) |
| MCP conformance and ChatGPT end-to-end test | WP-M5 | not run |

**Known limitations and follow-ups.**
- `email_verified` is `false` (D7): ChatGPT Enterprise domain restrictions would fail.
- A member removed from a workspace keeps an active grant row; `activeGrantForToken` denies them, but grants should be revoked on member removal (WP-M2 or a removal hook).
- Two millisecond windows remain between code or refresh rotation and a concurrent revocation; a global `/oauth2/token` after-hook that deletes tokens minted for a non-active grant closes them.
- Downgrading a client from `private_key_jwt` to `none` does not revoke grants; needs a decision.
- A changed client document is noticed only after the metadata revalidation interval (default 60 min). A failed revocation on a client change is logged at error level and marked `revocationFailed`; there is no persisted retry.
- Discovery metadata is sent with `Cache-Control: no-store` (WP-M2 may want caching).
- Replacing a grant copies the old scopes even when the new request asks for fewer: WP-M2 must intersect token scopes with grant scopes, check that `aud` includes `MCP_RESOURCE`, and call `activeGrantForToken`.
- Smaller review findings, accepted for WP-M1:
  - The selection is not bound to the signed OAuth query; it is looked up only by session and client.
  - An abandoned selection can be reused once by the same client and session within 600 s.
  - With the flag on, form bodies are accepted on every permitted `/api/auth` endpoint, including sign-in (the Origin check still applies).
  - After a re-grant within 1 s of a revocation, older refresh tokens are refused (`createdAt` has second precision); the user may need to re-authorize.
  - `consumeSelection` is a read-then-update without a row lock: there is a same-user concurrent-replace window.
  - A selection can replace an active grant before `/oauth2/continue` has validated the client.
  - Browsers that send no `Sec-Fetch-Mode` still get the JSON answer instead of a 302 on authorize.
  - The owner section in Connected apps is gated on the project role, not the workspace role (the API enforces workspace owner).
- `docs/evidence/source-manifest.json` is stale for `docker-compose.yml` (and has been since the initial commits); regenerate it with `node scripts/source-manifest.mjs` at the next evidence refresh.

**WP-M5 pre-flip checklist (before `ORBIT_MCP_OAUTH=true` in production).**
- [x] Normalize `MCP_RESOURCE` (trailing slash, host case) at config load and in the `resource` comparison. WP-M5 Task 3.
- [x] Add a `CHECK` constraint on `McpGrant.status` (allowed values only). WP-M5 Task 3 (migration `202610190001_mcp_grant_constraints`; applied in production with approval A2).
- [x] Bind the pending selection to the signed OAuth query, not only to session and client. WP-M5 Task 3 (a hash of the stable authorization parameters, stored in the new `McpGrant.requestHash`).
- [x] Characterization test for the provider's sign-in continuation: the after-hook re-run after `/connect/login`. WP-M5 Task 3.
- [x] A `/oauth2/token` after-hook that deletes tokens minted for a non-active grant (closes the code-consume and refresh-rotation millisecond windows). WP-M5 Task 3 (narrows them: the check waits on an uncommitted revocation).
- [x] Decide on a `token_endpoint_auth_method` downgrade (`private_key_jwt` → `none`); recommended: revoke the client's grants. WP-M5 Task 3: any change of the method revokes.
- [x] Tests for deny after a replacement and for `GRANT_CONFLICT`. WP-M5 Task 3.
- [ ] Review the per-IP limits against hosted clients (ChatGPT egress IPs share addresses). Partly WP-M5 Task 2 (verified tokens no longer count per address). Open: Mario decision A9 on the numbers and the production check after A5.
- [x] Cleanup of abandoned pending selections. WP-M5 Task 3 (expired pending rows of the user, at most 100 per new selection).
- [x] RFC 7009 client revocation vs grant status: decide whether a client's token revocation changes the grant (WP-M2 decision). WP-M5 Task 3: it keeps the grant (decided and tested).
- [x] Index on `McpGrant.sessionId`. WP-M5 Task 3 (same migration).

**WP-M2 entry criteria.**
- Split `grants.ts` and `plugins.ts` (selection, revocation, client events, queries, hooks) before adding the gateway.
- Intersect token scopes with the grant's scopes.
- Check that `aud` includes `MCP_RESOURCE` and call `activeGrantForToken` on every MCP call.
- Consider WP4.5 module roles (`ORBIT_MODULE_ROLES`) in the grant intersection, so a module role `none` or `viewer` also narrows what a grant allows.

**Rollback.** Local and preview: `ORBIT_MCP_OAUTH=false`. Production after the merge (flag still off): the flag needs no change; if the smoke test fails, redeploy the previous `main` commit, which reverts the Better Auth upgrade. The migration is additive and its tables stay (unused with the flag off); dropping them is not part of a rollback. Production after the WP-M5 flip: the flag off disables every OAuth route and the consent UI; issued access tokens expire within 10 minutes and are useless without the gateway.
## Fewer avoidable assignment rejects: R84–R87 (2026-10-17, local)

Branch `claude/amazing-hawking-253a3e`. In the uLiquid runs of 2026-10-16 (63f76b22) and 2026-10-17 (f610945b) only one of four drafts was approved; the other three failed for content-consistency gaps, not because of the Phase 3 refactor. Rulings R84–R87 in `docs/superpowers/plans/2026-10-09-orbit-agents-rulings.md`.

- **Facts against guardrails (R84).** `listUsableFacts` leaves out a fact whose value names what a profile ban forbids ("No webhook promotion") or has prohibited wording, so strategy and copywriter never see it (`policy/fact-guardrails.ts`).
- **Fact value mismatch is revised once (R85).** A draft whose only problem is `FACT_VALUE_MISMATCH` gets one deterministic revision naming the failing claims with fact key and value (`factMismatchInstruction`); a second mismatch rejects (R26).
- **Banner button is the mission CTA (R86).** Orbit sets the button to the mission CTA when the draft is saved, or leaves the button out when it does not fit; the creative renderer supports a banner without button.
- **No text addressed to the reviewer (R87).** The draft instructions ask for a finished post; the review adds `DRAFT_INSTRUCTION_TEXT` for notes, bracketed directions and elisions and revises such a draft once.

**Verification (local).**
- Failing tests first, then green: `fact-guardrails`, `draft-text`, `fact-claims` (instruction), `banner`, `creative`, `packages/ai` requests, and the integration suites `specialist-strategy` (no forbidden fact offered, brief dropped), `agent-review` (mismatch revised once, still mismatched rejected, reviewer note revised) and `assignment-banners` (button set to the CTA in draft, composed banner and review input).
- Full vitest suite, `tsc --noEmit` and `node scripts/source-check.mjs` green.

**Operations.** No schema migration or data change. The draft and review behaviour changes with the next run after a deploy; existing drafts keep their stored banner. Production deploy needs Mario's approval.

**Rollback.** Revert the merge commit and redeploy.

## Real-time fan-out: WP4.3 Part B (2026-10-17, local; flag off)

Branch `claude/hungry-neumann-4b8c03`. Mario deferred Part B until Support starts, and decided against `scopedRead()` on 2026-10-17. The operating guide is `docs/REALTIME_FANOUT.md`.

- **Flag.** `ORBIT_REALTIME`, default `false`, in config, Compose (API and worker) and `.env.example`. While it is off, nothing is published and the chat stream polls as before.
- **Fan-out.** `platform/realtime/fanout.ts`:
  - `publishChange` runs after commit, is fire-and-forget and carries the cursor only, no content.
  - `RealtimeHub` keeps one subscriber connection per process, with channels refcounted per project and stream, and its own resubscribe after an outage.
- **SSE.** `platform/realtime/sse.ts`: `serveEventStream`.
  - It subscribes, then replays from the database after `Last-Event-ID`, and replays again on each wake-up.
  - It ends after 39 s with `retry: 1000`, and polls every 5 s while Redis is down.
- **`afterCommit(tx, fn)`** in `packages/db`. `scoped()` runs these hooks after the commit and never after a rollback. The pause stop of a chat run publishes through it.
- **Orbit Chat.**
  - With the flag on, the run stream uses `serveEventStream`.
  - The runner, cancel and the pause stop publish after each committed run write.
  - The worker passes the scope to `onBlockedByPause`.
- **Web proxy.** It forwards `Last-Event-ID`, which it dropped before, so a reconnect resumes instead of starting over.
- **Tests.**
  - `realtime.integration.test.ts`: concurrency, order, repeated cuts with resume, Redis unreachable, Redis cut and recovered, flag off.
  - `chat-realtime.integration.test.ts`: 10 streams on one run, no transaction while idle, resume, pause, another member's run, flag off, `afterCommit`.
  - Proxy header test.
  - Local p95: fan-out 4–7 ms, chat SSE 18–30 ms, each test under 1 s. A mutation check confirmed both suites.
- **Production.** Merging changes nothing while the flag is off. The flag, and its first use for the chat, are separate approvals by Mario. The production-host lock measurement remains as planned in the Part A report.

## Source audiences: WP3.5 (2026-10-17, local)

Branch `claude/dazzling-tesla-875f58`. Mario decided on 2026-10-17 (Q-13) that support runs inside the uLiquid project next to marketing; support AI drafts (WP5.6) may only draw on sources whose audience includes support. Roadmap: `plans/orbit-modularization/07-roadmap.md` §WP3.5. Contract: `docs/KNOWLEDGE_ARCHITECTURE.md` (Retrieval and facts).

- **Attribute.** `SourceData.audiences` is optional. Absent or `["all"]` means every module, so every existing source keeps its results. The API (`schemas.sourceAudiences`) accepts `all`, `marketing` and `support`; `all` cannot be combined.
- **Consumer.** `RetrieveInput.consumer` names the retrieving module. `servesConsumer` decides; the same predicate filters facts, excluded sources (`audience_excluded`) and both SQL branches (`index.ts`, `eligible`). A caller without a consumer gets open sources only (fail closed).
  - Marketing names `marketing` in mission retrieval, generation and the specialists' `knowledge_search`.
  - The platform assistant's `knowledge_search` names no module (open sources only).
  - The knowledge `retrieve` action takes an optional `consumer` for previews.
- **Evidence.** It records `consumer` only when named, so evidence and retrieval-run hashes of shared-only retrieval are unchanged. `validateEvidence` adds `source_audience_changed`.
- **Changing audiences.** `setSourceAudiences`, owner action `source-audiences`.
  - It keeps the source generation, so documents, chunks, index generations and evaluations stay valid.
  - Narrowing invalidates the evidence and dependent records built on the source (reason `source_audience_changed`); widening invalidates nothing.
  - `["all"]` removes the attribute again.
- **Manifest check.** The index manifest (`indexes.ts`, `manifest`) is chunk id, version id, source id, source generation and chunk hash, filtered by status, model use, authority and generation. Audiences are not in it, and the evaluation SQL is unchanged. The live uLiquid index (generation 5, eval set `uliquid-website-2026-10-12.v1`) keeps its manifest hash, and its sources have no audiences.
- **Web.** The source editor has an audience select (`all` sends nothing). The source inspector shows the audience and an owner "Change audience" dialog.
- **Tests:**
  - `algorithms.test.ts`: the `servesConsumer` rule.
  - `knowledge.integration`: lexical and vector filtering per consumer, facts, malformed audiences, consumer recorded only when named, narrowing and widening without a generation change.
  - `index-generations.integration`: after narrowing, both generations activate (the current manifest still matches), and manifest hash and evaluation are unchanged.
  - A mutation check (SQL filter removed) failed both integration tests.
  - `knowledge-search-tool.test.ts`: the specialists search as `marketing`, the assistant without a module.
  - The access matrix and action list contain `source-audiences`.
  - Full suite on an isolated test DB (`orbit_test_wp35`): 171 files, 1473 tests green, including the WP0.4 characterization snapshots (unchanged) and the RLS matrix. Typecheck (api and web), source check and boundaries pass.

**Deploy note.** Marketing's hybrid retrieval now hashes `consumer` into its retrieval-run input. A generation job that retrieved before the deploy and retries after it would get `RETRIEVAL_JOB_CHANGED`. Deploy outside the assignment run windows (04:00 Berlin and the drafting that follows).

**Rollback.** Revert. There is no migration. Sources whose audiences were set keep the attribute in their JSON; after a revert it is ignored, which opens them to every caller again. So unset restrictions before a revert.

## Phase 4 in production, part 2: follow-ups, WP4.6, WP4.7 (2026-10-17)

Merged on Mario's approval, after green CI and outside the 10:00/17:00 slots. Every flag stayed `false`: `ORBIT_PUBLIC_INGRESS`, `ORBIT_FILES`, `ORBIT_EMAIL` and `ORBIT_NOTIFICATIONS`.

| Change | PR | Merge commit | Merged | Live | Check |
|---|---|---|---|---|---|
| Public ingress follow-ups | #141 | `8d42389` | 14:51 | 14:56 | health; hooks route 404 |
| WP4.6 platform files (migration `202610170007`) | #142 | `8c87e78` | 14:56 | 15:25, after the hotfix | `/files/...` answers the flag's 404 |
| Hotfix: empty optional variables | #144 | `247aa45` | 15:20 | 15:25 | health, worker, Postiz, web |
| WP4.7 e-mail and notifications (migration `202610170008`, three dependencies) | #143 | `91aa5a8` | 15:58 | 16:03 | `/notifications` and `/email` answer the flag's 404 |

### Incident: production 503 from 15:00 to 15:25

- **What.** After #142, api and worker did not start; Traefik answered "no available server" for the app and the web.
- **Cause.** Compose renders an unset optional variable as an empty string (`FILES_S3_ENDPOINT: ${FILES_S3_ENDPOINT:-}`). The new `FILES_*` validators (URL, regex, `min(1)`) refused `""`, so `loadConfig` threw at start-up.
  - Tests leave these variables unset, and the compose check rendered the file without parsing it, so nothing caught it.
  - The migration itself was fine; it is additive.
- **Fix.** #144 treats `""` as unset for those optional variables, with a regression test. Mario approved merging it at once. The repository ruleset still required the acceptance check, so it went in by auto-merge as soon as that check passed.
- **Prevention.**
  - The compose check now parses the rendered api and worker environment with the real config schema. It failed on the broken state and passes on the fixed one.
  - Changes to configuration get a start-up test with `tsx` and the production-like environment before merging.
- **Also caught before production.** The first #143 run failed in browser acceptance: the notification bell used the workspace context, but the top bar sits outside its provider, which blanked the app. Fixed (the bell takes props), with a render test without the provider.

## E-mail over SMTP/IMAP and member notifications: WP4.7 (2026-10-17, local; flags off)

Branch `claude/wp47-email-notifications` (on top of WP4.6). Mario decided on 2026-10-17 (Q-16): the project's existing mailbox over SMTP and IMAP, no new provider and no DNS change by Orbit. The operating guide is `docs/EMAIL_AND_NOTIFICATIONS.md`.

- **Flags.** `ORBIT_EMAIL` and `ORBIT_NOTIFICATIONS`, both `false`. Real delivery also needs live mode with external writes.
- **Connection.** `platform/email/connection.ts`: the owner action `email-connect` (public hosts only, password encrypted) and the provider check `email` (SMTP and IMAP login, `read_verified`, sends nothing).
- **Transport.** `platform/email/transport.ts`: nodemailer and imapflow behind small interfaces that tests replace, TLS required, and outcome classification.
- **Sending.** `platform/email/send.ts`: `queueEmail`, the `email_send` job, and `sent` / `rejected` / `retry` → `failed` / `outcome_unknown` / `test_receipt`. Nothing is ever sent twice.
- **Receiving.** `platform/email/inbound.ts`: the periodic task `email-inbound`.
  - Read-only IMAP fetch with UIDVALIDITY handling and limits.
  - The raw MIME becomes an encrypted platform file; `inbound_emails` holds the normalized row.
  - Automatic mail is flagged, and bounces mark the project's own messages.
  - Modules with `emailInbound` get a job per message.
- **Notifications.**
  - Migration `202610170008_member_notification`: `Notification` and `NotificationPreference`, private per member by RLS.
  - Service: `platform/notifications/members.ts` (`notifyMembers`, list, read, preferences); contract: `userNotifications`.
  - Routes: `platform/notifications/routes.ts`; owner mailbox view: `platform/email/routes.ts`.
- **Web.** The bell in the top bar (`notification-bell.tsx`) and the mailbox card on the connectors page (`email-connection.tsx`).
- **Dependencies.** `nodemailer` 10.0.13, `imapflow` 2.2.1, `postal-mime` 4.0.2 and `@types/nodemailer`, exact pins at least two weeks old. The audit adds no finding (`docs/DEPENDENCY_RISKS.md`).
- **Tests:**
  - `email.integration.test.ts`: connection, test receipt, live send headers, the four outcomes, crash recovery, inbound dedupe/UIDVALIDITY/limits/auto-reply, bounces, files required. A mutation check confirmed it.
  - `notifications.integration.test.ts`: members only, privacy, read state, muting, e-mail choice, module role, flag off.
  - Web unit tests; RLS and access matrices; contract tests.
- **Production.**
  - Merging brings the migration and the dependencies (approval).
  - Mario then connects the mailbox in Orbit.
  - Each flag and the first real send are separate approvals after the security review.

## Platform files: WP4.6 (2026-10-17, local; flag off)

Branch `claude/wp46-platform-files` (on top of the public ingress follow-ups). Plan: `docs/superpowers/plans/2026-10-17-phase4-platform-capabilities.md`. Mario approved the bucket and token on 2026-10-17 (Q-19: an own R2 bucket next to the backup bucket). The operating guide is `docs/PLATFORM_FILES.md`.

- **Data.** Migration `202610170007_platform_file` adds the `File` table: FORCE RLS project policy and `orbit_app` grants, declared as a platform table. Additive.
- **Object store.** `platform/files/s3.ts` is a SigV4 client without an SDK (PUT, GET, DELETE), pinned by the AWS test vector.
- **Encryption.** `platform/files/crypto.ts`: AES-256-GCM, with the file id as additional data.
- **Service.** `platform/files/files.ts`: `storeFile`, `readFile`, `deleteFile` and the hourly `file-cleanup` task.
  - Limits: allowlisted types, signature checks for images and PDF, `FILES_MAX_BYTES`.
- **Routes.** `platform/files/routes.ts`: upload, download and delete, with module access and the module switch. They answer 404 while off or not configured.
- **Configuration.** `ORBIT_FILES` and `FILES_*` in config, compose and `.env.example`. The compose check pins that file and backup credentials never mix.
- **Tests:**
  - `files.integration.test.ts`, against a bucket double that checks every signature: round trip, encryption at rest, permissions, limits, the module switch, project isolation, a swapped or missing object, the cleanup retry, and off/unconfigured;
  - unit tests for SigV4 and encryption;
  - the RLS matrix (`File` seeded, cross-project insert refused);
  - the access matrix (three routes).
- **Production.**
  - Merging brings the migration (approval).
  - Mario then creates the bucket and token and sets the variables.
  - The flag waits for the security review (`docs/SECURITY_REVIEW.md`).
- **Security review (2026-10-17, done).** Five findings, fixed with tests in branch `claude/fervent-leavitt-045f77` (draft PR, not merged):
  - F-1: platform files (raw inbound e-mail) are owner-only;
  - F-2: uploads check the session, module and type before reading the body;
  - F-3: download names end in their type's extension, without bidi controls;
  - F-4: `filename*` is RFC 5987 encoded;
  - F-5: the web proxy forwards the upload headers.
  - Residual risks and the filesystem alternative are in `docs/SECURITY_REVIEW.md`. The flag can go on after this fix is deployed and the bucket is set up (Mario's approval).

## Public ingress follow-ups (2026-10-17, local; flag off)

Branch `claude/phase4-followups`. Everything stays behind `ORBIT_PUBLIC_INGRESS` (default `false`). The operating guide is `docs/PUBLIC_INGRESS.md`.

- **Retention.** `platform/http/ingress-retention.ts` deletes rows for good, with their versions:
  - public sessions one hour after they expire;
  - received webhooks after 30 days.
  
  It runs hourly per project as the platform's periodic task `public-ingress-cleanup` and also inside the project's retention action, whose audit entry counts both. It purges regardless of the flag, so rows from an earlier "on" go too.
- **Owner UI for public keys.** Project access has a new "Public keys" dialog (`components/public-keys.tsx`): list, create (module, exact origins) and revoke.
  - `GET …/public-keys` also returns the modules a key can be issued for.
  - Production has none, so the dialog says so.
- **Slack and Telegram through the hooks route.** The webhook contract has a second variant, `DirectWebhookProvider`, for providers that must answer within the request. The platform owns the path, flag, media type, size and rate limit; the provider checks its own secret against its own connection.
  - `telegram` (platform): `/api/hooks/telegram/<workspace>/<project>/<connection>`. Same handler and secret check as the bot's own route, and the path's workspace must be the project's.
  - `slack` (marketing): `/api/hooks/slack/<workspace>/<project>/<connector>`, form-encoded. Same signature, mapping and replay checks, and the connector must be the project's selected Slack connector.
  
  The old routes stay the registered URLs. The cutover is a later production step (`docs/PUBLIC_INGRESS.md`).
- **Tests.**
  - `ingress-retention.integration.test.ts`: cleanup, project isolation, the hourly throttle and the retention action.
  - The Telegram hooks path in `telegram.integration.test.ts`: flag, secret, foreign workspace, media type and linking.
  - The Slack hooks path in `webhooks.integration.test.ts`: media type, missing and forged signature, foreign connector, and a valid signature reaching the actor check.
  - Registry checks in `module-contributions.test.ts`; the origin parser in `public-keys.test.tsx`.
- **Deployment record of Phase 4** (below).

## Phase 4 in production: WP4.1–WP4.2b (2026-10-17)

Each step was merged into `main` on Mario's approval, after green CI and outside the 10:00/17:00 slots. Both flags (`ORBIT_MODULE_ROLES`, `ORBIT_PUBLIC_INGRESS`) stayed `false`. After every deploy, `/api/health/ready` (database ok, worker ready) and `/api/health/postiz` were ok.

| WP | PR | Merge commit | Merged | Live | Check |
|---|---|---|---|---|---|
| WP4.1 fixture module, open contracts | #133 | `cc1b128` | 10:15 | 10:19 | health |
| WP4.4 cross-module operator eval | #134 | `ae12c7c` | 10:50 | 10:51 | health |
| WP4.3 Part A lock measurement | #135 | `f654ab8` | 11:51 | 11:55 | health |
| WP4.5 module roles (migration `202610170005`) | #136 | `b5e07f6` | 12:23 | 12:27 | `/modules` returns `access`; module-roles API 404 |
| WP4.2a signed webhooks | #137 | `3fd782d` | 12:56 | 13:00 | `/api/hooks/...` 404 |
| WP4.2b public API (migration `202610170006`) | #138 | `bff9a83` | 13:30 | about 13:40 | `/api/public/...` answers the flag's 404 instead of `ORIGIN_REQUIRED` |

## Public module API: WP4.2b (2026-10-17, local; flag off)

Branch `claude/wp42b-public-api` (on top of WP4.2a). Plan: `docs/superpowers/plans/2026-10-17-phase4-platform-capabilities.md`. Same flag as WP4.2a (`ORBIT_PUBLIC_INGRESS`, default `false`).

- **Keys.** Migration `202610170006_public_client_key` adds the `PublicClientKey` table: owners only, audited, exact allowed origins.
  - API: `GET/POST /api/projects/:id/public-keys` and `POST …/:keyId/revoke`.
- **Public API.** `platform/http/public-api.ts`, at `/api/public/<module>/:publicKey/...`:
  - the key is resolved without a project scope;
  - the Origin check and CORS run per key (manual, no credentials) and preflight is supported;
  - `POST …/session` issues a bearer token, stored as a hash, valid 12 hours;
  - module routes need that token;
  - JSON only, 64 KB, rate limits per key and address, and per session;
  - the API is off with its module.
- **Contract.** `ModuleContributions.publicRoutes`. The registry checks paths and refuses `/session` and duplicates. The fixture module serves `/requests`: visitors file requests and see only their own.
- **Tests.** `public-api.integration.test.ts` covers:
  - the flag off;
  - key issuing rules;
  - unknown, foreign and revoked keys;
  - a foreign Origin (audited), an allowed Origin without credentials, and preflight;
  - missing, wrong and expired tokens, and that cookies are ignored;
  - the token stored as a hash, and visitors seeing only their own requests;
  - the per-session rate limit and the module switch.
  
  A mutation check confirmed it: with the origin comparison disabled, the test fails. The access matrix adds exactly the three owner-only key routes.
- **Production.** Merging brings the migration (Mario's approval). The flag waits for the security review.

## Signed provider webhooks: WP4.2a (2026-10-17, local; flag off)

Branch `claude/wp42-public-ingress`. Plan: `docs/superpowers/plans/2026-10-17-phase4-platform-capabilities.md`. Risk class high: a new unauthenticated surface, behind `ORBIT_PUBLIC_INGRESS` (default `false`).

- **Route.** `POST /api/hooks/:provider/:workspaceId/:projectId/:connectionId` (`platform/http/webhooks.ts`):
  - the raw JSON body is kept as received for the signature;
  - 415 and 413 limits;
  - 120 requests per minute per connection;
  - exempt from the Origin check by exact path pattern.
- **Contract.** A module contributes `webhooks[provider] = { connectionProvider, verify, messageId, queueClass }`. The registry refuses duplicate names and unknown queue classes.
- **Flow.** Inside the project transaction:
  - the connection must belong to the provider (404 otherwise);
  - the signature is checked (401 otherwise, audited);
  - the message id is required (400 otherwise);
  - a replay gets 409 (audited);
  - the message is stored as `inbound_webhooks` and the module's job is enqueued; the answer is 200 at once.
- **Fixture.** The test module `tasks` signs with HMAC-SHA256, and its job turns the message into a task.
- **Tests.** `webhooks.integration.test.ts` covers the flag off, every rejection path, storing, the job, replay, the per-connection rate limit and the unchanged Origin check. A mutation check confirmed it: with the signature check disabled, 4 tests fail.
- **Production.** Mario's approval for the flag, after the security review (`docs/SECURITY_REVIEW.md`). Merging alone changes nothing (404 while off). Slack and Telegram stay on their own routes for now.

## Module-level roles: WP4.5 (2026-10-17, local; flag off)

Branch `claude/wp45-module-roles`. Plan: `docs/superpowers/plans/2026-10-17-phase4-platform-capabilities.md`. Risk class high: an authorization change, behind `ORBIT_MODULE_ROLES` (default `false`).

- **Data.** Migration `202610170005_project_member_module_role`: an additive table with RLS, `orbit_auth` only, cascading with the membership.
- **Resolution.** `platform/tenancy/module-roles.ts`:
  - The membership carries a non-owner's overrides.
  - `effectiveRole` and `moduleScope` give a module's code the member's role there; `none` answers 404 `MODULE_NOT_AVAILABLE`.
  - `visibleModules` filters tools, prompt fragments and conversation sections like activation does.
- **Gates.**
  - Module routes, actions and collections.
  - Assistant tools, offered and executed per tool owner.
  - Prompt fragments and conversation sections.
  - `GET /modules` with `access`, so the web shell hides `none`.
- **Management.**
  - `GET/PUT /api/projects/:id/members/:userId/module-roles`: owners only, audited, refused for owners and unknown modules, 404 while the flag is off.
  - "Module roles" per member in the web.
- **Tests.**
  - `module-roles.integration.test.ts`: refusals; `none` in routes, collections, actions and the module list; a viewer raised to editor in knowledge only; stored rows ignored with the flag off; removal.
  - `module-roles-assistant.integration.test.ts`: tools and a forged call.
  - Shell and form unit tests; the RLS matrix includes the new table.
- **Production.** Migration and flag need Mario's approval; the flag also needs the security review (`docs/SECURITY_REVIEW.md`). The migration alone changes nothing.
- **Security review (2026-10-17, done).** It found four holes in platform entry points: action request decisions (MR-1, high), the export (MR-2), the dashboard (MR-3) and old notices (MR-4). All four are fixed with tests in the review PR. The flag can go on after that PR is live. Findings and observations are in `docs/SECURITY_REVIEW.md`.

## Project lock measurement: WP4.3 Part A (2026-10-17, local)

Branch `claude/wp43-lock-measurement`. Report: [docs/evidence/lock-measurement-2026-10-17.md](evidence/lock-measurement-2026-10-17.md).

- **Hook.** `lockObserver.observe` in `packages/db` reports `{ waitMs, holdMs }` for every `scoped()` transaction. It is unset in production (one property read) and tested in `packages/db/tests/lock-observer.integration.test.ts`.
- **Measurement.** `scripts/measure/lock-load.measure.ts` with `vitest.measure.config.ts`, outside `pnpm test`. Load: chat runs with a 1.5 s model, searches with a 1 s embedding, writers, the sweep, and 5 or 25 chat-stream pollers.
- **Result.**
  - No transaction holds the lock across a provider call; the longest hold is 66 ms.
  - With 25 open chat streams (about 54 transactions per second on one project), writers keep a call p95 of 28 ms and polls 71 ms.
  - The lock does not limit one project at this load. Polling is the cost that grows with open streams.
- **Recommendation.** Part B needs Mario's decision:
  - no lock-free read path now;
  - Redis pub/sub for streams when Support starts;
  - repeat the measurement on the production host against a staging copy first.

## Cross-module operator eval: WP4.4 (2026-10-17, local)

Branch `claude/wp44-operator-eval` (on top of WP4.1).

- **Dataset.** `evals/operator/cases-v3.json` replays recorded model steps through the real chat runner, with knowledge, marketing and the test-only fixture module registered:
  - JC30: tools of all three modules in one run, with two task proposals as two pending ActionRequests;
  - JC31: a viewer is offered no module write, and a forged `propose_tasks` is refused (`CHAT_TOOL_NOT_ALLOWED`);
  - JC32: with the tasks module off, its tool is neither offered nor callable;
  - JC33: with every module off, the assistant is offered exactly `knowledge_search` and still searches the existing sources.
- **Harness.** New optional `disabledModules` and `actionRequests` fields. `cases-v1.json` and `cases-v2.json` are unchanged, and so are their hashes.
- **Verification.** All 14 operator cases are green offline; no network call and no paid call.

## A third module through the contracts alone: WP4.1 (2026-10-17, local)

Branch `claude/wp41-extensibility`, the first work package of Phase 4. Plan: `docs/superpowers/plans/2026-10-17-phase4-platform-capabilities.md`.

- **Fixture module `tasks`** (`apps/api/tests/fixtures/modules/tasks`, test only). It declares:
  - a kind and two permissions;
  - a route, a readable collection and an action;
  - a proposal tool, an action type and a scheduler.
  
  `registerTestModules()` in `modules/registry.ts` adds it; the API and the worker register only the static list.
- **Three gaps the suite found and closed** (behaviour of knowledge and marketing unchanged):
  - `ToolNamespace` was a closed union. A module may now name its own namespace; it only groups tools for tool search.
  - The generic collection read accepted a fixed list of kinds. A module now declares readable kinds with `EntityKindDef.collection`. The registry refuses it for an unexported kind, so credentials can never become readable.
  - Action permissions were hard-coded for knowledge and marketing in `server.ts`. Modules now contribute `actionPermissions` for their own actions only; the registry refuses another module's action.
- **Tests:**
  - `extensibility.integration.test.ts`: registration; the tool offered by role; the route, collection and action for owner, editor, viewer and a non-member; module off and on again, including the scheduler.
  - `extensibility-assistant.integration.test.ts`: a scripted chat run across knowledge, marketing and the fixture yields two ActionRequests. A viewer cannot decide them; an editor approves one and exactly one task appears.

**Rollback.** Revert; there is no schema or data change.

## Phase 3 follow-ups (2026-10-17, local)

Branch `claude/phase3-followups`.

- **Breadcrumb.** Knowledge sub-pages showed their internal key ("knowledge-facts"). `ViewDef.title` now names a page without a navigation entry, and `crumbs()` shows "Wissen / Fakten". A test checks that no page shows its key.
- **brandTerms in the profile editor.** The marketing profile editor (`modules/marketing/advanced.tsx`) has a field for the product words of the fact checks. Words are lower-cased and de-duplicated; an empty field leaves `brandTerms` out, so the built-in uLiquid words stay. Saving the profile invalidates pending packages, as every profile save does.
- **Deployment record of Phase 3** (below).

## Phase 3 in production: WP3.1–WP3.4 (2026-10-15/16)

Each step was merged into `main` on Mario's approval, after green CI and outside the 10:00/17:00 slots. Coolify deployed each one with about 30–40 seconds of 503 while the containers were replaced. After every deploy, `/api/health/ready` (database ok, worker ready) and `/api/health/postiz` were ok.

| WP | PR | Merge commit | Merged | Live |
|---|---|---|---|---|
| WP3.1 impact handlers | #128 | `918e06c` | 15.10 15:57 | 16:00 |
| WP3.2 knowledge services, K-1 | #129 | `6567951` | 15.10 17:15 | 17:19 |
| WP3.3 knowledge module, URL views | #130 | `c9f8af2` | 15.10 17:46 | 17:49 |
| WP3.4 brand terms from the profile | #131 | `2533a80` | 16.10 15:41 | 15:45 |

Checks after the deploys:
- **K-1, before the switch.** The read-only check in production (`scripts/rollout/k1-usable-facts-diff.sql`, as `orbit_app`, ending in ROLLBACK) showed every uLiquid fact unchanged.
- **Knowledge views.** `/p/<uLiquid>/knowledge/facts` opens the Facts tab with the knowledge entry highlighted.
- **Assignment runs on 16.10 (`63f76b22`) and 17.10 (`f610945b`).** Every step finished; the new `knowledge_search` and the K-1 rule raised no error.
  - Of the four drafts, the 17:00 draft of 17.10 was approved and handed to Postiz for X and Telegram (WP2.6 check 8).
  - The three rejections came from content conflicts, not from the refactor: an extra word in a fact sentence, banner copy competing with the CTA, reviewer directions left in the text, and a topic built on a fact that the guardrails forbid. They are handled separately.
  - The daily report (WP2.6 check 9) has not been checked here.

## Product words of the fact checks from the profile: WP3.4 (2026-10-15; production 2026-10-16)

Branch `claude/wp34-fact-consumers`. Plan: `docs/superpowers/plans/2026-10-15-phase3-knowledge-module.md`. Behaviour for uLiquid is unchanged.

- **Profile field.** `marketingProfile.brandTerms` is new and optional: lower-case words of the product name, 1–20, each 2–40 letters or digits.
- **Fact matcher.** `factClaimMatches(text, fact, brandTerms)` allows the profile's words instead of the built-in `uliquid`, `uliq` and `desk`.
- **Presale check.** `presaleLivePattern(profileTerms)` accepts up to two of the profile's words between "live" and "presale".
- **Without the field (every profile today).** `LEGACY_BRAND_TERMS` applies and the presale regex stays verbatim (pinned by a test), so no check changes and no profile save is needed.
- **Loading.** `checkClaims` reads the terms once, and only when it checks a fact claim.
- **Follow-up.** A field in the profile editor; until then the profile API sets it.

**Verification (local).**
- New tests:
  - the matcher with a profile's own words, which rejects uLiquid's words there;
  - `brandTermsOf`;
  - the legacy presale regex is pinned verbatim; the generated one matches and rejects as expected;
  - the schema keeps an absent field absent and rejects invalid terms.
- `fact-claims`, `claim-repeat`, `safety`, `official-target-link` and `content-packages` are green; the OpenAPI document is unchanged.

**Rollback.** Revert; there is no schema migration or data change (the profile field is optional and unused).

## Knowledge module, server and web: WP3.3 (2026-10-15; production 2026-10-15)

Branch `claude/wp33-knowledge-module`. Plan: `docs/superpowers/plans/2026-10-15-phase3-knowledge-module.md`. With `ORBIT_MODULES=false` the product is unchanged; the knowledge views gain URLs.

- **Server.** `GET …/knowledge-health`, `…/documents` and `…/indexes` move unchanged from `server.ts` into `modules/knowledge/routes.ts`; the bulk import moves to `modules/knowledge/import.ts`. The platform's route guard answers `MODULE_DISABLED` for them while knowledge is off. The OpenAPI document is semantically unchanged (route order only; regenerated with the client types).
- **Assistant search.** `assistantKnowledgeSearch` is a platform tool (`alwaysOffered`). Marketing lists it only to keep its place, so the tool list and prompt are unchanged. With knowledge and marketing off, the assistant still offers `knowledge_search`.
- **Web.**
  - Each knowledge tab is a view at `/p/:id/knowledge/<tab>`; the overview stays the module root.
  - The tab bar keeps its role, labels, order and keyboard handling, and navigates to the tab's URL. (Removed in the UI restructure, phase 2: the sidebar lists the pages.)
  - `ViewDef.navKey` lets a URL-only view highlight its module's sidebar entry.
- **Deviations from plan 05 §8, kept for an unchanged product.** "Conflicts" and "impact" stay tabs. Detail URLs with ids, the knowledge settings panel and the home tile are follow-ups.

**Verification (local).**
- New tests:
  - enforcement: knowledge switched off after marketing blocks its routes, collections and actions; the assistant keeps the search; marketing needs knowledge first; the snapshot is unchanged;
  - routes: every tab resolves to its view and highlights the knowledge entry; `navKey` validation.
- Web typecheck and `next build --webpack` pass; Playwright not run locally.

**Rollback.** Revert; there is no schema or data change.

## Knowledge services and the K-1 fact rule: WP3.2 (2026-10-15; production 2026-10-15)

Branch `claude/wp32-knowledge-services` (stacked on WP3.1). Plan: `docs/superpowers/plans/2026-10-15-phase3-knowledge-module.md`.

- **Orchestration moved.** `retrieval.ts`, `ingestion.ts`, `reindex.ts` and `index-evaluation.ts` move unchanged from the flat api modules to `apps/api/src/platform/knowledge/`; only import paths change. `services.ts` is the facade (retrieve, retrieveHybrid, validateEvidence, getActiveIndex, the six bound changing operations).
- **One `knowledge_search`.** The search moves verbatim from marketing's `runReadTool` to `platform/knowledge/search.ts`. `knowledgeSearchTool()` is the only definition.
  - The chat and the specialists pass their budget keys, which are unchanged: `chat:<runId>:knowledge:<n>` with `chat:<runId>`, and `agent:<taskId>:knowledge:<n>` with `assignment-run:<runId>`.
  - Name, description, schema and position in the tool list are unchanged, so the prompt is the same.
  - The card check is now `checkToolResult` in `platform/assistant/cards.ts`.
- **K-1 (behaviour change, decided by Mario).** `platform/knowledge/facts.ts` applies the engine's full rules to package facts. Marketing's `usableFacts`/`listUsableFacts` delegate to it, with the profile's content language.
  - The production check before the switch (`scripts/rollout/k1-usable-facts-diff.sql`, read-only) showed every uLiquid fact `unchanged`.
  - Two test fixtures created facts without `sourceGeneration`, which `setFact` always records. They now set it.

**Verification (local).**
- New tests:
  - `knowledge-search-tool.test.ts`: same model-facing tool for both variants, both budget-key sets, the specialist variant refused outside a task.
  - The K-1 test now pins the shipped rule to the SQL's K-1 side.
- Typecheck and source check pass; boundaries: 0 known violations.

**Rollback.** Revert; there is no schema or data change.

## Knowledge invalidation through impact handlers: WP3.1 (2026-10-15; production 2026-10-15)

Branch `claude/plattform-umbau-fortschritt-05c734`, the first work package of Phase 3 (plan: `docs/superpowers/plans/2026-10-15-phase3-knowledge-module.md`). Risk class high: a missed invalidation would make revoked evidence publishable. Behaviour is unchanged.

- **Engine (`packages/knowledge`).** `invalidate()` keeps only its own part: it marks dependent evidence `invalidated` (or purges it) and then calls the impact handlers it was given, in the same transaction.
  - The six changing operations (`ingest`, `setFact`, `withdrawFact`, `revokeSource`, `setSourceRights`, `revokeDocument`) take `handlers` after the scope.
  - The result keeps `{ evidenceIds, contentIds }`; `contentIds` is what the handlers report.
  - New types: `KnowledgeImpact`, `ImpactResult`, `ImpactHandler`.
- **Marketing.** `invalidateMarketingForKnowledge` (`modules/marketing/pipeline/knowledge-impact.ts`) is the former marketing part, moved line for line, with the same revision history. It covers content, approvals, insights, publications, jobs, reconciliation jobs and the outbox. Marketing registers it as the new contribution `knowledgeImpact`.
- **Platform.** `registeredImpactHandlers()` returns every module's handler, never filtered by activation. `platform/knowledge/engine.ts` binds them to the six operations.
  - All callers use the platform wrapper: server, knowledge actions, ingestion, the import, tests, evals and `scripts/backup-restore-test.ts`, which now registers the modules first.
  - Without registration the wrapper fails closed.
- **Boundary check.** `forbiddenLiterals` in `scripts/boundaries.json` forbids the strings `content`, `approvals`, `publications`, `insights` and `jobs` in `packages/knowledge`. The old engine has five hits, the new one none.

**Verification (local).**
- The WP0.4 characterization snapshots (nine scenarios) pass without updating.
- New tests:
  - engine: handler order and arguments, reported content ids, handlers without affected evidence, rollback when a handler throws;
  - registry: marketing's handler is bound for every project; fail-closed before registration;
  - boundary script: the literal check.
- Typecheck and source check pass; boundaries: 0 known violations.

**Rollback.** Redeploy the previous image; there is no schema or data change.

## Banner copy no longer a claim: R83 (2026-10-15, local)

Branch `claude/banner-claims`. The uLiquid 17:00 draft of 2026-10-15 was rejected with `CLAIM_NOT_IN_CONTENT`, because the model had recorded the banner copy as a style claim. The generation (`packages/ai`) now drops a style claim with no fact or chunk that is not in the body and consists only of banner fields, and the banner instruction says the banner copy is no claim. Details: ruling R83. Verification: AI package tests (a new test with the production case), and the banner, copywriter and agent-review suites.

## Modular platform in production: WP2.6 Step A (2026-10-15)

On Mario's Approval A, release PR #125 was merged into `main` at 13:05 CEST (merge commit `930511e`). The new version was live at 13:10, and migration `202610130001_platform_project_module` ran. `ORBIT_MODULES` stays `false`. Runbook: `docs/deployment/MODULAR_PLATFORM_ROLLOUT.md`.

Post-deploy checks:
1. `/api/health/ready` ok (database ok, worker ready); `/api/health/postiz` ok.
2. uLiquid home and navigation: 13 entries; Knowledge, Marketing and Platform sections. Since the UI restructure (phase 1), the sidebar is grouped: Home and Orbit Chat, then one group per enabled module (Marketing with Approvals, Support when on, Knowledge), then the Project group (Connectors, Operations, Settings); each group header collapses its entries.
3. Settings → Modules: Knowledge and Marketing on, switching not enabled.
4. Settings tabs as before; the assignment "uLiquid Beta" is active (Postiz drafts, 10:00/17:00). (Since the UI restructure phase 5 these are grouped sections opened by `?section=`, not tabs.)
5. Connectors: Postiz, Matomo, Slack, Telegram (linked), blog, newsletter, in the former order.
6. Operations: worker heartbeat, outbox 0, 14 queue classes, AI runs with costs.
7. Telegram: the bot answered a text message with its help text (13:18).

Checks 8 and 9 (the next run's drafts and the daily report) follow. The 17:00 rejection of that day predates the deploy and is fixed by R83.

## Weekly autopilot removed (2026-10-13, local)

Branch `claude/remove-old-agent-tests-e6b039` (PR #90), merged with the modular platform (#125), not deployed. Production has run on standing assignments since 2026-10-09 (`ORBIT_AGENTS=true`), so the weekly autopilot that the flag-off path kept as a fallback is gone: `marketing/pipeline/autopilot.ts` and its shim (planner, settings, one-click `approve-and-schedule`, migration proposal), the `configure-autopilot` and `approve-and-schedule` actions and permissions, the `…/assignments/autopilot-migration` routes, the `autopilot_settings` collection and its manifest kind (old rows stay in the database and in the project export), the autopilot settings tab (`autopilot-settings.tsx`), the autopilot approvals panel and the migration card, the Phase 0 rollout queries, and their tests (`autopilot.test.ts`, `autopilot-coexistence`, `autopilot-migration`, `rollout-phase0`, planner cases in `paid`, `official-target-link`, `assignment-runs`, `assignment-routes`, `drive-readiness`, `due-marker`, the web migration card). With `ORBIT_AGENTS` off the sweep now plans no posts (sweep characterization case renamed, snapshot unchanged). Kept: the project and policy mode `autopilot` (autonomy mode, unrelated), and the code that reads missions the autopilot planned earlier (slot occupancy, missed-slot archive, draft cleanup, content history, generation context). No schema migration. Rollback: revert the merge commit. Details: [OPERATIONS.md](OPERATIONS.md#orbit-agents).

## Google Drive on the platform, brand assets in marketing, Slack checked: WP2.5d (2026-10-14, local)

Branch `claude/wp25d-drive-slack`, the last part of WP2.5.

- **Google Drive.** `modules/google-drive.ts` moves to `platform/connections/google-drive.ts` (a rename-only commit first; the shim is gone).
  - **Platform:** OAuth connect and callback, the connection status and health, disconnect, the storage root, browsing and `driveContent`.
  - **Marketing (`modules/marketing/brand/drive-assets.ts`):** the six brand-asset functions, moved unchanged. They are `importDriveFile`, `brandAssets`, `saveGeneratedAsset`, `saveDraftDocument`, `uploadUserRaster` and `markSyncFailed` (plan 04: they stay marketing until Q-06).
  - The platform exports the Drive access they build on under descriptive names (`driveStorage`, `driveAccessToken`, `driveContains`, `ensureDriveFolder`, …). The access token never leaves the server.
- **Routes.** The three brand-asset routes move from `server.ts` into marketing's routes at the same paths, so the WP2.4 guard covers them: `GET …/google-drive/brand`, `POST …/google-drive/files/:fileId/import` and `POST …/google-drive/upload` (with its rate limit).
- **Drive retry of generated images.** It moves from the worker's pass into the marketing periodic task `drive-asset-retry`, unchanged; a mechanical diff shows only the return of its wake-up.
  - `PeriodicTask.run` may now return `wakeAt`, which the worker adds to the project's wake-up, so the timing stays the same.
  - The worker no longer imports marketing.
  - Two deliberate differences, both platform rules for periodic tasks:
    - a failing Drive status check no longer fails the whole project pass;
    - with `ORBIT_MODULES` on and marketing off, no retry runs.
- **Slack.** Its inbound route already belonged to marketing (WP2.1f). A signed interaction is now refused with `MODULE_DISABLED` while marketing is off, only after signature and identity mapping. Nothing is consumed, so the same button works once marketing is on again.

**Verification (local).**
- Full suite: 153 files and 1384 tests.
- New tests:
  - the Drive retry: no Drive, due versus later assets, the attempt limit, the 30-second throttle, `markSyncFailed` after a failed save, and the wake-up;
  - the Slack interaction while marketing is off (mutation-checked).
- The Drive mocks of three suites follow the new paths. The periodic task order now includes the retry.
- The OpenAPI document is unchanged. Typecheck and source check pass; boundaries: 0 known violations.

## Connections registry: WP2.5c (2026-10-14, local)

Branch `claude/wp25c-connections`, the third part of WP2.5. The platform owns the credential vault and capability states; marketing contributes the providers.

- **Platform (`platform/connections/connections.ts`).**
  - `CONNECTION_KIND`, `connectionVerified(status)`, `connectionsOf(tx, scope, provider)` and `decryptCredential(connection)`.
  - The types of a connection provider (`normalize`, `check`, `checkUnsupported`).
- **Actions.** `connector` (create) and `connector-health` (check) are platform actions that dispatch to the provider:
  - the provider list of `connector` comes from the registry, in the former order (postiz, matomo, slack);
  - `connector-health` moved from marketing; the provider call still runs outside any transaction, with the version check `CONNECTOR_CHANGED` before writing.
- **Marketing (`publishing/connection-providers.ts`).** Postiz (base URL normalization and the channel and group check), Matomo (the site report check) and Slack (`SLACK_DELIVERY_TEST_REQUIRES_AUTHORIZATION`), moved unchanged.
- **Call sites.** 22 hand-written decryptions and `read_verified`/`write_verified` checks in marketing and `server.ts` now use the helpers.
  - Stored formats are unchanged: `connectors` rows, `encryptedCredential` with AES-256-GCM.
  - The capability transitions (Postiz write verification, assignment health) stay marketing semantics. A generic `setCapability` was not needed.
- **Module activation (WP2.4).** With `ORBIT_MODULES` on, creating or checking a connection of a disabled module's provider answers `404 MODULE_DISABLED`.

**Verification (local).**
- New suite `connections.integration.test.ts`. The two actions had no integration test until now.
  - It covers encrypted storage that never returns the credential, Postiz normalization, unknown provider and non-HTTPS, the Postiz check with a missing groups API, the Matomo check for its site, the refused Slack check and the disabled module.
  - Provider clients are mocked.
  - The first four tests also pass against the code before WP2.5c (characterization).
  - The module check is mutation-checked.
- Registry tests: provider order and owner, duplicate providers.
- `module-registry.test.ts` now also resolves exported kind constants.
- Full suite: 152 files and 1381 tests. The OpenAPI document is unchanged. Typecheck and source check pass; boundaries: 0 known violations.

## Notifications as a platform transport with module kinds: WP2.5b (2026-10-14, local)

Branch `claude/wp25b-notifications`, the second part of WP2.5. The owner's bot notifications are split by owner.

- **Platform (`platform/notifications`).**
  - `notify(tx, scope, kind, ref)` queues the job. It throws for an unregistered kind.
  - `telegramLinked` checks for a bound bot.
  - The sender moves without changes: retries and backoff, `retry_after`, photo fallback, the `TELEGRAM_DELIVERY_FAILED` exception and the recorded outcome.
  - The `telegram_notification` queue class is now platform-owned, still with `runWhilePaused` and a 180-second lease.
- **Marketing.**
  - It registers its 15 kinds (`NOTIFY_KINDS`) with a renderer as `notifications` (`notification-messages.ts`, renamed from `notification-sender.ts`).
  - A preview's image is read by a loader the platform calls outside the transaction, as before.
  - `notify` in `agents/notifications.ts` stays as a typed wrapper, so its callers are unchanged.
  - The daily report planning and `reportBlockedPost` stay in marketing.
- **Registry.** Kinds must match `[a-z_]+` and be unique across owners. Job keys `notify:<kind>:<ref>` and every text are unchanged, so jobs queued before the deploy are sent as before.
- **Module activation.** With `ORBIT_MODULES` on, a notice of a disabled module is skipped as `MODULE_DISABLED`. The job is no longer blocked by the worker, because its queue class belongs to the platform.

**Verification (local).**
- Full suite: 151 files and 1375 tests. It includes every notification suite (`agent-notifications`, `assignment-postiz-drafts`, `assignment-shared-posts`) and the new tests below.
  - Kind registration and owner of the queue class.
  - Duplicate and invalid kinds.
  - The skip of a disabled module's notice, which is mutation-checked.
- The OpenAPI document is unchanged. Typecheck and source check pass; boundaries: 0 known violations.

## Telegram transport on the platform, buttons routed by prefix: WP2.5a (2026-10-14, local)

Branch `claude/wp25a-telegram-callbacks`, the first part of WP2.5. The owner's Telegram bot becomes platform code: `modules/telegram.ts` moves to `platform/connections/telegram.ts`. The known import-boundary violations drop from 2 to **0**.

- **Callback router.** `callback_data` is dispatched by its prefix to the handler that the platform or a module registers as `telegram.callbacks` (`platform/connections/types.ts`).
  - The platform registers `pause:`, the `/pause` confirmation.
  - Marketing registers `stop:`, the veto of an assignment post (`modules/marketing/agents/telegram-stop.ts`).
  - Prefixes must be short lowercase words and unique; the registry refuses anything else.
  - Unknown or unverifiable data is answered and audited as before.
- **Unchanged formats.** Both data formats, the MAC key and every answer text are byte-identical, so buttons that are already sent keep working. A test pins the Stop format against an independent computation.
- **The bot's switch.** Today it is Orbit Agents (`ORBIT_AGENTS`). Marketing now contributes it (`telegram.enabled`), so the platform no longer reads a marketing flag.
- **Module activation (WP2.4).** With `ORBIT_MODULES` on, a button of a disabled module is rejected like an invalid one; `/pause` keeps working.
- **Signing helpers.** The platform exports `callbackMac`, `compactUuid` and `expandUuid`, so modules sign their callback data the same way.

**Verification (local).**
- Full suite: 151 files and 1373 tests.
  - New registry tests: assignment of `pause`/`stop`, prefix rules, the switch.
  - New Telegram integration tests: the Stop format pin, and Stop ignored while marketing is off while `/pause` still works.
  - Both are mutation-checked.
- The OpenAPI document is unchanged. Typecheck and source check pass, and the boundary check reports 0 known violations.

## Module activation enforced behind ORBIT_MODULES: WP2.4 (2026-10-14, local)

Branch `claude/wp24-enforcement`. With `ORBIT_MODULES=true`, a module an owner turns off is hidden and blocked everywhere, and nothing is deleted. With the flag off (the default) nothing changes. Behaviour, risk analysis, rollback and rollout: `docs/MODULE_ACTIVATION.md`.

- **API.**
  - Module routes under `/api/projects/:projectId/…` get a guard per owning module, after the membership check.
  - Actions and generic collections check the owner of the action or kind.
  - A disabled module answers `404 MODULE_DISABLED`.
- **Assistant.** Tools, prompt fragments and conversation sections of a disabled module are left out. When no enabled module gives instructions, a short platform prompt is used.
- **Jobs.**
  - The sweep skips a disabled module's scheduler and periodic tasks.
  - The worker stops such a module's job before claiming it: `blocked_dependency` with `MODULE_DISABLED`, which the existing `retry` action restarts. This deliberately deviates from the planned `skipped_module_disabled`.
- **Contributions registry.** It records the owner of every tool, action, job and periodic task, and the getters take the set of enabled modules.
- **Web.**
  - New tab **Settings → Modules**: state, dependencies, owner toggle with confirmation, and the dependency errors in plain words.
  - The shell takes navigation, home sections, chat parts, inbox views, settings sections and connector providers only from enabled modules.
  - Module pages show a notice. A platform page can name a module it needs (`requiresModule`): approvals needs marketing.
  - The page remounts on a switch, so section hooks keep their order.

**Verification (local).**
- Full suite with the flag off: 151 files and 1370 tests, including the new suites `module-enforcement` (API) and `module-disabled` (worker), and web tests for the Modules tab and the route gate. All of them are mutation-checked.
- Prompt snapshots unchanged. The OpenAPI document is unchanged.
- Typechecks, source and boundary check (2 known violations, both `telegram.ts`, WP2.5), and a web production build.
- Visual check against a synthetic mock API: turning marketing off hides its navigation, home section, settings tabs, connector providers and the approvals page; turning it on restores them.

## Settings, connectors and tools split by owner: WP2.3b (2026-10-14, local)

Branch `claude/wp23b-settings`, the last part of WP2.3. The web platform imports no module component anymore; the known web boundary violations drop from 5 to 0. Pages, order and texts are unchanged.

- **`management.tsx`** shrinks from 2227 to about 900 lines. Moved unchanged:
  - `Analytics` and `Memory` → `modules/marketing/insights.tsx`;
  - `PolicyEditor`, `AutopilotSettings` and `PostizChannelAssignment` → their own marketing files;
  - `RecordDetail` → `platform/ui/record-detail.tsx`. Its kind-specific actions (preferences, experiments, memory, metric correction) become a slot that marketing fills (`record-actions.tsx`).
- **`operator-tools.tsx`** split by owner:
  - Matomo import and schedule, and Postiz verification → marketing;
  - index management and fact withdrawal → knowledge;
  - workspace pause stays in the platform.
- **`advanced.tsx` / `lifecycle.tsx`.** `ProjectAdministration` and `RetentionControl` move to the platform, as planned in `04` §5.
- **Project settings.** Modules contribute settings sections (`settings`): marketing contributes "Assignments"/"Autopilot", "Policy & budget" and "Brand".
  - The platform keeps "Project", "Policy & budget" (retention) and "Integrations".
  - Module sections show above the platform content of a tab, as the policy did above the retention.
  - Section hooks run in fixed registry order, so the assignments list is still loaded once.
  - The overview's "Set budget and routine boundaries" is a contributed setup link that opens the policy editor through a portal, outside the link list's styles.
- **Connectors page.** Modules contribute providers (`connectors.providers`) with details, actions, a check label, extra form fields or their own configuration dialog, plus extra cards. Marketing contributes Postiz, Matomo and Slack, and the blog and newsletter cards. The platform renders the generic frame in the same order: providers, Telegram, extras.

**Verification (local).**
- Web component tests: 19 files, 89 tests, including a test that pins the contributed tabs and providers.
- Web and API typechecks, a typecheck of the Playwright specs, a web production build, and the boundary check (2 known violations, both `telegram.ts`, WP2.5).
- Visual check against a synthetic mock API:
  - the connectors page: order, Postiz details and actions, the Matomo site ID field, the Slack dialog;
  - the settings tabs and their order, the policy editor dialog (styled, in `body`), the policy and brand tabs;
  - the analytics and memory pages.
- `Operations` is unchanged text for text.

## Chat and inbox parts as module contributions: WP2.3c (2026-10-14, local)

Branch `claude/wp23c-cards`. The platform chat and the approvals inbox no longer import marketing components.

- **Decide hook.** `platform/assistant/decide.ts` (`useDecideActionRequest`) replaces the three decide calls: start a package, decide an assignment in the chat, decide in the inbox. The request bodies are unchanged; `imageRightsConsent` is sent only when given, as before. A test pins the four body shapes.
- **Chat extensions.** Web module manifests can contribute chat parts (`platform/assistant/extensions.ts`):
  - message card renderers by kind;
  - a section below the messages;
  - a `busy` check that keeps the conversation refreshing.
- **Inbox renderers.** Manifests can contribute inbox renderers by action type.
- **Marketing's contribution** (`modules/marketing/chat-extension.tsx`) moves the package handlers (start, cancel, image rights, attach image, unschedule) and the assignment card logic out of `chat.tsx` unchanged. It registers the `assignment` card, the package section, the package `busy` check and the `assignment.confirm` inbox view.
- **`chat.tsx`** lends a `ChatHost` (conversation, pending state, `run` with the same pending, error and refresh handling as the former handlers). It is 150 lines shorter.
- **Boundaries.** Known web violations drop from 8 to 5; all 5 left are in `management.tsx` (WP2.3b).

**Verification (local).** Web component tests (18 files, 87 tests, including the new hook and extension tests), web and API typechecks, a typecheck of the Playwright specs, a web production build and the boundary check (7 known violations, none new). The package and assignment cards in the chat are covered by Playwright `chat.spec.ts` in CI.

## Marketing and knowledge web components in their module folders: WP2.3a (2026-10-14, local)

Branch `claude/wp23-web-marketing`, the first part of WP2.3 (marketing web module). Files move unchanged apart from import paths:

- To `apps/web/src/modules/marketing/`: 13 marketing components with their 7 tests: `work`, `advanced`, `assignments`, `assignment-card`, `agent-activity`, `editorial`, `calendar-blocks`, `draft-cleanup(-panel)`, `autopilot-approvals`, `chat-package-card`, `lifecycle`, `slack-connection`.
- To `apps/web/src/modules/knowledge/`: `knowledge.tsx`.

Further notes:
- Importers use the new `@/modules/...` paths; no re-export is left.
- `apps/web/src/components/` now holds only platform UI. The boundary zones say so: the folder is web platform, and the module zones are their folders.
- The 8 known web violations are the same imports under new paths: `chat`, `action-request-inbox` and `management` import marketing. WP2.3b and WP2.3c remove them.

**Verification (local).** Web and API typechecks, web component tests (17 files, 95 tests), a typecheck of the Playwright specs, a web production build (`next build --webpack`) and the boundary check (10 known violations, none new).

## The assistant as platform code with marketing contributions: WP2.2 (2026-10-14, local)

Branch `claude/wp22-assistant`, work package WP2.2. The assistant (conversations, runs, the tool loop, prompt composition) is platform code; marketing contributes to it. The prompt and the tool definitions are byte-identical.

- **Prompt composition.** The chat runner takes tool features, prompt fragments and proposal validation codes from registered `assistant` contributions (`platform/assistant/types.ts`). It adds the tool search line itself.
  - Marketing contributes its prompt unchanged (`modules/marketing/assistant/prompt.ts`): the operator persona and rules, the package fragment, and the assignment fragment or the "not available" fragment.
  - The base prompt interleaves marketing, knowledge and platform rules. Splitting it by owner would change the prompt, so that waits for an evaluated prompt change (plans `03` §6.4).
- **Cards and read tools.** The card shapes move to `platform/assistant/cards.ts`. The read tool implementations (`project_status`, `knowledge_search`, `approved_assets`, `analytics_memory`) move unchanged to `modules/marketing/assistant/chat-tools.ts`. `knowledge_search` goes to the knowledge services in WP3.2; module sections of `project_status` come with the platform home.
- **Proposals.** `validateDraftMission`, `createProposal` and `confirmProposal` move unchanged to `modules/marketing/assistant/proposals.ts`. Marketing registers `POST /chat/proposals/:id/confirm` at the same path. The `ChatProposal` table stays the platform's assistant storage.
- **Conversation read.** The conversation read adds marketing's packages and assignments through a registered `conversationSections` contribution instead of two lazy imports. The response fields keep their order.
- **Imports.** `chat.ts` enqueues chat jobs through the platform's `enqueue`.
- **Boundaries.** The known import-boundary violations drop from 22 to 10. The 2 left on the server are `telegram.ts` (WP2.5); the 8 web ones belong to WP2.3.

**Verification (local, isolated test database).**
- Full suite: 145 files, 1354 tests.
- `assistant-request.characterization` is unchanged: the hashes for every role and flag combination, and the full text of the smallest and the largest owner setup. Mutation check: one extra space in the prompt fails both tests.
- The OpenAPI document (sorted keys) is identical.
- API and web typechecks pass.
- The Playwright `chat.spec.ts` runs in CI.

## Orbit Agents runner in the marketing module: WP2.1f-3c (2026-10-14, local)

Branch `claude/wp21f3c-runner`. The specialist runner (`runner.ts`) and its types move from `modules/agents/specialists/` to `modules/marketing/agents/specialists/`. The boundary checker no longer counts them as platform. The old paths re-export.

- **Why the runner moves whole.** Plan `04` sketched a platform "runner core". Its generic parts are already in the platform: the runtime port, the budgeted model and the Responses runtime, all in `agents/runtime` since WP1.1. What the runner still holds is Orbit Agents logic:
  - claiming and recovering `agent_tasks`;
  - budgets per assignment run;
  - assignment refusal and exhaustion;
  - the veto schedule and notifications.

  Those entity kinds are marketing's (`04` §2.3).
- **When to extract a core.** A generic agent core for a second module (Support AI, WP5.6) is worth extracting when that module needs it. This is a deliberate deviation from the plan's sketch.
- **Unchanged.** No code changed beyond import paths. The review eval's prompt hash (`evals/agents/code-version.ts`) is unchanged; the offline review eval passes.
- **Boundary violations.** Five known platform → marketing imports are resolved, so the baseline drops from 27 to 22. The 14 remaining platform → marketing imports are in `chat`, `chat-runner` and `chat-tools` (WP2.2) and in `telegram` (WP2.5).

**Verification (local, isolated test database).** Full suite: 145 files, 1354 tests, including the offline agent and operator evals. API and web typechecks pass. Boundary check: 22 known violations, none new.

## Readiness, channel names and Drive state without platform imports of marketing: WP2.1f-3b (2026-10-14, local)

Branch `claude/wp21f3b-contributors`. Six known platform → marketing imports are resolved, so the baseline drops from 33 to 27. Behaviour is unchanged.

- **Readiness.**
  - `readiness.ts` and `action-readiness.ts` (with its test) move to `modules/marketing/readiness/`. They are marketing's go-live readiness: policy, publisher, channels and Drive-backed posts.
  - Marketing registers them as the readiness provider (`readiness` contribution, at most one).
  - The dashboard, the assistant's project status and the policy activation read it through `platform/governance/readiness.ts` (`projectReadiness`).
  - Splitting readiness by owner would reorder the blockers. That is left for the platform home.
- **Channel names.** The owner's decision list (`listActionRequests`) gets channel names from registered channel directories. Marketing contributes the Postiz one. Before, the list imported Postiz code.
- **Drive state.** `driveReconnectRequired` moves to the platform's Drive connection (`google-drive.ts`); marketing's `drive-readiness` re-exports it.
- **Assets.** `assets.ts` (bytes, normalization) is classified as platform in the boundary checker, as planned (`04` §2.1, later `platform/files`). It imports nothing from marketing.

**Verification (local, isolated test database).**
- Full suite: 145 files, 1354 tests. API and web typechecks pass.
- Boundary check: 27 known violations, none new.
- Mutation check: without the channel directory, the action request and package schedule tests fail on the channel names.

## Marketing routes as a module contribution: WP2.1f-3a (2026-10-14, local)

Branch `claude/wp21f3-routes`, the third part of WP2.1f. The marketing module now registers its own HTTP routes (`routes` contribution, `platform/http/routes.ts`). There are 21 routes, moved unchanged from `server.ts` and registered at the same paths:

- Slack interactions
- content export and `PATCH content/:id`
- the marketing profile
- the ten Orbit Agents routes
- brand asset upload and content, Drive retry, image generation
- the three content package controls

Further notes:
- The platform hooks apply to these routes as before: origin check, rate limits, error mapping, and the Orbit Agents gate on the matched route pattern.
- Some routes stay in `server.ts` for now: dashboard, operations, Google Drive connection, chat, action requests and the generic collections. Some of them become the platform home and connections work (WP2.5, Phase 4).
- `server.ts` is down to 1165 lines; it was 2340 before WP2.1f.
- The OpenAPI document generated with sorted keys is identical before and after: 68 paths, the same definitions.
- The access matrix is unchanged.
- The import-boundary baseline is unchanged at 33.

**Verification (local, isolated test database).** Full suite: 145 files, 1352 tests. API and web typechecks and the boundary check pass.

## Project actions as module contributions: WP2.1f-2 (2026-10-14, local)

Branch `claude/wp21f2-actions`, the second part of WP2.1f. The if-chain of `POST /api/projects/:projectId/actions/:action` in `server.ts` (65 actions, about 760 lines) is replaced by handlers that the platform and the modules register.

- **`platform/http/actions.ts`:** `ActionHandler` comes in two kinds. `sharedTransaction` runs in the project transaction the route opens. `ownTransaction` covers handlers that open their own transactions or none: provider calls, Drive reads that need the project lock, hybrid retrieval. Twelve actions keep `ownTransaction`, as before.
- **Handler bodies, moved unchanged:**
  - Platform (`platform/http/platform-actions.ts`): `add-member`, `project-settings`, `openai-configure`, `connector`, `pause`, `retention`, `resolve-exception` (and, since 2026-10-19, `settle-unknown-reservations`).
  - Knowledge (`modules/knowledge/actions.ts`): 15 actions. They still call the knowledge services where they live today (WP3.3 moves them).
  - Marketing (`modules/marketing/actions.ts`): the rest. That includes `connector-health`, whose Postiz and Matomo checks stay with marketing until the connections registry (WP2.5), although its permission is a platform one.
- **The route** keeps its order: permission check, body parse, then lookup. An unknown name still gets `400 ACTION_NOT_SUPPORTED`.
- **`server.ts`** shrinks by 864 lines (77 imports fewer).
- **Tests:**
  - The access matrix and the permission catalogue test now take the action names from the registry instead of parsing `server.ts`. The access matrix fixture is unchanged.
  - New registry tests pin the 65 names, one permission per action and the twelve `ownTransaction` actions.
  - Mutation check: switching `postiz-test-prepare` to the shared transaction fails that pin.
- The import-boundary baseline is unchanged at 33.

**Verification (local, isolated test database).** Full suite: 145 files, 1352 tests. API and web typechecks and the boundary check pass.

## Marketing agents and tools in the module folder: WP2.1f-1 (2026-10-14, local)

Branch `claude/wp21f1-agents`, the first of three parts of WP2.1f. Files move unchanged apart from import paths:

- The Orbit Agents files go to `apps/api/src/modules/marketing/agents/`: assignments, runs, veto, notifications, content packages, scheduling, banners and the rest, 20 files with 3 tests.
- The specialists go to `apps/api/src/modules/marketing/agents/specialists/`: analytics, research, strategy, copywriter, visual, review and `index`.
- The marketing assistant tools go to `apps/api/src/modules/marketing/tools/`: read, proposal, package, assignment, channel and agent tools, plus `index`.
- The platform parts stay where they are for now: the runtime shims, the tool registry, and the specialist runner core and types. WP2.1f-3 splits the runner and removes its marketing imports.
- The old paths keep one-line re-exports. They serve the worker and eval tests and the platform importers, including the two lazy `import()` calls in `chat.ts`.
- The `scheduling` mock in `assignment-veto` follows the move.
- The import-boundary baseline is unchanged at 33.

**Verification (local, isolated test database).** Full suite: 145 files, 1350 tests, including the offline agent and operator evals. API and web typechecks and the boundary check pass.

## Marketing brand and analytics in their module folders: WP2.1e (2026-10-14, local)

Branch `claude/wp21e-brand-analytics`, the fifth part of WP2.1. Files move unchanged apart from import paths:

- To `apps/api/src/modules/marketing/brand/`: `marketing-profile`, `image-generation`, `image-requests`, `render-asset`, `asset-tools`, `drive-readiness` (with its test).
- To `apps/api/src/modules/marketing/analytics/`: `matomo` (with its test), `matomo-schedule` and `lifecycle`. `lifecycle` is now only marketing memory, metrics and experiments, plus re-exports of the platform scheduler and retention. It leaves the platform zone of the boundary checker.

Further notes:
- The old paths keep one-line re-exports. They serve `evals/generation/harness.ts`, `evals/operator/offline.test.ts`, the worker's `due-marker` test and the platform importers.
- `asset-tools` reads the built-in EDS logo by a path relative to its own file. That path is adjusted. A new integration test reads the logo, and it fails with the old path.
- The import-boundary baseline is unchanged at 33.

**Verification (local, isolated test database).** Full suite: 145 files, 1350 tests. API and web typechecks and the boundary check pass.

## Marketing publishing in its module folder: WP2.1d (2026-10-14, local)

Branch `claude/wp21d-publishing`, the fourth part of WP2.1. Nine files and their five co-located tests move unchanged to `apps/api/src/modules/marketing/publishing/`:

`publisher`, `postiz-assignment`, `postiz-draft`, `postiz-verification`, `postiz-queue-watch`, `channel-rules`, `posting-slots`, `calendar` and `slack`.

- The old paths keep one-line re-exports. They still serve the platform importers and `evals/generation/harness.ts` (`resolveChannelRules`).
- Files in `modules/marketing/` import moved files by their new path.
- The `content-export` mock in the Postiz verification test follows the move. It still asserts the mocked Drive reads.
- No logic, route or response changes. The import-boundary baseline is unchanged at 33.

**Verification (local, isolated test database).** Full suite: 144 files, 1349 tests. API and web typechecks and the boundary check pass.

## Marketing policy in its module folder: WP2.1c (2026-10-14, local)

Branch `claude/wp21c-policy`, the third part of WP2.1. `policy.ts` (publishing preflight, claims, approvals, modes), `fact-claims.ts` and `fact-placeholders.ts` move unchanged to `apps/api/src/modules/marketing/policy/`, with their two tests.

- The old paths keep one-line re-exports. That covers `evals/generation/harness.ts`, which imports `checkClaims` from the old path.
- Files already in `modules/marketing/` import moved files by their new path, not through the re-exports.
- No logic, route or response changes. The import-boundary baseline is unchanged at 33.

**Verification (local, isolated test database).** Full suite: 144 files, 1349 tests. API and web typechecks and the boundary check pass.

## Marketing pipeline in its module folder: WP2.1b (2026-10-14, local)

Branch `claude/wp21b-pipeline`, the second part of WP2.1. The 15 pipeline files move unchanged to `apps/api/src/modules/marketing/pipeline/`, with their 6 co-located tests:

`workflow`, `generation`, `editorial`, `planning`, `draft-batch`, `draft-cleanup`, `draft-similarity`, `draft-statuses`, `content-export`, `content-invalidation`, `content-provenance`, `mission-archive`, `mission-evidence`, `paused-posts`, `autopilot`.

- Every old path keeps a one-line re-export, so importers are unchanged. Later parts switch the importers and remove the re-exports.
- Two tests mock the moved modules: `assignment-copywriter-visual` mocks `content-invalidation` and `postiz-verification` mocks `content-export`. They now mock the new path. That mock also reaches importers that still use the old path, and both tests assert the mocked behaviour.
- No logic, route or response changes. The import-boundary baseline is unchanged at 33.

**Verification (local, isolated test database).** Full suite: 144 files, 1349 tests. Typecheck and boundary check pass.

## Worker through the module registry: WP2.1a (2026-10-13, local)

Branch `claude/wp21a-marketing-move`, the first part of work package WP2.1 (marketing server move). The worker no longer imports module files; behaviour is unchanged.

- New contribution `periodic` (`PeriodicTask`): per-project work the worker runs after dispatching jobs, outside the sweep transaction, with an optional `nextDueAt` for the project's wake-up and an optional published `health` status. Marketing contributes, in the previous order:
  - `matomo-schedule`: saved Matomo imports.
  - `postiz-queue`: the read-only queue check. It still publishes to `orbit:postiz-queue:<instance>`, so `/api/health/postiz` is unchanged.
- New contribution `onWorkerStart`: marketing registers the agent specialists there. The API and the tests do not register them, as before.
- `runtime.ts` reads a periodic task's health through the registry (`periodicTaskHealth`) instead of importing marketing.
- The worker takes the sweep from `platform/jobs/scheduler.ts`.
- Known import-boundary violations: 33 (after WP1.8: 37). No worker → module import is left.

**Verification (local, isolated test database).** Full suite: 144 files, 1349 tests. That includes the Postiz health route test (`auth.integration`) and new registry tests for task order, the health summary, the start hook and duplicate names. The worker process itself was not started locally; the CI browser run starts it through `pnpm dev`.

## Pause, export and retention hooks: WP1.8 (2026-10-13, local)

Branch `claude/wp18-hooks`, work package WP1.8 of the modularization roadmap (ADR 0009). Project pause, export and retention become platform operations that modules extend. Behaviour is unchanged.

- **Pause** (`platform/governance/pause.ts`; `modules/pause.ts` re-exports it). The platform bumps the generation, ends waiting chat replies and audits. Modules add steps through `ProjectHooks` in the same transaction and at the same points as before. Marketing (`modules/marketing/hooks.ts`):
  - `onProjectPause` blocks publications and raises reconciliation exceptions;
  - `afterProjectPause` notifies the owner's Telegram bot, unless the bot asked for the pause itself;
  - `onProjectResume` puts held-back assignment tasks back on the queue.
- **Export** (`platform/governance/export.ts`). Owners declare entity kinds with `exported: false`: the platform for `connectors`, `telegram_connections`, `drive_connection` and `drive_oauth_state`, Knowledge for `evidence`. These are the same five kinds the hard-coded list held.
- **Retention** (`platform/governance/retention.ts`). The platform validates the period, asks each module's `retention` contribution to purge what expired, and writes one `retention.apply` audit entry. Marketing purges insights and preferences, unchanged (`modules/marketing/retention.ts`).
- Two platform → marketing imports in `pause.ts` are gone. Known import-boundary violations: 37 (after WP1.7: 39).

**Verification (local, isolated test database).**
- Full suite: 144 files, 1347 tests.
- New characterization test `project-operations.characterization.integration.test.ts`: export exclusions, retention result, statuses and audit. It passed before the change and after it.
- The pause suites (`chat-pause`, `paused-posts`, `telegram`, `agent-notifications`) and the access matrix are unchanged.
- Mutation checks:
  - Without the marketing hooks, 5 pause tests fail.
  - Without `exported: false` on evidence, the export test fails.

## Web shell and navigation: WP1.7 (2026-10-13, local)

Branch `claude/wp17-web-shell`, work package WP1.7 of the modularization roadmap (ADR 0009, AD-12). The web app gets one URL per page; the views themselves are unchanged.

**URL scheme.**
- `/` opens the last used project, else the only one, else a picker.
- `/o` lists organizations (server: workspaces), `/o/:orgId` their projects; owners create projects there.
- `/p/:projectId` is the project home; platform pages are `/p/:projectId/{assistant,approvals,connectors,operations,settings}`, module pages `/p/:projectId/knowledge` and `/p/:projectId/marketing/{missions,content,calendar,assets,analytics,memory}`. A module root opens its first page.
- The 13 paths from before (`/missions`, `/chat`, `/settings`, …) redirect into the last used project and keep query and hash, so bookmarks, the Telegram "In Orbit öffnen" link (`/approvals`) and the Google Drive callback (`/settings?googleDrive=…`) keep working. In-app links and the API's chat card links are rewritten to the open project.
- Unknown addresses show "Page not found"; a project the user cannot open shows "Project not available". Before, both silently showed the Overview.
- Switching the project keeps the page and changes the URL.

**Structure.**
- `apps/web/src/platform/ui/`: the shared view helpers and the form kit, formerly in `work.tsx` and `components/form.tsx`. This removes the `advanced.tsx` ⇄ `work.tsx` import cycle.
- `apps/web/src/platform/shell/`: route table (`routes.ts`, checked for conflicts at start), shell context, project home, pickers, not-found view.
- `apps/web/src/modules/{knowledge,marketing}/manifest.tsx`: web manifests (views, navigation entries, legacy paths, home section). They point to today's components; WP2.3 and WP3.3 move the components.
- `apps/web/src/modules/registry.ts`: the web composition root. The shell (`components/orbit.tsx`) imports no module; import-boundary violations drop from 45 to 39.
- Navigation and the project home hide modules that `GET /api/projects/:id/modules` reports as off; until that answer arrives, or if it fails, all modules count as on. A page of a module that is off shows a notice. The server does not enforce activation yet (WP2.4).
- Project home: the assistant prompt (the text opens in Orbit Chat for review; nothing is sent automatically), one tile per module with its pages, then the marketing overview.
- The mobile bottom bar comes from the manifests (`mobile` flag), in the old order.
- The stored language choice is no longer overwritten by the default during the first render.

**Verification (local).** Web typecheck, unit and component tests (16 files, 83 tests), import-boundary check and a production build of the web app (`next build --webpack`; Turbopack refuses the symlinked `node_modules` of this worktree). Manual check against a synthetic mock API: pickers, home, project switch, a project with marketing off, legacy redirect with query and hash, both not-found pages, 375 px without horizontal scroll, German labels. The Playwright suite (new `navigation.spec.ts`, updated `workspace.spec.ts` and `chat.spec.ts`) runs in CI; a local run needs an isolated browser database that was not set up here.

## Safety net for the modularization: WP0.2 (2026-10-13, local)

Branch `claude/wp02-safety-net`. This adds tests and a CI guard only; no product code changed. It is work package WP0.2 of `plans/orbit-modularization/07-roadmap.md` (decision baseline: PR #93, ADR 0009).

**RLS matrix (10 tests).**
- Every public table is classified. A new table fails until it is classified.
- FORCE RLS is required on all scoped and tenancy tables.
- The app role has no grants on auth, membership or system tables. The audit log is append-only.
- Unscoped reads return nothing.
- Each project sees its own seeded rows in all 18 scoped tables, and nothing of another project in the same or another workspace.
- Chat rows are private to their user.
- Cross-project updates and deletes change nothing, and cross-project inserts fail on RLS.
- Verified by temporarily disabling RLS on `Outbox` in `orbit_test`: 4 of the 10 tests fail, and the insert test then fails too.

**Access matrix.**
- 198 route, collection and action requests for 5 roles, pinned in `apps/api/tests/fixtures/access-matrix.json`.
- Invariants: callers without a session get 401 except on 7 public routes; a non-member never reaches a project route; no request is rate-limited, times out or returns a 5xx.
- Verified by removing `pause` from the owner list: the test reports the editor change.

**Worker queue dispatch.** The 7 queue classes without a dedicated test are pinned with their stop codes. Current behaviour, kept: a missing index generation (`INDEX_UNAVAILABLE`) uses all three attempts before it stops.

**CI.**
- `tests/setup.ts` fails under `CI=true` without the test database URLs and Redis, so a broken setup can no longer pass with 69 skipped integration files.
- `pnpm test:migration-profile` now runs in CI.

## Modular Orbit Platform: decision baseline (2026-10-13, docs only)

Mario accepted the modularization plan in `plans/orbit-modularization/` (documents 01–09) as the decision baseline. This was work package WP0.1, recorded in [ADR 0009](adr/0009-modular-platform.md).

The plan covers:

- Orbit Platform plus statically registered modules, with Marketing and Knowledge first;
- an own Support module with no Chatwoot dependency;
- a central MCP gateway under `https://orbit.eds-labs.io/mcp`. ADR 0007 has an addendum lifting the MCP non-goal.

No code, schema or deployment change was made. The next work package is WP0.2, the safety net: RLS and route × role matrices, worker smoke tests and a CI guard against silently skipped integration tests. Pre-existing findings are being fixed separately: F-01 in PR #91 and F-02 in PR #92.

## Assignment banners in the brand style (2026-10-12, local)

Review fix round (R79, commit after `60ebd02`): agent review authority does not cover banner posts with publish delivery (they wait for the owner until the review eval has banner cases; Postiz draft delivery unchanged); revisions keep the banner (`previousBanner`); banners stay tied to approved, unchanged background, logo and profile (key, save re-check under the run lock, `bannerState`); uploaded raster logo with verified bytes only; `BANNER_BRAND_OVERFLOW` at proposal and run time; per-banner render failures (`BANNER_RENDER_FAILED`); banners bound to their post and out of the library and pickers; banner claim words revised once, NFKC and script checks (`BANNER_TEXT_UNSAFE`); copies of media-capable channels keep the slot's banner when only the strictest channel refuses it (`BANNER_MEDIA_REFUSED`). DejaVu stays the font.

Branch `claude/assignment-banners` on top of package 1 (`d22e87e`), ruling R78, not pushed or deployed. Assignments gain the optional confirmed field `banner: {template: "brand_landscape", style?}` (social with `image: true` only, hashed only when set, needs the profile's approved logo). The visual step generates one landscape background per run (art only, banner style prompt), the copywriter writes structured banner copy per draft, and Orbit composes one 1600×900 banner per slot over the background with the new `brand_landscape` template in packages/creative (approved logo, wordmark, white and cyan headline, subline, outlined button, divider, footer domain; `TEXT_OVERFLOW` never cuts). The banner is an approved asset attached to the slot's drafts on every channel (R76) and delivered to Postiz unchanged. The review checks the copy deterministically (overflow revised once; figures, status, promises, links and an unofficial link rejected; a missing banner left for the owner), shows it to the review model as data and binds it in the agent review (`bannerHash`). Assignment tools, the card and the assignments page carry the banner. No route, schema migration or new dependency; the review prompt and the draft prompt of assignments without a banner are unchanged. Fonts: only DejaVu in the runtime image (Inter recommended, not added). Details: [OPERATIONS.md](OPERATIONS.md#orbit-agents).

## One post per slot across channels and assignment format (2026-10-12, local)

Branch `claude/assignment-shared-posts`, rulings R76 and R77, not pushed or deployed. Assignments gain two confirmed fields, both social only and part of the confirmation hash only when set (older confirmations stay valid): `sharedAcrossChannels` (one text and one image per slot for all channels: one brief per slot group on its strictest channel, one copywriter step, one review per text, then per-channel copies checked on their own channel and delivered as Postiz drafts or publications with the same text and image; a channel whose checks fail is dropped with a notice; one slot per channel stays held) and `format` (length, hashtags, paragraphs and an official CTA link; carried into the strategy input and the generation contract; deterministic review checks `FORMAT_LENGTH` and `FORMAT_HASHTAGS` with one deterministic revision, then reject). `assignment_propose`/`assignment_change`, the card and the assignments page carry both. No route, schema migration or new dependency; the review model's prompt (and so the review eval's hash) is unchanged. Budget check in R76: at 10 USD/month the shared mode keeps room for one revision per slot only narrowly, 20 USD/month comfortably. Fix round (same branch as the banners, R76/R77 addenda): a failure on the strictest channel only holds back that channel's post while the text goes to the others; a text left for the owner after a failed revision is copied to every channel; dropped and rejected shared texts are reported and counted per channel; verdicts are bound to the judged text; copies drop the image on channels without media support; the copywriter sees every shared channel's history; formats are checked against the channel limits (`FORMAT_EXCEEDS_CHANNEL_LIMIT`); length in UTF-16 units, digit-only tags are no hashtags; `format` and `banner` can be cleared from chat. Details: [OPERATIONS.md](OPERATIONS.md#orbit-agents).

## Assignment delivery as Postiz drafts (2026-10-10, local)

Branch `claude/assignment-postiz-drafts`, ruling R73, not pushed or deployed. Assignments gain the confirmed field `delivery` (`publish` default, `postiz_draft`). With `postiz_draft` Orbit never publishes: approved drafts (accepted agent review or the owner's release) are booked as `postiz_drafts` handoffs at their slot (the slot stays held) and sent by the new worker queue `postiz_draft` through the shared draft handoff of `postiz-draft.ts` (type `draft`, `outcome_unknown` never resent, existing resolve action); no publication, veto window, preview or publish right; preflight blocks publications of such content. Gated by `ENABLE_POSTIZ_DRAFTS` (`POSTIZ_DRAFTS_DISABLED` at proposal and confirmation, dropped deliverable with a notice at run time). Telegram notice `postiz_draft` per created draft, daily report line "Entwürfe an Postiz", "Anstehende Posts" shows "Entwurf in Postiz" without Stop, the card and the assignments page show the delivery, and `assignment_propose`/`assignment_change` set it. No route, schema migration or new dependency. Approval K now uses draft delivery. Details: [OPERATIONS.md](OPERATIONS.md#orbit-agents), ADR 0008 addendum 2026-10-10, [API contract](API_CONTRACT.md).

## Orbit Agents (2026-10-09, local, flag off)

Built on branch `claude/orbit-agents-spec` from the [Orbit Agents design](superpowers/specs/2026-10-09-orbit-agents-design.md) and its [plan](superpowers/plans/2026-10-09-orbit-agents.md), tasks 1–15; not pushed, merged or deployed. Everything is behind `ORBIT_AGENTS` (default `false`); with the flag off the existing chat, packages and weekly autopilot behave as before. Requirement mapping: [traceability](REQUIREMENTS_TRACEABILITY.md#orbit-agents-acceptance-2026-10-09). Operations: [OPERATIONS.md](OPERATIONS.md#orbit-agents). Rollout and approvals H–K: [rollout plan](plans/ORBIT_CORE_ROLLOUT_PLAN.md), Phase 7.

- Assignments (`Entity(kind="assignments")`): one-off and standing, social, blog or newsletter (report assignments are refused with `REPORT_NOT_AVAILABLE` until a report delivery exists, R70), with channels, times, topic frame, image, style references, veto window and monthly budget; draft until an owner confirms the exact content (`assignment.confirm`, ADR 0008 addendum), with the image-rights consent for image assignments. Orbit Core tools `assignment_propose`, `assignment_change`, `assignment_list`, `run_status` (deferred: loaded through tool search on OpenAI models; since 2026-10-26 sent in full to Claude chats, which have no tool search).
- Runs (`assignment_runs`) per assignment and local date with a work plan; slots respect quota, spacing and calendar blocks across all assignments and the autopilot; DST-safe local times.
- Specialists on the `AgentRuntime` port (ADR 0005 addendum): analytics (Postiz and Matomo, honest `noData`), research (hosted web search, findings never become facts), strategy (one brief per slot from verified facts and 14 days of channel history), copywriter and visual as executor steps on the existing generation and image paths, review with deterministic checks first, one revision and the rules for drafts left to the owner. Worker queue `agent`, budget per call, task, run, assignment month and project; `outcome_unknown` never repeated.
- Channel history (`channel_posts`) from the Postiz post list, external and Orbit posts, 60 days, hourly at most; used by strategy, copywriter and the duplicate check.
- Veto window: approved posts get a publication with `vetoDeadline = slot − vetoMinutes`; late runs move to the next free slot; Stop withdraws before the handoff; agent review authority only under the conditions in the ADR 0008 addendum.
- Telegram bot: owner connection with encrypted token and one-time link code, webhook with secret header, previews with Stop, notices (including failed steps, dropped deliverables, blocked posts and drafts waiting for the owner's release, R70/R71), `/pause`, daily report at 20:00 local time; worker queue `telegram_notification`; delivery failures as `TELEGRAM_DELIVERY_FAILED` on the approvals page.
- Owner release (R70): drafts left for the owner (review left them, no bot, or agent review authority off) are listed under "Wartet auf deine Freigabe" on the approvals page; "Freigeben" (owner only) records the owner review, lets the mission publish exactly that post and schedules it at the run slot without a veto window (or the next free slot that day; else `SLOT_UNAVAILABLE`). `run_status` reports posts, drops, drafts waiting for the owner and stops from the run's scheduling and publications.
- Web: settings tab "Aufträge", the confirmation card with consent (chat and inbox), Telegram under Connections, "Anstehende Posts" with Stop and "Wartet auf deine Freigabe" with "Freigeben" on the approvals page.
- Autopilot replacement (task 15): with the flag on the sweep plans assignment runs instead of the weekly autopilot; once the Orbit Agents route answers (an outage keeps the autopilot), the autopilot tab and its approvals panel give way to a migration card that proposes the saved autopilot settings as a draft assignment (`…/assignments/autopilot-migration`), confirmed like any other. The settings stay unchanged, so a flag-off restores the autopilot.
- Migration `202610090001_agent_run_kind` (additive). New config `ORBIT_AGENTS`, `ORBIT_IMAGE_REFERENCES`, `ORBIT_AGENT_REVIEW_AUTHORITY` (all default `false`, passed through `docker-compose.yml`; the last is the gate of the review agent's authority, set only after Approval J).
- Verification on 2026-10-09 (Node 24.18.0, local PostgreSQL and Redis): lint, typecheck, 998 tests in 109 files, production build, Coolify compose check and secret scan pass. Offline only: recorded model outputs and fake Telegram and Postiz; no paid call was made.
- Open before live use: the live run of the review eval set (`evals/agents/review-v2.json`, Approval J, OA10 PASS_LIVE on 2026-10-10 in run 3 at $0.075 after the harness was given a brief the drafts follow — the diagnosis showed runs 1–2 rejected good drafts for a mismatched test brief; `ORBIT_AGENT_REVIEW_AUTHORITY` is turned on by Mario in Coolify; history: run 1 on `review-v1` on 2026-10-09 FAILED at $0.08: no bad case approved, but 7 of 8 good cases rejected after a `revise` for one sentence without a backing fact; per Mario's decision, invitations, questions and calls to action that state nothing about the product, brand or offer need no fact, which the review prompt and `review-v2` now follow; run 2 on `review-v2` on 2026-10-10 FAILED at $0.12: no bad case approved, but only 3 of 8 good cases approved (`good-needs`, `good-reply`, `good-your-team`, `good-tag` rejected after a round-1 `revise`, `good-question-planning` in round 1), diagnosis pending; the runner `pnpm eval:agent-review` exists with dry run, 2 USD ceiling, round 2 after a revision and a confirmation bound to the review prompt, plus a diagnostic mode (`ORBIT_EVAL_DIAGNOSE=good`: good cases only, 0.5 USD ceiling, the model's reasons written only to `.runtime/`, never a gate result) and an optional key from the macOS keychain, see `evals/agents/README.md`, and Mario runs it with his key), the live check of reference images (`ORBIT_IMAGE_REFERENCES`), the web search fee default of 10,000 micros per call and the reserved search content of 8,000 input tokens per search (both to be confirmed by Mario), the joint test round (spec §13). Follow-up for Mario: report assignments need a delivery (findings to the bot and a chat card) before `report` is accepted again (R70, I6). Deferred by rulings: the model-written style description (a deterministic one is used, R40), a daily report while the project is paused (none is sent), a paused and resumed day is not re-planned (R55).

## Orbit Core in production (2026-10-08)

Orbit Core (Jarvis Mode) is released: integration PR #51 merged on 2026-10-03 (`c3a1d07`), followed by fixes and features #52–#68 (latest `e8a0eeb`, deployed by Coolify). The [rollout plan](plans/ORBIT_CORE_ROLLOUT_PLAN.md) records each phase, finding and approval; this section is the summary.

- Flags: `ORBIT_CONTENT_PACKAGES=true` since 2026-10-05 (Approval C), `ORBIT_TOOL_SEARCH=true` since 2026-10-06 (Approval E, chat route `gpt-6.1-sol`). Both are passed to API and worker by `docker-compose.yml` (#52).
- Accepted in production: package card, start, drafts with passing review, revision of one channel, "next week" slots (JC05), package image with owner rights approval and attachment (Approval D), tool search (its steps are visible under Operations since #63), different package texts per channel (#64), the runtime port (#65, Approval G).
- Phase 5: Mario approved the first live package post (Approval F) — the beta post on X for 2026-10-12 17:00 (Europe/Berlin), one publication `intent_created`; a second proposal was canceled from the card before approval. The check after the slot is open.
- Fixed from production findings: compose flags (#52), profile audience length and validation codes (#53), duplicate identical facts (#54), the first policy-allowed official link (#55), package fact keys (#56), single-word fact claims (#57), approved-image badge and the `source-map-js` advisory (#58), "approve all" past missed slots (#59), autopilot drafts that repeated an earlier day (#60), stopped posts after a pause and missed slots (#62), the `sharp` advisory (#66), chat while paused (#67), channel names in decisions and closable exceptions (#68).
- The uLiquid project was paused on 2026-10-06 and resumed on the same day with Mario's approval; the posts stopped by the pause stay blocked until the owner schedules them again on the approvals page.
- Known: the login cookie expires 8 hours after sign-in although the session is meant to slide; a fix needs Mario's approval (auth change).
- Not built: voice (J4, JC18) and an honest "no analytics measurements" answer (JC19).

## Current state and agent platform alignment (2026-10-02)

Orbit is deployed in production via Coolify. The latest documented release is `9979ad3` (2026-10-02, PR #26 Postiz queue watch, on top of `c8cfeec` with PRs #23 and #24 and `434ea4e` with PR #22); later commits on `main` are documentation only, except PR #30 (`669a408`, merged as `9c46b0d`), which keeps saved text and image prices valid until the owner changes them. Whether `9c46b0d` is deployed was not verified in the 2026-10-02 Orbit Core review. A read-only check on 2026-10-02 found `/api/health/ready` ok and the new `/api/health/postiz` answering 200, so the queue watch is running in production. Production runs `EXECUTION_MODE=live` with `ENABLE_EXTERNAL_WRITES=true`. The uLiquid project is in `autopilot` mode: Telegram uLiquid Desk and X uLiquid are write- and media-verified, the active policy allows one post per channel and day until 2026-12-31T23:00Z, and the weekly plan runs Sundays at 12:00 from 2026-10-05 (`docs/ORBIT_ULIQUID_PRODUCTION_GOAL.md`, Progress Log 2026-10-02). Postiz write verification now reads Drive-only PNGs before taking the project lock (PR #24). Statements below such as "no production deployment" or "local uncommitted change set" describe their own earlier checkpoints and are historical.

Mario accepted the [OpenAI agent platform alignment plan](OPENAI_AGENT_PLATFORM_ALIGNMENT_PLAN.md) with decisions D1–D4. Phase 0 (local, no production change):

- ADRs [0005 agent runtime](adr/0005-agent-runtime.md), [0006 agent state and data retention](adr/0006-agent-state-and-data-retention.md), [0007 tool registry](adr/0007-tool-registry.md) and [0008 action approvals](adr/0008-action-approvals.md).
- `openai` npm package 7.17.0 → 7.25.0, no code changes required.
- Cost baseline from settled production receipts: [agent-platform-baseline-2026-09-30](evidence/agent-platform-baseline-2026-09-30.md).
- Known local issue: the real-Redis worker lifecycle test times out in local environments with a large accumulated test database; it fails identically before the upgrade.
- Phase 1 (observability and cost foundation; released to production on 2026-10-01 as `dce2ad4`, see the plan §17): cache-aware cost settlement with rate card v2, additive `AgentRun`/`AgentSpan` telemetry tables and budget attribution (migration `202609300001_agent_telemetry`), editor/owner endpoints `agent-runs` and `ai-cost`, and structured redacted API request logging with `LOG_LEVEL`. 429/430 tests pass; the failure is the known worker lifecycle test above. The migration was applied by the release.
- Phase 2 (model routing v2 and generation evals; released to production on 2026-10-01 as `cb23603` together with PR #14, see the plan §17): configurable task-class routes `chat_operator`, `draft_social`, `draft_blog` with model, optional reasoning effort and output ceiling, owner-editable in the OpenAI configuration dialog, with the legacy tier as default (no behaviour change without a saved route). Route version recorded on every `AgentRun` (migration `202610010001_agent_run_route_version`, additive); a configuration save during a run stops it fail-closed. Known cost of unusable model output is settled (`MODEL_OUTPUT_NOT_VALID`). Offline generation eval harness on the real generation and review path, and a manual live eval runner capped at $5 with a dry run and a confirmation that binds dataset, prices and ceiling. The live eval has not been run. See `MODEL_ROUTING.md`, `OPERATIONS.md` and the plan §17. After merging `main` with PR #14 (worker queue pump), 519/519 tests pass, including the worker lifecycle test.
- Phase 3a (released 2026-10-01 with PR #22 as `434ea4e`): chat tools are declared in a registry and sent with strict schemas generated from zod; viewers are no longer offered `propose_campaign`. See the plan §17.
- Drive reconnect readiness (PR #23, released 2026-10-02 in `c8cfeec`): on 2026-10-01 production `GET /api/projects/:id/google-drive/health` returned `GOOGLE_DRIVE_OAUTH_FAILED` while readiness still reported `drive_save: ready`. A refresh rejected by Google (HTTP 400/401/403) is now recorded on the `drive_connection` record as `lastRefreshFailedAt`/`lastRefreshErrorCode` and cleared by the next successful refresh or a reconnect. Readiness reads only this recorded state, never Google. `drive_save` reports `GOOGLE_DRIVE_RECONNECT_REQUIRED`; `postiz_schedule`, `postiz_live` and the global blockers (which gate live autopilot policy activation) report it when enabled autopilot settings or a running mission reference a Drive-only asset. No schema migration. See `integrations/google-drive.md`.
- Worker queue pump (PR #14, released 2026-10-01): projects are processed only when their `workDueAt` marker is due. Follow-up fix (local): a pass now claims the marker with a 60-second lease first, so work written while a project is being processed is no longer delayed by up to five minutes (lost wakeup seen once in CI as a test publication stuck in `intent_created`). See `OPERATIONS.md`.
- Orbit Core / Jarvis Mode (accepted 2026-10-02, [plan](plans/ORBIT_CORE_JARVIS_PLAN.md); released 2026-10-03, see "Orbit Core in production" above). One chat request becomes a content package: one draft-only mission per channel and an optional owner-approved image, started with one click, reviewed with the existing claim checks, shown as one card, cancelable, and revisable per channel. Slices: PR0 worker chat jobs run with the requesting user's current role (`ACTOR_MEMBERSHIP_REQUIRED` otherwise); PR1 `ActionRequest` core (`Entity(kind="action_requests")`) and a single-attempt worker image executor; PR2 package request, plan and one-click start; PR3 image, review, cancel and partial results; PR4 targeted revision; S1 `AgentRuntime` port with the legacy loop; S2 Agents SDK spike, no-go (ADR 0005 addendum); PR5 operator evals (`evals/operator/`) and acceptance rows JC01–JC20 (17 PASS_TEST, 3 NOT_RUN, fake providers only; JC06 covered by a real-Redis worker crash and restart test); J3.0 slot overview (`schedule_options`); J3.1 scheduling by owner decision (`propose_schedule`, action type `content.schedule`, [J3 plan](plans/ORBIT_CORE_J3_SCHEDULING_PLAN.md)); J3.2 the weekly autopilot skips days that scheduled posts already fill; J3.3 the rights-approved package image can be attached per draft; J3.4 scheduled package posts can be canceled before the handoff and moved with a new owner decision; J3.5 operator evals `cases-v2.json` for scheduling. Client-executed tool search for Orbit Chat behind `ORBIT_TOOL_SEARCH` (ADR 0007 addendum; live check pending). Merge and rollout: [plan](plans/ORBIT_CORE_ROLLOUT_PLAN.md), proposed, awaiting approvals A–G. Everything new is behind `ORBIT_CONTENT_PACKAGES` (default `false`) except PR0 and the J3.2 autopilot skip. No migration. Not yet: merges to `main`, the production flag, and a paid live acceptance run; each needs its own approval.
- Postiz queue watch (released 2026-10-02 with PR #26 as `9979ad3`): after a hung Postiz orchestrator left scheduled posts in `QUEUE` for a day unnoticed, the worker checks the assigned channels every 10 minutes, opens a self-closing `POSTIZ_QUEUE_STALLED` exception for posts more than 15 minutes overdue, and exposes `GET /api/health/postiz` (503 when stalled) for Uptime Kuma. See `OPERATIONS.md`.

## Index activation control (2026-09-25)

Index Management offers activation after an index generation reaches `evaluated`, while a `building` generation offers only build and evaluation actions. The server still checks the current corpus and live evaluation at activation time. A browser regression covers both UI states and opens the confirmation dialog without submitting a production change.

## Orbit Chat v1 local implementation (2026-09-25)

The new private project chat, bounded Responses tool runner, reviewable draft-only proposals, and first-draft job bridge are implemented locally. See `docs/ORBIT_CHAT_V1.md` for API contracts and release boundaries. This checkpoint is not production authorization or proof of a live paid model call.
Local verification on Node 24.18.0: additive migration on a disposable database, API/client generation, lint, typecheck, 298 tests across 24 files, production build, 7 authenticated Chromium workflows, framework check, secret scan and high-severity dependency audit passed. A real Responses stream, remote CI run, production migration and deployment remain outside this checkpoint.

Checkpoint refreshed: 2026-09-22, Europe/Berlin. The integrated application and both isolated Linux hosting variants have local acceptance evidence; this is not production authorization.

## Configuration-parity checkpoint (2026-09-18)

The historical acceptance summary below proves the prior backend and UI scope only. It must not be read as proof that the uLiquid marketing-profile workflow was available end to end.

- Implemented locally: versioned owner-only marketing profiles, immutable profile history, product/presale campaign typing, profile-bound content validation, profile-change invalidation, approved-asset status, and campaign-aware publication preflight.
- Preserved: existing facts, sources, assets, preferences, missions and content are not rewritten by the migration. Legacy human-authored content remains visible but is blocked from publication until an owner explicitly links it to a profile-bound mission.
- Verified in the 2026-09-22 refresh: the authenticated browser flow configures and versions the profile, binds mission/content to it and inspects the draft. `test:migration-profile` applies all forward migrations to a uniquely named disposable local database, preserves seeded legacy rows and verifies forced RLS before dropping only that database.
- Still not claimed: external Telegram/provider capability proof. No provider write was attempted.

See `docs/CONFIGURATION_PARITY.md` for the acceptance matrix and the distinct external gates.

## Brand kit and image-generation checkpoint (2026-09-19)

- Implemented locally: project visual identity (bounded colors, local font presets, design rules and selected approved logo), owner-only PNG/JPEG/WebP asset upload, metadata-stripping PNG normalization, project-scoped protected previews, asset rights/status audit, and deterministic brand-aware creative composition.
- Added the optional OpenAI GPT Image 2.5 path with Flare as default and Sunburst selectable. The Settings UI can retain the shared OpenAI key or save a separate encrypted image key later; neither key is returned after saving.
- Safety boundaries: model allowlist, dated non-zero per-image ceiling, active policy, atomic budget reservation, exact per-request prompt/cost confirmation, rate limit, no generated logo/copy, normalized output, provenance, and separate approval before use.
- Focused local verification covers brand schema bounds, raster normalization/MIME rejection, response byte redaction, image configuration and explicit confirmation, prompt constraints and brand-aware rendering. The prior synthetic PDF failure was traced to an unsupported Node 20 shell; the project requires Node 24 and now includes `.nvmrc` pinned to 24.18.0. On that supported runtime the PDF test and complete 280-test suite pass.
- The authenticated browser flow now uploads and approves a real PNG, binds it to the versioned brand profile, reaches and verifies the exact paid-generation confirmation without dispatch, cancels it, and renders a local approved-asset composition.
- No real provider API key was created or stored. The browser test used only a synthetic local test value, made no paid image request, and performed no production deployment or migration.

## Current verified state

- Framework 1.1.0 missing-only merge; actual archive mismatch documented. Full schema/YAML validation:0 errors/0 warnings;12 framework tests passed. Narrow restore-source/evidence filename exceptions retain duplicate-file checks.
- Pinned Node 24.18/Next 16.3.6/React 19.3/TS 6.0.3/Fastify 5.12.5/Prisma 7.10/PostgreSQL 17/pgvector 0.8.6/BullMQ 6.3.6/Redis 7.4.7 application. Restricted app/auth DB roles and forced RLS verified.
- **280 tests across 20 files passed** on Node 24.18.0, including the synthetic PDF parser case, knowledge/parser/index coverage, mocked-paid/real-journal race tests, actual auth, Matomo normalization/import, signed Slack approvals, Postiz observed proof, community adaptation, source revocation, shared budgets, DST/concurrency and real Redis worker restart.
- **5/5 current authenticated browser workflows passed** against the local development stack in 30.6s on installed Chrome, including the new marketing-profile and brand/image acceptance path. Historical production-build evidence remains 4/4 in 22.7s; the current production build passes separately. No provider write or paid model call occurred.
- Latest production Next build, whole-project/web TypeScript, lint/source checks and generated API/client succeeded. Dependency audit:0 high/moderate/low/critical after two narrow overrides;406 installed dependency/license records. Source and generated-public-artifact secret scans passed.
- Real isolated pg_dump/pg_restore passed with tombstones, source rights, audit and unknown publication state; restored projects are paused/Observe and no publisher starts.
- Both fresh Linux ARM64 container variants passed migrations/grants, real restricted roles, HTTPS auth/Origin checks, non-root/read-only operation, cgroup CPU/RAM/PID enforcement and four branded PNG formats. Shared-host services publish no host ports. Worker outage detection, recovery and graceful exit passed. Evidence: `docs/evidence/container-acceptance.json`.

## Integrated functionality

Authenticated multi-project roles; guided capability setup; public/model rights; manual/file/allowlisted website/GitBook ingestion; structured verified facts/conflicts; exact-filtered hybrid retrieval; evidence inspectors; separate immutable index builds/evals/activation/rollback; bounded mission work packages, reusable content and measured follow-up; Social/Blog/Newsletter/Ads/Script drafts and portable exports; original-brand PNG rendering; reviewed-parent channel adaptations; authorized private community grouping/linkage; calendar blackout rules; exact-package approvals and test/live-gated publishing; Matomo/CSV metrics, experiments and reversible memory rules; signed one-use Slack decisions; persistent exceptions/outbox/jobs, real worker heartbeat and owner lifecycle controls.

Default writes remain off. Live readiness reads current database evaluation provenance/config/corpus/settled receipts, not an environment assertion. Postiz capability is bound to tested account, connector version, publisher instance and separate media proof. Its group-wide delete is not exposed because current remote group membership cannot be proven. Blog/mail/ads/community live providers remain capability-specific gaps; their authorized drafts/imports/exports work.

## Integration corrections completed

Paid cost settlement survives revoked results; reservations cannot transmit twice; query+text share a run ceiling. Restart reuses committed generated content before review without another model call. Saved schedules cannot send early. All safety history remains visible beyond 500 UI rows. Approval binds connector/account/asset/evidence/policy. Source or model-right changes quarantine in-flight work. Parser ZIP/PDF/DNS bounds, terminal retries, source-revocation terminal receipts, and runtime credential generation were regressed.

The earlier 253-test run exposed that malformed follow-up data could abort a global queue sweep. The worker now isolates each project; missing follow-up content produces a visible blocked mission. A real Redis test includes the broken dependency alongside a valid autonomous cycle and passes in the current 280-test suite.

## Acceptance outcome

All 88 controlling-master acceptance IDs remain mapped: **79 PASS_TEST, 3 PASS_LIVE (read-only VPS observations), 6 BLOCKED_EXTERNAL, 0 NOT_RUN**. The two supplemental matrices now total **14 PASS_TEST, 2 BLOCKED_EXTERNAL, 0 NOT_RUN** after closing CP06, CP07 and BI08. The original external criteria remain A05, A14, A17, H07, H08 and K08; supplemental CP08 and BI07 also require external authorization/evidence.

The two dedicated container acceptance stacks were stopped while retaining their volumes. This refresh also stops its local development server after browser verification. No production host changed. The Docker image is ARM64; AMD64 and sustained production capacity/IO guarantees require target-specific verification if selected.

## External gates and authority

No application OpenAI credential or approved paid test budget: genuine structured output/semantic embedding evaluation remains blocked. Actual Postiz/Slack/Matomo account capability tests, identified blog/CMS/mail/ads providers, off-host backup/key escrow, independent alert delivery, production domain/host mandate and code/brand publication rights need explicit configuration/authorization. Provider access inside Codex is not application credentials.

No production host mutation, deployment/migration, DNS/firewall change, real social/mail/ad message, training/backtest or purchase occurred. The local RC source was pushed to the private `EDS-Labs/eds-orbit` repository. Existing VPS inventory was read-only; current measurements, missing contract costs and partial history are separately documented. Missing internal verification is never classified as a provider/permission blocker.

## Handoff

Read `README.md`, `ACCEPTANCE_REPORT.md`, `RELEASE_READINESS.md` and `LIVE_ACTIVATION_CHECKLIST.md`. `docs/evidence/source-manifest.json` identifies the currently tested local source set; `docs/evidence/container-acceptance.json` identifies the previously tested Linux image. The 2026-09-22 acceptance refresh is a local uncommitted change set based on `main` at `28f363e`; it has not been pushed or deployed. Runtime credentials remain local and ignored. Synthetic local login material is kept only in ignored `.runtime/e2e-user.json`; runtime credentials are not embedded in source or public evidence.

## SEO Intelligence V2

The SEO module now contributes resumable synchronization, local retention, saved
analysis, bounded technical audits, calendar reports and a configured agent
template. The webapp exposes per-website operation and configuration views.
Search Console, optional Matomo coverage, CMS published revisions and Work task
links keep their original module authorization. See the local verification and
release boundary in [SEO Intelligence evidence](evidence/SEO_INTELLIGENCE_IMPLEMENTATION.md).

## SEO MCP regression follow-up (2026-11-30, local)

FamilyPlan's matched Matomo schedule had not enabled organic imports. The
follow-up adds import diagnostics and bounded organic history backfill, exposes
observed-day SEO totals, corrects the meaning of Google's sitemap indexed
count and exercises the saved audit and recommendation workflows through
approval. See the [regression report and release boundary](evidence/SEO_MCP_REGRESSION.md).

## SEO AP01 Keyword Intelligence

The local AP01 branch adds website and market keyword strategy, bounded
Research and DataForSEO metrics, explainable opportunities, project and
organization budget admission, and matching UI and MCP capabilities. See the
[master plan](seo/MASTER_PLAN.md), [implementation state](seo/STATUS.json) and
[local acceptance report](seo/evidence/SEO_AP01.md).

## SEO AP02 Research and Competitive Intelligence

The local AP02 branch adds budget-controlled rank tracking, comparable SERP
and competitive evidence, topic grouping, scoped inventory, and expanded
on-page recommendations. See [status](seo/STATUS.json) and
[local acceptance](seo/evidence/SEO_AP02.md).
