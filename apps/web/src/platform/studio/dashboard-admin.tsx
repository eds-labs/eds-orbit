"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Alert,
  Button,
  FieldLabel,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, post, put, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { PageHead } from "@/platform/ui/collection";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  getDashboard,
  getDashboardWidget,
  type DashboardLayout,
} from "../../../../../packages/studio/src/dashboard";
import {
  dashboardPath,
  dashboardProjectStudioHref,
  dashboardRuntimeHref,
  dashboardStudioHref,
  type DashboardCatalog,
  type DashboardDetail,
} from "../dashboard/api";
import type { StudioVersions } from "./api";
import { DashboardDesigner } from "./dashboard-designer";
import { refreshStudioProfile } from "./profile-runtime";

export const dashboardStudioLabel = { de: "Dashboards", en: "Dashboards" };

export function StudioDashboardAdmin({
  projectId,
  dashboardId,
  locale,
  system = true,
}: {
  projectId: string;
  dashboardId?: string | null;
  locale: Locale;
  system?: boolean;
}) {
  const definition = dashboardId ? getDashboard(dashboardId) : undefined;
  const catalogPath = !dashboardId ? dashboardPath(projectId) : null;
  const detailPath = definition
    ? dashboardPath(projectId, definition.id)
    : null;
  const catalog = useResource<DashboardCatalog>(catalogPath);
  const detail = useResource<DashboardDetail>(detailPath);
  const de = locale === "de";
  const studioHref = system ? dashboardStudioHref : dashboardProjectStudioHref;
  if (
    definition &&
    detail.path === detailPath &&
    detail.data &&
    !detail.error
  ) {
    return (
      <DashboardEditor
        key={detailPath}
        initial={detail.data}
        locale={locale}
        projectId={projectId}
        catalogHref={studioHref(projectId)}
        path={detailPath!}
      />
    );
  }
  if (detail.error || catalog.error || (dashboardId && !definition))
    return (
      <Alert kind="error">
        {de
          ? "Dashboard-Designer ist nicht verfügbar."
          : "Dashboard designer is unavailable."}
      </Alert>
    );
  if (detailPath || catalog.loading || catalog.path !== catalogPath)
    return <Loading />;
  const items = (catalog.data?.dashboards ?? []).flatMap(
    ({ id, permissions }) => (permissions.view ? (getDashboard(id) ?? []) : []),
  );
  return (
    <section className="settings-section">
      <h2>{dashboardStudioLabel[locale]}</h2>
      {!items.length && (
        <Alert>
          {de
            ? "Keine Dashboards zur Bearbeitung verfügbar."
            : "No dashboards are available for editing."}
        </Alert>
      )}
      <ul className="settings-list">
        {items.map(({ id, title, description }) => (
          <li key={id}>
            <Link className="text-link" href={studioHref(projectId, id)}>
              {title[locale]}
            </Link>
            <p className="muted">{description[locale]}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DashboardEditor({
  path,
  initial,
  locale,
  projectId,
  catalogHref,
}: {
  path: string;
  initial: DashboardDetail;
  locale: Locale;
  projectId: string;
  catalogHref: string;
}) {
  const [detail, setDetail] = useState(initial);
  const baseline =
    detail.draft?.layout ?? detail.published?.layout ?? detail.standardLayout;
  const [layout, setLayout] = useState<DashboardLayout>(baseline);
  const definition = getDashboard(detail.dashboardId)!;
  const baseName =
    detail.draft?.name ?? detail.published?.name ?? definition.title[locale];
  const [name, setName] = useState(baseName);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const [older, setOlder] = useState<number>();
  const [decision, setDecision] = useState<
    "publish" | "restore-standard" | number
  >();
  const historyPath = history
    ? path + "/versions" + (older ? "?beforeRevision=" + older : "")
    : null;
  const versions = useResource<StudioVersions>(historyPath);
  const [feedback, setFeedback] = useState<{
    conflict?: boolean;
    good?: boolean;
    message: string;
  }>();
  const [generation, setGeneration] = useState(0);
  const de = locale === "de";
  const l = (german: string, english: string) => (de ? german : english);
  const dirty =
    JSON.stringify(layout) !== JSON.stringify(baseline) || name !== baseName;

  function accept(next: DashboardDetail) {
    setDetail(next);
    setLayout(
      next.draft?.layout ?? next.published?.layout ?? next.standardLayout,
    );
    setName(
      next.draft?.name ?? next.published?.name ?? definition.title[locale],
    );
    setGeneration((n) => n + 1);
    versions.refresh();
  }
  async function change(
    action: "draft" | "publish" | "restore" | "restore-standard",
    revision?: number,
  ) {
    if (busy) return false;
    setBusy(true);
    setFeedback(undefined);
    try {
      const expectedRevision = detail.revision;
      const next =
        action === "draft"
          ? await put<DashboardDetail>(path + "/draft", {
              expectedRevision,
              name,
              layout,
            })
          : await post<DashboardDetail>(path + "/" + action, {
              expectedRevision,
              ...(revision ? { revision } : {}),
            });
      accept(next);
      setFeedback({
        good: true,
        message:
          action === "draft"
            ? l("Entwurf gespeichert.", "Draft saved.")
            : l("Dashboard aktualisiert.", "Dashboard updated."),
      });
      if (action !== "draft") refreshStudioProfile(projectId);
      return true;
    } catch (error) {
      const conflict = error instanceof ApiError && error.status === 409;
      setFeedback({
        conflict,
        message: conflict
          ? l(
              "Die Dashboard-Revision wurde inzwischen geändert.",
              "The dashboard revision has changed.",
            )
          : l(
              "Dashboard konnte nicht gespeichert werden.",
              "Could not save dashboard.",
            ),
      });
      return false;
    } finally {
      setBusy(false);
    }
  }
  const guard = useRecordTransition({
    dirty,
    saving: busy,
    locale,
    save: () => change("draft"),
    discard: () => accept(detail),
  });
  return (
    <section className="settings-section">
      {guard.dialog}
      <PageHead
        title={definition.title[locale]}
        description={definition.description[locale]}
      >
        <Button type="button" variant="outline" asChild>
          <Link href={catalogHref}>
            {l("Alle Dashboards", "All dashboards")}
          </Link>
        </Button>
        <Button type="button" variant="outline" asChild>
          <Link href={dashboardRuntimeHref(projectId, definition.id)}>
            {l("Dashboard öffnen", "Open dashboard")}
          </Link>
        </Button>
      </PageHead>
      <div className="settings-actions">
        <FieldLabel htmlFor="studio-dashboard-layout-name">
          {l("Layoutname", "Layout name")}
        </FieldLabel>
        <Input
          id="studio-dashboard-layout-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={120}
          disabled={busy || !detail.permissions.edit}
        />
        {detail.permissions.edit && (
          <Button
            disabled={busy || !name.trim()}
            onClick={() => void change("draft")}
          >
            {l("Entwurf speichern", "Save draft")}
          </Button>
        )}
        {detail.permissions.publish && (
          <Button
            variant="outline"
            disabled={busy || dirty || !detail.draft}
            onClick={() => setDecision("publish")}
          >
            {l("Veröffentlichen", "Publish")}
          </Button>
        )}
        <Button
          variant="ghost"
          aria-expanded={history}
          onClick={() => {
            setOlder(undefined);
            setHistory(!history);
          }}
        >
          {l("Versionen", "Versions")}
        </Button>
        {detail.permissions.admin && (
          <Button
            variant="ghost"
            disabled={busy || dirty}
            onClick={() => setDecision("restore-standard")}
          >
            {l("Studio-Standard wiederherstellen", "Restore Studio default")}
          </Button>
        )}
      </div>
      {feedback && (
        <Alert kind={feedback.good ? "success" : "error"}>
          {feedback.message}{" "}
          {feedback.conflict && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => location.reload()}
            >
              {l("Aktuellen Stand laden", "Reload current version")}
            </Button>
          )}
        </Alert>
      )}
      {history && (
        <section className="settings-section">
          <h2>{l("Versionen", "Versions")}</h2>
          {versions.loading && <Loading />}
          {versions.error && (
            <Alert kind="error">
              {l(
                "Versionen konnten nicht geladen werden.",
                "Could not load versions.",
              )}
            </Alert>
          )}
          <ul>
            {versions.data?.versions.map((entry) => (
              <li key={entry.revision}>
                {entry.revision} · {entry.name} · {entry.status}{" "}
                {detail.permissions.restore && entry.publishedAt && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={dirty || busy}
                    onClick={() => setDecision(entry.revision)}
                  >
                    {l("Wiederherstellen", "Restore")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {versions.data?.nextBeforeRevision && (
            <Button
              variant="outline"
              onClick={() =>
                setOlder(versions.data?.nextBeforeRevision ?? undefined)
              }
            >
              {l("Ältere Versionen", "Older versions")}
            </Button>
          )}
        </section>
      )}
      <DashboardDesigner
        key={generation}
        layout={layout}
        widgets={detail.availableWidgetIds.flatMap(
          (id) => getDashboardWidget(id) ?? [],
        )}
        onChange={setLayout}
        locale={locale}
        busy={busy || !detail.permissions.edit}
      />
      {decision !== undefined && (
        <Modal
          title={l("Layoutänderung bestätigen", "Confirm layout change")}
          onClose={() => setDecision(undefined)}
        >
          <p>
            {l(
              "Die Änderung gilt für dieses Projektlayout.",
              "The change applies to this project layout.",
            )}
          </p>
          <Button
            onClick={() => {
              void change(
                typeof decision === "number" ? "restore" : decision,
                typeof decision === "number" ? decision : undefined,
              );
              setDecision(undefined);
            }}
          >
            {l("Bestätigen", "Confirm")}
          </Button>
        </Modal>
      )}
    </section>
  );
}
