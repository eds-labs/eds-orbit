# ODS 06.1 · ERP pilot hardening

The reference is the Inventory article list at `/p/<project>/inventory?erpView=articles`, Quick Edit, and the full record at `/p/<project>/inventory/articles/<article>`. The review starts from `80771472`, with ODS 05 at `2983d85a`, ODS 06 at `b10e4b4e` and the original deployment reference at `b07a72df`. The checks use synthetic local records and an isolated PostgreSQL database and Redis namespace. This local work package has no production approval.

## Findings and changes

| Finding | Implementation and regression path |
| --- | --- |
| Disabled action activation | `components/ui/button.tsx` distinguishes the native button and link contracts. An aria-disabled native button remains keyboard discoverable with activation blocked. A disabled slotted link remains named and described, outside the tab sequence and without a navigation target. Component and catalog browser cases cover native, slotted and contradictory flags, descriptions, activation and focus. |
| List and Quick Edit density | The article workspace opts in to compact shared table and pane variants and uses a 400 px default pane height for unset preferences. One list heading, integrated search and filters, shared column and sort controls, and a compact protected Quick Edit action row free space for the table and master fields. The table owns list scrolling in the split view, the tree and form have their own bounded scroll regions, and wide data columns may scroll horizontally. |
| Studio reflow | Chromium repeatedly recomputed nested track layouts on the phone side of the breakpoint. The shared runtime uses normal block flow for a grid with a single full-width node and no tablet or phone span override. All multi-field grids and explicit spans still use the same Studio queries. The browser regression checks the seeded eight-column identity group at both phone widths. |
| Category and section navigation | The canonical article route opens the adjoining category rail when the available workspace is at least 880 px and prefers the member’s explicit choice. The full article route keeps its section navigation. The seeded category suite drives the native pointer between independently scrolling panes and preserves the keyboard, permission and stale-version paths. |
| Assistant overlap | The shared authenticated shell header owns the named launcher, and the desktop shell reserves the open sheet’s width. Phone sheets use bottom-bar clearance only in shells with the bottom bar. The product test uses the real shell with a synthetic Assistant status and checks actionable Save and focus restoration. |
| German date and unit presentation | Shared date fields render a localized date-only value or input guidance while preserving the native picker and ISO values. Unit presentation translates recognized built-in codes and respects custom labels. Pricing and purchasing dates reuse the date-only formatter. |
| Analytics access matrix | The four production-acceptance routes were added after isolated role, module and tenant checks. `GET` requires `analytics.read`. Configuration, reconciliation and runs require sensitive `analytics.manage`. The regression verifies the enabled and disabled module paths with synthetic site records and mocked source data. |
| Registry scan | Static entity helper arguments and named filters follow TypeScript bindings for string constants. The scanner preserves raw literal coverage and detects unused or unowned kinds. The production-acceptance kind remains private and owned by Analytics. |

## Studio and ERP contracts

The hardening applies to Inventory requirement areas UX-006, UX-015, ART-001–003, ART-005–007, ART-017, ART-025 and CF-018. Inventory still owns its draft, validation, sparse writes and conflicts. The editor uses published and private presentations by stable view and field IDs, with existing v1/v2 resolution and native required-field correction. Existing row geometry, pins, spans, pane heights and independent feature flags keep their existing interpretation. No schema or domain-data migration is needed. See the [ERP requirements catalog](../erp/requirements/README.md).

The local Analytics work changes tests and the reviewed fixture. The authorization contract and provider interfaces are unchanged. The review includes anonymous sessions, project outsiders, global administrators without membership, effective editor/viewer/owner permissions, cross-project and cross-site reads, explicit module-role denial, and entitlement. The static check resolves constants at shared entity helpers and named filters. Raw query coverage continues to scan literal values. The separate Issues kind observed during broader analysis requires its own ownership and recovery review. Roll back this local feature with code reversions by change. Existing publications, stored drafts and schema versions require no rollback operation.

## Verification

`pnpm lint`, `pnpm typecheck`, `pnpm build` and `pnpm design:check` all exited successfully. The ERP requirements validator and repository secret-pattern scan passed.

