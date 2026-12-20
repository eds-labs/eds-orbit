"use client";

import { useWorkspace } from "@/components/workspace-context";
import { erpTargetHref } from "@/platform/erp/navigation";
import { ErpViewLink } from "@/platform/erp/view-link";
import { useShell } from "@/platform/shell/shell-context";
import { HomeCard } from "@/platform/ui/home-card";
import { WidgetResource } from "@/platform/ui/widget-resource";
import { erpTargets } from "../../../../../packages/module-contracts/src/erp-navigation";
import type { InventoryOperationSummary } from "../../../../../packages/schemas/src/erp-operation-summary";
import { getDashboardWidget } from "../../../../../packages/studio/src/dashboard";

const definition = getDashboardWidget("inventory.stock-access")!;
const target = erpTargets.find(({ id }) => id === definition.erpTarget)!;

export function InventoryDashboardWidget() {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  return (
    <HomeCard
      id={definition.id}
      title={definition.title[locale]}
      href={erpTargetHref(target, hrefOf)}
    >
      <p>{definition.description[locale]}</p>
    </HomeCard>
  );
}

const operations = getDashboardWidget("inventory.stock-operations")!;
const warehouseTarget = erpTargets.find(({ id }) => id === "warehouses")!;

export function InventoryOperationsWidget() {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();

  return (
    <WidgetResource<InventoryOperationSummary>
      id={operations.id}
      title={operations.title[locale]}
      href={erpTargetHref(target, hrefOf)}
      path={`/projects/${encodeURIComponent(project.id)}/inventory/operation-summary`}
    >
      {({
        activeWarehouses,
        stockedPositions,
        reservedPositions,
        blockedPositions,
      }) => (
        <>
          {activeWarehouses ||
          stockedPositions ||
          reservedPositions ||
          blockedPositions ? (
            <dl className="home-operation-counts">
              <div>
                <dt>
                  {locale === "de" ? "Aktive Lager" : "Active warehouses"}
                </dt>
                <dd>{activeWarehouses.toLocaleString(locale)}</dd>
              </div>
              <div>
                <dt>
                  {locale === "de" ? "Belegte Positionen" : "Stocked positions"}
                </dt>
                <dd>{stockedPositions.toLocaleString(locale)}</dd>
              </div>
              <div>
                <dt>
                  {locale === "de"
                    ? "Reservierte Positionen"
                    : "Reserved positions"}
                </dt>
                <dd>{reservedPositions.toLocaleString(locale)}</dd>
              </div>
              <div>
                <dt>
                  {locale === "de"
                    ? "Gesperrte Positionen"
                    : "Blocked positions"}
                </dt>
                <dd>{blockedPositions.toLocaleString(locale)}</dd>
              </div>
            </dl>
          ) : (
            <p>
              {locale === "de"
                ? "Keine aktiven Lager oder Bestände."
                : "No active warehouses or stock."}
            </p>
          )}
          <ErpViewLink
            className="text-link"
            href={erpTargetHref(warehouseTarget, hrefOf)}
          >
            {warehouseTarget.label[locale]}
          </ErpViewLink>
        </>
      )}
    </WidgetResource>
  );
}
