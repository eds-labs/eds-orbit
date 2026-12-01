# Modular Architecture V2 validation

Baseline `235331057ad44df3eb8e0b188752bcd14feda061`; isolated branch
`codex/orbit-modular-architecture-v2`. Local only, 2026-12-01.
Local validation completed with explicit optional-fixture exclusions. Aggregate results
below distinguish the initial full run from its verified correction run. No push, production
migration, deployment or commercial mode switch.

## Environment and scope

Node.js 24.18.0 / pinned pnpm 11.19.0; frozen initial dependency install. PostgreSQL uses the
worktree-specific database `orbit_test_eds_orbit_034af0`, never the shared `orbit_test`.
Synthetic workspaces/users and real restricted app/auth database roles are used. Browser
API/web/worker use dedicated ports and a distinct queue/publisher namespace. Browser
workers allow only the synthetic workspace, run test mode with external writes disabled,
remove real provider secrets and reject non-loopback provider requests. Carrier tests use
a durable synthetic ledger, not real bookings. Production credentials/data were not used.

Four domain/control migrations plus module-key consistency migration005 applied locally
with least-privilege grant and real-role isolation checks. No table was renamed/dropped.

## Phase 0 evidence and decisions

Source audits covered Finance/data/portal, Work/HR/assets/quality/UI and entitlement/API/
MCP/agent/worker enforcement. Cross-checked current registries, framework, later ADRs and
EOP #34–37 records. EOP #40–46 read from Orbit Work on 2026-12-01; kept future scope.

Preserved modular monolith, existing entitlement port, physical storage/IDs, SEO/Issues,
HR grant/RLS restrictions and private Work task domain. Service/Representatives/Commerce
are catalog-only future definitions. Sales fulfilment is separate from carrier Logistics.
Optional integrations never auto-license dependencies. Details: ADR0030 and phase plan.

## Check log

| Check | Result | Evidence |
| --- | --- | --- |
| Current-main baseline / isolated worktree | pass | original dirty checkout unchanged |
| Dependency installation / Prisma generation | pass | Node24.18.0, pnpm11.19.0; client regenerated after nullable Contracts migration |
| Five additive migrations / grants | pass | worktree DB migration runner and real restricted-role checks |
| Migration replay / explicit role denies | pass | actual migration INSERT statements executed twice; explicit target decisions retained; target override removal restores only project inheritance |
| CP07 migration-profile | pass | disposable DB forward migration, legacy data, profile/chat/module RLS, cascade/grants |
| Full implemented-module availability matrix | pass25/25 | `module-availability-matrix.unit.test.ts`: all21 implementations; optional providers absent |
| Finance/Sales/Inventory/CRM/Contracts/Portal and Work domain/web regression | final pass389/389 |41 files after final Work/HR and Contracts role fixes, including4 new security cases |
| Work/HR/Assets/Quality/Collaboration | focused pass | existing49 tests, UI8; final standalone/cross-role/cached-role8 cases |
| Signed evidence, org activation, HTTP/MCP/agents/worker gates | focused pass | crypto, license-management, module-enforcement, module-licensing, transport and worker suites |
| Organization member and agent quotas | pass | concurrent cross-project agent cap; member admission/retry/renewal and existing-member preservation |
| Generic public export recovery | pass16/16 combined | refreshed membership, role filtering and content-free audit; shell manifest projections |
| Outbound webhook lifecycle | pass9/9 | revoke after queue, no provider call, explicit retry, tenant isolation |
| SMTP / Support lifecycle | pass59/59 | unknown module denied, revoked queued Support reply never transmitted, retained status |
| Knowledge management queues / paid batch guards | pass115/115 |7 files;7 new security cases; dispatch denies all3 queues, post-reservation and between-batch withdrawal blocks provider calls |
| Notifications / proactive lifecycle | focused pass75/75 | source withdrawal before send/digest/retry; platform safety kinds preserved |
| Files / RLS / worker dispatch | pass43/43 | final targeted matrix run; preserved unknown-module response compatibility |
| Access matrix | pass7/7 |1023 route/action rows, six principals, no removed baseline row; diff reviewed |
| OpenAPI/client generation | pass | 654 existing paths retained, 712 total (+58); generated client refreshed |
| Lint / typecheck / source boundaries | pass final | root and web TypeScript; zero new/baseline boundary violations |
| Production build | pass final | Next16.4.5 compilation, typecheck and page generation after all browser services stopped |
| Framework | pass | errors0, warnings0 |
| Secret pattern scan | pass |3413 candidate text files in final scan; runtime/dependencies excluded, bounded-pattern limitation |
| Dependency inventory | pass |482 dependency/license entries |
| Dependency audit threshold high | pass |0 high/critical;18 remaining (6low,12moderate) |
| Compose / PVE deployment guards | pass | canonical adapter and schema approval guard; no deployment performed |
| Full unit/integration regression | pass after corrections; explicit skips | final latest-per-file result: 8555 passed, 7 optional n8n skipped; full run, 49-test correction and post-review 389/115-test runs, details below |
| Browser regression | pass with explicit skips | 93 distinct passed, 48 fixture-specific skips, zero unresolved failures; [full matrix](MODULAR_ARCHITECTURE_V2_BROWSER.md) |
| Production acceptance | not authorized | backup/restore, approved schema hash, real provider and rollout checks remain release gates |

