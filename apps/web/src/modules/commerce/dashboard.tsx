"use client";

import { Loading, ErrorState } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { DashboardSurface, StandardDashboardGrid } from "@/platform/dashboard/runtime";
import { studioWidgetContribution } from "@/platform/dashboard/widget-registration";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { WidgetResource } from "@/platform/ui/widget-resource";
import {
  commerceDashboardId, commerceDashboardWidgets, type CommerceDashboardMetric, type CommerceMetricValue,
} from "../../../../../packages/module-contracts/src/commerce-dashboard";

function CommerceMetricWidget({ metric }: { metric: CommerceDashboardMetric }) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const definition = commerceDashboardWidgets[metric];
  const base = hrefOf(definition.target);
  const href = (query?: string) => query ? base + (base.includes("?") ? "&" : "?") + query : base;
  return <WidgetResource<{ items: CommerceMetricValue[] }>
    id={`commerce.${metric}`} title={definition.title[locale]} href={href("query" in definition ? definition.query : undefined)}
    path={`/projects/${encodeURIComponent(project.id)}/commerce/dashboard/${metric}`}>
    {({ items: rows }) => <dl className="home-operation-counts">
      {rows.map(row => <div key={row.label.en}>
        <dt>{row.query ? <AppLink href={href(row.query)}>{row.label[locale]}</AppLink> : row.label[locale]}</dt>
        <dd>{row.value === null ? locale === "de" ? "Noch kein Nachweis" : "No recorded data"
          : typeof row.value === "number" ? row.value.toLocaleString(locale) : new Date(row.value).toLocaleString(locale)}</dd>
      </div>)}
    </dl>}
  </WidgetResource>;
}

export const commerceDashboardContributions = (Object.keys(commerceDashboardWidgets) as CommerceDashboardMetric[])
  .map(metric => studioWidgetContribution(`commerce.${metric}`, () => <CommerceMetricWidget metric={metric} />));

export function CommerceDashboard() {
  const { features } = useShell();
  const { identity, project } = useWorkspace();
  if (features?.studioDashboards) return <DashboardSurface
    key={`${identity.user.id}:${project.workspaceId}:${project.id}`} dashboardId={commerceDashboardId} />;
  return <CommerceStandardDashboard />;
}

function CommerceStandardDashboard() {
  const { project, locale } = useWorkspace();
  const path = `/projects/${encodeURIComponent(project.id)}/commerce/dashboard`;
  const available = useResource<{ items: CommerceDashboardMetric[] }>(path);
  if (available.error) return <ErrorState
    title={locale === "de" ? "Commerce-Übersicht konnte nicht geladen werden" : "Could not load Commerce dashboard"}
    retry={available.refresh} />;
  if (available.path !== path || !available.data) return <Loading />;
  return <StandardDashboardGrid dashboardId={commerceDashboardId}
    available={new Set(available.data.items.map(metric => `commerce.${metric}`))} />;
}
