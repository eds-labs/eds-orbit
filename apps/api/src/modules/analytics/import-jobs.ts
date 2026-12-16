import { scoped } from "../../../../../packages/db/src/index.ts";
import type { JobDef } from "../../platform/jobs/types.ts";
import { DomainError } from "../../shared.ts";
import {
  IMPORT_QUEUE,
  executeAnalyticsImport,
  failAnalyticsImport,
} from "./imports.ts";
export const analyticsImportJob: JobDef = {
  queueClass: IMPORT_QUEUE,
  concurrency: 1,
  retryDelayMs: 5000,
  finalizeOnlyCurrentClaim: true,
  async handler({ scope, job, jobId }) {
    try {
      await executeAnalyticsImport(scope, job.resourceId, jobId);
    } catch (error) {
      const code =
        error instanceof DomainError
          ? error.code
          : error instanceof Error &&
              /^ANALYTICS_IMPORT_[A-Z_]{1,80}$/.test(error.message)
            ? error.message
            : "ANALYTICS_IMPORT_FAILED";
      const terminal =
        (error instanceof DomainError &&
          [400, 403, 404, 409].includes(error.status)) ||
        /BINDING|REVISION_CONFLICT|CONFIG|SUSPEND/.test(code);
      const retry = !terminal && job.attempts < job.maxAttempts;
      await scoped(scope.workspaceId, scope.projectId, (tx) =>
        failAnalyticsImport(tx, scope, job.resourceId, code, retry, jobId),
      );
      if (retry) throw new DomainError(code, 503);
      return { status: "failed", errorCode: code };
    }
  },
  async onBlockedByModule(tx, job, scope) {
    await failAnalyticsImport(
      tx,
      scope,
      job.resourceId,
      "ANALYTICS_IMPORT_MODULE_UNAVAILABLE",
    );
  },
  async onBlockedByPause(tx, job, scope) {
    await failAnalyticsImport(
      tx,
      scope,
      job.resourceId,
      "ANALYTICS_IMPORT_PROJECT_PAUSED",
    );
  },
};
