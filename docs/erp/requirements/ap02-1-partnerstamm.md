# AP02.1 — Shared business partners

Status: partial. CRM manages shared legal identity and a CRM-audience address/contact collection. Inventory retains its existing manufacturer operations and data audience. Sales and Purchasing consume the identity and the narrowly authorized document and workflow projections described below.

## Contract and persistence

- `FinanceCounterparty.id` remains the canonical project identity. `CrmCompany.name` remains the imported CRM display value. Renaming a partner preserves links and historical documents.
- CRM list, detail, create and versioned mutation live under `/api/projects/:projectId/crm/partners`. Creation and renaming detect normalized name collisions and require explicit confirmation for distinct records. The API returns no generic tax, Finance defaults or CRM document data.
- The CRM editor explicitly creates, updates or removes one scoped child at a time under the identity version. Addresses support multiple purpose-specific rows and a single default per purpose. Contacts support role, names, department, position, phone, mobile and preferred channel. Audit records operation, identifiers and field names.
- Migration `202612030101_crm_partner_directory` preserves old manufacturer rows, IDs, safety evidence FKs and legacy defaults through the `inventory` audience. The old manufacturer list, search and replacement code operate only on that audience after upgrade. Business partner tables now have one CRM manifest owner. Existing safety reference checks still prevent deletion of a linked manufacturer address/contact.
- The browser uses a paginated, sortable table, per-user project list preferences, a resizable quick pane and a full view sharing an in-memory draft. The CRM status is visible as a CRM state. Sales and Purchasing now use canonical block status at the creation of new commercial commitments. Other authorized lifecycle operations retain their native rules.

## Verification

- `inventory-manufacturers.integration.test.ts` and `inventory-product-safety.integration.test.ts` passed (11 tests). The AP02 case exercises CRM-off behavior in the surrounding suite, CRM read/write scope, a stale mutation, an Inventory child ID rejected by CRM, private preferences, a mobile-only contact and manufacturer writes preserving CRM data.
- `ap02-crm-partners.spec.ts` passed in Chromium with the isolated fixture. It exercised server search, selection, shipping address edit, an unsaved quick-to-full draft, save and return-to-list focus at 1280, 390 and 320 px.
- `test-ap02-upgrade.ts` confirmed partner, manufacturer, CRM entity, legacy contact/address IDs and historical Sales offer snapshot on an isolated AP01.7b upgrade.

## Open requirements

