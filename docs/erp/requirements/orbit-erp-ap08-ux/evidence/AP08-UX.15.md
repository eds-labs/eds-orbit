# AP08-UX.15 shared offer and order editing

| Item | Value |
| --- | --- |
| Starting revision | `ca93f254d18661004221bf489893341689766d1e`, locally accepted AP08-UX.14 |
| Implementation | `ba09adcb42a7a3dcb21c764d1bd954c4136473ba` |
| Status | DONE locally. AP08-UX.16 remains TODO. |
| Branch | `codex/orbit-ap08-ux15` |
| Environment | Isolated local PostgreSQL and Redis, synthetic Sales records, optimized Orbit web and API |
| Risk and workflow | High, local feature workflow. Web frontend primary, native Sales contract and tenant checks reviewed. Existing Next.js, Fastify and PostgreSQL stack. |
| Requirements | UX-006, UX-007, UX-015, KUN-056, KUN-057, ARC-006, SAL-002, SAL-003 and SAL-014 |
| Studio | [Coverage](../studio-ap08-ux.15-coverage.json) |

## Implementation and authority

- The offer reference, Quick Open offer action and list row double-click resolve
  a scoped offer revision. Sales write access and a current draft are required
  for automatic edit. The record view shows the saved revision and the existing
  explicit revision action for eligible fixed versions. Dirty inputs remain
  accessible for recovery after a conflicting revision.
- Full and Quick offer drafts use the same search, multiple selection, row
  editor, tax and net preview, keyboard navigation and focused save dispatch as
  orders. Offer validity, document language, text, recipient and commercial
  details use the native Offer form and posting contract.
- Save and Ctrl/Cmd+S return to the saved draft revision. Save and close leaves
  the editor after persistence. Reviewing the saved offer exposes existing
  release, rejection, acceptance and conversion actions. Each persisted Offer
  revision has its own ID. The reference and retained line IDs carry over.
- The accepted-offer conversion keeps its native explicit action and
  idempotency. The order and its lines link to the accepted offer revision and
  its source lines. The accepted snapshot supplies effective prices, terms,
  quantities, unit conversions and texts.
- The existing Offer list and Quick/detail Studio IDs and layout placements
  carry the shared editor. The native form covers publications without a
  usable editor placement. Protected saves and lifecycle operations stay
  under the native form and Sales service.

## Browser sequence

1. Open New offer from the Offers list. Select the scoped customer, enter the
   recipient, billing address and validity. Press F2 in the first quantity,
   search for the stock master by SKU, and choose it with Down and Enter.
   The first row receives Quantity focus. Enter two units, advance to Net
   unit price and enter 25.00 EUR. Set 19% tax in Details and confirm the
   server preview shows 50.00 EUR net. Ctrl+S writes one draft.
2. Open that offer by its reference from the list. Save and close on the
   clean draft returns to the list and selects it in Quick without a POST.
   Reopen the reference, change quantity to three and press Cmd+S. The new
   revision keeps the reference, position and article IDs, price and
   validity. The original revision opens as superseded and offers no new
   edit action. A project Viewer receives the native 403 for reading and
   releasing the offer.
3. Review another persisted offer and explicitly release it. Open its new
   revision in Quick. An invalid payment choice focuses the native error
   without writing. Discard, re-enter the change and open the full editor
   with the same draft. Save the successor, release it, record acceptance
   and create the order. Repeating conversion returns the same order ID.
   The order links to the accepted offer ID and revision and to the
   original line ID. API and browser checks cover the frozen description,
   the 1.5-hour quantity and unit snapshot, effective 120.00 EUR price,
   delivery terms and the document flow link back to the offer.

## Verification

| Check | Result |
| --- | --- |
| Repository lint, TypeScript and optimized build | Passed on Node 24. |
| Sales, Studio and PostgreSQL API regressions | 318 Vitest tests across 44 files passed. Includes offers and conversion, Sales roles, article reference and Direct Sale approval. |
| Offer parity and feature-off mode | Two Chromium cases passed for keyboard save, clean Save and close, direct reopen, stable line IDs and Viewer denial. The scoped mobile offer intake and quantity focus also passed with Studio off. |
| Offer lifecycle and compatibility | Seven Chromium cases passed for native lifecycle, Quick publication and profile, both work-tab paths and the existing article catalog. Full Studio publication and restore, and large-catalog search persistence, each passed a separate case. |
| Direct Sale | Two Chromium cases passed in a synthetic project with Inventory disabled, covering recovery after a lost booking response, and published, profiled and restored layouts. |
| AP08-UX.14 shared editor regression | Six Chromium cases passed, covering order keyboard intake, explicit batch selection, validation, cursor, Shell guard, Studio and 50-line Quick and mobile editing. |
| Requirements and package | Catalog validation, AP08 package validation, 11 requirements tests, diff and secret-pattern checks passed. |
| Framework scan | Three baseline Analytics diagnostics remained. Two existing documents refer to the missing pilot file, and the Analytics Compose check flags a YAML list entry on line 55. |
| Full monorepo suite | Verification used the affected Vitest and browser suites. Unrelated monorepo suites were outside the focused run. |

## Visual acceptance

The 28 visually reviewed pairs use the same database IDs for saved offers
with four and 25 positions. Chromium runs the starting and final optimized
builds at
1366×768, 1440×900, 1920×1080, 2560×1440, 760×900, 390×844 and
320×740 in light and dark. The capture checks require the old editor on the
baseline and shared intake on the candidate. The settled net totals are
165.75 EUR for the four-line offer and 1,614.75 EUR for the 25-line offer. No page-level horizontal
overflow was observed. The compact full header keeps the recipient, revision,
validity, Save bar and intake reachable. At 1440×900, two editable rows fit
in the initial viewport. The 25-line comparison shows the compact table and
pinned controls while scrolling.

The local gallery `.runtime/ap08-ux15/abnahme.html` links to the original
PNG files and supplemental keyboard and native mobile captures.
`.runtime/ap08-ux15/capture-manifest.json` records the optimized build IDs,
paired data, viewport dimensions and hashes. Use the existing isolated AP08
browser fixture with `E2E_AP08_OFFER_PARITY=1` to run
`apps/web/tests/ap08-ux15.spec.ts`. Set `E2E_AP08_OFFER_VISUAL=before` or
`after` for the corresponding optimized build.

## Risk and rollback

Automatic editing checks the scoped detail response rather than the list
projection. The existing Sales role matrix, optimistic conflict handling and
Offer validators govern all writes. The local verification covers invalid and
historical editing, immutable revisions, denied read/write access, native
conversion, published Studio configuration and the existing Direct Sale flow.
Revert the AP08-UX.15 commits in reverse order to restore the previous local
application. Both revisions use the existing Sales API and database schema.
