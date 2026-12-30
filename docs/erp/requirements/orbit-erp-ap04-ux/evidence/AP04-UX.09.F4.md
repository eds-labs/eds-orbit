# AP04-UX.09.F4 — Compatible rollback

The rollback artifact is the prior AP04-UX candidate
`bd35397bde94e61bc193738f21638aeadaeb2ee6`. It includes the expanded schema
readers, mixed freight agreement reader, invoice allocation, correction and
XRechnung paths. Keep the 245-migration schema, document archives and
accounting records during application rollback.

## Tested rollback and recovery

- With `ORBIT_SALES_FREIGHT_CHANGES_PAUSED=true`, the current API rejects new
  freight previews and applicable offer or released-order freight writes.
  The shell hides the new controls. Historical agreement reads and exact
  committed amendment retries retain their existing contract.
- In the PostgreSQL test, setting the flag blocked the native preview and
  save with `SALES_SHIPPING_CHANGES_PAUSED`. The persisted agreement remained
  identical. Clearing the flag restored read-only native preview.
- The current release issued, corrected and archived a domestic mixed-rate
  freight invoice. The detached prior API, with the same isolated PostgreSQL
  database and synthetic authenticated session, returned identical SHA-256
  hashes for the issued PDF, both UBL XML files and the native correction
  context. The two XML documents passed KoSIT.
- The prior runtime passed 19 tests on the migrated database across native
  Sales revision, shipment workflow and Commerce import suites. These tests
  exercise its own transaction and compatibility paths with synthetic cases.
  The byte comparison above independently exercised data saved by the new
  runtime. AP04-UX.09.F3 records the pre-change snapshots and archived bytes.

For operational rollback, pause the relevant HTTP mutations, Commerce
ingestion and workflow workers and drain their transactions before switching
artifacts. The Sales flag is an application control for the freight editing
surfaces. Keep maintenance controls in place across an artifact switch.
Restore the previous runtime with the expanded schema and smoke-test scoped
document and operational reads before restarting writes. Deploy a forward fix
on the same schema with the flag set, repeat the native reads and write
checks, then clear the flag and restart affected consumers in stages.
