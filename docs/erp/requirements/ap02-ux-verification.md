# AP02-UX customer and supplier workflows

The base and pre-change reproduction used `5548e51a88443c3e3f56c236587f73241d43d4b4` (`origin/main`, 6 December 2026). The paths concerned were identical to the audit baseline `2404dc07`; the intervening commit changes chat styling. The local candidate is the Git revision containing this report.

## Findings verified before implementation

| Finding | Baseline evidence | Change |
| --- | --- | --- |
| F1 | The CRM records, partner master and Sales customers were separate sidebar entries. The old CRM page mixed shared partners with CRM companies. | CRM, Sales and Purchasing contribute the authorized views to a single Customers & Suppliers entry. Contacts and documents retain CRM import, contact, release and history controls. Both legacy finance URL forms resolve. |
| F2 | CRM role filters queried legacy partner labels independently from the Sales and Purchasing tables. | Operational status and profile links come from the corresponding authorized profile. CRM label filters identify themselves as such. The workspace links to each module's own ordered and paged list. |
| F3 | A fresh customer with an assigned number had zero matching choices in the live Chromium offer form. The Sales HTTP case likewise returned no CRM company and no selectable native customer. | Use the Sales profile directly. Preserve the existing offer company reference and historical snapshots. See the [Sales offer contract and rollback notes](ap02-2-kundenverwaltung.md#native-customer-to-sales-offer). |
| F4 | Both profile dialogs foregrounded partner selection. Customer creation required a manually submitted search and offered duplicate confirmation without checking the name. | The name starts lookup. Existing profiles open directly. Existing legal identities can receive another profile. A distinct same-name identity needs explicit confirmation. Business/person is stored on the shared identity for new partners. |
| F5 | Profiles carried the shared partner ID with no route to the partner record. CRM did not resolve the profile IDs. | The detail links resolve the relevant scoped ID and provide profile creation links when the corresponding source reports no profile and the member can write. |
| F6 | Customers had fixed columns and in-memory detail selection with the same long editor in both modes. | Use the configurable table, personal preferences, section-based quick/full editing and direct customer URLs. |
| F7 | Initial emptiness and no search result shared one message. The global blocked attribute and operational archive used overlapping terminology. | Distinguish list, search and selected-record states. Show the global partner block separately from each profile's operational state. |
| F8 | Group and territory administration and numbering occupied the daily navigation, and the CRM quick view exposed every history at once. | Move customer administration into Customer settings. Keep common partner sections one action away and group the specialist sections. |
| F9 | Purchasing code and its optional-module checks were present. Coolify reported `5548e51a` running healthy. The production Compose environment did not forward `ORBIT_PURCHASING` and the Coolify app did not list the key. It defaults to `false`. The connected Orbit account did not list Purchasing for EDS-Labs. | The installation switch is the first unmet condition in the observed setup. Production entitlement, downstream activation and the member's Purchasing role were not independently exercised. Local acceptance used a synthetic entitlement. |

## Contracts and boundaries

- `GET /sales/customers` accepts exact `partnerId` and supports group/territory sorting before paging. `GET /purchasing/suppliers` accepts exact `partnerId`. Stable record IDs break ties. Each business module authorizes its own list and detail requests. Each module supplies its own server-paged directory.
- `GET /sales/customer-partners` and `GET /purchasing/partner-choices` accept a name or exact shared partner ID. They return only the shared identity, broad kind, global block, match strength, and an owning-module profile summary. They require that module's write authority. The pre-existing Purchasing `/partners` picker keeps its contract.
- New-profile writes accept optional `partnerKind: "business" | "person"` with `partnerName`. Existing-identity writes continue to take `partnerId`. The scoped transaction keeps number allocation, duplicate prevention, profile creation and the optional new shared identity together. Existing profiles keep separate numbers and archive states. Shared partner status does not rewrite either profile.
- `GET/PUT /sales/customers/list-preference` stores only the validated Sales customer table view under `sales.customers` for the current member and project. The preference contains column IDs, widths, visibility and sort. Draft changes remain in memory.
- Profile writes preserve explicit version checks. CRM source data, document releases, personal CRM notes, accounting settings and existing commercial snapshots retain their original contracts. Contacts, address data and e-mail are available through the authorized CRM record and were not added to Sales directory rows.
- The affected requirements include KUN-001/003/004/006/020–027/032/052/056/057/067/070/073/074, LIE-001/003/004/006/008–011/057 and STD-001/002.

## Risk and recovery

High risk in the local environment because customer identity and project-scoped permissions are involved. Fullstack SaaS is the primary application profile, with the existing backend API and web frontend profiles. The bugfix and feature workflows use a synthetic database and the unchanged Fastify, Next.js and PostgreSQL stack. The principal risks are a cross-project choice, a legacy record losing its company reference, and an unavailable source being interpreted as an absent profile. The scoped tests exercise role and project denial, legacy replay, failed writes and module-off behavior.

The candidate uses the existing database schema. If a later deployed UI is rolled back, keep all company IDs and snapshots. The Sales-created internal company record uses an existing model and remains a valid legacy company reference. A later CRM import must still be able to claim its reserved key in place. Restoring an older release also restores the original offer-picker behavior and prevents that import claim until the fix is reapplied. Preserve data on rollback.

## Evidence

See the [browser suite](../../../apps/web/tests/ap02-native-customer-offer.spec.ts), [role-switch acceptance](../../../apps/web/tests/ap02-dual-partner-profiles.spec.ts), [workspace navigation](../../../apps/web/tests/ap02-business-partner-navigation.spec.ts), [customer workspace regressions](../../../apps/web/tests/ap02-sales-customers.spec.ts) and [Sales integration tests](../../../apps/api/tests/sales-customer-master.integration.test.ts).

| Local check | Result |
| --- | --- |
| Chromium | 15 workflow scenarios passed across the combined run and the two focused rechecks. The rechecks corrected test startup timing and scoped an archived-territory assertion to the record created by the test. |
| WebKit | 9 workflow scenarios passed in one run. |
| CRM histories | 15 Chromium scenarios passed across the primary run and rechecks. The histories continued to honor their source-module gates. |
| Release and numbering regression | Three Chromium scenarios passed against the optimized build for partner blocking, customer numbering and supplier numbering. Twelve Customer Portal integration cases passed, covering existing version releases, revocation and source-module access. |
| Responsive shell | Populated views at 320, 390, 760, 761, 1280, 1440 and 2560 px. The browser checks also cover keyboard tabs, resize and focus restoration. |
| API and navigation | 40 Sales integration cases, 48 Purchasing and RLS cases, 7 access matrix cases and 87 focused navigation/routing cases passed. |
| Static quality | Lint, TypeScript, source boundaries, framework validation, OpenAPI/client generation and optimized build passed. The versioned machine OpenAPI document is byte-identical. |
| Full repository suite | Commit `e7e00c83` ran across eight shards with independently migrated databases and Redis namespaces. The parallel run reported 8,969 passing, 2 failing and 9 skipped tests. The two failures were a Matomo timeout and a later assertion observing its mock call. All 25 cases in that Matomo file passed on the isolated replay. The combined result covers 8,971 passing and 9 skipped tests. |

Screenshots use synthetic data in the authenticated Orbit shell.

- [Customer directory, 1440 px](../../evidence/ap02-ux/sales-customer-list-1440.png)
- [Same-name identity decision, 390 px](../../evidence/ap02-ux/customer-create-duplicate-choice-390.png)
- [German partner record with archived customer and active supplier, 390 px](../../evidence/ap02-ux/dual-profile-partner-de-390.png)
- [New customer selected in an offer, 1280 px](../../evidence/ap02-ux/native-customer-offer-1280.png)

The quick/full draft and its return context are kept in memory. The shared transition handles in-app navigation controls and unload. Browser History Back within a client-side session still follows the shell's standard history behavior.

## Shared details in customer and supplier profiles

The General section in each profile shows the CRM-owned partner name and type, the main address when one is recorded, and the preferred contact. Its links open the corresponding section of the shared partner record. Every lookup uses the existing CRM detail contract for the open project and member. With CRM disabled, the profile remains usable and skips the partner lookup.

The [partner overview browser regression](../../../apps/web/tests/ap02-partner-overview.spec.ts) covers Sales quick and full views, Purchasing, direct links, and CRM-disabled behavior. Chromium and WebKit verify the responsive layout at 320, 390, 760, 761, 1440 and 2560 px. This follow-up adds UI evidence for KUN-006, KUN-020, KUN-023, LIE-004 and LIE-006.
