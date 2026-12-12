"use client";

import { useWorkspace } from "@/components/workspace-context";
import { useDashboardWidget } from "@/platform/dashboard/widget-context";
import { useShell } from "@/platform/shell/shell-context";
import { WidgetResource } from "@/platform/ui/widget-resource";
import {
  dashboardWidgetFilters,
  getDashboardWidget,
} from "../../../../../packages/studio/src/dashboard";
import { MatomoTrend, type MatomoTrendData } from "./matomo-trend";

const definition = getDashboardWidget("marketing.matomo")!;

export function MarketingDashboardWidget() {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const widget = useDashboardWidget();
  if (!widget) return null;
  const { period, metric } = {
    ...definition.defaultConfig,
    ...dashboardWidgetFilters(widget.instance, widget.filters),
  };
  const days = period === "7d" ? 7 : 28;
  return (
    <WidgetResource<MatomoTrendData>
      id={definition.id}
      title={definition.title[locale]}
      href={hrefOf(definition.routeKey)}
      path={`/projects/${encodeURIComponent(project.id)}/marketing/matomo-trend?days=${days}`}
    >
      {(data) =>
        data.window ? (
          <MatomoTrend
            data={data}
            locale={locale}
            fixed={{
              metric: metric === "pageviews" ? "pageviews" : "sessions",
              variant:
                widget.instance.config.variant ??
                definition.defaultConfig?.variant ??
                "line",
            }}
          />
        ) : (
          <p>
            {locale === "de"
              ? "Kein Matomo-Messfenster verfügbar."
              : "No Matomo reporting window is available."}
          </p>
        )
      }
    </WidgetResource>
  );
}
