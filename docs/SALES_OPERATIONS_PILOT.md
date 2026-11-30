# Sales and internal operations — EOP #36

## Scope and assumptions

This is a local implementation of the linked pilot cases from EDS-Labs/EOP #13, #22, #21, #26, #27, #29 and #30, read on 2026-11-30. Finance owns sales, warehouse, commercial contracts and managed subscriptions. Work owns attendance, equipment and quality. Each slice reuses the active module's installation/project gates and effective member permissions. These slices do not represent the entire future ERP/HR roadmap.

Mario selected B2B and B2C, initially EUR and USD, configurable tax rates with 19% in the sample, and eight scheduled working hours. The actual jurisdiction, customer tax situation, personnel location, statutory working-time model, retention and required electronic invoice profile have not been selected. The Berlin time zone is a technical DST fixture, not an approved personnel location. Generated PDF documents are human-readable pilot artifacts; they are not a validated structured electronic invoice format. No legal, tax, payroll or certification compliance is claimed.

## Sales and inventory

Open **Finance → Sales and inventory**. Create an SKU/variant/unit/location and record a receipt. Select a CRM customer, recipient address, B2B/B2C, currency, quantity, unit net price, tax rate and revenue category for an offer. Acceptance pins that offer revision. Creating an order again returns the existing order. Reserve and deliver quantities by order line. Inventory movements distinguish on-hand and reserved quantities; returns, withdrawals, count adjustments and cancellation of the remainder preserve the movement history.

A delivery has a stable external shipment key and a persisted request hash. Issuance books only that delivery's quantities through Finance's existing posting service, allocates a project/year invoice number and saves the immutable issuer/recipient/line/tax/currency snapshot, PDF bytes and SHA-256 in the same project transaction. Repeating issuance, including concurrent attempts, returns the same invoice and ledger posting. A changed retry payload is rejected. All money arithmetic uses Finance's integer-micros and currency-decimal rounding implementation. The selectors use the currencies enabled in Finance settings, so additional registered currencies can be enabled without another sales implementation. Extend the existing currency registry rather than adding a second money implementation.

The pilot uses five units at 100.00 net and 19% tax. Reserving five and delivering three yields **300.00 net + 57.00 tax = 357.00**, with **two outstanding**. Finance's partial payment of 100.00 and credit of 50.00 net plus 9.50 tax leave **197.50**. The document view reads Finance's current balance; there is no parallel payment status calculation. The same arithmetic is exercised for EUR/B2B and USD/B2C, with an explicit synthetic FX rate.

The owner explicitly releases selected company fields in the sales view. Legal name and business address are required; tax/register fields are opt-in, bank accounts are selected by ID, and contact text is confirmed separately. The complete company profile remains owner-only and encrypted. The released subset may be read by Finance readers and appears on the document. Later profile/customer changes do not rewrite an issued snapshot. No real company details are copied into acceptance fixtures.

PDF bytes are stored in the append-only issued-document table for atomic issuance, rather than uploaded to external storage during the accounting transaction. The PDF renderer supports the Latin/WinAnsi pilot repertoire and rejects unsupported characters without booking. The original can be downloaded repeatedly without reissuing it. Native mail dispatch, structured electronic invoicing, reminders for unpaid invoices and country-specific tax validation require a subsequent jurisdiction-specific release; this pilot performs no customer mail send.

## Personnel time

Open **Work → Attendance**. An organization owner can explicitly appoint an HR custodian. This does not itself grant personnel reads to the organization/project owner. The custodian creates the employee record, assigned approver, IANA time zone and scheduled minutes. Employee, assigned approver and explicitly granted HR access are checked separately from project roles; HR tables have additional reader RLS. Ordinary project ownership alone sees no employee records, attendance, correction reasons or absence reasons.

