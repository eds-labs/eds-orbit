# AP08-UX.13 · Order defaults, addresses, prices and terms

| Local checkpoint | Value |
| --- | --- |
| Status | DONE, locally accepted 2026-12-17T20:31:55+01:00 |
| Branch | `codex/orbit-ap08-ux13` |
| Start | `f7722685972fdfdd16ff32e68bef1986cc5ac8da`, locally accepted AP08-UX.12 |
| Customer defaults implementation | `5b6dd4e72947e433b671fe834e759b9a082b3df9` |
| AP03 resolution start | `45320abf`, previously blocked local acceptance |
| AP03 implementation | `b2089fec80de5bb7e6b5d329723efcb072e17105` |
| Environment | Isolated loopback PostgreSQL and Redis, synthetic Sales records |
| Requirements in scope | KUN-020–022, KUN-036–039, SAL-002, SAL-003 and UX-015 |
| Pricing requirements | PRE-009–012, PRE-023 and the relevant parts of KUN-033–035 |
| Continuation | [AP08-UX.11–.16](../AP08-UX.11-16.md) |

## AP03 Sales price authority

The first AP08-UX.13 checkpoint was blocked because its starting branch did
not contain an authoritative Sales price catalogue. This continuation reuses
the native Sales catalogue and resolver from the separate AP03 branch,
including the catalogue and resolver work in `6780cf3c` and `65f37036`.
The [AP08 execution baseline](../../orbit-erp-ap08/EXECUTION-BASELINE.md) and
[AP02 dependency ledger](../../ap02-remaining.md) identify that owning contract.

Sales owners can publish dated price books and customer conditions through
Sales Pricing. The order prices the concrete article or stock position for the
selected buyer, currency, exact quantity and eligible sale unit. The resolver
owns customer, assigned-list, group and standard priority, inclusive tiers,
validity dates, conflicts, configured discounts and exact net rounding. In the
order editor a new eligible item takes the price automatically and its source
and applicable tier are visible. A quantity, unit or customer change refreshes
affected automatic lines. A new line without an applicable price still requires
an explicit positive manual value. Manual values and discounts are held in the
editor. The Sales owner can review and apply an authorized override with a
reason when a managed line requires it. Terms refresh also preserves the
currency of manually priced rows, avoiding any implicit currency conversion.

The order price preview is a private project-scoped read operation at
`POST /api/projects/{projectId}/finance/sales/order-drafts/price-preview`.
It returns the applicable amount and redacted source with a fingerprint.
Native draft writes recheck selected pricing under the order transaction and
reject stale, unreviewed or unauthorized managed prices. The order keeps
the automatic or approved amount and its versioned evidence. Reopening or
saving unrelated changes preserves existing commercial decisions. A current
price publication only affects a new or explicitly reviewed decision. Native
net, manually entered tax and gross calculations continue through the existing
Sales amount contract. Release keeps protected provenance alongside immutable
historical values. Tenant-scoped authoring requires Sales pricing permission.

## Implemented order behavior

The Sales draft reads available billing and distinct delivery addresses, customer
currency, native payment conditions, delivery terms and dispatch instructions.
When only a billing address is available, delivery can follow billing. The
project content language supplies the initial document language because the
current customer profile has no language field. Customer changes refresh
available defaults and preserve edited fields. Existing drafts keep their saved
snapshot when reopened. The explicit customer-defaults action applies current
available values to the order, including a revised payment condition when
requested, through the ordinary versioned save. The customer record keeps its
own write boundary. An unavailable default remains absent and the form offers
manual entry where the native document contract supports it.

The scoped GET under `finance/sales/order-drafts/customer-defaults/{id}`
returns suggestions. The existing draft POST/PATCH accepts optional `terms`.
The ordinary record and release preview expose the stored addresses and document
language for enhanced drafts. Release keeps frozen payment conditions and uses
the stored delivery address for physical delivery. Pickup and service continue
through their own destination contracts. Older draft and issued-document
representations keep their historical behavior. The order uses its existing
versioned snapshots for the new price evidence.

