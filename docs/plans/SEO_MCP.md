# SEO MCP expansion

Risk: high. Environment: local isolated worktree and test database. Primary profile:
backend API; supplementary AI agent application and tenant-security rules. Existing
TypeScript/Fastify modular monolith and provider adapters remain authoritative.

## Plan and inventory

1. Reuse SEO websites, assigned properties, encrypted Google connections, scope
   `orbit:seo.read`, shared tool registration and module authorization.
2. Extend the existing Google adapter with bounded filtered analytics, sitemap
   reads and URL inspection. Add authorized short-lived caching and provider budgets.
3. Add a versioned report contract and eleven requested read tools, retaining
   `seo_websites_list` and legacy performance fields. Share services with internal agents.
4. Expose imported Matomo aggregates through an optional module contribution,
   retaining source and report denominators. No new import or tracking is triggered.
5. Test contracts, provider parsing, comparisons, paging, safe errors, tenant and
   permission denials, cache revocation and existing MCP tools. Run lint, typecheck,
   full tests and build, and document actual results separately from live acceptance.

Existing storage has websites, property bindings and OAuth state, but no technical
audit or recommendation store. Those read tools must report unavailable explicitly.
Matomo imports do not establish organic segmentation, bounce rate, duration or
entry pages; missing metrics remain null with warnings, never fabricated zeros.

## Threat model and controls

Assets: project analytics, private search queries and provider credentials.
Entry points: external MCP, internal agents and shared service calls.
Threats: cross-project reads, stale authorization/cache reuse, property substitution,
token/error leakage, arbitrary URL requests, quota exhaustion and inferred totals.
Controls: existing OAuth grants and module roles, forced RLS, current actor and
binding checks before and after reads, fixed Google hosts, property-bound URL
inspection, bounded schemas/cache/budgets and safe output projections.
Negative tests cover missing scope, project access, module activation, role,
provider connection, property mismatch and revoked cached access.

## Release and rollback

No production deployment, migration, credential change or main push is authorized.
No new migration or dependency is planned. Local rollback is reverting this scoped
change on its isolated branch. A future authorized deployment can roll back to its
previous image; caches are ephemeral. Existing OAuth grants are not expanded
silently: clients must explicitly consent to `orbit:seo.read` when absent.
