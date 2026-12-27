# Module catalog — V2

Baseline: 23533105, reviewed 2026-12-01. The target catalog is implemented in
`packages/module-contracts/src/catalog.ts`; runtime implementation and physical
ownership remain validated in ServerModule + ModuleContributions. Metadata is not
proof of independent activation: see phase acceptance evidence.

Each module defines its sidebar area, display order and entry mode in its
`navigation` metadata in the shared catalog. `BUSINESS_AREAS` supplies the German
and English area labels. `PLATFORM_NAVIGATION` places the project and system
destinations. The web shell resolves those assignments after applying effective
availability and route features. The `group` column below serves product
administration. Route `navGroup` identifies the owning module or platform group
for route validation and contributed views.

| Key | Responsibility / existing source | Baseline → target tables or capability | Group |
| --- | --- | --- | --- |
| crm | finance/client-records, counterparties, document-revision | FinanceCounterparty, CrmCompany, CrmContact, ClientDocument, ClientDocumentVersion | sales-commerce |
| sales | finance/sales/service, pdf | FinanceIssuerRelease, FinanceSaleOffer, FinanceSaleOrder, FinanceSaleLine, FinanceDelivery, FinanceIssuedInvoice | sales-commerce |
| finance | finance ledger, payments, intake, extraction, reports, exports, FX | FinanceAccount/Category/CostCenter/Mailbox/Document/DocumentRevision/Invoice/InvoiceLine/Payment/PaymentAllocation/JournalEntry/JournalLine/EntryCounter/Recurring/FxRate/Export/PaymentNotice | finance-contracts |
| inventory | project-owned warehouses, location topology, stock and reservation operations | InventoryWarehouse, InventoryStockLocation, InventoryArticleStockLocation, FinanceStockItem, FinanceStockMovement. Reservation counters retain the existing Sales-line references. | sales-commerce |
| purchasing | AP02 supplier profiles, sources and buying draft preparation | PurchasingSupplier, PurchasingSupplierGroup, PurchasingSupplierNumber, PurchasingSupplierSource, PurchasingSourcePrice, PurchasingPriceListEdition, PurchasingPriceListEntry, PurchasingOrderDraft and PurchasingOrderDraftLine. Independent entitlement and opt-in per ADR 0031. | sales-commerce |
| logistics | finance/shipping/service, carrier and supplier dispatch | FinanceShipment, FinanceTrackingEvent, FinanceReturnCase, LogisticsDirectFulfillment | sales-commerce |
| contracts | finance/contracts, contract-reminders | FinanceContract, FinanceContractRevision, FinanceSubscription, FinanceLicenseSeat, FinanceSubscriptionPeriod | finance-contracts |
| customer-portal | finance/shipping/portal | CustomerPortalMember, CustomerPortalGrant; explicit grants over owner-contributed objects | service-customers |
| hr | work/operations/personnel | WorkHrGrant, WorkEmployee, WorkAttendance, WorkTimeCorrection, WorkAbsence | people-operations |
| assets | work/operations/equipment, reminders | WorkEquipment, WorkEquipmentEvent | people-operations |
| quality | work/operations/quality | WorkInstructionRevision, WorkQualityCheck, WorkQualityMeasure | people-operations |
| work | initiatives, milestones, tasks, personal capture, project allocation time, PM | WorkInitiative/Milestone/TaskCounter/CountChange/TimeEntry/Task/ChecklistItem/TaskDependency/Comment/Attachment/TaskWatcher/Event/PmState/PlanProposal/PmFinding/PmReport/CodingRun/Handoff | projects-collaboration |
| collaboration | work meetings, team-chat | WorkMeetingSeries, WorkMeetingSession, WorkMeetingDecision, WorkChatRoom, WorkChatMessage | projects-collaboration |
| analytics | native Analytics manifest/contributions; independent collector and PostgreSQL store | opt-in separately licensed site administration, ingestion and reporting; [implementation guide](../ANALYTICS.md) | marketing-communication |
| marketing | existing marketing manifest/contributions | campaigns, content workflow, brand/media assets, analytics; reuse existing ownership | marketing-communication |
| social | existing social manifest/contributions | provider accounts, native publishing/scheduling | marketing-communication |
| ads | existing ads manifest/contributions | ad accounts/provider infrastructure; planned placeholders must not appear in menus | marketing-communication |
| webmail | existing webmail manifest/contributions | mailbox access/UI, mail intake; WorkMailIntake remains here | marketing-communication |
| knowledge | existing knowledge manifest/contributions | knowledge management; retrieval engine remains Platform | knowledge-content |
| cms | existing cms manifest/contributions | content types, entries, publishing, delivery API | knowledge-content |
| support | existing support manifest/contributions | tickets, inboxes, customer communication; not repair/warranty service | service-customers |
| seo | existing seo manifest/contributions | websites, organic search performance, audits/recommendations; retained additional module | marketing-communication |
| issues | existing issues manifest/contributions | issue intake/triage; retained additional module | projects-collaboration |
| service | future repair/warranty/service orders | **planned, not registered**, logistical returns stay Logistics | service-customers |
| representatives | future independent representative/commission module, EOP #46 | **planned, not registered**, no Inventory requirement | sales-commerce |
| commerce | Orbit integration for external sales channels | Opt-in module with installation, account, channel and discovery authority plus the v1 channel-profile stream. [AP06.02](../erp/requirements/orbit-erp-ap06/AP06.02.md) | sales-commerce |

