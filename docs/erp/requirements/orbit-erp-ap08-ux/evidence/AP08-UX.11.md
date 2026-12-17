# AP08-UX.11 · Article and customer search

| Local checkpoint | Value |
| --- | --- |
| Status | DONE · locally accepted |
| Branch | `codex/orbit-ap08-ux11` |
| Start | `f15bce27b93f661aa364f8b04a616cedca58d89b`, checked against remote main |
| Implementation | `6ffc2b431dea25e555bc37c28b5a77a60cce6ab2` |
| Environment | Isolated PostgreSQL and Redis on loopback, with synthetic records and an optimized Next.js build |
| Continuation | [AP08-UX.11–.16](../AP08-UX.11-16.md) |

## Search and saved references

- Order and offer drafts use the same keyboard-operable search. Item results
  show SKU, name, unit, native variant, service or set identity and stock
  availability where the Inventory reader can identify one authoritative
  location. A physical position can be assigned separately. The location
  choice also pages over eligible stock positions and bundle locations.
- Article search matches SKU, name, GTIN/EAN, manufacturer part number and
  alternative identifiers as recorded in Inventory. Drafts accept the
  article master without a physical position. The result distinguishes a
  confirmed balance of zero from a missing or ambiguous location. Switching
  locations on the same stock article retains commercial line terms.
- Customer search matches the native number, name and a city authorized for
  Sales. Offer creation allows existing legacy company references as well.
  A new offer requires a deliberate recipient selection. An authorized
  customer deep link still supplies the recipient, and an existing offer
  keeps its revision's recipient. Contextual CRM creation returns to the
  originating work tab and adopts the new native customer.
- F2 opens the search from an existing position. Arrow keys and Enter
  select a result, Escape closes the results, and paging, empty results,
  permission, request failure and retry have explicit controls or messages.
  A deliberate manual position remains available via the row details and the
  existing manual fields. Article selection fills text and unit through the
  owning form and its native article text reader.

## API and ownership

The project-scoped endpoints sit below `/api/projects/{projectId}/finance/sales`.

| GET path | Query and supported projection |
| --- | --- |
| `line-catalog/search` | `q`, `page`, `pageSize`. Returns ordered saleable matches and `hasMore`. |
| `line-catalog/references` | Exactly one `articleId` or `itemId`. Returns the master's units and paged locations or the exact saved position. |
| `customer-search` | `q`, `page`, `pageSize` and optional `includeCompanies`. Exact lookup accepts a scoped `customerId` or `companyId`. |
| `context` and the Sales overview | Draft callers omit the full directories or catalogue with `includeDirectory=false` and `includeCatalog=false`. Default callers keep the previous projection. |

Directory searches default to 20 results and accept up to 50. Sales
authorization, Inventory access, project predicates and RLS still govern
the corresponding queries. The CRM projection exposes a Sales-visible city
only. A saved reference continues through AP08's native Sales write
validation and versioned draft. The direct-sale stock selection continues
to use its existing position-first path. Prices, totals, reservations and
release continue through their existing native contracts.

The principal code paths are the Inventory and CRM readers, the Sales routes,
shared search and position controls and the offer and order form bindings.
OpenAPI and the typed client describe the new reads. The
[Studio coverage](../studio-ap08-ux.11-coverage.json) records the same
order customer field and both registered line editors across quick and full
views. Current standards, publications and profiles use the existing layout
resolver and protected actions. The native fallback uses the same controls.

## Local verification and visual review

The Playwright fixture creates at least 1,000 articles and customers, native
variants, a service, a set, a zero balance, an unassigned and a blocked
article, and a sibling-project record. The browser test selects records with
F2, arrows and Enter, checks the request pages and failure states, and reads
the persisted order draft and offer revision after saving.

The comparison uses the same seeded project and both optimized web builds.
The local gallery `.runtime/ap08-ux11/abnahme.html` pairs customer and article
screens at 1440 × 900, 1366 × 768, 1920 × 1080, 390 × 844, 320 × 740,
760 × 900 and 761 × 900 in light and dark appearance. Review checked the
56 captures for full result names and visible focus. The browser also
checks that the document does not exceed the viewport, the dropdown and
input do not overlap, and the mobile navigation stays below the focused
input and results. An initial mobile overlap after late form loading was
corrected and the comparison was recaptured in the standard layout.

| Optimized browser checks | Passed |
| --- | ---: |
| Chromium with Studio, including standards, publication, profile and native controls | 26 |
| WebKit order and offer persistence with the targeted master records | 1 |
| Chromium with the Studio workspace flag off | 3 |
| Chromium without the Designer entitlement | 3 |
| Total functional checks | 33 |

The two targeted Vitest runs passed 125 tests across 13 suites. They cover
the new reference and directory reads, Sales and trade-set operations,
native customer and order drafts, Inventory identity, shipping and address
context, the route access matrix, and Studio registry and profile contracts.
The new API case adds 1,005 filler articles and 1,005 filler customers
alongside its native specimens. The optional Inventory relation benchmark
was skipped by its configuration. The repository-wide run was stopped
after the affected suites finished. Its full result is unverified.

Build, lint, typecheck, source and secret checks, the 621-requirement
catalogue and the original AP08 package validator passed. The framework
validator reproduces the baseline analytics diagnostics. Two documents
refer to the unavailable Analytics pilot file and the validator flags
the YAML list entry at line 55 of the Analytics compose file.

The local AP08 fixture is seeded with `E2E_AP08_SEARCH=1` using
`scripts/ap08-order-list-fixture.ts` in the isolated worktree database.
The focused browser spec is `apps/web/tests/ap08-ux11-search.spec.ts`.
Run it with the AP08 fixture API at port 4321 and the optimized Orbit
web server at port 4320. `E2E_AP08_SEARCH_VISUAL=before` or `after`
selects the screenshot matrix.

## Risk and rollback

Risk is high in the local environment because the new reads include
tenant-scoped master data and Sales-visible address information. The web
frontend profile is primary, with the backend API, tenant-isolation and
data-safety checks. The existing Next.js, Fastify and PostgreSQL stack and
feature workflow apply. Review covered load limits, access and scope,
stable field and component IDs, keyboard navigation, draft guard and
validation. The tests use loopback services and synthetic keys.

A source revert restores the old selection UI and readers. There is no
schema migration, data backfill or new persisted reference representation.
The next task in the package is AP08-UX.12.
