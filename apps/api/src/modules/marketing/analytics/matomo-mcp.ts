import {
  approvedOperation,
  readOperation,
} from "../../../platform/tasks/operation-tools.ts";
import {
  PROJECT_OWN,
  PROJECT_READ,
} from "../../../platform/tenancy/permissions.ts";
import { DomainError } from "../../../shared.ts";
import {
  matomoApprovalBinding,
  matomoDataCoverage,
  matomoSyncStatus,
  requestMatomoSync,
} from "./matomo-sync.ts";
import { matomoCoverageInput, matomoSyncInput } from "./matomo-sync-data.ts";
import { z } from "zod";

const base = { module: "marketing", mcpProjectRequired: true } as const;
export const matomoSyncProposal = approvedOperation({
  ...base,
  name: "matomo_sync_request",
  description:
    "Propose a Matomo import for the saved project site. Historical refreshes 7, 28, 90, 180 or 365 completed site days. Missing fills gaps in that window. Incremental re-reads recent site days. Owner approval queues measured reports for the existing worker and returns a run ID.",
  riskClass: "W0",
  permission: PROJECT_OWN,
  policyRequired: false,
  requires: [],
  input: matomoSyncInput,
  approvalContext: (tx, scope) => matomoApprovalBinding(tx, scope),
  async revalidateContext(tx, scope, _args, saved) {
    if (saved !== (await matomoApprovalBinding(tx, scope)))
      throw new DomainError("MATOMO_APPROVAL_SOURCE_CHANGED", 409);
  },
  summary: ({ days, mode }) => ({ days, mode }),
  run: (tx, scope, input) => requestMatomoSync(tx, scope, input),
});

export const matomoReadTools = [
  readOperation({
    ...base,
    name: "matomo_sync_status",
    description:
      "Read the latest Matomo import run, processed and total report counts, skipped or failed reports, and the last successful synchronization for the saved project site.",
    permission: PROJECT_READ,
    input: z.strictObject({}),
    run: (tx, scope) => matomoSyncStatus(tx, scope),
  }),
  readOperation({
    ...base,
    name: "matomo_data_coverage",
    description:
      "Read the imported and missing dates for the saved Matomo site across 7, 28, 90, 180 or 365 completed days in the site timezone. Separates all-traffic and enabled organic visits. Measured zero days count as observed.",
    permission: PROJECT_READ,
    input: matomoCoverageInput,
    run: (tx, scope, args) => matomoDataCoverage(tx, scope, args.days),
  }),
];
