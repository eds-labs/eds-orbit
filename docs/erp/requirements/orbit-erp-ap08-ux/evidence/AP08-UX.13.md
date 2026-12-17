# AP08-UX.13 · Order defaults, addresses, prices and terms

| Local checkpoint | Value |
| --- | --- |
| Status | BLOCKED on AP03. Available scope verified locally 2026-12-17T20:10:51+01:00. |
| Branch | `codex/orbit-ap08-ux13` |
| Start | `f7722685972fdfdd16ff32e68bef1986cc5ac8da`, locally accepted AP08-UX.12 |
| Implementation | `5b6dd4e72947e433b671fe834e759b9a082b3df9` |
| Environment | Isolated loopback PostgreSQL and Redis, synthetic Sales records |
| Requirements in scope | KUN-020–022, KUN-036–039, SAL-002, SAL-003 and UX-015 |
| Open price requirements | PRE-011, PRE-012 and the Sales part of PRE-023 |
| Continuation | [AP08-UX.11–.16](../AP08-UX.11-16.md) |

## Blocker

The branch has no authoritative Sales price catalogue or AP03 resolver for
customer, group or quantity-tier pricing. The owner-side Sales line preview
calculates exact amounts from explicit pricing inputs. Its recorded price
source is manual. The Purchasing price resolver owns supplier costs. The
[AP08 execution baseline](../../orbit-erp-ap08/EXECUTION-BASELINE.md) and the
[AP02 dependency ledger](../../ap02-remaining.md) assign automated Sales
selection to AP03. Full AP08-UX.13 acceptance depends on that native contract.
The supported price flow identifies a missing price and requires an authorized
manual entry. Amounts, discounts, units and tax still use the existing server
calculation. A customer refresh preserves the currency of positions with prices,
so the same amount cannot silently acquire a different denomination.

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
representations keep their historical behavior. There is no schema migration.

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
summary for frozen order data. See the [Studio coverage](../studio-ap08-ux.13-coverage.json).

## Implementation paths

| Area | Paths |
| --- | --- |
| Native Sales defaults, draft and release | `apps/api/src/modules/sales/order-draft-terms.ts`, `order-drafts.ts`, `release-order.ts`, `record.ts` and `routes.ts` |
| Versioned application contracts | `packages/schemas/src/sales-order-draft.ts`, `sales-order-release.ts`, `sales-record.ts`, OpenAPI and the generated client |
| Workspace and Studio | `apps/web/src/modules/sales/order-draft.tsx`, `order-draft-commercial.tsx`, `order-draft-customer.ts`, the shared position editor and `packages/studio/src/sales-order-record.ts` |
| Local browser fixture | `apps/web/tests/ap08-ux13-order-terms.spec.ts`, `scripts/ap08-order-list-fixture.ts` and `scripts/ap08-ux13-fixture.ts` |

## Local verification and visual review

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

## Risk and rollback

Risk is high in the local environment because the feature reads Sales-visible
customer addresses and carries prices and terms into the document snapshot.
Web frontend and backend API profiles apply with the existing Next.js,
Fastify and PostgreSQL stack. The feature review checks the authorized data
boundary, exact decimal amounts, partial writes, optimistic versions, existing
snapshots and browser draft continuity. The local source can be reverted while
the isolated acceptance database remains with this branch. The previous binary
uses a strict draft schema and rejects enhanced draft JSON with `terms`.
Rollback after enhanced drafts have been written would require handling those
snapshots first. AP08-UX.14 remains pending. Resume this task after AP03.
