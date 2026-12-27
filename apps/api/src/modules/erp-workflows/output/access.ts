import { loadConfig } from "../../../../../../packages/config/src/index.ts";
import { DomainError } from "../../../platform/shared.ts";
import { erpWorkflowsEnabled } from "../../../platform/events/erp-workflow-events.ts";

export function documentOutputEnabled() {
  return (
    erpWorkflowsEnabled() && loadConfig().ORBIT_ERP_DOCUMENT_OUTPUT === "true"
  );
}

export function requireDocumentOutput() {
  if (!documentOutputEnabled()) throw new DomainError("NOT_FOUND", 404);
}

export function requirePrintTestExecutor() {
  const config = loadConfig();
  if (
    config.ORBIT_ERP_DOCUMENT_OUTPUT_TEST_EXECUTOR !== "true" ||
    config.EXECUTION_MODE !== "test"
  )
    throw new DomainError("ERP_PRINT_TEST_EXECUTOR_DISABLED", 403);
}
