# ODS 07.1a Sales foundation acceptance

The local candidate is based on `origin/main` at `9e3b87e7`. The application changes end at `7e4f82c6`. The browser fixtures use synthetic local records, isolated PostgreSQL databases and namespaced Redis state.

## Application changes

- Quick and full document headers, position intake, editable rows, unit controls and totals use the existing ODS typography, spacing, size, color and breakpoint roles. Document feedback uses the shared `Alert` primitive.
- Offer validity and promised delivery use the shared `DateField`. The inputs retain ISO dates and expose the localized Orbit date as their accessible description.
- The full standard order editor places references with the customer and address fields and aligns fulfilment and shipping controls. Quick and published Studio layouts retain their component placements.
- The existing API, authorizations, persisted document and Studio formats, workflow transitions and calculation paths continue to apply.

## Design measurements

The same checker and file scope found 1,464 Sales occurrences on the base and 1,370 on the candidate. The global count fell from 5,628 to 5,534. The occurrence comparison found zero added keys or increased counts. The three existing findings outside Sales are in Analytics and Logistics.

| Sales file | Resolved |
| --- | ---: |
| `document-header.module.css` | 38 |
| `quick-workspace.tsx` | 1 |
| `sales-position-editor.module.css` | 24 |
| `sales-position-intake.module.css` | 10 |
| `sales-position-totals.tsx` | 18 |
| `sales-position-unit.tsx` | 3 |

Main advanced to `757d1078` with AP08-WF.06 during verification. A separate local merge completed without conflicts. On that base, the same checker counted 1,548 Sales occurrences before and 1,454 after. All 87 report-mode additions on that base were present before the Sales patch. The browser and integration results below refer to the original acceptance base.

The blocking preview on the original acceptance base exits with its two existing Analytics findings and one Logistics finding. Compare against the integrated base again before a release.

The removals comprise 33 spacing, 33 typography, 10 theme fallback, 6 size, 4 color, 4 breakpoint, 3 deprecated token and 1 radius occurrences. The baseline and exception files match the base.

## Local checks

| Check | Result |
| --- | --- |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | Passed on the application candidate. |
| `pnpm design:check`, `pnpm design:delivery` | Passed in report mode on `9e3b87e7`. The local merge with `757d1078` also passed the occurrence comparison and report-mode delivery preflight. |
| Sales, Studio and shared-control unit tests | 220 passed across 30 files. |
| AP08 with Sales Studio enabled | 19 passed. |
| AP08 with Sales Studio disabled | 18 passed. The published Studio layout scenario is skipped in this mode. |
| AP08 without a Studio license | 4 directed fallback and layout-control checks passed. |
| AP08 with Playwright WebKit | 4 passed, covering the next offer revision, deliveries and both full-editor density cases. |
| Offer Quick responsive and accessibility checks | Passed across 13 widths in light English and dark German. Both sampled axe scans reported zero violations in the document header. The primary action measured at least 4.77:1 in light and 5.35:1 in dark, with a 44 px minimum mobile target. It stayed keyboard reachable with forced colors, reduced motion and 200 percent text. |
| `pnpm test:design:release` | 65 passed in the pinned browser and font environment. |
| `pnpm test` | Both shards completed. 10,485 tests passed directly, 55 were skipped and the two timing failures passed in focused reruns on both the candidate and the base. |

The Studio order layout isolation test exceeded its 30 second timeout in the combined run. The MCP read wait-budget test took 1,782 ms against a 1,000 ms assertion. The focused reruns used the same assertions and timeouts. The combined command therefore retains its original nonzero result even though both cases passed separately.

The pinned Studio reference case establishes the open component library state before capture. The compact-sidebar comparison accepts the observed one-channel difference on four antialiased corner pixels. The checked-in reference images match the base.

The full-editor scenarios cover 20 and 50 saved positions, the localized date description, totals, focus, payment controls and short desktop height. At 1,366 × 768 each editor shows at least two complete positions. At 1,440 × 900 the order shows at least four and the offer at least five. The suites also cover exact carton-to-base-unit conversion, two deliveries, corresponding draft-based invoices and PDFs, position validation, draft persistence, stale versions and native fallback.

The host required an isolated acceptance PostgreSQL instance while local Docker storage was full. The shared local PostgreSQL service recovered and the scratch databases from the initial runs were removed. The isolated test connection and server ports were configured in temporary checkouts. Native Safari and VoiceOver remain unverified. Safari rejected WebDriver session creation because remote automation was disabled.

## Release and rollback

Local verification is separate from delivery. ODS 06.G remains in report mode on the integrated revision. Delivery remains on hold until the blocking gate is active and the delivery revision can pass it.

To undo the development changes, revert the ODS 07.1a commits in reverse order. Schema, stored documents and Studio publications require no data rollback. After delivery, use a correction that preserves the active baseline or follow the approved image rollback procedure.
