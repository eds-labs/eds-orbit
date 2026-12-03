# AP02 local browser fixture

Use Node `24.18.0`, installed repository dependencies, the generated Prisma client and an isolated PostgreSQL database with the branch migrations and app grants applied. The validation run used `orbit_ap02` on loopback port `55442` with local Redis. The fixture also accepts a non-shared worktree test database on the repository's standard loopback PostgreSQL port.

The runtime env file belongs in `.runtime/ap02/local.env`. Use the same isolated database for the app and auth roles and their `TEST_` counterparts. Set `EXECUTION_MODE=test` and configure only local Redis. Keep this file, the mode-0600 synthetic sign-in seed and the local Files key untracked. The fixture reuses a seed whose project still exists and prints no credentials.

Start the API from the repository root in one terminal.

```sh
node --env-file=.runtime/ap02/local.env --import tsx scripts/ap02-browser-fixture.ts seed
node --env-file=.runtime/ap02/local.env --import tsx scripts/ap02-browser-fixture.ts serve
```

Start Next.js in a second terminal from the repository root.

```sh
cd apps/web
ORBIT_API_ORIGIN=http://127.0.0.1:4321 node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 4320
```

The runtime enables CRM, Sales, Inventory, Finance, Purchasing, Logistics, Contracts, Support, Work and Collaboration in one synthetic project. For Logistics fixtures it uses encrypted database Files with the supplied local fixture key or a generated mode-0600 key at `.runtime/ap02/browser-files-key`. It injects a Purchasing grant only for the synthetic fixture workspace in the running process. This grant supplies no licensing evidence for a deployed environment. The API listens only on `127.0.0.1:4321`. The web address used by the browser is `http://localhost:4320`.

The retained AP02 sandbox can be restarted with `docker start orbit-ap02-postgres orbit-ap02-redis`. The repositories' usual worktree test database setup is also supported by the fixture when the database meets the isolated worktree guard.

Run the browser checks from the repository root. Keep one worker because the scenarios temporarily change and restore module states for the shared synthetic project.

```sh
E2E_AP02=1 E2E_PAYMENT_CONDITIONS=1 E2E_SUPPLIER_IMPORT=1 \
  E2E_SUPPLIER_STOCK=1 E2E_SUPPLIER_FEEDS=1 \
  E2E_SEED=.runtime/ap02/browser-user.json PLAYWRIGHT_BASE_URL=http://localhost:4320 \
  pnpm exec playwright test apps/web/tests/ap02-*.spec.ts \
  apps/web/tests/finance-payment-conditions.spec.ts apps/web/tests/supplier-*.spec.ts \
  --workers=1 --output .runtime/ap02/playwright-evidence
```

The seed supplies one dual-role partner, a CRM company link, 12 offers, one order, one delivery and one issued invoice backed by the repository's synthetic PDF. It adds native Finance documents with allocations, credit and correction in two currencies, a separate 2024 USD invoice reversed in the fixture's current booking period, and synthetic Logistics rows for eleven outbound shipments, one inbound parcel and one received return. Two encrypted local label fixtures support the native booked-state constraint. The fixture adds eleven reader-visible contracts, one restricted contract and two source revisions. It also creates two tickets under one synthetic Support contact, with an explicit partner link for just one ticket. It also creates the purchase-enabled `AP02-SOURCE-ARTICLE` article with code `04006381333931`. AP02.8 closeout fixtures add an issued native purchase order, two dated net prices on a separate supplier source, two project tasks, one private task and two occurrences of an organizer-owned session series. The first task and first session are explicitly associated with the canonical partner. Chromium captures screenshots after sign-in in the configured output directory. Stop the two local processes after verification. Re-running the browser checks can add synthetic CRM address rows in the local fixture project.

To run all ten AP02.8 CRM and partner-history scenarios, keep one Chromium worker because the scenarios temporarily change module states on their shared synthetic project and then restore them.

```sh
E2E_AP02=1 E2E_SEED=.runtime/ap02/browser-user.json \
  PLAYWRIGHT_BASE_URL=http://localhost:4320 pnpm exec playwright test \
  apps/web/tests/ap02-crm-partners.spec.ts 'ap02-partner-.*\.spec\.ts' \
  --workers=1 --output .runtime/ap02/ap028-closeout/browser-final
```

## Native profile, Sales defaults and source acceptance

Apply the 108-migration candidate and run the 11 combined scenarios against the same local fixture.

