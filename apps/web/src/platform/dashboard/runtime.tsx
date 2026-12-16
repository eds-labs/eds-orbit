"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, ApiError, post, put, useMutation, useResource } from "@/lib/api";
import { dashboardDesignerText } from "../studio/dashboard-designer-text";
import { WidgetBoundary } from "@/platform/ui/widget-boundary";
import { widgetText } from "@/platform/shell/home-widget-text";
import { useShell } from "@/platform/shell/shell-context";
import { PageHead } from "@/platform/ui/collection";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  dashboardRegistry,
  getDashboard,
  getDashboardWidget,
  standardDashboardLayout,
  type DashboardFilters,
  type DashboardLayout,
  type DashboardWidgetInstance,
} from "../../../../../packages/studio/src/dashboard";
import {
  StudioProfilePicker,
  StudioProfileSource,
  useProfiledStudioPath,
} from "../studio/profile-runtime";
import {
  canKeepDashboardDraft,
  dashboardPath,
  dashboardRuntimeHref,
  dashboardProjectStudioHref,
  type DashboardActive,
  type DashboardCatalog,
} from "./api";
import { DashboardWidgetContext } from "./widget-context";
import { useDashboardActive } from "./use-active";
import { DashboardRequests } from "./widget-requests";
import styles from "./runtime.module.css";

const DashboardDesigner = dynamic(
  () =>
    import("../studio/dashboard-designer").then(
      ({ DashboardDesigner }) => DashboardDesigner,
    ),
  { ssr: false, loading: () => <Loading /> },
);

