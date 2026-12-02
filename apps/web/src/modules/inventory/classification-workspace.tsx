"use client";

import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { PageHead } from "@/platform/ui/collection";
import {
  ConfigurableTable,
  RecordTabs,
  RecordWorkspace,
  ResizableRecordPane,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import { useInventoryAccess } from "./access";
import { inventoryPath } from "./api";
import { useInventoryListPreference } from "./article-list-preference";
import {
  classificationHref,
  classificationListPath,
  classificationPath,
  classificationPreferencePath,
  type ClassificationKind,
  type ClassificationPage,
  type ClassificationRecord,
  type ClassificationStatus,
} from "./classification-api";
import { TagChip, TagColor } from "./classification-chips";
import { ClassificationDialog } from "./classification-dialog";
import {
  InventoryRequestError,
  restrictedInventoryError,
} from "./inventory-request-error";
import { DirectoryPagination, LinkedArticles } from "./manufacturer-relations";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./classification.module.css";
import navigationStyles from "./manufacturer-workspace.module.css";

type Column =
  | "groupNumber"
  | "name"
  | "color"
  | "description"
  | "sortOrder"
  | "articleCount"
  | "active"
  | "updatedAt";
type Section = "master" | "articles";
const pageSize = 25;

const commonColumns: TableView<Column>["columns"] = [
  { id: "description", visible: true, width: 265 },
  { id: "articleCount", visible: true, width: 100 },
  { id: "active", visible: true, width: 100 },
  { id: "updatedAt", visible: true, width: 170 },
];
const defaults: Record<ClassificationKind, TableView<Column>> = {
  "item-groups": {
    columns: [
      { id: "groupNumber", visible: true, width: 156 },
      { id: "name", visible: true, width: 210 },
      ...commonColumns,
      { id: "sortOrder", visible: false, width: 128 },
    ],
    sort: { id: "sortOrder", direction: "asc" },
  },
  "article-tags": {
    columns: [
      { id: "name", visible: true, width: 210 },
      { id: "color", visible: true, width: 116 },
      ...commonColumns,
    ],
    sort: { id: "name", direction: "asc" },
  },
};

function titleFor(kind: ClassificationKind, locale: Locale) {
  return kind === "item-groups"
    ? locale === "de"
      ? "Warengruppen"
      : "Item groups"
    : locale === "de"
      ? "Artikel-Tags"
      : "Article tags";
}

export function ItemGroupWorkspace() {
  return <ClassificationWorkspace kind="item-groups" />;
}

export function ArticleTagWorkspace() {
  return <ClassificationWorkspace kind="article-tags" />;
}

function ClassificationWorkspace({ kind }: { kind: ClassificationKind }) {
  const { project, identity, locale } = useWorkspace();
  const { write } = useInventoryAccess();
  const scope = `${project.workspaceId}:${project.id}:${identity.user.id}:${kind}`;
  return (
    <Directory
      key={scope}
      {...{ kind, scope, locale, write }}
      projectId={project.id}
    />
  );
}

function Directory({
  kind,
  scope,
  locale,
  write,
  projectId,
}: {
  kind: ClassificationKind;
  scope: string;
  locale: Locale;
  write: boolean;
  projectId: string;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const group = kind === "item-groups";
  const title = titleFor(kind, locale);
  const base = inventoryPath(projectId);
  const id = useId();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState<ClassificationStatus>("all");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<Section>("master");
  const [editing, setEditing] = useState<{
    record?: ClassificationRecord;
  } | null>(null);
  const [saved, setSaved] = useState(false);
  const preference = useInventoryListPreference(
    scope,
    classificationPreferencePath(base, kind),
    defaults[kind],
  );
  const list = useInventoryQuery<ClassificationPage>(
    preference.status === "loading"
      ? null
      : classificationListPath(base, kind, {
          q: filter,
          status,
          page,
          pageSize,
          sort: preference.view.sort.id,
          direction: preference.view.sort.direction,
        }),
  );
  const detail = useInventoryQuery<ClassificationRecord>(
    selectedId ? classificationPath(base, kind, selectedId) : null,
  );
  const unavailable = restrictedInventoryError(list.error);
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  const columns: TableColumn<ClassificationRecord, Column>[] = [
    {
      id: "name",
      primary: true,
      label: L("Name", "Name"),
      render: (row) => row.name,
    },
    ...(group
      ? ([
          {
            id: "groupNumber",
            label: L("Warengruppennummer", "Item group number"),
            render: (row: ClassificationRecord) =>
              "groupNumber" in row ? row.groupNumber : "—",
          },
          {
            id: "sortOrder",
            label: L("Sortierreihenfolge", "Sort order"),
            align: "end",
            render: (row: ClassificationRecord) =>
              "sortOrder" in row ? row.sortOrder.toLocaleString(locale) : "—",
          },
        ] as const)
      : ([
          {
            id: "color",
            label: L("Farbe", "Color"),
            render: (row: ClassificationRecord) =>
              "color" in row ? (
                <TagColor color={row.color} locale={locale} />
              ) : (
                "—"
              ),
          },
        ] as const)),
    {
      id: "description",
      label: L("Beschreibung", "Description"),
      render: (row) => row.description ?? "—",
    },
    {
      id: "articleCount",
      label: L("Artikel", "Articles"),
      align: "end",
      render: (row) => row.articleCount.toLocaleString(locale),
    },
    {
      id: "active",
      label: L("Status", "Status"),
      render: (row) => (
        <Badge tone={row.active ? "success" : "neutral"}>
          {row.active ? L("Aktiv", "Active") : L("Inaktiv", "Inactive")}
        </Badge>
      ),
    },
    {
      id: "updatedAt",
      label: L("Letzte Änderung", "Last updated"),
      render: (row) => date.format(new Date(row.updatedAt)),
    },
  ];
  const record = detail.data;
  const changeFilter = () => {
    setPage(1);
    setSelectedId(null);
    setSaved(false);
  };
  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFilter(query.trim());
    changeFilter();
  };

  return (
    <RecordWorkspace
      navigation={
        <nav
          className={navigationStyles.navigation}
          aria-label={L("Artikelklassifikation", "Article classification")}
        >
          {(["item-groups", "article-tags"] as const).map((catalog) => (
            <Link
              key={catalog}
              href={classificationHref(projectId, catalog)}
              aria-current={kind === catalog ? "page" : undefined}
            >
              {titleFor(catalog, locale)}
            </Link>
          ))}
        </nav>
      }
    >
      <div className={styles.stack}>
        <PageHead
          title={title}
          description={
            group
              ? L(
                  "Kaufmännische Artikelklassifikation verwalten",
                  "Manage commercial article classification",
                )
              : L(
                  "Interne Kennzeichnungen für Artikel verwalten",
                  "Manage internal article labels",
                )
          }
        >
          {write && !unavailable && (
            <Button type="button" onClick={() => setEditing({})}>
              <Plus size={16} aria-hidden="true" />
              {group
                ? L("Warengruppe anlegen", "Create item group")
                : L("Artikel-Tag anlegen", "Create article tag")}
            </Button>
          )}
        </PageHead>
        <div className={styles.actions}>
          <form onSubmit={submitSearch} className={styles.actions}>
            <Field>
              <FieldLabel htmlFor={`${id}-search`}>
                {group
                  ? L("Warengruppen suchen", "Search item groups")
                  : L("Artikel-Tags suchen", "Search article tags")}
              </FieldLabel>
              <Input
                id={`${id}-search`}
                type="search"
                maxLength={160}
                value={query}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setQuery(value);
                  if (!value) {
                    setFilter("");
                    changeFilter();
                  }
                }}
              />
            </Field>
            <Button type="submit" variant="outline">
              {L("Suchen", "Search")}
            </Button>
          </form>
          <Field>
            <FieldLabel htmlFor={`${id}-status`}>
              {L("Nach Status filtern", "Filter by status")}
            </FieldLabel>
            <select
              id={`${id}-status`}
              className="input"
              value={status}
              onChange={(event) => {
                const next = event.currentTarget.value;
                if (next === "all" || next === "active" || next === "inactive")
                  setStatus(next);
                changeFilter();
              }}
            >
              <option value="all">{L("Alle", "All")}</option>
              <option value="active">{L("Aktiv", "Active")}</option>
              <option value="inactive">{L("Inaktiv", "Inactive")}</option>
            </select>
          </Field>
        </div>

        {(preference.status === "load-error" ||
          preference.status === "save-error") && (
          <Alert kind="error">
            {preference.status === "load-error"
              ? L(
                  "Tabellenansicht konnte nicht geladen werden.",
                  "The table view could not be loaded.",
                )
              : L(
                  "Tabellenansicht konnte nicht gespeichert werden.",
                  "The table view could not be saved.",
                )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={preference.retry}
            >
              {L("Erneut versuchen", "Try again")}
            </Button>
          </Alert>
        )}
        {list.error ? (
          <InventoryRequestError
            error={list.error}
            retry={list.refresh}
            locale={locale}
          />
        ) : (
          <ConfigurableTable
            columns={columns}
            label={title}
            view={preference.view}
            defaults={defaults[kind]}
            onViewChange={(view) => {
              if (
                view.sort.id !== preference.view.sort.id ||
                view.sort.direction !== preference.view.sort.direction
              )
                setPage(1);
              preference.update(view);
            }}
            rows={list.data?.items ?? []}
            rowId={(row) => row.id}
            rowLabel={(row) => row.name}
            selectedId={selectedId}
            onSelect={(row) => {
              setSelectedId(row.id);
              setTab("master");
              setSaved(false);
            }}
            loading={list.loading || preference.status === "loading"}
            empty={<Empty title={L("Keine Einträge", "No records")} />}
            locale={locale}
            scrollKey={scope}
          />
        )}
        {list.data && (
          <DirectoryPagination
            {...list.data}
            onPage={setPage}
            locale={locale}
          />
        )}

        {detail.error ? (
          <InventoryRequestError
            error={detail.error}
            retry={detail.refresh}
            locale={locale}
          />
        ) : detail.loading && !record ? (
          <Loading label={L("Details werden geladen …", "Loading details…")} />
        ) : record && !unavailable ? (
          <ResizableRecordPane
            title={record.name}
            label={L("Höhe der Schnellansicht", "Quick details pane height")}
          >
            <RecordTabs<Section>
              tabs={[
                { id: "master", label: L("Stammdaten", "Master data") },
                { id: "articles", label: L("Artikel", "Articles") },
              ]}
              active={tab}
              onChange={setTab}
              label={L("Schnellansicht", "Quick details")}
            >
              {tab === "articles" ? (
                <LinkedArticles
                  key={record.id}
                  {...{ base, projectId, kind, locale }}
                  id={record.id}
                />
              ) : (
                <div className={styles.stack}>
                  <div className={styles.actions}>
                    {"groupNumber" in record ? (
                      <strong>{record.groupNumber}</strong>
                    ) : (
                      <TagChip tag={record} locale={locale} />
                    )}
                    {"groupNumber" in record && (
                      <Badge tone={record.active ? "success" : "neutral"}>
                        {record.active
                          ? L("Aktiv", "Active")
                          : L("Inaktiv", "Inactive")}
                      </Badge>
                    )}
                    <span>
                      {L("Letzte Änderung", "Last updated")} ·{" "}
                      {date.format(new Date(record.updatedAt))}
                    </span>
                  </div>
                  {record.description && (
                    <p className={styles.description}>{record.description}</p>
                  )}
                  <div className={styles.actions}>
                    {write && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setEditing({ record })}
                      >
                        {group
                          ? L("Warengruppe bearbeiten", "Edit item group")
                          : L("Artikel-Tag bearbeiten", "Edit article tag")}
                      </Button>
                    )}
                    {saved && (
                      <span role="status">
                        {L("Änderungen gespeichert.", "Changes saved.")}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </RecordTabs>
          </ResizableRecordPane>
        ) : null}
        {editing && (
          <ClassificationDialog
            {...{ base, kind, locale }}
            original={editing.record}
            onClose={() => {
              setEditing(null);
              if (editing.record) detail.refresh();
            }}
            onSaved={(result) => {
              setEditing(null);
              if (selectedId === result.id) detail.refresh(result);
              else setSelectedId(result.id);
              setTab("master");
              setSaved(true);
              if (status !== "all" && (status === "active") !== result.active) {
                setStatus("all");
                setPage(1);
              }
              if (!editing.record && filter) {
                setFilter("");
                setQuery("");
                setPage(1);
              }
              list.refresh();
            }}
          />
        )}
      </div>
    </RecordWorkspace>
  );
}
