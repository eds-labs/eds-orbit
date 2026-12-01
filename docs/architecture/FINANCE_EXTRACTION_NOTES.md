# Finance domain extraction — implementation notes

Baseline: `23533105`. Local branch `codex/orbit-modular-architecture-v2`.
No production migration, deployment, paid carrier operation or license rollout.

## Ownership

| Owner | Implementation | Physical tables (names and existing IDs retained) |
| --- | --- | --- |
| CRM | `modules/crm/{client-records,counterparties,document-revision,contract}.ts` | FinanceCounterparty, CrmCompany, CrmContact, ClientDocument, ClientDocumentVersion |
| Sales | `modules/sales/{service,pdf,contract}.ts` | FinanceIssuerRelease, FinanceSaleOffer, FinanceSaleOrder, FinanceSaleLine, FinanceDelivery, FinanceIssuedInvoice |
| Inventory | `modules/inventory/{service,contract}.ts` | FinanceStockItem, FinanceStockMovement |
| Logistics | `modules/logistics/{service,carrier,customer-objects}.ts` | FinanceShipment, FinanceTrackingEvent, FinanceReturnCase |
| Contracts | `modules/contracts/{service,reminders,payment-notices}.ts` | FinanceContract, FinanceContractRevision, FinanceSubscription, FinanceLicenseSeat, FinanceSubscriptionPeriod |
| Customer Portal | `modules/customer-portal/{service,routes}.ts` | CustomerPortalMember, CustomerPortalGrant |
| Finance | Existing journal, payments, intake, financial documents, reporting, export and accounting configuration; `contract.ts`, `payment-notice-record.ts` | Remaining Finance tables, including FinancePaymentNotice and new FinanceDocumentHandoff |

`FinanceDelivery` is Sales fulfilment, not a carrier shipment: it freezes delivered
positions used for issuance. Physical packages/tracking/returns belong to Logistics.
Reservation totals remain on existing Sales lines and Inventory stock, updated in one
project transaction through the Inventory contract. No duplicate stock ledger exists.

CRM owns the canonical partner ID. Customer and supplier are independent roles on the
same row. Existing financial defaults stay physically on that row for compatibility;
Finance supplies a registered validation/deletion-integrity extension. CRM imports no
Finance implementation. Finance consumes bounded partner-reference projections, not a
foreign Prisma delegate. Contracts orchestrates its own subscription source; Finance
owns payment reconciliation, so Finance does not import Contracts.

## Public communication and dependency direction

- Sales -> CRM partner references; optional Inventory stock/reservation operations;
  optional Finance posting/settlement. Services use the existing shared money package.
- Finance -> CRM identity/accounting references. CRM -> platform-registered optional
  Finance integrity extension, not a static import or a required paid module.
- Contracts -> CRM references/document binding and optional Finance reconciliation.
- Logistics -> optional Sales fulfilment contract and Inventory stock-return contract.
- Portal -> CRM contact/company identity and platform-registered source providers.
  Portal no longer queries Sales, CRM document, or Logistics tables directly.
- Customer object providers remain in their owners and are registered once by the
  composition root. Each lookup checks source module availability, current release,
  company and project. Offer acceptance stays pinned to its released revision.
- No new future Commerce/service/representative implementations or connectors.

Legacy Finance import files are finite compatibility re-exports only. They are assigned
to the new owner by the boundary checker; production registration uses the new manifests.
Legacy HTTP URLs retain behavior but register under the new owner. Calling an old
`/finance/sales` URL cannot bypass disabled Sales. Canonical CRM/Inventory APIs are also
available. Canonical UI roots are `/crm`, `/sales`, `/inventory`, `/logistics`, `/contracts`
and `/customer-portal`; previous bookmarks redirect through the shared shell.

## Common references are not broad CRM authorization

Common partner references expose only names/IDs and accounting matching/default fields
needed by an already-authorized business operation. They do not expose CRM documents,
contacts or mutation delegates. Finance has a narrowly scoped `partner-references` endpoint
for selecting existing identities and creating a name-only shared partner with Finance
write authority; extra CRM fields are rejected, and full CRM editing remains CRM-gated.
Released document reference metadata is a narrowly
bounded existing capability: it checks effective CRM read permission and source audience,
returns a pinned version/hash, and never bytes or drafts. Document binding changes its
reader audience and therefore additionally requires current CRM availability, write
permission, document ownership and exact released version. Module permission never grants
access to another tenant or an external customer's ungranted object.

## Licensing and lifecycle