Native shipment method, calculated shipping charges and transport tracking are
AP04 owner dependencies. This work uses the recorded delivery terms and
instructions without introducing a shipping line or carrier status.

## Studio coverage

Full and Quick editing share the Sales draft. The stable address component
now supports both addresses. `sales.order.draft-commercial-terms` is an
optional native placement for language, payment terms, and dispatch information.
The integrated standard renders it with the customer and currency. Compatible
publications keep their placements and the owning form supplies access to terms
when the new optional block is absent. The native draft keeps the same save,
validation, revision and permissions. Existing read layouts use the registered
summary for frozen order data. The existing positions component owns the source,
tier and authorized price review controls. See the [Studio coverage](../studio-ap08-ux.13-coverage.json).

## Implementation paths

| Area | Paths |
| --- | --- |
| Native Sales defaults, draft and release | `apps/api/src/modules/sales/order-draft-terms.ts`, `order-drafts.ts`, `release-order.ts`, `record.ts` and `routes.ts` |
| AP03 catalogue and resolution | `apps/api/src/modules/sales/pricing-store.ts`, `pricing-resolver.ts`, `price-quote.ts`, `order-draft-prices.ts` and the Sales Pricing workspace |
| Versioned application contracts | `packages/schemas/src/sales-order-draft.ts`, `sales-order-release.ts`, `sales-record.ts`, OpenAPI and the generated client |
| Workspace and Studio | `apps/web/src/modules/sales/order-draft.tsx`, `order-draft-commercial.tsx`, `order-draft-customer.ts`, the shared position editor and `packages/studio/src/sales-order-record.ts` |
| Local browser fixture | `apps/web/tests/ap08-ux13-pricing.spec.ts`, `apps/web/tests/ap08-ux13-order-terms.spec.ts` and `scripts/ap08-ux13-pricing-fixture.ts` |

## Initial customer-defaults verification and visual review

The local gallery `.runtime/ap08-ux13/abnahme.html` contains 36 matched
before-and-after pairs from both optimized applications with the same synthetic
customer, article and stored draft. It covers the customer defaults, a missing
price and the recorded draft at 1366 × 768, 1440 × 900, 1920 × 1080, 320 × 740,
390 × 844 and 760 × 900 in light and dark. Review covered the dual addresses,
terms, action visibility and first position at the desktop sizes, the stacked
manual-price prompt on phones, and the unchanged recorded draft with EUR 60.00
net, EUR 11.40 tax and EUR 71.40 gross visible in both builds.

Six optimized Chromium checks passed for the available order workflow.
These include distinct and linked delivery addresses, missing customer defaults,
customer changes with manual values, explicit refresh after a master update,
published Studio layout and role/project denial. The manual-price case compares
USD 38.00 net, USD 7.22 tax and USD 45.22 gross to the native API and checks that
a missing price focuses the required manual input.

Three optimized WebKit checks passed for manual pricing, refresh of a saved
snapshot and the published Studio layout. Two optimized Chromium predecessor
checks passed for saving and restoring the originating list and for a live
conflict with 50 positions. One optimized Chromium check with the Studio
workspace flag off and one without the Designer entitlement passed. This gives
13 functional checks across the available scope. The local browser fixture uses
`E2E_AP08_TERMS=1`, the AP08 fixture API at port 4321 and web at port 4320.
`E2E_AP08_TERMS_VISUAL=before` or `after` selects the comparison phase.

The Studio and frontend unit run passed 249 cases across 29 suites. Scoped
PostgreSQL and authorization verification passed 38 distinct cases across six
suites, including the complete route-by-role matrix. Release checks show the
stored delivery country, a preserved pickup boundary, and retained historical
order values. Direct sale and the existing Sales MCP proposal contract passed
in the targeted native regressions.

Lint, typecheck, optimized build, source and secret checks, the 621-requirement
catalogue and the original AP08 package validator passed. The framework gate
reproduces the three diagnostics from the baseline. Two files reference the
unavailable Analytics pilot file and the validator flags the Analytics compose
entry at line 55. The monorepo-wide test suite was outside the focused run.

