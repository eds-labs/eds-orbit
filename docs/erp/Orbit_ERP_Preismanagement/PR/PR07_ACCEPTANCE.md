# PR07 article pricing and Orbit Studio acceptance

## Scope and implementation

PR07.1–PR07.5 were integrated in one worktree on top of ERP pricing PR01–PR06.
The browser acceptance uses synthetic articles, partners and memberships in
an isolated local database. The primary profile is Web Frontend with the
Fullstack SaaS tenant and permission rules. Risk is high because the workspace
exposes pricing writes and supplier assignment through separately authorized
modules. The stack and persistent price contracts are unchanged.

| Package | Acceptance criteria | Browser specification |
| --- | --- | --- |
| PR07.1 | One full article navigation with the price destinations, legacy links, custom layouts and the technical fallback. | `orbit-studio-full.spec.ts`, `pr06-pricing-studio.spec.ts`, `orbit-studio-layout-updates.spec.ts` |
| PR07.2 | Project, organization-template, role and personal layouts receive versioned additions. Rechecking an upgrade adds no duplicate. Placement, custom captions and previous publications remain available. | `orbit-studio-layout-updates.spec.ts`, `pr07-layout-acceptance.spec.ts` |
| PR07.3 | Standard captions switch between English and German in article and CRM Studio. Custom captions retain their text. Cover saved layout nodes and both runtime and designer or personal editing. | `pr07-layout-acceptance.spec.ts`, `orbit-studio-crm.spec.ts`, `orbit-studio-profile-personal.spec.ts` |
| PR07.4 | In full details, standard net and gross, other Sales lists, retail and minimum prices, supplier registration and linking, dated purchase revisions, gross profit and margin. Existing tier and margin workflows retain their permissions. | `pr04-article-pricing.spec.ts`, `pr04-direct-purchasing.spec.ts`, `pr04-variant-prices.spec.ts` |
| PR07.5 | In Quick edit, create or revise the net standard price and source cost, assign suppliers, retain saved terms, guard independent drafts and enforce Sales review, Sales approval and Purchasing scopes. | `pr07-quick-pricing.spec.ts`, `pr06-pricing-studio.spec.ts` |

## Quick editing contract

- Open an article in the Inventory list and choose **Prices**. The Sales card
  shows the native current quote. The net input edits a concrete simple price
  on the active standard list or creates one when the native quote reports
  that no price is configured. Review precedes explicit publication. Existing
  campaign, derived, scheduled and tier prices retain their advanced links.
- The Purchasing card lists source records and the authorized cost summary.
  Select an existing supplier or register one in the article. Its supplier
  item number links the source. Open its price editor to create or revise the
  net price with its currency, unit, validity and reason. Existing purchasing
  terms carry forward when revising a price. The full comparison stays in the
  full article.
- Sales and Purchasing forms keep independent drafts and use the owning native
  endpoints. Source creation and supplier registration are separate native
  operations. A lost price publication response can replay its request
  identity. A concurrent revision must be reviewed again. The article Save
  action saves master data. It does not publish either price draft.
- Existing Quick layouts reuse the Sales overview and supplier source
  component IDs. Authorized work omitted by a custom layout remains reachable
  through the native pricing tab. Permissions and module activation are
  evaluated by the owning routes, independent of layout placement.

## Corrections found during acceptance

- Legacy article price links can target a component inside collapsed
  custom sections. Studio now reveals the targeted disclosure and its
  ancestors when opening an explicit link, including after reload. Publishing
  and portable organization-template privacy rules stay intact.
- If a Sales list becomes unavailable while an inline price is drafted, the
  draft stays visible and discardable. The old draft cannot publish against a
  replacement list. This is covered by the direct Sales component test.
- A browser-tab change could remove an in-progress price form. The hidden
  workspace now retains the draft and pauses its read effects. In Quick edit
  the browser test verifies the entered price and Purchasing reason on return.
