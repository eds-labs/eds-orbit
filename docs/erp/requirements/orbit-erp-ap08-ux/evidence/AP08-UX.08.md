# AP08-UX.08 · Studio standard layouts and work profiles

| Local checkpoint | Value                                                                     |
| ---------------- | ------------------------------------------------------------------------- |
| Status           | DONE · locally accepted                                                   |
| Branch           | `codex/orbit-ap08-ux-08`                                                  |
| Start            | `272a3b05`, locally accepted AP08-UX.07                                   |
| Implementation   | `294d4cff8c96f895a09289dc8fcacaae0535c95a`                                |
| Environment      | Isolated local PostgreSQL and Redis with synthetic Sales records          |
| Requirements     | UX-001, UX-002, UX-003, UX-006 and UX-022 within the affected Sales views |

The branch continues from the accepted UX sequence. Its common ancestor with
the checked `origin/main` is the package's AP08 baseline `b1bf1fe2`. Remote
main was `4039c517` during preflight.

## Sales standard

- The offer list shows the status and validity beside the customer. Revision
  and last update follow those decisions in the visible table.
- The delivery list places document type before the date. Quick and full
  views use Overview and Line items in the same order. Quick opens the
  line items, while the full record opens the overview.
- The invoice table shows document status, issue date, total and source status
  near the invoice and customer. Source order, delivery and service references
  remain available in Studio or through the authorized source sections.
  Quick opens verified source allocations for an applicable issued invoice.
  Drafts open their line items.
- The shared Sales header keeps the primary business action in its existing
  position. Studio controls sit beside the view tools. The list owns the
  single profile control during Quick editing of offers, orders and invoices.
  The full order exposes profile selection next to its existing layout tools.

## Reference profiles

The existing starter choices create unassigned project drafts. Publication,
assignment and personal selection use the existing Studio workflows.

| Starter                | Orders opening section | Additional configured work tables                                    |
| ---------------------- | ---------------------- | -------------------------------------------------------------------- |
| Sales                  | Overview               | Offers and Sales cockpit                                             |
| Warehouse and shipping | Line items             | Deliveries and the backlog where Inventory is active and readable    |
| Accounting             | Documents              | Deliveries and the invoice list where Finance is active and readable |

The starters use the actor's current approved registry entries and projected
columns. The availability check covers the Sales view and the additional
source module, when applicable. The runtime projects a published layout for
the current user and module state, including the Finance-only payment
column in the order list. The native UI and API retain Sales, Inventory and
Finance permissions separately.

Existing published project and organization layouts, personal table
and form preferences, and previous profile snapshots use their current
resolution and restore rules. No migrations are needed. The compatibility
check took the previous version of each relevant definition directly from
the start commit. Seven saved table defaults round-tripped with the same
IDs, filters, sorts, permissions and protected columns. Thirty-two previous
German and English Quick and full layouts remained valid for publication.

In the browser, canceling a profile change kept the dirty address in the
order editor without writing a selection. Confirming discard saved a single
layout preference. The stored draft version and address stayed unchanged.
The three starter profiles each resolved to the selected profile on an
additional work table. Restoring the standard returned the original Order
columns and the order record response matched before and after the profile
operations. The request log contained no business writes during switching
or restore. The [Studio coverage](../studio-ap08-ux.08-coverage.json)
records the stable view IDs, scope and protected behavior.

## Original visual references

The tracked images matched the original AP08 v2 archive byte for byte.

- [Order workspace](../../orbit-erp-ap08/references/primary/01-order-workspace.png)
- [Order record](../../orbit-erp-ap08/references/primary/02-order-record.png)
- [Sales document board](../../orbit-erp-ap08/references/supplementary/06-sales-document-board.png)
- [Customer, returns and profile board](../../orbit-erp-ap08/references/supplementary/10-returns-profiles-board.png)

## Visual review

The local comparison is at `.runtime/ux08/abnahme.html`. The start and final
optimized builds used the same authenticated fixture. Hashes of the
authorized order, offer, delivery note, invoice and Studio draft responses
matched. The four additional work profile images show the actual selected
profiles in the browser.

| View                                                      | Widths in pixels               |
| --------------------------------------------------------- | ------------------------------ |
| Order list                                                | 320, 390, 760, 761, 1440, 2560 |
| Order Quick and full record                               | 390, 1440                      |
| Offer, delivery and invoice lists, Quick and full records | 390, 1440                      |
| Studio order draft Quick and full order record            | 390, 1440                      |

The 32 pairs share a 900 px height. Captures at 390 and 2560 px use dark
appearance. The invoice list keeps the document and source statuses visible
at 1440 px. The delivery list and Quick show the same type in text. The
desktop delivery Quick starts on Line items while the Overview tab is
visible beside it. The mobile cases keep the page within its viewport.
The list's single Studio picker and the full order picker were verified
against the previous placement.

## Local verification

The optimized build, lint, typecheck, framework, requirements catalogue
and original AP08 package validator passed. The affected regression run
passed 376 tests across 50 files. It includes
Studio forms, tables, publication and profile persistence, the Sales
document regressions, access matrix and tenant row-level safeguards.
The local acceptance runs the affected suites. Repository-wide tests
were outside this run.

| Browser coverage on the local optimized build                                                                    | Passed |
| ---------------------------------------------------------------------------------------------------------------- | -----: |
| Chromium, Studio configuration, role starters, personal scope, published tables, Sales records and draft editors |     36 |
| Chromium, native fallback with the Sales Studio flag off                                                         |      7 |
| Chromium, native fallback without a Designer licence                                                             |      7 |
| WebKit, Sales Quick views and profile guard                                                                      |      6 |
| **Total**                                                                                                        | **56** |

The initial starter browser assertion expected a user assignment for a
manually selected profile. The corrected assertion verified the existing
`choice` resolution and passed for all three profiles. Tests also verified
stored profile scope and restoration, permission and module denial, and
record selection in Quick. All browser logs are in `.runtime/ux08/`.

## Review and rollback

Risk is high in the local environment because starters can expose different
authorized views and the profile control interacts with active drafts. The
primary profile is web frontend, with the backend API and tenant-isolation
rules applied to starter creation. The implementation uses the existing
`web-next-custom-postgres` preset and feature workflow. Review covered the
definition of done, code review, security and accessibility gates. The change
uses the existing Studio routes, permissions and configuration format.
Rollback is a local revert of the implementation commit. The next task is
AP08-UX.09. The branch and all test activity remain local.
