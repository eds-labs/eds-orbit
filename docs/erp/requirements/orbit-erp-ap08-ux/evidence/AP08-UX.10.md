# AP08-UX.10 · Article selection in offers and order drafts

Locally accepted. Started from `24a435e3` on `origin/main` and
implemented in `f4cd62c6`. The test environment is the isolated `codex/ap08-ux10-sales-article-catalog` worktree with real
PostgreSQL and Redis and synthetic customers, items and stock movements.

## Cause and contract

The picker projected physical stock positions as the only option for
stock-tracked articles. The same Inventory policy rejected those articles
when Sales supplied their article master ID. A sellable article with no
position consequently appeared as an empty search.

- The same line catalogue serves offers and order drafts. It projects
  sellable stock-tracked article masters, non-stock articles and sets
  independently of their balances. Existing stock-position references
  remain valid and can be selected explicitly for a particular location.
  Separate SKUs retain their own article identities.
- Sales stores the selected scoped article ID and native unit conversion in
  the commercial document. Stock-tracked quantities still have to convert
  to a whole stock base-unit count. A set without a location stores the
  activated BOM, including its quantities and version, in the private
  snapshot. A set with a chosen location retains its existing allocation.
- Draft release or accepted-offer conversion pins a physical position for
  warehouse fulfilment. It can bind a unique position with a zero balance.
  Missing or ambiguous positions stop materialization. A specific position
  can be chosen in the document editor before release or acceptance.
  Accepted offers keep their original terms. Conversion requires a unique
  location when an accepted revision has no explicit warehouse selection.
- Reservation and delivery enforce their existing quantity guards. Direct
  sale continues to check physical availability during posting. A deferred
  set allocation uses its frozen BOM and the same component rules even
  after a later BOM version is activated.
- `GET /api/projects/{projectId}/finance/sales/line-catalog` returns
  `availability` as `ready`, `forbidden` or `unavailable`. It adds
  `stockArticles` and the owning `articleId` to optional explicit position
  choices. The UI distinguishes loading, a request error with retry,
  permission denial, a disabled catalogue and a completed search with
  zero matches. Manual lines and stored article references remain visible
  in an unavailable catalogue.

## Risk and rollback

Risk is high because Sales persists project-scoped references and the change
affects the boundary between commercial documents and stock. Backend API is
the primary profile, supported by Web Frontend and Fullstack SaaS. The
existing Next.js and PostgreSQL stack and the bugfix workflow apply.

Reads and materialization use the existing workspace and project predicates
and PostgreSQL RLS. A denied catalogue response contains empty collections,
and existing Inventory role checks still govern reference writes. Release
and offer discount approval bind any newly resolved positions. Existing
posted lines and their references use the existing stock, service and set
representations. There is no migration or backfill.

Rollback uses a source revert. Documents that use the new unallocated
article or set representation need the updated runtime for release or
conversion. A rollback to the old runtime can therefore pause those pending
documents. Keep the saved commercial records and restore processing with a
forward fix.

## Local acceptance

| Specimen | Verified result |
| --- | --- |
| Stock-tracked master without a position | Order and offer save and reopen the same article ID. The draft stays editable when release has no position. A later receipt permits the existing warehouse workflow. |
| Existing position with balance zero | Draft save and release are possible. Reservation and delivery reject the unavailable quantity. |
| Available stock position | The stored commercial quantity resolves to the same scoped article, and the existing reservation and delivery behavior applies. |
| Service and separately configured Sales block | The service remains selectable as a non-stock article. The blocked article is absent from the catalogue and its new reference is rejected. |
| Native variant group and sets | Two variant members retain separate catalogue and document IDs. An unallocated set can be saved before its component positions exist. Its private frozen composition remains traceable by Recall and is used later even when a new BOM has become active. |
| Tenant, role and direct sale | Cross-project references are rejected. An Inventory-denied Sales editor receives a redacted catalogue state. Immediate sale with insufficient stock is rolled back, and retry after receipt uses the existing booking workflow. |

Real PostgreSQL coverage includes the four dedicated cases in
`sales-article-selection.integration.test.ts`, the 35 existing draft and
operations checks, and 19 trade-set and article-relations checks. Each
suite uses `.runtime/test.env` from `scripts/test-db-for-worktree.ts`.
Run the focused checks with `pnpm test sales-article-selection
sales-order-drafts sales-operations sales-trade-sets sales-article-relations`
and the corresponding local application settings. The acceptance logs
are in the worktree under `.runtime/`.

The broader Sales and Inventory run passed 335 checks across 67 files.
Four configuration-gated checks were skipped by their suites because the
optional XRechnung validator and the Inventory benchmark options were
disabled.

`pnpm lint`, `pnpm typecheck`, `pnpm build`, the ERP requirements
catalogue and the AP08 package validators passed.
At acceptance, the framework validator reported two findings on both the
starting revision and this branch. It treated the external [FamilyPlan pilot
guide](https://github.com/eds-labs/FamilyPlan/blob/3a5a0a06/docs/analytics/ORBIT_PILOT.md) as a missing Orbit file and flagged the flow-style
health-check argument `-e` in `infra/analytics/compose.yml`.

The picker stays inside the registered Sales editor. Studio view, field
and layout identifiers keep their existing contract. The standard and
published Sales editor surfaces use the same catalogue projection and
reference workflow.

Chromium passed the three new catalogue cases and nine existing
position-editor and work-tab regressions. The browser exercised keyboard
selection, persistence, real legacy stock options, permission denial and
the catalogue loading, retry and empty-result states. In the new browser
case an Inventory API read after both saves confirmed that the
unassigned article still had no positions.

The same synthetic article and database were used for the visual comparison
at 1440 × 900 and 390 × 900. On the baseline the focused search displays
zero matches. On the corrected screen the article can be selected with
the keyboard and the description and base unit fill in. The saved offer
also reopens at mobile width with its original selection. Local screenshots
are under `.runtime/ap08-ux10/browser/`, including
`before-order-search-1440.png`, `after-order-search-1440.png`,
`before-order-search-390.png`, `after-order-search-390.png` and
`offer-catalog-390.png`.

The native select can abbreviate long SKU and item names within the compact
columns. The stored document description remains available in its own
field. The synthetic browser processes were stopped after verification.
No production deployment was requested or performed.
