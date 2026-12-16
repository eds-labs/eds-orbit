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

Core and FamilyPlan are live and the real capture/report checks below passed. Final startup-orchestration verification follows. Seven complete observation days are not yet available.

## Rollout evidence in progress

- Main advanced to `342589d70dbfd819cf2e1a5d4cab0b8758b6cba4`, including explicit organization-scoped internal entitlement. Focused entitlement tests and renewed full lint/typecheck pass. Renewed local build stopped on ENOSPC, not a source diagnostic; the previously completed AP04 build passed. The deployment build must succeed before live replacement.
- Fresh encrypted off-host Core backup verified 2026-12-16 17:59:02 UTC: `orbit-20261216T175509Z.dump.age`, 992,610,746 bytes, SHA256 `21141dd32d4652d7728570f49b964f2bfcca3d86e8b5c7fc9f3606bbef8af96e`. Webmail backup also completed; existing upload retry recovered a transient provider501.
- Webhook deployment `gqgeunqkotcjrl9ecxmkpvmi` started on Hostinger. Redundant queued manual deployment `iz1bndtzdckhmyn7qaf1so3d` was cancelled before execution.
- Collector origin uses existing `https://orbit.eds-labs.io` with independent exact proxy routes; no new DNS record is required. Core runtime receives least-privilege provision/report/import URLs without exposing credentials. Native feature stays off until independent service checks pass.
- Existing Postiz endpoint has a pre-existing TLS certificate failure after today's host migration; it is unrelated to Analytics and is not represented as a passing integration check.

## Production build adjustment

The cold Core build on the new 4GiB Hostinger server passed frontend compilation but exhausted available RAM/swap during TypeScript. Deployment `gqgeunqkotcjrl9ecxmkpvmi` was cancelled before cutover; prior services stayed healthy. The full runner and backup images were built successfully on the separate VM102 builder (retired Core stayed stopped), then streamed without local archive files to Hostinger.

Runner: `sha256:05d8e43026a7ab8b92e92fa9c5140869c7eea36e6e4040b5a6bab8fef594ed54`; backup: `sha256:5dc83e7e484876cafe026070d6d4fb7164c33c9016e1809d72f5467f3fe311db`; both AMD64. Previous production runner retained as `eds-orbit:pre-native-analytics-20261216` (`sha256:5c585777bb232a57d2130c741f5a01410525c62fa1328b1e155b0676295a3c4c`).

Coolify now invokes `infra/deployment/use-verified-images.sh` with an operator-pinned manifest SHA256 `11cda004cdbd0822d536d4689a8a94ea753a969b63213d53fe740f7400de3b25`. The public manifest contains no credentials. Promotion requires exact runtime-source content digest, unchanged approved schema, exact runner/backup image IDs and AMD64. The adapter is outside runtime Docker COPY inputs. Tests verify approved promotion with a mock Docker adapter and rejection of altered manifest, changed source and wrong image. It is an accidental-stale-image guard for trusted main, not a sandbox against malicious main changes.

Future runtime changes require a fresh off-host build, transferred images and updated operator-approved manifest digest before deployment. Documentation-only updates retain the same runtime contents. Do not silently restore cold builds on the memory-constrained production host or remove schema checks.


## Cutover and startup verification

Coolify strips `.git`, so the initial tree-based guard rejected deployment `cmwgpsgz8dsek4xrbsrsexpf` before cutover. The final guard hashes actual source files, including added files, and was tested in the real Git-less builder archive. Source digest is `6bcdcf026e7ce38d3c5426214bd8bbaf1f56ee01b29d0f1544975dd48fe7e6af`; manifest digest above is the final approved value. Wrong manifest/image and added source fixtures reject promotion.

Deployment `jj2zjevbcdbpr5fovunj7ihq` verified images and applied the Core migration successfully (exit0), but its old20-second startup grace expired during the approximately two-minute cold API initialization on the smaller host. No API crash, restart or application error was observed. Once the API returned200, the already-created Web/MCP containers were started; public home and `/health` returned200, with API/Web/worker/database/Redis/backup healthy. Collector readiness remained200 during the Core cutover. Runtime startup grace is now180seconds; health endpoints and failure thresholds remain enforced. The follow-up deployment will verify the corrected orchestration.

## Core activation

On 2026-12-16 at18:27:20.867UTC, the owning organization/project contracts enabled Analytics only in the approved Orbit workspace and FamilyPlan project. The explicit internal entitlement remains organization-scoped. Site `1d1441fc-c3e4-4916-8a72-0d81af309e0d` (FamilyPlan Website Pilot) has synchronized configuration2, exact apex/www origins, Europe/Berlin timezone, mandatory consent and90-day retention. Independent configuration is enabled/unsuspended; sixteen fixed browser goals are present and readable through the report role. No server credential or revenue emitter was created. Browser subscription outcomes remain custom, unauthenticated outcomes.

Public home and Core `/health` return200; API, Web, worker, MCP, PostgreSQL, Redis and backup are healthy. The existing enabled FamilyPlan Matomo schedule remains unchanged and includes unsegmented daily summaries and goal reports. No historical import, native primary selection or provider switch has occurred. Native report role health and sixteen goal reads passed under the current owner scope. Sanitized activation evidence: `.runtime/analytics-production/activation.log`.


## FamilyPlan live pilot and report acceptance

FamilyPlan main `71eb44fdb344bad1ed1381ffbc47b4ba1edfc047` deployed successfully as `bjrztgrqnhgog6bweh8tszgq` on2026-12-16 at18:31:45UTC. Production build settings enable the pilot with the synchronized public tracking ID; preview remains off. The source defaults remain off. Nine page, eleven redirect, four exclusion and37asset checks passed, including the www canonical redirect. Existing Matomo host/site2 stayed intact.

Headed Chromium (German,1440px) and WebKit (English,390px) each verified fresh additional consent, native pageview202 and App Store click202, parallel Matomo204, then withdrawal/reload with no further native capture. The first headless Chromium probe was deliberately rejected with TRAFFIC_EXCLUDED; the bot filter was preserved. No account signup, subscription or payment was performed. Live browser artifacts remain in the FamilyPlan worktree under `output/orbit-pilot-rollout/`.

At18:34:25UTC the owning scoped native report confirmed four processed observations: two pageviews and two App Store click events, two sessions/visitors and two App Store goal conversions. Pending, quarantined and derived-pending counts were all0. Data watermark18:33:51UTC, source `orbit-native/v1`. Expected open-period/unknown-observation-coverage/value-partial warnings remain visible; revenue is empty, not invented. Configuration2 is enabled/unsuspended and its worker renewal was verified. Evidence: `.runtime/analytics-production/live-report.log`.

The first possible complete site-local day is2026-12-17. Seven eligible consecutive days must actually be observed and reviewed; earliest review would be Dec24Berlin if all seven days qualify. No automatic provider change is scheduled or authorized by this count. Matomo and existing explicit consumer bindings remain in place.

Remaining operational evidence limits: backup bucket lifecycle permission returned403, so actual archive expiry is not verified; off-host encrypted archive decryption and notification delivery were not exercised. Independent dump/restore, encrypted upload, monitoring state and role isolation were verified as recorded separately. The local workstation ran out of disk during an additional build; only task-generated build caches were removed, and production images were built off-host.