## Shared Platform responsibilities

Existing platform directories own tenancy/auth/users/roles, project containers, module
registration/activation, entitlements, files, audit/events, notifications/realtime, queues,
HTTP/API/MCP infrastructure, agents/assistant, AI provider/model governance, integrations,
configuration/feature flags and shell/design primitives. System administration already
has installation/organization/project sections; extend those rather than create a paid
System business module. Platform must import no business implementation.

Basic ingestion and retrieval remain shared Platform capabilities. The management-only
`reindex`, `index_evaluation` and `index_evaluation_set` queues are Knowledge contributions;
manual and managed batches recheck Knowledge rights before new paid transmission.

FinanceDelivery is a Sales fulfilment document; Logistics owns carrier shipments and
tracking, not the sales delivered-quantity snapshot. FinanceInvoice is the accounting
receivable; FinanceIssuedInvoice is the issued Sales document. Both keep historical IDs.
Client document business ownership is CRM, binary storage remains Platform Files.
Marketing media assets are distinct from operating Assets. Contracts license seats never
grant Orbit product access. Private tasks retain one Work task domain in this iteration;
a separate personal task store is explicitly rejected.

## Future scope checked against Orbit Work

Read EOP tasks #40–46 on 2026-12-01 via the connected Orbit Work read interface:
#40 article/GTIN/barcode/pricing/imports; #41 warehouses/bins/serials/batches/expiry;
#42 purchasing/supplier orders and partial receipts; #43 costs/margins/valuation;
#44 picking/packing/sets/BOM/drop-shipping; #45 optional inventory AI agent;
#46 independent representatives and versioned commissions, invoice/payment corrections.
These are todo tasks, not implemented product capabilities. Preserve SKU/reference IDs,
Inventory movement and reservation contracts, CRM supplier identity, Sales/Finance event
identity and explicit agent approvals so these can be added later. No V2 feature is
implemented merely to satisfy the module extraction.

## Standardized manifest projections

The shared catalog owns stable identity, localized name/description, group/version,
entitlement key, installation flag, project scope, required/optional relationships and
implemented/planned status. Server manifests declare tables/entity kinds/permissions;
`registeredModuleManifests()` derives actual API routes, configuration sections, workers,
periodic jobs, events, contributions and MCP/agent capabilities from registered handlers.
Organization owners can inspect that projection via the module-catalog endpoint.

`registeredWebModuleManifests()` derives serializable UI routes/navigation and settings
from web contributions bound to the same catalog. React components are never imported
into the API. Organization/project activation and effective availability are runtime
projections, never second handwritten product lists. Planned modules have no bound
implementation, usable route or menu entry. Existing Marketing media `/assets` collection
is distinct from the equipment API `/assets/equipment`; the equipment UI root is `/assets`.
