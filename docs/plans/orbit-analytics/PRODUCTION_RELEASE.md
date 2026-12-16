# Native Analytics production release — 2026-12-16

Mario explicitly approved integration into main, deployment and activation after local AP01–AP04 acceptance. This supersedes the earlier deployment-pending status in the release plan. Primary-provider replacement remains separate after seven completed comparison days; Matomo stays active.

## Approved scope and current execution

- Orbit AP01–AP04 and the default-off FamilyPlan pilot, followed by explicit parallel-pilot activation.
- Current production was moved to Hostinger today: Orbit srv1269962 (76.13.0.237), FamilyPlan srv1284853 (76.13.9.91). Former VM102/VM103 must not be restarted. Existing private addresses are local compatibility aliases; verify each path before replacing them.
- Orbit main base `b1bf1fe28a84e0dad4959a1dbc17744670ea2475`; reviewed local delivery `b749b896`. Fresh fetch confirms base is an ancestor; no merge conflict.
- Core additive nullable native binding migration and provider-binding check reviewed. Approved schema hash: `d47bb3bb92b158cbfdd63bb5201e5690808b74b1b2c911a9285025942b9199cb`. Existing values remain valid; rollback uses compatible code and retained schema.
- High-risk production change. Preserve existing Core database/auth credentials and Matomo configuration. Dedicated independent Analytics roles/database/network, no public PostgreSQL port.
- Fresh existing encrypted off-host backup requested before main push. Prior production remains healthy during preparation.
- Local lint/typecheck/build, SQL/process/browser regression and restore evidence: [validation](VALIDATION.md). New deployment configuration fixes require focused checks before delivery.
- Monitoring and post-deploy acceptance: migration result, healthy services, public HTTPS, independent capture/worker, live module/site authorization and configuration sync, consent-denied/accepted/withdrawn pilot behavior. Record actual deployment IDs and observations before marking live.
- Rollback: disable pilot build flag and retain Matomo, revert compatible application release if needed; preserve Analytics facts/checkpoints and use forward schema repair. No restore over production.

Execution is in progress; this document does not yet attest successful deployment or seven-day observation.