```sh
E2E_AP02=1 E2E_PAYMENT_CONDITIONS=1 E2E_SEED=.runtime/ap02/browser-user.json \
  PLAYWRIGHT_BASE_URL=http://localhost:4320 pnpm exec playwright test \
  apps/web/tests/ap02-article-sourcing.spec.ts apps/web/tests/ap02-crm-partner-fields.spec.ts \
  apps/web/tests/ap02-crm-partners.spec.ts apps/web/tests/ap02-sales-customers.spec.ts \
  apps/web/tests/ap02-sales-customer-conditions.spec.ts apps/web/tests/ap02-supplier-profile.spec.ts \
  apps/web/tests/ap02-purchase-order-drafts.spec.ts apps/web/tests/ap02-purchase-order-overview.spec.ts \
  apps/web/tests/finance-payment-conditions.spec.ts \
  --workers=1 --output .runtime/ap02/native-closeout/browser-final
```

## Purchase tiers and article comparison

Apply the 109-migration candidate. Run the five AP02.5 and procurement regression scenarios from the repository root with the seeded fixture.

```sh
E2E_AP02=1 E2E_SEED=.runtime/ap02/browser-user.json PLAYWRIGHT_BASE_URL=http://localhost:4320 \
  pnpm exec playwright test apps/web/tests/ap02-supplier-price-tiers.spec.ts \
  apps/web/tests/ap02-purchase-price-comparison.spec.ts apps/web/tests/ap02-purchase-order-drafts.spec.ts \
  apps/web/tests/ap02-article-sourcing.spec.ts apps/web/tests/ap02-purchase-order-overview.spec.ts \
  --workers=1 --output .runtime/ap02/tier-pricing/browser-final
```

## Supplier packaging, price lists and volume rebates

Use the 112-migration candidate and the same isolated seed. Run the six packaging, publication and pricing regression scenarios from the repository root.

```sh
E2E_AP02=1 E2E_SEED=.runtime/ap02/browser-user.json PLAYWRIGHT_BASE_URL=http://localhost:4320 \
  pnpm exec playwright test apps/web/tests/ap02-supplier-packaging.spec.ts \
  apps/web/tests/ap02-supplier-price-lists.spec.ts apps/web/tests/ap02-supplier-price-tiers.spec.ts \
  apps/web/tests/ap02-purchase-order-drafts.spec.ts apps/web/tests/ap02-purchase-price-comparison.spec.ts \
  apps/web/tests/ap02-article-sourcing.spec.ts \
  --workers=1 --output .runtime/ap02/packaging-lists/browser-final
```

## Dropshipping source eligibility

Apply the 113-migration candidate and use the same isolated seed. Run the six scenarios together from the repository root. The fixture uses synthetic suppliers, source prices, and destination policies.

```sh
E2E_AP02=1 E2E_SEED=.runtime/ap02/browser-user.json PLAYWRIGHT_BASE_URL=http://localhost:4320 \
  pnpm exec playwright test apps/web/tests/ap02-source-dropshipping.spec.ts \
  apps/web/tests/ap02-dropshipping-comparison.spec.ts apps/web/tests/ap02-article-sourcing.spec.ts \
  apps/web/tests/ap02-purchase-price-comparison.spec.ts apps/web/tests/ap02-supplier-profile.spec.ts \
  apps/web/tests/ap02-supplier-packaging.spec.ts --workers=1 --output .runtime/ap02/dropshipping/browser
```

## Direct supplier fulfillment

Use a fresh synthetic browser project so existing history and page counts stay stable. With the 114-migration candidate, run the following from the repository root. Start the existing Next dev command in another terminal.

```sh
mkdir -p .runtime/ap02/direct-fulfillment
AP02_BROWSER_SEED_FILE=.runtime/ap02/direct-fulfillment/browser-user.json \
  node --env-file=.runtime/ap02/local.env --import tsx scripts/ap02-browser-fixture.ts seed
AP02_BROWSER_SEED_FILE=.runtime/ap02/direct-fulfillment/browser-user.json \
  node --env-file=.runtime/ap02/local.env --import tsx scripts/ap02-browser-fixture.ts serve
```

```sh
E2E_AP02=1 E2E_AP02_DIRECT=1 E2E_SEED=.runtime/ap02/direct-fulfillment/browser-user.json \
  PLAYWRIGHT_BASE_URL=http://localhost:4320 pnpm exec playwright test \
  apps/web/tests/ap02-direct-fulfillment.spec.ts apps/web/tests/ap02-dropshipping-comparison.spec.ts \
  apps/web/tests/ap02-partner-logistics-history.spec.ts apps/web/tests/ap02-purchase-order-receipts.spec.ts \
  apps/web/tests/ap02-sales-customer-conditions.spec.ts apps/web/tests/ap02-source-dropshipping.spec.ts \
  --workers=1 --output .runtime/ap02/direct-fulfillment/browser-final
```
