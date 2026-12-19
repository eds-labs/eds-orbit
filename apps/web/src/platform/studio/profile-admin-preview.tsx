"use client";

import { useId, useState, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import {
  Alert,
  Badge,
  Button,
  FieldLabel,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { PageHead } from "@/platform/ui/collection";
import {
  validateStudioLayout,
  type StudioLayout,
  type StudioMode,
} from "../../../../../packages/studio/src/layout";
import {
  studioProfilePolicy,
  studioProfilePolicyKeys,
  type StudioProfilePolicy,
  type StudioProfileView,
} from "../../../../../packages/studio/src/profile";
import {
  validateStudioTableLayout,
  type StudioTableLayout,
} from "../../../../../packages/studio/src/table";
import {
  getDashboardWidget,
  validateDashboardLayout,
  type DashboardLayout,
} from "../../../../../packages/studio/src/dashboard";
import { dashboardPath, type DashboardDetail } from "../dashboard/api";
import { studioDetailPath, type StudioDetail } from "./api";
import {
  profileCandidatePath,
  type ProfileViewChoice,
} from "./profile-admin-api";
import { StudioLayoutUpdateAction } from "./layout-update-action";
import { profilePolicyLabel } from "./profile-admin-fields";
import { studioTablePath, type StudioTableDetail } from "./table-api";
import styles from "./profile-admin.module.css";

const PuckEditor = dynamic(
  () => import("./puck-surface").then((module) => module.StudioPuckEditor),
  { ssr: false, loading: () => <Loading /> },
);
const PuckPreview = dynamic(
  () => import("./puck-surface").then((module) => module.StudioPuckPreview),
  { ssr: false, loading: () => <Loading /> },
);
const TableWorkbench = dynamic(
  () =>
    import("./table-designer").then((module) => module.StudioTableWorkbench),
  { ssr: false, loading: () => <Loading /> },
);

const DashboardWorkbench = dynamic(
  () => import("./dashboard-designer").then(({ DashboardDesigner }) => DashboardDesigner),
  { ssr: false, loading: () => <Loading /> },
);

export type ProfileLayoutSelection = {
  choice: ProfileViewChoice;
  reference?: StudioProfileView;
  edit: boolean;
  policy?: StudioProfilePolicy;
};

type ProfileLayout = StudioLayout | StudioTableLayout;

type WorkspaceProps = {
  projectId: string;
  selection: ProfileLayoutSelection;
  policy: StudioProfilePolicy;
  locale: Locale;
  onClose: () => void;
  onAccept: (layout: Record<string, unknown>) => void;
  onEditState: (dirty: boolean) => void;
};

export function ProfileLayoutWorkspace(props: WorkspaceProps) {
  return props.selection.choice.kind === "dashboard"
    ? <DashboardProfileWorkspace {...props} />
    : <FormOrTableProfileWorkspace {...props} />;
}

function FormOrTableProfileWorkspace({
  projectId,
  selection,
  policy,
  locale,
  onClose,
  onAccept,
  onEditState,
}: WorkspaceProps) {
  const { choice, reference, edit } = selection;
  const l = (de: string, en: string) => (locale === "de" ? de : en);
  const formPath =
    choice.kind === "form" ? studioDetailPath(projectId, choice.key) : null;
  const tablePath =
    choice.kind === "table"
      ? studioTablePath(projectId, choice.id ?? choice.key)
      : null;
  const candidatePath =
    reference?.source === "revision"
      ? profileCandidatePath(projectId, reference)
      : null;
  const form = useResource<StudioDetail>(formPath);
  const table = useResource<StudioTableDetail>(tablePath);
  const candidate = useResource<{ layout: unknown }>(candidatePath);
  const details = formPath ? form : table;
  const detailsPath = formPath ?? tablePath;
  const formDetail = formPath && formPath === form.path ? form.data : null;
  const tableDetail = tablePath && tablePath === table.path ? table.data : null;
  const fallback =
    formDetail?.standardLayout ?? tableDetail?.definition.standardLayout;
  const projectLayout =
    (formDetail?.published?.compatible ? formDetail.published.layout : null) ??
    tableDetail?.published?.layout ??
    fallback;
  const proposal =
    reference?.source === "configuration"
      ? reference.configuration
      : reference?.source === "standard"
        ? fallback
        : reference?.source === "revision" && candidate.path === candidatePath
          ? (candidate.data?.layout ?? (candidate.data ? fallback : undefined))
          : !reference
            ? projectLayout
            : undefined;
  const mode = reference?.source === "configuration" ? "publish" : "stored";
  const validation =
    proposal && formDetail
      ? validateStudioLayout(
          {
            ...formDetail.view,
            ...formDetail.definition,
            fields: formDetail.fields,
            standardLayout: formDetail.standardLayout,
          },
          proposal,
          "publish",
        )
      : proposal && tableDetail
        ? validateStudioTableLayout(tableDetail.definition, proposal, mode)
        : null;
  const hasVariantFallback = Boolean(
    reference && (!proposal || !validation?.ok),
  );
  const supplied = validation?.ok
    ? validation.layout
    : hasVariantFallback
      ? projectLayout
      : fallback;
  const permissions =
    formDetail?.view.permissions ?? tableDetail?.table.permissions;
  const resolvedPolicy = studioProfilePolicy(
    selection.policy ?? policy,
    reference?.policy,
  );

  if (details.errorPath === detailsPath && details.error)
    return (
      <section className={styles.page}>
        <Button type="button" variant="outline" onClick={onClose}>
          {l("Zurück zum Profil", "Back to profile")}
        </Button>
        <Alert kind="error">
          {l(
            "Für diese Ansicht ist keine Vorschau verfügbar.",
            "Preview is unavailable for this view.",
          )}
        </Alert>
      </section>
    );
  if (
    !supplied ||
    (!formDetail && !tableDetail) ||
    (candidatePath && !candidate.data && candidate.errorPath !== candidatePath)
  )
    return <Loading label={l("Layout wird geladen …", "Loading layout…")} />;

  const source =
    hasVariantFallback || !reference
      ? formDetail?.published?.layout || tableDetail?.published?.layout
        ? l("Projektlayout", "Project layout")
        : l("Ausgelieferter Standard", "Delivered standard")
      : reference.source === "configuration"
        ? l("Profileigenes Layout", "Profile layout")
        : reference.source === "revision"
          ? l("Veröffentlichte Layoutrevision", "Published layout revision")
          : l("Ausgelieferter Standard", "Delivered standard");

  return (
    <ProfileLoadedLayout
      form={formDetail}
      table={tableDetail}
      choice={choice}
      initial={supplied}
      editable={edit && Boolean(permissions?.edit)}
      hasVariantFallback={hasVariantFallback}
      locale={locale}
      source={source}
      policy={resolvedPolicy}
      revision={
        !hasVariantFallback && reference?.source === "revision"
          ? reference.revision
          : undefined
      }
      onClose={onClose}
      onAccept={onAccept}
      onEditState={onEditState}
    />
  );
}

function ProfileLoadedLayout({
  form,
  table,
  choice,
  initial,
  editable,
  hasVariantFallback,
  locale,
  source,
  policy,
  revision,
  onClose,
  onAccept,
  onEditState,
}: {
  form: StudioDetail | null;
  table: StudioTableDetail | null;
  choice: ProfileViewChoice;
  initial: ProfileLayout;
  editable: boolean;
  hasVariantFallback: boolean;
  locale: Locale;
  source: string;
  policy: StudioProfilePolicy;
  revision?: number;
  onClose: () => void;
  onAccept: (layout: Record<string, unknown>) => void;
  onEditState: (dirty: boolean) => void;
}) {
  const l = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  const [layout, setLayout] = useState(initial);
  const [mount, setMount] = useState(0);
  const [discard, setDiscard] = useState(false);
  const dirty = JSON.stringify(layout) !== JSON.stringify(initial);

  function change(next: ProfileLayout) {
    setLayout(next);
    onEditState(JSON.stringify(next) !== JSON.stringify(initial));
  }
  const [preview, setPreview] = useState(!editable);
  const modes = form?.definition?.modes ?? ["edit", "view"];
  const [mode, setMode] = useState<StudioMode>(modes[0] ?? "view");
  const [device, setDevice] = useState("desktop");
  const [sample, setSample] = useState("");
  const contexts = form?.definition?.previewContexts ?? [];
  const selectedSample = contexts.find((context) => context.id === sample);
  const locked = studioProfilePolicyKeys.filter((key) => policy[key] === false);
  const profileLayout = layout as StudioLayout & Record<string, unknown>;
  return (
    <section className={styles.page}>
      <PageHead
        title={choice.label[locale]}
        description={l(
          "Profillayout mit Beispieldaten",
          "Profile layout with sample data",
        )}
      >
        <Button
          type="button"
          variant="outline"
          onClick={() => (dirty ? setDiscard(true) : onClose())}
        >
          {editable
            ? l("Abbrechen", "Cancel")
            : l("Zurück zum Profil", "Back to profile")}
        </Button>
        {editable && (
          <>
            <Button
              type="button"
              variant="outline"
              aria-pressed={preview}
              onClick={() => setPreview(!preview)}
            >
              {preview
                ? l("Layout bearbeiten", "Edit layout")
                : l("Vorschau", "Preview")}
            </Button>
            {form && !hasVariantFallback && (
              <StudioLayoutUpdateAction
                viewKey={form.view.key}
                layout={profileLayout}
                locale={locale}
                onApply={(updated) => {
                  change(updated);
                  setMount((version) => version + 1);
                }} />
            )}
            <Button type="button" onClick={() => onAccept(profileLayout)}>
              {l("Layout in Entwurf übernehmen", "Apply layout to draft")}
            </Button>
          </>
        )}
      </PageHead>
      {hasVariantFallback && (
        <Alert kind="warning">
          {l(
            "Die zugeordnete Layoutrevision ist nicht verfügbar oder inkompatibel. Die Vorschau zeigt das gültige Basislayout.",
            "The assigned layout is unavailable or incompatible. This preview shows the valid base layout.",
          )}
        </Alert>
      )}
      <section
        className={styles.section}
        aria-label={l("Layoutherkunft", "Layout origin")}
      >
        <div className={styles.previewHead}>
          <div>
            <strong>{l("Layoutherkunft", "Layout origin")}</strong>
            <span className={styles.meta}>
              {source}
              {revision !== undefined &&
                ` · ${l("Revision", "Revision")} ${revision}`}
            </span>
          </div>
          <Badge>{l("Synthetische Daten", "Synthetic data")}</Badge>
        </div>
        {!!locked.length && (
          <small className={styles.muted}>
            {l("Gesperrte Anpassungen", "Locked customizations")} ·{" "}
            {locked.map((key) => profilePolicyLabel(key, l)).join(", ")}
          </small>
        )}
      </section>
      {form && preview && (
        <section className={`${styles.section} ${styles.preview}`}>
          <div className={styles.columns}>
            <div>
              <FieldLabel htmlFor={id + "-device"}>
                {l("Ansichtsgröße", "Viewport")}
              </FieldLabel>
              <select
                id={id + "-device"}
                className="input"
                value={device}
                onChange={(event) => setDevice(event.target.value)}
              >
                <option value="desktop">Desktop</option>
                <option value="tablet">Tablet</option>
                <option value="mobile">{l("Mobil", "Mobile")}</option>
              </select>
            </div>
            <div>
              <FieldLabel htmlFor={id + "-mode"}>
                {l("Formularmodus", "Form mode")}
              </FieldLabel>
              <select
                id={id + "-mode"}
                className="input"
                value={mode}
                onChange={(event) =>
                  setMode(
                    modes.find((item) => item === event.target.value) ?? "view",
                  )
                }
              >
                {modes.map((item) => (
                  <option key={item} value={item}>
                    {item === "create"
                      ? l("Erstellen", "Create")
                      : item === "edit"
                        ? l("Bearbeiten", "Edit")
                        : l("Anzeigen", "View")}
                  </option>
                ))}
              </select>
            </div>
            {!!contexts.length && (
              <div>
                <FieldLabel htmlFor={id + "-sample"}>
                  {l("Beispieldaten", "Sample data")}
                </FieldLabel>
                <select
                  id={id + "-sample"}
                  className="input"
                  value={sample}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSample(value);
                    const nextMode = contexts.find(
                      (context) => context.id === value,
                    )?.mode;
                    if (nextMode && modes.includes(nextMode)) setMode(nextMode);
                  }}
                >
                  <option value="">{l("Standard", "Default")}</option>
                  {contexts.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label[locale]}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div
            className={styles.previewDevice}
            style={
              {
                "--profile-preview-width":
                  device === "mobile"
                    ? "390px"
                    : device === "tablet"
                      ? "800px"
                      : "100%",
              } as CSSProperties
            }
          >
            <PuckPreview
              detail={form}
              layout={profileLayout}
              locale={locale}
              mode={mode}
              sample={selectedSample}
            />
          </div>
        </section>
      )}
      {form && !preview && (
        <PuckEditor
          key={mount}
          detail={form}
          initialLayout={profileLayout}
          locale={locale}
          onChange={change}
        />
      )}
      {table && (
        <TableWorkbench
          definition={table.definition}
          layout={layout as StudioTableLayout}
          locale={locale}
          editable={editable && !preview}
          onChange={change}
        />
      )}
      {discard && (
        <Modal
          title={l("Layoutänderungen verwerfen?", "Discard layout changes?")}
          onClose={() => setDiscard(false)}
        >
          <div className={styles.actions}>
            <Button type="button" onClick={onClose}>
              {l("Verwerfen", "Discard")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDiscard(false)}
            >
              {l("Weiter bearbeiten", "Keep editing")}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}


function DashboardProfileWorkspace({
  projectId, selection, locale, onClose, onAccept, onEditState,
}: WorkspaceProps) {
  const { choice, reference, edit } = selection;
  const path = dashboardPath(projectId, choice.key);
  const detail = useResource<DashboardDetail>(path);
  const candidatePath = reference?.source === "revision" ? profileCandidatePath(projectId, reference) : null;
  const candidate = useResource<{ layout: unknown }>(candidatePath);
  const de = locale === "de";
  if (detail.error || (candidate.error && candidate.errorPath === candidatePath))
    return <Alert kind="error">
      <p>{de ? "Dashboard-Layout nicht verfügbar." : "Dashboard layout unavailable."}</p>
      <Button variant="outline" onClick={onClose}>{de ? "Zurück zum Profil" : "Back to profile"}</Button>
    </Alert>;
  const state = detail.path === path && detail.data;
  if (!state || (candidatePath && (candidate.path !== candidatePath || !candidate.data))) return <Loading />;
  const standard = state.standardLayout;
  const current = state.published?.layout ?? standard;
  const value = reference?.source === "standard" ? standard
    : reference?.source === "revision" ? candidate.data?.layout ?? standard
    : reference?.source === "configuration" ? reference.configuration : current;
  const parsed = validateDashboardLayout(choice.key, value, "stored");
  const available = new Set(state.availableWidgetIds);
  const initial = parsed.ok ? { ...parsed.layout, sections: parsed.layout.sections.map((group) => ({
    ...group, widgets: group.widgets.filter(({ widgetId }) => available.has(widgetId)),
  })) } : current;
  return <DashboardProfileEditor
    initial={initial} available={state.availableWidgetIds} editable={edit && state.permissions.edit}
    choice={choice} locale={locale} onClose={onClose} onAccept={onAccept} onEditState={onEditState}
  />;
}

function DashboardProfileEditor({
  initial, available, choice, locale, editable, onClose, onAccept, onEditState,
}: Pick<WorkspaceProps, "locale" | "onClose" | "onAccept" | "onEditState"> & {
  initial: DashboardLayout; available: string[]; choice: ProfileViewChoice; editable: boolean;
}) {
  const [layout, setLayout] = useState(initial);
  const de = locale === "de";
  return <section className={styles.page}>
    <PageHead title={choice.label[locale]} description={de ? "Profillayout mit Beispieldaten" : "Profile layout with sample data"}>
      <Button variant="outline" onClick={onClose}>{de ? "Zurück zum Profil" : "Back to profile"}</Button>
      {editable && <Button onClick={() => onAccept(layout)}>
        {de ? "Layout in Entwurf übernehmen" : "Apply layout to draft"}
      </Button>}
    </PageHead>
    <DashboardWorkbench layout={layout} widgets={available.flatMap((id) => getDashboardWidget(id) ?? [])}
      onChange={(next) => {
        setLayout(next);
        onEditState(JSON.stringify(next) !== JSON.stringify(initial));
      }}
      locale={locale} busy={!editable}
    />
  </section>;
}
