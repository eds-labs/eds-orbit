# SEO keyword automation

Explicit native confirmation or an approved Orbit action creates a research row
and enqueues `seo_keyword_research` through the same transaction and outbox.
The worker rechecks the project's active module, entitlement and actor, then
validates the input and current project connection against the quote.
Reservations are taken for all applicable levels in one transaction. The
organization advisory lock serializes admission across projects while each
worker uses its own project transaction. A project may have up to eight
pending runs and ten paid admissions per minute. Standard route throttles
protect the synchronous paths.

The provider transport starts after the running state and cost hold commit.
The API coalesces identical requests for the same website, credential version,
market, capability and pricing version. Recent confirmed results can be reused
for 24 hours. An explicit idempotency key remains bound to its original run
throughout ledger retention. Dispatch, connection and quote errors before
transmission avoid charging. When the adapter confirms a cost, settlement
replaces the reservation with the reported actual cost. Ambiguous network
outcomes and lost leases retain the reservation and suppress automatic paid
retries. Technical retries before transmission can proceed only after repeating
the authorization and cost checks.

The worker never uses a paid provider in test execution mode. Local acceptance
runs the job against a synthetic provider transport with no vendor credentials.
Keyword retention runs using the existing worker's periodic task registry and
continues when SEO is disabled. See [retention](DATA_MODEL.md).

Queued approvals expire after 30 minutes. The worker's periodic reconciliation
also retires stale queued rows after infrastructure failures and retains any
stale running reservation as uncertain. DataForSEO exposes no provider-side
spend ceiling for the selected endpoints. The published prices and request
bounds define the approved estimate. An above-estimate receipt is booked at
actual cost, triggers an alert and blocks subsequent requests using the
affected project's connection and price version.

## AP02 paid scheduling

An explicit SEO owner decision enables recurring rank measurements for exact
terms and a per-call ceiling. The scheduler uses one durable slot per
configuration revision and scheduled time. It skips missed intervals
without catch-up spending, checks the saved owner's current access, and
revalidates the connection and quote before queuing. The worker repeats
these checks immediately before using the shared AP01 reservation and rate
slot. A changed source, credential, quote or revoked approval fails closed.
Disabling a track invalidates pending standing executions. Single paid
research runs can still be separately approved. Budget failures remain
visible through the AP01 ledger and notifications.

Only comparable observations can trigger ranking notifications. Known moves
of at least three positions and sufficiently covered entries or exits
publish deduplicated notices. Incomplete coverage stays unknown.

Confirmed receipts and actual costs commit before local projections such as
rank history and competitor suggestions. A projection outage retains a
pending marker. The periodic worker reprojects the saved receipt without
another vendor request. Failed local attempts cool down for five minutes so
other pending results can be processed. Optional notice delivery cannot reset confirmed
settlement or a decision to block a run. Paid amounts are visible to SEO
managers in native research and MCP.

## AP03 schedules and configured agents

The project owner can enable a schedule per website and report type. Daily
and weekly summaries default to 24 and 168 hours, and monthly strategy to 720
hours. The owner can specify a 1–2160 hour interval and a minimum signal
threshold. Reports are read-only analyses from retained research and project
evidence. The schedule itself authorizes zero provider spend and zero model spend.

The project scheduler queues one job for the latest due slot and skips a
backlog of obsolete slots. The worker revalidates the owner, active website,
license, pause state and schedule generation before reading evidence and
before committing. Disabling and re-enabling a schedule invalidates jobs
created by the earlier configuration.
The report key protects repeated delivery. Signal notifications are suppressible
and unchanged signals are deduplicated. Operations records and in-app
notifications report newly detected source-connection problems. Signal
families cover rank loss, opportunity, competition, technical findings,
content candidates and follow-up on implemented measures.

Follow-up can measure up to three eligible site-wide optimizations per slot
over seven days on each side of the implementation day. Page- and query-scoped
measures remain in the follow-up list until their exact retained windows can
be evaluated. The report and measurement record retain evidence and scope.

Configured Agents use the registered SEO reads and approval proposals.
A scheduled configured agent may suggest a landing-page refresh, propose
a brief, propose a Work task, or request a CMS draft. Model spend, tool
selection, user rights and limits are enforced by its existing configuration.
An exact owner approval precedes any CMS work order. The publishing decision
uses the existing CMS release process.

## AP04 jobs and reviews

Backlink and GEO requests use the AP01/AP02 paid research queue. Request
normalization, origin/website binding and connection and pricing versions
are checked before reservation and again at worker dispatch. The
organization budget lock serializes monthly spend and GEO sample admission
across sibling projects. A confirmed receipt settles actual spend. Missing
receipts retain the existing uncertainty hold. Connection and provider
payment failures are surfaced through Operations and in-app notices.

The Advanced insights automation reviews stored evidence using the AP03
scheduler and idempotent reports. Rank-loss schedules and advanced review
schedules remain separate. Existing Work, content and CMS approvals cover the
next step chosen by an owner.
