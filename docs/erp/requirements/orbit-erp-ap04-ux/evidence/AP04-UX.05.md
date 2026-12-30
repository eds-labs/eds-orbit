# AP04-UX.05 — Project currencies and freight VAT

Based on main `4064729d` and locally accepted AP04-UX.04 `ca6a9469`.

Logistics settings expose a read-only list of the configured Finance
currencies. The method, tariff and packaging editors use that list.
Catalog writes validate their selected project currencies. Retained
method and packaging values remain readable. The evaluator selects a rate
in the requested document currency and does not apply an exchange rate.

Sales freight tax uses the existing resolved line evidence and monetary
rounding. The allocation uses discounted net goods weights. A gross
agreement uses the taxable gross weights and must be representable
exactly by the same native line tax calculation. Allocation evidence
contains the original source-line identifiers and resolved VAT evidence.
An unsupported or pending route, missing evidence or a gross amount that
cannot be represented stays in review.

The simulator can use a read-authorized native Sales draft to preview tax.
The Sales tax-preview contract accepts an optional freight amount and
physical goods prices. It resolves the line tax at the native Sales boundary
before allocating. No historical document or posting is rewritten.
The applied allocation only becomes binding in the Sales integration in .06.

No database migration is needed. The focused run passed 21 tests in five
files, including the 19%/7% net and gross examples, rounding, unresolved
evidence, an exemption fixture and the existing tariff and packaging suites.
The direct isolated route matrix after .04 passed all eight checks. The
initial extended .02 run through the relay hit the known administration
overview failure. No application or permission expectation was relaxed.

Chromium and WebKit passed the real ERP tariff and simulator scenario with
the currency selector. TypeScript, repository lint, ODS inventory and the
optimized Web build passed. The six baseline ODS findings were unchanged.
