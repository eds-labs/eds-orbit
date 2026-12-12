"use client";

import { createContext, useContext } from "react";
import type {
  DashboardFilters,
  DashboardWidgetInstance,
} from "../../../../../packages/studio/src/dashboard";
import type { DashboardRequests } from "./widget-requests";

export const DashboardWidgetContext = createContext<{
  instance: DashboardWidgetInstance;
  filters: DashboardFilters;
  requests: DashboardRequests;
  visible: boolean;
} | null>(null);

export function useDashboardWidget() {
  return useContext(DashboardWidgetContext);
}
