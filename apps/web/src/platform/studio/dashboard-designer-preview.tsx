import {
  Activity,
  ChartNoAxesColumnIncreasing,
  CircleCheck,
  List,
  PanelsTopLeft,
} from "lucide-react";
import {
  dashboardWidgetFilters,
  type DashboardFilters,
  type DashboardWidth,
  type DashboardWidgetDefinition,
  type DashboardWidgetInstance,
} from "../../../../../packages/studio/src/dashboard";
import { Badge } from "@/components/ui/primitives";
import type { DashboardDesignerText } from "./dashboard-designer-text";
import styles from "./dashboard-designer.module.css";
import type { CSSProperties } from "react";

export const dashboardWidgetIcon = {
  kpi: Activity,
  chart: ChartNoAxesColumnIncreasing,
  list: List,
  navigation: PanelsTopLeft,
  status: CircleCheck,
};

export function dashboardCellSize(width: DashboardWidth): CSSProperties {
  return {
    "--widget-width": width,
    "--widget-tablet-width": width <= 6 ? 3 : 6,
  } as CSSProperties;
}

/** Code-owned samples. This component takes no data clients, routes or renderers. */
export function DashboardSample({
  definition,
  placement,
  filters,
  text,
}: {
  definition: DashboardWidgetDefinition;
  placement?: DashboardWidgetInstance;
  filters?: DashboardFilters;
  text: DashboardDesignerText;
}) {
  const words = text.sampleLabels;
  switch (definition.category) {
    case "kpi":
      return (
        <dl className={styles.sampleMetrics}>
          <div>
            <dt>{words.open}</dt>
            <dd>18</dd>
          </div>
          <div>
            <dt>{words.total}</dt>
            <dd>42</dd>
          </div>
        </dl>
      );
    case "chart": {
      const config = placement?.config;
      const applied = placement
        ? dashboardWidgetFilters(placement, filters ?? {})
        : {};
      const period =
        applied.period ??
        definition.defaultConfig?.period ??
        definition.periods[0];
      const metric =
        applied.metric ??
        definition.defaultConfig?.metric ??
        definition.metrics[0];
      const variant =
        config?.variant ??
        definition.defaultConfig?.variant ??
        definition.variants[0];
      const samples =
        period === "28d"
          ? [40, 55, 39, 68, 80, 77, 95]
          : [25, 30, 42, 30, 63, 54, 72];
      const heights =
        metric === "pageviews"
          ? samples.map((value) => value * 0.8 + 20)
          : samples;
      return (
        <figure className={styles.sampleChart}>
          {variant === "bar" ? (
            <div className={styles.sampleBars} aria-hidden="true">
              {heights.map((height, index) => (
                <span key={index} style={{ height: `${height}%` }} />
              ))}
            </div>
          ) : (
            <div className={styles.sampleLine} aria-hidden="true">
              {heights.slice(0, -1).map((height, index) => {
                const end = heights[index + 1];
                return (
                  <span
                    key={index}
                    style={{
                      clipPath: `polygon(0 ${100 - height}%, 100% ${100 - end}%, 100% ${103 - end}%, 0 ${103 - height}%)`,
                    }}
                  />
                );
              })}
            </div>
          )}
          <figcaption>
            {[metric && text.metrics[metric], period && text.periods[period]]
              .filter(Boolean)
              .join(" · ")}
          </figcaption>
        </figure>
      );
    }
    case "status":
      return (
        <ul className={styles.sampleList}>
          <li>
            <Badge tone="success">{words.ready}</Badge>
          </li>
          <li>{words.review}</li>
        </ul>
      );
    case "navigation":
      return (
        <ul className={styles.sampleList}>
          <li>{words.detail}</li>
          <li>{words.queue}</li>
        </ul>
      );
    case "list":
      return (
        <ul className={styles.sampleList}>
          <li>{words.first}</li>
          <li>{words.second}</li>
        </ul>
      );
  }
}