- Initial Studio table defaults could overwrite an article search entered
  while the layout was still loading. The search now survives the initial
  defaults and return from the advanced price link. The browser test verifies
  the filtered Inventory workspace on return.

## Running the local acceptance

Use the repository-pinned Node and pnpm versions. Create or refresh the isolated
worktree test database with `node scripts/test-db-for-worktree.ts`. Start an
isolated Orbit web and API with the synthetic owner and member fixtures used by
the sidebar browser harness, supplying `E2E_SEED` and `PLAYWRIGHT_BASE_URL`.
Enable Article, Article Full, Advanced, Quick Edit, Profiles and Partner Studio
on that fixture, and activate Sales and Purchasing with the appropriate
entitlements. Use separate fixture projects for publication tests.

Run the full-layout scenarios with `E2E_STUDIO=full`, the CRM scenarios
with `E2E_STUDIO=advanced`, and the profile editor scenarios with
`E2E_STUDIO=profiles`. For the price suites use:

```sh
E2E_PR04_PRICING=1 E2E_PR04_VARIANTS=1 E2E_PR06_PRICING=1 E2E_PR07_QUICK=1 \\
  pnpm test:e2e apps/web/tests/pr04-article-pricing.spec.ts \\
  apps/web/tests/pr04-direct-purchasing.spec.ts apps/web/tests/pr04-variant-prices.spec.ts \\
  apps/web/tests/pr06-pricing-studio.spec.ts apps/web/tests/pr07-quick-pricing.spec.ts
```

Use `PLAYWRIGHT_BROWSER=webkit` for WebKit. For the native smoke pass use
`E2E_STUDIO=off` and disable Article, Article Full and Quick Edit Studio on the
isolated server. Keep the fixture's Sales and Purchasing modules enabled.

## Local results

Accepted on 2026-12-19.

| Suite | Result | Local evidence under `.runtime/` |
| --- | --- | --- |
| Chromium Studio layouts and localization | 8 passed. Includes role and user profiles, a published organization-template copy in another project, personal editing, and German/English article and CRM labels. | `pr07-layout-agent-full-final.log`, `pr07-layout-agent-crm-final.log`, `pr07-layout-agent-personal-final.log` |
| Chromium full pricing | 6 passed, plus 2 repeat checks of layout upgrades. Includes prices, native approvals, suppliers, history and variants. | `pr07-full-release-chromium.log` |
| Chromium Quick pricing and workspace transitions | 4 passed. Includes a custom Quick tab, native recovery for an omitted Purchasing component, independent role and draft checks, return to the filtered list and visibility changes. | `pr07-quick-final-chromium.log`, `pr07-transition-final.log` |
| WebKit | 4 passed across the Quick pricing spec and full Purchasing spec. | `pr07-webkit-final.log` for the three Quick cases, `pr07-webkit-purchase-release.log` for the successful full Purchasing rerun |
| Chromium native fallback on the local optimized build | 3 passed with Article, Article Full and Quick Edit Studio disabled. | `pr07-native-release.log` |
| Unit, integration and quality gates | 394 tests in 49 files passed, including role and RLS checks. Lint, typecheck, optimized production build, ERP catalog validation and diff check passed. | `pr07-vitest.log`, `pr07-lint-final.log`, `pr07-typecheck-release.log`, `pr07-build-final.log` |

Quick layout and editor checks used desktop 1440 px, both sides of the 760 px
breakpoint, 390 px and 320 px. At both handset widths the Purchasing modal's
publication action was reachable. Playwright captured browser evidence under
`pr07-quick-final-chromium/` and `pr07-layout-agent-full-final/`. The full
repository test suite and a live production deployment were outside this
local acceptance.

## Release and rollback

Use the normal application release process after production authorization.
The package adds no schema migration. Roll back the application to its prior
build if necessary. Published price revisions and saved Studio publications
remain native records.
