"use client";
// One card of the project home's grid (UI restructure §5.2): a panel headed
// by its title and a link to the module's overview ("Go to overview →").
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { cn } from "@/lib/utils";
import { useDashboardWidget } from "@/platform/dashboard/widget-context";
import { AppLink } from "./app-link";
import { Panel } from "./layout-patterns";

export function HomeCard({
  id,
  title,
  href,
  linkLabel,
  className,
  children,
}: {
  /** Unique on the page: the heading's id. */
  id: string;
  title: string;
  /** The overview the card leads to. */
  href: string;
  /** Defaults to "Go to overview". */
  linkLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useWorkspace();
  const placement = useDashboardWidget()?.instance;
  const heading = placement ? `dashboard-widget-${placement.id}` : id;
  return (
    <Panel
      className={cn("home-card", className)}
      headingId={heading}
      title={placement?.config.title || title}
      bodyClassName="home-card-body"
      actions={
        <AppLink className="text-link home-card-link" href={href}>
          {linkLabel ?? t("toOverview")}
          <ArrowRight aria-hidden />
        </AppLink>
      }
    >
      {placement?.config.description && <p className="muted">{placement.config.description}</p>}
      {children}
    </Panel>
  );
}
