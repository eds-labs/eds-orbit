"use client";

import { Globe } from "lucide-react";
import { Empty } from "@/components/ui/primitives";
import { seoText } from "./labels";
import { useWorkspace } from "@/components/workspace-context";
import { seoIntelligenceText } from "./workspace-labels";
import { OverviewOperations } from "./records";
import { SearchReport } from "./search-reports";
import { SeoWorkspace } from "./workspace";
import { KeywordDashboard } from "./keyword-trends";

export function SeoOverviewPage() {
  const { locale } = useWorkspace();
  const t = seoText(locale);
  return (
    <SeoWorkspace
      title="SEO"
      description={seoIntelligenceText(locale).overviewDescription}
      manage
      requireProperty={false}
    >
      {(selection) => (
        <>
          <KeywordDashboard website={selection.website} />
          {selection.website.properties.length > 0 ? (
            <>
              <SearchReport {...selection} kind="overview" />
              <OverviewOperations {...selection} />
            </>
          ) : (
            <Empty
              icon={Globe}
              title={t.noLinkedSites}
              description={t.noLinkedSitesBody}
            />
          )}
        </>
      )}
    </SeoWorkspace>
  );
}
