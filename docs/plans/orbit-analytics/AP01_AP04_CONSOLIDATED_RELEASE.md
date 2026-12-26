# Native Analytics AP01–AP04 consolidated release

This release combines consented site-local sessions (AP01), confirmed business outcomes (AP02), stored provider comparison and quality evidence (AP03), and versioned campaign attribution (AP04). It keeps the established Analytics site bindings, Matomo schedule and historical data. Existing REST and MCP reads keep their default measurement definitions. New attribution is explicitly selectable.

## Release scope

- Orbit Core, worker, Web and MCP use the same verified Linux AMD64 runner. The backup image uses the existing Core backup contract.
- The independent Collector, Analytics worker and scheduled maintenance use one verified image with the packaged SDK and the exact migrations. Its PostgreSQL service, volumes and existing runtime credentials are preserved.
- FamilyPlan is a separate static publisher release. Preserve the active Matomo and Orbit pilot build settings. Publish the compatible code after Orbit is healthy. Leave additional identity, AP02 business, AP04 attribution and geography publisher flags off. Supabase conversion delivery, Stripe changes, credential provisioning and GeoIP activation require their own activation checks and approval.
- The optional durable AP03 Collector probe role is additive. Until its dedicated monitor login is configured, missing durable samples remain unknown. The existing external monitoring and alarms continue.

## Verification

- Merged Core release-source commit `bbf0e9aee59f86b52549dc42b4236bd39964c006` and image tag `analytics-bbf0e9aee59f` were built together on the separate AMD64 builder. The independent Analytics image `analytics-d26e9f3ca08b` retains the same verified build inputs and passed the isolated packaged integration smoke. The observed Core schema fingerprint matches the previous production approval. Chromium passed 18 Analytics browser tests and WebKit passed four AP04 tests.

- Orbit's combined Analytics run passed 157 tests with real isolated PostgreSQL and capture, outage, load and dump/restore drills. Combined API, REST/MCP, access and Marketing regressions passed 42 tests. The queue and public-schema RLS registry checks passed 58 tests. Core Compose and schema promotion checks passed.
- The current previous Analytics ledger was verified through version 006 on the production database. The isolated rehearsals covered populated 004 to 009, populated 006 through dump/restore to 009, and restoration of 009. All 8,704 seeded events, stored Matomo revisions and the import checkpoint survived unchanged. Existing roles, forced RLS, new monitor-role isolation, checksums and reapplication were checked.
- The previous Collector stays ready on 006 and 009. The release Collector is unready on 006 and ready on 009. Old-format receipts were accepted and handled across the mixed Collector and worker versions.
- FamilyPlan’s 226 unit tests, 62-page static export, bundle budgets, Edge Function checks, synthetic PostgreSQL upgrade and Chromium/WebKit tests covered the enabled feature path and the legacy-pilot-only production configuration. The production enablement remains separate.

The release owner approved proceeding without waiting for another GitHub CI run after the base branch advanced. The standard main-branch automation is retained. The final merged source uses the verified AMD64 build and the local release checks.

## Production order

1. Confirm the current main revision, live container IDs, image references, manifest pin, analytics ledger checksums and current FamilyPlan site/Matomo health. Retain the running image IDs and configuration snapshots for rollback. Validate fresh encrypted backups with the existing backup service and check destination checksums. The restore rehearsal uses an isolated database.
2. Build and verify the exact AMD64 Core, backup and Analytics images on the off-host builder. Smoke-test the packaged Collector, SDK and migration entry point. Promote Core through the existing independently pinned image manifest. Core Prisma inputs are unchanged.
3. Apply independent Analytics migrations 007, 008 and 009 using the migration-only entry point and the existing admin secret. Bound lock and statement waits. Verify all ledger checksums and existing runtime-role memberships before moving readers. The legacy bootstrap command would reassign role passwords and is reserved for installation.
4. Recreate only the independent Analytics runtime components with the verified image. Verify Collector readiness, SDK delivery, worker heartbeat, maintenance and metrics, retained backup, and the previous emitter path before Core promotion.
5. Advance Orbit main after the release gates pass. Observe the normal Coolify deployment, migrate exit status and exact image identities. Verify Core and Web readiness, OAuth MCP and read-only reports for the same closed comparison window. Publish the default-off FamilyPlan changes afterward and recheck the public website, Matomo and the existing pilot.

## Rollback and limits

Keep the additive Analytics schema and both providers. Restore the prior application image references after validating compatibility. The old migration runner rejects ledger 009, so retain the release migration tooling. Keep compatible Collector and worker code until any new-format receipts drain. Confirm producer settings before using older strict workers. A database restore requires a separate recovery decision and a verified isolated target.

Index creation can lock the event tables. Synthetic timing helps rehearse the path and does not determine the live lock budget. Emitter rollout, durable monitor coverage, live GeoIP accuracy and completeness of measured traffic remain separate from deployment health.
