# Agent platform (configured agents)

User and operator guide for the agent platform of [ADR 0021](adr/0021-agent-platform.md). Not to be confused with the repository's root `AGENTS.md` (instructions for coding agents). Plans: [architecture](plans/agent-platform-architecture.md), [Phase 1](plans/agent-platform-phase-1.md).

State (2026-11-05): Phases 1 to 4 are implemented on branch `claude/agent-platform-architecture-128114`. They are not merged, not deployed, and all flags are off by default. Phase 2 adds the Support agent, the reference template ([SUPPORT.md](SUPPORT.md), "Support agent"). Phase 3 adds the personal Orbit Assistant, which delegates to agents, and Phase 4 adds proactive notices and voice ([ORBIT_ASSISTANT.md](ORBIT_ASSISTANT.md)).

## What it is

Project owners configure their own **agents** (*Agenten*): versioned definitions that name registry tools, modules, an autonomy mode, limits, a budget and triggers. An agent's work is a durable **work order** (*Ausführung*), run by the Orbit worker on the existing model loop, tool registry, approvals and budgets. There is no second runtime, approval system or chat backend.

An agent never has rights of its own:
- It acts **on behalf of its sponsor**, the owner who activated its current version.
- A manual run also acts for its **requester**.
- Every tool call is authorized again against the agent's frozen allowlist, the sponsor's current rights and the requester's current rights.
- A lost right, a paused agent or a newly activated version stops the run at the next call (`AGENT_PRINCIPAL_FORBIDDEN`, `AGENT_NOT_ACTIVE`, `AGENT_VERSION_CHANGED`).

## Roles (D-03)

| Action | Owner | Editor | Viewer |
|---|---|---|---|
| See agents and executions (`platform.agents.read`) | yes | yes | no |
| Start a manual run, cancel, retry (`platform.agents.run`) | yes | yes, if editor in every module of the agent | no |
| Create, edit the draft, duplicate, activate, pause, resume, disable (`platform.agents.manage`) | yes | no | no |

Reading an agent or an execution also needs read access to every module the agent names, because results can contain module data.

Configured agents are also available through [the MCP agent management tools](MCP_AGENTS.md).

## Definitions: draft and active

- An agent holds an **active** configuration (what runs) and a **draft** (the working copy). Edits change only the draft, so an active agent keeps running unchanged while it is edited.
- **Activation** is owner-only and bound to the draft shown: the request carries the agent's `version` and the draft's `configHash`.
  - The activating owner becomes the sponsor, and the activation version counts up.
  - Every work order records the activation version and hash.
- Saving and activation check the configuration against what exists and what the member may grant:
  - grantable tools in the named modules;
  - template guard rules;
  - declared event types;
  - named delegates in the project;
  - a verified model;
  - entitlements.
- At activation, the month ceilings of all active agents together must fit the monthly limit of the project's AI spending authority (`AGENT_BUDGET_EXCEEDS_PROJECT`).

## Tools agents can use

A tool reaches agents only through an explicit, reviewed opt-in: `exposure.agent` with an object output schema and a builder catalogue entry (English and German title and summary). Operation tools set `agent: {title, summary}` in `readOperation`/`approvedOperation`.

Phase 1 exposes:
- **Reads:** Work (initiatives, task search, task, progress), Issues (search, issue, figures, duplicates), Knowledge (sources, verified facts) and Marketing (campaigns, content drafts, performance).
- **Internal proposals:** propose a task comment, propose tasks, propose an issue report, propose a fact.

Phase 2 adds the Support tools listed in [SUPPORT.md](SUPPORT.md) ("Support agent"). `support_list_tickets` is deliberately not offered: an agent works the ticket it was started for. A tool may set `agentMinMode` to be usable from a lower mode than its risk implies; Support's paid triage and draft tools, which only store suggestions, run from mode `draft`.

**Provider allow-list per data class (D-11).** A catalogue entry may declare `dataClass: "customer_personal"`. An agent whose tools include one runs its own model calls only on an allowed provider, and the Support pipelines check every call: OpenAI only (`platform/ai/data-class.ts`, a code constant). Otherwise the call is refused before anything is reserved (`AGENT_PROVIDER_NOT_ALLOWED_FOR_DATA`; the work order ends `blocked`).

**Paid tools inside a turn.** A tool that makes its own paid call during an agent's turn gets the work order's budget through the agent execution context: it reserves under the work order's run key, is attributed to the agent and passes the same run and month ceiling check.

Modes:
- `read`: read tools only.
- `draft`: reads and proposals.
- `execute`: also internal writes (W0).

