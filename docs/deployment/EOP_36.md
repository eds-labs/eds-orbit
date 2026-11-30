# EOP #36 production rollout — 2026-11-30

## Authorization and release

Mario explicitly approved deployment and database migration with the schema hash recorded in the [local validation](../evidence/SALES_OPERATIONS_VALIDATION.md), and requested a push to main and production verification. Risk: critical domain, production. The release uses the existing Finance/Work modules and the existing Coolify application; no provider, secret, entitlement or project activation was changed.

- Feature commit: `909270abf1a875aa01d6df938d1b0d087eb5d4ec`, pushed to `main` as a fast-forward from `8c5996a081119f6777bdf9b6ab4f3ae332c946b5`.
- Coolify application: `q9xduufgytnsqmk6wurfvb4l`, `Orbit Production (GitHub)`, VM102, `/docker-compose.pve.yml`.
- Deployment: `tmp1dcysuea8mw31awwzwh0e`, webhook, finished successfully at **2026-11-30 16:04:38 UTC / 17:04:38 Europe/Berlin**.
- Approved and live image schema fingerprint: `87e06e3cf5e3e4274c2436208c368043760be48b5e74ecf2e5309b149225976c`.
- Coolify custom build command retains the schema guard and now contains that approved fingerprint. Runtime release reference: `Mario-2026-11-30-EOP36-909270ab`.
- Runner image ID: `sha256:442a439f2b63d7dfc9680d1b020bbb631f02061ef755386151cda8439a7b4f6d`.
- Previous runner image ID: `sha256:27f2816e7952574bbb6112d483eb6a1f9d4750332a772441f1e1c81f328ed122`.

Work, Finance, Modules, Module Roles and Files were already enabled and remain enabled. The authenticated Orbit connector confirms Finance and Work are enabled for EDS-Labs. No new feature flag was introduced or enabled as part of this rollout.

## Recovery checkpoint

A fresh run of the existing `eds-orbit-backup.service` completed before the push, with exit 0 at 16:01:39 UTC. The encrypted off-host Orbit database archive was uploaded and size-verified at 16:01:37 UTC:

- Object: `orbit-20261130T160051Z.dump.age`.
- Bytes: `709265307`.
- SHA-256: `a4f661fc47ce395efd39548a8358162e94d996176f63bce62faaf175680f4f2e`.

The same service also backed up Webmail successfully. Transient upload 501 responses were retried successfully by the existing backup implementation. This verifies the archive/upload checkpoint, not a new production restore drill. Encryption keys remain in their existing protected locations; none were printed or copied. Restore requirements remain in [Backup and Restore](../BACKUP_RESTORE.md).

## Migration and database verification

`202611300002_sales_operations` finished at **16:04:31.604765 UTC**, with one applied step and no rollback. The migrate container exited 0 and reported completed migration, least-privilege grants and real-role isolation checks.

A separate read-only database transaction verified:

- All **24** new tables exist and have both RLS and FORCE RLS.
- The application role has table SELECT grants and no DELETE grants on those tables; row visibility remains governed by their policies.
- Issued invoices, issuer releases and stock movements deny UPDATE to the application role.
- Employee, attendance, correction and absence tables each have an additional restrictive HR policy.
- `orbit_app` and `orbit_auth` have neither superuser nor BYPASSRLS privileges.
- The schema fingerprint recomputed inside the running API image exactly matches the approved fingerprint.

## Production checks

- `web`, `api`, `worker`, `mcp`, `postgres`, `redis`, `backup` and `webmail-bridge`: healthy after rollout.
- Public HTTPS `/api/health/ready`: `status=ok`, `database=ok`, `worker=ready`.
- Unauthenticated GET requests to sales, contracts, personnel, equipment and quality all return **401**.
- Authenticated native Chrome inspection of EDS-Labs: **Verkauf und Lager**, **Verträge und Lizenzen**, **Personalzeit**, **Betriebsmittel** and **Qualität** rendered their new views without visible errors. HR responsibility remains an explicit owner action; ordinary ownership did not display personnel records.
- Inspection used a separate temporary browser window and left the existing editor/draft intact. The temporary window was closed afterwards.
- The productive check was read-only. No issuer release, invoice, claim, HR decision, contract, license assignment, equipment event or quality action was created.

The five-to-three-to-two transaction and repeated/concurrent Finance handoff remain covered by the isolated automated and browser acceptance in [local validation](../evidence/SALES_OPERATIONS_VALIDATION.md). The production smoke check does not claim a second financial transaction run. Jurisdiction, actual personnel location/time zone and the broader limitations in the [pilot guide](../SALES_OPERATIONS_PILOT.md) remain open.

## Rollback and evidence delivery

The migration is additive and requires no backfill. An application rollback must preserve the new tables, immutable histories, company/file encryption keys and existing Finance journal. Rebuild a reviewed compatible revision under the approved schema guard; do not downgrade the database or replay issued invoices. Recovery into a replacement database requires the separate restore procedure and reconciliation of accepted operations.

This documentation-only follow-up uses `[skip cd]` to avoid restarting the already verified application; it changes no runtime source, schema or deployment configuration. Coolify's [GitHub webhook skip-marker implementation](https://github.com/coollabsio/coolify/blob/main/app/Http/Controllers/Webhook/Concerns/DetectsSkipDeployCommits.php) distinguishes that deployment marker from GitHub Actions. The production application remains the verified feature commit above. Documentation references and `git diff --check` were checked; runtime checks were not repeated for prose changes.
