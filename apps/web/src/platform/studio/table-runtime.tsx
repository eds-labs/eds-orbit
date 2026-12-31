"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useId, useMemo, useRef, useState } from "react";
import { Columns3, LayoutTemplate, ListFilter } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
  Modal,
  Select,
  Status,
} from "@/components/ui/primitives";
import { ApiError, put, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  StudioTableDefinition,
  StudioTableLayout,
  StudioTablePreferences,
} from "../../../../../packages/studio/src/table";
import {
  studioTableHref,
  studioTablePath,
  type ActiveStudioTable,
  type StudioTablePreferenceResource,
} from "./table-api";
import {
  StudioColumnList,
  studioVisibleColumns,
  type StudioColumnLayout,
} from "./table-columns";
import { StudioProfileSource, useProfiledStudioPath } from "./profile-runtime";
import styles from "./table.module.css";

export { studioColumnStyle, studioTableClassName } from "./table-columns";

const PersonalTableSettings = dynamic(
  () => import("./table-settings").then((module) => module.StudioTableSettings),
  { loading: () => <Loading /> },
);

const emptyPreferences: StudioTablePreferences = {
  schemaVersion: 1,
  activeId: null,
  defaultId: null,
  quick: null,
  views: [],
};

export function useStudioTable(
  projectId: string,
  tableId: string,
  enabled: boolean,
) {
  const path = enabled ? studioTablePath(projectId, tableId) : null;
  const activePath = useProfiledStudioPath(
    projectId,
    path ? `${path}/active` : null,
  );
  const preferenceEndpoint = path ? `${path}/preferences` : null;
  const preferencesPath = useProfiledStudioPath(projectId, preferenceEndpoint);
  const active = useResource<ActiveStudioTable>(activePath);
  const personal = useResource<StudioTablePreferenceResource>(preferencesPath);
  const [lastWrite, setLastWrite] = useState<{
    path: string;
    resource: StudioTablePreferenceResource;
  } | null>(null);
  const working = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<"conflict" | "save" | null>(null);
  const personalResponse =
    personal.path === preferencesPath && personal.data
      ? personal.data
      : undefined;
  const optimistic =
    lastWrite?.path === preferencesPath ? lastWrite?.resource : undefined;
  const activeResource = active.path === activePath ? active.data : undefined;
  const activeContext = activeResource?.preferenceContext;
  const matchingPersonal =
    activeResource && personalResponse?.context === activeContext
      ? personalResponse
      : undefined;
  const remote =
    activeResource &&
    optimistic &&
    optimistic.context === activeContext &&
    optimistic.revision >= (matchingPersonal?.revision ?? -1)
      ? optimistic
      : matchingPersonal;
  const preferences = useMemo(() => {
    if (!remote) return emptyPreferences;
    if (remote === optimistic || !remote.preferences.defaultId)
      return remote.preferences;
    return { ...remote.preferences, activeId: remote.preferences.defaultId };
  }, [optimistic, remote]);
  const profile = activeResource?.profile;
  const standardLayout = activeResource?.layout;
  const definition = activeResource?.definition;
  const selected = preferences.views.find(
    ({ id }) => id === preferences.activeId,
  );
  const published = activeResource?.source === "published";
  const layout = selected?.layout ?? preferences.quick ?? standardLayout;
  const columns = useMemo(() => studioVisibleColumns(layout), [layout]);
  // Settled requests can still yield incompatible preferences. In that case
  // the view can render the active or native fallback without applying them.
  const ready =
    !path ||
    Boolean(
      (activeResource || active.errorPath === activePath) &&
      (personalResponse || personal.errorPath === preferencesPath),
    );
  const resetQueryKey = layout
    ? JSON.stringify([
        selected?.id,
        activeResource?.source,
        profile?.profileId,
        profile?.profileRevision,
        layout.filters.map(({ id, value }) => [id, value]),
      ])
    : "";

  async function savePreferences(next: StudioTablePreferences): Promise<void> {
    if (!preferencesPath || !preferenceEndpoint || !remote || working.current)
      return;
    working.current = true;
    setPending(true);
    setError(null);
    try {
      const saved = await put<StudioTablePreferenceResource>(
        preferenceEndpoint,
        {
          expectedRevision: remote.revision,
          context: remote.context,
          preferences: next,
        },
      );
      setLastWrite({ path: preferencesPath, resource: saved });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) {
        personal.refresh();
        setError("conflict");
      } else {
        setError("save");
      }
      throw failure;
    } finally {
      setPending(false);
      working.current = false;
    }
  }

  function saveLayout(next: StudioTableLayout) {
    return savePreferences(
      selected
        ? {
            ...preferences,
            views: preferences.views.map((view) =>
              view.id === selected.id ? { ...view, layout: next } : view,
            ),
          }
        : { ...preferences, quick: next },
    );
  }

  return {
    projectId,
    tableId,
    layout,
    columns,
    ready,
    published,
    preferences,
    resetQueryKey,
    definition,
    standardLayout,
    canEdit: activeResource?.canEdit ?? false,
    canSavePreferences: Boolean(remote && definition),
    profile,
    pending,
    error,
    savePreferences,
    saveLayout,
    setSort: (sorting: StudioTableLayout["sorting"]) =>
      layout ? saveLayout({ ...layout, sorting }) : Promise.resolve(),
  };
}

