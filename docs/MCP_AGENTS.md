# Configured agents over MCP

The gateway exposes the configured agents under **Agents** and module-specific builders such as **Content → Blog & SEO agent**. Work orders for the Orbit Assistant use the separate `orbit_*_task` tools. Marketing assignments use the existing Marketing connector tools.

## Tools and consent

Every call names a `projectId`. Connect with explicit `orbit:agents` consent and the scope for the operation. In Orbit, the member must also have the native Agents permission and access to the agent's modules. The gateway checks the grant's project and module selection and applicable content scopes, including both configurations of a live agent and the frozen scope of a historical run. A narrower replacement grant cannot apply an older, broader proposal.

| Tools | Additional scope | Behavior |
| --- | --- | --- |
| `agent_catalog`, `agent_list`, `agent_get` | `orbit:read` | Read the available templates, tools and events, agent summaries, current configuration and version history. Pass `version` to `agent_get` for one historical version. |
| `agent_schedule_get` | `orbit:read` | Read lifecycle and scheduling readiness separately, with the next and overdue slots, last scheduler check, project due marker, and visible slot decisions. Dispatch counts cover this agent's visible scheduled jobs created in the last 24 hours. Use `nextCursor` as `before` to page older slots. Historical versions require the relevant module and content scopes. |
| `agent_draft_create`, `agent_draft_update` | `orbit:write` | A project owner saves a draft directly. Create from `templateKey`, `config`, both, or from `duplicateFromAgentId` alone. An update takes a complete `config` and the `expectedVersion` returned by `agent_get`. Existing active settings keep running while the draft is edited. |
| `agent_lifecycle_propose` | `orbit:propose` | A project owner requests `activate`, `pause`, `resume` or `disable`. Use the current `expectedVersion`. For activation, supply `configHash` from the saved `draftHash`. |
| `agent_run_list`, `agent_run_get` | `orbit:read` | Read execution status, errors, spending, timestamps and the outcome summary. List filters include `agentId` and `status`. Use `nextCursor` for the next page. |
| `agent_run_propose` | `orbit:propose` | An owner or a member who can run the agent requests `start`, `cancel` or `retry`. Start takes `agentId`, `expectedActivationVersion`, and an optional `goal` and `subject`. Cancel takes `workOrderId`. Retry takes `workOrderId` and the current `expectedActivationVersion`, and uses the original goal and subject. Retry applies to failed, blocked or canceled runs. Reconcile an unknown outcome before issuing a new run. |

Each write takes an `idempotencyKey`. Reuse it for a transport retry. An identical request returns the saved receipt or proposal, while a changed request using that key is refused. Draft creation returns the agent ID, version, status and draft hash. Saving an inactive draft creates no scheduled or manual execution.

## Decisions and execution

A lifecycle or run proposal returns an approval ID and a link to **Orbit → Decisions**. A project owner confirms that exact action. Orbit checks the caller's current membership and module permissions, the current connection grant, the affected agent version, and any applicable budget before applying the action. The existing worker enforces the active configuration, sponsor and requester rights, model routing, spending limits and downstream content approvals.

Use `orbit_action_status` to follow the request and `orbit_get_action_result` after consumption. For a start or retry receipt, pass the returned `workOrderId` to `agent_run_get`. Cancel stops work at the worker's next cancellation check. Provider calls already sent cannot be recalled.

## Rollout and rollback

- `ORBIT_MCP_AGENTS` defaults to `false`. Enable it with the native `ORBIT_AGENT_PLATFORM` and the existing MCP OAuth and gateway switches. Operations requiring an owner decision also need `ORBIT_MCP_PROPOSALS`. The native automation switch still controls whether schedule and event triggers dispatch.
- With release authorization, reconnect an explicitly scoped MCP client and check tool discovery. Verify the granted project's template catalog and a known agent read. To test changes, use an approved fixture and verify an inactive draft produces no run. Use a mocked provider for the full execution rehearsal.
- Set `ORBIT_MCP_AGENTS=false` for the API, worker and gateway to withdraw the tools and prevent approval of pending MCP agent operations. Already approved native runs and active configurations continue under their own Orbit controls. The web interface can pause or cancel them.
- Audit events retain operation IDs, decisions and hashes used for retries. The gateway omits raw agent tool steps and provider outputs from run reads. No database migration or provider credentials are needed.


Configured-agent run reads can include a versioned `delivery` object for templates with required artifacts. It carries a business state, an optional reason code and verified artifact references. The `status` field continues to describe the execution. Scheduling reads expose the latest delivery, latest verified artifact time and current test capacity when available. All these reads retain the agent and project visibility checks.
