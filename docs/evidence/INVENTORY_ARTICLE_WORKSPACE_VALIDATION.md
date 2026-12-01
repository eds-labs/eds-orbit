# Inventory article workspace validation, 2026-12-01

## Environment

The feature branch is based on PR #200 at `1646690f`, which was open during implementation. The underlying `origin/main` reference was `b28613c6`. The API, PostgreSQL, Redis and browser processes used a worktree-specific local test environment. All article, member, sales and logistics data were synthetic. See the [contract, migration rationale and rollout plan](../plans/INVENTORY_ARTICLE_WORKSPACE.md).

## Results

| Check | Observation |
| --- | --- |
| Historical migration | Ran `node scripts/test-inventory-migration.ts` with pre-migration stock and duplicate SKUs. The test compared every original field on stock, stock movements, Sales lines, deliveries, shipments and returns. Each stock row received its own article UUID. Existing keys, balances, reservations and historical references matched. The legacy INSERT succeeded with the new grants and scoped application role. |
| Inventory REST API | Six integration cases cover text GTIN with a leading zero, persistence, versioned partial edits, explicit zero-stock positions, independent filters, distinct recursive counts, stable paging and null sorting, preference scoping and malformed settings, changed-payload retry rejection, role and module restrictions. |
| Database and HTTP access | The 19-case RLS matrix passed with populated article, category, assignment and user preference tables. The seven-case HTTP matrix passed after review of the ten new route/method cases. Existing route outcomes matched the baseline. |
| Sales and Logistics | The targeted suite run passed 33 tests across Inventory, Sales operations and customer shipping. The Chromium Sales flow passed from stock receipt through linked offer, reservation, partial delivery, exactly-once Finance handoff and invoice download. The Chromium shipping/returns flow passed on the optimized build with the isolated carrier and separate customer sessions. |
| API artifacts | `pnpm api:generate` regenerated the OpenAPI and web client artifacts. Seven new paths were added. Existing OpenAPI path definitions and the separate versioned public specification matched the baseline. |
| Code and release checks | `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm framework:check`, `pnpm secrets:check`, `pnpm test:coolify-compose` and `git diff --check` passed. |
| Browser | Three Inventory acceptance cases passed in Chromium and three in WebKit. Both passed with the optimized Orbit build, authenticated API and test DB. The two browsers used separate fixture projects. |

## Browser interactions

- Created an article through the form, preserved its leading-zero GTIN through reload, found it by GTIN, used keyboard tab navigation, retained the edit across a forced failed save and resolved a real version conflict. An actual shell link prompted for the draft, saved it and completed navigation. A save from the categories tab moved focus to a malformed GTIN field in Master data.
- Created a category and child in the UI and saved a multi-assignment. Selected the parent with descendants and an independent warehouse filter, showing a single count. Reconciled concurrent assignments while removing one category locally and retaining the other editor's addition.
- Submitted a booking to the second of two warehouse positions. The test forwarded the first POST to the real API, discarded its response and temporarily hid two result reads. After switching tabs and article, it retried the exact key/payload. Only the original target balance changed, by five units once. The API integration test independently checked a single movement row and the rejection of a changed command under the same key.
- Changed visibility, width, order and sort with the column controls. The browser verified ascending/descending `aria-sort`, server persistence after reload and restoration of defaults. The detail separator changed height by keyboard. On mobile, the context chooser preserved the category and the quick-details jump moved focus to its region.
- The populated German route passed document-width assertions at 320, 390, 759, 760, 761, 1440 and 2560 CSS px, in both appearances and both browsers. The review found narrow-desktop overflow in WebKit at 761 px before the context column was adjusted. Both final runs passed at this width.

- [Desktop, light, 2560 CSS px](inventory-article-workspace/desktop-light-2560.png)
- [Mobile, light, 320 CSS px](inventory-article-workspace/mobile-light-320.png)
- [Mobile quick details, dark, 390 CSS px](inventory-article-workspace/mobile-details-dark-390.png)

The browser test exports the remaining viewport and appearance captures through Playwright's output directory. Set `E2E_INVENTORY=1`, point `E2E_SEED` to an isolated synthetic owner fixture and run `pnpm test:e2e apps/web/tests/inventory-articles.spec.ts`. Set `PLAYWRIGHT_BROWSER=webkit` for WebKit. The existing `scripts/business-sidebar-browser.ts` fixture supplies compatible synthetic module activation and an owner on port 4321.

## Review and release

Independent source review identified the shell-link replay bypass lifetime, concurrent category assignment loss during rebase and the mobile distance between list and quick details. These were fixed and covered by the browser run. The booking recovery feedback stays mounted while a different article is loading. The review also confirmed that rollback to a previous application binary depends on retaining the new database grants.

The migration and schema are ready for a separate approved deployment. The reviewed schema input hash is `abe47e9f9e5a9060f3ed2e0c070e0c16faa4cbc8e4418d1d2a5dbeef045e6ef8`. Production approval, live migration timing and production smoke checks remain open. Deliberately closing or hard-reloading the browser ends in-memory draft and unresolved booking recovery after the unload prompt.
