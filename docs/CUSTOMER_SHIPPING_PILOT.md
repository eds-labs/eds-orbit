# Customer shipping pilot (EOP #37)

This local technical pilot connects the existing Finance sales/inventory
contract (#22), shipments (#31), an origin-linked return (#23) and external
customer access (#25). Mario explicitly deferred **all of #28**: no shop
connector, webhook, product mapping, stock synchronization or new e-commerce
REST API is implemented. The synthetic duplicate message lives only in the
acceptance fixture and invokes the existing sales services twice.

## Shipping and returns

**Finance → Shipping and returns** prepares a parcel for a delivery, records
sender/recipient, dimensions, weight and service, and exposes label booking,
reconciliation and tracking. The native form packs all positions of a delivery;
the internal service also accepts explicit partial positions and prevents the
sum of packages from exceeding that delivery. Each partial delivery has its own
package, reference and tracking number. Once created, booking input is immutable.

`ShippingCarrier` requires reference lookup and idempotent booking. The booking
intent and a bounded lease commit before network IO. A retry always looks up the
same reference first. Unknown or failed lookup leaves `uncertain`; it does not
book. A concurrent or delayed attempt uses the same provider key. The carrier
result, encrypted Platform File and shipment pointer commit atomically. This
pilot requires `FILES_BACKEND=database`; enabling S3 labels requires an additional
durable finalization protocol. No production carrier is registered. The durable
fixture adapter works only in `EXECUTION_MODE=test` and never contacts a provider.

Tracking has a unique event key, monotonic status and timestamp checks. Only a
new forward transition creates a customer-visible event/notification. Polling
again, repeated event IDs, equivalent statuses and late transit messages create
no second notification or status regression. Notifications in this pilot appear
in the customer portal; no mail, SMS or other external message is sent.

A return refers to the original package and its delivery/order. It creates a
separate reverse-addressed shipment and separate label cost. The pilot allows
one whole-package return. Confirming physical receipt returns that package's
quantities to inventory once, through normal stock movements. It does not issue
a refund, credit, paid repair or invoice. Internal return reasons never appear
in the external projection; only the separately entered customer message does.
Full repairs, quote rejection/costing, replacement parts, labor billing and
market-specific warranty decisions remain outside the selected return path.

## Customer access

**Finance → Customer access** is for project owners with Finance write access.
Invitations use existing CRM contacts/companies. Only a digest of the one-time
invitation token is stored. The token is shown once, expires within 30 days
(the UI uses seven), and is bound at redemption to a signed-in account with the
invited email address. The owner distributes the invitation directly; Orbit
sends no invitation mail in this pilot. A customer may create an account from
the invitation page or use an existing one. Neither flow grants workspace,
project or internal Finance membership.

The standalone route `/customer/:projectId` shows only explicitly granted
objects: one released document version, one offer version (optionally with
acceptance permission), a shipment's tracking or a return's public message.
It exposes no generic object search, internal diagnoses, costs, unrestricted
uploads, other companies, newer file versions or internal file identifiers.
The owner must own a document before releasing it externally. Source withdrawal,
restricted source readership, object revocation and customer revocation are
checked on every request. Downloads are authenticated streams, not bearer links;
a second rights check after storage IO covers revocation during a slow read.
All customer responses use `private, no-store`. Forwarding a URL confers no access.

The open page refreshes every three seconds while visible, refreshes on focus,
and clears its records while hidden or after an access/read error. An old session
cannot read a revoked object; revoking one object leaves other grants intact.
Already downloaded bytes cannot be recalled. Revoked grant records remain
immutable evidence; a new invitation is required to establish a fresh grant for
that same customer/object pair.

Offers preserve their exact version and decision actor/time using the existing
sales service. Old versions cannot be accepted; a repeated acceptance of the
current version returns the same decision.

## Configuration and API

`ORBIT_CUSTOMER_PORTAL` defaults to `false`. Both the installation's Finance flag
and the project's Finance activation are also required. Module-role restrictions
still apply to internal operators. No new MCP, agent capability or machine API
scope is exposed.

Authenticated internal endpoints under `/api/projects/:projectId/finance`:

- `GET/POST /shipping`: inspect/prepare delivery-position packages. POST input is
  `shipmentInput` in `packages/schemas/src/customer-shipping.ts`.
- `POST /shipping/:id/book`, `POST /shipping/:id/tracking`,
  `GET /shipping/:id/label`: reconcile/book, synchronize and download.
- `POST /shipping/:id/returns`: `externalKey`, internal `reason`, separately
  reviewed `customerMessage`. `POST /returns/:id/receive` records actual receipt.
- Owner-only `/customer-access`: list grants/contacts; POST `/invitations`
  (`contactId`, `expiresAt`), POST `/grants` (`memberId`, `kind`, `objectId`,
  `canDecide`), and POST `/members/:id/revoke` or `/grants/:id/revoke`.

External session endpoints under `/api/customer-portal/:projectId`:

- Public POST `/register` with `token`, matching `email`, `name`, `password`:
  validates an active invitation before account creation, redeems it and signs in.
  It cannot add internal memberships; generic sign-up remains disabled.
- POST `/redeem` with `token` for existing signed-in accounts; rate limited and single use.
- GET `/`, GET `/objects/:grantId`, GET `/objects/:grantId/file`.
- POST `/objects/:grantId/accept` with a current offer and decision grant.

## Reproduction and rollout

Use Node from `.nvmrc` and installed pnpm dependencies. Run
`node scripts/test-db-for-worktree.ts`, loading the local test configuration as
in README. This creates only the worktree's isolated database. The integration
suite is `apps/api/tests/customer-shipping.integration.test.ts`.

For browser acceptance, start `scripts/eop37-browser-fixture.ts` with the local
configuration loaded before imports. It overrides the application/database URLs
with the isolated test database, starts API port 4371, writes synthetic account
credentials to ignored `.runtime/eop37-browser.json`, and registers the durable
fake carrier. Start Next on port 4370 with
`ORBIT_API_ORIGIN=http://127.0.0.1:4371`, then run:

```sh
PLAYWRIGHT_BASE_URL=http://localhost:4370 E2E_CUSTOMER_SHIPPING=1 pnpm exec playwright test apps/web/tests/customer-shipping.spec.ts
```

Migration `202611300003_customer_shipping` is additive with composite project
FKs, FORCE RLS, immutable bindings and append-only tracking. The local checkpoint
was subsequently deployed with Mario's authorization; see the rollout record below.
Future production deployments retain the requirements for authorization,
approved schema hash/grants, the portal flag decision and actual carrier
acceptance. Roll back application code/portal activation while retaining booking
references, label files and history. Never reset an uncertain booking to a new
reference. Retention and production provider terms are a rollout decision.

The subsequent authorized production rollout is tracked in [EOP #37 deployment](deployment/EOP_37.md).
