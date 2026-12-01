# Modular Architecture V2 — browser evidence

Date: 2026-12-01. Local isolated test acceptance only; no deployment or production migration.

## Final reconciled result

**93 distinct tests passed, 48 explicitly skipped, 0 remaining failures and 0 unexecuted tests caused by a failed prerequisite**, across 141 discovered cases (the existing 140 plus the new standalone Contracts case). The table below reconciles each test's latest execution; repeated successes are counted once. Skipped tests are not acceptance evidence.

The full generic run initially recorded 74 passed / 14 failed / 49 skipped / 3 not run in 11.4 minutes. A focused rerun recorded 28 passed / 2 failed / 2 skipped / 1 not run in 6.1 minutes. The remaining four cases passed in 30.7 seconds. Customer/shipping passed separately in 10.8 seconds. These intermediate failures are retained and explained below, rather than represented as a clean first run.

## Test environment and scope

- Dedicated worktree test database and synthetic users/projects; existing data was not truncated.
- API/Next used ports 4381/4380; Customer Portal/Logistics used the existing synthetic EOP37 fixture on 4371/4370.
- Execution mode `test`, external writes disabled, bootstrap OpenAI/Anthropic and SMTP credentials removed, synthetic encryption/auth keys. API/worker `fetch` rejected non-loopback hosts.
- The generic worker used a unique `orbit-modular-browser-20261201` queue namespace and publisher ID, with a workspace allowlist containing only the synthetic browser workspace. Marketing drafts used the existing deterministic test handler; the full approval/publication flow ended in `published_test`.
- EOP37 used `FixtureCarrier`, including a deliberately lost booking response, and no worker or real carrier call.
- All browser API, Next and worker processes were stopped after acceptance. No listeners remained on 4370, 4371, 4380 or 4381 before the final coordinated build.

## Intermediate failures and resolutions

- Chat/Workspace tests hardcoded the default localhost origin. Their request origin now follows `PLAYWRIGHT_BASE_URL`; the real CSRF guard remains enforced.
- Finance's fixture used full CRM management while only Finance was enabled. It now creates the permitted name-only partner reference through `/finance/partner-references`, retaining independent Finance coverage.
- Navigation and home tests assumed only Marketing and Knowledge were active. Required groups/cards still retain their order and links; additional cards must belong to active authorized modules and have unique IDs. Exact Project labels distinguish the technical group from Project management.
- Issues used a label selector matching both the Status region and its combobox; it now addresses the combobox. Its repeated reload polling cancelled its own reads, so it now navigates once and waits for the rendered state. The complete issue/task/deployment/release flow passed.
- A Postiz test searched all page options for FamilyPlan and matched a project created by another test. Its channel assertions now target the draft dialog.
- Earlier scoped runs corrected stale Collaboration SSE/search paths, an unscoped equipment assertion, missing local Assistant/administration flags and the equipment/Marketing API namespace collision. The final equipment API is `/assets/equipment`; existing Marketing assets paths retain their meaning.

## Direct extraction coverage

- Work-disabled HR, Assets, Quality and Collaboration: canonical and legacy links with query/hash preservation across 320, 390, 759, 761, 1280 and 2560 px (24 populated views).
- Organization activation and internal entitlement display at 320, 390, 1280 and 2560 px.
- Standalone Contracts without CRM/Finance: approved text revision without attachment, managed subscription, 390 and 320 px overflow checks. The 320 px screenshot was visually inspected; long holder identifiers wrap within the card.
- Sales/Inventory/Finance: accept five, deliver/invoice three, repeat idempotent handoff, PDF; HR correction approval, equipment assignment/return, Quality corrective task; 30 responsive views.
- Customer Portal/Logistics: resume uncertain label booking, tracking/return, invited account setup, released document access and immediate revocation in an open external session.
- Existing Work: initiatives, tasks, comments, board, overview and responsive long labels. Collaboration: meeting-to-task, project search, concurrent timers, approval/CSV, bounded SSE replay and immediate room access loss.

## Local artifacts

Logs: `/tmp/orbit-modular-browser-full.log`, `/tmp/orbit-modular-browser-retries.log`, `/tmp/orbit-modular-browser-last.log`, `/tmp/orbit-modular-browser-customer-shipping.log`.

