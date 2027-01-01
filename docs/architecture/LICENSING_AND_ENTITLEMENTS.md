# Licensing and entitlements

Status: implemented locally; final regression evidence is tracked separately. No production commercial enforcement enabled.
Extend the existing platform/entitlements/entitlements.ts port (ADR 0021), not a second
billing system. Workspace remains the organization identity.

## Independent authority layers

1. Registered/installed implementation and installation flag.
2. Organization entitlement (provider-neutral module/feature grant).
3. Organization activation.
4. Project activation when the capability is project-scoped.
5. Effective member/machine permission, token scope and mandate.
6. Object rights, source release and exact approval; licensed feature/limit where used.

An owner or a valid member role never substitutes for layers 1–4. A license never
substitutes for role, HR custodian, private-task audience, portal grant or approval.
Missing required dependencies deny activation; no auto-purchase or auto-activation.

## Provider port and evidence

Normalized organization claims cover module grants/bundles resolved to explicit keys,
feature grants, trial/term/perpetual grants, not-before/expiry/revocation, supported resource
limits, renewal revision and bounded grace. SaaS and self-hosted evidence use the same
verified result. No Stripe integration, prices or commercial contract terms here.
Signed self-hosted evidence is installation/workspace-bound; public verification keys
are configured by the operator. Unknown key, malformed payload, wrong tenant/installation,
invalid signature, stale revision, future validity or revocation deny ordinary operations.
No network license lookup is required per operation. A provider outage cannot invent an
extension; cached verified evidence remains usable only inside its existing validity and
offline/grace bounds. An unlimited/perpetual grant must be explicit, not missing data.

Internal compatibility mode is explicitly noncommercial, limited to the supported
installed catalog and existing feature capabilities. Planned future modules are excluded.
Licensed mode has **no fallback** to internal mode on an exception or missing license.
Existing Contracts managed seats are customer/supplier business data, never this evidence.

## Enforcement and lifecycle matrix

| Surface | Normal operation | Expired/deactivated | Revoked/invalid |
| --- | --- | --- | --- |
| HTTP, API key, import, native export | full access intersection | deny new business operations | deny |
| MCP discovery/call, agent tool/action | same live module decision plus grant/mandate | hide/deny; recheck every call | deny |
| Worker claim/scheduler/automation | scoped live decision | block new work with reason | block |
| External webhook/status callback | authenticated owner-scoped operation | settle existing transmitted intent only | settle only explicit recovery intent |
| Portal | portal plus source provider and current object release | no new acceptance/business action | deny revoked grant |
| Recovery read/export | declared allowlist, current identity/role/object access, audit | retain eligible documents/data without mutation | explicit operator recovery policy only |
| Reconcile existing | immutable transmitted intent and idempotency key | bounded lookup/settlement, never new external submission | same narrow rule |
| Retention/security invalidation | platform safety lifecycle | continue lawful withdrawal/retention policy | continue safety enforcement |

Do not infer recovery from HTTP GET, runWhilePaused or a client boolean. Do not retry an
ambiguous external effect as a fresh operation. Deactivation never deletes records;
reactivation reuses IDs, versions, histories and pending reconciliation. Limits require
transactional authoritative counting/reservation, not menu visibility or a stale cache.

Implementation/test evidence and any unresolved coverage are recorded in
../evidence/MODULAR_ARCHITECTURE_V2_VALIDATION.md. This design alone is not enforcement proof.

## Enforced resource limits and extension boundary

Signed evidence accepts only `agentsMax`, `membersMax` and `seoWebsitesMax` in `limits`.
Unknown keys (including an undocumented `usersMax` alias) invalidate the evidence.
Managed customer/supplier license seats in Contracts remain unrelated business records.

`membersMax` counts all organization members, including owners and banned accounts.
Invitation acceptance, administrator direct grants and project membership creation share
the existing organization transaction lock and check before admitting a new member.
Pending invitations do not reserve seats; a full organization refuses acceptance without
consuming the invitation, so renewal permits retry. Existing members can change project
roles without consuming another seat. Reducing the limit never evicts current members;
banning a member does not free capacity, preventing unban from bypassing the cap. A new
organization may bootstrap its first owner only while it has no license evidence, allowing
that owner to install proof. Additional users require a valid seat grant. Membership quota
checks resolve evidence inside the existing authority transaction, avoiding nested pool
waits and serializing with license import/revocation. Internal mode grants unlimited seats.

