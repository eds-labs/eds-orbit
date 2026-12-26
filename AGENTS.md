# AGENTS.md — EDS Orbit

Address the user as Mario. Read this file when greeted with “Hallo”. Write project documentation and code comments in English. User communication may be in German.

## Routine changes

- Start with the requested outcome, the affected code or documents, and their nearest tests. Inspect the worktree and preserve concurrent edits. Follow existing patterns and keep the diff focused.
- Use the local environment by default. Low-risk changes include copy, cosmetic UI, documentation and tests with no impact on behavior, data flow, permissions or operations. A small change can still be high risk. Use [risk classification](.agentic/routing/risk-classification.md) when the category is uncertain.
- For low-risk work, proceed directly even if a few files are involved. Read only the guidance needed for the task. Use proportionate local checks as described in [.agentic/project-profile.yaml](.agentic/project-profile.yaml). For documentation, check affected references and the diff. For UI, verify the affected state and accessibility where applicable.
- For changes to behavior, contracts or multiple subsystems, make a short plan and consult the affected workflow, profile and rules. Cover changed behavior and regressions with relevant tests. Run the required project checks for broader changes and follow all applicable CI and release gates.

## Security and human approval (Menschliche Freigabe)

- Never expose secrets, private keys, tokens or real environment file contents. Preserve tenant isolation, authorization checks and project-scoped database access. Use isolated local test resources.
- Escalate sensitive changes involving auth, roles, tenants, migrations, personal data, billing, external writes, provider costs or production. Read the applicable risk, environment and specialist rules before implementation. High and critical risks require an assessment, test strategy, rollback plan and applicable security and data safety review.
- Explicit human approval is required before production deployments or migrations, irreversible data changes, secret/key/certificate changes, production auth or isolation changes, payment or billing changes, analytics involving personal data, new external providers, paid services or significant dependencies, and bypassing mandatory gates. Apply approval only to the described action. Production work also requires recovery verification, monitoring and post-deployment checks.
- The 2026-09-17 authorization covers local application auth/schema/policy code, isolated migrations, test credentials and required stack dependencies within that task. It does not extend to production or copying existing secrets.

## Open when relevant

- Orbit-specific architecture, support, MCP, ERP, Studio and delivery rules are in the [Orbit guide](.agentic/orbit-guide.md). Open the applicable sections only.
- Orbit web UI work uses [orbit-ui-ux](.agents/skills/orbit-ui-ux/SKILL.md). For ERP UI work in the skill's scope, also use [orbit-erp-ui](.agents/skills/orbit-erp-ui/SKILL.md). For any ERP task, consult the [ERP requirements catalog](docs/erp/requirements/README.md).
- Before integration tests in a worktree, follow the Orbit guide's isolated database and Redis setup. For delivery to `main`, check its delivery section and the current Coolify runbook before any push.

- Orbit product scope and acceptance: [product contract](docs/EDS_ORBIT_UNIFIED_CODEX_MASTER_v3.md), [implementation status](docs/IMPLEMENTATION_STATUS.md) and [requirements traceability](docs/REQUIREMENTS_TRACEABILITY.md). Read the relevant sections when the task affects a tracked requirement or milestone.
- Project settings and commands: [.agentic/project-profile.yaml](.agentic/project-profile.yaml). Confirm executable commands in the repository. Engineering, testing and security rules are in [.agentic/rules/](.agentic/rules/).
- Task guidance: [.agentic/environments/](.agentic/environments/), [.agentic/workflows/](.agentic/workflows/), [.agentic/quality-gates/](.agentic/quality-gates/) and domain rules such as [.agentic/security/](.agentic/security/) and [.agentic/database/](.agentic/database/). Read the relevant checklist for broader or sensitive work. Skills live in [.agents/skills/](.agents/skills/) and role guidance in [.agentic/agents/](.agentic/agents/).
- App profiles: [web](.agentic/app-profiles/web-frontend.md), [API](.agentic/app-profiles/backend-api.md), [SaaS](.agentic/app-profiles/fullstack-saas.md), [agents](.agentic/app-profiles/ai-agent-app.md), [data](.agentic/app-profiles/data-pipeline.md), [automation](.agentic/app-profiles/automation-script.md), [CLI](.agentic/app-profiles/cli-tool.md), [browser extensions](.agentic/app-profiles/browser-extension.md), [mobile](.agentic/app-profiles/mobile-app.md), [desktop](.agentic/app-profiles/desktop-app.md).
- For a new stack decision, use [stack selection](.agentic/routing/stack-selection.md), [.agentic/stack-presets/](.agentic/stack-presets/) and [.agentic/app-structures/](.agentic/app-structures/).

## Completion

For new or changed Orbit UI, use the [canonical primitives and patterns](docs/DESIGN_SYSTEM.md#canonical-primitives-and-patterns). Extend shared components for reusable variants. Keep business behavior in the owning module and configurable presentation in Studio.

For Orbit web changes, run the [design inventory](docs/DESIGN_SYSTEM.md#design-inventory-and-local-gate) and the [visual and accessibility checks](docs/DESIGN_SYSTEM.md#visual-and-accessibility-verification) that cover the affected surfaces. Review scoped exceptions and screenshot diffs with the delivery.

Let GitHub Actions run in the background. Report the latest known CI status and finish without polling or waiting unless the user asks to monitor CI or the next authorized step requires a passing result. Run the relevant local checks before finishing.

For routine changes, briefly state what changed and what was checked. Mention limitations that affect confidence. For high-risk or production work, also document the risk, environment, approval, validation, rollback and open issues.
