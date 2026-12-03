# AP02.4 Payment and delivery conditions

Status `partial`, local high-risk slice in the existing modular monolith. The Finance master data and explicit Sales document contract have isolated database, API and browser evidence. Customer and supplier defaults, logistics terms and downstream price integration remain open.

## Ownership and behavior

Finance owns `FinancePaymentCondition`. Method definitions describe an agreed mode of payment and have no connector, account or payment side effects. Term definitions use UTC calendar days, an inclusive effective date range, a 0–365 day net term and one optional early-payment deadline in days with an exact integer rate in basis points. The discount deadline is no later than the net due date. A zero-day deadline is valid. An absent discount is different from any specified rate. Methods and terms use project-scoped unique stable codes. Creating a parallel definition with an archived code is refused. Edits and archiving use versions. Archived values remain visible to Finance readers when requested. Only a Finance settings owner can create, edit or archive. Permissions, installation, entitlement and activation are independently checked by the existing Finance wrapper.

The Sales offer create/revise API accepts an optional top-level `paymentConditions` object with `methodId`, `termId` or both. The explicit current selection requires active Finance and scoped active definitions. The Sales operation checks its own write authorization. Finance returns a narrow definition without accounting or payment execution details. Sales pins the returned identifiers, versions and values in the immutable offer revision. Omission on a revision preserves the prior pinned conditions. `null` explicitly clears the selection. Identical offer retries return their persisted snapshots and changed selections conflict under the same request identity. Offer acceptance and order formation retain the source offer link.

At invoice issue an explicit `dueDate` takes precedence. If omitted with a pinned term, the due date is the issue date plus the pinned net days. The discount deadline is the issue date plus pinned discount days. A request cannot move the net due date before the agreed discount deadline. Invoices retain the selected versions, resolved due date, due-date source and discount deadline in the immutable invoice JSON. Later Finance edits, archival or module deactivation leave these values intact. The pilot invoice PDF uses its existing resolved due-date display. Payment method and discount display in PDFs and the Sales UI remain follow-up work. An older client can continue to supply the original explicit due date.

## API and interface

| Path | Operation | Authoritative permission |
| --- | --- | --- |
| `GET /api/projects/:projectId/finance/payment-conditions` | List by `kind`, optional `includeArchived`, optional opaque-to-the-client `after` code. Cursor follows the last row in stable code order. | `finance.read` |
| `POST /api/projects/:projectId/finance/payment-conditions` | Create immutable method/term code and initial definition. | `finance.settings` |
| `PATCH /api/projects/:projectId/finance/payment-conditions/:id` | Update the matching version, with immutable kind/code. | `finance.settings` |
| `POST /api/projects/:projectId/finance/payment-conditions/:id/archive` | Archive the matching version. | `finance.settings` |
| `POST /api/projects/:projectId/finance/sales/offers` | Record optional explicit references and pin selected definitions. | `sales.write`; Finance availability for fresh resolution |
| `POST /api/projects/:projectId/finance/sales/deliveries/:id/issue` | Resolve deadline from a pinned term or retain a supplied deadline. | Existing Sales invoice authority |

Project settings show the definitions under Finance → Payment methods and terms. The single in-memory form protects an unsaved draft, keeps fields on failed saves, and uses the existing settings design, responsive primitives and localizable labels. The list paginates server-side and displays archived definitions when requested.

## Evidence and risk controls

- Migration `202612030104_finance_payment_conditions` adds the composite Project foreign key, workspace/project FORCE RLS, checks on data shape and values, unique code constraints and least-privilege app grants. `orbit_app` has select, insert and mutable-column update privileges. There is no application delete path. Audit events record only definition kind, stable identifier and affected version. Existing financial, customer and supplier data needs no backfill.
- `node --env-file=.runtime/ap02/local.env node_modules/vitest/vitest.mjs run apps/api/tests/finance-payment-conditions.integration.test.ts` passed 6/6 in the isolated PostgreSQL worktree. The suite covers independent Finance activation, editor/owner/viewer and disabled/unentitled/foreign scopes, malformed inputs, duplicate create races, stale versions, archive, keyset paging, payment calendar boundaries and immutable Sales issuance after Finance is turned off. The Sales test uses a real manual line and HTTP creation, acceptance, order, delivery and invoice endpoints. It also checks manual due-date override and request replay.
- `E2E_PAYMENT_CONDITIONS=1 PLAYWRIGHT_BASE_URL=http://localhost:4320 E2E_SEED=.runtime/ap02/browser-user.json pnpm exec playwright test finance-payment-conditions.spec.ts --output=.runtime/ap02/finance-browser-results --reporter=list` passed 1/1 against the local synthetic fixture. Chromium tested the committed settings route with a live local API at 2560, 1280, 761, 760, 390 and 320 px. The test checks create, keyboard focus, draft preservation, edit, archive and scrolling. It captures `payment-conditions-1280.png` and `payment-conditions-390.png` under `.runtime/ap02/finance-browser-results/`. Fixture files and screenshots remain local. The exercised browser locale was English. German strings are present, with German rendering still open.
- Rollback of the application leaves the additive table and immutable JSON in place. If offer revisions or invoices already use payment conditions, pause new condition-bearing writes before a binary rollback. Earlier binaries will still need explicit invoice due dates and do not preserve edited-revision condition selections. Keep the table and restore service through the forward-compatible version. A separate approval and schema-hash/backup/restore checks gate any production release.

## Requirements and remaining work

| IDs | Evidence and missing contract |
| --- | --- |
| STD-006 | Local scoped definition management and explicit Sales reference verified. Payment processor mappings are Commerce/provider work. |
| STD-007 | Local net payment and single-discount definition management and versioned Sales use. Installment schedules remain open. |
| KUN-036, KUN-037, KUN-038 | Sales document use and immutable snapshot covered. Customer-profile relations, default selection in the native Sales UI, document output for method/discount and financial settlement of discounts remain open. |
| KUN-039, LIE-017 | Sales retains explicitly selected transaction currency and Finance owns exact amount/currency behavior. Independent customer/supplier profile currency defaults and purchasing consumption remain open. |
| KUN-033, KUN-034, KUN-035 | AP03 must supply the actual list/discount/special-price contract and price authority. |
| KUN-046 | Logistics/AP04 must publish an authorized shipping-method directory. |
| KUN-047, KUN-048, LIE-029, STD-016 | Delivery/default/Incoterm definition and authorized approved-version code and named place are open. Supply the authoritative term contract and connect it to the relevant document. |
| LIE-014, LIE-015, LIE-016 | Finance owns the definitions. AP02.6 accepts an explicit payment term and freezes its authorized version in the purchase order. Supplier profile defaults, payment method and wider settlement behavior remain open. |
| LIE-023, LIE-024, LIE-025, LIE-026, LIE-027, LIE-028, LIE-030, LIE-031, LIE-032 | Purchasing owns money/currency, timing, delivery country and dropshipping defaults. Its storage and calculation rules require the supplier-conditions and order draft contracts. |
| LIE-051 | Needs a supplier agreement binding to an authorized released Contracts document/version. |
