# Orbit Studio 03

The working branch starts at `719f7661` on `origin/main`, which contains both previous Studio packages. The full article view has a separate default-off rollout flag and view key. Existing article pilot publications keep their original keys, field IDs, schema and runtime. The Inventory module owns entity state, actions, links and domain validation.

## Implementation sequence

1. Audit the full Inventory record, its data contracts and existing create or copy entry points. Register the eligible controls with stable IDs and map the rest to composite components, protected actions or documented exceptions.
2. Adapt the existing article panels at their original save, permission and licensing boundaries. Reuse existing drafts and guarded actions. Designer preview uses synthetic metadata and cannot mount business actions.
3. Deliver one full responsive layout using the existing Studio core. Recheck published-layout safety, fallback, access, browser cases and the complete local suite.

## Risks and verification

This is a high-risk local feature because the article panels include inventory transactions, project-scoped data, purchasing and file actions. Use the existing full-stack SaaS setup. Keep authorization at each owning endpoint and in the module adapter. A layout can rearrange a control. It cannot grant capabilities. Existing confirmation, retry, audit and navigation guards remain authoritative. If a necessary input or action lacks a provable safe placement, retain an authorized fallback. Record field and component coverage, then verify sparse saves, stale data, disabled modules, stock and file side effects, earlier pilot revisions and the new flag-off path using isolated synthetic records. Turning off the full-view flag restores the native or pilot workspace without changing stored layouts. No database or production rollout is planned in this package.

## Registry and coverage

The [human-readable article catalog](../erp/requirements/orbit-studio-03-article-catalog.md)
and [machine-readable matrix](../erp/requirements/orbit-studio-03-coverage.json)
map each audited field, component, action and exception to the owning source,
API, form mode and save boundary. The registry check requires the matrix and
code to agree on stable IDs. The standard setup places all eligible registry
entries.

| Eligible unit | Present | Registered | Coverage |
| --- | ---: | ---: | ---: |
| Individually placeable field | 20 | 20 | 100% |
| Independently placeable native component | 20 | 20 | 100% |

The denominator counts independent drag-and-drop placements. Field and display
members of a composite and actions within a registered panel count with their
parent. Protected controls, separate native entry points and features with no
current article contract are itemized in the matrix. The catalog records 108
component-member rows and 49 action rows that belong to components, plus ten
exceptions kept in native or protected workflows and six unavailable areas.

## Standard layout and runtime

The full workspace uses `inventory.article.detail`, with live read/edit modes
and German or English delivered titles. Its stable structure contains 72
nodes. Master data is divided into general, identification, manufacturer,
commercial, origin and unit tabs. The remaining entries reuse native content,
classification, stock, purchasing, variants, bills of materials, relationships,
media, document and product-safety panels. Runtime permissions hide ineligible
component placements. Known domain links and the protected standard-sections
control retain an authorized route to all original functions.

The name is required and the customs code remains reachable because a supplied
customs system can require a code. Category-dependent attributes use their
existing dynamic validation. If the editor cannot reach a field or component
needed to repair the current draft, it opens the native section, preserves the
draft and focuses the owner control. Lifecycle changes, record save and discard
remain protected. Booking, purchasing, variants, bundles, safety and file
operations retain their native authorization, confirmation and save contracts.
The preview mounts synthetic samples. No production data is part of a layout.
The media and document panels share one lazy article media collection and
one effective-variant-media resource during use of the full workspace.

A full-view publication has a separate history from AP01/AP02. The full rollout
flag defaults off. Turning it off restores the current native or AP02 workspace
without editing either history. No new SQL migrations, write endpoint or
production dependency was needed.

## Local acceptance

1. Prepare the isolated test database using `node scripts/test-db-for-worktree.ts`
   with the existing local runtime configuration. Run `pnpm build`.
2. Run `E2E_STUDIO=full E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar` against a
   synthetic project. Set `ORBIT_CONFIG_FILE` to the local runtime config path
   when using a separate worktree. Run the same command with `E2E_STUDIO=off`
   to verify the original workflow and hidden full designer.
3. Open an article's full record. Select **Edit layout**, search by field and
   component ID, then open the outline. Move an optional field between tabs
   and a registered panel into another eligible region. Save and publish the
   project layout. Reopen the record and compare route state and placements.
4. Change an article field, open another tab, then return and confirm the draft
   remains. Enter a customs system with no code and save. Correct the field after
   Studio opens the right panel. Reopen the article and verify a separately
   entered identifier or note kept its value. Inspect existing variants, stock,
   media and documents with the test fixtures.
5. Open Sales and purchase prices, conditions, calculation and history from
   the same rail. Verify a legacy pricing or safety link after moving its
   component. Trigger an unreachable validation target to exercise the
   authorized native recovery editor. Exercise the full-flag-off case and
   verify that pilot publications still load under the earlier view.

For Studio 04, introduce declarative column registries for approved tables.
Keep table queries, filters, sorting, page authorization and actions with their
existing owning module. Use separate versioned column IDs and test authorized
exports independently from visible table columns.

## Unified article navigation verification

The former header action opened a second, native article navigation even
though the full Studio registry already contained price components. The same
mode change was used for pricing deep links. The full view now resolves
destinations through the active Studio profile and keeps the separate native
route for technical recovery. Price panels share the record's confirmed
preview context, calculation basis and revision refresh.