The root `pnpm test` suite ran in five shards with independent disposable PostgreSQL databases and Redis namespaces. All shards exited successfully. The snapshot (`5753ff1f4c6f90fd` manifest prefix) passed 10,483 tests with 55 skips across 1,049 passing and eight skipped files. The Analytics access and RLS matrices and module registry are included. The final compact sizing passed the separate Web and design-check suite with 2,409 tests. The final affected Studio, Inventory, Assistant and design-check unit run passed all 146 tests. The category name correction is also exercised by the browser scan.

`pnpm test:design:release` passed all 65 cases on the pinned Playwright image. The Studio-on run passed 19 visual cases, 34 Chromium interaction and accessibility cases, and nine WebKit cases. The Studio-off run passed both visual cases and its Chromium reflow case. The runner verified the image, font and browser configuration against the checked-in fingerprint.

The product browser runs passed 48 cases across Studio off, Quick-only, Quick, Full, profiles and tables. Mode-inapplicable cases were skipped according to the existing fixtures. The pricing and supplier document-transfer case and the WebKit native category pointer case also passed. After the final sizing adjustment, focused replays covered category and pointer behavior, Quick–Full transitions, and the 12 px shared action inset in article, customer and supplier Quick Edit. The Assistant suite passed in both engines with the feature enabled, including the draft, notification dialog and focus-return paths exercised in the isolated shell.

The responsive matrices cover the article list, Quick Edit and full details at 320, 390, 760, 761, 900, 901, 1,280, 1,366, 1,440, 1,920 and 2,560 px. Desktop heights include 768, 900 and 1,080 px. Additional cases exercise the 1,020/1,021 px shell boundary and the 1,363 × 926 px live-review geometry. Coverage includes 200% text size, keyboard and touch targets, pointer assignment between separately scrolling panes, and the effective category rail and detail navigation. The reflow check asserts that the document has no horizontal overflow while wide tables remain independently scrollable.

The selected language and all five historical table headers passed in both themes and engines. The lowest text ratio across those samples was 4.68:1 in Chromium and WebKit. Additional browser samples cover the sorted header and the actual Save gradient in default, hover, active and keyboard-focus states. In the Chromium samples, the minimum ratios were 4.86:1 for the sort action, 4.75:1 for Save text and 4.69:1 for the Save focus ring. The browser suite tests focus return, accessible form names and descriptions, disabled actions, forced colors and reduced motion. Chromium's reduced-transparency case uses the browser's media-preference emulation.

## Browser limits

The supported native date input owns its keyboard, validation and calendar interaction. In the baseline browser probe Chromium 153 painted month/day segments with `lang="de-DE"`. WebKit 26.6 followed the browser context locale. The value in both cases was `2026-03-16`. The Orbit-formatted description supplies a stable locale-specific presentation in either engine. Safari 27.0.1 is installed. SafariDriver rejected the native session because Allow Remote Automation is disabled. Native Safari zoom and VoiceOver remain unverified. Playwright WebKit supplies automated engine coverage.

## Design debt

The same rules, scope and occurrence-count comparison were applied to `80771472` and the candidate. The article core uses the Inventory source-name prefixes `inventory.`, `article-`, `category-navigation.` and `category-management.` from ODS 06.

| Scope | Pre-ODS 06 `2a888ce4` | ODS 06 and `80771472` | ODS 06.1 |
| --- | ---: | ---: | ---: |
| Orbit Web | 5,972 | 5,816 | 5,738 |
| Inventory | 472 | 329 | 265 |
| Article core | 272 | 129 | 65 |
| Added occurrences against the immediate base | — | — | 0 |

The three primary pilot stylesheets (`inventory.module.css`, `category-management.module.css`, `article-details.module.css`) fall from one finding each to zero. Price comparison styles fall from 30 to 3, pricing styles from 24 to 5, the purchasing editor from 12 to 2, and the stock-operation editor from 5 to 0. Remaining price dimensions include column and form-grid minima. The purchasing editor retains its specialized responsive switch. The stock planning and transfer forms retain six and five individually reported spacing, type or breakpoint occurrences. No local exception hides them. Changes replace static presentation values where existing roles or shared controls fit. User geometry, data-driven warehouse operations and protected edit behavior retain their existing typed interfaces. The candidate adds no checker exceptions or allowance entries.

