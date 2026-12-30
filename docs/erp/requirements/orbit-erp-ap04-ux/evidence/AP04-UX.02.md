# AP04-UX.02 — Independent shipping methods

The implementation follows AP04-UX.01 on main baseline `4064729d`.
The original AP04-UX.01 worktree was left in place. The tracked diff and
new schema test from the accepted result were carried into `221bef62`.

## Contract and migration

The method records a manual, external, API or pickup mode independently
of its optional account. A manual or external carrier can be selected
directly. A technical method resolves its account, carrier and adapter
capabilities in the project. Existing provider execution restrictions
still apply. A dispatch warehouse, when selected, is checked against the
stock bindings of the committed delivery lines. The sender profile
continues to provide the confirmed dispatch country to Sales.

`202612300010_shipping_method_fulfilment` adds optional catalog fields,
backfills the mode of retained methods and replaces the account/product
constraint. Existing method IDs, sender records, accounts and shipping
snapshots retain their historical values. The DB checks remain scoped
and the application role gains update rights to the new catalog columns.
The legacy shape of the device v1 response is preserved. The application
accepts legacy input without an explicit dispatch mode.

After a project has used a method without an account, rollback requires
a build that can read and operate the new shape. Keep the updated schema
and snapshots. Pause new writes during rollback and preserve the reader
and shipment state machine. Historical print and booked records retain
their original source. AP04-UX.09 covers the combined restore rehearsal.

## Verification

The local test fixture used a dedicated PostgreSQL database and Redis
logical database on the shared AP04.12 test services under the host
Docker lock. Fixture writes used synthetic data and test execution mode.

- PostgreSQL migration, role grants and isolation checks passed for the
  fresh worktree database. Affected API, Sales, tariff, Commerce and RLS
  suites had 71 passing tests and one new fixture error. The fixture
  initially supplied a sender where the managed shipment request derives
  it from the method. The corrected test passed from catalog creation
  through idempotent preparation and native handover without an account
  or a product code.
- ERP browser tests passed in Chromium and WebKit, two per engine.
  They exercised method creation, account connection scoping, shipping
  state, saved snapshots and the existing scoped axe checks. The browser
  check also saved a method with no account or product.
- Workspace and Web TypeScript, repository lint, ODS inventory and the
  optimized Web build passed. The six baseline inventory findings
  remained in unchanged files. The generated general OpenAPI contract
  was updated. Commerce v1 and Desktop v1 remain byte-identical.