`agentsMax` counts configured agent definitions across all projects of the organization.
Every create/duplicate uses a transaction-held organization advisory lock before insertion;
a concurrent contender receives `ENTITLEMENT_LIMIT_BUSY` and may retry. The count reads the
current transaction and count-only `scopedRead` queries for the organization's other projects,
without exposing content or relaxing RLS. The nonblocking lock avoids pool starvation while
other project transactions wait. Deletion frees capacity; lowering a limit retains existing
agents but denies further creation. `seoWebsitesMax` is explicitly a per-project active SEO
website limit, consumed by the existing SEO website service. Missing supported limits deny
creation (zero); an explicit null means unlimited. No generic arbitrary resource claim is
presented as enforced.

## Explicit platform public-export recovery

The legacy project export is declared `project.public-export` recovery. It rehydrates
current membership, requires the existing project read permission, applies exported:false
and module-none filtering and exports public projections only. It writes a content-free
`platform.recovery_export` audit with the entity count. Expiry/deactivation does not delete
or hold retained public project data hostage. This policy does not include raw secrets,
HR/private relational tables, mutable actions or the module-specific financial recovery API.

Platform queues are not an entitlement bypass for module-owned work: queued outbound
webhooks, support e-mail and business notifications recheck their registered owning module
before transmission. Captured provider outcomes settle without re-sending after revocation.

Knowledge-only reindex/evaluation/evaluation-set queues are registered by Knowledge, not
Platform. Both queued dispatch and each manual/managed paid batch recheck module availability.
Legacy continuation jobs retain their existing internal worker identity; no human-owner
fallback is inferred. The enqueue paths are internal authorized Knowledge actions/tools;
managed refresh additionally rehydrates its recorded owner. Existing reservations, spending
authority and approval remain binding. Shared ingestion and retrieval stay Platform-owned.

## Operator configuration (no automatic production switch)

- `ORBIT_ENTITLEMENT_MODE=internal|licensed`: default internal is the explicitly
  noncommercial compatibility policy, not a fallback for invalid commercial evidence.
- `ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID`: optional UUID of one organization
  with an explicitly approved noncommercial Purchasing entitlement. It applies
  only in `internal` mode. Set it in the runtime environment of the API and worker.
  Installation, organization and project activation and member permissions still
  apply. Clear the variable and redeploy to withdraw this entitlement.
- `ORBIT_INTERNAL_ANALYTICS_WORKSPACE_ID`: optional UUID of one organization
  with an explicitly approved noncommercial Native Analytics entitlement. It applies
  only in `internal` mode and never changes the frozen compatibility grant for other
  organizations. Set it in API/worker/MCP runtime configuration. Installation,
  organization, project and member gates still apply. Clearing it revokes new reads
  and work; Core propagates collection suspension through its existing revocation task.
  The collector retains its last confirmed policy while Core cannot synchronize.
- `ORBIT_INTERNAL_COMMERCE_WORKSPACE_ID`: optional UUID of one organization
  with an explicitly approved noncommercial Commerce entitlement in internal
  mode. Configure it for the API, worker and MCP gateway. Installation,
  organization, project and member gates still apply. Clear the variable
  and redeploy to withdraw the grant.
- `ORBIT_INSTALLATION_ID`: stable operator-provided binding; the default `orbit-internal`
  identity is deliberately invalid for signed licensed evidence.
- `ORBIT_LICENSE_PUBLIC_KEYS`: JSON object from key ID to Ed25519 public PEM. Store no
  private signing key in Orbit. Rotation can publish overlapping trusted public keys;
  removal makes evidence using the removed key unavailable.
- New `ORBIT_CRM`, `ORBIT_SALES`, `ORBIT_INVENTORY`, `ORBIT_LOGISTICS`, `ORBIT_CONTRACTS`,
  `ORBIT_HR`, `ORBIT_ASSETS`, `ORBIT_QUALITY`, `ORBIT_COLLABORATION` switches are optional.
  When omitted they inherit the former installation switch for backwards compatibility;
  explicit true/false selects independent availability. Existing customer-portal switch
  retains its existing default. These switches do not grant rights or activate projects.

An organization owner can inspect/import verified evidence and manage activation via
Settings → Organization → Modules and licenses. Signed claims use version 1, organization
and installation binding, monotonic revision, SaaS/self_hosted source, issued/offline times,
explicit module grants, features, supported limits, model and trigger scopes. The exact
strict schema lives in `platform/entitlements/evidence.ts`; unknown limit names are rejected.
Issuers expand commercial bundles to explicit grants. Orbit contains no signing/billing
provider and this task creates no production license or commercial package.
