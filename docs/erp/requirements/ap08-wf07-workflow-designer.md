# AP08-WF.07 ERP workflow designer

Open **ERP → Administration → Workflows** to create, simulate and publish a
guided workflow. The definition editor uses Orbit components and the existing
dnd kit dependency. Users can insert actions from the palette, reorder them
within or between branches, and configure each action in the settings panel.
Keyboard controls also expose insertion, movement and removal.

## Definitions and execution

A guided definition contains ordered action and condition nodes. Each condition
has Yes and No arms. The parent sequence continues after the selected arm,
so shared actions only need to be configured once. Conditions compare the
shipping method, sales channel or payment method. At most two condition blocks
can be nested, and a definition can contain at most 64 nodes. Sibling
conditions and their shared continuation can be repeated within that limit.

The editor shows issues by node. The server validates path ordering,
duplicate actions and IDs, empty paths, and prerequisites supplied on only
some paths. It also distinguishes actions that must check an existing native
document. Definitions require a successful validation before publication.
Existing linear definitions remain supported. An administrator can create a
guided draft from the linear action order. Publishing creates a new immutable
version.

The WF.06 engine resolves the branch on start using scoped Sales order and
delivery evidence. The run stores the published version and decision trace in
existing JSON fields. Missing facts leave the run waiting before any action
or queued job. Once an operator resolves the missing data and resumes, a
complete path is recorded. Later retries reuse the recorded path and the
native idempotency keys. Delivery-bound triggers retain their concrete
delivery, and choosing between multiple deliveries remains explicit.

Simulation uses the same path rules with read-only checks. It shows which
prerequisites exist and which preceding actions are expected to provide.
Actual actions revalidate order, stock, packaging, carrier and Finance
requirements at execution. The run detail uses the pinned version and shows
selected and skipped branches, progress, attempts, results and existing WF.06
approval and reconciliation controls.

## Templates

The template picker copies six definitions into inactive drafts. Choose
project-specific shipping or payment methods where requested and simulate
before publication.

| Template | Draft scenario |
| --- | --- |
| Standard parcel | Delivery, shipment preparation, label and print actions. |
| E-commerce | Shop-specific shipment steps and the Connect tracking prerequisite. |
| B2B | Payment-method decision and the existing Finance approvals for invoice issue and email. |
| Pickup | Order review followed by a manual pickup handoff in Orbit. |
| Partial delivery | Delivery-scoped processing for each approved quantity. |
| Digital item | Order review followed by a manual handoff to the fulfillment system. |

Automated goods issue still requires the explicit booking option and a
confirmed pick. Invoice issuance and email use their separate Finance
approvals and existing shipment evidence checks. Pickup and digital delivery
have their own manual handoff messages in execution details. Printing, carrier
booking and Connect use the existing capability checks and adapter boundaries.

## Local verification and controlled rollout

`ORBIT_ERP_WORKFLOW_DESIGNER` defaults to `false`. Start API and worker with
both `ORBIT_ERP_WORKFLOWS=true` and `ORBIT_ERP_WORKFLOW_DESIGNER=true` to enable
guided authoring in an isolated environment. The feature uses the existing
WF.06 schema and requires no additional migration. Enabling the feature flag
does not publish drafts or start template runs. The WF.05 review mode remains
independently configured.

- Run `packages/schemas/src/erp-workflow.test.ts` for path construction,
  unknown facts, ordering and prerequisite diagnostics.
- Run `apps/api/tests/erp-workflow.integration.test.ts` against the worktree
  database for guided starts, legacy runs, project access and revision pinning.
- Run the workflow browser tests using the AP08 isolated fixture with
  `E2E_AP08_WF07=1`. Chromium is the default. Use
  `PLAYWRIGHT_BROWSER=webkit` for the WebKit project.

Local acceptance on main baseline `5c4e56d8` covered 30 schema, ERP
integration and permission tests. Chromium and WebKit each passed the
authoring and run-path check, legacy conversion check, and compact dark
theme and manual-handoff check. The Chromium compact case also exercised a
touch drag in device emulation. The design report found no issues in the
changed workflow UI files. The web production build and Compose checks passed.

For a rollback, switch off guided authoring and publication. Use the existing
pause controls for active definitions that should stop accepting new starts,
or allow them to finish. Keep an API and worker build that reads both
definition formats while any guided history or execution remains in use.