Use the Studio-enabled synthetic browser fixture for
`orbit-studio-full.spec.ts`, `pr04-article-pricing.spec.ts`,
`pr04-variant-prices.spec.ts` and `pr06-pricing-studio.spec.ts`. The two
pricing modules must be enabled and entitled in the fixture project. The
checks exercise shared pricing context and revisions, the article draft,
variant pricing, purchase-only access, legacy links, the mobile selector and
fallback when a resolved layout fails validation. Run the full article test
with `E2E_STUDIO=off` for the native entry. The runtime compatibility tests in
`article-studio-navigation.test.tsx` cover localized destinations, existing
custom placement, node ID collisions and legacy form layouts.

A layout ID or deep-link parameter is presentation input. Inventory access,
owning-module capabilities, scoped price queries and revision checks remain
the authority for data and commands. The browser test checks that an
Inventory editor with Purchasing viewer access can open supplier sources
while the price group and price requests remain gated.

Set `ORBIT_STUDIO_ARTICLE_FULL=false` to restore the previous native or pilot
workspace if rollback is needed. The layout histories are independent. If a
layout containing the new purchase-price component has been published and
the application build is rolled back, restore a layout revision supported by
that build before re-enabling the full workspace.

## Local performance and browser evidence

The Chromium production-build matrix completed the full workflow, flag-off
Inventory and CRM paths, and the AP02 pilot and contact workflow. The full
scenario moves a component and undoes the move, publishes and reopens its layout,
preserves an article draft through native and Studio sections, and tests customs
validation, a sparse save, and independent variant draft navigation. Screens
were checked at 320, 390, 800, 1,536 and 2,560 px. Browser evidence is in
`.runtime/studio03-evidence/`.

| Measure | Observed local result |
| --- | --- |
| Initial article fields ready | Existing native view 1,568 ms. Full Studio view 1,631 ms. These are individual samples from different synthetic data, under concurrent test load. |
| AP02 tab and section switches | Tabs 45–99 ms. Individual section actions 23–51 ms, through the visible-element check. |
| AP03 tab and section switches | Tabs 40–60 ms. Returning to master data and selecting its General tab took 83–110 ms through the visible-element check. This measurement includes two UI actions. Stock positions became visible in 57 ms in the same fixture. |
| Larger synthetic article fixture | 24 related variants, 20 typed attributes, 12 gallery attachments and one stock position. Fields were ready in 1,096 ms. Variant inheritance was visible in 228 ms, all attributes in 240 ms, the gallery elements in 223 ms and stock in 51 ms. |
| Network on switching | Measured light switches produced zero additional article GETs or writes. Media and documents together used one collection GET and one effective-media GET. The browser reused both on the document switch. |
| Deferred Studio bundle | 192,302 → 192,681 gzip bytes of JavaScript for the Puck-bearing group. CSS stayed at 14,474 gzip bytes. |

Timings include Playwright interaction and assertion overhead. Browser captures
and JSON samples come from isolated local fixtures. Layout- and table-specific
requests follow the original domain contracts. The full template contains 72
layout nodes and mounts unvisited panes on demand. Visited panes retain their
local state and may revalidate data when they become active again.

To repeat the populated load profile, set `E2E_STUDIO_LOAD_PROFILE=1` along
with `E2E_STUDIO=full` and `E2E_STUDIO_PRODUCTION=1` in the same local runner.

## Test verification

- Lint, TypeScript, the production build, framework and Compose validation, and all 598 entries in the ERP requirements catalog passed. The Prisma schema hash remains `ec923f287c3fde1bc374752fc65f64a6937d78ebe95486c1534729acfe8bc9ce`.
- The scoped registry, navigation, field binding and Studio API cases cover ID coverage, old publications and restore, layout validation, project and organization isolation, unauthorized routes, role-specific field access, and component licensing. The native Inventory and Purchasing integration cases exercise the existing mutations independently of the layout. The Chromium profiles completed 10 applicable tests against the local production build, including the expanded fixture, and excluded six cases that belong to a different profile.
- The first complete sweep started at `c4ebe2a9`. It recorded 9,037 passing tests, one failed test, one test file that did not collect, and nine opt-in skips across 820 files. The MCP proposal test expected `PROVIDER_UNAVAILABLE` and received `TIMEOUT`. The agent-runner suite reported an invalid generated Prisma `package.json` while a concurrent build was regenerating the client. A separate rerun of both files passed all 49 tests. The tests and their timeouts were unchanged.
- Matomo passed 25 of 25 tests in isolated runs on the original AP02 base and AP03. The two failures previously seen in the AP02 aggregate could not be reproduced under this isolation with the original timeouts. This package makes no change to Matomo code.
- The full rerun tested `6194ae4f` before the documentation-only amendment and exercised the same 820 test files. All 9,061 enabled tests passed. Nine cases were skipped by their existing opt-in gates, including seven n8n end-to-end cases and two native Inventory benchmarks. Each of the eight parallel shards used a separate local PostgreSQL database and Redis database. Matomo (25 tests), MCP proposal controls (26) and the agent runner (23) ran serially on their own clones after the shards, without a concurrent build. The template started empty and matched all 138 migration checksums.
- Both Inventory benchmarks passed in a dedicated local rerun that enabled their opt-in flags. The two suites passed 13 tests. API response medians across 12 samples were 33.5 ms for paged availability across 64 bundles and 22.3 ms for paged relationships across 64 targets. The seven optional tests against a local n8n installation remain skipped.
