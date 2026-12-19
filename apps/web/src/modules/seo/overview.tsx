"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Globe } from "lucide-react";
import { Empty, Loading } from "@/components/ui/primitives";
import {
  DashboardSurface,
  StandardDashboardGrid,
} from "@/platform/dashboard/runtime";
import { useShell } from "@/platform/shell/shell-context";
import { seoDashboardWidgetIds } from "../../../../../packages/studio/src/dashboard";
import { SeoDashboardWebsiteProvider } from "./dashboard-widgets";
import { seoText } from "./labels";
import { useWorkspace } from "@/components/workspace-context";
import { seoIntelligenceText } from "./workspace-labels";
import { OverviewOperations } from "./records";
import { SearchReport } from "./search-reports";
import { SeoWorkspace, type SelectedWebsite } from "./workspace";
import { KeywordDashboard } from "./keyword-trends";

const ownerWidgets = new Set(seoDashboardWidgetIds);
const viewerWidgets = new Set(
  seoDashboardWidgetIds.filter((id) => id !== "seo.provider-usage"),
);

function DeferredSearchReport(selection: SelectedWebsite) {
  const { locale } = useWorkspace();
  const report = useRef<HTMLDivElement>(null);
  const [requested, setRequested] = useState(false);

  useEffect(() => {
    const target = report.current;
    if (requested || !target) return;
    if (!("IntersectionObserver" in window)) {
      setRequested(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        setRequested(true);
      },
      { rootMargin: "200px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [requested]);

  if (requested) return <SearchReport {...selection} kind="overview" />;
  return (
    <div className="panel" ref={report}>
      <Loading label={seoText(locale).waitingReport} />
    </div>
  );
}

export function SeoOverviewPage() {
  const { locale } = useWorkspace();
  const t = seoText(locale);
  const { features } = useShell();
  const websiteId = useSearchParams()?.get("website") ?? undefined;
  return (
    <SeoWorkspace
      title="SEO"
      description={seoIntelligenceText(locale).overviewDescription}
      manage
      requireProperty={false}
      initialWebsiteId={websiteId}
    >
      {(selection) => (
        <SeoDashboardWebsiteProvider website={selection.website}>
          {features?.studioDashboards ? (
            <DashboardSurface dashboardId="seo.overview" />
          ) : (
            <StandardDashboardGrid
              dashboardId="seo.overview"
              available={selection.canManage ? ownerWidgets : viewerWidgets}
            />
          )}
          <KeywordDashboard website={selection.website} />
          {selection.website.properties.length > 0 ? (
            <>
              <DeferredSearchReport
                key={`${selection.website.id}:${selection.provider}`}
                {...selection}
              />
              <OverviewOperations {...selection} />
            </>
          ) : (
            <Empty
              icon={Globe}
              title={t.noLinkedSites}
              description={t.noLinkedSitesBody}
            />
          )}
        </SeoDashboardWebsiteProvider>
      )}
    </SeoWorkspace>
  );
}
