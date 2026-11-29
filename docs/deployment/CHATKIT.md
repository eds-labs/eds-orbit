# ChatKit production change (2026-11-29)

## Production change plan

- Owner authorization: Mario, "Dann deployen und aktiv setzen".
- Goal: deploy the locally validated ChatKit presentation and enable project chat,
  personal assistant page and panel on https://orbit.eds-labs.io.
- Risk: high, authenticated chat protocol and externally hosted presentation.
- Target: existing Coolify application `q9xduufgytnsqmk6wurfvb4l`,
  `Orbit Production (GitHub)`, main, `/docker-compose.pve.yml`, VM102.
- Baseline: live and origin/main `642b653d535d3616f8f490c38a47f446695673a7`.
- Migrations: none. The existing approved schema fingerprint remains
  `3cfa89bdbc64652d2935040cd87b50430909896c76cdb208f272d9d4e5651176`;
  production build configuration matches it. No grant/role or database changes.
- Configuration: register only `orbit.eds-labs.io` in OpenAI ChatKit's domain
  allowlist, set the resulting public domain key and `ORBIT_CHATKIT=true` as
  production runtime variables. Existing provider credentials remain unchanged.
- Recovery: verify the existing off-host backup service before release. No new
  restore or data migration is required for this presentation-only change.
- Rollback: set `ORBIT_CHATKIT=false` and redeploy/reload to use the previous UI;
  if code rollback is required, revert only the ChatKit commit and redeploy.
  Stored history is shared. Coolify reports no retained rollback images; an
  instant image rollback is not claimed. No database downgrade.
- Tests: see [local validation](../evidence/CHATKIT_VALIDATION.md), including
  seven real-SDK scenarios and the disclosed full-suite/targeted-recheck result.
- Monitoring: deployment status, container health, HTTPS and readiness, worker
  heartbeat, authenticated config and visible SDK loading on all three surfaces.
- Acceptance: check no SDK origin/CSP errors, saved chat rendering and drafts;
  do not execute arbitrary chat actions or paid provider calls as a smoke test.
- Communication: report pushed, deployed, enabled and live checked separately.

## Evidence

Preflight: production was `running:healthy`, public HTTPS returned 200,
`/api/health/ready` returned database ok and worker ready. No restrictive CSP
header blocks the ChatKit script/frame. The ChatKit domain registration for
`orbit.eds-labs.io` was created in the signed-in OpenAI organization.

The existing backup timer's most recent run finished successfully at
2026-11-29 19:41:16 UTC (exit 0). Orbit's encrypted archive was uploaded and
verified at 19:41:14 UTC: `orbit-20261129T194029Z.dump.age`, 692367886 bytes,
SHA-256 `08fc1ba5ef8ae85b85c5e8dde5b371163699f0e82776426197cec0cfa1b76f24`.
The active backup container is healthy. This is backup evidence, not a new restore drill.

The two ChatKit runtime variables were set in Coolify before pushing the release.
No other environment values were changed. Deployment and live acceptance results
will be recorded after observation.