- Legacy CRM role tags support views, but the canonical directory lacks a live, least-privilege unified projection of separate Sales customer, Purchasing supplier and Inventory manufacturer profiles. The AP02.9 cross-flow verifies explicit native Sales and Purchasing profile attachment to a manufacturer’s existing partner ID. Automatic role conversion and unified cross-module profile editing remain open.
- Sales document addresses and the Purchasing warehouse supplier context preserve scoped CRM snapshots. The native supplier return retains its selected address. Supplier billing and carrier labels have separate consumers.
- CRM owners can page redacted master-data operations in the [partner change history](ap02-8-partnerakte.md#crm-change-history). The remaining privacy scope includes erasure, retention and authorization beyond the native commitment block. The change history now includes authorized Sales and Purchasing profile events.

## Native follow-up

The [CRM browser cases](../../../apps/web/tests/ap02-crm-partner-fields.spec.ts) change a shared name and verify the same canonical ID in native CRM, Sales, Inventory and Purchasing views. Separate contact fields round-trip for four roles. A sparse contact update merges the scoped existing record before validating identity and channel. An invalid update leaves the original and the preferred row unchanged.

Main addresses and multiple billing and shipping addresses have separate defaults. The browser verifies atomic switches across typed addresses with the same IDs and fixtures from Ireland, Canada and the United Kingdom. [CRM German at 390 px](../../evidence/ap02/crm-contact-fields-de-390.png) and [address defaults at 1280 px](../../evidence/ap02/crm-address-defaults-1280.png) use synthetic data.

The [backend regression](../../../apps/api/tests/crm-partner-change-history.integration.test.ts) tests immediate CRM role downgrade and project denial. The two-file backend run passed 10 tests, including the independent Inventory manufacturer boundary. Scoped CRM fields and canonical names are verified. Supplier outbound dispatch and ERP-wide lifecycle remain open.

## Sales customer business type and archival

The existing Sales profile accepts an optional B2B or B2C default. The first offer uses the stored value when the transaction omits a choice. An explicit B2B/B2C value and a prior offer revision retain their precedence. Existing profiles start with no value. The Sales role performs this update without requiring access to CRM's contact or address data.

Archiving the customer profile prevents new offers, new revisions and acceptance of an outstanding offer. Earlier accepted orders, issued records and exact retries remain available through their existing native rights. Customer and supplier profiles retain independent lifecycles. The canonical commitment block is documented below. Project-wide privacy retention and legacy role taxonomy remain open. The [Sales API run](../../../apps/api/tests/sales-customer-master.integration.test.ts) covers classification, policy and retention. The [browser case](../../../apps/web/tests/ap02-sales-customer-conditions.spec.ts) edits the profile and uses its default in a native offer.

## Document addresses and local source history

Sales selects the exact customer's CRM main, billing and shipping addresses using a narrow read contract. The first billing default can fall back to the main address. An explicit selection or an earlier offer revision keeps its authority. The offer stores the reviewed address and the master version protects the initial pick. Order and delivery read their exact offer state. An issued invoice takes the pinned billing recipient and builds the immutable PDF from it. Existing offer and invoice snapshots keep their historical inputs. The logistics carrier label workflow keeps its independent recipient preparation, and the shipping country must agree with the existing regulated destination.

Purchasing authors can look up ordering, main and business addresses and contacts of type sales, inside sales, accounting or support for the exact supplier under current CRM permission. An optional selection binds the exact address or contact with the reviewed master version and persists it once on the immutable warehouse draft. An issued order reads the pinned draft reference. The warehouse ship-to is a separate address. Losing CRM access suppresses the snapshot and its choices. Buying history, order lists and audit omit the personal values. Suppliers' Finance billing addresses and outbound carrier dispatch remain open. The native Inventory-backed return can capture its supplier destination.

CRM owners can browse their partner audit together with allowlisted native Sales customer or Purchasing supplier profile events. The contributing module must be available and its read permission held. Its exact scoped profile determines which audit rows may enter the page. Timestamp and ID provide the joint cursor. The response includes operation, timestamp and opaque audit event ID. The projection omits actor, resource IDs, commercial values and actor-entered text.

[Sales document integration](../../../apps/api/tests/sales-operations.integration.test.ts) · [Sales addresses browser](../../../apps/web/tests/ap02-sales-document-addresses.spec.ts) · [Purchasing context integration](../../../apps/api/tests/purchasing-supplier-document.integration.test.ts) · [Warehouse browser](../../../apps/web/tests/ap02-supplier-document.spec.ts) · [Native history integration](../../../apps/api/tests/crm-partner-change-history.integration.test.ts).

[Sales document addresses at 1440 px](../../evidence/ap02/ap02-sales-document-addresses-1440.png) · [Sales document addresses at 390 px](../../evidence/ap02/ap02-sales-document-addresses-390.png) · [Issued warehouse supplier context at 1440 px](../../evidence/ap02/ap02-supplier-document-order-1440.png) · [Issued warehouse supplier context at 390 px](../../evidence/ap02/ap02-supplier-document-order-390.png) · [Partner profile audit at 390 px](../../evidence/ap02/ap02-partner-cross-source-audit-390.png).

## Canonical blocks and historical operations

The CRM privacy block is read from the exact scoped partner at the native Sales and Purchasing commitment boundaries. It prevents new Sales offers, revisions and acceptance, new Purchasing warehouse drafts and first order release, and new direct supplier commitments for either a blocked buyer or supplier. Purchasing candidate selection excludes blocked sources before paging. The separate Sales archive status still applies to the sales role only.

The check occurs in the same project transaction as the affected write. A completed exact retry returns its saved operation. Accepted Sales orders and issued purchase orders preserve their existing processing, including receipt, cancellation, supplier return, replacement and released direct tracking. The sale editor keeps the input on a blocked refusal and can retry when a permitted CRM operator reopens the partner. Cross-module retention, consent and erasure remain open. Historical records receive no automatic cleanup.

[Sales operations](../../../apps/api/tests/sales-operations.integration.test.ts) · [Warehouse purchases](../../../apps/api/tests/purchasing-order-drafts.integration.test.ts) · [Direct fulfillment](../../../apps/api/tests/direct-fulfillment.integration.test.ts) · [Sales browser](../../../apps/web/tests/ap02-partner-commitment-block.spec.ts).

[Blocked sales offer at 390 px](../../evidence/ap02/ap02-partner-commitment-block-390.png).
