"use client";

import { useWorkspace } from "@/components/workspace-context";
import { seoIntelligenceText } from "./workspace-labels";
import { OverviewOperations } from "./records";
import { SearchReport } from "./search-reports";
import { SeoWorkspace } from "./workspace";

export function SeoOverviewPage() {
  const { locale } = useWorkspace();
  return (
    <SeoWorkspace
      title="SEO"
      description={seoIntelligenceText(locale).overviewDescription}
      manage
    >
      {(selection) => (
        <>
          <SearchReport {...selection} kind="overview" />
          <OverviewOperations {...selection} />
        </>
      )}
    </SeoWorkspace>
  );
}
