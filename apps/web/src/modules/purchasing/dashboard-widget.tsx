"use client";

import { useWorkspace } from "@/components/workspace-context";
import { erpTargetHref } from "@/platform/erp/navigation";
import { useShell } from "@/platform/shell/shell-context";
import { WidgetResource } from "@/platform/ui/widget-resource";
import { erpTargets } from "../../../../../packages/module-contracts/src/erp-navigation";
import type { PurchaseOrderPage } from "../../../../../packages/schemas/src/purchasing-orders";
import { getDashboardWidget } from "../../../../../packages/studio/src/dashboard";

const definition = getDashboardWidget("purchasing.open-orders")!;
const target = erpTargets.find(({ id }) => id === definition.erpTarget)!;

export function PurchasingDashboardWidget() {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  return (
    <WidgetResource<PurchaseOrderPage>
      id={definition.id}
      title={definition.title[locale]}
      href={erpTargetHref(target, hrefOf)}
      path={`/projects/${encodeURIComponent(project.id)}/purchasing/orders?status=open&pageSize=5&sort=issuedAt&direction=desc`}
    >
      {({ items, total }) =>
        items.length ? (
          <>
            <p>
              {locale === "de" ? "Offene Bestellungen" : "Open purchase orders"}{" "}
              <strong>{total.toLocaleString(locale)}</strong>
            </p>
            <ul>
              {items.map(({ id, number, supplierName }) => (
                <li key={id}>
                  #{number} · {supplierName}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>
            {locale === "de"
              ? "Keine offenen Bestellungen."
              : "No open purchase orders."}
          </p>
        )
      }
    </WidgetResource>
  );
}