## Module, license and permission matrix

The parameterized matrix uses the actual registered 21 manifests. For each module it
installs/enables/licenses only that module and its explicit hard dependencies, excluding
optional and former container modules. It checks allowed access, missing license even as
owner with project switching on/off, worker denial, user `none` despite a valid grant,
organization off, project off, reactivation and installation off. Future modules remain
unavailable even with phantom activation/license rows. This validates availability;
business-domain independence is additionally covered below.

| Module | Required module | Concrete functional evidence / bounded limitation |
| --- | --- | --- |
| crm | none | shared partner customer+supplier roles; full CRM authorization distinct from bounded identity reference |
| sales | none | service-only offer/order/issue without Inventory/Finance/CRM UI; accounting later exactly once; conflicting invoice/credit replay rejected |
| finance | none | books/payments/reports and bounded partner references without full CRM; existing financial regressions |
| inventory | none | item/stock operations without Finance/Sales; reservations keep original ledger/transaction |
| logistics | none | retained history with Sales off; lookup-only captured booking recovery; new pilot packages still require Sales fulfilment input |
| contracts | none | new text terms approval, subscription and managed seat without Finance/CRM; supplied CRM attachment still requires source release |
| customer-portal | none | invitations without internal membership; per-object source gate, withdrawal during IO, source-off hide and reactivation |
| hr | none | standalone attendance/absence/correction with original custodian/self/manager restrictions |
| assets | none | standalone equipment lifecycle; role denial; deactivate/reactivate without loss; API separate from Marketing media |
| quality | none | standalone corrective measures; optional Work linkage respects target rights; no elevated source-role leakage |
| work | none | project tasks/milestones/time/reports; HR attendance read-only reconciliation; original private task audience retained |
| collaboration | none | meetings/chat without Work; task conversion denied without Work/write role |
| marketing | knowledge | original workflows/approval and shared-platform characterization suites; no implicit Knowledge activation |
| social | none | existing OAuth/account/post/media/analytics suites and provider-write guards |
| ads | none | existing account/OAuth/campaign and authorization suites |
| support | none | widget/inbox/reply suites; queued reply withdrawn on entitlement loss |
| knowledge | none | original knowledge/workspace and retrieval/privacy suites; shared search capability remains explicitly platform-owned |
| cms | none | original publishing/versioned API/agent suites; queued webhook withdrawal |
| webmail | none |119-case mail/grants/takeover regression; test-only fake-module grants explicitly registered |
| seo | none | existing sites/audit/query-retention suites and per-project website limit |
| issues | none | existing issue workflow/retention/access suites |
| service, representatives, commerce | future | no runtime registration or menu; rejected by availability matrix |

## License lifecycle and attack cases

