# AP08-WF.05 Order review and release

Sales reviews standard warehouse-order drafts when saved. Draft checks leave
the order unreleased. Operators can submit a draft to automated review or
explicitly release it through Sales. Authorized imports enter the exception
queue immediately and remain visible when a native draft cannot be created.
The Sales order workspace shows current reasons, recheck, and permitted
manual release. Dispatch continues to read the native shipping readiness of
released orders.

## Rules and evidence

ERP Administration → Order Review uses the Sales settings permission.
Project, source type, shop or marketplace, and source-specific rules apply
in that order. Omitted values inherit. Conflicting settings at an equal
level require review unless a more specific value resolves the conflict.
Pausing a matching rule suppresses automatic release for that source.
A new project is in review mode. Automatic release must be published
explicitly. Saved rule contents and decision receipts are versioned.

- Map payment methods explicitly to prepaid, invoice, or cash on delivery.
  Prepaid and online payments require trusted current evidence matching
  currency and gross amount. An authorized Commerce adapter supplies the
  evidence separately from order content. Invoice and cash on delivery
  can proceed under the rule without a preceding receipt.
- Native Orbit prepayment releases into the existing advance-request process.
  Finance coverage still gates the shipping readiness. Rechecks use the
  owning Sales and Finance services.
- Import positions, prices, discount approvals, tax, shipping charges, and
  claimed totals are checked against the applicable Sales and Inventory
  facts. Missing independently verifiable tax or totals requires review.
  Existing native product, partner and regulatory checks apply to both
  release actions. A commercial deviation needs the existing approvals as
  applicable and a reason if reviewed manually.
- Full coverage is the default automatic stock policy. A rule can permit
  commercial release with backlog. Available stock is reserved by the same
  native planner and writer. Partial shipment permission is a separate
  setting and defaults to off. Positive receipts use the existing backlog
  allocator for already released orders.
- Customer release holds require Sales settings access. An operator with
  Sales write access can set or clear a release hold on a draft. The
  operation requires a reason. Active holds and the ownership of submitted
  review cases are enforced even if the workflow UI and scheduler are off.

Owner-only rule simulation can use a saved draft in the same project or a
scenario with synthetic data. Draft evaluation uses current authorized
evidence. Simulation runs in a read-only transaction. It creates no job,
decision, order, reservation, payment or delivery.

## Interfaces and processing

Under `/api/projects/{projectId}/finance/sales`:

- `/order-review-rules` lists and saves rule versions. `/test` simulates
  candidate values. The `/{id}/publish` and `/{id}/pause` actions check
  the revision supplied by the administrator.
- `/order-reviews` lists current items and provides detail at `/{id}`.
  `/submit` checks the native draft version. `/{id}/recheck` and
  `/{id}/release` check the review version and use current source and rule
  authority and current native Sales checks.
- `/order-review-holds/{kind}/{id}` reads and writes a scoped customer or
  draft hold. Writes check the current version and are audited.

The internal Commerce source contribution authenticates the project, account,
shop, channel, inventory authority and current mappings. The intake stores only
the normalized case data needed by authorized Sales operators. An exact replay
returns the same case, and changed content under the same external revision
conflicts. An authenticated newer sequence can replace an unreleased import.
Released orders use the existing amendment flow. The source contribution can
supply an approved mapping for the same unresolved revision when an operator
rechecks it. Previously accepted Commerce receipts are also recognized with
the flag off, so pausing the workflow cannot start a second native release.
The first release uses a synthetic adapter for verification.

Review jobs use the existing Sales job runtime. Execution rechecks the affected
project, current actor, source, order version and rules. Release, reservations,
the review result and its audit commit in the same project transaction.
Verified evidence updates and matching eligible receipts can wake a waiting
review. A check or retry never repeats a committed native release.

## Rollout and recovery

The additive migration adds project-scoped rules, work items, decision evidence
and holds. It does not backfill or automatically process historical orders.
Rehearse the upgrade with `bash scripts/check-ap04-warehouse-upgrade.sh ap08-wf05`.
Before a production pilot, verify database recovery and review the exact schema
and deployment candidate. `ORBIT_SALES_ORDER_REVIEW` defaults to `false`.
Production enablement and the first real Commerce adapter each require their
own approval. Start with review mode for explicitly selected sources. Monitor
aging cases, payment and mapping blockers, conflicting policies, stale jobs
and the consistency of release and reservation receipts.

Pause a rule to stop automatic releases for its sources while leaving
exception review accessible. Disabling the feature flag pauses the review
runtime and UI, retaining records, submitted cases and holds. Existing
stock and commercial corrections use native Sales and Inventory actions.


## Local evidence

The PostgreSQL rehearsal tests the additive migration against historical
orders, shipments, and stock, RLS in the application role, source uniqueness,
and immutable decision and rule content. The access matrix adds twelve
operations with the existing route outcomes retained. The local production
build and 47 integration tests passed. The cases cover simulation, precedence
and pause, holds and native release, the Finance advance lifecycle,
authorized Commerce replay, and receipt-triggered stock allocation. Chromium
and WebKit both passed the mobile exception workflow against the production
build, from simulation and activation through hold, recheck, manual release,
and native dispatch readiness. The existing module registry check for `DeletedProjectObject`
fails on the base revision. All four new tables have a Sales owner.
