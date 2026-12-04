# AP02.3 Supplier management

Status: partial. The supplier profile, groups and independent Purchasing lifecycle run locally. Purchasing owns the supplier profile legal form and website. Tax and financial fields still require their source-owned contracts.

## Implemented

- [ADR 0031](../../adr/0031-optional-purchasing.md) places Purchasing in the modular monolith, with its own catalog key, optional installation switch, entitlement, organization and project activation, and member permissions. Production rollout requires separate approval. The frozen internal compatibility grant list excludes Purchasing. Local licensed tests install signed synthetic evidence and enable the module separately at organization and project level.
- `202612030103_purchasing_suppliers` adds `PurchasingSupplier`, `PurchasingSupplierGroup` and `PurchasingSupplierNumber`. All are project-scoped with forced RLS. The runtime can insert and read, and only update mutable fields and counters. Foreign keys preserve party identities, group IDs and historical references. There is no data backfill from legacy free-form roles.
- The versioned profile keeps a reference to `FinanceCounterparty.id`, an immutable project-local ordinal, an optional supplier-side customer reference, independent active status and an optional group. The shared project lock and transactional row counter protect parallel creation. Group codes are stable. Archiving a group preserves current memberships and rejects new assignments. Operators can select an existing party or create a name-only identity after the canonical duplicate check. The module registers a reference guard on partner deletion.
- The directory under `/p/:projectId/purchasing` has scoped server search, sorting, filters and paging, private persisted table views, group context, status, a resizable quick pane and a deep link to the full view. The quick and full profile editor share one in-memory versioned draft. Separate connectors for sources, prices and import enforce their originating module permissions.

## Requirement evidence

| IDs | Evidence and remaining work |
| --- | --- |
| LIE-001 | Supplier number from `PurchasingSupplierNumber`, read-only in Purchasing API and workspace. HTTP integration tests exercise parallel allocation, retention on archival, duplicate registration and stable profile identity. |
| LIE-003 | `PurchasingSupplier.ownCustomerNumber` is a string and preserves leading zeros. Versioned HTTP update and quick/full profile editor are implemented. |
| STD-002 | `PurchasingSupplierGroup` with stable code, name, status and version. Owner routes create/modify; editors cannot configure groups. Archived references and directory filtering have HTTP coverage. |
| LIE-002 | Finance owns creditor accounts. The current public Finance contract has no creditor-number projection for a supplier profile. The profile stores no duplicate accounting identifier. |
| LIE-005, LIE-007 | Optional supplier-specific legal form and HTTP(S) website are maintained in Purchasing. Different roles of the same legal partner may hold their own profile values. |
| LIE-012, LIE-013 | VAT and tax category still need authorized identifiers, country validation and procurement/accounting snapshots. |
| LIE-018, LIE-019, LIE-020 | There is no approved scoped Finance bank-detail provider for supplier records. Authorization separate from Purchasing profile access, masking, encryption, and finance-owned audit need a contract before implementation. |

## Validation and release boundary

Run `node --env-file=.runtime/ap02/local.env node_modules/vitest/vitest.mjs run apps/api/tests/purchasing.integration.test.ts apps/api/tests/module-availability-matrix.unit.test.ts apps/api/tests/module-registry.test.ts` on Node 24.18.0 against isolated PostgreSQL. Purchasing-only CRM-off roles, missing signed rights, explicit module activation, reactivation, sibling project denial, optimistic locking, scope-specific counts and member-specific preferences are covered. Signed synthetic rights exercise the real entitlement resolver. The focused run passed 38 tests, including six Purchasing HTTP integration tests. In Chromium, the synthetic supplier registered against its existing partner. Its unsaved customer reference survived the quick-to-full transition and saved successfully. Returning to the list restored focus to the selected supplier. [Mobile quick view at 390 px](../../evidence/ap02/purchasing-quick-390.png). See the [AP02 review](ap02-final-review.md) for cross-package evidence.

Activation can be reversed by disabling Purchasing at the project, organization or installation layer. A prior binary can retain additive tables. A future release needs a reviewed license grant, migrated schema, authorization checks and production-owned evidence for actual activation.

## Native follow-up

The additive supplier columns preserve null for older records. Purchasing editors and owners can maintain the two fields in native quick and full views. The URL rejects credentials and non-HTTP(S) protocols. Audit records the field names, without the field values. Neither the narrow partner picker nor the canonical CRM identity includes the new Purchasing metadata. The [integration test](../../../apps/api/tests/purchasing.integration.test.ts) exercises field validation, scoped role and sibling denial, latest-version checks and null values.

The [Chromium case](../../../apps/web/tests/ap02-supplier-profile.spec.ts) saves the exact supplier customer reference `000714` and profile metadata, moves the unsaved draft from quick to full view, checks invalid input retention, creates and filters a group, and retains the assignment after archive. It tests widths 320, 390, 760, 761 and 1440 px. [Mobile profile](../../evidence/ap02/purchasing-supplier-profile-fields-390.png).

## Supplier numbering

Purchasing owners manage a versioned display format on the existing project-local supplier counter. The prefix and padding apply to new profiles. Existing supplier references and numbers remain immutable. A scoped legacy assignment preview reports duplicate profile selections, occupied numbers, missing profiles and stale versions before an explicit all-or-nothing apply. Each exact confirmed legacy number becomes a separately labelled lookup value for its existing supplier profile.

Deploy the additive fields before enabling writes. Existing records use the original integer display when no formatted value was saved. Before switching to an older binary, suspend customer and supplier creation while a custom format is configured. Retain all counters and snapshots so a compatible binary can resume without changing assigned numbers.

[Numbering integration](../../../apps/api/tests/purchasing.integration.test.ts) · [Numbering browser](../../../apps/web/tests/ap02-partner-numbering.spec.ts).

[Supplier numbering at 390 px](../../evidence/ap02/ap02-purchasing-numbering-390.png).

A supplier's optional creditor number is issued by Finance in the [authorized accounting-number section](ap02-2-kundenverwaltung.md#finance-debtor-and-creditor-numbers). The creditor number is separate from the Purchasing supplier number and renders only to Finance-authorized readers.

Suppliers use the canonical partner's protected [tax identifier section](ap02-2-kundenverwaltung.md#scoped-tax-identifiers). The supplier VAT number has one owner and one stored value even when the party also has a customer role. Applied purchase tax classification stays with the tax rule owner.