| Case | Expected and tested behavior |
| --- | --- |
| Missing/malformed/signature-tampered proof | fail closed; no internal fallback |
| Wrong organization/installation/key/revision | reject; no tenant replay or rollback |
| Trial before start / expired term | deny outside exclusive validity interval |
| Perpetual grant | explicit null expiry still bounded by signed offline lease |
| Offline / grace | maximum 30-day lease and 7-day explicit grace; no outage-created extension |
| Revocation / renewal | revocation wins; monotonic higher revision required to restore evidence |
| Bundles/features | explicit issuer-expanded grants; no automatic dependent license; existing feature checks retained |
| Unknown quota key | reject evidence rather than silently ignoring a cap |
| membersMax | serialized admission; banned members count; existing members retained; failed invite acceptance does not consume token |
| agentsMax | organization-wide count across projects; one concurrent winner at cap1; contenders retry safely |
| Module switching flag off | license and organization gates remain binding |
| Role granted / license absent | direct HTTP/MCP/agent/worker denied |
| License granted / role none | hidden/denied; owner status is not a license |
| Elevated source-module role | original project role retained; target override evaluated independently |
| Queued/retried provider operation | current owner module rechecked before webhook/SMTP/notification transmission |
| Prior transmitted external effect | captured outcome may settle; carrier recovery lookup never creates another booking |
| Read/export recovery | explicit trusted policy, fresh role/object rights and audit; no generic GET bypass |
| CRM draft vs released recovery | active licensed creator keeps draft download; unavailable module exposes only authorized released versions |
| Cross-tenant/HR/portal access | FORCE RLS, scoped FKs, independent HR grants and per-object release remain mandatory |

## Corrections found during validation

- Marketing media `/assets` conflicted with new equipment root API. Equipment moved to
  `/assets/equipment`; existing Marketing API behavior restored.
- Module scope rebinding could propagate a source override to a target. Preserve original
  `projectRole`; postmigration target roles no longer inherit future Finance/Work changes.
- Independent final review found that Work/HR contract refreshes must also replace any
  cached `projectRole` with the current membership role. Downgrade/revocation fixtures
  verify fresh target rights rather than stale source authority.
- Contracts reviewer selection retained a Finance override fallback. It now considers
  only the Contracts override and project role, preventing unrelated Finance rights from
  selecting an unauthorized reminder recipient or excluding an authorized one.
- Three manually queued Knowledge management jobs were still registered as Platform work.
  Their ownership moves to Knowledge and their paid-batch guard applies even without a
  managed refresh-run record. Revocation after reservation blocks new provider transmission.
- Older tests expected manifest object identity or old module lists. They now verify
  authoritative catalog metadata, actual owner and complete per-module navigation.
- Fake test modules are not implicitly licensed; fixture registration grants only those
  IDs through the existing test resolver. Production remains fail-closed.
- Recovery initially restricted normal CRM draft downloads. Active normal access is now
  separate from released-only fallback, including checks after file IO.
- Shared platform queues needed payload-owner checks despite platform queue ownership.
  Webhook, SMTP and notification/digest paths now recheck before transmission.
- Generic project export now has explicit audited public-projection recovery policy.
- Shared File/PublicClientKey constraints and module-ID parsers accept `customer-portal`.
- Browser fixtures used hardcoded origin 4310 and ambiguous Status/Project selectors;
  configured origin and exact semantic selectors preserve CSRF protection and navigation.
- Existing critical transitive cross-spawn 7.0.6 was replaced by 7.1.0 via the established
  override mechanism (only one package replaced). Advisory: [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m).

## Independent final security review

Cross-domain review was performed after integration: the Work/UI specialist inspected
entitlement proofs, HTTP/MCP/agents and shared queues; the licensing specialist inspected
Finance/CRM/Inventory/Sales/Portal/Logistics contracts; the Finance specialist inspected
Work/HR/Assets/Quality/Collaboration and role migration. This found and fixed the three
residual issues above (cached project role, Contracts legacy role fallback, Knowledge
manual queue ownership). The final focused regressions pass. No other concrete blocking
finding remained within these inspected surfaces; this is bounded code/test review, not
a claim of formal verification or production penetration testing.

## Release boundaries and remaining limitations

No real carrier booking, provider publication, commercial package activation or production
migration is claimed. EOP #40–46/Commerce implementation, prices and billing adapters remain
out of scope. An old binary may not process new nullable service-sale/contract/quality rows;
rollback requires the documented record preflight, quiescence or a compatible forward fix.
No destructive down migration is provided. Production backup/restore acceptance requires
separate approval and cannot be inferred from local migration tests.

The 48 browser skips and each missing provider/feature fixture are listed explicitly in
[the browser matrix](MODULAR_ARCHITECTURE_V2_BROWSER.md). A passing typecheck or catalog test
alone is not business-flow, live-provider, device or production acceptance.

