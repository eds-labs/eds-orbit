"use client";

import { useSearchParams } from "next/navigation";
import { Alert, Button } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ErpPageStar } from "@/platform/erp/workspace";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead } from "@/platform/ui/collection";
import { useModuleAccess } from "@/platform/ui/module-access";
import { erpWorkflowId } from "../../../../../../packages/schemas/src/erp-workflow";
import { useFinanceAccess } from "../access";
import { WorkflowDefinitions } from "./definitions";
import { WorkflowRuns } from "./runs";
import type { Localize } from "./text";

export function SalesErpWorkflows() {
  const { project, locale } = useWorkspace();
  const { features, hrefOf } = useShell();
  const { owner, write } = useFinanceAccess();
  const finance = useModuleAccess("finance");
  const search = useSearchParams();
  const runId = erpWorkflowId.safeParse(search.get("run")).data;
  const showRuns = Boolean(runId) || !owner || search.get("view") === "runs";
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const href = hrefOf("sales-erp-workflows");

  return (
    <div className="work-stack min-w-0">
      <PageHead title={L("Workflows", "Workflows")} description="">
        <ErpPageStar />
      </PageHead>
      {features?.erpWorkflows !== true ? (
        <Alert>
          {L(
            "ERP-Workflows sind für dieses Projekt nicht verfügbar.",
            "ERP workflows are unavailable for this project.",
          )}
        </Alert>
      ) : (
        <>
          {owner && (
            <nav
              className="flex flex-wrap gap-ods-8"
              aria-label={L("Workflow-Ansichten", "Workflow views")}
            >
              <Button
                asChild
                size="sm"
                variant={showRuns ? "outline" : "default"}
              >
                <AppLink
                  href={href}
                  aria-current={showRuns ? undefined : "page"}
                >
                  {L("Definitionen", "Definitions")}
                </AppLink>
              </Button>
              <Button
                asChild
                size="sm"
                variant={showRuns ? "default" : "outline"}
              >
                <AppLink
                  href={`${href}?view=runs`}
                  aria-current={showRuns ? "page" : undefined}
                >
                  {L("Ausführungen", "Executions")}
                </AppLink>
              </Button>
            </nav>
          )}
          {showRuns ? (
            <WorkflowRuns
              key={project.id}
              projectId={project.id}
              L={L}
              locale={locale}
              canResume={write}
              canApprove={write && finance.write}
              mayReadDesignerCatalog={
                owner && features.erpWorkflowDesigner === true
              }
              runId={runId}
            />
          ) : (
            <WorkflowDefinitions
              key={project.id}
              projectId={project.id}
              designerEnabled={features.erpWorkflowDesigner === true}
              L={L}
            />
          )}
        </>
      )}
    </div>
  );
}
