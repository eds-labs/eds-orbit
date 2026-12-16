# AP08.00 execution baseline and catalog crosswalk

Reviewed source: `799b5db33c5faaab2be438f1d12993ca8eecf4a7` (2026-12-11).
[Sales repository delta](SALES-REPO-DELTA.md) records the current module and
application contracts. [Studio registrations](STUDIO-REGISTRATION-PLAN.md)
defines the presentation contract for each affected view. [UI references](REFERENZEN.md)
map the ten approved concepts to their owning tasks. Variant 1 is the delivered standard.

The matrix records start conditions as of AP08.00. `Ready next` means its declared
predecessor is complete and no external requirement is declared. `Predecessors`
means that the listed tasks must complete first. `External gate` means that
an owner decision or contract is outstanding in addition to any predecessors.
Recheck actual code, local module setup and all declared gates at the start of
each task. Future tasks retain TODO until worked. Mark the current task BLOCKED
with concrete evidence if a required gate is unmet.

The existing references are related workbook requirements within the task's
scope. Their original assignments and implementation reviews remain intact.
`SAL-xxx` are new, versioned Sales requirements sourced from approved v2.0
task paths in the catalog. Review each applicable layer on its actual evidence.
`AP08-Sxx` remains a package-local identifier. AP08.45 proves the integrated
core path against its declared predecessors and reports the status and evidence
of each extension. Its completion would not complete an unfinished extension
or the overall package.

