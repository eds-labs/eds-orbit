"use client";

import { useId, useState, type FormEvent } from "react";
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
import { PageHead } from "@/platform/ui/collection";
import {
  ConfigurableTable,
  RecordTabs,
  RecordWorkspace,
  ResizableRecordPane,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import type { Locale } from "@/lib/i18n";
import {
  attributeKinds,
  technicalUnit,
  type AttributeKind,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import { useInventoryAccess } from "./access";
import { inventoryPath } from "./api";
import {
  attributeGroupsPath,
  attributeKindLabel,
  attributePath,
  attributePreferencePath,
  attributeQueryPath,
  descriptionFor,
  labelFor,
  type AttributeColumn,
  type AttributeDefinition,
  type AttributeDirectory,
  type AttributeGroup,
} from "./attribute-api";
import {
  AttributeAdminDialog,
  type AttributeAdminTarget,
} from "./attribute-admin-dialog";
import { useInventoryListPreference } from "./article-list-preference";
import { attributeValueLabel } from "./attribute-value-field";
import { TagColor } from "./classification-chips";
import {
  InventoryRequestError,
  restrictedInventoryError,
} from "./inventory-request-error";
import { DirectoryPagination } from "./manufacturer-relations";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./attributes.module.css";
import navigationStyles from "./manufacturer-workspace.module.css";

type Section = "definitions" | "groups";
type DetailSection = "overview" | "options";
const defaults: TableView<AttributeColumn> = {
  columns: [
    { id: "code", visible: true, width: 140 },
    { id: "name", visible: true, width: 235 },
    { id: "group", visible: true, width: 170 },
    { id: "kind", visible: true, width: 150 },
    { id: "unitCode", visible: true, width: 105 },
    { id: "categoryCount", visible: true, width: 115 },
    { id: "articleCount", visible: true, width: 105 },
    { id: "filterable", visible: true, width: 120 },
    { id: "active", visible: true, width: 105 },
    { id: "sortOrder", visible: false, width: 122 },
  ],
  sort: { id: "name", direction: "asc" },
};

export function AttributeWorkspace() {
  const { project, identity, locale } = useWorkspace();
  const { write } = useInventoryAccess();
  const scope = [
    project.workspaceId,
    project.id,
    identity.user.id,
    "attributes",
  ].join(":");
  return (
    <AttributesDirectory
      key={scope}
      scope={scope}
      base={inventoryPath(project.id)}
      locale={locale}
      fallbackLocale={project.language}
      write={write}
    />
  );
}

function AttributesDirectory({
  scope,
  base,
  locale,
  fallbackLocale,
  write,
}: {
  scope: string;
  base: string;
  locale: Locale;
  fallbackLocale: string;
  write: boolean;
}) {
  const de = locale === "de";
  const id = useId();
  const [section, setSection] = useState<Section>("definitions");
  const [activeDetail, setActiveDetail] = useState<DetailSection>("overview");
  const [editing, setEditing] = useState<AttributeAdminTarget | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "inactive">("all");
  const [groupId, setGroupId] = useState("");
  const [kind, setKind] = useState<AttributeKind | "">("");
  const [page, setPage] = useState(1);
  const preferences = useInventoryListPreference(
    scope,
    attributePreferencePath(base),
    defaults,
  );
  const groups = useInventoryQuery<{ items: AttributeGroup[] }>(
    attributeGroupsPath(base),
  );
  const groupItems = groups.data?.items ?? [];
  const definitionList = useInventoryQuery<AttributeDirectory>(
    section === "definitions" && preferences.status !== "loading"
      ? attributeQueryPath(base, {
          q: filter,
          status,
          groupId,
          kind,
          page,
          pageSize: 25,
          sort: preferences.view.sort.id,
          direction: preferences.view.sort.direction,
        })
      : null,
  );
  const detail = useInventoryQuery<AttributeDefinition>(
    selectedId && section === "definitions"
      ? attributePath(base, selectedId)
      : null,
  );
  const definition = detail.data;
  const unavailable =
    restrictedInventoryError(groups.error) ||
    restrictedInventoryError(definitionList.error);
  const activeGroups = groupItems.some((group) => group.active);
  const canEdit = write && !unavailable;
  const cols: TableColumn<AttributeDefinition, AttributeColumn>[] = [
    {
      id: "code",
      label: de ? "Merkmalscode" : "Attribute code",
      render: (row) => row.code,
    },
    {
      id: "name",
      label: "Name",
      primary: true,
      render: (row) => labelFor(row, locale, fallbackLocale),
    },
    {
      id: "group",
      label: de ? "Gruppe" : "Group",
      render: (row) => {
        const group = groupItems.find((item) => item.id === row.groupId);
        return group
          ? labelFor(group, locale, fallbackLocale)
          : (row.groupName ?? "—");
      },
    },
    {
      id: "kind",
      label: de ? "Datentyp" : "Data type",
      render: (row) => attributeKindLabel(row.kind, locale),
    },
    {
      id: "unitCode",
      label: de ? "Einheit" : "Unit",
      render: (row) =>
        row.unitCode
          ? (technicalUnit(row.unitCode)?.symbol ?? row.unitCode)
          : "—",
    },
    {
      id: "categoryCount",
      label: de ? "Kategorien" : "Categories",
      align: "end",
      render: (row) => row.categoryCount,
    },
    {
      id: "articleCount",
      label: de ? "Artikel" : "Articles",
      align: "end",
      render: (row) => row.articleCount,
    },
    {
      id: "filterable",
      label: de ? "Filterbar" : "Filterable",
      render: (row) =>
        row.filterable ? (de ? "Ja" : "Yes") : de ? "Nein" : "No",
    },
    {
      id: "active",
      label: de ? "Status" : "Status",
      render: (row) => <Active active={row.active} locale={locale} />,
    },
    {
      id: "sortOrder",
      label: de ? "Reihenfolge" : "Sort order",
      align: "end",
      render: (row) => row.sortOrder,
    },
  ];

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilter(search.trim());
    setPage(1);
  }

  return (
    <RecordWorkspace
      navigation={
        <nav
          className={navigationStyles.navigation}
          aria-label={de ? "Merkmalsverwaltung" : "Attribute management"}
        >
          {(
            [
              { id: "definitions", label: de ? "Merkmale" : "Attributes" },
              {
                id: "groups",
                label: de ? "Merkmalsgruppen" : "Attribute groups",
              },
            ] as const
          ).map((view) => (
            <button
              type="button"
              key={view.id}
              aria-current={section === view.id ? "page" : undefined}
              onClick={() => setSection(view.id)}
            >
              {view.label}
            </button>
          ))}
        </nav>
      }
    >
      <div className={styles.stack}>
        <PageHead
          title={de ? "Artikelmerkmale" : "Article attributes"}
          description={
            de
              ? "Definitionen und Gruppen für Artikelmerkmale verwalten"
              : "Manage attribute definitions and groups"
          }
        >
          {canEdit && (
            <div className={styles.actions}>
              <Button
                type="button"
                onClick={() => setEditing({ kind: "group" })}
                variant="outline"
              >
                <Plus size={16} aria-hidden="true" />
                {de ? "Neue Merkmalsgruppe" : "New attribute group"}
              </Button>
              <Button
                type="button"
                onClick={() => setEditing({ kind: "definition" })}
                disabled={!activeGroups}
              >
                <Plus size={16} aria-hidden="true" />
                {de ? "Neues Merkmal" : "New attribute"}
              </Button>
            </div>
          )}
        </PageHead>
        {groups.error && (
          <InventoryRequestError
            error={groups.error}
            locale={locale}
            retry={groups.refresh}
          />
        )}
        {!activeGroups && canEdit && !groups.loading && (
          <p className={styles.meta}>
            {de
              ? "Lege zuerst eine aktive Merkmalsgruppe an."
              : "Create an active attribute group first."}
          </p>
        )}
        {section === "definitions" ? (
          <section
            className={styles.stack}
            aria-label={de ? "Merkmale" : "Attributes"}
          >
            <div className={styles.actions}>
              <form className={styles.actions} onSubmit={submitSearch}>
                <Field>
                  <FieldLabel htmlFor={id + "-search"}>
                    {de ? "Merkmale suchen" : "Search attributes"}
                  </FieldLabel>
                  <Input
                    id={id + "-search"}
                    value={search}
                    type="search"
                    maxLength={160}
                    onChange={(event) => {
                      setSearch(event.currentTarget.value);
                      if (!event.currentTarget.value) {
                        setFilter("");
                        setPage(1);
                      }
                    }}
                  />
                </Field>
                <Button type="submit" variant="outline">
                  {de ? "Suchen" : "Search"}
                </Button>
              </form>
              <Field>
                <FieldLabel htmlFor={id + "-group"}>
                  {de ? "Nach Gruppe filtern" : "Filter by group"}
                </FieldLabel>
                <select
                  id={id + "-group"}
                  className="input"
                  value={groupId}
                  onChange={(event) => {
                    setGroupId(event.currentTarget.value);
                    setPage(1);
                  }}
                >
                  <option value="">{de ? "Alle Gruppen" : "All groups"}</option>
                  {groupItems.map((group) => (
                    <option key={group.id} value={group.id}>
                      {labelFor(group, locale, fallbackLocale)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field>
                <FieldLabel htmlFor={id + "-kind"}>
                  {de ? "Nach Datentyp filtern" : "Filter by data type"}
                </FieldLabel>
                <select
                  id={id + "-kind"}
                  className="input"
                  value={kind}
                  onChange={(event) => {
                    setKind(
                      attributeKinds.find(
                        (entry) => entry === event.currentTarget.value,
                      ) ?? "",
                    );
                    setPage(1);
                  }}
                >
                  <option value="">
                    {de ? "Alle Datentypen" : "All data types"}
                  </option>
                  {attributeKinds.map((entry) => (
                    <option key={entry} value={entry}>
                      {attributeKindLabel(entry, locale)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field>
                <FieldLabel htmlFor={id + "-status"}>
                  {de ? "Nach Status filtern" : "Filter by status"}
                </FieldLabel>
                <select
                  id={id + "-status"}
                  className="input"
                  value={status}
                  onChange={(event) => {
                    const chosen = event.currentTarget.value;
                    if (
                      chosen === "all" ||
                      chosen === "active" ||
                      chosen === "inactive"
                    )
                      setStatus(chosen);
                    setPage(1);
                  }}
                >
                  <option value="all">
                    {de ? "Alle Status" : "All statuses"}
                  </option>
                  <option value="active">{de ? "Aktiv" : "Active"}</option>
                  <option value="inactive">
                    {de ? "Archiviert" : "Archived"}
                  </option>
                </select>
              </Field>
            </div>
            {(preferences.status === "load-error" ||
              preferences.status === "save-error") && (
              <Alert kind="error">
                {de
                  ? "Die persönliche Tabellenansicht konnte nicht synchronisiert werden."
                  : "The personal table view could not be synchronized."}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={preferences.retry}
                >
                  {de ? "Erneut versuchen" : "Try again"}
                </Button>
              </Alert>
            )}
            {definitionList.error ? (
              <InventoryRequestError
                error={definitionList.error}
                locale={locale}
                retry={definitionList.refresh}
              />
            ) : (
              <ConfigurableTable
                columns={cols}
                label={de ? "Artikelmerkmale" : "Article attributes"}
                view={preferences.view}
                defaults={defaults}
                onViewChange={(view) => {
                  if (
                    view.sort.id !== preferences.view.sort.id ||
                    view.sort.direction !== preferences.view.sort.direction
                  )
                    setPage(1);
                  preferences.update(view);
                }}
                rows={definitionList.data?.items ?? []}
                rowId={(row) => row.id}
                rowLabel={(row) =>
                  row.code + " · " + labelFor(row, locale, fallbackLocale)
                }
                selectedId={selectedId}
                onSelect={(row) => {
                  setSelectedId(row.id);
                  setActiveDetail("overview");
                }}
                loading={
                  definitionList.loading || preferences.status === "loading"
                }
                empty={de ? "Keine Merkmale gefunden." : "No attributes found."}
                locale={locale}
                scrollKey={scope}
              />
            )}
            {definitionList.data && definitionList.data.total > 25 && (
              <DirectoryPagination
                page={page}
                pageSize={25}
                total={definitionList.data.total}
                onPage={setPage}
                locale={locale}
              />
            )}
            {selectedId && !unavailable && (
              <ResizableRecordPane
                title={
                  definition
                    ? labelFor(definition, locale, fallbackLocale)
                    : de
                      ? "Merkmalsdetails"
                      : "Attribute details"
                }
                label={
                  de
                    ? "Höhe der Merkmalsdetails anpassen"
                    : "Resize attribute details"
                }
              >
                {detail.error && (
                  <InventoryRequestError
                    error={detail.error}
                    locale={locale}
                    retry={detail.refresh}
                  />
                )}
                {detail.loading && !definition && (
                  <Loading
                    label={de ? "Merkmal wird geladen …" : "Loading attribute…"}
                  />
                )}
                {definition && (
                  <div className={styles.stack}>
                    <div className={styles.actions}>
                      {canEdit && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setEditing({
                              kind: "definition",
                              original: definition,
                            })
                          }
                        >
                          {de ? "Merkmal bearbeiten" : "Edit attribute"}
                        </Button>
                      )}
                      <Active active={definition.active} locale={locale} />
                    </div>
                    <RecordTabs<DetailSection>
                      active={activeDetail}
                      onChange={setActiveDetail}
                      label={
                        de ? "Merkmalsdetails" : "Attribute detail sections"
                      }
                      tabs={[
                        {
                          id: "overview",
                          label: de ? "Übersicht" : "Overview",
                        },
                        ...(definition.kind === "single" ||
                        definition.kind === "multi"
                          ? [
                              {
                                id: "options" as const,
                                label: de ? "Auswahloptionen" : "Options",
                              },
                            ]
                          : []),
                      ]}
                    >
                      {activeDetail === "overview" ? (
                        <div className={styles.stack}>
                          {descriptionFor(
                            definition,
                            locale,
                            fallbackLocale,
                          ) && (
                            <p>
                              {descriptionFor(
                                definition,
                                locale,
                                fallbackLocale,
                              )}
                            </p>
                          )}
                          <div className={styles.actions}>
                            <span>{definition.code}</span>
                            <span>
                              {attributeKindLabel(definition.kind, locale)}
                            </span>
                            <span>
                              {de ? "Standardwert" : "Default value"}{" "}
                              {attributeValueLabel(
                                definition.defaultValue,
                                definition,
                                locale,
                                fallbackLocale,
                              )}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <section
                          className={styles.stack}
                          aria-label={de ? "Auswahloptionen" : "Options"}
                        >
                          {canEdit && definition.active && (
                            <div>
                              <Button
                                type="button"
                                size="sm"
                                onClick={() =>
                                  setEditing({ kind: "option", definition })
                                }
                              >
                                <Plus size={16} aria-hidden="true" />
                                {de ? "Neue Option" : "New option"}
                              </Button>
                            </div>
                          )}
                          {!definition.options.length && (
                            <p>
                              {de
                                ? "Keine Optionen vorhanden."
                                : "No options yet."}
                            </p>
                          )}
                          <ul className={styles.list}>
                            {definition.options.map((option) => (
                              <li key={option.id} className={styles.actions}>
                                <strong>
                                  {labelFor(option, locale, fallbackLocale)}
                                </strong>
                                <span>{option.code}</span>
                                {option.color && (
                                  <TagColor
                                    color={option.color}
                                    locale={locale}
                                  />
                                )}
                                <Active
                                  active={option.active}
                                  locale={locale}
                                />
                                {canEdit && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    aria-label={
                                      (de
                                        ? "Option bearbeiten"
                                        : "Edit option") +
                                      " " +
                                      labelFor(option, locale, fallbackLocale)
                                    }
                                    onClick={() =>
                                      setEditing({
                                        kind: "option",
                                        definition,
                                        original: option,
                                      })
                                    }
                                  >
                                    {de ? "Bearbeiten" : "Edit"}
                                  </Button>
                                )}
                              </li>
                            ))}
                          </ul>
                        </section>
                      )}
                    </RecordTabs>
                  </div>
                )}
              </ResizableRecordPane>
            )}
          </section>
        ) : (
          <section
            className={styles.stack}
            aria-label={de ? "Merkmalsgruppen" : "Attribute groups"}
          >
            {groups.loading && !groups.data && (
              <Loading
                label={
                  de
                    ? "Merkmalsgruppen werden geladen …"
                    : "Loading attribute groups…"
                }
              />
            )}
            {groups.data && !groupItems.length && (
              <Empty
                title={de ? "Keine Merkmalsgruppen" : "No attribute groups"}
              />
            )}
            <ul className={styles.list}>
              {groupItems.map((group) => (
                <li className={styles.stack} key={group.id}>
                  <div className={styles.actions}>
                    <h2>{labelFor(group, locale, fallbackLocale)}</h2>
                    <span>{group.code}</span>
                    <Active active={group.active} locale={locale} />
                  </div>
                  {descriptionFor(group, locale, fallbackLocale) && (
                    <p>{descriptionFor(group, locale, fallbackLocale)}</p>
                  )}
                  {canEdit && (
                    <div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={
                          (de
                            ? "Merkmalsgruppe bearbeiten"
                            : "Edit attribute group") +
                          " " +
                          labelFor(group, locale, fallbackLocale)
                        }
                        onClick={() =>
                          setEditing({ kind: "group", original: group })
                        }
                      >
                        {de ? "Bearbeiten" : "Edit"}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {editing && (
          <AttributeAdminDialog
            base={base}
            locale={locale}
            groups={groupItems}
            target={editing}
            onClose={() => setEditing(null)}
            onSaved={(savedId) => {
              if (editing.kind === "group") groups.refresh();
              if (editing.kind === "definition") {
                setSelectedId(savedId);
                setActiveDetail("overview");
              }
              definitionList.refresh();
              detail.refresh();
              setEditing(null);
            }}
          />
        )}
      </div>
    </RecordWorkspace>
  );
}

function Active({ active, locale }: { active: boolean; locale: Locale }) {
  const de = locale === "de";
  return (
    <Badge tone={active ? "success" : "neutral"}>
      {active ? (de ? "Aktiv" : "Active") : de ? "Archiviert" : "Archived"}
    </Badge>
  );
}
