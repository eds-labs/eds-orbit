# AP02.2 — Sales customer management

Status: partial. Sales owns the customer profile and group and uses the existing CRM identity contract. Sales access works in a project with CRM and Finance disabled.

- `SalesCustomerProfile` references the legal partner by project and ID. Supply, manufacturer and legacy CRM tags are independent. The profile stores a stable immutable project-local customer number, customer start date, legal form, industry, website, optional register number, group and active lifecycle.
- A transaction-locked counter and database uniqueness serialize numbering. Customer group code is immutable and case-normalized. Groups can be archived. Existing assignments remain readable and updates cannot newly assign an archived or foreign group.
- `/api/projects/:projectId/sales/customers` supports paginated, deterministically sorted results, filters and optimistic changes. The picker returns only shared identity. `/sales/customer-groups` keeps scoped group management separate. Writes do not update a historical document, grant CRM access or create an accounting customer.
- The Sales workspace includes responsive search, status/group filters, group administration, and a shared draft for quick and full edit.

## Verification

- `sales-customer-master.integration.test.ts` passed both cases on PostgreSQL, including Sales-only access, same and foreign scope IDs, parallel number allocation, pagination, stale writes and archive preservation.
- `ap02-sales-customers.spec.ts` passed in the isolated Chromium shell. It registers an existing partner, creates a group, preserves the quick draft in full view, saves, archives the group and keeps the historical assignment. Desktop 1280 px and mobile 320/390 px were checked.

## Open requirements

- Native customer numbering and explicit assignment of a sourced legacy number use the same project-local sequence and immutable native reference. Finance owns its distinct debtor and creditor numbers. Automatic legacy role conversion remains open.
- Optional registry jurisdiction and authority are now available on the Sales profile. Document projections for legal data remain open. Purchase, Finance and Sales records need their respective authorized tax reference contracts and snapshot policies.
- KUN-015 needs an explicit data purpose, legal basis and retention decision. KUN-041 through KUN-045 need Finance-owned credit exposure, dunning, bank and mandate policies. KUN-051 is implemented with a Sales-owned reusable territory and a versioned optional assignment. KUN-068/069 need a governed consent and newsletter-status source.
- The customer table currently offers server-side sorting and responsive rows. Persistent customer columns and expanded identity, address and contact sections depend on the shared partner projection.

## Native follow-up

The [profile field integration test](../../../apps/api/tests/sales-customer-profile.integration.test.ts) passed two cases. It verifies an ISO leap-day customer date, bounded optional legal form and industry text, an HTTP(S) website, explicit clears, independent Sales/CRM licensing, same-session Sales downgrade and project isolation. The [native Chromium case](../../../apps/web/tests/ap02-sales-customers.spec.ts) edits the same stable profile from quick to full view, saves and reopens its fields, and verifies the four values after group archival. [Full editor](../../evidence/ap02/sales-customer-profile-fields-1280.png).

KUN-005, KUN-007, KUN-008 and KUN-009 are verified for the native profile. Jurisdiction-specific tax semantics and the consent or other restricted Finance contracts still require their owning scope. KUN-015 requires a documented purpose, authorization and retention policy.

## Sales employee and commercial register

Sales owners can select one current eligible project Sales owner or editor using the existing effective membership directory. Sales readers can see an eligible assignment; editors cannot write the field. Version checks cover changes and explicit clearing. A member whose effective Sales access ends is displayed only as unavailable. User deletion clears the link. A customer's assignment grants no additional access and belongs to Sales. Representatives and territories have independent models.

The customer profile stores optional commercial register country, authority and number. The country uses the existing international alpha-2 catalog. Either text field can be omitted or cleared without removing the others. Existing number-only profiles and private customers remain valid. Registration details are Sales profile metadata. Issued documents keep their existing snapshots.

[Sales assignment API](../../../apps/api/tests/sales-customer-master.integration.test.ts) · [Sales registry API](../../../apps/api/tests/sales-customer-profile.integration.test.ts) · [Customer conditions browser](../../../apps/web/tests/ap02-sales-customer-conditions.spec.ts) · [Customer profile browser](../../../apps/web/tests/ap02-sales-customers.spec.ts).

[Customer register at 390 px](../../evidence/ap02/ap02-customer-register-390.png).

## Customer numbering and sales territories

Sales owners can configure a prefix and minimum width on the existing project-local customer counter. Creation freezes the applied display number. Native integer numbers, current references and historical formats continue to resolve. An optional legacy number uses a separately labelled lookup value. An operator previews a batch of up to 100 mappings by exact current profile number. Saving requires exact profile ID, version and confirmation. A collision, missing profile or stale version refuses the whole batch. A replay of an applied exact mapping preserves its state. Source legacy data still needs an operator-supplied mapping.

