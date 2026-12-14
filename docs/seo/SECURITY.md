# SEO AP01 security review

The trust boundaries are project routes, OAuth tools, a shared workspace budget,
a vault secret and an external metered transport. The project role and module are
checked inside domain operations and again in a background job before spend.
Only organization owners write the organization budget. Website-dependent
writes use composite tenant keys. RLS allows a project to use the organization's
counter and its own project and site counters. Counter queries for other
projects and other organizations return no rows under the restricted role.

Paid requests bind the normalized source, current credential version, website
and pricing version. Native confirmation and Orbit ActionRequests use the same
quote and worker path. The provider receives only explicit research inputs over
a fixed HTTPS host. The adapter rejects unsafe URLs before outbound
transmission, limits request and response size, ignores redirects, sanitizes
provider failures and never publishes credentials in UI, logs or tools. Outbox
payloads identify work by ID. Provider text is data, rendered as text and
excluded from model instructions. No raw paid responses are exposed over MCP.
CSV export escapes spreadsheet formula prefixes.

Stored research analysis applies the existing website, entitlement and
retention checks before processing. Candidate references bind the selected
observation to the project, website, market and saved run. A batch proposal
stores references and the owner inbox resolves the exact terms on demand.
Approval revalidates the references before writing the keyword strategy.
The MCP result and status paths expose derived analysis and local receipts.

Unknown spend is retained as a budget hold. A lost lease or network ambiguity
never resends the paid request automatically. The cross-project lock covers
reservation, limit updates and settlement. Disabling SEO or removing the
connection stops further admissions. Previously transmitted requests can still
finish settlement.

Evidence includes mocked vendor transport, ORM tenant checks under the
restricted role, two organizations with multiple websites, two concurrent
projects contending for one organization budget, cross-site input rejection,
MCP consent and stale approval tests, and GSC retention checks. See
[acceptance](evidence/SEO_AP01.md).

Before exposing visibility even as a score, Orbit checks the actual current
Google property access outside the project transaction and revalidates the
binding and credential inside it. A revoked or unavailable property leaves the
visibility factor empty. The proof is internal and short-lived.

## AP02

Scheduled sends bind the current actor, connection, pricing version, terms,
website and project. Optional competitor context is derived from active
records in the same site and market. A rank hit must match the own URL path
scope. All external paid requests share AP01 admission. New tables use
forced project RLS and compound tenant relations. Rank observations are
append-only under the app role and expire through retention.

The inventory reuses the audit transport and its crawl restrictions.
Saved Google visibility and content observations require current access
verification. Raw provider payloads remain inside the regular product
surface. Assistant and MCP projections constrain bounds and instructions,
and grouping applications preserve existing assignments.

## AP03 strategy and handoffs

The application's database role is subject to forced project RLS for all eight
AP03 tables. The migration adds composite tenant foreign keys and restricted
grants. Revision, measure event and report writes are append-only under that
role. User-supplied member, website, keyword, cluster and task references are
checked inside the active project. Direct URLs are constrained to the selected
website's origin and path scope.

Stored Search Console evidence is returned after a current provider property
and credential check. Organic goal data requires the configured analytics
connection and imported organic attribution. Historical assessments apply
those checks again to the saved source identity. Query-derived readings also
respect the current keyword retention window. Reports visible to project
members contain shared SEO facts plus coverage and source status. They
exclude the approving owner's restricted Search Console totals.

CMS handoff pins the brief version and exact target in an owner-reviewed
ActionRequest. The queued CMS worker receives a draft-only tool allowlist.
The Work handoff pins the selected measure and reuses an existing Work task
already attached to its recommendation. Expiry, stale versions and loss
of authority stop deferred execution.

## AP04 protected admission and evidence

The project and organization role gates apply before a provider quote is
formed and again before transmission. The typed adapter selects an
allowlisted endpoint and prevents redirects. Content, URL strings, external
labels and markup are evidence and have no tool authority. URL scope, prompt
identity, approved terms and price version are validated from the project
record. Paid workflow data appears in an exact, owner-reviewed ActionRequest.

Database RLS, composite foreign keys, bounded queries and least-privilege
grants apply to prompt, research and strategy reads. Native cost detail
requires management rights. Agent/MCP summaries suppress raw vendor output,
offer derived evidence and keep URLs within their permitted source scope.
Historic advanced assessments respect current tier and retention rules.
Research rows preserve receipt and conservative reconciliation state while
expired provider content is cleared independently.
