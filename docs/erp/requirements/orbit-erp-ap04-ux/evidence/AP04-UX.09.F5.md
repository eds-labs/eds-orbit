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

The five-shipping-migration upgrade passed again on the current SQL tree.
The upgraded and fresh installations both produced the same 245 checksums
and the legacy shipping, Commerce and accounting values were retained.

## Recorded focused evidence

The earlier dedicated [Sales test](AP04-UX.09.F2.md) ran 29 native cases.
The same-data [rollback test](AP04-UX.09.F4.md) includes the archived
domestic German invoice and correction with mixed 7% and 19% VAT,
including both official KoSIT validations. The package-level acceptance
matrix remains in [the integrated assessment](AP04-UX.09.md).