Screenshots/traces are ignored local artifacts under `.runtime/playwright-full-modular/`, `.runtime/playwright-modular-retries/`, `.runtime/playwright-modular-last/`, `.runtime/playwright-modular-customer-shipping/` and the earlier `.runtime/playwright-modular-final/`. Machine-readable reconciled status is `.runtime/modular-browser-results.json`. No credentials or fixture invitation tokens are included in this document.

## Per-test final status

Skipped cases require their own feature configuration or purpose-built fixture (ChatKit, CMS, Creative Studio, Home Widgets, Knowledge workspace, Marketing agent/plans/reports/navigation, MCP tasks, optional AI defaults/connections, Social and Support). Their skip declarations were retained. No case below marked skipped should be inferred to have passed from unit/integration coverage.

| Status  | Spec                           | Test                                                                                                                                            |
| ------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| passed  | administration.spec.ts         | system administration › invite, accept with an own password, deactivate                                                                         |
| passed  | appearance.spec.ts             | chooses Light, Dark or System and keeps the preference across reloads                                                                           |
| passed  | approval-layout.spec.ts        | keeps the draft preview and both channel actions inside the approval panel                                                                      |
| passed  | assistant-panel.spec.ts        | the bubble opens the panel, streams an answer and opens a linked record                                                                         |
| passed  | assistant-panel.spec.ts        | on a phone the bubble stays above the bottom bar without horizontal scroll                                                                      |
| passed  | chat.spec.ts                   | private chat blocks without a paid mandate and resumes after reload and project switch                                                          |
| passed  | chat.spec.ts                   | renders streamed text, action states, source links and cancellation                                                                             |
| passed  | chat.spec.ts                   | fits a 390px phone: no sideways scroll, composer between the bars                                                                               |
| passed  | chat.spec.ts                   | starts a content package with one click and shows both drafts                                                                                   |
| passed  | chat.spec.ts                   | owner approves the package image's rights and attaches it to one draft                                                                          |
| passed  | chat.spec.ts                   | cancels a scheduled package post and reports a handed-over one honestly                                                                         |
| passed  | chat.spec.ts                   | cancels a running content package and shows what stopped                                                                                        |
| passed  | chat.spec.ts                   | owner approves an editor's package image from the approvals inbox                                                                               |
| passed  | chat.spec.ts                   | owner schedules an exact package post from the approvals inbox                                                                                  |
| passed  | chat.spec.ts                   | Postiz owner selects exact channels for the current project                                                                                     |
| skipped | chatkit.spec.ts                | sends, projects streaming results and opens existing card review                                                                                |
| skipped | chatkit.spec.ts                | keeps a personal draft through settings loading, panel reopen and full page                                                                     |
| skipped | chatkit.spec.ts                | cancel uses the existing run endpoint and flag off restores the existing UI                                                                     |
| skipped | chatkit.spec.ts                | fits small screens and follows Orbit appearance                                                                                                 |
| skipped | chatkit.spec.ts                | creates one first turn and recovers saved output after a disconnected stream                                                                    |
| skipped | chatkit.spec.ts                | offers the existing chat when the SDK cannot load                                                                                               |
| skipped | chatkit.spec.ts                | keeps the personal budget guidance and disabled composer                                                                                        |
| passed  | cms-agent.spec.ts              | Blog agent setup uses project 1's website and languages and saves only a draft                                                                  |
| passed  | cms-agent.spec.ts              | Blog agent setup uses project 2's website and languages and saves only a draft                                                                  |
| skipped | cms.spec.ts                    | owner publishes, schedules, restores and withdraws an article                                                                                   |
| skipped | cms.spec.ts                    | an editor's publication waits for the owner under Decisions                                                                                     |
| passed  | company-data.spec.ts           | an owner maintains company data only for the selected project                                                                                   |
| skipped | creative-studio.spec.ts        | owner builds a brand kit, produces a feature highlight from a screenshot, switches the variant and attaches it                                  |
| passed  | customer-shipping.spec.ts      | recovers the label, tracks a return and revokes a document in an open external customer session                                                 |
| passed  | finance.spec.ts                | upload to booking, payment and export, on desktop and mobile                                                                                    |
| passed  | finance.spec.ts                | a foreign-currency document asks for the rate after FX_RATE_MISSING                                                                             |
| passed  | finance.spec.ts                | a version conflict between two pages is recovered with Reload                                                                                   |
| skipped | home-widgets.spec.ts           | catalog, mouse and keyboard placement, device sync, and module gating                                                                           |
| skipped | home-widgets.spec.ts           | failed and concurrent saves leave the draft on screen                                                                                           |
| skipped | home-widgets.spec.ts           | module widgets load data only when placed                                                                                                       |
| skipped | home-widgets.spec.ts           | uses the full desktop width and previews the selected readable inbox                                                                            |
| passed  | issues.spec.ts                 | report, merge the duplicate, task, deployment and release                                                                                       |
| passed  | issues.spec.ts                 | the overview shows the figures                                                                                                                  |
| passed  | knowledge-layout.spec.ts       | keeps German knowledge status and index actions readable on a phone                                                                             |
| skipped | knowledge-workspace.spec.ts    | desktop › creates, reviews and traces project knowledge without JSON                                                                            |
| skipped | knowledge-workspace.spec.ts    | mobile › creates, reviews and traces project knowledge without JSON                                                                             |
| skipped | knowledge-workspace.spec.ts    | Knowledge pilot › submits a cited statement and opens the exact review on a small screen                                                        |
| skipped | marketing-agent-v2.spec.ts     | approval mode remains explicit in management and the confirmation card after reload, on desktop and mobile                                      |
| passed  | marketing-matomo.spec.ts       | shows separate Matomo reports and accessible daily values at desktop and mobile widths                                                          |
| skipped | marketing-navigation.spec.ts   | project → assistant → plan → pending review at 1280px                                                                                           |
| skipped | marketing-navigation.spec.ts   | project → assistant → plan → pending review at 390px                                                                                            |
| skipped | marketing-navigation.spec.ts   | Marketing disabled preserves pending Support app approvals                                                                                      |
| skipped | marketing-navigation.spec.ts   | server-advertised Marketing viewer access                                                                                                       |
| skipped | marketing-navigation.spec.ts   | server-advertised Marketing hidden access                                                                                                       |
| skipped | marketing-plans.spec.ts        | strategy survives chat closure; exact owner activation and pause remain separate                                                                |
| skipped | marketing-reports.spec.ts      | saved periodic evidence, owner receipt and proposed revision survive reload                                                                     |
| passed  | matomo-sync.spec.ts            | queues a historical Matomo import and displays dated coverage on mobile                                                                         |
| skipped | mcp-work-orders.spec.ts        | native work-order history, exact approval and mobile cancellation                                                                               |
| passed  | mobile-marketing-lists.spec.ts | missions and grouped content use readable mobile rows                                                                                           |
| passed  | mobile-marketing-lists.spec.ts | social calendar prefers a dated list on phones and honors explicit month links                                                                  |
| passed  | modular-work.spec.ts           | independent operational modules retain canonical and bookmarked mobile routes with Work off                                                     |
| passed  | modular-work.spec.ts           | organization module administration separates activation from project access                                                                     |
| passed  | navigation.spec.ts             | pickers, project home and every page have their own URL                                                                                         |
| passed  | navigation.spec.ts             | legacy paths redirect, unknown paths say so                                                                                                     |
| passed  | navigation.spec.ts             | home prompt opens the chat without sending, 390px, keyboard and German                                                                          |
| passed  | navigation.spec.ts             | sidebar groups collapse and stay collapsed after reload                                                                                         |
| passed  | navigation.spec.ts             | navigating to a page opens its collapsed group                                                                                                  |
| passed  | navigation.spec.ts             | mobile bar shows Home, Chat and two module entries plus More                                                                                    |
| skipped | navigation.spec.ts             | support group lists Overview, Tickets, Contacts and Statistics                                                                                  |
| passed  | provider-notices.spec.ts       | explains provider failures and keeps their timestamps readable on narrow screens                                                                |
| passed  | responsive-polish.spec.ts      | project pages use the dashboard's content width and left edge                                                                                   |
| passed  | responsive-polish.spec.ts      | settings and account content span the standalone page                                                                                           |
| passed  | responsive-polish.spec.ts      | mobile drawer keeps focus inside and restores the trigger when it closes                                                                        |
| skipped | responsive-polish.spec.ts      | long CMS titles fit on phones and open the article editor                                                                                       |
| skipped | responsive-polish.spec.ts      | organization integration rows stay within the phone viewport                                                                                    |
| skipped | responsive-polish.spec.ts      | the brand screen handles a project without a marketing profile                                                                                  |
| skipped | responsive-polish.spec.ts      | long Postiz account names scroll inside the mapping table                                                                                       |
| passed  | sales-operations.spec.ts       | accepts five, delivers and invoices three, repeats Finance handoff and exercises operations in the native shell                                 |
| passed  | seo.spec.ts                    | owner connects, adds a second website and links a property                                                                                      |
| passed  | seo.spec.ts                    | SEO remains available with Marketing off and reports stay inside the mobile layout                                                              |
| passed  | seo.spec.ts                    | a deep link never loads data when SEO is disabled                                                                                               |
| passed  | seo.spec.ts                    | a deep link never loads data when SEO is inaccessible                                                                                           |
| passed  | seo.spec.ts                    | overview displays stored data and discloses missing coverage                                                                                    |
| passed  | seo.spec.ts                    | owner filters recommendations, reviews evidence and updates a recommendation                                                                    |
| passed  | seo.spec.ts                    | audit review is read-only until the owner explicitly requests a crawl                                                                           |
| passed  | seo.spec.ts                    | project owner can set automation without enabling search query retention                                                                        |
| passed  | seo.spec.ts                    | all SEO views fit both the narrow and full-width shell                                                                                          |
| passed  | seo.spec.ts                    | linked CMS content shows revision performance and opt-in query rows                                                                             |
| passed  | seo.spec.ts                    | an audit finding proposes a task with its saved run ID                                                                                          |
| skipped | settings-center-ai.spec.ts     | settings center AI area › stored AI configuration is identical before and after opening every AI section                                        |
| skipped | settings-center-ai.spec.ts     | settings center AI area › an organization owner sets the standard; a project owner sees it inherited and can only switch                        |
| skipped | settings-center-ai.spec.ts     | settings center AI area › the organization's projects list shows the project as following                                                       |
| skipped | settings-center-ai.spec.ts     | settings center AI area › the assistant budget anchor still works                                                                               |
| passed  | settings-center-ai.spec.ts     | settings center AI area › works on a phone                                                                                                      |
| passed  | settings-center-on.spec.ts     | settings center as the one settings surface › every old address opens its section of the center                                                 |
| passed  | settings-center-on.spec.ts     | settings center as the one settings surface › opening old addresses writes nothing                                                              |
| passed  | settings-center-on.spec.ts     | settings center as the one settings surface › legacy addresses without a project land in the last project's center                              |
| passed  | settings-center-on.spec.ts     | settings center as the one settings surface › the Google Drive return opens the project's Drive section                                         |
| passed  | settings-center-on.spec.ts     | settings center as the one settings surface › an old address of a project the member does not have shows no page of it                          |
| passed  | settings-center-on.spec.ts     | settings center as the one settings surface › an old address whose capabilities request failed offers Try again                                 |
| skipped | settings-center-on.spec.ts     | settings center as the one settings surface › a module settings address of a module that is off says the settings are not available             |
| passed  | settings-center-on.spec.ts     | settings center as the one settings surface › the user menu and the sidebar offer one entry                                                     |
| passed  | settings-center-on.spec.ts     | settings center as the one settings surface › a module group's Settings link opens the module's section                                         |
| skipped | settings-center-on.spec.ts     | settings center as the one settings surface › an old address reached on the client from a center page decides on its own search and hash        |
| passed  | settings-center-on.spec.ts     | settings center as the one settings surface › a client navigation that waits for its location keeps the assistant mounted                       |
| skipped | settings-center-on.spec.ts     | settings center as the one settings surface › an attention link opens the center                                                                |
| passed  | settings-center-on.spec.ts     | settings center as the one settings surface › a member who may not open the target lands on what they may open                                  |
| passed  | settings-center-on.spec.ts     | settings center as the one settings surface › public access lists keys and the profile section has no keys button                               |
| skipped | settings-center-on.spec.ts     | settings center as the one settings surface › the Social accounts page shows state and a link                                                   |
| passed  | settings-center.spec.ts        | settings center › reaches the four scopes through the account menu and the switcher                                                             |
| passed  | settings-center.spec.ts        | settings center › opens a section by address and marks it                                                                                       |
| passed  | settings-center.spec.ts        | settings center › searches settings                                                                                                             |
| passed  | settings-center.spec.ts        | settings center › refuses a foreign project, a foreign organization and an unknown section                                                      |
| passed  | settings-center.spec.ts        | settings center › hides a disabled module's settings                                                                                            |
| passed  | settings-center.spec.ts        | settings center › works on a phone                                                                                                              |
| passed  | settings-center.spec.ts        | settings center › is keyboard operable                                                                                                          |
| passed  | settings-center.spec.ts        | settings center › reads in German                                                                                                               |
| passed  | settings-center.spec.ts        | settings center › asks an administrator before granting a role (D-8)                                                                            |
| passed  | settings-center.spec.ts        | settings center › opens Integrations on the catalog in each scope                                                                               |
| passed  | settings-center.spec.ts        | settings center › never offers a setup for a planned provider or another scope's provider                                                       |
| skipped | settings-center.spec.ts        | settings center › sets up a Matomo connection from the organization to the project                                                              |
| skipped | settings-center.spec.ts        | settings center › grants a system connection to an organization and from there to a project                                                     |
| skipped | settings-center.spec.ts        | settings center › shows states in words and never the stored key                                                                                |
| passed  | settings-center.spec.ts        | settings center › hides a disabled module's integration section                                                                                 |
| passed  | settings-center.spec.ts        | settings center › returns from Google Drive into the connected project                                                                          |
| skipped | social-calendar.spec.ts        | owner moves an approved post, an editor's move goes back to approval                                                                            |
| skipped | social-calendar.spec.ts        | a move into the hour the clocks skip offers the next valid time                                                                                 |
| skipped | social-calendar.spec.ts        | the narrow calendar scrolls within the content area and offers list view                                                                        |
| skipped | support-widget.spec.ts         | a visitor on another origin chats with an agent                                                                                                 |
| skipped | support-widget.spec.ts         | the host page keeps working when Orbit is unreachable (H05)                                                                                     |
| passed  | work-collaboration.spec.ts     | confirms a meeting, finds the task and approves time from two browser tabs                                                                      |
| passed  | work-collaboration.spec.ts     | clears an open room after leaving and resumes three messages in order                                                                           |
| passed  | work.spec.ts                   | initiative, task, comment, board move and my tasks                                                                                              |
| passed  | work.spec.ts                   | the overview shows the figures and links to the board                                                                                           |
| passed  | work.spec.ts                   | long initiative names keep board and tasks within the viewport                                                                                  |
| passed  | workspace.spec.ts              | Authenticated Orbit workspace, real local API › knowledge → mission → review → approved test publication → revoke, with actual persistent state |
| passed  | workspace.spec.ts              | Authenticated Orbit workspace, real local API › 390px responsive, keyboard forms, locale and safe errors                                        |
| passed  | workspace.spec.ts              | Authenticated Orbit workspace, real local API › viewer sees read-only controls and server rejects writes                                        |
| passed  | workspace.spec.ts              | editable local brief, private community groups, calendar blocks and owner operator boundaries                                                   |
| passed  | workspace.spec.ts              | marketing cleanup keeps the preview and undo through list reloads                                                                               |
| passed  | workspace.spec.ts              | managed index refresh starts in one click and automation is a separate opt-in                                                                   |
| passed  | workspace.spec.ts              | index activation is offered only after evaluation                                                                                               |
| passed  | workspace.spec.ts              | OpenAI configuration loads a persisted rate card into the settings form                                                                         |
| skipped | workspace.spec.ts              | an old support notification link opens the ticket                                                                                               |
| passed  | workspace.spec.ts              | the home shows the module cards and each leads to its overview                                                                                  |
| passed  | modular-contracts.spec.ts      | creates and approves a standalone contract without CRM or Finance activation                                                                    |

## Retained visual evidence

Representative synthetic screenshots were visually reviewed and retained in this repository:
[Assets at 320px](modular-v2/assets-320.png) and
[standalone Contracts at 390px](modular-v2/contracts-390.png).
The complete viewport matrices remain in the local artifact directories above. The final
Contracts test also passed 320px without horizontal overflow; the synthetic holder identifier
wraps within the card. These are browser screenshots, not physical-device acceptance.
