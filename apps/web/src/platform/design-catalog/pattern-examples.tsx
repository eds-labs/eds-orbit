"use client";

import { useId, useRef, useState } from "react";
import { CircleCheck, Layers3 } from "lucide-react";
import {
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
  Select,
  Status,
  Switch,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { SettingsNav, type SettingsGroup } from "@/platform/shell/settings-nav";
import { DataList } from "@/platform/ui/collection";
import {
  DashboardGrid,
  FormActions,
  Panel,
  Toolbar,
} from "@/platform/ui/layout-patterns";
import { MasterDetailWorkspace } from "@/platform/ui/master-detail-workspace";
import { Metric } from "@/platform/ui/metric";
import {
  ConfigurableTable,
  RecordTabs,
  RecordWorkspace,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import { WidgetBoundary } from "@/platform/ui/widget-boundary";
import styles from "./design-catalog.module.css";
import { ExampleCode } from "./primitive-examples";

type Copy = (en: string, de: string) => string;

const records = [
  {
    id: "ODS-101",
    names: { en: "Desk lamp", de: "Schreibtischlampe" },
    status: "active",
  },
  {
    id: "ODS-102",
    names: { en: "LED module", de: "LED-Modul" },
    status: "draft",
  },
  {
    id: "ODS-103",
    names: { en: "Light sensor", de: "Lichtsensor" },
    status: "active",
  },
] as const;
type RecordExample = (typeof records)[number];
type ColumnId = "id" | "name" | "status";

const defaultTable: TableView<ColumnId> = {
  columns: [
    { id: "id", visible: true, width: 120 },
    { id: "name", visible: true, width: 190 },
    { id: "status", visible: true, width: 140 },
  ],
  sort: { id: "id", direction: "asc" },
};

export function PatternExamples({ locale }: { locale: Locale }) {
  const copy: Copy = (en, de) => (locale === "de" ? de : en);
  return (
    <div className={styles.stack}>
      <RecordExampleWorkspace locale={locale} copy={copy} />
      <div className={styles.gallery}>
        <SettingsExample locale={locale} copy={copy} />
        <DashboardExample copy={copy} />
      </div>
    </div>
  );
}

function RecordExampleWorkspace({
  locale,
  copy,
}: {
  locale: Locale;
  copy: Copy;
}) {
  const searchId = useId();
  const statusId = useId();
  const draftId = useId();
  const openButton = useRef<HTMLButtonElement>(null);
  const fullHeading = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [view, setView] = useState(defaultTable);
  const [selected, setSelected] = useState<RecordExample>(records[0]);
  const [tab, setTab] = useState<"record" | "history">("record");
  const [full, setFull] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savedNames, setSavedNames] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const name = (record: RecordExample) =>
    savedNames[record.id] ?? record.names[locale];
  const draft = drafts[selected.id] ?? name(selected);
  const statuses = {
    active: copy("Active", "Aktiv"),
    draft: copy("Draft", "Entwurf"),
  };
  const cell = (record: RecordExample, field: ColumnId) =>
    field === "name"
      ? name(record)
      : field === "status"
        ? statuses[record.status]
        : record.id;

  const normalized = query.trim().toLocaleLowerCase(locale);
  const filtered = records
    .filter(
      (record) =>
        (!statusFilter || record.status === statusFilter) &&
        (name(record) + " " + record.id)
          .toLocaleLowerCase(locale)
          .includes(normalized),
    )
    .sort(
      (a, b) =>
        cell(a, view.sort.id).localeCompare(cell(b, view.sort.id), locale) *
        (view.sort.direction === "asc" ? 1 : -1),
    );

  const columns: TableColumn<RecordExample, ColumnId>[] = [
    {
      id: "id",
      label: copy("Item code", "Artikelnummer"),
      render: (record) => record.id,
    },
    { id: "name", label: copy("Name", "Name"), primary: true, render: name },
    {
      id: "status",
      label: copy("Status", "Status"),
      render: (record) => (
        <Status value={record.status} label={statuses[record.status]} />
      ),
    },
  ];

  function selectRecord(record: RecordExample) {
    setSelected(record);
    setSaved(false);
  }

  function openFull() {
    setFull(true);
    requestAnimationFrame(() => fullHeading.current?.focus());
  }

  function showList() {
    setFull(false);
    setTab("record");
    requestAnimationFrame(() => openButton.current?.focus());
  }

  const field = (
    <Field>
      <FieldLabel htmlFor={draftId}>
        {copy("Record name", "Datensatzname")}
      </FieldLabel>
      <Input
        ref={full ? fullHeading : undefined}
        id={draftId}
        value={draft}
        required
        onChange={(event) => {
          const value = event.currentTarget.value;
          setDrafts((previous) => ({ ...previous, [selected.id]: value }));
          setSaved(false);
        }}
      />
    </Field>
  );

  return (
    <Panel
      as="h3"
      title={copy(
        "List, quick edit and full detail",
        "Liste, Schnellbearbeitung und Detailansicht",
      )}
      id="catalog-records"
      data-catalog="records"
    >
      <div className={styles.stack}>
        <p>
          {copy(
            "Put search and filters above the table. Select a row to edit it below. Open the full record for the same draft with more context.",
            "Suche und Filter stehen über der Tabelle. Ein ausgewählter Datensatz lässt sich darunter bearbeiten. Die Detailansicht führt denselben Entwurf mit mehr Kontext weiter.",
          )}
        </p>
        <RecordWorkspace
          navigation={
            <Panel
              as="h4"
              title={copy("Record navigation", "Datensatznavigation")}
            >
              {full ? (
                <Button type="button" variant="secondary" onClick={showList}>
                  {copy("Back to list", "Zurück zur Liste")}
                </Button>
              ) : (
                <DataList
                  items={filtered}
                  getKey={(record) => record.id}
                  empty={copy(
                    "No matching records",
                    "Keine passenden Datensätze",
                  )}
                  render={(record) => (
                    <Button
                      type="button"
                      variant={
                        selected.id === record.id ? "secondary" : "ghost"
                      }
                      size="sm"
                      aria-pressed={selected.id === record.id}
                      onClick={() => selectRecord(record)}
                    >
                      {name(record)}
                    </Button>
                  )}
                />
              )}
            </Panel>
          }
        >
          {full ? (
            <Panel
              as="h4"
              title={copy("Full detail", "Detailansicht") + " · " + selected.id}
            >
              <form
                className={styles.stack}
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = draft.trim();
                  if (value) {
                    setSavedNames((previous) => ({
                      ...previous,
                      [selected.id]: value,
                    }));
                    setSaved(true);
                  }
                }}
              >
                {field}
                <dl className={styles.definition}>
                  <div>
                    <dt>{copy("Item code", "Artikelnummer")}</dt>
                    <dd>{selected.id}</dd>
                  </div>
                  <div>
                    <dt>{copy("Status", "Status")}</dt>
                    <dd>
                      <Status
                        value={selected.status}
                        label={statuses[selected.status]}
                      />
                    </dd>
                  </div>
                </dl>
                <FormActions>
                  <Button type="button" variant="secondary" onClick={showList}>
                    {copy("Close detail", "Detailansicht schließen")}
                  </Button>
                  <Button type="submit" variant="primary">
                    {copy("Save record", "Datensatz speichern")}
                  </Button>
                </FormActions>
                {saved && (
                  <output>
                    {copy(
                      "Record saved for this preview.",
                      "Datensatz für diese Vorschau gespeichert.",
                    )}
                  </output>
                )}
              </form>
            </Panel>
          ) : (
            <MasterDetailWorkspace
              density="compact"
              scope={null}
              locale={locale}
              masterLabel={copy("Preview records", "Vorschau-Datensätze")}
              detailLabel={copy("Quick edit", "Schnellbearbeitung")}
              detailTitle={
                copy("Quick edit", "Schnellbearbeitung") + " · " + selected.id
              }
              detailActive
              master={
                <div className={styles.stack}>
                  <Toolbar
                    label={copy("Record filters", "Datensatzfilter")}
                    search={
                      <Field>
                        <FieldLabel htmlFor={searchId}>
                          {copy("Search records", "Datensätze suchen")}
                        </FieldLabel>
                        <Input
                          id={searchId}
                          type="search"
                          value={query}
                          onChange={(event) =>
                            setQuery(event.currentTarget.value)
                          }
                        />
                      </Field>
                    }
                    filters={
                      <Field>
                        <FieldLabel htmlFor={statusId}>
                          {copy("Filter by status", "Nach Status filtern")}
                        </FieldLabel>
                        <Select
                          id={statusId}
                          value={statusFilter}
                          onChange={(event) =>
                            setStatusFilter(event.currentTarget.value)
                          }
                        >
                          <option value="">
                            {copy("All statuses", "Alle Status")}
                          </option>
                          <option value="active">{statuses.active}</option>
                          <option value="draft">{statuses.draft}</option>
                        </Select>
                      </Field>
                    }
                    actions={
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setQuery("");
                          setStatusFilter("");
                        }}
                      >
                        {copy("Clear filters", "Filter zurücksetzen")}
                      </Button>
                    }
                  />
                  <ConfigurableTable
                    density="compact"
                    label={copy("Example records", "Beispieldatensätze")}
                    rows={filtered}
                    columns={columns}
                    view={view}
                    defaults={defaultTable}
                    onViewChange={setView}
                    rowId={(record) => record.id}
                    rowLabel={name}
                    selectedId={selected.id}
                    onSelect={selectRecord}
                    empty={copy(
                      "No matching records",
                      "Keine passenden Datensätze",
                    )}
                    locale={locale}
                  />
                </div>
              }
              detail={
                <RecordTabs
                  label={copy(
                    "Quick edit sections",
                    "Schnellbearbeitungsbereiche",
                  )}
                  tabs={[
                    { id: "record", label: copy("Record", "Datensatz") },
                    { id: "history", label: copy("History", "Verlauf") },
                  ]}
                  active={tab}
                  onChange={setTab}
                >
                  {tab === "record" ? (
                    <div className={styles.stack}>
                      {field}
                      <FormActions>
                        <Button
                          type="button"
                          variant="primary"
                          ref={openButton}
                          onClick={openFull}
                        >
                          {copy("Open full detail", "Detailansicht öffnen")}
                        </Button>
                      </FormActions>
                    </div>
                  ) : (
                    <p>
                      {copy(
                        "No changes recorded.",
                        "Keine Änderungen erfasst.",
                      )}
                    </p>
                  )}
                </RecordTabs>
              }
            />
          )}
        </RecordWorkspace>
        <ExampleCode>
          {
            "<Toolbar search={search} filters={filters} actions={actions} />\n<ConfigurableTable density=\"compact\" rows={rows} columns={columns} {...tableProps} />"
          }
        </ExampleCode>
      </div>
    </Panel>
  );
}

