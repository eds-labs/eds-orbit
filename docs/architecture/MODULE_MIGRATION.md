# Modular Architecture V2 migration

Local-only additive preparation. No production execution is authorized.

## Data and authority mapping

Keep physical names, IDs, financial snapshots, issued documents, foreign keys and audit
history. Move logical table ownership atomically in manifests; module-registry and RLS
matrices must still classify every table once. Do not broaden app grants to make a move
compile. Historical finance-tagged private files require explicit owner compatibility.

Split activation map: finance → crm,sales,inventory,logistics,contracts,customer-portal;
work → hr,assets,quality,collaboration. Copy explicit ProjectModule choices and member
module overrides (including none) only where target choices do not exist. Preserve
source rows for rollback. Never infer HR custodian rights from a module/project role.
Target-specific later decisions take priority. Organization activation adds another
layer; legacy absence is compatible only in the explicitly internal mode.

New nullable Sales item/category/accounting links permit service-only workflows without
rewriting existing rows. Quality task links become nullable for standalone measures. Approved Contracts terms may
omit a CRM attachment; when supplied its ID/version pair and original FK remain mandatory.
File and PublicClientKey module-key constraints accept the same hyphen grammar as the catalog.
New entitlement/organization activation tables use Workspace identity, scoped policies,
FORCE RLS and narrowly granted access. Business tables retain current restrictive RLS.

## Deployment order (requires separate approval)

1. Review exact diff, all evidence, backup and isolated restore result.
2. Confirm current upstream and production image/schema hash; no shared test DB reset.
3. Apply additive schema/activation snapshots with approved deployment schema hash.
4. Start compatible API/MCP/worker/web image together; validate registration and grants.
5. Check every old EOP flow and old URL with unchanged identities/permissions.
6. Enable independently chosen modules only via owner administration. No commercial
   licensing activation or provider purchase is implicit.

## Rollback

Prefer previous compatible image with additive schema retained or a forward fix. Never
remove new columns/tables or restore over newer business records automatically. Before
returning to old code, identify service-only Sales lines, unposted issued documents and
Quality measures without Work tasks and Contracts revisions without CRM attachments: the old code assumed non-null fields and may not
process them. Quiesce those writers and use a compatibility image/forward fix when such
records exist. Retain all activation/role rows and provenance; do not overwrite choices
made after migration. Production backup restore is a separate consequential decision.

## Mandatory evidence

Pre/post activation and effective-role equality for existing members; explicit denies;
HR self/manager/custodian boundaries; RLS cross-tenant negatives; immutable record grants;
idempotent rerun/backfill; no data deletion; old files/links; both default-off and explicitly
disabled targets; reactivation with unchanged history; service-only and optional Work
flows; schema compatibility/rollback preflight. See validation report for actual status.

## Applied local migration evidence

The isolated worktree database has applied `202612010001_modular_platform`,
`202612010002_modular_sales`, `202612010003_modular_work`,
`202612010004_contracts_optional_attachment` and `202612010005_module_key_consistency`. The compatibility test
executes the actual activation/role INSERT statements twice against synthetic old rows,
verifies explicit target choices and denies, then rolls back. The CP07 migration-profile
test independently passes in its disposable database. Production data was not queried
or migrated for this implementation.

After the one-time role snapshot, removing a target override restores the original
project role. Runtime authorization does not inherit later Finance/Work overrides into
independently administered modules. Cross-module scope rebinding retains `projectRole`
so an elevated source override cannot become the target fallback.
