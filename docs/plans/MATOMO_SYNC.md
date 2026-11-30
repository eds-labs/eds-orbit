# Matomo synchronization

High-risk local change for the existing Marketing analytics pipeline. Keep the current Matomo transport, normalization, versioned measurements and SEO analytics contribution. Use the existing saved site configuration, job dispatcher, project scheduler, and owner approvals.

1. Queue bounded historical, missing-only and incremental work for the chosen site's reporting calendar. The first automatic run fills the last 28 completed days. Later scheduled runs re-read a short overlap for corrections. Persist only a cursor and counters per run.
2. Keep one active sync per project. Check the active project, current owner's rights, saved settings and connector at execution. Rate-limit requests before using the existing connector. Replays reuse the report identity and advance a fenced checkpoint. Expired claims and partial provider failures stay visible.
3. Report coverage from actual stored visit measurements. An explicit zero is an observed day. An absent count is missing even when a request has returned without a transport error. Expose a dated progress view inside Marketing analytics and use the same read service for project-bound MCP. MCP writes require an existing Orbit ActionRequest owner decision.
4. Test dates, deduplication, retries, tenant isolation, API and MCP authorization, and a fixture for FamilyPlan site 2 with two initial observed days. No schema or production configuration change is required. To roll code back, restore the prior deployment, which can still read the same measurement rows. Production backfill is a separate action.
