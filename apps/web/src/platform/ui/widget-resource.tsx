"use client";

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Alert, Button, Skeleton } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { useDashboardWidget } from "@/platform/dashboard/widget-context";
import { useDashboardWidgetResource } from "@/platform/dashboard/widget-loader";
import { widgetText } from "@/platform/shell/home-widget-text";
import { HomeCard } from "./home-card";

type ResourceRead = {
  refresh: () => void;
  snapshot: symbol;
};

type Props<T> = {
  id: string;
  title: string;
  href: string;
  path: string;
  children: (data: T, read: ResourceRead) => ReactNode;
};

export function WidgetResource<T>(props: Props<T>) {
  const dashboard = useDashboardWidget();
  return dashboard ? (
    <DashboardResource {...props} />
  ) : (
    <LegacyResource {...props} />
  );
}

function DashboardResource<T>({ id, title, href, path, children }: Props<T>) {
  const { locale } = useWorkspace();
  const text = widgetText(locale);
  const { data, error, denied, refresh, checkedAt } =
    useDashboardWidgetResource<T>(path);
  const snapshot = useMemo(() => Symbol(), [data, checkedAt]);
  if (denied) return null;
  return (
    <HomeCard id={id} title={title} href={href}>
      {error ? (
        <Alert kind="error">{text.unavailable}</Alert>
      ) : data !== undefined ? (
        children(data, { refresh, snapshot })
      ) : (
        <Skeleton />
      )}
      <div className="settings-actions">
        <Button variant="outline" size="sm" onClick={refresh}>
          {error ? text.retry : locale === "de" ? "Aktualisieren" : "Refresh"}
        </Button>
        {checkedAt && (
          <small className="muted">
            {locale === "de" ? "Abgerufen" : "Retrieved"}{" "}
            <time dateTime={checkedAt.toISOString()}>
              {checkedAt.toLocaleTimeString(locale, {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
          </small>
        )}
      </div>
    </HomeCard>
  );
}

function LegacyResource<T>({ id, title, href, path, children }: Props<T>) {
  const { locale, revision } = useWorkspace();
  const text = widgetText(locale);
  const { data, error, refresh, path: loadedPath } = useResource<T>(path);
  const snapshot = useMemo(() => Symbol(), [data]);
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (lastRevision.current !== revision) {
      lastRevision.current = revision;
      refresh();
    }
  }, [revision, refresh]);
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  if (error?.status === 403 || error?.status === 404) return null;
  return (
    <HomeCard id={id} title={title} href={href}>
      {error ? (
        <Alert kind="error">
          <p>{text.unavailable}</p>
          <Button variant="outline" size="sm" onClick={refresh}>
            {text.retry}
          </Button>
        </Alert>
      ) : data && loadedPath === path ? (
        children(data, { refresh, snapshot })
      ) : (
        <Skeleton />
      )}
    </HomeCard>
  );
}