Proposals become ActionRequests that name the agent (`requestedBy.kind = "agent"` with `agentId`, `agentVersion`, `workOrderId` and the requester). This attribution is made centrally, whatever requester a tool itself passes.

## Approvals and mandates

- A person decides every proposal, unless an owner granted an agent mandate (ADR 0019) whose **agents channel names this agent**.
- A mandate covers the agent only while it is active at the version the request was made with, and only while `ORBIT_AGENT_PLATFORM` is on.
- External effects (customer replies, publishing, deletion, money, governance) are never mandatable.
- When the decision is made, the sponsor's **and** the requester's current rights are checked again.

## Work orders

| Origin | Started by | Idempotency |
|---|---|---|
| `manual` | An owner or editor (the click is the start confirmation, D-06) | `agent:<id>:manual:<requestId>` |
| `schedule` | Daily, weekly or interval slots with durable decisions and a bounded recovery policy | `agent:<id>:slot:<iso>` |
| `event` | A module-declared triggerable event matching the trigger's filter; events caused by agents never start agents | `agent:<id>:evt:<eventId>`, plus one open work order per agent and subject |

Each work order is one bounded turn on the task host:
- the configured model-call and tool-call limits;
- a wall-time limit;
- the run ceiling and the agent's month ceiling, checked before every reservation;
- the project's spending authority and budgets, enforced by `reserve` as for every paid call.

Spend is attributed to the agent (`BudgetReservation.agentId`). Reaching the month ceiling sets the agent to `budget_exhausted`.

The history keeps:
- origin, on whose behalf, and the frozen allowlist;
- the step log: tool, risk and outcome code, never arguments or results;
- cost, the redacted result summary, the ActionRequests the work order created, and the error code;
- actual model, function-tool and hosted-search counts and their configured limits;
- for scheduled templates with a required deliverable, a versioned delivery state and scoped artifact receipts. The execution status still records the technical completion. A blocked deliverable activates the failure notice and the execution can be inspected with a test retry.

Recovery:
- A crash before any paid call starts the work order over.
- A crash after a call was sent ends it as `outcome_unknown`; nothing is sent again.
- A failed work order sends the sponsor one in-app notice per agent, error code and UTC day. No model is called.

## Scheduling status and recovery

Lifecycle and scheduling readiness are independent. The scheduler evaluates the active configuration and its latest uninterrupted activation interval. It uses ISO weekdays and the project timezone for calendar schedules. A daylight-saving gap uses the first valid minute. A repeated local time uses its earlier instant. Intervals use UTC epoch multiples. Paused periods and draft changes cannot authorize a scheduled run. A project timezone change takes effect from the time of the change and does not apply the new zone to earlier slots.

Activation of an automatic trigger requires the agent platform, its applicable automation flag and the matching entitlements. A manual-only agent can be active with the platform flag alone. Existing active configurations retain their lifecycle when a flag or entitlement blocks automation.

| Recovery policy | Eligible late work |
| --- | --- |
| Omitted on legacy definitions | One recent slot within the existing two-hour recovery window |
| `skip` | Regular scheduling within the 15-minute delivery tolerance |
| `latest_once` | The latest eligible late slot within the configured maximum age |
| `bounded_all` | Up to the configured count of recent late slots within the configured maximum age |

The configured maximum age is 15–1,440 minutes and the configured count is 1–3. Late recovery still uses the agent's UTC daily count, concurrency, monthly ceiling, sponsor and module authority, and project spending mandate. A newly tracked legacy agent's first pass treats older outstanding slots as historical decisions. The first regular tick can evaluate a slot within the 15-minute tolerance. The cursor drains older history from the current eligible interval in bounded batches. Already recorded decisions stay visible across stops and version changes. Earlier eligible slots that were never observed before the interval closed cannot be reconstructed by this cursor.

Project-scoped schedule history stores the planned UTC timestamp and zone, activation version, decision, observation time, reason, retry hint and any work order link. The project, agent and planned UTC time identify a slot across activation versions. A `missed` slot reached the end of its recovery window, a `blocked` slot met an authority or capacity guard, and a `skipped` slot was excluded by policy or by the end of its active interval. `queued` and `recovered` link to the normal execution record. Execution start, result and possible failure are recorded on that work order. Each recovered order carries the original planned slot and zone independently of the actual start.

When adding a scheduled or event-triggered template, define the required result and its trusted evidence. Exercise a successful run, an exhausted limit, an interrupted effect and a legitimate no-work or human-decision path with the real work-order handler and a scripted provider.

