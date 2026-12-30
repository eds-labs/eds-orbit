# AP04-UX.04 — Profile calculation and shipping simulator

Based on main `4064729d` and local AP04-UX.03 `d7a8c677`.
The Logistics Settings simulator resolves the same published profile contract
used by the shipping quote service. Its POST requests are read-only.
The existing tariff matcher supplies native route, dimensional, quantity
and shipping-class conditions. Profiles combine these with customer and parcel
conditions. The service reports a missing rate, missing input, denied transport
or conflicting rule separately. Publication rejects overlapping exclusive rules
of equal priority within a currency. It retains a runtime conflict check.

The base price is followed by the threshold, surcharges, fixed discounts
and percentages. Estimated package counts remain identified in the quote.
Recommendations distinguish customer price, internal estimate, known transit
time and preference. Protected details stay within Logistics Settings.
AP04-UX.06 connects the quote to a binding customer agreement.

There is no new database migration. The existing general OpenAPI contract
adds the simulator route. The versioned Commerce and Desktop contracts
remain byte-identical.

## Local verification

Thirteen focused calculation and PostgreSQL API tests passed. The browser
scenario passed in Chromium and WebKit with synthetic Commerce enabled.
It exercises the new simulator, the existing shipment workflow, retained
tariff revisions and the Commerce channel rule. The Web production build,
TypeScript and the source boundary check passed.