## Final aggregate results

Final lint, typecheck and production build passed after all security-review fixes.

The complete Vitest run discovered **750 files / 8,551 tests** and finished in 2,218.72 s.
Its raw result was **740 passing files / 9 failing files / 1 skipped file**, containing
**8,535 passed / 9 failed / 7 skipped tests**. All nine failed files were then rerun together
on the corrected source: **9 files / 49 tests passed, zero failures** in 15.11 s.

Reconciled without double-counting repeated successes: **749 passing files, 1 skipped file;
8,544 passed tests, 7 skipped, zero unresolved failures**. This is a full run followed by a
focused correction run, not a claim that the first full run was green. The production
build was rerun successfully after the last product correction (SEO error compatibility);
subsequent full-run corrections changed test fixtures only. The independent final security
review then added role-refresh and Contracts reviewer regressions, described below; the
affected domain suites passed again: **41 files / 389 tests**, including four new
security cases beyond the full-run inventory. They cover cached role downgrades and
Contracts reviewer selection; repeated successes are not added to the 8,544 baseline
aggregate. Knowledge queue/paid-batch checks then passed **7 files / 115 tests**,
including seven new security cases. All three management queues are tested disabled and
unlicensed; shared ingestion remains permitted as Platform work. Six new cases verify
revocation/deactivation after reservation and between batches, with no new provider calls.

Taking the latest complete result for every file across these four runs gives **751 files /
8,562 tests: 8,555 passed, 7 skipped, zero unresolved failures**. Eleven security tests were
added after the original full run. This composite does not imply a second full-suite execution.
The first narrow Knowledge check had two fixture-ordering failures because a test reused an
already evaluated generation; its sequence was corrected without weakening the guards,
and the final seven-file run above passed.

| Initially failing file | Correction and final evidence |
| --- | --- |
| `evals/operator/cross-module.test.ts` | Test-only synthetic-module entitlement registration; real production fail-closed behavior unchanged |
| `apps/api/tests/ads-module.test.ts` | Compare complete catalog-composed manifest rather than raw object identity |
| `apps/api/tests/cms-module.test.ts` | Same authoritative catalog expectation |
| `apps/api/tests/extensibility.integration.test.ts` | Same manifest composition expectation; fake module remains test-only |
| `apps/api/tests/issues-module.test.ts` | Same authoritative catalog expectation |
| `apps/api/tests/seo-core.integration.test.ts` | Preserve public `SEO_ENTITLEMENT_REQUIRED` HTTP error through a declared contribution mapping; canonical central gate remains unchanged |
| `apps/api/src/modules/seo/content-service.test.ts` | Persistence stubs include organization activation and current module rows; real access checks retained |
| `apps/web/src/modules/social/social.test.tsx` | Assert authoritative catalog name and description |
| `apps/web/src/platform/settings-center/sections/organization.test.tsx` | Assert module/license section visibility, including overview-only denial and authorized member-management visibility |

All seven skipped unit/integration tests belong to
`apps/api/tests/customer-context-n8n.integration.test.ts`. That opt-in suite requires a
separate local n8n executable/runtime (`CUSTOMER_CONTEXT_E2E_N8N=1`, `N8N_BIN`) and was not
provisioned. Its live integration path is not accepted by this run; ordinary customer-context
service, signature, rights and failure-path tests passed in the full suite.

Browser reconciliation: **93 passed / 48 explicitly skipped / 0 unresolved failures /
0 prerequisite-blocked cases** across **141 cases**. Each case and configuration exclusion
is recorded in [the browser matrix](MODULAR_ARCHITECTURE_V2_BROWSER.md), with two retained
synthetic screenshots. Skipped provider/feature fixtures are not passed browser evidence.

[Machine-readable aggregate and corrected-case evidence](modular-v2/test-results.json)
retains repository-relative file names, raw and reconciled counts and skip reasons. Raw
local logs: `/tmp/orbit-modular-full-final.log`, `/tmp/orbit-modular-full-final.json`,
`/tmp/orbit-modular-corrections-final.log`, `/tmp/orbit-modular-corrections-final.json`.

The earlier exploratory all-suite process was interrupted while integration fixes were
being made because it had cached pre-fix transforms. It is not counted as acceptance; the
complete run above and its final correction run provide the reconciled result.