const settingsGroups: SettingsGroup[] = [
  {
    id: "catalog-preferences",
    label: { en: "Preferences", de: "Einstellungen" },
    tabs: [
      {
        key: "display",
        order: 0,
        group: "catalog-preferences",
        label: { en: "Display", de: "Anzeige" },
      },
      {
        key: "notifications",
        order: 1,
        group: "catalog-preferences",
        label: { en: "Notifications", de: "Benachrichtigungen" },
      },
    ],
  },
];

function SettingsExample({ locale, copy }: { locale: Locale; copy: Copy }) {
  const [section, setSection] = useState("display");
  const picked =
    settingsGroups[0].tabs.find((item) => item.key === section) ??
    settingsGroups[0].tabs[0];
  return (
    <Panel
      as="h3"
      title={copy("Settings", "Einstellungen")}
      id="catalog-settings"
    >
      <div className={styles.stack}>
        <p>
          {copy(
            "Group navigation next to the active settings. On mobile, use a labelled section selector.",
            "Gruppiere die Navigation neben den aktiven Einstellungen. Auf kleinen Bildschirmen übernimmt eine beschriftete Abschnittsauswahl.",
          )}
        </p>
        <div className={styles.inlineSettings}>
          <div>
            <SettingsNav
              groups={settingsGroups}
              value={section}
              hrefOf={() => "#catalog-settings"}
              onSelect={setSection}
              locale={locale}
            />
          </div>
          <Panel as="h4" title={picked.label[locale]}>
            <FieldLabel className={styles.choice} key={picked.key}>
              <Switch defaultChecked={picked.key === "display"} />
              {picked.key === "display"
                ? copy("Show record badges", "Statusbadges anzeigen")
                : copy(
                    "Receive preview reminders",
                    "Vorschau-Erinnerungen erhalten",
                  )}
            </FieldLabel>
          </Panel>
        </div>
      </div>
    </Panel>
  );
}

