# AP04-UX.06 — Freight agreements in Sales and fulfilment

The checked base is `origin/main` at `4064729dec68a64bb04ae7b36d14272a4c517e9e`
and AP04-UX.05 at `ae4cb29d`. The Pack worktree moved from `ca429bdb` to
`0163e6f2`. The added Pack grants and material lookup coverage have no
conflict with this package, which changes Sales' commercial position selection.
The AP08-WF.04 working tree remains separate.

An order draft or offer with a published customer tariff binding captures
the method version, evaluation inputs, effective quote and immutable rule
revisions. Confirmed parcel counts are carried as agreement evidence.
Individual freight overrides require the existing Sales price approval
permission, an amount, a net or gross basis and a reason. The Finance
document currency remains authoritative. Old methods with no profile or
explicit agreement still use the existing base-charge calculation.

The native Sales tax service supplies the evidence. A grouped agreement
becomes one native, non-reservable charge position per payable tax group.
Offers carry that evidence into the order. The order amendment path keeps
the agreement for ordinary changes, requires a deliberate freight amendment
for a changed agreement and redirects changes after delivery or allocation
to the existing correction flow. PDF offers render the freight positions.
Explicitly entered carrier cost and packed quantities use the operational
shipment surfaces.

Delivery creation adds the due freight positions corresponding to the
physical selection. Native invoice drafts include the open freight of the
selected group on its qualifying delivery. Reviewed issuance takes scoped
order locks in a stable order and uses the native invoice allocations for
remaining quantities, issuance replays and concurrency. Billing and stock actions use the existing native workflow. The Commerce
inbox supplies all three reported shipping amounts, including explicit
zero. An unresolved tax comparison uses the existing order review gate.

No database migration or new external API is required. Public Commerce
and Desktop v1 definitions are byte-for-byte unchanged. Internal ERP
OpenAPI records the new terms and optional agreement. When rolling back
after agreements exist, retain readers for their optional snapshot fields
and facturation rules. AP04-UX.09 owns the compatible rollback rehearsal.

## Automated checks

- 57 tests across eight test files passed on the isolated worktree database.
  The native mixed 7% and 19% case uses the order draft, stored tax class
  evidence, two freight groups, three deliveries, native invoice drafts,
  simultaneous issuance requests and the original allocation ledger. It
  checks that selecting only the goods for an invoice still brings their
  payable freight and that a replay returns the same invoice.
- Existing invoice-draft, order-revision, Commerce, ERP workflow Finance
  and Packtisch permission suites passed in the same run.
- KoSIT Validator 1.6.3 and rules v2026-08-31 accepted synthetic domestic EUR
  invoices and corrections, including mixed 7% and 19% freight positions.
  The archive regression verifies the issued invoice bytes and retains
  the prior single-rate source hashing. The mixed correction fixture
  exercises the rendered CreditNote against KoSIT.
- TypeScript, repository lint, module source boundaries and the optimized
  Web build passed. The ODS scan found the six inherited occurrences in
  unchanged files and zero new findings on the Sales surfaces.

## Browser verification

The AP04 shipping master and ERP handover checks passed in Chromium and
WebKit (two checks in each engine). The browser saved a confirmed parcel
count and a manual agreement, reopened the draft, and showed the same
12.00 EUR net freight and 14.28 EUR gross freight in persisted Sales
totals. The native integration rerun exercised a competing invoice draft
and the Sales price-approval boundary. Both checks passed.

The broader AP08 run passed eight checks in Chromium and nine in WebKit.
Three existing draft tests use a Swiss manual VAT entry in a view that
now applies automatic VAT. Chromium also returned an empty Playwright
response body during the existing PDF preview assertion. All four
Chromium failures reproduced on clean AP04-UX.05 `ae4cb29d` under the same
fixture, and the same PDF assertion passed in WebKit. The full-suite
browser issues remain open for AP04-UX.09. No checks were disabled.
