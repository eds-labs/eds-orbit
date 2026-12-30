# Packtisch pilot setup and acceptance

Use a dedicated Coolify staging resource with the root Compose definition and `infra/compose.packtisch-staging.yml`. Obtain approval for the host, resources, hostname, access policy, migration and internal workspace before activation. Use a fresh project name, PostgreSQL and Redis stores, unique server secrets, an HTTPS origin trusted on both clients and no production data or carrier accounts. Apply the existing migrations using the normal migrator. Expose only Web through the approved HTTPS proxy. The pilot overlay keeps API and worker on the internal networks, disables external writes and keeps AP PACK 04 multi-parcel flow off.

Set the approved origin and source version. Start without the Packtisch workspace grant if the workspace must first be provisioned. Create the synthetic business workspace and add its ID in `ORBIT_PACKTISCH_TEST_WORKSPACE_ID` in the staging resource only. Create MFA pilot accounts for both stations and a supervisor. Prepare an unrelated test project for authorization checks. Reuse Sales operations and shipping-readiness fixture actions to create a warehouse, normal untracked article, confirmed picks and manual PDF shipping method. Configure station grants and separate devices from the Packtisch administration area. Configure the WF.08 document routes to match the approved named virtual OS queues. Use synthetic A4 and label documents. Verify readiness, MFA, worker health, and absence of external provider access.

On the workstation, enter the HTTPS address and check compatibility. Sign in through the browser with MFA, select the business project and workstation, and paste the full short-lived activation code from the administrator. Configure and test scanner, scale and printers. Manual input and simulated hardware are labeled as such. Check the configured printer media before ERP output.

## Record one result per installed installer

| Gate | Required evidence |
| --- | --- |
| Identity and install | Exact source SHA, manifest, installer hash, signing status, clean install on supported OS, installed app information and no development runtime. Confirm Beta and Development coexist. Confirm manual upgrade and uninstall with retained data. |
| Connection and access | Valid HTTPS, invalid certificate, inaccessible host, wrong API version, browser MFA, correct project/station and rejected foreign project, expired invitation, revoked session/device and missing license. |
| Work and restart | Claim a confirmed test order by barcode and one by manual selection. Record confirmed quantities and weight, stop and restart, and compare the resumed draft with ERP. Pause and recover through the supervisor flow where required. |
| Printing | Virtual A4 and label queues, media/receipt and real WF.08 records for supported legacy documents. Record an ambiguous result and show that the same attempt is reconciled without a duplicate OS job. |
| Boundaries | No real shipment, customer contact or stock change outside the synthetic project. Record AP PACK 03 trace UI, GS1 and AP PACK 04 reviewed label/hand-off as separate acceptance work. |

Pause routing before teardown or rollback. Retain the protected Sales guard and native attempts until operators finish reconciliation. Revoke test devices and pilot grants, retain the approved acceptance record, and stop only the isolated staging resource. A local fallback needs the shared Docker lock, separate resources, and a valid HTTPS address. Do not reuse a concurrently running ERP stack without its owner's approval.
