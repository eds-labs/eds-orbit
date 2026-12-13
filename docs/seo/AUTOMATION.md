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
