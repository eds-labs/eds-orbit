"use client";

import { useWorkspace } from "@/components/workspace-context";
import { erpTargetHref } from "@/platform/erp/navigation";
import { useShell } from "@/platform/shell/shell-context";
import { HomeCard } from "@/platform/ui/home-card";
import { erpTargets } from "../../../../../packages/module-contracts/src/erp-navigation";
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
