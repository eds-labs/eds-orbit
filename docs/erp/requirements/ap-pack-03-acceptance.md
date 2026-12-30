# AP PACK 03 — Trace capture acceptance record

## Source comparison

The AP PACK 03 backend is on `origin/main` at
`4064729dec68a64bb04ae7b36d14272a4c517e9e`. The original trace commit
`fa0526ec36d719d3dd587a0dce8f185ef334666b` has the same patch ID and was
cherry-picked to Main. Its parent `2ee65225` carries an older AP PACK 02
Desktop tree. The trace commit itself changes no Desktop files. Main also
has no Desktop diff between the AP PACK 02 baseline `220e6b71` and
`4064729d`. The clean local AP PACK 03 integration worktree matches Main.
The local `75f08e02` commit only changes the workflow used to run a targeted
check and is excluded from product integration.

## Verified backend

The [isolated GitHub Actions run](https://github.com/eds-labs/eds-orbit/actions/runs/52729544622)
checked out the exact Main SHA. The focused real database scenario passed.
It verifies a reserved lot split across two parcels, wrong expiry rejection,
one delivery, exact trace movements, and booking replay. The neighboring
Packtisch authorization, trace, Pick List and Sales readiness run passed
23 tests in four files. The workflow tore down its synthetic services.
The runtime source, public contract and generated Desktop API were already
included in Main.

| Area | Evidence and state |
| --- | --- |
| Reserved item and trace capture | Server checks the current pick, position, quantity, trace identity and observed expiry. Focused and neighboring automated checks passed. |
| Lease, observation and booking replay | Accepted and rejected observations have stable identity and server receipts. The isolated backend suite passed. |
| Desktop trace workflow | Station capture UI, GS1 input and the booked-shipment trace view remain open. Scanner and operator journeys have no AP PACK 03 acceptance evidence. |
| Platform acceptance | A connected packaged station, platform-specific hardware/virtual print evidence and final AP PACK 03 acceptance remain open. |

The full [Orbit Acceptance run](https://github.com/eds-labs/eds-orbit/actions/runs/52729349220)
on the Main SHA recorded a failing shard. The Commerce retention scenario
exceeded its 30-second test timeout in the broader runs on the
[WF.09.1 baseline](https://github.com/eds-labs/eds-orbit/actions/runs/52706715854)
and the [AP PACK 02 integration branch](https://github.com/eds-labs/eds-orbit/actions/runs/52710949672).
The [isolated Main rerun](https://github.com/eds-labs/eds-orbit/actions/runs/52739791560/job/163229842834)
passed its original assertions at the normal timeout (5.714 seconds) and
at the diagnostic timeout (5.791 seconds). The results establish a timeout
in the broader suite and do not establish its exact contention source.
The [complete Commerce file on Main](https://github.com/eds-labs/eds-orbit/actions/runs/52740272759)
also reproduced the timeout. The [full file with the isolated retention fixture](https://github.com/eds-labs/eds-orbit/actions/runs/52740942212/job/163233722453)
passed all six cases at the original timeout. The retention case took
6.217 seconds. Its production code and assertions are unchanged.

## Integration and recovery

No additional AP PACK 03 product commit is pending in the audited Git refs.
Retain the server contract and accepted trace receipts while finishing Desktop
capture and reconciling the final AP PACK 04 dependency. Use Sales and
Inventory correction processes for booked movements. Any later activation or
production change requires separate authorization.
