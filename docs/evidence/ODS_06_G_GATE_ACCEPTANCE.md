# ODS 06.G gate acceptance

**December 31, 2026. Mario approved local activation with the four reviewed
main inventories. The approved exception applies to the fifth measurement
for this activation. The six additional findings are resolved.**

## Revisions and measurement

- ODS 06 deployment `b07a72df`.
- ODS 06.1 merge `7f82f91c`, deployed image tag `ods061-7f82f91c`.
- Starting main `55a60f29efecc1697ec13220b135a67545ddd644`.
- Fixed calibration source `ea5d9e4bfe98e2393d21cafbcd5b3669e0e82116`.
- The version 1 policy is in report mode, the versioned baseline is absent, and the exception list is empty. The proposed baseline is an inventory of surviving debt within the original allowance.
- December 27 diagnostic. Main reported 5,738 findings, including 5,625 known and 113 additional. The checker found 498 resolved instances relative to the calibration source. The scheduled [weekend run](https://github.com/eds-labs/eds-orbit/actions/runs/52073097029) measured an earlier revision, `80771472`. Weekend measurements provide reference data only.

| Scope | Before ODS 06 | ODS 06 | ODS 06.1 / starting main | Preparation candidate |
| --- | ---: | ---: | ---: | ---: |
| Orbit Web | 5,972 | 5,816 | 5,738 | 5,628 |
| Inventory | 472 | 329 | 265 | 265 |
| Article core | 272 | 129 | 65 | 65 |

Article core uses the Inventory source-name prefixes `inventory.`, `article-`, `category-navigation.`, and `category-management.`. The preparation scan uses the same source scope and calibration tree. The registry adds named equivalents for three existing 40, 48, and 80 rem conditions. The checker continues to flag unnamed conditions. Knowledge of trusted exceptions changes in blocking mode, while both report measurements have zero exceptions.

| Rule | Starting main | Preparation candidate |
| --- | ---: | ---: |
| Literal spacing | 2,694 | 2,639 |
| Literal typography | 1,072 | 1,047 |
| Literal size | 1,019 | 1,008 |
| Literal color | 326 | 326 |
| Responsive breakpoint | 286 | 274 |
| Literal radius | 249 | 244 |
| Literal theme fallback | 45 | 45 |
| Standard component copy | 31 | 29 |
| Deprecated token | 16 | 16 |

## Review of the 113 additions

The [occurrence ledger](ods-06-g/calibration-additions.tsv) records the exact key, source location on starting main, classification, and disposition. Shared spacing, typography, radius, and touch-target tokens, existing Button and Textarea variants, and named responsive variants addressed 110 additions in the December 27 preparation. The three remaining
occurrences later appeared alongside three Packtisch findings in the dated main
inventories below.

| Area | Reviewed | Corrected | Open |
| --- | ---: | ---: | ---: |
| Logistics | 51 | 50 | 1 |
| Sales | 48 | 48 | 0 |
| Analytics, module and platform | 13 | 11 | 2 |
| Agents | 1 | 1 | 0 |
| Total | 113 | 110 | 3 |

| December 27 geometry | Technical rationale | Owner area |
| --- | --- | --- |
| `literal-size` · `reports.module.css` · `.providerEvidence` · `grid-template-columns: repeat(auto-fit,minmax(min(100%,300px),1fr))` | Readable minimum width for provider comparison cards. Compare wrapping and column count around the minimum under zoom and long localized text. | Analytics |
| `literal-size` · `reports.module.css` · `.trendCell` · `min-width: 110px` | Minimum room for the quantitative trend cell and its bars. Verify table overflow stays local and that the minimum is necessary. | Analytics |
| `literal-size` · `shipment-workflow-label.tsx` · iframe in `ShipmentWorkflowLabelDialog` · `min-h-40` | Native PDF toolbar and document require vertical room on short viewports. Verify the supported viewer and download fallback before deciding on a token or exception. | Logistics |

No exceptions have been approved. A retained occurrence requires a decision for its exact rule, file, structure, value and occurrence, an accountable owner, and an intended removal date where applicable.

## Working-day ledger

Keep the report and metadata for each date. The exact commit, checker tree, CLI, boundary configuration, token source and lockfile identify the measured input. The report contains complete rule and module counts, occurrences, suggestions and the proposed baseline. Compare successive reports by exact key and count. Review the calendar separately for holidays and non-working days. Record false positives, legitimate runtime geometry, Studio and personalization impact, and rule decisions on each accepted day.

| Day | Main measurement (Europe/Berlin) | Review |
| --- | --- | --- |
| 1 | [December 28 · `4820db1d`](https://github.com/eds-labs/eds-orbit/actions/runs/52377981216) | Starting inventory: 5,555 occurrences, 5,549 known and six additional `literal-size` findings. |
| 2 | [December 29 · `67897477`](https://github.com/eds-labs/eds-orbit/actions/runs/52480259824) | Zero added and zero removed by exact key and count. The six findings came from intentional dimensions in Packtisch, Analytics, and Logistics. |
| 3 | [December 30 · `f8d252eb`](https://github.com/eds-labs/eds-orbit/actions/runs/52706715854) | Zero added and zero removed. Geometry review kept the card and field wrapping, table minimum, and PDF viewer minimum. Studio's runtime layout and personal geometry are outside the six findings. |
| 4 | [December 31 · `1f4eaf9d`](https://github.com/eds-labs/eds-orbit/actions/runs/52927143757) | Zero added and zero removed. Each additional occurrence is an independent static dimension, including both dimensions of the Packtisch checkbox. The candidate uses named tokens for all six. Mario accepted the four dated inventories as the evidence for this activation. |
| 5 | Waived by Mario on December 31 for this activation | Freeze the existing rules and review the baseline from the green preparation preview. |

The four inventory jobs passed. Their metadata identifies the same checker
tree, calibration revision and report mode. December 28 uses the successful
manual main inventory. The December 29–31 scheduled runs also produced valid
inventory pairs. The enclosing acceptance workflow reported failures in
other jobs and does not establish a passing release result. The original report and
metadata pairs are archived with checksums under
`.runtime/ods06g/calibration-archive/` in the preparation worktree.

The latest main comparison on December 31 used `fb46b559`. Blocking preview
on that revision failed for the same six occurrences as the dated main reports.
The preparation diff replaces the two Packtisch checkbox dimensions with a
shared checkbox size and uses one named dimension each for the hardware
settings grid, Analytics provider cards, Analytics trend cells, and the
shipping-label PDF preview. The existing pixel and root-relative values are
preserved, as are the viewer and download paths. Blocking preview for the
preparation yields 5,549 known occurrences, zero additions, zero exceptions,
and zero policy issues. No checker rule or exception decision was needed.

`pnpm design:calibrate` records a clean Git revision and exits with the checker's status. The existing Orbit acceptance workflow adds a lightweight inventory job for each main push and the scheduled and manual main runs. The scheduled full acceptance and PR paths remain in place. GitHub artifacts retain paired `measurement.json` and `report.json` files for 30 days. The local command writes to `.runtime/design-calibration/` and can capture evidence before the new job is available on main. Before the job reaches main, open a clean checkout of current `origin/main` with its frozen dependencies installed and run `node /path/to/ods-06-g-calibration/scripts/design-calibration.mjs` from that checkout. This uses the checked-out main revision's checker and records the local snapshot as main only when it matches the live remote tip. A local December 27 run through this path reproduced the 5,738 starting findings. The calendar review determines whether a measurement counts.

## Acceptance and release boundaries

- **Date input.** Shared `DateInput` reads controlled values and tracks uncontrolled initial values, edits, empty values, and native form reset. It preserves the native date picker, ISO submission, forwarded input behavior, and existing descriptions. Orbit formats its readout independently from the browser locale. The browser and operating system control their native picker presentation.
- **Trust.** The active ratchet compares counts with the previously accepted Git revision. Newly asserted exception keys and edits to their metadata fail blocking evaluation unless those exact entries already exist in the trusted policy. Reviewed exceptions needed at activation belong in a separately approved report-mode change before activation. In a direct-push workflow, reviewing changes to the checker, policy, tokens, exceptions, and CI definition is part of delivery. The post-push CI job observes the result after GitHub has accepted the commit.
- **Exact delivery.** `pnpm design:delivery` verifies that the clean candidate integrates the current remote main and uses the same checker as lint and CI. The PR compares to its event base SHA. Main-push CI compares to the event's previous SHA. Scheduled CI remains diagnostic.
- **Verification.** Final acceptance requires the full repository and ERP browser checks on the approved exact candidate after calibration. Native Safari and VoiceOver, and a read-only production check on the demo article after a separately approved deployment, are separate evidence items.
- **Rollback.** Preparation changes can be reverted independently, with the report policy still active and no schema or saved Studio changes. Once blocking is active, an ordinary revert to report is rejected. An emergency gate rollback requires Mario's explicit approval, an audited change to the trusted enforcement path, and revalidation of the policy and baseline after recovery. Production rollback uses the separately approved previous image pair and its normal health and smoke checks.

## December 27 preparation verification

| Check | Result on the preparation candidate |
| --- | --- |
| `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm design:check` | Passed. |
| `pnpm design:check --preview-block` | Exit 1 for the three exact open findings. No ratchet configuration issues. |
| Framework and operational checks | Passed. The full schema and YAML check reported zero errors and zero warnings. |
| Checker and primitive tests | 43 passed. Existing fixtures cover normalization, additional occurrences, unknown tokens, responsive conditions, baseline expansion, pruning, policy downgrade and Studio geometry. New fixtures test untrusted exception additions and edits. |
| `pnpm design:calibrate`, `pnpm design:delivery` | Both recorded the clean candidate `31bfe8d7a24b357e968b87b3332d060f2357a203` against current main in report mode. These December 27 artifacts are diagnostic. |
| Main-push CI event simulation | The checker used the event's previous SHA and the collector rejected a checkout/SHA mismatch. Workflow YAML parsed locally. Hosted job execution awaits main delivery. |
| Analytics access matrix and module registry | Both suites passed with 27 tests and synthetic isolated data. |
| `pnpm test:design:release` | 65 passed on `31bfe8d7` with the pinned Playwright image. Studio on passed 19 visual, 34 Chromium and nine WebKit cases. Studio off passed two visual and one Chromium case. Existing visual references passed without updates. The new date scenario passed in both engines. |
| Logistics shipment operations | The isolated ERP browser scenario passed, including a manual PDF return. |
| Isolated date component probe | Chromium 153 and Playwright WebKit 26.6 kept ISO submission and localized DE/EN descriptions for controlled edits, uncontrolled defaults, and native reset with the opposite browser locale. |

## December 31 preparation verification

Runtime and browser-test commit `f25693c7` is based on main at `fb46b559`.
Tests use isolated synthetic data. Reports and logs are under
`.runtime/ods06g/` in the preparation worktree.

| Check | Result |
| --- | --- |
| Report and blocking preview | Passed with 5,549 known occurrences, zero additions and zero exceptions. Six exact findings were removed. |
| Generated tokens, lint, production build and framework validation | Passed. Framework validation reported zero errors and zero warnings. |
| Checker and token tests | 37 passed. |
| Pinned ODS browser release | 65 passed. Studio on passed 19 visual, 34 Chromium and nine WebKit cases. Studio off passed two visual and one Chromium case. All checked-in visual references matched. |
| Packtisch | Build and four unit tests passed. Twelve browser cases passed across Chromium and WebKit, including checkbox dimensions, the 44 px label target and settings overflow at 320 CSS px. |
| Analytics provider geometry | Chromium and WebKit matched the baseline card wrapping and trend cell widths at 280, 300, 619, 620 and 960 CSS px with synthetic comparison content. The trend table keeps its own scroll region. |
| Shipping label | Three Chromium and three WebKit workflow cases passed on the isolated ERP fixture. Chromium exercised the download fallback. WebKit exercised the embedded PDF minimum on a short viewport and the download link. |

The full repository result on the final activation candidate is still needed
after calibration. The isolated test containers and volumes were removed and
no test-only Docker images were added. SafariDriver could not open a native session because
remote automation is disabled. The VoiceOver sample remains pending.

## Activation decision

Mario explicitly approved ODS 06.G on December 31, 2026 and waived the
fifth working-day measurement for this activation. The existing instruction
keeps delivery local. The four recorded main inventories remain the reviewed
calibration evidence.

The blocking policy uses the reviewed report-mode preparation at `4d4b3867`
and the same trusted calibration revision. The fresh preview supplied the
versioned baseline of 5,149 finding keys and 5,549 occurrences. The checker
rules were frozen without edits and the exception list stays empty. New or
increased counts block delivery.

This activation affects the engineering delivery gate. No production image
promotion, schema change, environment change or release of the ODS 07
migration is part of the approval. The production Inventory demo smoke check
belongs to any separately approved deployment. The exact-candidate results
and remaining delivery checks are recorded below.

A local reversal before delivery can restore the reviewed reporting state
using the local preparation revision under Mario's authorization. After
delivery, the trusted ratchet rejects a policy downgrade. Any emergency
rollback then follows the separately approved and audited rollback process
described above.

## Local activation verification

The activation commit is `ee78d3e2`. Local `main` is the delivery candidate.
The remote ref last verified during this work was `fb46b559`.

| Check | Result |
| --- | --- |
| Active gate and exact-revision delivery preflight | Passed in blocking mode with 5,549 known occurrences, zero additions, zero exceptions and zero policy issues. |
| GitHub delivery and follow-up event simulation | Both passed. A synthetic new size occurrence was rejected with exit 1 against the active baseline. |
| Lint, typecheck, production build and framework validation | Passed on the activation revision. Framework validation reported zero errors and zero warnings. |
| Pinned browser evidence | The 65 passed browser checks above cover the same application source. The activation commit changes the gate policy, baseline and decision record. |
| Full repository suite | Started on the exact activation revision and stopped after host storage fell to approximately 150 MiB free. The run did not produce a final test result. See the completed rerun below. |
| Fixture disposal | The isolated Redis and PostgreSQL services stopped. Docker reported a container metadata I/O error during removal and returned EOF when disposal and inventory were retried. Removal of the two test containers, two volumes and project network could not be verified. The temporary test worktree was removed. No new test images were pulled. |

The local gate activation was complete at this point. The repository result
and fixture disposal were still open after the interrupted run. No deployment
or remote delivery was performed.

## Repository acceptance rerun

The rerun tested local `main` at `7e5c6143`, including the blocking ODS 06.G
policy. The three shard reports cover 1,075 distinct test files. Each shard
used its own migrated test database and queue namespace, with API contracts
regenerated as in Orbit CI.

| Shard | Files | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| 1 of 3 | 359 | 3,973 | 0 | 15 |
| 2 of 3 | 358 | 3,530 | 0 | 35 |
| 3 of 3 | 358 | 3,106 | 0 | 7 |
| Total | 1,075 | 10,609 | 0 | 57 |

Recovered approximately 8.5 GiB by removing 14 regenerable Next.js build
outputs from older Orbit worktrees. After the coordinated Docker Desktop
restart, the Docker API responded and the existing Paperless service was
healthy. The rerun limited the disposable PostgreSQL fixture's WAL budget to
192 MB, used at most two concurrent shards, and guarded 3 GiB of host free
space. The host still had about 8 GiB free after teardown.

Both the interrupted activation fixture and the rerun fixture were verified
to have zero remaining containers, volumes and networks. Temporary test
worktrees were removed and the shared Orbit Docker lock was released. The
rerun used pre-existing PostgreSQL and Redis images with pulling disabled.
The wrapper returned a post-test error because other Docker work changed the
daemon-wide image inventory. All three Vitest processes exited successfully,
and the scoped fixture checks passed. Paperless remained reachable after
teardown. Logs, the three JSON reports and the aggregate are saved in
`.runtime/ods06g-recovery/`.

The repository acceptance is green for the tested local source revision.
The rerun and this evidence update were kept local.

## ODS 07 reference

The Inventory pilot provides the shared ERP workspace, configurable tables,
resizable Quick Edit, section navigation, and Studio compatibility for
subsequent migration waves. Apply the active gate and each package's
acceptance criteria on its own final delivery candidate.