function DashboardExample({ copy }: { copy: Copy }) {
  const boundaryText = {
    unavailable: copy("Widget unavailable", "Widget nicht verfügbar"),
    retry: copy("Try again", "Erneut versuchen"),
  };
  return (
    <Panel
      as="h3"
      title={copy("Dashboard", "Dashboard")}
      id="catalog-dashboard"
    >
      <div className={styles.stack}>
        <p>
          {copy(
            "Use one panel per widget and give every figure a readable label.",
            "Verwende ein Panel pro Widget und beschrifte jede Kennzahl eindeutig.",
          )}
        </p>
        <DashboardGrid>
          <WidgetBoundary text={boundaryText}>
            <Panel as="h4" title={copy("Record inventory", "Datensatzbestand")}>
              <Metric
                icon={Layers3}
                label={copy("Records", "Datensätze")}
                amount="24"
              />
            </Panel>
          </WidgetBoundary>
          <WidgetBoundary text={boundaryText}>
            <Panel as="h4" title={copy("Review status", "Prüfstatus")}>
              <Metric
                icon={CircleCheck}
                label={copy("Reviewed", "Geprüft")}
                amount="18"
              />
              <Badge tone="success">{copy("On track", "Im Plan")}</Badge>
            </Panel>
          </WidgetBoundary>
        </DashboardGrid>
      </div>
    </Panel>
  );
}