| Task | Package scope | Predecessors (AP08 suffix) | Existing catalog references | New Sales requirements | Start condition |
| --- | --- | --- | --- | --- | --- |
| [AP08.00](tasks/AP08.00-repo-delta.md) | `AP08-S00` | — | ARC-002, ARC-007 | — | This review |
| [AP08.01](tasks/AP08.01-auftragsliste.md) | `AP08-S01` | 00 | UX-004, UX-011, ARC-001, ARC-003 | SAL-001 | Ready next |
| [AP08.02](tasks/AP08.02-akte-schnellansicht.md) | `AP08-S02` | 01 | UX-005, UX-006, UX-014, UX-022 | SAL-001 | Predecessors |
| [AP08.03](tasks/AP08.03-arbeitsansichten.md) | `AP08-S03` | 01, 02 | UX-001, UX-002, UX-003 | SAL-001 | Predecessors |
| [AP08.04](tasks/AP08.04-direktauftrag.md) | `AP08-S04` | 02 | KUN-057, ARC-006, ARC-007 | SAL-002 | Predecessors |
| [AP08.05](tasks/AP08.05-belegeditor.md) | `AP08-S05` | 04 | UX-007, REL-001, REL-006, REL-010, PRE-023 | SAL-002 | Predecessors |
| [AP08.06](tasks/AP08.06-kontextwechsel.md) | `AP08-S06` | 05 | UX-005, UX-006, ARC-004 | SAL-002 | Predecessors |
| [AP08.07](tasks/AP08.07-einheiten.md) | `AP08-S07` | 05 | STD-004, STD-005, ARC-011 | SAL-003 | Predecessors |
| [AP08.08](tasks/AP08.08-angebote.md) | `AP08-S08` | 05, 07 | KUN-056, KUN-057, ARC-006 | SAL-002 | Predecessors |
| [AP08.09](tasks/AP08.09-auftragsfreigabe.md) | `AP08-S09` | 04, 07, 08 | KUN-057, STD-013, STD-020, ARC-006 | SAL-004 | Predecessors |
| [AP08.10](tasks/AP08.10-auftragsaenderung.md) | `AP08-S10` | 09 | UX-013, ARC-006, BST-026 | SAL-004 | Predecessors |
| [AP08.11](tasks/AP08.11-reservierungen.md) | `AP08-S11` | 09, 10 | BST-002, BST-003, BST-026, REL-003 | SAL-005 | Predecessors |
| [AP08.12](tasks/AP08.12-teillieferung.md) | `AP08-S12` | 11 | KUN-059, BST-022, BST-026 | SAL-006 | Predecessors |
| [AP08.13](tasks/AP08.13-stapelaktionen.md) | `AP08-S13` | 12 | UX-008, ARC-005 | SAL-006 | Predecessors |
| [AP08.14](tasks/AP08.14-sammellieferung.md) | `AP08-S14` | 12 | KUN-059, ARC-006, ARC-007 | SAL-006 | Predecessors |
| [AP08.15](tasks/AP08.15-rueckstaende.md) | `AP08-S15` | 11, 12 | BST-002, BST-005, BST-026, UX-004 | SAL-005 | Predecessors |
| [AP08.16](tasks/AP08.16-beschaffung-direktversand.md) | `AP08-S16` | 15 | BEZ-019, KUN-057, ARC-002 | SAL-007 | Predecessors |
| [AP08.17](tasks/AP08.17-rechnungszuordnungen.md) | `AP08-S17` | 12, 14 | ARC-006, ARC-007, ARC-008, KUN-058 | SAL-008 | Predecessors |
| [AP08.18](tasks/AP08.18-teilrechnungsentwurf.md) | `AP08-S18` | 17 | KUN-058, ARC-006, ARC-011 | SAL-008 | Predecessors |
| [AP08.19](tasks/AP08.19-rechnung-ausstellen.md) | `AP08-S19` | 18 | KUN-058, STD-013, STD-020, ARC-006 | SAL-008 | Predecessors |
| [AP08.20](tasks/AP08.20-sammelrechnung.md) | `AP08-S20` | 19 | KUN-058, KUN-059, ARC-006 | SAL-008 | Predecessors |
| [AP08.21](tasks/AP08.21-leistungen.md) | `AP08-S21` | 07, 19 | KUN-058, ARC-002, STD-004 | SAL-009 | Predecessors |
| [AP08.21a](tasks/AP08.21a-direktverkauf.md) | `AP08-S21A` | 12, 19, 21 | KUN-058, KUN-059, BST-026 | SAL-009 | Predecessors |
| [AP08.22](tasks/AP08.22-zahlungen.md) | `AP08-S22` | 19 | KUN-040, KUN-076, ARC-005 | SAL-010 | Predecessors |
| [AP08.23](tasks/AP08.23-anzahlungen.md) | `AP08-S23` | 22 | STD-006, STD-007, KUN-040 | SAL-011 | External gate |
| [AP08.24](tasks/AP08.24-schlussrechnung.md) | `AP08-S24` | 23 | KUN-058, KUN-040, ARC-011 | SAL-011 | Predecessors |
| [AP08.25](tasks/AP08.25-rechnungskorrektur.md) | `AP08-S25` | 19, 22 | KUN-060, KUN-040, ARC-006 | SAL-012 | Predecessors |
| [AP08.26](tasks/AP08.26-teilretoure.md) | `AP08-S26` | 12 | KUN-064, STD-017, STD-018, ARC-007 | SAL-013 | Predecessors |
| [AP08.27](tasks/AP08.27-retoureneingang.md) | `AP08-S27` | 26 | KUN-064, BST-001, BST-004, BST-022 | SAL-013 | Predecessors |
| [AP08.28](tasks/AP08.28-ersatzlieferung.md) | `AP08-S28` | 27, 12 | KUN-064, KUN-059, ARC-002 | SAL-013 | Predecessors |
| [AP08.29](tasks/AP08.29-rueckerstattung.md) | `AP08-S29` | 25 | KUN-060, KUN-076, ARC-005 | SAL-012 | Predecessors |
| [AP08.30](tasks/AP08.30-belegfluss.md) | `AP08-S30` | 14, 20, 25, 26 | UX-014, ARC-006, KUN-056, KUN-058 | SAL-014 | Predecessors |
| [AP08.31](tasks/AP08.31-verkaufscockpit.md) | `AP08-S31` | 15, 22 | UX-011, ARC-005 | SAL-015 | Predecessors |
| [AP08.32](tasks/AP08.32-kundenakte.md) | `AP08-S32` | 02, 03, 22 | KUN-056, KUN-057, KUN-058, KUN-059, KUN-060, KUN-075, UX-020 | SAL-015 | Predecessors |
| [AP08.33](tasks/AP08.33-prozessprofile.md) | `AP08-S33` | 09, 12, 21, 23, 21a | ARC-003, ARC-014 | SAL-016 | Predecessors |
| [AP08.34](tasks/AP08.34-freigaberegel.md) | `AP08-S34` | 33 | ARC-005, PRE-013 | SAL-016 | Predecessors |
| [AP08.35](tasks/AP08.35-folgeautomatik.md) | `AP08-S35` | 33, 12 | ARC-001, ARC-003, ARC-005 | SAL-016 | Predecessors |
| [AP08.36](tasks/AP08.36-dokumentausgabe-versand.md) | `AP08-S36` | 09, 19 | STD-020, STD-021, UX-014 | SAL-017 | Predecessors |
| [AP08.37](tasks/AP08.37-e-rechnung.md) | `AP08-S37` | 19, 25 | KUN-058, STD-020, ARC-006 | SAL-018 | External gate |
| [AP08.38](tasks/AP08.38-commerce-import.md) | `AP08-S38` | 04, 09 | EC-018, EC-019, EC-025, EC-028 | SAL-019 | External gate |
| [AP08.39](tasks/AP08.39-commerce-reservierung.md) | `AP08-S39` | 38, 11 | EC-015, EC-026, EC-027, EC-030, EC-031, EC-032, BST-026 | SAL-019 | External gate |
| [AP08.40](tasks/AP08.40-vertreter.md) | `AP08-S40` | 09, 25 | KUN-049, PRO-020, PRE-019, PRE-020 | SAL-020 | External gate |
| [AP08.41](tasks/AP08.41-mcp-lesen.md) | `AP08-S41` | 01, 02, 30, 31 | ARC-001, ARC-003, ARC-005 | SAL-021 | Predecessors |
| [AP08.42](tasks/AP08.42-mcp-vorschlaege.md) | `AP08-S42` | 41, 04, 12 | ARC-001, ARC-003, ARC-005 | SAL-021 | Predecessors |
| [AP08.43](tasks/AP08.43-wiederkehrend.md) | `AP08-S43` | 04, 33 | KUN-057, STD-007, ARC-006 | SAL-022 | External gate |
| [AP08.44](tasks/AP08.44-meilenstein.md) | `AP08-S44` | 21, 24, 33 | KUN-058, ARC-002, ARC-006 | SAL-023 | External gate |
| [AP08.45](tasks/AP08.45-gesamtabnahme.md) | `AP08-S45` | 00, 01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 21a, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 41, 42 | ARC-001, ARC-003, ARC-006, ARC-007, ARC-011 | — | Predecessors |