## Visual comparisons

The baseline at 1,363 × 926 had a table top of 457 px and the first measured Name input began at 1,159 px. The Assistant launcher covered part of Save. At 1,363 × 926 and 1,366 × 900 the candidate shows three complete rows with the table starting at 245 px, SKU at 715–758 px, Name at 852–895 px and Save at 530–564 px. Both points tested on each control hit the control without scrolling. A separate dirty-draft test checks that an enabled Save remains actionable with the Assistant open and closed. The pinned screenshot review compared the expected, rendered and difference images before changing any reference. Measures from repeated pinned captures found single-level RGB variation at antialiased edges in five scenes. Only those scenes use a `0.008` color threshold, with zero permitted pixels over that threshold. List references now show the integrated toolbar and the standard context rail. The Studio snapshots show direct record actions and the closed layout-options disclosure. The phone snapshots preserve the full-editor section chooser, focus indicator and stacked rows. The category dialog comparison retains its focused native selector and adjusts the changed backdrop at its rounded corners.

| Scene | Before | After |
| --- | --- | --- |
| Quick Edit, pinned Chromium reference | [ODS 06](ods-06-1/quick-desktop-before.png) | [ODS 06.1](../../apps/web/tests/ods/snapshots/visual.spec.ts/studio-quick-desktop-light-en.png) |
| Assistant and edit workspace at 1,363 × 926 | [ODS 06](ods-06-1/assistant-before-1363.png) | [ODS 06.1](ods-06-1/assistant-after-1363.png) |

## Global design gate

**Report mode remains active.** Activation requires a separate approval after five working days of recorded calibration. The policy file entered `main` on December 26, 2026. December 26 and 27 were weekend snapshots, not completed working days. The report and `pnpm design:check --preview-block` use the fixed ODS 02 calibration tree `ea5d9e4bfe98e2393d21cafbcd5b3669e0e82116`. The 113 additional occurrences observed at ODS 06 are reproduced on `80771472` (Logistics 51, Sales 48, Analytics 13, Agents 1). The original branch did not add exception or baseline entries.

| Workday | Evidence required before activation |
| --- | --- |
| 1 | Record dated main and fixed-tree reports with rule and module counts. |
| 2 | Review the additions with their owning modules and link each correction or exact proposed exception. |
| 3 | Verify responsive, Studio and legitimate dynamic geometry cases against the same rule set. |
| 4 | Run ratchet and CLI fixtures for extra occurrences, new keys, baseline edits, formatting, pruning, and rule or policy downgrade. |
| 5 | Freeze the rules. Attach the final report, zero-new blocking preview, exact revision and approved exception list to the approval. |

Supply the reviewed `proposedBaseline` against the original calibration tree, the approval reference in `scripts/design-check/policy.json`, and the protected comparison against the trusted previous allowance. Baseline keys and occurrence counts can only decrease after activation. Corrections to the 113 existing additions are separate from adoption of ERP patterns by other modules. `pnpm lint` already calls the checker and Orbit Acceptance uses the PR base. Direct main delivery does not currently have a blocking on-push job. Include the lightweight main-push check and an exact-revision pre-delivery gate in the activation change. Scheduled runs currently provide diagnostic reports. Review the activation and rollback together with the delivery owner before rollout.

## Reference patterns and recommendation

Use one labelled work surface with width-aware, independently operable context navigation, an opt-in compact table and a resizable Quick Edit pane. Keep Save and Discard outside the configurable Studio fields, use a shared domain draft for Quick and Full, and honor the effective Studio preferences. Keep shared overlays in the shell and verify pointer hit testing as well as keyboard focus. Format domain codes and dates at the presentation boundary. Reuse the workflows and patterns documented in the [design system](../DESIGN_SYSTEM.md#business-record-workspaces) and the signed-in `/design-system` catalog.

**NO-GO for ODS 07 adoption.** The global gate remains in report mode pending its recorded calibration, clean blocking preview and activation approval.
