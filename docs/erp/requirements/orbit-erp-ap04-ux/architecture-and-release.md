# Shipping settings, freight agreements and release procedure

## Ownership and calculation

| Record | Responsibility |
| --- | --- |
| Shipping method | Defines the service and its fulfilment mode. It can select a carrier, source warehouse, sender profile, delivery estimate and transport constraints. Manual fulfilment and pickup can operate without an API account. |
| Carrier and account | Carrier identity and an optional operational relationship. An API method uses a matching active technical account and a supported product code. Connection details stay behind Logistics Settings access. |
| Shipping price profile | Project- and method-scoped customer or internal purpose, with optional channel assignment. Drafts are editable. Published revisions and the original evaluation context remain available. A future revision becomes effective at its validity boundary. |
| Sales shipping agreement | Records the method, pinned tariff revisions, quote inputs and price parts, currency, basis and tax evidence. An authorized manual price carries a reason. An imported agreement retains its external evidence, including zero freight. |
| Shipment costs | Internal transport estimate, actual transport fee and recorded packaging components, with origin, date, currency and basis. A missing actual cost remains unknown. Comparisons require compatible data. |

The tariff engine checks transport eligibility and required inputs before
pricing. Equal-priority matches within an exclusive rule group are a
conflict. A higher-priority base or threshold wins within its group.
Combinable parts have their own groups. The evaluator selects a base, applies
a matching free threshold to that base, adds surcharges, applies fixed
discounts and then percentage discounts. Percentage discounts share the
same remaining positive base, and the final total has a zero floor.
The simulation and binding paths use
the same tariff evaluation. Finance provides permitted currencies. The
customer agreement requires the document currency, with a missing-tariff
diagnostic when the tariff is unavailable in that currency. Operational
handover can still record an ISO currency from actual carrier evidence,
with the native minor-unit exponent. Reports compare amounts only on
matching currencies and comparable bases.

For confirmed ancillary freight, native Sales tax evidence determines the
supported groups. The net model weights groups by their discounted net
goods value. The gross model also weights each group by its tax factor to
preserve the agreed payable amount. Allocation uses currency minor units
and deterministic remainder ordering. If the underlying tax evidence or
round-trip amount cannot be supported, the document requires review. This
model's electronic invoicing rehearsal covers synthetic domestic German B2B
in EUR with 7% and 19% groups. Tax determination, jurisdiction and
exemption evidence remain the responsibility of the existing Sales and
Finance process.

The first delivery eligible for each tax group carries its native commercial
fraight position. Later invoices consume only unbilled native allocations.
Freight has no inventory reservation. Exact retries replay their receipts,
and competing issue requests are serialized on the affected order. A released
agreement survives offer conversion and later profile revisions. A deliberate
order revision produces a new agreement for permitted amounts. Already bound
or invoiced changes follow native correction. Packtisch's actual package count
and weight can support operational costing. A customer package price uses the
confirmed count and is reconsidered through an explicit amendment.

## Interfaces

All project HTTP paths below are relative to `/api/projects/:projectId`.

| Interface | Contract |
| --- | --- |
| `/finance/shipping/master` | Existing carrier, account, method and sender settings. `GET …/accounts/connection-options` exposes eligible connection IDs and names to settings operators and revalidates the choice on write. |
| `GET /finance/shipping/tariffs/currencies` | Returns the Finance currency options available to the Logistics reader. |
| `/finance/shipping/tariffs/profiles` | Read, create and versioned draft updates. Publication uses `POST …/profiles/:id/publish`. `PUT …/tariffs/profile-bindings` changes the method and purpose binding. |
| `POST /finance/shipping/tariffs/simulate` | Read-only quote, missing inputs, conflicts, applied parts and evidence. Logistics Settings access is required because the result can include internal recommendations. |
| `POST /finance/sales/offers/freight-preview` | Native Sales validation and calculation in a read-only transaction. Uses Sales write authorization. A manual price still requires override authorization. |
| `POST /finance/sales/orders/:id/revisions/freight-preview` | Shows old and proposed amounts, tax groups and open positions. The optional approval hash passed to `POST …/revisions/save` detects changed inputs or order state. |
| `GET /finance/shipping/costs` and `GET /finance/shipping/:id/costs` | Protected operational reports. More general shipment responses redact cost values for roles without settings access. |

The current Commerce and Desktop v1 API documents retain the contracts
from the chosen main baseline. AP04-UX uses existing Commerce order import,
WF.05 review and Packtisch projections. Existing project-scoped MCP tools
continue to expose their declared shipment and eligibility projections.
Internal cost and technical connection data stay within authorized ERP
surfaces. Studio controls the layout and role presets. Server validation
and authorization apply to every layout and direct API call.

## Deployment and migration

1. Obtain release and production authorization separately. Pin the reviewed
   source, expected migration checksums, and compatible rollback artifact.
   Record the target projects, module grants, enabled Commerce channels and
   the existing carrier provider configuration.
2. Before applying schema changes, verify a recoverable backup and smoke-test
   the restore in isolation. Record the archive storage recovery point too.
   Stop the relevant writers and workers before changes to the deployment.
3. Apply the five additive migrations in repository order with the standard
   deploy script. Check migrator, app and auth roles, RLS, the ledger and
   old shipment and invoice snapshots. Exercise both an upgraded project
   and a newly provisioned one. Keep existing API/Commerce bindings.
4. Boot the matching API, Web and worker with freight editing paused and the
   environment's approved integration flags. Verify archived document
   reads, scoped permissions, legitimate shipping settings and the expected
   write refusal. Keep relevant background mutations behind maintenance
   controls while validating.
5. On explicit pilot approval, enable permitted freight changes and release
   the relevant workflow consumers. Start with a synthetic or designated
   internal project. Check duplicate prevention, profile resolution, tax
   review rates, Commerce review, allocation differences, Packtisch
   handover and the authorized cost reporting. Escalate each separate
   carrier or external communication activation through its existing gate.

The configuration variable `ORBIT_SALES_FREIGHT_CHANGES_PAUSED` applies
to the new Sales freight editing endpoints and applicable offer saves, with
a corresponding shell capability. Its standard default is `false`.
Set it explicitly to `true` for pre-activation and forward-fix validation.
Maintenance controls must also stop affected imports and workflow writers.

## Rollback and forward fix

Keep the expanded schema, original commercial agreements, archived
documents and Finance allocations. Stop writers and wait for open
transactions to settle. Select a proven artifact that can read all
stored formats and the approved environment's Desktop routes. Validate
PDF and XML digests, correction context, shipment snapshots and profile
availability before reopening access. Follow
[the rollback rehearsal](evidence/AP04-UX.09.F4.md) for the application
reader procedure. For the Packtisch main baseline at `90259350`, use the verified local
rollback artifact `177723e623fbe05328fd461528f2959851d87c8a`
(`ap04-ux/rollback-pack-pilot`). Its route and same-data compatibility
are recorded in [the final integration check](evidence/AP04-UX.09.F7.md).
Re-enable affected jobs and project access after confirming a forward fix.
