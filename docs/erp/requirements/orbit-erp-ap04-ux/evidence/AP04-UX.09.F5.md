# AP04-UX.09.F5 — Orbit Acceptance and ERP regression

The final matrix uses the isolated PostgreSQL and Redis fixture from F1.
It runs sequentially and uses synthetic workspaces, synthetic carriers and
the local official KoSIT validator. The initial focused run on the updated
upstream passed 105 of 107 tests. The two failures exposed missing route
matrix entries and lost support for ISO operational cost currencies outside
a project's Finance tariff configuration.

## Corrections during acceptance

- The reviewed access matrix now covers both freight review routes and both
  protected shipment cost routes. The matrix checks unauthenticated callers,
  cross-project access, system administrators without project membership,
  and personal-space separation against the preceding authorization rules.
- Customer tariffs and settings still use Finance-controlled currencies.
  Existing ISO carrier invoices are operational facts. The shipment API
  again accepts them in their native minor units. The handover and external
  return forms offer supported ISO codes, with configured Finance codes
  first where those are available. The return action passes the existing
  flat actual-cost contract. The regression records KWD manual handover
  and EUR return amounts through the ERP.
- The direct order browser fixture uses domestic automatic VAT and awaits
  readiness before revoking Sales access. The pinned PDF checks read the
  rendered blob or verified download endpoint, using their byte equality
  assertions on both engines. The AP08 document chain reuses the parallel
  ODS Sales branch's automatic VAT input sequence on synthetic account data.
- The initial aggregate invocation inherited the shipping fixture's
  always-on module switches. Subsequent invocations use the neutral
  installation flags of Orbit Acceptance. The affected suites are replayed
  against that test configuration.

## First shard and targeted verification

Shard 1 ran 358 files and reported 3,967 passes, 15 skips and five
failures. The individual affected cases then passed on the neutral
configuration with the carrier fee fix. This covered Ads module-off
authorization, Finance module-off routing, Social module-off routing,
native shipment handover and the seven Sales correction unit cases.
The initial shard result remains part of the evidence. Both remaining
shards use the neutral installation environment.

| Repository shard | Initial result | Follow-up |
| --- | --- | --- |
| 1 of 3 | 3,967 passed, 5 failed, 15 skipped | All five cases passed in the targeted neutral-environment and corrected-code run. |
| 2 of 3 | 3,532 passed, 28 skipped | Neutral installation flags. |
| 3 of 3 | 3,110 passed, 6 skipped | Neutral installation flags. |

Re-running all five previously failing files passed all 47 tests.
The separate 33-test native suite passed the route matrix, operational
fees and the Sales readiness and archived document chain. The final
production build, lint and the TypeScript rerun passed.

The five-shipping-migration upgrade passed again on the current SQL tree.
The upgraded and fresh installations both produced the same 245 checksums
and the legacy shipping, Commerce and accounting values were retained.

## Recorded focused evidence

The earlier dedicated [Sales test](AP04-UX.09.F2.md) ran 29 native cases.
The same-data [rollback test](AP04-UX.09.F4.md) includes the archived
domestic German invoice and correction with mixed 7% and 19% VAT,
including both official KoSIT validations. The package-level acceptance
matrix remains in [the integrated assessment](AP04-UX.09.md).


## Browser and release gate

| Verification | Recorded outcome |
| --- | --- |
| Complete repository shards | 10,614 individual cases passed across the three shards and the corrected reruns. The shards reported 49 skips. All 47 tests in the five initially failing files passed on the neutral configuration. |
| Shipping operations | Chromium and WebKit each passed the actual KWD handover, tracking, PDF return and stored EUR return-cost case on the fresh guarded stack. |
| Shipping settings and tariffs | The latest WebKit two-case shipping master run passed, including a technical sandbox connection and the mobile Sales freight amendment with Axe. Chromium passed the full commercial case. The separate Chromium connection test needs replay after the test fixture was corrected. The tariff and simulator case passed on both engines. |
| Workflow and Commerce | Chromium passed 14 WF.10 cases and three WF.09.1 Commerce journeys. The equivalent WebKit groups are pending. |
| XRechnung | Each browser passed two cases for native invoice and correction output and Studio publication, profile and restoration. The separate mixed 7%/19% native chain passed official KoSIT for both XML files. |
| Sales lifecycle and native PDF printing | The combined run passed 13 Chromium and 14 WebKit cases. Focused offer-lifecycle and native print test adjustments are committed. The updated browser tests and the optional full synthetic mail-receipt chain still need replay. |
| Aggregate browser checks | Standard browser, Desktop and remaining default sidebar, pricing and warehouse entries are pending. |
| Backup and restore | The backup runner stopped before the rehearsal because the test database URLs had not been passed to the executable API composition root. The isolated launcher was corrected locally and awaits a rerun. Upgrade and same-data rollback passed independently. |
| Build and static checks | The production build and TypeScript rerun passed for the functional candidate, as did lint, Compose contracts and the secret scan. The final browser test-support changes still need a TypeScript rerun. |

The browser and backup follow-ups were stopped by the host storage
condition in [F1](AP04-UX.09.F1.md). The incomplete cases remain a release
gate. Browser failures and the later changes to their test scaffolding
are reported separately from the verified native scenarios.
