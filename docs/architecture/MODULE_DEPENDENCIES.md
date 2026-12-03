# Module dependencies

Status: target decisions for Modular Architecture V2; executable graph is validated by
module-contracts at registration. Optional contracts are not activation dependencies.

## Hard dependencies

Preserve existing Marketing → Knowledge dependency. All extracted module shells must
be independently activatable where they have usable standalone operations. Common
business-partner references are a narrowly bounded CRM public capability; access to a
reference does not implicitly grant CRM management, customer records or document access.
Sales, Finance and Contracts must not silently activate or license the full CRM module.
Future Commerce will require defined Sales/Inventory integration capabilities, but is
not a registered production module. Representatives will not depend on Inventory.

## Optional integrations

| Caller | Public provider contract | Missing provider behavior |
| --- | --- | --- |
| Sales | CRM partner references; Inventory stock/reservation; Finance issued-document posting | service sales without stock; accounting handoff pending without Finance; no invented posting |
| Purchasing | CRM minimum partner identity; Inventory concrete articles and purchase units; shared Finance currency definitions | supplier profiles remain usable independently; sources and prices need Inventory access; definitions alone do not enable Finance |
| Purchasing | CRM minimum identity, Inventory article eligibility and unit versions | Supplier profiles remain available with Purchasing alone. Article sourcing and new sourced drafts require the relevant Inventory read access. |
| Finance | CRM partner references; registered partner-integrity extension | existing financial records remain readable, no duplicate partner master |
| Logistics | Sales fulfilment positions; Inventory returned stock | current pilot accepts Sales-linked shipping only; unavailable new integration actions explicitly denied |
| Contracts | CRM released versions/audience; Finance reconciliation | business contract/managed seats distinct from posting and Orbit licensing |
| Customer Portal | CRM documents, Sales offers, Logistics shipment/return providers | each missing source denies/hides its objects, never grants internal membership |
| Quality | CRM released document reference; Work corrective task | local corrective-action lifecycle without Work; source document release remains enforced |
| Collaboration | Work task conversion | meetings/chat work; task conversion unavailable |
| Work | HR attendance summary via registered contribution | allocation tracking works without HR; reconciliation unavailable, never duplicate attendance |
| SEO | CMS publishing and Work task handoffs | existing optional integration behavior retained |

Import edges may represent optional contracts and must not be copied blindly into
`dependsOn`. Boundary checks allow only declared provider `contract.ts` entrypoints;
no direct foreign table reads. Platform-owned contribution ports break runtime cycles.
Module groups are presentation categories and never dependency or commercial bundles.

## Contract invariants

Every operation receives server-derived Scope and the existing scoped transaction.
Keep workspace/project filters, composite references and source object permissions.
Mutations preserve approvals and idempotency; source IDs and content hashes prevent
same-key/different-payload replay. Only immutable issued Sales snapshots cross into
Finance. Credits reference the original source invoice. No generic ERP adapter layer.

## Executable ownership graph

`scripts/boundaries.json` allows the following public backend contract imports:

```mermaid
flowchart LR
  Sales --> CRM
  Sales --> Inventory
  Sales --> Finance
  Purchasing --> CRM
  Purchasing --> Inventory
  Purchasing --> Finance
  Finance --> CRM
  Purchasing --> CRM
  Purchasing --> Inventory
  Contracts --> CRM
  Contracts --> Finance
  Logistics --> Sales
  Logistics --> Inventory
  CustomerPortal --> CRM
  Quality --> Work
  Collaboration --> Work
```

The platform owns `business-partner-extension`, `customer-objects` and attendance
contribution ports and imports no business implementation. Composition roots register
providers. CRM financial-default validation, portal source objects and Work attendance
reconciliation therefore introduce no reverse static dependency. Finance subscription
reconciliation is orchestrated by Contracts through the Finance public contract.

Logistics currently supports Sales-linked shipments only; deactivation of Sales preserves
history/lookup reconciliation but denies new unsupported fulfilment. This bounded pilot
restriction is explicit and does not create an automatic Sales purchase or activation.

AP02 adds independently entitled Purchasing (ADR 0031). Installation is opt-in and
existing internal license grants are preserved. Supplier profiles, sourcing, source
price revisions and purchasing drafts keep their own scopes. Inventory remains the
authority for quantities and holds, and Finance remains the accounting authority.
The existing Logistics return port does not authorize supplier receipts or returns.