export type StudioTableModel = ReturnType<typeof useStudioTable>;

function localizedError(error: StudioTableModel["error"], de: boolean) {
  if (error === "conflict")
    return de
      ? "Die Ansichten wurden in einem anderen Fenster geändert. Prüfe den aktuellen Stand und versuche es erneut."
      : "Views changed in another window. Review the current version and try again.";
  return error
    ? de
      ? "Die Tabellenpräferenzen konnten nicht gespeichert werden."
      : "Could not save table preferences."
    : null;
}

function QuickStudioColumns({
  model,
  locale,
  close,
  definition,
  layout,
}: {
  model: StudioTableModel;
  locale: Locale;
  close: () => void;
  definition: StudioTableDefinition;
  layout: StudioTableLayout;
}) {
  const de = locale === "de";
  const [draft, setDraft] = useState(layout);
  const error = localizedError(model.error, de);
  const reset = () =>
    setDraft((current) => ({
      ...current,
      columns:
        model.standardLayout?.columns ?? definition.standardLayout.columns,
    }));
  return (
    <Modal
      title={de ? "Spalten anpassen" : "Customize columns"}
      wide
      onClose={close}
    >
      <StudioColumnList
        definition={definition}
        layout={draft}
        locale={locale}
        onChange={setDraft}
        policy={model.profile?.policy}
      />
      {error && <Alert kind="error">{error}</Alert>}
      <div className={styles.actions}>
        <Button
          type="button"
          variant="outline"
          disabled={model.pending}
          onClick={reset}
        >
          {de ? "Spalten zurücksetzen" : "Reset columns"}
        </Button>
        <Button
          type="button"
          disabled={draft === layout || model.pending}
          onClick={() => {
            void model.saveLayout(draft).then(close, () => undefined);
          }}
        >
          {de ? "Persönlich speichern" : "Save personal changes"}
        </Button>
      </div>
    </Modal>
  );
}

