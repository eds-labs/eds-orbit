# AP04-UX.07 — Internal shipping costs

The checked base is `origin/main` at `4064729dec68a64bb04ae7b36d14272a4c517e9e`
and AP04-UX.06 at `7df398d7`. Pack worktree `73324b56` adds independent
workflow and grants acceptance. Its shipment links are unchanged here.

Logistics saves internal transport estimates on its existing append-only
parcel tariff decisions. The quote uses the same profile evaluator, a
confirmed parcel count of one for the native parcel record, the committed
transport context and Finance's project base currency. The snapshot pins
the profile and rule revision IDs, price basis and evaluation time. Edits
record a new decision when an internal profile applies. It keeps missing
or unpriced estimates distinct from zero.

Actual transport costs keep their existing native booking or handover
values. A manual handover may record its verified net or gross basis.
The carrier booking contract does not establish a comparable tax basis.
Only equal, known bases and currencies on an active parcel yield a
variance. Packaging uses the independently confirmed package snapshot.
A returned package is excluded from active packaging cost. Reported
customer freight comes from the order's Sales agreement and is shown
once at order scope. It is not allocated across individual packages.

The Logistics settings permission governs scoped cost list and detail
reads. The order filter additionally checks Sales access before including
the customer agreement. The report can be filtered by order, carrier,
method or verified sales channel. Packtisch and public connector contract
shapes are preserved. Ordinary shipment projections and cost logs do not
receive the estimate or the actual price basis. Handover audits record
whether a cost was captured, with monetary evidence retained in the
protected shipment source.

Migrations `202612300012_shipment_internal_estimate` and
`202612300013_shipment_actual_cost_basis` add nullable fields to existing
scoped tables. `202612300014_shipment_cost_basis_grant` installs the
narrow column grant and immutability trigger. The isolated deploy command
ran all three and rechecked the actual application grants. Retain the
additive columns and all recorded facts when reverting application
behavior.

## Verification

The native PostgreSQL run passed 21 tests in five files, including the
protected cost and variance queries, carrier and customer shipping
regressions, cross-project and editor denial, tariff settings, Packtisch
access, and existing handover retries. The current Web production build
passed. Chromium and WebKit each passed two tests. The browser test
confirmed the project-currency selector, manual actual-cost basis,
persistence after reopening the shipment and the comparable 2.00 cost
variance. The repository lint, TypeScript and source boundary checks
passed. The six inherited ODS findings were unchanged.

After package verification, main advanced to `c78969b4` with AP PACK.04.
The worktree reconciles that new Desktop contract before AP04-UX.08.