The pilot records 22:00–06:00 with a 30-minute break: **450 actual / 480 scheduled / −30 balance**. A reasoned correction to 06:30 remains pending until another authorized person approves it. Approval stores old/new values and the deciding person, producing **480 / 480 / 0**. Fall-back and spring-forward fixtures use explicit offsets and produce **510** and **390** minutes respectively. Invalid and overlapping breaks/shifts are refused. Work project-time records are unaffected. Absence request/decision services retain private reasons; calendar publishing of availability remains a later integration.

## Contracts and managed licenses

Open **Finance → Contracts and licenses**. Supplier/customer contracts use CRM parties and an explicit reader list. Their responsible person approves a fixed, released client-document version and a manually confirmed local deadline. Binding the document restricts its discovery/download audience to contract readers. Employee contracts are not accepted by this commercial API and must remain in a future HR-specific document flow.

Approving an amendment supersedes the prior pending reminder in the same transaction. The worker reads only the current revision and checks current Finance membership. The sample replaces **2026-12-01 09:00 Europe/Berlin** with **2026-12-02 09:00 Europe/Berlin**; only the latter creates a reminder. Old wording, version number and source file remain pinned.

Purchased and sold subscriptions reference the approved contract revision. Seat assignments have immutable issue dates and dated returns; a unique active-holder index and project transaction protect the capacity. Eleven concurrent requests for ten seats yield ten assignments. One return frees exactly one place. Effective-dated price/capacity terms preserve earlier periods. One contract and period create exactly one persistent invoice draft, visible in Contracts and Sales. This pilot does not automatically issue subscription drafts.

Reviewed synthetic payment notices have a stable source payment reference. A late repeat returns the recorded Finance payment; it never changes Orbit entitlements/module rights. This is a native reconciliation service, not an enabled Stripe/webhook integration.

## Equipment and quality

Open **Work → Equipment**. An inventory/serial-number pair is registered once. Issue, transfer, return, move and retirement are dated events with a stable request key and version check. The sample issues a laptop, changes its holder and returns it to the store; its historical holder can be inspected at a cutoff. Concurrent first issues yield one assignment. Maintenance reminders use the registered worker contribution. Unauthenticated reads reveal no inventory/personnel details. The authenticated inventory view is ready for an inventory-code link; camera scanning and printed barcode labels are not implemented in this pilot.

Open **Work → Quality**. An owner releases the exact instruction text and steps to the Work audience, bound to an authorized released document version through the document owner's registry adapter. The original file retains its own audience. A check pins the current instruction revision at start; publishing V2 leaves the running V1 check unchanged. Failed steps require evidence, cause, a separately reviewed Work task title, assignee and due date. Repeating completion creates no additional task. A completed Work task permits implementation confirmation; a different person separately records effectiveness evidence. JSON audit export includes pinned instruction/source version, results, measures and Work changes. No industry standard certification is implied.

## API and operation

Session APIs are below `/api/projects/:projectId`:

- `/finance/sales`: offers/acceptance/orders, items/movements, reservations, deliveries, immutable issuance and document/PDF reads; owner-only `/issuer-releases`.
- `/finance/contracts`: reader-scoped list/detail and approved revisions.
- `/finance/subscriptions`: seats/returns, effective terms, period drafts and reviewed payment-notice reconciliation.
- `/work/personnel`: separate HR grants, employee records, attendance, corrections and absences.
- `/work/equipment`: inventory and dated events, with optional ISO cutoff on detail.
- `/work/quality`: instruction releases, checks, actions, effectiveness and audit export.

No new agent/MCP write tools or paid providers are enabled. Project exports/search do not include these financial/HR tables. Migration `202611300002_sales_operations` is additive, with composite project FKs and FORCE RLS; snapshot and event grants are append-only. Run `node scripts/test-db-for-worktree.ts` for a worktree-specific local test database before the suite. Production requires the separately approved schema hash, migration/grants and deployment from `docs/deployment/COOLIFY.md`. Preserve all new tables and existing encrypted company-profile keys on application rollback. Do not drop invoice or personnel history.
