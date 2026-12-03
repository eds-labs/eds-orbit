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

- Customer numbering is a new local sequence. Legacy partner roles are retained and require explicit profile onboarding. Configurable number formats, legacy customer-number import and debtor-number ownership are open.
- Register jurisdiction and document projections for legal data remain open. Purchase, Finance and Sales records need their respective authorized tax reference contracts and snapshot policies.
- KUN-015 needs an explicit data purpose, legal basis and retention decision. KUN-041 through KUN-045 need Finance-owned credit exposure, dunning, bank and mandate policies. KUN-050/051 need authorized Sales member and territory assignments. KUN-068/069 need a governed consent and newsletter-status source.
- The customer table currently offers server-side sorting and responsive rows. Persistent customer columns and expanded identity, address and contact sections depend on the shared partner projection.

## Native follow-up

The [profile field integration test](../../../apps/api/tests/sales-customer-profile.integration.test.ts) passed two cases. It verifies an ISO leap-day customer date, bounded optional legal form and industry text, an HTTP(S) website, explicit clears, independent Sales/CRM licensing, same-session Sales downgrade and project isolation. The [native Chromium case](../../../apps/web/tests/ap02-sales-customers.spec.ts) edits the same stable profile from quick to full view, saves and reopens its fields, and verifies the four values after group archival. [Full editor](../../evidence/ap02/sales-customer-profile-fields-1280.png).

KUN-005, KUN-007, KUN-008 and KUN-009 are verified for the native profile. Jurisdiction-specific registry and tax semantics, debtor accounts and the consent or restricted Finance contracts still require their owning scope. KUN-015 requires a documented purpose, authorization and retention policy.
