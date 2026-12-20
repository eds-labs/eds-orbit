"use client";

import { useWorkspace } from "@/components/workspace-context";
import { erpTargetHref } from "@/platform/erp/navigation";
import { ErpViewLink } from "@/platform/erp/view-link";
import { useShell } from "@/platform/shell/shell-context";
import { WidgetResource } from "@/platform/ui/widget-resource";
import { erpTargets } from "../../../../../packages/module-contracts/src/erp-navigation";
import type { LogisticsOperationSummary } from "../../../../../packages/schemas/src/erp-operation-summary";
import { getDashboardWidget } from "../../../../../packages/studio/src/dashboard";

const definition = getDashboardWidget("logistics.shipment-operations")!;
const shipments = erpTargets.find(({ id }) => id === definition.erpTarget)!;
const returns = erpTargets.find(({ id }) => id === "customer-returns")!;

export function LogisticsOperationsWidget() {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();

  return (
    <WidgetResource<LogisticsOperationSummary>
      id={definition.id}
      title={definition.title[locale]}
      href={erpTargetHref(shipments, hrefOf)}
      path={`/projects/${encodeURIComponent(project.id)}/finance/shipping/operation-summary`}
    >
      {({ awaitingDispatch, inTransit, openReturns }) => (
        <>
          {awaitingDispatch || inTransit || openReturns ? (
            <dl className="home-operation-counts">
              <div>
                <dt>{locale === "de" ? "Vor Versand" : "Awaiting dispatch"}</dt>
                <dd>{awaitingDispatch.toLocaleString(locale)}</dd>
              </div>
              <div>
                <dt>{locale === "de" ? "Unterwegs" : "In transit"}</dt>
                <dd>{inTransit.toLocaleString(locale)}</dd>
              </div>
              <div>
                <dt>{locale === "de" ? "Offene Retouren" : "Open returns"}</dt>
                <dd>{openReturns.toLocaleString(locale)}</dd>
              </div>
            </dl>
          ) : (
            <p>
              {locale === "de"
                ? "Keine offenen Sendungen oder Retouren."
                : "No open shipments or returns."}
            </p>
          )}
          <ErpViewLink
            className="text-link"
            href={erpTargetHref(returns, hrefOf)}
          >
            {returns.label[locale]}
          </ErpViewLink>
        </>
      )}
    </WidgetResource>
  );
}
