# AP08-UX.06 · Follow-up documents and document flow

| Local checkpoint | Value |
| --- | --- |
| Status | DONE · locally accepted |
| Branch | `codex/orbit-ap08-ux-06` |
| Start | `9090e1f60c7cc1fd35887f6d30e610b38b280723`, locally accepted AP08-UX.05 |
| Implementation | `fe6ae6fd159ee92a47beb34a4589f5d5eaed1995` |
| Environment | Isolated local PostgreSQL and Redis with synthetic Sales records |
| Scope | Existing TypeScript/Next.js Sales workspaces and the existing Sales read and write contracts |

The branch continues from the accepted UX sequence. Its common ancestor with the
checked `origin/main` is the package's AP08 baseline `b1bf1fe2`. Remote main was
`4039c517` during preflight.

## Interaction

Single deliveries retain the current stock-based quantity proposal and review
it with the delivery date, destination, selected quantity and remainder. The
existing quantity, destination and transport controls handle exceptions. Batch
delivery reviews group the ready, booked and blocked results by order. Combined
delivery reviews retain each eligible source and allow quantity changes through
a disclosure. The server still validates the preview before the explicit
booking. Verified receipts link to the booked notes. When a booking response is
lost, the recovery action checks or sends the original request with its
original identity.

Invoice drafts propose the currently billable quantities for the authorized
source. The quantities can be amended for a partial invoice. Consolidated
invoices retain individual delivery positions, and service invoices use the
source units and decimal quantities. The issued record opens from the verified
receipt with the assigned invoice number and exact document link. A competing
issuance prompts a reload so the user can review the current source
quantities and generate a fresh preview.

The document flow and source list expose direct links to the records from the
existing Sales graph. Node types distinguish offer, order, delivery note,
invoice, correction and payment. The original source quantities, branches and
document inspector remain available. Corrections open on their original invoice
with the correction selected. A payment with an authorized Finance record opens
on that booking. The existing Logistics projection returns outbound status per
order line and delivery. A direct shipment link would require a
shipment-specific projection with access to the exact shipment ID.

[Studio coverage](../studio-ap08-ux.06-coverage.json) describes the existing
placements and protected native controls. The original view, component,
table, field, filter and sort IDs continue to apply.

## Original visual references

The tracked images match the downloaded AP08 v2 originals byte for byte.

- [Document flow](../../orbit-erp-ap08/references/primary/05-document-flow.png)
- [Editor and assistant board](../../orbit-erp-ap08/references/supplementary/03-editor-assistant-board.png)
- [Sales document board](../../orbit-erp-ap08/references/supplementary/06-sales-document-board.png)

## Visual review

The local comparison is at `.runtime/ux06/abnahme.html`. The two builds use
the same authenticated local fixture. Record responses for both open orders,
the order with its posted delivery and invoice relations, and the draft
match their original SHA-256 fingerprints. Batch and consolidated previews
are reviewed before any booking. Captures contain synthetic records only.

| View | Widths in pixels |
| --- | --- |
| Single delivery review and invoice issue review | 320, 390, 1440 |
| Batch review, consolidated delivery review and source list | 390, 1440 |
| Document flow | 320, 390, 760, 1440, 2560 |

There are 17 before/after pairs at a height of 900 px. The 390 and 2560 px
captures use dark appearance. The phone review shows the booking decision and
positions without document-level horizontal scrolling. The flow diagram can
scroll horizontally in its own region. The source list offers the same linked
records in a vertical view. An additional capture shows the invoice position
disclosure opened by keyboard at 390 px with its focus outline.


## Local verification

The workspace passed `pnpm lint`, `pnpm typecheck`, the optimized
`pnpm build`, `pnpm framework:check`, the requirements catalogue, the AP08
package validator and `git diff --check`. The Studio compatibility check
validated 20 localized layouts from the start commit against the current
registry. Their original placements and component metadata match.

The complete Vitest run reported 9,786 passing tests and nine skipped tests.
One unrelated test file failed to load while a local build regenerated the
Prisma client. The callback suite passed all three cases when run again after
generation. The targeted API run including that file passed 46 tests across
nine files. The focused Studio and Sales UI run passed 257 tests across 34
files. The logs are in `.runtime/ux06/`.


| Browser coverage on the local optimized build | Passed | Skipped |
| --- | ---: | ---: |
| Chromium, Studio delivery assistant, batch and consolidation | 8 | 0 |
| Chromium, Studio invoice drafts, issuance, consolidation and allocations | 9 | 0 |
| Chromium, exact document relations, permissions and Studio placements | 4 | 0 |
| Chromium, related record headers, offers, orders and quick workspaces | 18 | 0 |
| Chromium, service, direct sale, F06 advances, XRechnung and milestones | 11 | 0 |
| Chromium, native Sales without Studio | 10 | 1 |
| Chromium, Sales without a Designer licence | 10 | 1 |
| WebKit, delivery, invoice and document flow | 5 | 0 |
| **Total** | **75** | **2** |

The initial browser groups reached the local request limit during test setup.
The remaining cases passed with fresh fixtures on the same build. The two
skips cover a Studio-specific batch case outside Studio. A separate batch
booking case passed in both of those variants. Chromium checks the graph link
with Tab, and WebKit checks it using the macOS link-navigation shortcut
Option-Tab. Both engines exercise record activation with Enter.

The browser checks used the isolated Sales API and compared persisted
records, quantities, stock and receipt identities. They exercised an entire
six-unit standard delivery and recovery of its lost response, a 6 + 4 split
with a rejected stale preview, batch reconciliation, and consolidation
with an incompatible order left separate. They also covered partial issuance,
grouped sources, a 1.5-hour service invoice without Inventory, and a competing
issuance that left two units available. The graph and source list opened
the exact offer revision, delivery, invoice, correction or authorized
Finance record.


## Review and rollback

Risk is high in the local environment because the interface opens existing
booking and issuance actions. The API remains responsible for authorization,
versions, preview hashes and transactional idempotency. The local review covers
competing writes, lost responses and exact persisted receipts, along with
module, role, project and Studio variants. Rollback is a local revert of the
frontend implementation commit.

The next task in the package is AP08-UX.07.
