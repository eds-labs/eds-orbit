# Matomo synchronization

High-risk local change for the existing Marketing analytics pipeline. Keep the current Matomo transport, normalization, versioned measurements and SEO analytics contribution. Use the existing saved site configuration, job dispatcher, project scheduler, and owner approvals.

1. Queue bounded historical, missing-only and incremental work for the chosen site's reporting calendar. The first automatic run fills the last 28 completed days. Later scheduled runs re-read a short overlap for corrections. Persist only a cursor and counters per run.
2. Keep one active sync per project. Check the active project, current owner's rights, saved settings and connector at execution. Rate-limit requests before using the existing connector. Replays reuse the report identity and advance a fenced checkpoint. Expired claims and partial provider failures stay visible.
3. Report coverage from actual stored visit measurements. An explicit zero is an observed day. An absent count is missing even when a request has returned without a transport error. Expose a dated progress view inside Marketing analytics and use the same read service for project-bound MCP. MCP writes require an existing Orbit ActionRequest owner decision.
4. Test dates, deduplication, retries, tenant isolation, API and MCP authorization, and a fixture for FamilyPlan site 2 with two initial observed days. No schema or production configuration change is required. To roll code back, restore the prior deployment, which can still read the same measurement rows. Production backfill is a separate action.

## 2026-11-30: optional Google report and result clarity

The scheduled-import editor offers native Matomo website reports only. Saving an existing configuration removes the optional Google Web Search report while retaining the other selected reports (including entry pages and search engines), organic visits and site settings. Historical imports and the explicit one-off Google report remain supported; stored measurements and previous failed runs are not rewritten. Apply the owner-authorized change to FamilyPlan through the normal configuration action, not direct SQL.

The sync panel distinguishes processed steps from successfully imported, already available and failed reports. It labels the run's own date window and finish time, and the last *fully* successful run. Visit coverage is explicitly separate from report success. Technical error codes remain available in a keyboard-accessible disclosure.

Scope: medium-risk UI change; existing backend configuration action, no API/schema change. Validate with the mocked mobile browser flow (legacy configuration save, partial/queued/succeeded states, keyboard and widths 320–1440), lint, typecheck and build. Roll back the code by reverting this change; the previous editor still accepts the saved reduced report list. Restoring the optional report would require an intentional configuration change and a working Matomo extension.
