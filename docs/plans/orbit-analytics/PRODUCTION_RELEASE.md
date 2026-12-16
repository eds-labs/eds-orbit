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

## Rollout evidence in progress

- Main advanced to `342589d70dbfd819cf2e1a5d4cab0b8758b6cba4`, including explicit organization-scoped internal entitlement. Focused entitlement tests and renewed full lint/typecheck pass. Renewed local build stopped on ENOSPC, not a source diagnostic; the previously completed AP04 build passed. The deployment build must succeed before live replacement.
- Fresh encrypted off-host Core backup verified 2026-12-16 17:59:02 UTC: `orbit-20261216T175509Z.dump.age`, 992,610,746 bytes, SHA256 `21141dd32d4652d7728570f49b964f2bfcca3d86e8b5c7fc9f3606bbef8af96e`. Webmail backup also completed; existing upload retry recovered a transient provider501.
- Webhook deployment `gqgeunqkotcjrl9ecxmkpvmi` started on Hostinger. Redundant queued manual deployment `iz1bndtzdckhmyn7qaf1so3d` was cancelled before execution.
- Collector origin uses existing `https://orbit.eds-labs.io` with independent exact proxy routes; no new DNS record is required. Core runtime receives least-privilege provision/report/import URLs without exposing credentials. Native feature stays off until independent service checks pass.
- Existing Postiz endpoint has a pre-existing TLS certificate failure after today's host migration; it is unrelated to Analytics and is not represented as a passing integration check.

## Production build adjustment

The cold Core build on the new 4GiB Hostinger server passed frontend compilation but exhausted available RAM/swap during TypeScript. Deployment `gqgeunqkotcjrl9ecxmkpvmi` was cancelled before cutover; prior services stayed healthy. The full runner and backup images were built successfully on the separate VM102 builder (retired Core stayed stopped), then streamed without local archive files to Hostinger.

Runner: `sha256:05d8e43026a7ab8b92e92fa9c5140869c7eea36e6e4040b5a6bab8fef594ed54`; backup: `sha256:5dc83e7e484876cafe026070d6d4fb7164c33c9016e1809d72f5467f3fe311db`; both AMD64. Previous production runner retained as `eds-orbit:pre-native-analytics-20261216` (`sha256:5c585777bb232a57d2130c741f5a01410525c62fa1328b1e155b0676295a3c4c`).

Coolify now invokes `infra/deployment/use-verified-images.sh` with an operator-pinned manifest SHA256 `9970aaa3e7ff87c467c55fae43ce4dfca188e65e9418f376e2081ad7d87b1e10`. The public manifest contains no credentials. Promotion requires exact runtime-source tree digest, unchanged approved schema, exact runner/backup image IDs and AMD64. The adapter is outside runtime Docker COPY inputs. Tests verify approved promotion with a mock Docker adapter and rejection of altered manifest, changed source and wrong image. It is an accidental-stale-image guard for trusted main, not a sandbox against malicious main changes.

Future runtime changes require a fresh off-host build, transferred images and updated operator-approved manifest digest before deployment. Documentation-only updates retain the same runtime tree. Do not silently restore cold builds on the memory-constrained production host or remove schema checks.
