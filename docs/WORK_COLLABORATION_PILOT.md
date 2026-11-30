# Team collaboration pilot (EOP #35)

Open **Work → Collaboration** in the project. The pilot covers a two-session Jour fixe, one confirmed decision becoming one project task, alternative intake from chat and webmail, project time, and a report a second member can reconcile.

## From the first invitation to the export

1. Choose **Create weekly series**, enter the first local start, IANA time zone and participants. The two weekly instances keep their own IDs across a change in UTC offset. The calendar and the minutes use the same session ID. A participant can accept or decline each instance. The organizer can reschedule one occurrence and give someone availability-only access. That person sees start and end times in the calendar and its ICS export. When notifications are enabled, the worker sends at most one reminder per session and skips people who declined.
2. Publish the minutes of the first session and record a decision with an assignee, due date and title suitable for the project's Work audience. Confirming the decision creates a normal Work task. Repeating the confirmation returns its existing ID. The minutes and task link to each other. Opening the source requires current meeting access. Open points from a published session appear at the next session until closed.
3. Search the project for the task title. The same search is available in the assistant opened with Ctrl/⌘+K, under the selected focus project. Work applies its task audience. Knowledge retrieves eligible facts and passages through its own project-scoped lexical search. Opening a result goes through the source view. Results, previews and counts are computed from the same authorized hits.
4. Open **Project time** on the task. Start a timer or enter minutes manually. The database allows one running timer per person across projects. The server timestamps start and stop and rounds down to whole minutes. Corrections require the current version and a reason. Correcting an approved entry removes its approval and records the previous duration. A Work owner can approve the corrected entry. The CSV includes approved entries on tasks the reader can access. Owners can export the project's eligible entries and other members can export their own.

## Other inputs

**Team chat.** Create a channel or a two-person direct conversation. Threads have an explicit audience within the parent conversation. Select recipients to mention. A message can be handed to Work after reviewing the title shared with the project. The message links to the task. The task links to the original message, whose membership check still applies. The live stream replays persisted messages by sequence. Leaving a room also removes access to its threads. Redis wake-ups carry the cursor and room reference. The fallback polls the same authorized replay path.

**Webmail.** A project owner selects a convertible mailbox and a project-granted `automation.v1` binding in **Mail intake for Work**. A new incoming subject beginning with `[Work]` proposes the remaining subject as a task title. The workflow receives the title, rule version and hashed message reference. The email body, addresses and attachments stay out of its payload. Finance-owned mailboxes, backlog, automated messages and Orbit echoes are excluded.

The inbound worker reserves the mailbox, rule version and message identity in the same transaction that registers the workflow run. A timeout remains visible as an uncertain outcome. A valid signed callback reconciles the original run. The reviewer approves or rejects the proposal. Rejection creates zero tasks. Repeating approval returns the same task. Disabling the rule stops new inputs. The existing signed workflow contract, email import and worker must be configured for live mail.

## Reconciliation for 30 October 2026

The acceptance fixture uses an isolated PostgreSQL database and synthetic project data. The fixture owner prepares the data. A second member with the editor role reads the report and checks all three values against the source records. **Project report** shows the date, source, calculation and unit, and offers a CSV. A reader with Finance access can follow all three source links.

| Metric | Independent evidence | Result |
| --- | --- | --- |
| Open Work tasks | Work overview contains one open task and one completed task at the cutoff. A task created later increases the current overview to two and the historical report stays at one. | **1 task** |
| Open receivables | Finance contains a USD 100.00 receivable and an allocated USD 30.00 payment by the cutoff. A subsequent USD 10.00 payment leaves that date's figure intact. | **USD 70.00** |
| Website sessions | The imported Matomo site-day record for Europe/Berlin holds 23 visits in `VisitsSummary.get`. Separate cases cover a missing record, an observed zero and an incomplete two-day range. | **23 sessions** |

Work counts the unarchived project-wide backlog, to-do, in-progress, blocked and in-review categories. Anonymous changes in this set allow reconstruction at the end of a UTC date. Dates before the start of historical coverage in an existing project show a gap. Finance uses booked receivables less dated allocations and open credits, expressed in the project base currency. The CSV preserves the exact amount in millionths of that currency. Matomo uses the site's reporting time zone and requires an unambiguous complete visit series. A gap has an empty CSV value. A measured zero exports as `0`. Finance read and export permissions apply separately.

## Acceptance and operation

The following automated cases can be rerun against a worktree-specific test database:

- `apps/api/tests/work-routes.integration.test.ts` exercises the Berlin transition on 23 and 30 October, the single-instance exception, one reminder, repeat confirmation, meeting access revocation and a time export of **17 + 25 = 42 minutes**.
- `apps/api/tests/automation-workflows.integration.test.ts` imports a synthetic RFC 822 message twice with different mailbox UIDs and checks the inbound job, proposal, rejection, signed callback, final handoff and grant revocation. Its transport double exercises the Orbit side of the n8n contract.
- `apps/api/tests/finance-reports.integration.test.ts` checks the table above and Finance visibility for another role. It also exercises 20 Work and Knowledge searches with a 95th-percentile target of two seconds and checks the results again after each source permission is revoked.
- `apps/api/tests/rls-matrix.integration.test.ts` seeds the new records in three projects across two organizations. The HTTP access matrix covers anonymous users and nonmembers.
- `apps/web/tests/work-collaboration.spec.ts` exercises the search and time export in Chromium, one timer from two browser tabs, the five widths from 320 to 2560 px, and room replay and revocation. Use `E2E_WORK=1`, a seeded local web stack with Work, module switching and the personal assistant enabled, and the stack's URL as `PLAYWRIGHT_BASE_URL`.

Deployment risk is high because the change adds tenant tables, grants and sensitive source adapters. The additive migration is `202611300001_work_collaboration`. Apply it and its grant script before starting the matching API and worker. The Work module requires both installation and project activation. Webmail rules default to disabled. Existing projects start recording Work count history at migration time.

Production requires the schema approval and deployment procedure in [the Coolify runbook](deployment/COOLIFY.md). To roll back, disable the mailbox rule, drain its worker and reconcile pending external runs before switching versions. Retain the additive tables, policies and grants with any existing tasks, minutes or proposal history. Review older code against the retained foreign keys before removing a referenced task.
