# AP04-UX.09.F2 — Sales freight editing

Offers and released-order amendments now use the same freight fields and
readouts as direct order drafts. The edit controls use the existing Sales
commercial section and its Studio layout slot. The DE and EN labels cover
the confirmed parcel count, the agreed price basis and reason, free shipping,
and clearing a manual agreement to use a tariff.

The offer preview reuses the native offer preparation and tariff/tax path.
It runs in a read-only transaction, including for a native customer without
a legacy CRM company. The offer stores its own versioned freight evidence
on save, and historical revisions retain their values. Explicit freight
terms participate in duplicate request detection. The editor and the
saved offer expose net, tax and gross, the quote basis, and matching rules
from the customer tariff. No internal cost data is included.

Released-order amendments review the current and proposed freight totals
and open freight positions. A revised agreement requires a change reason.
The review binds the commercial inputs and deterministic pricing results.
Saving rechecks that review, scoped permissions and the order version.
Price edits retain the existing Sales pricing approval permission. Freight
bound by a delivery or invoice is protected by the native amendment logic.
Sales corrections remain separate. Existing legacy base rates retain their
native fallback when there is no newer freight agreement.

The ERP HTTP additions are the read-only offer and amendment freight preview
endpoints, the optional freight review hash on native amendment saves, and
an optional customer freight projection on released orders. Commerce v1,
Desktop v1 and the PostgreSQL schema have no F2 changes.

The two targeted PostgreSQL suites passed 29 tests, including native mixed
VAT and KoSIT, read-only offer preview, exact amendment review, replay and
historical freight protection. Distinct test-client addresses isolate
independent suite cases under the unchanged HTTP rate limit.

Chromium and WebKit each passed the two scoped ERP scenarios. On a
390 px viewport they previewed and saved a free-shipping offer, verified
its stored revision, compared an amendment and saved it through the native
order editor. The same run preserved the manual shipment, account product
guard, packing-cost and handover checks. The production web build,
repository lint and ODS inventory passed. The six existing design findings
were outside the changed surfaces.