Every extracted route belongs to its own module and sensitive read/write/settings
permissions. Existing owner/editor defaults are retained; customer-access administration
and issuer disclosure still require the project owner. Extracted service gates use the
platform authoritative enforcement. Contract reader restrictions and responsible-person
approval remain separate object checks. Managed contract license seats have no effect
on Orbit product entitlements. A new approved contract can consist of explicit confirmed
text and a deadline without a CRM attachment. Optional document ID/version must be supplied
together; attaching one still requires source availability, release, ownership and audience
checks. This permits standalone Contracts subscriptions/seats without Finance or CRM UI.

Service-only sales lines have no stock item and need no Inventory activation. Financial
category and issued Finance invoice references are nullable. Issuance freezes the same
PDF and business snapshot even when Finance is absent; the response explicitly reports
pending accounting. Activation of Finance enables the explicit accounting handoff, which
requires Finance write permission. `FinanceDocumentHandoff` records the stable source
identity/hash and unique Finance posting. Identical concurrent/repeated invoice or credit
handoffs return the same posting; conflicting content fails. The later handoff changes
only `invoiceId`, not issued PDF, amount, recipient or historical snapshot.

Already issued Sales PDFs and released CRM file versions have explicit audited recovery
routes. They revalidate current membership, module permission and exact released object.
They do not authorize new writes. Portal source withdrawal and revocation during file IO
remain authoritative.

Carrier bookings keep persisted intent and stable provider reference before IO. Ordinary
booking remains denied when Logistics is off. An explicit recovery endpoint
`POST /api/projects/:projectId/finance/shipping/:id/reconcile` revalidates the actor,
requires a previously transmitted `booking`/`uncertain` state and performs **lookup only**.
Absent/unknown lookup cannot issue a new booking. Captured lease settlement may persist
an already transmitted result despite later deactivation, preserving reconciliation and
preventing duplicate purchases. No real carrier is configured by this change.

## Migration and rollback limits

`202612010002_modular_sales` adds partner roles and FinanceDocumentHandoff and relaxes
nullable service/accounting references. Existing tables, IDs, foreign keys, FORCE RLS,
immutable snapshots and historical audit action names remain. The handoff table has
composite tenant foreign keys and SELECT/INSERT grants only. Issued invoices grant UPDATE
only on `invoiceId`; application accounting linkage is idempotent and immutable business
fields retain restricted grants.

`202612010004_contracts_optional_attachment` makes only the approved contract source
attachment pair nullable and enforces both-or-neither with a database check. Existing
composite source foreign keys and approval snapshots remain unchanged.

An old image can read existing goods records, but cannot necessarily handle newly created
service-only/null-accounting records or attachment-free approved contract revisions.
Rollback must inspect/quiesce those records or use
a forward fix. Do not drop columns or erase handoff receipts/history. Production rollout
requires separate backup, approved schema hash and owner approval.

## Limits and remaining acceptance

The existing Logistics pilot creates Sales-linked packages; standalone carrier shipments,
warehouse V2, purchasing, item variants expansion and warranty/repair are not invented.
Without Sales, Logistics history remains readable and fulfilment choices degrade to an
empty list. New Sales-linked shipping requires its source capability. Full standalone
Logistics input requires a later explicit domain contract.

Module root views reuse existing design primitives. Sales and Inventory no longer share a
management screen; Contracts labels its licenses as managed business licenses. The central
validation document records actual test/build/browser status. Local passing tests do not
establish commercial enforcement rollout, real-carrier acceptance or jurisdictional invoice
compliance. Review independent-role, expiry/revocation and migration matrices before release.

## Local validation checkpoints (2026-12-01)

- Finance backend regression, Sales/operations, Customer Shipping and Finance UI unit suites: **342/342 tests in 34 files**, latest broad run.
- Independent Sales/Inventory/CRM/Contracts, delayed accounting handoff, restricted source grants and Logistics recovery are covered by `sales-operations.integration.test.ts` and `customer-shipping.integration.test.ts`.
- `customer-object-registry.test.ts`: three checks prove dependency unavailability is omitted from discovery, direct access still fails, and unrelated conflicts are not swallowed.
- TypeScript root and web checks passed locally. Full Sales/operations browser acceptance passed, including issued PDF, HR approval, equipment and Quality workflow plus 30 route/viewport snapshots. The standalone Contracts browser is tracked in the central evidence document.
- Additional assigned platform review guards notification creation, immediate delivery, digest collection and each external retry by the registered business owner. Platform safety notices continue. Current recipient checks, payload filtering immediately before each channel and captured send outcomes remain explicit. Four new entitlement/transport regressions and existing notification/proactive suites passed after old fixtures explicitly enabled their Work/Support source modules (75 tests across seven files in the latest combined targeted runs).

The root evidence document remains authoritative for full-repository checks and any later changes.