A project owner manages reusable Sales territories with a normalized stable code, display name, version and archive state. Sales editors can optionally select one active territory on a customer profile. The profile preserves a historical archived assignment until it is explicitly cleared or replaced. Territory membership is organizational metadata with no effect on access, pricing, addresses, representatives or existing documents. Territory name changes are reflected in the current master read.

[Numbering integration](../../../apps/api/tests/sales-customer-profile.integration.test.ts) · [Numbering browser](../../../apps/web/tests/ap02-partner-numbering.spec.ts) · [Territory integration](../../../apps/api/tests/sales-customer-profile.integration.test.ts) · [Territory browser](../../../apps/web/tests/ap02-sales-customers.spec.ts).

[Customer numbering at 390 px](../../evidence/ap02/ap02-sales-numbering-390.png) · [Archived Sales territory at 390 px](../../evidence/ap02/ap02-sales-territory-390.png).

## Finance debtor and creditor numbers

Finance assigns separate immutable debtor and creditor identifiers on the existing canonical project partner. Finance editors can read them and only Finance owners can assign them. An owner may register an explicit legacy value or use the independent monotonic D and C series. An explicit import using the native series advances only that series to avoid a later collision. IDs and uniqueness are scoped by project and role. A concurrent assignment safely serializes with other project writes. An exact retry is idempotent and a conflicting identifier is refused.

The accounting-number section sits in the source-authorized Finance area of the partner record. CRM, Sales and Purchasing identity pickers keep their existing projections. Creating an identifier creates no general-ledger account, posting, payment or export. Existing invoice and journal references remain on the canonical partner. Finance audit records the role and reference with no number value, and an assigned party retains the guarded historical identity.

[Finance integration](../../../apps/api/tests/finance-partner-history.integration.test.ts) · [Accounting-number browser](../../../apps/web/tests/ap02-partner-accounting-numbers.spec.ts).

[Accounting numbers at 390 px](../../evidence/ap02/ap02-accounting-numbers-390.png).

## Scoped tax identifiers

Project owners can maintain the VAT identifier and the national tax number independently under the canonical CRM partner with an issuing country per value. The same record is used for a customer, a supplier and a dual-role partner. An explicit clear affects only the selected identifier. The native CRM aggregate keeps its own version and an unrelated CRM master save cannot replace tax identifiers. The legacy `taxId` remains a separate historical field. There is no implicit migration, document-tax calculation or transmission to a tax authority.

The scoped API and the dedicated CRM section require current CRM activation and the explicit sensitive owner permission. General search, native Sales/Purchasing projections and audit do not include the identifier values. Audit records the operation and changed field names. Validation checks the supported issuing prefix and text format. DE and XI use their supported nine-digit shape. Other configured jurisdictions receive local syntax checks. The stored identifiers carry no verification status from an authority.

[API rights and mutation test](../../../apps/api/tests/crm-partner-tax-identifiers.integration.test.ts) · [Customer/supplier shared browser record](../../../apps/web/tests/ap02-partner-tax-identifiers.spec.ts) · [EU VAT identification numbers](https://taxation-customs.ec.europa.eu/taxation/vat/vat-directive/vat-identification-numbers_en) · [BZSt structure reference](https://www.bzst.de/SharedDocs/Downloads/DE/Merkblaetter/ust_idnr_aufbau.pdf?__blob=publicationFile&v=2) · [HMRC Northern Ireland VAT numbers](https://www.gov.uk/hmrc-internal-manuals/vat-northern-ireland-and-the-eu/vatnieu2100).

## Native customer to Sales offer

KUN-001, KUN-003, KUN-056 and KUN-057 share the same scoped customer reference from the customer profile to a new offer. Sales offers support one of `customerId` for a native profile or the existing `companyId` for a CRM company. The offer defaults and address endpoints accept the same choice. The Sales context keeps its `companies` directory and adds `customers` with the native profile ID, the shared display name and customer number, and an existing company ID when present. The editor displays one choice per linked identity. Existing document responses retain `companyId`.

The database still requires a company reference for Sales documents and downstream operations. Creating a native customer and reading the editor do not add a company. The first successful offer save reuses a matching company or writes a minimal reference for the same project and partner in the offer transaction. The scoped transaction serializes this with CRM contact imports. A later authorized CRM import can assign its external key and company name to that reference once. It preserves the reference ID, document links and stored offer snapshot. Existing imported-company conflict checks remain in force. There is no migration or background backfill.

Sales membership and activation authorize the workflow without requiring CRM activation. Native customer choices and resolution return only business identity and authorized Sales fields. Offers use the existing billing/shipping address projection and Sales defaults contract. CRM contacts and client documents retain their own source checks.

[Sales-only and compatibility integration tests](../../../apps/api/tests/sales-customer-master.integration.test.ts) · [Native customer and offer browser test](../../../apps/web/tests/ap02-native-customer-offer.spec.ts) · [Frozen offer conditions browser test](../../../apps/web/tests/ap02-sales-customer-conditions.spec.ts).
