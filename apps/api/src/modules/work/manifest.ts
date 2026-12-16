import type { ServerModule } from "../../../../../packages/module-contracts/src/index.ts";
import { workPermissions } from "./permissions.ts";

export const WORK_MILESTONE_BILLING_KIND = "work_milestone_billing_acceptance";

/**
 * The project management module (ADR 0016): initiatives ("Vorhaben"),
 * milestones, tasks, subtasks and checklists. Off for every project until
 * an owner enables it, and unreachable while ORBIT_WORK is off.
 */
export const workModule: ServerModule = {
  id: "work",
  version: "1.0.0",
  displayName: { en: "Project management", de: "Projektmanagement" },
  dependsOn: [],
  defaultEnabled: false,
  entityKinds: [
    {
      kind: WORK_MILESTONE_BILLING_KIND,
      description: "Private immutable commercial milestone acceptance revisions",
      exported: false,
    },
  ],
  tables: [

    "WorkInitiative",
    "WorkMilestone",
    "WorkTaskCounter",
    "WorkCountChange",
    "WorkTimeEntry",
    "WorkTask",
    "WorkChecklistItem",
    "WorkTaskDependency",
    "WorkComment",
    "WorkAttachment",
    "WorkTaskWatcher",
    "WorkEvent",
    "WorkPmState",
    "WorkPlanProposal",
    "WorkPmFinding",
    "WorkPmReport",
    "WorkCodingRun",
    "WorkHandoff",
  ],
  permissions: workPermissions,
};
