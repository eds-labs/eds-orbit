# SEO AP01 deployment and rollback

Local development uses the repository-pinned Node and pnpm, the standard Orbit
local services, and an isolated branch database. Generate Prisma Client and run
`node scripts/test-db-for-worktree.ts` before the database tests.

The migrations `202612130001_seo_keyword_intelligence` and
`202612130002_seo_keyword_projection` are additive and require no backfill of
SEO Core or SEO Intelligence V2. Deploy schema and restricted-role grants before
starting the new API and worker. Use Orbit's existing migration and reviewed
Coolify schema hash procedure. Existing SEO routes remain compatible.

The existing `ORBIT_SEO` and `ORBIT_CONNECTIONS` installation settings apply.
SEO must be entitled and active on a project. DataForSEO starts disabled. A
project owner provisions their own account, enables it, and sets a project
limit. An organization owner must create the organization's limit. Website
limits are optional. A limit of zero freezes admissions at that level.

Before an authorized rollout, use a small bounded request with an approved
budget and confirm the provider response and invoice match the settled cost.
Verify credential revocation, actual quota and market coverage, the MCP
scope refresh, and the provider account's data rights. These are separate
live acceptance steps.

For rollback after activation, disable the paid connection and new job
admissions. Allow in-flight requests to finish or retain their cost holds.
Revert route, worker and UI code together, leaving the additive schema and
cost history in place. Inspect pending and uncertain jobs before restoring
paid research. A destructive schema cleanup requires a separate decision
and recovery plan.

## AP02

Apply `202612130003_seo_competitive_intelligence`,
`202612130004_seo_competitive_projection`,
`202612130005_seo_competitive_projection_retry` and the restricted-role grants
before code start. The migration is additive. AP01 configurations continue to
use the same provider connection and spending policy. Release reviewed code
and worker together so a paid run is always understood by its executing worker.

For rollback after a future approved launch, pause AP02 schedules and resolve
or retain outstanding budget holds before reverting application and worker
code. Keep new tables and cost history through rollback. Live acceptance
includes a bounded fixed-location SERP receipt, one recurring schedule slot,
provider and local spend reconciliation, true market coverage, and MCP owner
approval. AI-assisted group proposals need the project's normal AI provider
policy and an authorized model run for live validation.

## AP03

The additive migrations `202612130006_seo_strategy` and
`202612130007_seo_automation_version` and their restricted grants must
complete before the AP03 API and worker start. Verify both registered
strategy queue classes, the Studio catalog, the SEO feature and entitlement,
and optional Work, Marketing and CMS permissions. No vendor or model
purchase is necessary for the deterministic schedules.

Before an approved rollout, verify with an authorized project using current
Search Console and Matomo evidence. Qualify a CMS draft using the existing
Blog SEO work order and test the production MCP consent and approval path.
For rollback, disable AP03 schedules and let pending work settle before
redeploying the prior API, web and worker. Retain the additive tables and
their history.

## AP04

Deploy additive migrations `202612130008_seo_advanced_visibility` and
`202612130009_seo_advanced_strategy` with the reviewed schema and grant hash.
Activate the existing SEO and Connections settings, verify the org-entitlement
evidence and configure customer DataForSEO budgets. Validate one authorized
sample in each intended endpoint and market, receipt cost, raw-data rights,
MCP consent and the server-side denial of an unlicensed project. Provider
charges and product subscription prices are separate.

A rollback closes new paid admissions, allows in-flight receipts to settle
or enter uncertainty hold, and restores the previous web, API and worker
versions. Keep the additive schema and financial records available for later
reconciliation. Explicit approval is required for production activation.
