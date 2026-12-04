# AP02.9 — Integration and local acceptance

The [local acceptance report](ap02-final-review.md) records the verified revisions, test runs and known gaps. The [four-layer matrix](ap02-status-matrix.md) is the source for requirement status. The [progress log](ap02-progress.md) records the sequence and local commits.

**Status `done_local`.** The local acceptance and review handoff for AP02.9 are complete. AP02 implementation remains partial. The [local closeout continuation](ap02-final-review.md#ap02-local-closeout-continuation) brings four-layer verification to 104 of 157 AP02 primary requirements. The [remaining implementation ledger](ap02-remaining.md) records 53 outstanding IDs. AP02.5 remains complete locally.

## Review and scope

The implementation baseline is AP01.7b at `61a2e92982f4fe27347eab8d4c47479413c8332c`. The first application candidate was `0d32cb8e7c5abc02ee53142228d802c2c134b3b5`. The corrected application and test candidate is `78cbb063035c804697bf6d41912ab9ca51583d64`. Acceptance applies to the explicitly tested workflows on the local branch `codex/orbit-erp-ap02`. Package statuses remain partial wherever an essential source contract or acceptance case is open.

Risk is high because the merge candidate includes additive schema, project-level roles and durable source records. Verification uses local PostgreSQL 17/pgvector, Redis and synthetic fixtures. Code can be rolled back independently of additive data only after validating the exact older binary and its grants against the upgraded schema. A data restore is a separate recovery decision.

The 157-ID matrix and implementation-status JSON agree on all four layers. The 441 other catalog status entries match the AP01.7b baseline. Older AP00 links remain historical evidence. Read the matrix with the pending owner table below for the next action on unverified requirements.

## Source and owner prerequisites

| Priority / owner | Open dependency and next acceptance |
| --- | --- |
| P1, CRM and Finance | Resolve remaining supplier procurement defaults, CRM master blocking and archival, debtor/creditor policy, tax, credit limits and authorized bank or SEPA projections. Establish audit, retention and field-specific permissions before exposing sensitive values. |
| P1, Finance and Purchasing | Keep Purchasing receipts, returns and replacement movements under Inventory. Define authorized payable and supplier-credit inputs and their idempotent reconciliation before permitting a financial handoff. Non-stock receipts need their own posting contract. |
| P1, Purchasing and Inventory | Exact same-currency price comparison, quantity tiers, minimums, multiples and price validity are verified. Source-specific packaging, managed native price lists and quantity rebate schedules are verified. Source-level dropshipping eligibility is verified by destination. AP02.4 now covers the local Sales-to-Purchasing handoff, supplier dispatch and tracking. Direct purchase releases retain the exact supplier fee and net total. Warehouse and direct purchases enforce the supplier minimum and freeze the surcharge, freight amount and free-freight decision. Warehouse purchase release reviews and freezes regular delivery days and any explicitly confirmed exception. Warehouse drafts freeze the selected purchase currency and its supplier version when inherited. They also freeze the separate Finance payment term and method and their provenance when inherited. Cross-currency ranking requires an authorized FX source. Existing stock-tracked issuance and individual price revisions remain verified within their documented scope. |
| P1, AP03 pricing | Define precedence and historical snapshots for price groups, discounts and price-list assignments. |
| P1, AP04 Logistics | Define customer and supplier dispatch defaults, delivery rules and service-level conditions against real Logistics sources. |
| P1, AP05 with CRM/Purchasing | Supply typed partner metadata, field and tag assignments, permissions and retention. The native customer and supplier numbering formats and local mapping workflow are verified. ERP tag policy currently admits the existing article domain. CRM conversation and both internal note audiences have verified retention and content removal. |
| P1, AP06 Commerce | Supply source/account/channel-to-partner mapping, exact external customer IDs, sales channels and shop order records. Native Sales and Purchasing orders already have source details. |
| P1/P2, AP07 with Representatives, Service and Quality | Supply effective-dated representatives, repair and warranty records, and a supplier/receipt/item relationship for quality inspections with an approved scoring denominator. |
| P2, Webmail, Marketing and Privacy | Provide stable authorized Webmail message references and exact open semantics, plus separately authorized consent and newsletter projections. |
| P2, Purchasing integrations | Obtain actual partner transport specifications, endpoint and key policy, polling limits, authentication, retries and operational approval. Local fixture processors exercise CSV, XML and simulated API/SFTP/EDI. |

## Local upgrade and recovery rehearsal

A fresh dedicated loopback PostgreSQL database applied all 88 AP01.7b migrations, then the tracked AP02 preservation probe seeded one legacy partner with Inventory manufacturer, address, contact, CRM company and historical Sales offer. The candidate deployment applied 16 additive migrations and reached 104. Every applied migration matched its tracked name and SHA-256 checksum. The historical IDs, Inventory audience, CRM company reference and old offer snapshot survived. The repository deployment script also checked the actual application and auth roles after grants were applied.

A later local upgrade to 108 migrations verified existing Sales and Purchasing profiles, their references and the preferred source, historical Sales offer and all applied SQL checksums. The new settings start unset. Prior staged rehearsals cover priced drafts, issued orders, posted receipt quantities and a prepared supplier price approval between individual AP02 migrations. The fresh AP01.7b-to-AP02 rehearsal exercises the overall forward path. No production restore duration, mixed-version deployment or live provider action was measured.

## Handoff for a separately approved release

1. Recheck ancestry and file hashes against the current Main and deployed schema. Review the approved slice, exact build, CI results and known prerequisites. Pin the deployment to the reviewed revision.
2. Take a consistent backup and rehearse its restore in an isolated environment before cutover. Record the schema, role grants, object-store dependencies, Queue/Redis policy and restore duration. Coordinate a maintenance window when catalog locks or interrupted worker work could affect service.
3. Deploy additive schema and grants first. Verify migration hashes and native module version compatibility before opening writes. Keep the Purchasing instance flag, signed organization entitlement, organization activation and project enablement explicitly controlled.
4. Smoke-test authorized and denied roles, module deactivation, canonical partner identity and readback of source/stock history. Observe queue recovery and traceable file access with sanitized evidence.
5. On trouble, pause Purchasing writes and supplier scheduling and retain receipt, return, price revision and import records. Use a forward fix and reconcile work from durable origin/request keys before retry. A rollback to a binary with weaker file or link authorization requires those affected surfaces to stay closed. Use any restored snapshot only with approval and subsequent-write reconciliation.
