"use client";

import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { Globe } from "lucide-react";
import {
  Alert,
  Button,
  Empty,
  Field,
  FieldLabel,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead } from "@/platform/ui/collection";
import { requestRecordNavigation } from "@/platform/ui/record-transition";
import {
  seoPath,
  type SeoOverview,
  type SeoReport,
  type SeoReportKind,
  type SeoWebsite,
} from "./api";
import { seoError, seoText } from "./labels";
import { seoIntelligenceText } from "./workspace-labels";
import styles from "./seo.module.css";

export function SeoRequestError({
  error,
  retry,
}: {
  error: Error;
  retry?: () => void;
}) {
  const { locale } = useWorkspace();
  const t = seoText(locale);
  return (
    <Alert kind="error">
      <p>{seoError(error, t)}</p>
      {retry && (
        <Button variant="outline" size="sm" onClick={retry}>
          {t.retry}
        </Button>
      )}
    </Alert>
  );
}

export type SelectedWebsite = {
  website: SeoWebsite;
  provider: string;
  canManage: boolean;
};

export function SeoWorkspace({
  title,
  description,
  children,
  manage = false,
  settings = false,
  requireProperty = true,
  showPropertyPicker = true,
  initialWebsiteId,
  onWebsiteChange,
}: {
  title: string;
  description: string;
  children: (selection: SelectedWebsite) => ReactNode;
  manage?: boolean;
  settings?: boolean;
  requireProperty?: boolean;
  showPropertyPicker?: boolean;
  initialWebsiteId?: string;
  onWebsiteChange?: (websiteId: string) => void;
}) {
  const { project, locale } = useWorkspace();
  const { projectCenterHref } = useShell();
  const t = seoText(locale);
  const copy = seoIntelligenceText(locale);
  const id = useId();
  const path = seoPath(project.id);
  const overview = useResource<SeoOverview>(path);
  const data = overview.path === path ? overview.data : null;
  const [websiteId, setWebsiteId] = useState("");
  const [providerId, setProviderId] = useState("");
  const selectedWebsiteId = onWebsiteChange
    ? initialWebsiteId
    : websiteId || initialWebsiteId;
  const website =
    data?.websites.find((candidate) => candidate.id === selectedWebsiteId) ??
    data?.websites.find((candidate) => candidate.properties.length) ??
    data?.websites[0];
  const provider =
    website?.properties.find((binding) => binding.provider === providerId) ??
    website?.properties[0];
  const canManage = data?.canManage === true;

  return (
    <div className={styles.page}>
      <PageHead title={title} description={description}>
        {manage && canManage && (
          <>
            <Button asChild variant="outline">
              <AppLink
                href={projectCenterHref(
                  "integrations",
                  "seo",
                  "search-console",
                )}
              >
                {t.manage}
              </AppLink>
            </Button>
            <Button asChild variant="outline">
              <AppLink
                href={projectCenterHref("integrations", "seo", "automation")}
              >
                {copy.settings}
              </AppLink>
            </Button>
          </>
        )}
      </PageHead>
      {overview.errorPath === path && overview.error && (
        <SeoRequestError error={overview.error} retry={overview.refresh} />
      )}
      {overview.loading && <Loading label={t.loading} />}
      {data && settings && !canManage && <Alert>{t.readonly}</Alert>}
      {data && !website && (
        <Empty icon={Globe} title={t.noSites} description={t.noSitesBody} />
      )}
      {data && website && (!settings || canManage) && (
        <>
          <div className={styles.fields}>
            <Field>
              <FieldLabel htmlFor={`${id}-website`}>
                {t.selectWebsite}
              </FieldLabel>
              <select
                id={`${id}-website`}
                className="input"
                value={website.id}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  requestRecordNavigation(() => {
                    if (onWebsiteChange) onWebsiteChange(value);
                    else setWebsiteId(value);
                    setProviderId("");
                  });
                }}
              >
                {data.websites.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
            {provider && !settings && showPropertyPicker && (
              <Field>
                <FieldLabel htmlFor={`${id}-provider`}>
                  {t.selectProvider}
                </FieldLabel>
                <select
                  id={`${id}-provider`}
                  className="input"
                  value={provider.provider}
                  onChange={(event) => setProviderId(event.target.value)}
                >
                  {website.properties.map((item) => (
                    <option key={item.provider} value={item.provider}>
                      {data.providers.find(
                        (candidate) => candidate.id === item.provider,
                      )?.label ?? item.provider}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
          {provider || !requireProperty ? (
            <div
              className={styles.body}
              key={`${website.id}:${provider?.provider ?? ""}:${provider?.propertyId ?? ""}:${provider?.connectionId ?? ""}`}
            >
              {children({
                website,
                provider: provider?.provider ?? "google-search-console",
                canManage,
              })}
            </div>
          ) : (
            <Empty
              icon={Globe}
              title={t.noLinkedSites}
              description={t.noLinkedSitesBody}
            />
          )}
        </>
      )}
    </div>
  );
}

type ReportPayload = Record<string, string | number | boolean>;
type ReportState = { key: string; data: SeoReport | null; error: Error | null };

export function useSeoReport(
  kind: SeoReportKind,
  payload: ReportPayload | null,
) {
  const { project } = useWorkspace();
  const path = seoPath(project.id, `/reports/${kind}`);
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<ReportState>();
  const body = payload ? JSON.stringify(payload) : null;
  const key = `${path}:${revision}:${body}`;
  const current = response?.key === key ? response : null;

  useEffect(() => {
    if (!body) return;
    const controller = new AbortController();
    api<SeoReport>(path, {
      method: "POST",
      body,
      signal: controller.signal,
    }).then(
      (data) => {
        if (!controller.signal.aborted) setResponse({ key, data, error: null });
      },
      (error: Error) => {
        if (!controller.signal.aborted) setResponse({ key, data: null, error });
      },
    );
    return () => controller.abort();
  }, [path, body, key]);

  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    loading: Boolean(body && !current),
    refresh: useCallback(() => setRevision((value) => value + 1), []),
  };
}

export function useSeoPagination() {
  const [cursors, setCursors] = useState<string[]>([]);
  const page = cursors.length;
  return {
    cursor: cursors.at(-1),
    page,
    reset: () => setCursors([]),
    next: (cursor: string) => setCursors((current) => [...current, cursor]),
    previous: () => setCursors((current) => current.slice(0, -1)),
  };
}

export function SeoPager({
  pagination,
  next,
}: {
  pagination: ReturnType<typeof useSeoPagination>;
  next?: string | null;
}) {
  const { locale } = useWorkspace();
  const t = seoIntelligenceText(locale);
  if (!pagination.page && !next) return null;
  return (
    <div className={styles.actions}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!pagination.page}
        onClick={pagination.previous}
      >
        {t.previous}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!next}
        onClick={() => next && pagination.next(next)}
      >
        {t.more}
      </Button>
    </div>
  );
}