function WidgetSlot({
  instance,
  filters,
  requests,
  globally,
}: {
  instance: DashboardWidgetInstance;
  filters: DashboardFilters;
  requests: DashboardRequests;
  globally?: () => void;
}) {
  const { locale } = useWorkspace();
  const Renderer = useShell().dashboardRenderer?.(instance.widgetId);
  const ref = useRef<HTMLDivElement>(null);
  const [intersecting, setIntersecting] = useState(false);
  const [tabVisible, setTabVisible] = useState(true);
  useEffect(() => {
    const target = ref.current;
    if (!target || !("IntersectionObserver" in window)) {
      setIntersecting(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setIntersecting(Boolean(entry?.isIntersecting)),
      { rootMargin: "160px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const visibility = () => setTabVisible(!document.hidden);
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  if (!Renderer) return null;
  const visible = intersecting && tabVisible;
  return (
    <div
      ref={ref}
      className={styles.slot}
      data-width={instance.width}
      data-height={instance.height}
      data-widget-id={instance.widgetId}
      data-widget-instance={instance.id}
    >
      <WidgetBoundary text={widgetText(locale)}>
        {intersecting ? (
          <DashboardWidgetContext.Provider
            value={{ instance, filters, requests, visible }}
          >
            <Renderer />
          </DashboardWidgetContext.Provider>
        ) : (
          <div className="panel" aria-busy="true">
            <Loading />
          </div>
        )}
      </WidgetBoundary>
      {globally && (
        <Button type="button" size="sm" variant="ghost" onClick={globally}>
          {locale === "de" ? "Auf Startseite anzeigen" : "Show on project home"}
          <span className="sr-only">
            {" "}
            {getDashboardWidget(instance.widgetId)?.title[locale]}
          </span>
        </Button>
      )}
    </div>
  );
}

function DashboardSectionRuntime({
  group,
  available,
  filters,
  requests,
  place,
}: {
  group: DashboardLayout["sections"][number];
  available: ReadonlySet<string>;
  filters: DashboardFilters;
  requests: DashboardRequests;
  place?: (instance: DashboardWidgetInstance) => void;
}) {
  const { locale } = useWorkspace();
  const [open, setOpen] = useState(true);
  const widgets = group.widgets.filter(({ widgetId }) =>
    available.has(widgetId),
  );
  if (!widgets.length) return null;
  const heading = group.title || (locale === "de" ? "Widgets" : "Widgets");
  return (
    <section className={styles.section} aria-label={heading}>
      {group.title && !group.collapsible && <h2>{group.title}</h2>}
      {group.collapsible && (
        <Button
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {heading}
        </Button>
      )}
      {open && (
        <div className={styles.grid}>
          {widgets.map((instance) => (
            <WidgetSlot
              key={instance.id}
              instance={instance}
              filters={filters}
              requests={requests}
              globally={
                place &&
                getDashboardWidget(instance.widgetId)?.dashboards.includes(
                  "orbit.home",
                )
                  ? () => place(instance)
                  : undefined
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}

function PersonalDashboard({
  state,
  path,
  onClose,
  onSaved,
}: {
  state: DashboardActive;
  path: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale } = useWorkspace();
  const [layout, setLayout] = useState(state.layout);
  const mutation = useMutation(onSaved);
  const [conflict, setConflict] = useState(false);
  const de = locale === "de";
  const request = {
    expectedRevision: state.personal.revision,
    baseToken: state.personal.baseToken,
  };
  async function savePersonal(reset = false) {
    return Boolean(
      await mutation.run(async () => {
        setConflict(false);
        try {
          return reset
            ? await post<DashboardActive>(path + "/personal/reset", request)
            : await put<DashboardActive>(path + "/personal", {
                ...request,
                layout,
              });
        } catch (error) {
          setConflict(error instanceof ApiError && error.status === 409);
          throw error;
        }
      }),
    );
  }
  const guard = useRecordTransition({
    dirty: layout !== state.layout,
    saving: mutation.pending,
    locale,
    save: () => savePersonal(),
    discard: () => setLayout(state.layout),
  });
  return (
    <>
      {guard.dialog}
      {mutation.error && (
        <Alert kind="error">
          {conflict
            ? de
              ? "Layout oder Berechtigung wurde inzwischen geändert."
              : "The layout or permission has changed."
            : mutation.error}
          {conflict && (
            <Button variant="outline" size="sm" onClick={onSaved}>
              {de ? "Aktuellen Stand laden" : "Reload current version"}
            </Button>
          )}
        </Alert>
      )}
      <div className="settings-actions">
        <Button disabled={mutation.pending} onClick={() => void savePersonal()}>
          {de ? "Persönliches Layout speichern" : "Save personal layout"}
        </Button>
        <Button variant="outline" disabled={mutation.pending} onClick={onClose}>
          {de ? "Verwerfen" : "Discard"}
        </Button>
        {state.personal.hasSaved && (
          <Button
            variant="ghost"
            disabled={mutation.pending}
            onClick={() => void savePersonal(true)}
          >
            {de ? "Persönliches Layout zurücksetzen" : "Reset personal layout"}
          </Button>
        )}
      </div>
      <DashboardDesigner
        layout={layout}
        widgets={state.availableWidgetIds.flatMap(
          (id) => getDashboardWidget(id) ?? [],
        )}
        onChange={setLayout}
        locale={locale}
        personal
        policy={state.policy}
        lockedNodeIds={state.profile?.policy.lockedNodeIds}
        busy={mutation.pending}
      />
    </>
  );
}

export function DashboardSurface({
  dashboardId,
  ownHeading = false,
  externalFilters,
}: {
  dashboardId: string;
  ownHeading?: boolean;
  externalFilters?: DashboardFilters;
}) {
  const { project, identity, locale, revision } = useWorkspace();
  const { features, modules } = useShell();
  const pathname = usePathname();
  const definition = getDashboard(dashboardId)!;
  const path = dashboardPath(project.id, dashboardId);
  const securityContext = JSON.stringify([
    identity.user.id,
    project.workspaceId,
    project.id,
    modules.map(({ id, enabled, access }) => [id, enabled, access]),
    revision,
    pathname,
  ]);
  const access = modules
    .map(({ enabled, access }) =>
      enabled
        ? access === "owner"
          ? "o"
          : access === "editor"
            ? "e"
            : access === "viewer"
              ? "v"
              : "n"
        : "0",
    )
    .join("");
  const activePath = useProfiledStudioPath(
    project.id,
    path +
      "/active?" +
      new URLSearchParams({ revision: String(revision), access }),
  );
  const { refresh, data: state, error } = useDashboardActive(activePath);
  const [draftState, setEdit] = useState<DashboardActive | null>(null);
  const [draftAccessChanged, setDraftAccessChanged] = useState(false);
  const accessDenied =
    error instanceof ApiError && [401, 403, 404].includes(error.status);
  const draftRevoked = Boolean(
    draftState &&
    (accessDenied || (state && !canKeepDashboardDraft(draftState, state))),
  );
  const edit = draftRevoked ? null : draftState;
  useEffect(() => {
    if (draftRevoked) {
      setEdit(null);
      setDraftAccessChanged(true);
    }
  }, [draftRevoked]);
  const [overrides, setOverrides] = useState<DashboardFilters>({});
  const mutation = useMutation();
  const requests = useMemo(
    () => new DashboardRequests(),
    [securityContext, state?.availableWidgetIds],
  );
  const de = locale === "de";
  const available = useMemo(
    () => new Set(state?.availableWidgetIds),
    [state?.availableWidgetIds],
  );

  if (!state) {
    if (error)
      return (
        <Alert kind="error">
          <p>
            {de
              ? "Dashboard ist nicht verfügbar."
              : "Dashboard is unavailable."}
          </p>
          <Button variant="outline" onClick={refresh}>
            {de ? "Erneut versuchen" : "Try again"}
          </Button>
        </Alert>
      );
    return <Loading />;
  }
  async function place(
    instance: DashboardWidgetInstance,
    source: DashboardActive,
  ) {
    await mutation.run(async () => {
      const homePath = dashboardPath(project.id, "orbit.home");
      const target = await api<DashboardActive>(homePath + "/active", {
        cache: "no-store",
      });
      await post(homePath + "/personal/place", {
        expectedRevision: target.personal.revision,
        baseToken: target.personal.baseToken,
        sourceDashboardId: dashboardId,
        sourceInstanceId: instance.id,
        sourceBaseToken: source.personal.baseToken,
        sourceRevision: source.personal.revision,
      });
    });
  }
  const filters = externalFilters ?? { ...state.layout.filters, ...overrides };
  const inheriting = state.layout.sections.flatMap((group) =>
    group.widgets.flatMap(({ widgetId, config }) => {
      const widget = available.has(widgetId) && getDashboardWidget(widgetId);
      return widget && config.filterMode !== "own" ? [widget] : [];
    }),
  );
  const availablePeriods = [
    ...new Set(inheriting.flatMap(({ periods }) => periods)),
  ];
  const periodText = dashboardDesignerText(locale).periods;
  const hasPeriod = availablePeriods.length > 0;
  const hasMetric = inheriting.some(({ metrics }) => metrics.length > 0);
  const homePosting =
    dashboardId !== "orbit.home" &&
    features?.homeWidgets &&
    state.policy.globalPlacement;
  return (
    <div className={styles.surface} data-dashboard-id={dashboardId}>
      {ownHeading && (
        <PageHead
          title={definition.title[locale]}
          description={definition.description[locale]}
        />
      )}
      <div className={styles.toolbar}>
        {state.canEditPersonal && !edit && (
          <Button
            variant="outline"
            onClick={() => {
              setEdit(state);
              setDraftAccessChanged(false);
            }}
          >
            {de ? "Dashboard bearbeiten" : "Edit dashboard"}
          </Button>
        )}
        {state.canEdit && !edit && (
          <Button variant="ghost" asChild>
            <Link href={dashboardProjectStudioHref(project.id, dashboardId)}>
              {de ? "In Orbit Studio öffnen" : "Open in Orbit Studio"}
            </Link>
          </Button>
        )}
        {state.profile && (
          <StudioProfileSource profile={state.profile} locale={locale} />
        )}
        {features?.studioProfiles && !edit && (
          <StudioProfilePicker projectId={project.id} locale={locale} />
        )}
      </div>
      {draftAccessChanged && (
        <Alert kind="warning">
          {de
            ? "Die Berechtigung hat sich geändert. Der persönliche Entwurf wurde geschlossen."
            : "Access changed. The personal draft was closed."}
        </Alert>
      )}
      {edit && state.canEditPersonal ? (
        <PersonalDashboard
          key={edit.personal.baseToken + edit.personal.revision}
          state={edit}
          path={path}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            refresh();
          }}
        />
      ) : (
        <>
          {externalFilters === undefined &&
            (hasPeriod || hasMetric) &&
            definition.filters && (
              <div
                className={styles.toolbar}
                aria-label={de ? "Dashboard-Filter" : "Dashboard filters"}
              >
                {hasPeriod && (
                  <label>
                    {de ? "Zeitraum" : "Period"}{" "}
                    <select
                      className="input"
                      value={filters.period ?? ""}
                      onChange={(event) => {
                        const value = event.target.value;
                        setOverrides((old) => ({
                          ...old,
                          period: availablePeriods.find(
                            (period) => period === value,
                          ),
                          startDate:
                            value === "custom" ? old.startDate : undefined,
                          endDate: value === "custom" ? old.endDate : undefined,
                        }));
                      }}
                    >
                      <option value="">
                        {de ? "Widget-Standard" : "Widget default"}
                      </option>
                      {availablePeriods.map((period) => (
                        <option value={period} key={period}>
                          {periodText[period]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {filters.period === "custom" &&
                  (["startDate", "endDate"] as const).map((field) => (
                    <label key={field}>
                      {dashboardDesignerText(locale)[field]}{" "}
                      <input
                        type="date"
                        className="input"
                        value={filters[field] ?? ""}
                        onChange={(event) =>
                          setOverrides((old) => ({
                            ...old,
                            [field]: event.target.value || undefined,
                          }))
                        }
                      />
                    </label>
                  ))}
                {hasMetric && (
                  <label>
                    {de ? "Kennzahl" : "Metric"}{" "}
                    <select
                      className="input"
                      value={filters.metric ?? ""}
                      onChange={(event) => {
                        const value = event.target.value;
                        setOverrides((old) => ({
                          ...old,
                          metric:
                            value === "visits" || value === "pageviews"
                              ? value
                              : undefined,
                        }));
                      }}
                    >
                      <option value="">
                        {de ? "Widget-Standard" : "Widget default"}
                      </option>
                      <option value="visits">
                        {de ? "Besuche" : "Visits"}
                      </option>
                      <option value="pageviews">
                        {de ? "Seitenaufrufe" : "Page views"}
                      </option>
                    </select>
                  </label>
                )}
              </div>
            )}
          {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
          {mutation.success && (
            <Alert>
              {de
                ? "Widget auf der Startseite platziert."
                : "Widget placed on project home."}
            </Alert>
          )}
          {state.layout.sections.every((group) =>
            group.widgets.every(({ widgetId }) => !available.has(widgetId)),
          ) && (
            <p className="muted">
              {de
                ? "Dieses Dashboard enthält keine sichtbaren Widgets."
                : "This dashboard has no visible widgets."}
            </p>
          )}
          {state.layout.sections.map((group) => (
            <DashboardSectionRuntime
              key={group.id}
              group={group}
              filters={filters}
              available={available}
              requests={requests}
              place={
                homePosting && !mutation.pending
                  ? (instance) => void place(instance, state)
                  : undefined
              }
            />
          ))}
        </>
      )}
    </div>
  );
}

/** Native layouts use the same registered cards and grid when Studio is unavailable. */
export function StandardDashboardGrid({
  dashboardId,
  available,
  externalFilters,
}: {
  dashboardId: string;
  available: ReadonlySet<string>;
  externalFilters?: DashboardFilters;
}) {
  const { identity, project, revision } = useWorkspace();
  const definition = getDashboard(dashboardId);
  const layout = useMemo(
    () => standardDashboardLayout(dashboardId),
    [dashboardId],
  );
  const requests = useMemo(
    () => new DashboardRequests(),
    [identity.user.id, project.id, project.workspaceId, revision, available],
  );
  if (!definition) return null;
  return (
    <div className={styles.surface} data-dashboard-id={dashboardId}>
      {layout.sections.map((group) => (
        <DashboardSectionRuntime
          key={group.id}
          group={group}
          filters={externalFilters ?? layout.filters}
          available={available}
          requests={requests}
        />
      ))}
    </div>
  );
}

export function AreaDashboard() {
  const pathname = usePathname();
  const { project, identity, locale } = useWorkspace();
  const { features } = useShell();
  const definition = dashboardRegistry.find(
    ({ id }) =>
      dashboardRuntimeHref(project.id, id) === pathname?.replace(/\/$/, ""),
  );
  if (!definition || features?.studioDashboards !== true)
    return (
      <Alert>
        {locale === "de"
          ? "Dashboard ist nicht verfügbar."
          : "Dashboard is unavailable."}
      </Alert>
    );
  return (
    <DashboardSurface
      key={identity.user.id + ":" + project.id + ":" + definition.id}
      dashboardId={definition.id}
      ownHeading
    />
  );
}

export function DashboardLinks({ source }: { source?: string }) {
  const { project, locale } = useWorkspace();
  const { features } = useShell();
  const path =
    features?.studioDashboards && source ? dashboardPath(project.id) : null;
  const catalog = useResource<DashboardCatalog>(path);
  if (!path || catalog.path !== path || !catalog.data || catalog.error)
    return null;
  const authorized = new Set(catalog.data.dashboards.map(({ id }) => id));
  const links = dashboardRegistry.filter(
    ({ id, module, area }) =>
      authorized.has(id) &&
      id !== "erp.overview" &&
      id !== "orbit.home" &&
      (source === "home" ||
        (source === "erp"
          ? area === "erp"
          : module === source && area !== "erp")),
  );
  if (!links.length) return null;
  return (
    <nav
      className={styles.toolbar}
      aria-label={locale === "de" ? "Bereichsdashboards" : "Area dashboards"}
    >
      {links.map(({ id, title }) => (
        <Button key={id} variant="ghost" size="sm" asChild>
          <Link href={dashboardRuntimeHref(project.id, id)}>
            {title[locale]}
          </Link>
        </Button>
      ))}
    </nav>
  );
}