Scheduled starts and test starts share the existing UTC-day count. Within that cap, native tests leave capacity for eligible slots still due before the next UTC reset. Scheduling history exposes remaining test starts, reserved capacity, reset time, latest delivery and the last verified artifact time. An ambiguous transmitted call remains fenced for reconciliation. Verified draft receipts recorded before an interruption remain visible.

The agent list reports scheduling readiness. Detail and history use `GET /api/projects/:projectId/agents/:id/scheduling` with `limit` and an ISO `before` cursor. MCP has the scoped [agent scheduling read](MCP_AGENTS.md). Member notifications are delivered after planning through the existing notification preferences. See the [scheduler recovery runbook](deployment/AGENT_SCHEDULER_RECOVERY.md) for the independent health probe and the December incident.

## Delegation limits (D-07)

Depth at most 2, at most 10 children per work order, at most 3 running work orders per project (configurable), no cycles, named targets only, and each child stays within the parent's tools, modules, mode, knowledge and remaining ceiling. The rules are in `platform/agents/work-orders/delegation.ts`. Phase 3 connects them to the personal assistant.

## Subjects and erasure

A work order may name a subject (`subjectType`, `subjectId`), such as `support.ticket`. A module that deletes the subject calls `deleteWorkOrdersForSubject` in the same transaction: the work orders, their children and their agent runs go with it. ActionRequests and reservations stay as recorded.

## Configuration

| Variable | Default | Effect |
|---|---|---|
| `ORBIT_AGENT_PLATFORM` | `false` | Routes, builder, manual runs, execution. Off: every agent route answers 404, queued work orders end `blocked AGENT_PLATFORM_DISABLED`. |
| `ORBIT_AGENT_AUTOMATION` | `false` | Enables schedule and event triggers together. |
| `ORBIT_AGENT_SCHEDULE_AUTOMATION` | `false` | Enables schedule triggers independently of event triggers. |
| `AGENT_WORK_CONCURRENCY` | `2` | Parallel agent work orders per worker process. |
| `AGENT_WORK_PROJECT_CONCURRENCY` | `3` | Running work orders per project. |

Entitlements (`platform/entitlements/`) return "unlimited" by default. A SaaS plan resolver can later limit agents, automation, trigger kinds, modules and models without code changes at the enforcement points.

## API

All routes are under `/api/projects/:projectId`:
- `GET` and `POST /agents`;
- `GET /agents/catalog`, `GET /agents/templates`;
- `GET` and `PATCH /agents/:id`;
- `POST /agents/:id/{duplicate,activate,pause,resume,disable}`;
- `GET /agents/:id/versions[/:version]`;
- `POST /agents/:id/runs`;
- `GET /agent-work-orders[/:id]`;
- `POST /agent-work-orders/:id/{cancel,retry}`.

The organization overview uses `GET /api/agents/summary`: per-project counts only, never another project's content.

## Retention

- Finished work-order trees are purged 90 days after they finish; `AgentRun`/`AgentSpan` rows after 180 days. A shorter project retention period purges earlier.
- Both run through the existing owner retention action. No periodic purge was added, because it would delete existing production telemetry without an owner action.

## Rollout runbook

1. The migrations `202611040001_agent_platform`, `202611040002_support_inbox_agent_mode`, `202611040003_personal_space`, `202611040004_chat_notice_role`, `202611050001_notification_dedupe` and `202611050002_ai_price_units` are additive. Approve their schema hash in Coolify **before** the `main` push that deploys them (`docs/deployment/COOLIFY.md`). The hash computed locally for this branch (all six migrations, on `main` `469b1dae`) was `f641f3f978fa15b05d4b750000be02b1cf4d846cd11f1445152317335cd5b234`; recompute it with `sh scripts/check-pve-schema.sh --print-hash` after rebasing onto the current `main`.
2. Deploy with both flags off. Nothing changes for users.
3. Switch `ORBIT_AGENT_PLATFORM` on, still in a test project only. A first real run costs money and needs Mario's approval (at most USD 0.50).
4. Enable `ORBIT_AGENT_SCHEDULE_AUTOMATION` for schedules alone. Use `ORBIT_AGENT_AUTOMATION` only when both schedule and event triggers are approved.
5. Support agent (Phase 2): before deploying, check that no project routes `support_triage`, `support_draft` or `agent_custom` to Anthropic (D-11 would refuse those calls). Then one synthetic test inbox in `agent` mode, a paid live eval within its cap (Mario's approval), and Mario's go for a real inbox.

Rollback: switch the flags off. Routes answer 404, triggers stop, and stored definitions and work orders stay inert. The table and column stay.
