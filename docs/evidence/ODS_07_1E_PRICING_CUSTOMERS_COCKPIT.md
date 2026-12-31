# ODS 07.1e Sales pricing, customers and cockpit

The local branch `codex/ods-07-1e-pricing-customers-cockpit` builds on ODS
07.1d (`db9f71c0`) and integrates Main at `48c38cad`. The comparison base
is `658edfc9`. The production UI changes are in `94b38ed3` and `04e6dba5`.

## Prices and conditions

- The prices and conditions workspace uses the shared toolbar and compact
  configurable tables for price lists, article values and discount rules.
  The business date and validity fields preserve ISO values and display
  the date in the active Orbit language.
- Draft formulas, assignments, bulk edits, price review and publication
  use shared ODS controls and action groups. The publication flow retains
  the existing staged review and revision locking. An editor can prepare
  a revision, and the existing permission determines who can release it.
- The customer conditions and shared article pricing editors use the same
  controls. The local Sales and Purchasing document tests exercise price
  adoption from the published records.

## Sales customers and cockpit

- Customer search, status and group filters use the shared toolbar. Quick,
  native Full and Studio profiles use the shared page heading, controls
  and compact configurable table. Existing links connect company records,
  offers and orders to the customer, and edited terms can move from Quick
  to Full before saving.
- Customer creation, contextual selection, territories and sales metrics
  use ODS roles. Customer and CRM ownership are exercised independently
  in the acceptance cases.
- The cockpit uses ODS roles for metrics, selection and focus. Its shared
  filter toolbar and compact configurable table expose the same workflow
  tasks, sort controls, layout profiles and favorites. Project and module
  visibility, external organization separation and incomplete aggregates
  are covered with synthetic data.

## Design measurements

The same scanner measured the integrated base and the candidate. It found
412 fewer occurrences, zero added or increased occurrence keys and zero
exception changes. The seven findings against the older ODS calibration
baseline are present on the integrated comparison base.

| Scope | Before | After |
| --- | ---: | ---: |
| Sales | 622 | 292 |
| Repository | 4,786 | 4,374 |

## Local verification

The browser runs use synthetic accounts and projects, isolated local
PostgreSQL databases, local Redis and a production Next.js build. External
writes are disabled. The logs and screenshots are under `.runtime/ods07e/`.

| Check | Result |
| --- | --- |
| Lint, TypeScript, build, framework and design delivery | Passed locally. Design delivery ran in report mode on the integrated Main |
| Repository-wide `pnpm test` | 10,513 passed, three failed and 55 skipped across 1,063 files in three isolated shards on implementation commit `94b38ed3` |
| Exact failure rerun | The three failed assertions reproduced identically on the integrated base and final candidate using fresh isolated databases |
| `pnpm test:design:release` | All 65 cases passed in the pinned runner, 62 with Studio enabled and three with Studio disabled |
| Sales pricing | Four PR01/PR05 cases passed in both Chromium and WebKit. They cover independent price list, customer and discount assignments, formula preview and history, revision validation, approval, publication and editor access |
| Article pricing and Purchasing | The Studio pricing and standalone article cases passed. The native Inventory, Sales and Purchasing price adoption case and the Purchasing CSV and price history case passed with their own fixtures |
| Native Sales customers | All seven AP02 cases passed. Creating customers and moving from Quick to Full preserve terms, territories and stable CRM identity. The two offer cases check inherited terms and automatic VAT with a domestic service and approved synthetic issuer |
| Focused Sales and Studio unit tests | All 17 tests passed in five files |
| Customer history, access and Studio | Chromium covered activity, permission-dependent document visibility, return to Quick, published layout and restored profile. The partner acceptance also exercised CRM ownership, customer and supplier navigation and Studio availability |
| Cockpit and native fallback | Chromium covered task scopes, data gaps, worklist filters and stored views, project switching, a second organization and the shell at 900 and 901 px. The unlicensed runs passed both native cockpit and customer return cases. Three WebKit cases covered stock, customer history and Studio profile restoration |
| Responsive and accessibility | 156 cases at 13 widths from 320 to 2,560 CSS px for both languages in each appearance. No page overflow. The measured search and date controls were at least 44 px on phones. Twenty-four scoped Axe checks reported zero violations. Keyboard focus moved through each toolbar in forced colors and reduced motion. The selected cockpit metric kept its outline after focus left the metric. Twenty-four screenshots record the three surfaces at 390 and 1,440 px |

The three full-suite failures are inventory assertions. The worker queue
expectation omits `erp-workflow-step`. The module ownership scan finds
five ERP output and print entity kinds without an owner entry. The RLS
inventory expectation omits seven existing ERP workflow tables. The same
assertions and differences appear on the base and final candidate.

The initial browser run also exposed fixture assumptions on the exact
comparison base. The tests now select the UI language after navigation,
measure overflow against the page client width, use the accessible
customer and project controls, and wait for the table to stabilize before
measuring it. The focused reruns use isolated fixtures for distinct
article, customer and cockpit flows. The AP02 offer tests now create a
synthetic service with a configured tax class and an approved issuer so
the automatic VAT field is populated through the same flow as production.

Native Safari and VoiceOver were not sampled. The WebKit runs used the
Playwright engine.

## Release and rollback

Local verification is the scope of this pass. Delivery is held until ODS
06.G is active in blocking mode. Main at `48c38cad` uses report mode.
Reverting the 07.1e UI commits restores the prior presentation. The
package changes the browser presentation and fixtures. It requires no
data migration, profile conversion or feature flag change.