## AP03 resolution verification and visual review

The existing local tenant and synthetic acceptance data carried forward through
the additive migration. Forty-two catalogue, resolver and application-role RLS
checks passed. Seven access matrix tests passed with 23 new AP03 and order-price
operations under their Sales permissions. Twenty-nine native API regressions
passed for managed prices, drafts, confirmations, release and the Sales MCP
proposal contract. The two order-price integration cases passed again after the
manual-to-managed adoption fix. They cover owner-only overrides, old snapshot
retention, exact tier boundaries, stale quotes, replay and release provenance.

The optimized Chromium pricing tests demonstrated USD 100.00 standard,
USD 85.00 group and USD 80.00 customer price. At quantity 9.999999, the customer
price stayed USD 80.00. At 10, the inclusive tier applied USD 65.00. Switching
to the carton yielded USD 650.00 net and USD 773.50 gross at 19% tax. After
publishing a new USD 90.00 customer price, the recorded draft kept its stored
amount and a new preview offered the updated amount. A Sales owner reviewed and
saved a manual USD 40.00 unit price with 5% discount and a reason. The same
managed override was denied to an editor. The owner also opened the native
Sales Pricing workspace and inspected the published rules.

The local gallery `.runtime/ap08-ux13-pricing/abnahme.html` contains 36 matched
pairs from optimized builds. The same synthetic customer and article were used
for customer pricing, the quantity tier and the article without a price.
The matrix covers 1366 × 768, 1440 × 900, 1920 × 1080, 320 × 740, 390 × 844 and
760 × 900 in both themes. Review confirmed settled amounts and visible sources
on desktop, stacked price controls on phones and a blank amount with an explicit
manual-price prompt for the unpriced article. At 320 px a focused scroll position
keeps the unit price and source above fixed navigation.

Six additional Chromium cases preserved the existing AP08-UX.13 terms, scoped
access and published Studio layout. Two WebKit checks repeated the managed
pricing round trip and owner override. A Chromium run with the Studio workspace
flag off confirmed the native resolver, tier and snapshot behavior. The final
browser run comprises 12 functional checks. Use `E2E_AP08_PRICING=1` for the pricing
browser fixture and `E2E_AP08_PRICING_VISUAL=before` or `after` for the matched
screenshots. The isolated web and API listen on ports 4320 and 4321.

The Studio and frontend unit run passed 252 tests in 30 suites. Lint, typecheck,
optimized build, source and secret checks, the 621-requirement catalogue and the
original AP08 package validator passed. OpenAPI describes 23 added operations
and two extended native order-draft paths. Five optional Analytics navigation
and module-contribution assertions fail on both this branch and the earlier
unmodified baseline. The framework validator reports the same three prior
Analytics diagnostics recorded above. The full monorepo suite was outside the
focused run.

## Migration, risk and rollback

Risk is high because Sales pricing rules are tenant-scoped and the authoritative
commercial amount is pinned in the order. The Web frontend, backend API and
migration profiles apply in the existing Next.js, Fastify and PostgreSQL stack.
The additive catalogue migration `202612170001_sales_price_books` creates four
Sales-owned tables and has the same DDL as the AP03 branch migration
`202612040151_sales_price_books`. These IDs represent the same change if the
branches are integrated later. The local upgrade applied only the new ID before
starting the application. Workspace and project foreign keys, query indexes, FORCE RLS and the existing
least-privilege app-role grants enforce scope. Existing orders receive no
backfill and their amount fields retain their recorded values.

The catalogue tables can stay in place during source rollback. Once a managed
draft or release exists, keep its evidence and use a forward fix or a compatible
reader. A binary predating the enhanced strict snapshot cannot serve as a direct
rollback for those drafts. The migration and application were exercised against
an isolated PostgreSQL database and synthetic browser fixtures. AP08-UX.14
remains pending.