function PersonalStudioViews({
  model,
  locale,
  close,
  layout,
  workingLayout,
  guardViewChange,
}: {
  model: StudioTableModel;
  locale: Locale;
  close: () => void;
  layout: StudioTableLayout;
  workingLayout?: StudioTableLayout;
  guardViewChange?: (action: () => void) => void;
}) {
  const de = locale === "de";
  const { preferences } = model;
  const [picked, setPicked] = useState(preferences.activeId ?? "");
  const [name, setName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [configured, setConfigured] = useState<StudioTableLayout | null>(null);
  const [settingsTab, setSettingsTab] = useState<"filters" | "options">(
    "filters",
  );
  const selectId = useId();
  const nameId = useId();
  const view = preferences.views.find(({ id }) => id === picked);
  const nextName = name.trim();
  const disabled = model.pending;
  const error = localizedError(model.error, de);
  const mutate = (next: StudioTablePreferences, after?: () => void) => {
    const save = () => {
      void model.savePreferences(next).then(after, () => undefined);
    };
    const nextLayout =
      next.views.find(({ id }) => id === next.activeId)?.layout ??
      next.quick ??
      model.standardLayout;
    const queryDefaults = (configuration?: StudioTableLayout) =>
      JSON.stringify([
        configuration?.sorting,
        configuration?.filters
          .filter(({ value }) => value !== undefined)
          .map(({ id, value }) => [id, value]),
      ]);
    if (
      guardViewChange &&
      (next.activeId !== preferences.activeId ||
        queryDefaults(nextLayout) !== queryDefaults(layout))
    ) {
      guardViewChange(save);
    } else {
      save();
    }
  };
  const add = (configuration: StudioTableLayout) => {
    const id = crypto.randomUUID();
    mutate(
      {
        ...preferences,
        activeId: id,
        views: [
          ...preferences.views,
          { id, name: nextName, layout: configuration },
        ],
      },
      () => {
        setPicked(id);
        setName("");
      },
    );
  };
  const replace = (
    change: { name?: string; layout?: StudioTableLayout },
    after?: () => void,
  ) => {
    if (!view) return;
    mutate(
      {
        ...preferences,
        views: preferences.views.map((existing) =>
          existing.id === view.id ? { ...existing, ...change } : existing,
        ),
      },
      () => {
        setName("");
        after?.();
      },
    );
  };
  if (configured && view && model.definition) {
    const back = () => setConfigured(null);
    return (
      <Modal title={view.name} wide onClose={back}>
        <div className={styles.tools}>
          <Button
            type="button"
            variant="outline"
            aria-pressed={settingsTab === "filters"}
            onClick={() => setSettingsTab("filters")}
          >
            {de ? "Filter und Sortierung" : "Filters and sorting"}
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-pressed={settingsTab === "options"}
            onClick={() => setSettingsTab("options")}
          >
            {de ? "Darstellung" : "Appearance"}
          </Button>
        </div>
        <PersonalTableSettings
          definition={model.definition}
          layout={configured}
          locale={locale}
          selectedId=""
          tab={settingsTab}
          onChange={setConfigured}
          tabPanel={false}
        />
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="button" variant="outline" onClick={back}>
            {de ? "Zurück" : "Back"}
          </Button>
          <Button
            type="button"
            disabled={disabled || configured === view.layout}
            onClick={() => replace({ layout: configured }, back)}
          >
            {de ? "Ansicht speichern" : "Save view"}
          </Button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal
      title={de ? "Gespeicherte Tabellenansichten" : "Saved table views"}
      onClose={close}
    >
      <div className={styles.fields}>
        <label htmlFor={selectId}>{de ? "Ansicht" : "View"}</label>
        <Select
          id={selectId}
          value={picked}
          disabled={disabled}
          onChange={(event) => {
            setPicked(event.target.value);
            setConfirmDelete(false);
            setName("");
          }}
        >
          <option value="">
            {de
              ? "Projektstandard / persönliche Spalten"
              : "Project default / personal columns"}
          </option>
          {preferences.views.map(({ id, name: title }) => (
            <option value={id} key={id}>
              {title}
              {preferences.defaultId === id
                ? de
                  ? " · Standard"
                  : " · Default"
                : ""}
            </option>
          ))}
        </Select>
        <label htmlFor={nameId}>{de ? "Name" : "Name"}</label>
        <Input
          id={nameId}
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      <div className={styles.actions}>
        <Button
          type="button"
          disabled={disabled || (preferences.activeId ?? "") === picked}
          onClick={() =>
            mutate({ ...preferences, activeId: picked || null }, close)
          }
        >
          {de ? "Ansicht verwenden" : "Apply view"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={disabled || !view || preferences.defaultId === picked}
          onClick={() =>
            mutate({ ...preferences, defaultId: picked, activeId: picked })
          }
        >
          {de ? "Als Standard setzen" : "Set as default"}
        </Button>
        {preferences.defaultId && (
          <Button
            type="button"
            variant="ghost"
            disabled={disabled}
            onClick={() => mutate({ ...preferences, defaultId: null })}
          >
            {de ? "Persönlichen Standard entfernen" : "Clear personal default"}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={disabled || !nextName || preferences.views.length >= 12}
          onClick={() => add(workingLayout ?? layout)}
        >
          {de ? "Ansicht anlegen" : "Create view"}
        </Button>
        {view && (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => {
                setSettingsTab("filters");
                setConfigured(view.layout);
              }}
            >
              {de ? "Ansicht konfigurieren" : "Configure view"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || !nextName}
              onClick={() => replace({ name: nextName })}
            >
              {de ? "Umbenennen" : "Rename"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || !nextName || preferences.views.length >= 12}
              onClick={() => add(view.layout)}
            >
              {de ? "Duplizieren" : "Duplicate"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || !model.standardLayout}
              onClick={() => replace({ layout: model.standardLayout })}
            >
              {de ? "Ansicht zurücksetzen" : "Reset view"}
            </Button>
            {confirmDelete ? (
              <Button
                type="button"
                variant="destructive"
                disabled={disabled}
                onClick={() =>
                  mutate(
                    {
                      ...preferences,
                      views: preferences.views.filter(
                        ({ id }) => id !== picked,
                      ),
                      activeId:
                        preferences.activeId === picked
                          ? null
                          : preferences.activeId,
                      defaultId:
                        preferences.defaultId === picked
                          ? null
                          : preferences.defaultId,
                    },
                    () => {
                      setPicked("");
                      setConfirmDelete(false);
                    },
                  )
                }
              >
                {de ? "Entfernen bestätigen" : "Confirm removal"}
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                disabled={disabled}
                onClick={() => setConfirmDelete(true)}
              >
                {de ? "Entfernen" : "Remove"}
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export function StudioTableTools({
  model,
  returnTo,
  locale,
  compact = false,
  workingLayout,
  guardViewChange,
}: {
  model: StudioTableModel;
  returnTo: string;
  locale: Locale;
  compact?: boolean;
  workingLayout?: StudioTableLayout;
  guardViewChange?: (action: () => void) => void;
}) {
  const [dialog, setDialog] = useState<"columns" | "views" | null>(null);
  if (!model.layout || !model.definition || !model.ready) return null;
  const de = locale === "de";
  const columnsLabel = de ? "Spalten anpassen" : "Customize columns";
  const viewsLabel = de ? "Gespeicherte Ansichten" : "Saved views";
  const editLabel = de ? "Tabellenlayout bearbeiten" : "Edit table layout";
  return (
    <div className={styles.tools}>
      <StudioProfileSource profile={model.profile} locale={locale} />
      {model.canSavePreferences && (
        <>
          {(!model.profile ||
            model.profile.policy.tableColumns ||
            model.profile.policy.tableOrder ||
            model.profile.policy.tableWidths ||
            model.profile.policy.tablePinning) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={compact ? columnsLabel : undefined}
              onClick={() => setDialog("columns")}
            >
              <Columns3 aria-hidden="true" />
              {compact ? (de ? "Spalten" : "Columns") : columnsLabel}
            </Button>
          )}
          {model.profile?.policy.tableViews !== false && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={compact ? viewsLabel : undefined}
              onClick={() => setDialog("views")}
            >
              <ListFilter aria-hidden="true" />
              {compact ? (de ? "Ansichten" : "Views") : viewsLabel}
            </Button>
          )}
        </>
      )}
      {model.canEdit && (
        <Button asChild size="sm" variant="outline">
          <Link
            aria-label={compact ? editLabel : undefined}
            prefetch={false}
            href={studioTableHref(model.projectId, model.tableId, returnTo)}
          >
            <LayoutTemplate aria-hidden="true" />
            {compact ? (de ? "Tabellenlayout" : "Layout") : editLabel}
          </Link>
        </Button>
      )}
      {!dialog && model.error && (
        <Alert kind="error">{localizedError(model.error, de)}</Alert>
      )}
      {dialog === "columns" && (
        <QuickStudioColumns
          model={model}
          locale={locale}
          close={() => setDialog(null)}
          definition={model.definition}
          layout={model.layout}
        />
      )}
      {dialog === "views" && (
        <PersonalStudioViews
          model={model}
          locale={locale}
          close={() => setDialog(null)}
          layout={model.layout}
          workingLayout={workingLayout}
          guardViewChange={guardViewChange}
        />
      )}
    </div>
  );
}

export function StudioTableCell({
  column,
  config,
  value,
  locale,
  currency,
  unit,
}: {
  column: StudioTableDefinition["columns"][number];
  config?: StudioColumnLayout;
  value: unknown;
  locale: Locale;
  currency?: string;
  unit?: string;
}) {
  const lang = locale === "de" ? "de-DE" : "en-GB";
  if (value === undefined || value === null || value === "")
    return (
      <span aria-label={locale === "de" ? "Kein Wert" : "No value"}>—</span>
    );
  const stringValue = typeof value === "string" ? value : String(value);
  const numberValue =
    typeof value === "number" || typeof value === "string"
      ? Number(value)
      : NaN;
  const type: string = column.renderer;
  const format: string | undefined = config?.format;
  if (typeof value === "boolean")
    return (
      <span>
        {value
          ? locale === "de"
            ? "Ja"
            : "Yes"
          : locale === "de"
            ? "Nein"
            : "No"}
      </span>
    );
  if (Array.isArray(value))
    return (
      <span className={styles.tags}>
        {value
          .filter(
            (item) => typeof item === "string" || typeof item === "number",
          )
          .map((item, index) => (
            <Badge key={index}>{item}</Badge>
          ))}
      </span>
    );
  if (
    [
      "integer",
      "decimal",
      "quantity",
      "currency",
      "percent",
      "calculated",
    ].includes(type) &&
    Number.isFinite(numberValue)
  ) {
    const numberOptions: Intl.NumberFormatOptions =
      type === "currency" && currency && /^[A-Z]{3}$/.test(currency)
        ? { style: "currency", currency }
        : type === "percent"
          ? { style: "percent", maximumFractionDigits: 2 }
          : {
              maximumFractionDigits: type === "integer" ? 0 : 6,
              ...(format === "compact" ? { notation: "compact" } : {}),
            };
    return (
      <span>
        {new Intl.NumberFormat(lang, numberOptions).format(numberValue)}
        {unit ? ` ${unit}` : ""}
      </span>
    );
  }
  if (
    ["date", "dateTime", "datetime"].includes(type) &&
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)
  ) {
    const date = new Date(value);
    if (Number.isFinite(date.getTime()))
      return (
        <time dateTime={value}>
          {new Intl.DateTimeFormat(lang, {
            dateStyle: format === "long" ? "long" : "short",
            ...(type === "date" ? { timeZone: "UTC" } : { timeStyle: "short" }),
          }).format(date)}
        </time>
      );
  }
  if (typeof value === "object" || typeof value === "function")
    return <span>—</span>;
  if (type === "status") return <Status value={value} label={stringValue} />;
  if (type === "badge" || type === "icon") return <Badge>{stringValue}</Badge>;
  if (format === "wrap" || type === "multiline")
    return <span className={styles.wrapValue}>{stringValue}</span>;
  return (
    <span className={styles.ellipsis} title={stringValue}>
      {stringValue}
    </span>
  );
}
