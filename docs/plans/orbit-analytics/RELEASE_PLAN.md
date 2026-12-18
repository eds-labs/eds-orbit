# Native Analytics — concrete release and rollback plan

Historical pre-deployment plan. Mario subsequently approved deployment and activation; implementation is now live with the FamilyPlan parallel pilot. See [actual release evidence](PRODUCTION_RELEASE.md). The following original approval boundaries describe the handoff before that approval.

Original status: local implementation/rehearsal only. **No production deployment, live migration, native FamilyPlan capture or provider switch has been performed.** Mario reserved deployment and provider selection for separate approval. This document describes the reviewable actions; it is not authorization to execute them. Main auto-deploys, so both delivery branches remain local.

## Artifacts and order

1. Orbit branch `codex/orbit-native-analytics`: AP01 independent capture/configuration, AP02 reporting/Studio, AP03 conversions/providers/MCP, AP04 history transfer/comparison/selection. Review the four AP documents, [validation](VALIDATION.md), [metrics](METRICS.md), [REST/product guide](../../ANALYTICS.md), [MCP guide](../../ANALYTICS_MCP.md) and [independent operations](../../../infra/analytics/OPERATIONS.md).
2. FamilyPlan branch `codex/familyplan-orbit-analytics-pilot`, commit `3a5a0a06`, based on current origin/main `eba9a964451a7d0b8ca1c026b775a757bf3c65ae`: disabled-by-default web pilot with fresh additional consent, minimal fixed events, memory-only identities and Matomo regression coverage. The [FamilyPlan pilot guide](https://github.com/eds-labs/FamilyPlan/blob/3a5a0a06/docs/analytics/ORBIT_PILOT.md) records exact build variables, vendor checksum, scope and rollback.
3. Before release, reconcile concurrent upstream changes in isolated checkouts and rerun affected checks. These local commits do not imply a current merged main or production schema hash. Recompute the final Core schema/grant hash and obtain the existing deployment approval; do not bypass the PVE release guard.

## Deployment decision (not yet requested or executed)

The reviewable deployment scope includes:

- An independent PostgreSQL Analytics database and approved retention/backup policy, migrations001–006, and five least-privilege runtime logins: ingest, worker, report, provision and import. The bootstrap admin credential never belongs to Core/collector/worker runtime. Core needs separate provision/report/import URLs; no fallback to a stronger role.
- Independent collector, worker, partition maintenance and authenticated monitoring. Expose only the approved HTTPS collector origin. Preserve exact origin/site allowlists, payload/rate limits and proxy policy. Configure the real alarm receiver and exercise lag, quarantine, stale configuration, database loss and restore alerts. The local workload is technical evidence, not a production capacity SLA.
- Orbit Core additive Prisma migration `202612160001_native_analytics_goal_bindings`, followed by compatible API/worker/MCP/web code. Native Analytics remains opt-in at global flag, workspace licensing, project module and role layers. The canonical and VM102 Compose templates carry empty/off defaults. Existing Matomo schedules/imports stay intact.
- A dedicated FamilyPlan native site with approved origins/timezone/retention. Synchronize configuration and goals, verify desired/synchronized versions and ensure report/import roles work. No backend purchase or subscription emitter is silently added by the browser pilot.
- An explicitly approved FamilyPlan static build with the public collector origin/tracking ID and pilot flag. Fresh additional consent disclosure is part of this rollout. Existing Matomo site2 stays enabled. Confirm deny/accept/withdraw, cross-tab withdrawal, private-route exclusions and absence of sensitive payloads on the actual deployed origin.
- Optional external MCP client reconnection with explicit `orbit:analytics.read` consent. Reconnection is not performed by code deployment.

Do not start the observation clock until both captures, consent behavior, synchronized definitions, site timezone and real monitoring have been verified. Store the release IDs, site IDs, exact source bindings and verification timestamps in an operator evidence record without credentials or raw personal data.

## Historical import rehearsal and live transfer

The new history importer copies already-authorized Core Matomo aggregates. To obtain missing history, use the existing protected Matomo backfill under its normal authorization. The native transfer itself makes no external provider request. Preview exact connection/site/target/date/report/goal-revision mapping, inspect coverage and target retention, then create the run from the preview fingerprint.

Historical source identity includes connection, external site, metric definition, timezone, report/method, day, segment, row key and goal. Correction versions are monotonic, snapshots retained, batches/checkpoints durable. A lost Core acknowledgement replays the exact saved batch. No synthetic raw events, daily-unique totals or FX conversion are produced. Source timestamps/limits are preserved. A source revoked after independent commit can leave an unacknowledged but unreadable transfer; no distributed rollback is claimed. Historical data older than the target policy can be removed by retention; the source Core/Matomo data remains unchanged.

## Seven-day comparison decision

Use at least **seven consecutive completed site-local calendar days**, normally beginning the day after activation. The comparison route is bounded to31 days and reads native daily facts and distinct Matomo source records. Dates, definition versions, source fetch timestamps, goal mappings, missing days and differences remain visible. Never add daily unique visitors.

A day qualifies for the primary-selection minimum only with native observations and no known pending/quarantined/retention/configuration gap, one unsegmented Matomo `VisitsSummary.get` daily summary, a verified complete singleton response, and an actual provider fetch after that day ended. Complete refers to that response, not a census of people or proof that tracking captured all traffic. Legacy `complete:false` snapshots remain incomplete. Future approved backfill can supply validated closed-day singleton summaries; the changed completeness creates a new source revision. Goals with incomplete/midday/unknown-fetch evidence retain null conversion deltas.

Review expected differences explicitly: native memory-only identity resets on full navigation/reload, Matomo consented cookies persist, anonymous coverage differs, unknown campaigns are omitted versus normalized source labels, session attribution uses retained first observations, and browser outcome names are not authenticated revenue. Do not repair differences by inventing identities, changing historical metric definitions or forcing totals to agree.

| Required real evidence | Current status |
| --- | --- |
| Approved deployed release/origins/consent verification | Not executed |
| Seven consecutive closed daily source pairs | Not started |
| Documented deviations and method review | Template/logic ready; real findings pending |
| Owner approval for primary-provider switch | Not granted |

## Separate provider-switch decision

After the live comparison and explicit approval, an owner may save a versioned per-site primary selection. Native requires the reviewed comparison fingerprint, acknowledged review and seven eligible consecutive days. Changed facts/configuration reject a stale fingerprint. The day counter alone never changes a provider.

`/primary-report` follows this selection. Existing SEO and other explicitly bound consumers retain their own binding until deliberately updated; do not present this as a global switch. Matomo rollback requires an authorized Matomo connection/site and is available without deleting native history. Neither selection disables either tracking system. Record the approved site/consumer scope and test both directions before calling the rollout complete.

## Rollback and recovery

- Before deployment: leave the local branches unmerged/unpushed. No production rollback is necessary.
- During pilot: redeploy FamilyPlan with pilot flagfalse, retain Matomo, stop/disable native capture through the documented controls if separately approved. Pending Core disable intent is not effective at an offline collector until synchronization; this AP01 availability tradeoff remains visible.
- Consumer issue: revert the affected explicit binding or primary selection to authorized Matomo; retain histories and import checkpoints.
- Service issue: roll back compatible code/stop independent jobs, retain database backups and all facts. Use forward migrations; do not remove the nullable SEO binding column or imported history to undo code.
- Data recovery: use an approved dedicated restore target and credentials, verify native counts plus imported latest/audit revisions/checkpoint before routing reads. Local pg_dump/restore exercised both data families; production backup age/encryption/off-host recovery remains an operator acceptance item.

No irreversible deletion, live secret rotation, external messaging, paid-provider call, production rollout or provider activation is authorized by this plan.
