# ODS 07.1d Delivery notes and invoices

The local branch `codex/ods-07-1d-delivery-invoices` builds on ODS 07.1c
(`3613b99c`). The implementation is in `918def9a`, with additional
invoice draft interaction coverage in `6ffa7de5` and the compact
German Studio label correction in `11b665ca`. Finance browser fixtures
were hardened in `d47cbdc1` and `330a34c0`.

## Delivery notes and dispatch

- Delivery search, document type, pagination and configurable columns use the
  shared toolbar and compact controls. Clearing filters retains the current
  sort and Studio settings. Focus returns to search or, if a Studio layout
  hides it, the table. The separate delivery selection for invoice group
  review stays intact.
- The delivery record, preparation, follow-up, consolidated delivery and
  batch views use ODS roles for spacing, controls and status text.
- The dispatch workspace uses the shared toolbar and table density. Its
  promised-date filters keep native date pickers and show the selected date
  in the active Orbit language. The existing dispatch and Logistics actions
  retain their domain and access checks.

## Invoices and output

- Invoice search, document status and source status use the shared toolbar.
  Clearing filters and sorting honor the draft transition guard. The list
  keeps its native Quick and full record entry points and registered Studio
  columns, views and profiles.
- Invoice drafts, advance applications, milestone billing, issuance,
  corrections, refunds, cross-border evidence, XRechnung and Finance
  handoff use shared controls and ODS roles in their respective views.
- PDF preview, download and print use the existing document version and
  file. The email composer and template settings use the shared controls
  and action groups. The issuance and email confirmation steps retain their
  existing approval and retry flows.
- The implementation changes presentation in the Sales web module. The
  API, database, PDF renderer and external transport are outside the diff.

## Design measurements

The same scanner measured the ODS 07.1c base and 07.1d. It found 295 fewer
occurrences, zero new or increased occurrence keys and zero exception
changes. Seven findings against the older ODS calibration baseline already
exist on the comparison base.

| Scope | Before | After |
| --- | ---: | ---: |
| Sales | 917 | 622 |
| Repository | 5,081 | 4,786 |

## Local verification

The runs use synthetic accounts and projects, isolated PostgreSQL databases,
local Redis and a production Next.js build. Email output is captured by the
fixture. Its transport rejects network delivery and addresses outside
`example.invalid`. The browser and scanner artifacts are under
`.runtime/ods07d/`.

| Check | Result |
| --- | --- |
| Lint, TypeScript, builds and design inventory | Passed locally. `pnpm design:delivery` passed in report mode against the integrated Main |
| Repository-wide `pnpm test` | 10,507 passed, six failed and 55 skipped across 1,063 files in three isolated shards on implementation commit `918def9a` |
| Exact failure rerun | Four cases passed on both the base and candidate with the original timeouts. Two inventory assertions failed identically on both revisions |
| `pnpm test:design:release` | All 65 cases passed on the final build in the pinned runner, 62 with Studio enabled and three with Studio disabled |
| Chromium with Studio | 26 core cases passed. Seven focused delivery and invoice cases passed again on the final UI build, including focus after filter reset and protection for an edited Quick draft |
| Dispatch, follow-up, and Logistics | Nine dispatch, follow-up and return cases passed. Both parcel workflow cases passed on the final UI build with the workflow enabled |
| Document output | Six applicable cases passed. They covered byte-identical preview, download and print, template settings, local email capture for all four document kinds and a lost send response |
| Finance and VAT | Seven applicable correction, settlement, refund and export-evidence cases passed across the initial and focused runs |
| Final invoice, milestone and XRechnung | Two cases each passed. Both XRechnung cases used the pinned KoSIT JAR and all 97 verified rule files with local Java. Ten official validator and API tests also passed |
| Scale and fallback modes | Four register scale cases, 14 native cases and six unlicensed cases passed |
| WebKit | Eight native cases and both dispatch cases passed, including partial booking, invoice draft protection, PDF without Email and parcel handoff |
| Sales component and Studio unit tests | 45 passed across the initial run and a focused rerun after one suite's initialization hook timed out under concurrency |
| Responsive and accessibility | 52 combinations from 320 to 2,560 CSS px with English light and German dark. No page overflow. The search and reset buttons measured at least 44 px on phones. Reset text contrast was at least 7.91:1. Eight scoped Axe checks reported zero violations. Eight matching base and candidate screenshot pairs cover both worklists. Keyboard focus returned to search with forced colors and reduced motion |
| Main integration | Scratch merge `66612ba1` integrates Main at `48c38cad` without conflicts. Its design delivery check, build, isolated database preparation and PDF/email replay smoke passed |

The repository-wide comparison used fresh local databases. Both access
matrix cases passed on the base and candidate after the initial anonymous
Support request timed out. Both price-book cases also passed on each
revision. The remaining failures are `module-contributions.test.ts`
and `rls-matrix.integration.test.ts`. Their expected inventories omit
the `erp-workflow-step` job class and seven ERP workflow tables.

The initial Finance batch exposed two test fixture assumptions that also
failed on the 07.1c base. A physical return uses the actual receipt date,
so the test now seeds the synthetic reporting exchange rate on that date.
The payment check now selects the exact invoice row when the customer
has several documents. The revised tests passed. The export rerun enabled
the exact synthetic cross-border project and verified the transport-evidence
gate. XRechnung initially reported a missing local validator. The rerun
used Android Studio's existing Java runtime with the repository-pinned
KoSIT distribution and verified upstream checksums.
[Validator release](https://github.com/itplr-kosit/validator/releases/tag/v1.6.3)
and [rules release](https://github.com/itplr-kosit/validator-configuration-xrechnung/releases/tag/v2026-08-31).

The first pinned ODS browser run passed 64 of 65 cases. One Article Studio
editor screenshot differed during the concurrent run. Its checkpoint passed
in isolation on both the base and the final UI. The release references were
left as checked in. The pinned image was restored after freeing unused
local Orbit build cache. PostgreSQL remained healthy.

Native Safari and VoiceOver were not sampled. The PDF print checks exercise
the native browser entry and retained bytes.

## Release and rollback

Local verification is the scope of this pass. Delivery is held until ODS
06.G is active in blocking mode. Main at `48c38cad` uses report mode.
Reverting the 07.1d commits restores the prior web presentation. The existing domain correction workflows cover
documents already booked or issued in any later release.
