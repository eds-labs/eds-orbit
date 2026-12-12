import type { ComponentType } from "react";
import type { HomeWidget } from "@/platform/shell/types";
import { getDashboardWidget } from "../../../../../packages/studio/src/dashboard";

export function studioWidgetContribution(
  id: string,
  component: ComponentType,
): HomeWidget {
  const definition = getDashboardWidget(id);
  if (!definition) throw new Error(`Unregistered dashboard widget: ${id}`);
  const { title, description, defaultWidth } = definition;
  return {
    id,
    title,
    description,
    defaultSize: defaultWidth > 3 ? "wide" : "compact",
    component,
    studioOnly: true,
  };
}
