"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { History, Redo2, Undo2 } from "lucide-react";
import {
  Alert,
  Button,
  Loading,
  Modal,
  Tabs,
} from "@/components/ui/primitives";
import { ApiError, api, post, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { PageHead } from "@/platform/ui/collection";
import type {
  StudioTableDefinition,
  StudioTableLayout,
} from "../../../../../packages/studio/src/table";
import type { StudioIssue, StudioValidation, StudioVersions } from "./api";
import type { StudioTableDetail } from "./table-api";
import {
  moveStudioColumn,
  studioColumnStyle,
  studioTableClassName,
  studioVisibleColumns,
  StudioColumnResize,
  updateStudioColumn,
} from "./table-columns";
import { StudioTableCell } from "./table-runtime";
import { StudioTableSettings } from "./table-settings";
import styles from "./table.module.css";

const MAX_HISTORY = 40;
const previewWidths = { desktop: 1440, tablet: 800, mobile: 390 };
type PreviewWidth = keyof typeof previewWidths;
type Tab = "column" | "filters" | "options";
type Confirmation =
  | { kind: "publish" | "standard" | "reload" | "exit" }
  | { kind: "restore"; revision: number };
type Snapshot = { name: string; layout: StudioTableLayout };
type EditHistory = {
  previous: Snapshot[];
  current: Snapshot;
  next: Snapshot[];
};

function initialSnapshot(detail: StudioTableDetail, locale: Locale): Snapshot {
  const version = detail.draft?.layout ? detail.draft : detail.published;
  return {
    name: version?.name ?? detail.definition.label[locale],
    layout: version?.layout ?? detail.definition.standardLayout,
  };
}

const exampleNames = {
  de: [
    "Hydraulischer Drucksensor",
    "Digitaler Durchflussmesser",
    "Adapter für Messanschluss",
    "Temperaturfühler",
    "Montagesatz Edelstahl",
  ],
  en: [
    "Hydraulic pressure sensor",
    "Digital flow meter",
    "Gauge port adapter",
    "Temperature probe",
    "Stainless mounting kit",
  ],
};

function previewValue(
  definition: StudioTableDefinition,
  field: StudioTableDefinition["columns"][number],
  row: number,
  locale: Locale,
) {
  if (definition.id === "inventory.article.list") {
    if (field.id === "sku") return `ORB-${1042 + row}`;
    if (field.id === "name") return exampleNames[locale][row];
  }
  if (definition.id === "inventory.article.stock" && field.id === "location") {
    return locale === "de"
      ? `Lagerbereich ${row + 1}`
      : `Warehouse zone ${row + 1}`;
  }
  const sample = field.sample;
  if (typeof sample === "number" && field.renderer !== "percent")
    return sample + row * 3;
  if (typeof sample === "boolean") return row % 2 === 0 && sample;
  return sample;
}

function TablePreview({
  definition,
  layout,
  locale,
  selectedId,
  width,
  editable,
  onSelect,
  onChange,
}: {
  definition: StudioTableDefinition;
  layout: StudioTableLayout;
  locale: Locale;
  selectedId: string;
  width: PreviewWidth;
  editable: boolean;
  onSelect: (columnId: string) => void;
  onChange: (layout: StudioTableLayout) => void;
}) {
  const de = locale === "de";
  const dragging = useRef<string | null>(null);
  const [dimension, setDimension] = useState<{ id: string; width: number }>();
  const previewLayout = dimension
    ? updateStudioColumn(layout, dimension.id, { width: dimension.width })
    : layout;
  const columns = studioVisibleColumns(previewLayout);
  const registered = useMemo(
    () => new Map(definition.columns.map((column) => [column.id, column])),
    [definition.columns],
  );
  return (
    <div
      className={styles.scroll}
      data-preview-size={width}
      role="region"
      tabIndex={0}
      aria-label={de ? "Tabellenvorschau" : "Table preview"}
      style={{ maxWidth: previewWidths[width] }}
    >
      <table
        className={`${styles.preview} ${studioTableClassName(previewLayout)}`}
        style={{
          width: columns.reduce((total, column) => total + column.width, 0),
        }}
      >
        <colgroup>
          {columns.map(({ id, width }) => (
            <col key={id} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((column) => {
              const field = registered.get(column.id);
              if (!field) return null;
              const label = column.label || field.label[locale];
              return (
                <th
                  scope="col"
                  key={column.id}
                  data-studio-pin={column.pin}
                  style={studioColumnStyle(columns, column.id)}
                  data-selected={selectedId === column.id ? "true" : undefined}
                  onDragOver={(event) => {
                    if (dragging.current) event.preventDefault();
                  }}
                  onDrop={(event) => {
                    if (!dragging.current) return;
                    event.preventDefault();
                    onChange(
                      moveStudioColumn(layout, dragging.current, column.id),
                    );
                    dragging.current = null;
                  }}
                >
                  <button
                    type="button"
                    aria-pressed={selectedId === column.id}
                    draggable={editable}
                    onClick={() => onSelect(column.id)}
                    onDragStart={(event) => {
                      dragging.current = column.id;
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", column.id);
                    }}
                    onDragEnd={() => {
                      dragging.current = null;
                    }}
                  >
                    {label}
                  </button>
                  {editable && (
                    <StudioColumnResize
                      width={
                        layout.columns.find(({ id }) => id === column.id)!.width
                      }
                      min={field.minWidth}
                      max={field.maxWidth}
                      label={`${label} · ${de ? "Breite ändern" : "Resize"}`}
                      onPreview={(value) =>
                        setDimension(
                          value === undefined
                            ? undefined
                            : { id: column.id, width: value },
                        )
                      }
                      onCommit={(value) =>
                        onChange(
                          updateStudioColumn(layout, column.id, {
                            width: value,
                          }),
                        )
                      }
                    />
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {[0, 1, 2, 3, 4].map((row, index) => (
            <tr key={row}>
              {columns.map((column) => {
                const field = registered.get(column.id);
                if (!field) return null;
                const value = previewValue(definition, field, index, locale);
                return (
                  <td
                    key={column.id}
                    data-studio-pin={column.pin}
                    style={studioColumnStyle(columns, column.id)}
                  >
                    <StudioTableCell
                      column={field}
                      config={column}
                      locale={locale}
                      value={value}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ColumnLibrary({
  definition,
  layout,
  locale,
  selectedId,
  onSelect,
}: {
  definition: StudioTableDefinition;
  layout: StudioTableLayout;
  locale: Locale;
  selectedId: string;
  onSelect: (columnId: string) => void;
}) {
  const de = locale === "de";
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const query = search.trim().toLocaleLowerCase(locale);
  const categories = [
    ...new Set(definition.columns.map((column) => column.category[locale])),
  ].sort();
  const results = definition.columns.filter(
    (column) =>
      (!category || column.category[locale] === category) &&
      (!query ||
        `${column.label[locale]} ${column.id} ${column.description[locale]}`
          .toLocaleLowerCase(locale)
          .includes(query)),
  );
  return (
    <aside
      className={styles.readingSurface}
      aria-label={de ? "Spaltenbibliothek" : "Column library"}
    >
      <h2>{de ? "Spalten" : "Columns"}</h2>
      <div className={styles.fields}>
        <label htmlFor="studio-table-search">
          {de ? "Spalten suchen" : "Search columns"}
        </label>
        <input
          id="studio-table-search"
          type="search"
          className="input"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <label htmlFor="studio-table-category">
          {de ? "Kategorie" : "Category"}
        </label>
        <select
          id="studio-table-category"
          className="input"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="">{de ? "Alle Kategorien" : "All categories"}</option>
          {categories.map((type) => (
            <option value={type} key={type}>
              {type}
            </option>
          ))}
        </select>
      </div>
      {results.length === 0 ? (
        <p>{de ? "Keine passenden Spalten." : "No matching columns."}</p>
      ) : (
        <ul className={styles.library}>
          {results.map((column) => (
            <li key={column.id}>
              <button
                type="button"
                aria-pressed={selectedId === column.id}
                onClick={() => onSelect(column.id)}
              >
                <strong>{column.label[locale]}</strong>
                <small>
                  {column.protected
                    ? de
                      ? "Geschützt"
                      : "Protected"
                    : layout.columns.some(
                          ({ id, visible }) => id === column.id && visible,
                        )
                      ? de
                        ? "Sichtbar"
                        : "Visible"
                      : de
                        ? "Ausgeblendet"
                        : "Hidden"}
                </small>
                <small>{column.description[locale]}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

/** Shared table designer workbench. Its parent owns the selected layout and its persistence. */
export function StudioTableWorkbench({
  definition,
  layout,
  locale,
  editable,
  pending = false,
  onChange,
}: {
  definition: StudioTableDefinition;
  layout: StudioTableLayout;
  locale: Locale;
  editable: boolean;
  pending?: boolean;
  onChange: (layout: StudioTableLayout) => void;
}) {
  const de = locale === "de";
  const [selectedId, setSelectedId] = useState(definition.columns[0]?.id ?? "");
  const [tab, setTab] = useState<Tab>("column");
  const [width, setWidth] = useState<PreviewWidth>("desktop");

  function selectColumn(id: string) {
    setSelectedId(id);
    setTab("column");
  }

  return (
    <div className={editable ? styles.workbench : undefined}>
      {editable && (
        <ColumnLibrary
          definition={definition}
          layout={layout}
          locale={locale}
          selectedId={selectedId}
          onSelect={selectColumn}
        />
      )}
      <section className={`${styles.readingSurface} ${styles.previewColumn}`}>
        <div className={styles.previewControls}>
          <h2>{de ? "Tabellenvorschau" : "Table preview"}</h2>
          <label>
            {de ? "Ansichtsgröße" : "Viewport"}
            <select
              className="input"
              value={width}
              onChange={(event) => setWidth(event.target.value as PreviewWidth)}
            >
              <option value="desktop">Desktop</option>
              <option value="tablet">Tablet</option>
              <option value="mobile">{de ? "Mobil" : "Mobile"}</option>
            </select>
          </label>
          <small className={styles.context}>
            {de ? "Synthetische Daten" : "Synthetic data"}
          </small>
        </div>
        <TablePreview
          definition={definition}
          layout={layout}
          locale={locale}
          selectedId={selectedId}
          width={width}
          editable={editable && !pending}
          onSelect={selectColumn}
          onChange={(nextLayout) => onChange(nextLayout)}
        />
      </section>
      {editable && (
        <section
          className={`${styles.readingSurface} ${styles.inspector}`}
          aria-label={de ? "Eigenschaften" : "Properties"}
        >
          <h2>{de ? "Eigenschaften" : "Properties"}</h2>
          <Tabs
            idPrefix="studio-table-properties"
            label={de ? "Tabelleneinstellungen" : "Table settings"}
            tabs={[
              { key: "column", label: de ? "Spalte" : "Column" },
              { key: "filters", label: "Filter" },
              { key: "options", label: de ? "Darstellung" : "Appearance" },
            ]}
            value={tab}
            onChange={(value) => setTab(value as Tab)}
          />
          <StudioTableSettings
            definition={definition}
            layout={layout}
            locale={locale}
            selectedId={selectedId}
            tab={tab}
            onChange={(nextLayout) => onChange(nextLayout)}
          />
        </section>
      )}
    </div>
  );
}

export function StudioTableDesigner({
  initial,
  locale,
  path,
  returnTo,
}: {
  initial: StudioTableDetail;
  locale: Locale;
  path: string;
  returnTo: string;
}) {
  const router = useRouter();
  const de = locale === "de";
  const [detail, setDetail] = useState(initial);
  const [history, setHistory] = useState<EditHistory>(() => ({
    previous: [],
    current: initialSnapshot(initial, locale),
    next: [],
  }));
  const [preview, setPreview] = useState(!initial.table.permissions.edit);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<StudioVersions>();
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsError, setVersionsError] = useState(false);
  const [issues, setIssues] = useState<StudioIssue[]>([]);
  const [message, setMessage] = useState<{
    kind: "success" | "error";
    text: string;
  }>();
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const working = useRef(false);
  const cancelConfirmation = useRef<HTMLButtonElement>(null);
  const restoreLauncher = useRef<HTMLButtonElement | null>(null);
  const { current, previous, next } = history;
  const { layout, name } = current;
  const { definition } = detail;
  const permissions = detail.table.permissions;
  const dirty =
    JSON.stringify(current) !== JSON.stringify(initialSnapshot(detail, locale));
  const editor = permissions.edit && !preview;

  useEffect(() => {
    if (!dirty) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);

  useEffect(() => {
    if (confirmation) {
      cancelConfirmation.current?.focus();
    } else if (versionsOpen && restoreLauncher.current) {
      restoreLauncher.current.focus();
      restoreLauncher.current = null;
    }
  }, [confirmation, versionsOpen]);

  function edit(changes: Partial<Snapshot>) {
    if (!permissions.edit || pending) return;
    setHistory((state) => ({
      previous: [...state.previous.slice(1 - MAX_HISTORY), state.current],
      current: { ...state.current, ...changes },
      next: [],
    }));
    setMessage(undefined);
    setIssues([]);
  }
  function handleExit(event: MouseEvent<HTMLAnchorElement>) {
    if (!dirty) return;
    event.preventDefault();
    setConfirmation({ kind: "exit" });
  }
  function accept(updated: StudioTableDetail) {
    setDetail(updated);
    setHistory({
      previous: [],
      current: initialSnapshot(updated, locale),
      next: [],
    });
    setVersions(undefined);
    setIssues([]);
    setConflict(false);
  }
  async function act(task: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setPending(true);
    setMessage(undefined);
    try {
      await task();
    } catch (error) {
      const changed = error instanceof ApiError && error.status === 409;
      setConflict(changed);
      setMessage({
        kind: "error",
        text: changed
          ? de
            ? "Das Tabellenlayout wurde inzwischen geändert. Lade die aktuelle Revision, bevor du fortfährst."
            : "The table layout has changed. Load the current revision before continuing."
          : de
            ? "Die Aktion ist fehlgeschlagen. Prüfe das Layout und versuche es erneut."
            : "The action failed. Check the layout and try again.",
      });
    } finally {
      working.current = false;
      setPending(false);
    }
  }
  async function validate(showSuccess: boolean) {
    const result = await post<StudioValidation>(`${path}/validate`, { layout });
    setIssues(result.issues);
    if (result.valid && showSuccess)
      setMessage({
        kind: "success",
        text: de
          ? "Das Tabellenlayout kann veröffentlicht werden."
          : "The table layout is ready to publish.",
      });
    return result.valid;
  }
  async function saveDraft() {
    accept(
      await put<StudioTableDetail>(`${path}/draft`, {
        layout,
        name: name.trim(),
        expectedRevision: detail.revision,
      }),
    );
    setMessage({
      kind: "success",
      text: de ? "Entwurf gespeichert." : "Draft saved.",
    });
  }
  async function loadVersions(before?: number) {
    setVersionsError(false);
    setVersionsLoading(true);
    try {
      const page = await api<StudioVersions>(
        `${path}/versions${before ? `?beforeRevision=${before}` : ""}`,
      );
      setVersions((current) =>
        !before || !current
          ? page
          : { ...page, versions: [...current.versions, ...page.versions] },
      );
    } catch {
      setVersionsError(true);
    } finally {
      setVersionsLoading(false);
    }
  }
  function askRestore(
    event: MouseEvent<HTMLButtonElement>,
    action: Confirmation,
  ) {
    restoreLauncher.current = event.currentTarget;
    setConfirmation(action);
  }
  function confirm() {
    if (!confirmation) return;
    const action = confirmation;
    setConfirmation(null);
    if (versionsOpen) {
      restoreLauncher.current = null;
      setVersionsOpen(false);
    }
    if (action.kind === "exit") {
      router.push(returnTo);
      return;
    }
    void act(async () => {
      if (action.kind === "reload") {
        accept(await api<StudioTableDetail>(path));
        return;
      }
      if (action.kind === "publish" && !(await validate(false))) return;
      const endpoint =
        action.kind === "standard" ? "restore-standard" : action.kind;
      accept(
        await post<StudioTableDetail>(`${path}/${endpoint}`, {
          expectedRevision: detail.revision,
          ...(action.kind === "restore" ? { revision: action.revision } : {}),
        }),
      );
      setMessage({
        kind: "success",
        text:
          action.kind === "publish"
            ? de
              ? "Tabellenlayout veröffentlicht."
              : "Table layout published."
            : de
              ? "Tabellenlayout wiederhergestellt."
              : "Table layout restored.",
      });
    });
  }
  const confirmTitle =
    confirmation?.kind === "publish"
      ? de
        ? "Tabellenlayout veröffentlichen"
        : "Publish table layout"
      : confirmation?.kind === "exit"
        ? de
          ? "Ungespeicherte Änderungen verwerfen?"
          : "Discard unsaved changes?"
        : confirmation?.kind === "reload"
          ? de
            ? "Aktuelle Revision laden?"
            : "Load current revision?"
          : de
            ? "Tabellenlayout wiederherstellen"
            : "Restore table layout";
  const confirmDescription =
    confirmation?.kind === "publish"
      ? de
        ? "Der gespeicherte Entwurf wird zum Projektstandard."
        : "The saved draft becomes the project default."
      : confirmation?.kind === "restore" || confirmation?.kind === "standard"
        ? de
          ? "Diese Aktion ändert den aktiven Projektstandard."
          : "This changes the active project default."
        : undefined;
  return (
    <>
      <PageHead
        title={definition.label[locale]}
        description={
          de ? "Orbit Studio · Tabellenlayout" : "Orbit Studio · Table layout"
        }
      >
        <Button asChild variant="outline">
          <Link href={returnTo} onClick={handleExit}>
            {de ? "Editor verlassen" : "Exit editor"}
          </Link>
        </Button>
      </PageHead>
      <section
        className={`${styles.toolbar} ${styles.readingSurface}`}
        aria-label={de ? "Layoutaktionen" : "Layout actions"}
      >
        <label>
          {de ? "Layoutname" : "Layout name"}
          <input
            className="input"
            value={name}
            maxLength={120}
            readOnly={!permissions.edit || pending}
            onChange={(event) => edit({ name: event.target.value })}
          />
        </label>
        <div className={styles.tools}>
          {permissions.edit && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={de ? "Rückgängig" : "Undo"}
                disabled={pending || !previous.length}
                onClick={() =>
                  setHistory({
                    previous: previous.slice(0, -1),
                    current: previous.at(-1)!,
                    next: [current, ...next],
                  })
                }
              >
                <Undo2 aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={de ? "Wiederholen" : "Redo"}
                disabled={pending || !next.length}
                onClick={() =>
                  setHistory({
                    previous: [...previous, current],
                    current: next[0]!,
                    next: next.slice(1),
                  })
                }
              >
                <Redo2 aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                aria-pressed={preview}
                onClick={() => setPreview(!preview)}
              >
                {preview
                  ? de
                    ? "Editor anzeigen"
                    : "Show editor"
                  : de
                    ? "Vorschau"
                    : "Preview"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  void act(async () => {
                    await validate(true);
                  });
                }}
              >
                {de ? "Layout prüfen" : "Validate layout"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!dirty || !name.trim() || pending || conflict}
                onClick={() => {
                  void act(saveDraft);
                }}
              >
                {de ? "Entwurf speichern" : "Save draft"}
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => {
              setVersionsOpen(true);
              if (!versions) void loadVersions();
            }}
          >
            <History aria-hidden="true" />
            {de ? "Versionen" : "Versions"}
          </Button>
          {permissions.publish && (
            <Button
              type="button"
              disabled={!detail.draft?.layout || dirty || pending || conflict}
              onClick={() => setConfirmation({ kind: "publish" })}
            >
              {de ? "Layout veröffentlichen" : "Publish layout"}
            </Button>
          )}
        </div>
      </section>
      {message && (
        <Alert kind={message.kind}>
          {message.text}
          {conflict && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setConfirmation({ kind: "reload" })}
            >
              {de ? "Neu laden" : "Reload"}
            </Button>
          )}
        </Alert>
      )}
      {issues.length > 0 && (
        <Alert kind="error">
          <ul>
            {issues.map((issue, index) => (
              <li key={`${issue.path}:${index}`}>
                {issue.path} · {issue.message}
              </li>
            ))}
          </ul>
        </Alert>
      )}
      <StudioTableWorkbench
        definition={definition}
        layout={layout}
        locale={locale}
        editable={editor}
        pending={pending}
        onChange={(nextLayout) => edit({ layout: nextLayout })}
      />
      {(versionsOpen || confirmation) && (
        <Modal
          title={
            confirmation
              ? confirmTitle
              : de
                ? "Layoutversionen"
                : "Layout versions"
          }
          description={confirmation ? confirmDescription : undefined}
          onClose={() =>
            confirmation ? setConfirmation(null) : setVersionsOpen(false)
          }
        >
          {versionsOpen && (
            <div hidden={Boolean(confirmation)}>
              {versionsLoading && (
                <Loading
                  label={
                    de ? "Versionen werden geladen …" : "Loading versions…"
                  }
                />
              )}
              {versionsError && (
                <Alert kind="error">
                  {de
                    ? "Versionen konnten nicht geladen werden."
                    : "Could not load versions."}{" "}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void loadVersions();
                    }}
                  >
                    {de ? "Erneut versuchen" : "Try again"}
                  </Button>
                </Alert>
              )}
              {versions && (
                <ul className={styles.history}>
                  {versions.versions.map((version) => (
                    <li key={version.revision}>
                      <div>
                        <strong>{version.name}</strong> · {version.revision}{" "}
                        <small>{version.status}</small>
                      </div>
                      {permissions.restore && version.status === "archived" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={(event) =>
                            askRestore(event, {
                              kind: "restore",
                              revision: version.revision,
                            })
                          }
                        >
                          {de ? "Wiederherstellen" : "Restore"}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {versions && !versions.versions.length && (
                <p>
                  {de
                    ? "Es gibt noch keine gespeicherten Versionen."
                    : "There are no saved versions yet."}
                </p>
              )}
              {versions?.nextBeforeRevision && (
                <Button
                  variant="outline"
                  onClick={() => {
                    void loadVersions(versions.nextBeforeRevision!);
                  }}
                >
                  {de ? "Ältere Versionen laden" : "Load older versions"}
                </Button>
              )}
              {permissions.admin && (
                <Button
                  variant="outline"
                  onClick={(event) => askRestore(event, { kind: "standard" })}
                >
                  {de
                    ? "Standardlayout wiederherstellen"
                    : "Restore standard layout"}
                </Button>
              )}
            </div>
          )}
          {confirmation && (
            <div className={styles.actions}>
              <Button
                ref={cancelConfirmation}
                type="button"
                variant="outline"
                onClick={() => setConfirmation(null)}
              >
                {de ? "Abbrechen" : "Cancel"}
              </Button>
              <Button type="button" onClick={confirm}>
                {de ? "Bestätigen" : "Confirm"}
              </Button>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
