# AP04-UX.09.F3 — Upgrade rehearsal

The rehearsal used PostgreSQL 17 in the dedicated AP04-UX test service.
Two temporary databases were created, initialized and destroyed inside
that service. The baseline image of the repository came from
`c78969b474df839c78250dce86e33e4c1fb0ff2e`. The candidate was `52fb4182`.
There was no change to migration SQL during .F2.

| Verification | Result |
| --- | --- |
| Upgrade of a real baseline | The baseline contained 240 migrations. All five AP04-UX migrations applied using the normal deploy and grant script. |
| Historical data | Selected original columns in ten business areas were compared by complete JSON equality, with the five migrations' additive fields excluded. This covered accounts, legacy methods and assignment, tariff revisions, shipment method and price snapshots, open offers, partially shipped orders and deliveries, posted invoices, corrections and Commerce mappings. Archived PDF bytes, the original amounts and their digest matched. |
| Backfill and constraints | Legacy methods with manual carrier accounts became external shipping, and pickup remained pickup. The original account links and cost amounts were preserved. Synthetic fixtures were inserted under the normal relational constraints and immutable record trigger. |
| Tenant and role boundary | The role without a project scope saw zero shipping methods. With its project scope it saw only its methods, Commerce mapping and correction. A different project's shipping method remained inaccessible. |
| Idempotence | Repeating deployment preserved the original records and produced the identical migration ledger. |
| Fresh installation | A second clean installation had exactly the same 245 migration names and checksums as the upgraded database. |

The migration review covers database compatibility with the evolved schema.
The previous application build still requires a separate compatibility
rehearsal against retained data after new writes. The records used synthetic
data only. Local output is saved in `.runtime/ap04-ux/ap09f3-upgrade.log`
with its isolated runner. Both rehearsal databases were dropped after the
checks completed.