## Owner decisions and delivery gates

| Task | Current evidence and outstanding gate |
| --- | --- |
| AP08.05 / AP03 pricing | `apps/api/src/modules/sales/service.ts` currently consumes explicit Sales line price inputs. `apps/api/src/modules/purchasing/prices.ts` resolves supplier quantities and prices. The ERP AP02 remaining ledger (`docs/erp/requirements/ap02-remaining.md`) assigns customer pricing precedence to AP03. Keep the existing authorized manual pricing path. Any AP08 step requiring authoritative automated price selection needs the AP03 contract and its evidence. |
| AP08.23 | Finance `payments.ts#invoiceBalances` and Sales `service.ts#issueDelivery` establish invoice settlement and seller snapshot foundations. AP08 needs approval of the issuer/tax profile and Finance rules for advances, receipt, reversal and application. AP08.24 depends directly on .23. |
| AP08.37 | `apps/api/src/modules/sales/pdf.ts#invoicePdf` expressly delivers a human-readable pilot PDF. Obtain the issuer/jurisdiction decision, the specific electronic format profile and approval for its validation/format dependency. |
| AP08.38 | Commerce is `planned` in `packages/module-contracts/src/catalog.ts` and has no installed implementation in `apps/api/src/modules/registry.ts`. AP06 must supply authorized source identity, channels and mapping. External usage has its own authorization. |
| AP08.39 | Also needs AP06's authoritative reservation revision, bounded offline budget, consumption/expiry and reconciliation contract. `apps/api/src/modules/inventory/contract.ts` supplies native stock operations. The native stock owner still requires the separate Commerce boundary. |
| AP08.40 | Representatives is `planned` in the same catalog and has no installed binding. Obtain the AP07 contract for effective assignments and accepted events. The AP02 remaining ledger keeps KUN-049 with this owner. |
| AP08.43 | The Finance catalog identifies `finance.recurring` as recurring costs, and the worker imports the shared scheduler from `apps/api/src/platform/jobs/scheduler.ts`. A named owner and authorized contract for periodic Sales templates and scheduling remain to be agreed. |
| AP08.44 | `apps/api/src/modules/work/milestones.ts` implements versioned initiative checkpoints and their lifecycle. Obtain the authorized, versioned commercial acceptance projection and owner contract before using a checkpoint as a billing source. |

AP08.33 also depends directly on .23. The manifest therefore propagates the
advance-profile gate through .33 to .34, .35, .43, .44 and the integrated
core acceptance in .45. AP08.39 inherits the import gate from .38.
The predecessor graph expresses these dependencies without opening additional tasks.

Sales licensing, project activation and module roles are separate checks. Test
related Inventory, Purchasing, Logistics, CRM, Finance and Studio behavior
against the checkout's actual gates with isolated fixtures and authorized source
contracts. A planned catalog module or a local test fixture cannot establish an
authoritative provider. Observe the existing service-only and Finance-off paths.
