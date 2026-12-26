# ODS 06 · Inventory article reference

Use the article workspace within a project at `/p/<project>/inventory?erpView=articles` and the full record at `/p/<project>/inventory/articles/<article>`. The signed-in `/design-system` catalog demonstrates the same primitives with synthetic records. [Orbit design system](../DESIGN_SYSTEM.md#erp-article-reference)

## Implementation map

| Surface | Shared composition | Inventory responsibilities |
| --- | --- | --- |
| Article list | `PageHead`, `Toolbar`, ODS form fields, `ConfigurableTable`, shared loading, empty and error feedback | Category and warehouse filters, SKU and manufacturer lookup, authorized sorting and paging, article selection and return context |
| Categories | Record workspace context slot, category disclosures, `DropdownMenu`, status and shared dialogs | Hierarchy, counts, descendant selection, drop targets and permitted category actions |
| Quick Edit | `MasterDetailWorkspace`, resizable pane, `RecordTabs` or Studio tabs, shared form sections and `FormActions` | Shared article draft, booking and pricing actions, validation routing and conflict recovery |
| Full article | `RecordWorkspace`, `PageHead`, section navigation, shared sections and form actions | Existing entry points for article master data, pricing, purchasing, logistics, categories, media, safety and related panels |
| Studio | Existing responsive model and field, section and configurable table presentation, with synthetic preview values | Existing Inventory field and component bindings, view IDs, permissions and native correction paths |

The list, Quick Edit and full editor keep independent layout keys. Studio publication and profile resolution use the existing server contracts. Native layouts remain available with Studio off, and the article editor directs users to a reachable authorized field or native correction path when a custom layout cannot expose required input. Typed per-user widths, pin offsets and pane heights come from the existing presentation paths. The article draft and independent business writes remain in Inventory and the owning modules.

The article identity is visible before a record's controls. Shared form actions place Discard before Save. Focus follows an explicit open, an error target, or the previously selected row on return. If the record is unavailable when returning, the list supplies the next logical focus target.

## Measurement

The comparison starts from `2a888ce4`, which includes ODS 05 at `2983d85a`. Run the same `pnpm design:check --format json` on the base and candidate and compare finding keys **with occurrence counts**. Report the repository and Inventory totals. The fixed article core includes source files in Inventory whose names begin with `inventory.`, `article-`, `category-navigation.` or `category-management.`. Review touched pilot consumers outside this core and shared-file deltas as well. Count style rules in the same set of affected Inventory CSS Modules on both revisions.

| Measurement | Before | Pilot candidate |
| --- | ---: | ---: |
| Design Checker findings, repository | 5,972 | 5,816 |
| Design Checker findings, Inventory | 472 | 329 |
| Design Checker findings, article core | 272 | 129 |
| Rules in affected Inventory CSS Modules | 132 | 102 |
| New finding-key occurrences or exception entries | — | 0 |

The article core reduction is 143 findings (53% rounded). The affected Inventory CSS Modules are `article-details.module.css` (64 → 53 rules), `category-management.module.css` (13 → 3) and `inventory.module.css` (55 → 46). The repository's 113 report-mode additions relative to the ODS calibration base predate this change. The pilot has no added violation allowance or exception entry.

Shared adoption is visible in the list and both form workspaces. The category action menu is one `DropdownMenu`, list controls compose `Toolbar`, and the Quick Edit and full master save actions use the same `FormActions` composition. The Studio list and table preview share `ConfigurableTable`, the Studio cell renderer and column geometry. The runtime and Studio form preview share the layout renderer, field primitives and section presentation.

The two list stylesheet findings that remain are fixed limits on category-tree and dialog-impact scrolling. Their content can scroll independently of the workspace. The remaining known Inventory findings include specialized price, supplier and stock-operation controls. Their existing data and workflow ownership still applies when standardizing shared presentations.

## Reproducing acceptance

Use the repository-pinned Node and pnpm versions and the isolated worktree database procedure. Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm test:design:release`. For the browser business lanes use the same production build and the following commands.

```sh
for mode in off quick-only quick full profiles tables; do
  E2E_ODS06=1 E2E_STUDIO_PRODUCTION=1 E2E_STUDIO="$mode" pnpm test:e2e:sidebar
done
E2E_ODS06=1 E2E_STUDIO_PRODUCTION=1 E2E_PR07_8=1 pnpm test:e2e:sidebar
```

The rendered Inventory contrast probe measured minimum ratios of **4.77:1** behind the Quick Edit Save label, **4.86:1** for the SKU sort label and **4.69:1** for the Save focus ring, rounded to two decimal places. It covered Light, Dark and System with a light or dark OS preference.

The category assignment test dispatches browser drag events with a real `DataTransfer` and checks the selected target, the saved assignment and the stale-version rejection. This keeps the version-conflict case independent of the scroll positions of two separate panes. The keyboard assignment remains a separate product path.

The repository export-inventory test on the base omitted the Analytics production-acceptance kind from its expected private list. The pilot adds that already-private kind to the test expectation. The Analytics manifest and export behavior remain unchanged.

The acceptance build uses local synthetic data. Browser evidence, environment fingerprints, screenshot diffs and test outputs are under `.runtime`. The unmodified base passed the full ODS gate with 46 Studio-on and two Studio-off cases.

## Browser acceptance

| Local fixture | Passed |
| --- | ---: |
| Studio disabled, including native Inventory workflows | 29 |
| Quick Edit enabled independently | 1 |
| Studio Quick Edit and draft transitions | 7 |
| Full article Studio, older publication and purchase-only role | 3 |
| Studio profiles, personal settings and profile switching soak | 4 |
| Studio table configuration, widths, pinning and published layouts | 3 |
| ERP price and supplier flow into Sales and Purchasing documents | 1 |
| **Product browser scenarios** | **48** |

The final pinned `pnpm test:design:release` passed **55** checks on the candidate build (52 Studio-on and three Studio-off), including Chromium screenshot comparisons, axe and rendered contrast measurements, keyboard and touch interactions, and WebKit.

The responsive evidence covers 320, 390, 820, 1440 and 2560 CSS pixels, with explicit viewport and Studio container boundary checks. The browser cases exercise English and German, Light, Dark and System appearance, keyboard focus and the mobile category action touch path.

## Repository test status

Lint, typecheck and the production build passed. The three repository test shards completed with 10,473 passing tests, 55 skips and three failing assertions. The corrected export-exclusion suite passed all 20 tests on rerun. Two pre-existing Analytics assertions remain open.

The reviewed API access matrix fails on the unmodified base `2a888ce4` and in the candidate suite. The base run identified four new Analytics production-acceptance routes absent from the reviewed fixture. Those routes belong to the separate Analytics authorization review. ODS 06 leaves the reviewed access matrix and API authorization policies in place.

The static module registry check also fails on the base and candidate. It reports `analytics_production_acceptance_runs` as unused, while production-acceptance code refers to it through the `acceptanceRunKind` constant. The scanner and Analytics implementation are outside the pilot.

## Review of visual references

The pinned browser re-rendered expected and actual scenes before reference updates. Each update had a corresponding viewport and state check. Compare the PNGs against `2a888ce4` and use the read-only design run on the updated references. The ODS runner writes the comparison and capture artifacts to separate directories.

| Updated checkpoint | Reviewed difference |
| --- | --- |
| `catalog-controls-light-en` | Adds the named, disabled link next to the enabled link in the action examples. |
| `erp-articles-category-light-de` and `erp-category-tree-dark-en` | Shared category panel and controls, table header text, toolbar arrangement and the empty Quick Edit pane. Long names and category counts remain aligned. |
| `shell-expanded-light-en` and `erp-articles-native-mobile-light-en` | Selected language text is deeper blue. In the desktop reference the changed pixels are confined to the active EN label. The phone table and filter order remain readable. |
| `studio-quick-desktop-light-en` and `studio-quick-mobile-dark-de` | Quick actions use the shared action alignment. The phone Save action spans its row, and the edited field still shows its focus boundary. |
| `studio-editor-desktop-dark-en` and `studio-preview-tablet-light-en` | The same ODS field controls show typed synthetic values. The editor keeps its workbench and preview width. The tablet capture also stabilizes the synthetic avatar initial where the Shell covers the tall preview. Applying the same treatment as the Shell reference changed 63 glyph pixels in a 10 × 9 px area and kept the 504 × 1545 px geometry. |
| `shared-category-dialog-light-en` | Shared checkbox and action spacing, with focus visible around the native parent selector. Two replays found 36 edge pixels with channel deltas of one or two RGB levels. Only this checkpoint's per-pixel threshold was adjusted. |
| `erp-articles-loading-light-en`, `erp-articles-empty-dark-en` and `erp-articles-error-light-en` | Shared loading, no-results and recoverable error presentations. The detail request and failed list request keep their own announcements. |
| `erp-articles-initial-loading-light-en` | New snapshot for the initial list request, before an empty or error outcome can be announced. |
| `erp-article-full-studio-light-en` and `erp-article-full-native-mobile-dark-de` | New checkpoints for the full article header, active section and editable fields in the Studio and flag-off paths. |

Safari 27.0.1 is installed on the verification host. SafariDriver rejected a native session because remote automation was disabled. The pinned Playwright WebKit result is separate from native Safari and VoiceOver sampling.

## ODS 07 handoff

- Inventory separates page composition, editable field presentation and authorized domain operations. Reuse its heading and action positions, keyboard transitions, pending and completed states and native repair path when adopting the patterns in Sales and CRM.
- Validate a wave with a real permitted record, a saved earlier publication, a private view, a flag-off path and narrow translated layouts. The design catalog covers isolated controls. Product checks cover scope, persistence and business behavior.
- Tune the rule inventory per wave using finding-key occurrences and exact owners. Keep layout data outside the CSS debt count when it flows through existing typed user geometry. The separate design-policy activation follows the [calibration process](../DESIGN_SYSTEM.md#five-working-days-of-calibration).
