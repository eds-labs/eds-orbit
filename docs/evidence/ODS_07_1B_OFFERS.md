# ODS 07.1b Offer management

Local branch `codex/ods-07-1b-offers` builds on the locally accepted ODS 07.1a (`0414f715`) and integrates `origin/main` at `5c4e56d8`. The comparison base is `269d982f`. The application change is `8bb41826` and the browser acceptance changes are `54b58708`.

## Changes

- The offer list uses the shared toolbar and compact field and table roles. Active search and status appear above the results. Clearing a filter uses the draft transition guard and returns focus to the search or, when the Studio layout hides the search, to the table.
- The full editor and confirmation actions use shared controls and ODS roles. The compact line and total layout keeps the save controls reachable. The Quick and full editors continue to share the same draft.
- Offer line and total displays share exact localized currency formatting with the document header. Recorded line discounts appear in the read view and in the conversion review.
- Filters, sorting and pagination retain their server scope. Offer transitions, VAT calculation, prices, accepted snapshots and conversion idempotency retain their existing contracts. Saved Studio field and column keys and publication formats remain compatible.

## Design measurements

The same checker measured the integrated base and 07.1b. It found 70 resolved occurrences, zero added or increased occurrence keys and zero exception changes. The 87 additions reported against the ODS calibration baseline already exist at the integrated base.

| Scope | Before | After |
| --- | ---: | ---: |
| Sales | 1,454 | 1,384 |
| Repository | 5,618 | 5,548 |

| File | Resolved |
| --- | ---: |
| `offer-editor.module.css` | 64 |
| `offer-workspace.tsx` | 3 |
| `offer-record.tsx` | 3 |

Resolved rules cover spacing (38), size (12), typography (7), appearance fallbacks (6), breakpoints (6) and color (1).

Main advanced to `07f8dfe4` during testing. The stack merged cleanly in a separate local checkout (`90117e3c`). With 07.1a applied to that Main as the comparison base, 07.1b again resolved 70 occurrences, with zero additions and zero exception changes. Sales moved from 1,374 to 1,304 and the repository from 5,538 to 5,468. The updated checkout passed the report-mode delivery preflight and the production build. It also passed 33 offer and Finance integration or component tests and two Chromium workflows for the offer lifecycle and two-position conversion. The full regression run and browser matrix use the original integrated base `269d982f`.

## Local verification

Checks use synthetic data, worktree-isolated PostgreSQL and Redis state, and a production Next.js build. Release and conversion in the browser operate on local fixtures. The two VAT and lifecycle browser specs use current automatic VAT behavior. The comparison run had reproduced obsolete manual-tax selectors and a profile fixture without a complete destination before the application change.

| Check | Result |
| --- | --- |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | Passed with a 6 GiB Node heap for TypeScript |
| `pnpm design:check`, `pnpm design:delivery` | Passed in report mode with the latest `origin/main` integrated |
| `pnpm test:design:release` | 65 passed on the full repeat, including 62 with Studio on and three with Studio off |
| Full `pnpm test`, two shards | 10,498 passed, five failed and 55 skipped across 1,063 files. The focused comparison reproduced both assertion failures on the integrated base and 07.1b. The three timed-out cases passed on both in the focused run |
| Targeted Vitest offer, VAT, pricing, money and date fixtures | 49 passed across eight files, including offer permissions, project scoping, price snapshots and lifecycle |
| AP08 Chromium, Studio | 22 passed, including published table and form layouts, native fallback and draft recovery |
| AP08 Chromium, native | 12 passed. Two published Studio cases are exercised in Studio mode |
| AP08 Chromium, without a Studio license | Two passed, covering the full lifecycle and the two-line conversion |
| AP08 WebKit, native | Four passed covering Quick and full, revisions, conversion after a lost response, filter focus and editor density |
| Offer list states | The loading status and error were announced at 390 px. Retrying recovered from an injected 503 and showed an empty search. Clearing the search restored the results and focus |
| Responsive and accessible controls | 26 combinations at 13 widths from 320 to 2,560 CSS px, including 1,020 and 1,021 px. English light and German dark stayed within the page, the mobile primary and search actions measured 44 px, and the measured text contrast met its threshold. Scoped axe checks returned zero violations. Keyboard focus returned after clearing filters with forced colors and reduced motion |

Browser acceptance covers manual and catalogue lines, saved 20- and 50-line drafts, effective prices, discounts, VAT, draft and tab recovery, customer and document references, order confirmations with PDF integrity, and Studio publication and profile restoration. A two-position offer with a discount converts to one order with both source line references and the expected effective price. A repeated request returns the same order ID.

The two reproducible repository failures are in `module-contributions.test.ts`, where the expected queue inventory lacks `erp-workflow-step`, and `rls-matrix.integration.test.ts`, where the expected table inventory lacks seven ERP workflow tables. The three full-run timeouts are in `daily-social-automation.integration.test.ts`. Both focused runs used freshly provisioned local databases and the original assertions and timeout.

The first pinned `pnpm test:design:release` run passed 64 of 65 cases. One Inventory Studio capture differed when its component panel closed. The same checkpoint passed independently and in the complete repeat against the existing reference.

Candidate screenshots and logs are under `.runtime/ods07b/`. Visual samples include the 390 px Studio Quick layout, the 1,366 px native editor with 50 lines and the mobile WebKit conversion recovery. Browser checks use Playwright WebKit. Native Safari and VoiceOver were not sampled.

## Release and rollback

Local verification is the scope of this record. Delivery is held until ODS 06.G is active in blocking mode. Main at `07f8dfe4` still uses report mode. Revert the 07.1b commits for local rollback. A future release correction must pass the active ODS baseline or follow the approved image rollback procedure.
