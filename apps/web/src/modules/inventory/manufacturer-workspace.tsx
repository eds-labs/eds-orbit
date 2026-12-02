"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Plus } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { PageHead } from "@/platform/ui/collection";
import {
  ConfigurableTable,
  RecordTabs,
  RecordWorkspace,
  ResizableRecordPane,
  type TableColumn,
} from "@/platform/ui/record-workspace";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { useInventoryAccess } from "./access";
import { inventoryPath } from "./api";
import {
  directoryHref,
  directoryPath,
  recordPath,
  useDirectoryPreference,
  type DirectoryColumn,
  type DirectoryKind,
  type DirectoryPage,
  type DirectoryRecord,
  type DirectoryRow,
  type DirectoryStatus,
} from "./manufacturer-api";
import { useDirectoryDraft } from "./manufacturer-draft";
import {
  CreateDirectoryDialog,
  DirectoryBadge,
  DirectoryEditor,
  directorySections,
  type DirectorySection,
} from "./manufacturer-editor";
import { TextField } from "./manufacturer-fields";
import { DirectoryLogo } from "./manufacturer-files";
import { DirectoryPagination } from "./manufacturer-relations";
import {
  InventoryRequestError,
  restrictedInventoryError,
} from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./manufacturer-workspace.module.css";

type ListContext = {
  q: string;
  active: DirectoryStatus;
  page: number;
  selected: string | null;
};
const listContexts = new Map<string, ListContext>();
const returnContexts = new Map<string, { id: string; x: number; y: number }>();
const initialList: ListContext = { q: "", active: "", page: 1, selected: null };
const recordIdPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function remember<T>(map: Map<string, T>, key: string, value: T) {
  map.delete(key);
  if (map.size >= 24) map.delete(map.keys().next().value!);
  map.set(key, value);
}

function catalogTitle(kind: DirectoryKind, locale: Locale) {
  return kind === "manufacturers"
    ? locale === "de"
      ? "Hersteller"
      : "Manufacturers"
    : locale === "de"
      ? "Marken"
      : "Brands";
}

function DirectoryNavigation({
  kind,
  projectId,
  locale,
}: {
  kind: DirectoryKind;
  projectId: string;
  locale: Locale;
}) {
  const de = locale === "de";
  return (
    <nav
      className={styles.navigation}
      aria-label={de ? "Stammdaten" : "Master data"}
    >
      {(["manufacturers", "brands"] as const).map((catalog) => (
        <Link
          key={catalog}
          href={directoryHref(projectId, catalog)}
          aria-current={kind === catalog ? "page" : undefined}
        >
          {catalogTitle(catalog, locale)}
        </Link>
      ))}
    </nav>
  );
}

function EditorNavigation({
  sections,
  section,
  locale,
  onChange,
}: {
  sections: ReturnType<typeof directorySections>;
  section: DirectorySection;
  locale: Locale;
  onChange: (value: DirectorySection) => void;
}) {
  const title = locale === "de" ? "Abschnitt" : "Section";
  return (
    <>
      <nav
        className={`${styles.navigation} ${styles.sectionNavigation}`}
        aria-label={title}
      >
        {sections.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-current={section === id ? "page" : undefined}
            onClick={() => onChange(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      <label className={styles.sectionSelect}>
        <span className="field-label">{title}</span>
        <select
          className="input"
          value={section}
          onChange={(event) =>
            onChange(event.currentTarget.value as DirectorySection)
          }
        >
          {sections.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

function columnsFor(
  kind: DirectoryKind,
  base: string,
  locale: Locale,
): TableColumn<DirectoryRow, DirectoryColumn>[] {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const name: TableColumn<DirectoryRow, DirectoryColumn> = {
    id: "name",
    label: L("Name", "Name"),
    primary: true,
    render: (row) => (
      <span className={styles.identity}>
        <DirectoryLogo
          record={row}
          path={recordPath(base, kind, row.id)}
          decorative
        />
        {row.name}
      </span>
    ),
  };
  const shared: TableColumn<DirectoryRow, DirectoryColumn>[] = [
    {
      id: "articleCount",
      label: L("Artikel", "Items"),
      align: "end",
      render: (row) => row.articleCount.toLocaleString(locale),
    },
    {
      id: "active",
      label: L("Status", "Status"),
      render: (row) => <DirectoryBadge active={row.active} locale={locale} />,
    },
  ];
  if (kind === "manufacturers")
    return [
      name,
      {
        id: "partnerName",
        label: L("Geschäftspartner", "Business partner"),
        render: (row) => ("partnerName" in row ? row.partnerName : "—"),
      },
      {
        id: "countryCode",
        label: L("Land", "Country"),
        render: (row) =>
          "countryCode" in row ? (row.countryCode ?? "—") : "—",
      },
      {
        id: "email",
        label: L("E-Mail", "Email"),
        render: (row) => ("email" in row ? (row.email ?? "—") : "—"),
      },
      {
        id: "phone",
        label: L("Telefon", "Phone"),
        render: (row) => ("phone" in row ? (row.phone ?? "—") : "—"),
      },
      {
        id: "brandCount",
        label: L("Marken", "Brands"),
        align: "end",
        render: (row) =>
          "brandCount" in row ? row.brandCount.toLocaleString(locale) : "—",
      },
      ...shared,
    ];
  return [
    name,
    {
      id: "ownerName",
      label: L("Markeninhaber", "Brand owner"),
      render: (row) => ("ownerName" in row ? (row.ownerName ?? "—") : "—"),
    },
    {
      id: "manufacturerCount",
      label: L("Hersteller", "Manufacturers"),
      align: "end",
      render: (row) =>
        "manufacturerCount" in row
          ? row.manufacturerCount.toLocaleString(locale)
          : "—",
    },
    ...shared,
  ];
}

type Scope = {
  base: string;
  projectId: string;
  kind: DirectoryKind;
  scope: string;
  locale: Locale;
};

function DirectoryList({ base, projectId, kind, scope, locale }: Scope) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = catalogTitle(kind, locale);
  const { write } = useInventoryAccess();
  const [context, setContext] = useState<ListContext>(
    () => listContexts.get(scope) ?? initialList,
  );
  const [search, setSearch] = useState(context.q);
  const [isCreating, setCreating] = useState(false);
  const [section, setSection] = useState<DirectorySection>("general");
  const [saved, setSaved] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const tableRegion = useRef<HTMLDivElement>(null);
  const view = useDirectoryPreference(base, scope, kind);
  const configReady = view.status !== "loading";
  const list = useInventoryQuery<DirectoryPage<DirectoryRow>>(
    configReady
      ? directoryPath(base, kind, { ...context, sort: view.view.sort })
      : null,
  );
  const itemPath = context.selected
    ? recordPath(base, kind, context.selected)
    : null;
  const detail = useInventoryQuery<DirectoryRecord>(itemPath);
  const selectedHref = context.selected
    ? directoryHref(projectId, kind, context.selected)
    : undefined;
  const refresh = () => {
    detail.refresh();
    list.refresh();
  };
  const draft = useDirectoryDraft({
    key: `${scope}:${context.selected ?? ""}`,
    path: itemPath,
    record: detail.data,
    locale,
    onSaved: (item) => {
      detail.refresh(item);
      list.refresh();
      setSaved(true);
    },
  });
  const transition = useRecordTransition({
    ...draft,
    locale,
    preserveDraftOnPath: selectedHref,
  });

  useEffect(() => {
    remember(listContexts, scope, context);
  }, [scope, context]);
  useEffect(() => {
    const returning = returnContexts.get(scope);
    if (!returning || !list.fresh) return;
    returnContexts.delete(scope);
    const frame = requestAnimationFrame(() => {
      const row = tableRegion.current?.querySelector<HTMLButtonElement>(
        `[data-record-row-id="${CSS.escape(returning.id)}"]`,
      );
      (row ?? heading.current)?.focus({ preventScroll: true });
      window.scrollTo(returning.x, returning.y);
    });
    return () => cancelAnimationFrame(frame);
  }, [scope, list.fresh]);

  function searchDirectory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setContext((previous) => ({ ...previous, q: search.trim(), page: 1 }));
  }

  return (
    <RecordWorkspace
      navigation={<DirectoryNavigation {...{ projectId, kind, locale }} />}
    >
      <div className={styles.stack}>
        <PageHead
          title={title}
          description={
            kind === "manufacturers"
              ? L(
                  "Herstellerprofile, Geschäftspartner und zugeordnete Artikel.",
                  "Manufacturer profiles, business partners and linked items.",
                )
              : L(
                  "Marken, Markeninhaber und zugeordnete Hersteller.",
                  "Brands, their owners and linked manufacturers.",
                )
          }
        >
          {write && !restrictedInventoryError(list.error) && (
            <Button
              type="button"
              onClick={() => transition.run(() => setCreating(true))}
            >
              <Plus size={16} aria-hidden="true" />
              {kind === "manufacturers"
                ? L("Hersteller anlegen", "Create manufacturer")
                : L("Marke anlegen", "Create brand")}
            </Button>
          )}
        </PageHead>
        <section className={styles.stack} aria-label={title}>
          <div className={styles.filters}>
            <form
              className={styles.searchForm}
              role="search"
              onSubmit={searchDirectory}
            >
              <TextField
                type="search"
                label={
                  kind === "manufacturers"
                    ? L("Hersteller suchen", "Search manufacturers")
                    : L("Marken suchen", "Search brands")
                }
                value={search}
                limit={500}
                onChange={setSearch}
              />
              <Button type="submit" variant="outline">
                {L("Suchen", "Search")}
              </Button>
            </form>
            <label className={styles.field}>
              <span className="field-label">
                {L("Aktivstatus", "Activity status")}
              </span>
              <select
                className="input"
                value={context.active}
                onChange={(event) => {
                  const active = event.currentTarget.value as DirectoryStatus;
                  setContext((previous) => ({ ...previous, active, page: 1 }));
                }}
              >
                <option value="">{L("Alle", "All")}</option>
                <option value="true">{L("Aktive", "Active")}</option>
                <option value="false">{L("Inaktive", "Inactive")}</option>
              </select>
            </label>
          </div>
          {view.status === "load-error" || view.status === "save-error" ? (
            <Alert kind="error">
              <p>
                {L(
                  "Die Tabelleneinstellungen konnten nicht übernommen werden.",
                  "The table preferences could not be applied.",
                )}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={view.retry}
              >
                {L("Erneut versuchen", "Try again")}
              </Button>
            </Alert>
          ) : null}
          {list.error && (
            <InventoryRequestError
              error={list.error}
              retry={list.refresh}
              locale={locale}
            />
          )}
          <div className={styles.table} ref={tableRegion}>
            <h2 className="sr-only" ref={heading} tabIndex={-1}>
              {title}
            </h2>
            <ConfigurableTable
              label={title}
              rows={list.data?.items ?? []}
              columns={columnsFor(kind, base, locale)}
              view={view.view}
              defaults={view.defaults}
              onViewChange={(next) => {
                if (
                  next.sort.id !== view.view.sort.id ||
                  next.sort.direction !== view.view.sort.direction
                )
                  setContext((previous) => ({ ...previous, page: 1 }));
                view.update(next);
              }}
              rowId={(row) => row.id}
              rowLabel={(row) => row.name}
              selectedId={context.selected}
              onSelect={(row) => {
                if (row.id === context.selected) return;
                transition.run(() => {
                  setSaved(false);
                  setSection("general");
                  setContext((previous) => ({ ...previous, selected: row.id }));
                });
              }}
              loading={list.loading || !configReady}
              empty={
                list.error ? undefined : (
                  <Empty
                    title={
                      kind === "manufacturers"
                        ? L(
                            "Keine Hersteller gefunden",
                            "No manufacturers found",
                          )
                        : L("Keine Marken gefunden", "No brands found")
                    }
                  />
                )
              }
              locale={locale}
              scrollKey={scope}
            />
          </div>
          {list.data && (
            <DirectoryPagination
              {...list.data}
              onPage={(page) =>
                setContext((previous) => ({ ...previous, page }))
              }
              locale={locale}
            />
          )}
        </section>

        {detail.error ? (
          <InventoryRequestError
            error={detail.error}
            retry={detail.refresh}
            locale={locale}
          />
        ) : detail.loading && !detail.data ? (
          <Loading label={L("Details werden geladen …", "Loading details…")} />
        ) : detail.data && selectedHref ? (
          <ResizableRecordPane
            title={
              <div className={styles.detailHeading}>
                <span className={styles.identity}>
                  <DirectoryLogo
                    record={detail.data}
                    path={itemPath!}
                    decorative
                  />
                  <strong>{detail.data.name}</strong>
                  <DirectoryBadge active={detail.data.active} locale={locale} />
                </span>
                <Button asChild size="sm" variant="outline">
                  <Link
                    href={selectedHref}
                    onNavigate={() => {
                      if (context.selected)
                        remember(returnContexts, scope, {
                          id: context.selected,
                          x: window.scrollX,
                          y: window.scrollY,
                        });
                    }}
                  >
                    {L("Vollständige Details öffnen", "Open full details")}
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            }
            label={L("Höhe der Schnellansicht", "Quick details pane height")}
          >
            <RecordTabs
              tabs={directorySections(kind, false, locale)}
              active={section}
              onChange={setSection}
              label={L("Schnellansicht", "Quick details")}
            >
              <DirectoryEditor
                {...{ base, projectId, kind, locale, draft, section, write }}
                record={detail.data}
                reload={refresh}
              />
              {saved && !draft.dirty && (
                <p role="status">
                  {L("Änderungen gespeichert.", "Changes saved.")}
                </p>
              )}
            </RecordTabs>
          </ResizableRecordPane>
        ) : null}
      </div>
      {transition.dialog}
      {isCreating && (
        <CreateDirectoryDialog
          {...{ base, kind, locale }}
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            setSearch(created.name);
            setContext({
              q: created.name,
              active: "",
              selected: created.id,
              page: 1,
            });
            setSection("general");
            setSaved(false);
            list.refresh();
          }}
        />
      )}
    </RecordWorkspace>
  );
}

function FullDirectoryRecord({
  id,
  base,
  projectId,
  kind,
  scope,
  locale,
}: Scope & { id: string | null }) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const { write } = useInventoryAccess();
  const [section, setSection] = useState<DirectorySection>("general");
  const [saved, setSaved] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef(false);
  const path = id ? recordPath(base, kind, id) : null;
  const listHref = directoryHref(projectId, kind);
  const detail = useInventoryQuery<DirectoryRecord>(path);
  const draft = useDirectoryDraft({
    key: `${scope}:${id ?? ""}`,
    path,
    record: detail.data,
    locale,
    onSaved: (item) => {
      detail.refresh(item);
      setSaved(true);
    },
  });
  const canShare = id && listContexts.get(scope)?.selected === id;
  const transition = useRecordTransition({
    ...draft,
    locale,
    preserveDraftOnPath: canShare ? listHref : undefined,
  });
  const sections = directorySections(kind, true, locale);

  useEffect(() => {
    if (detail.data && !focused.current) {
      heading.current?.focus();
      focused.current = true;
    }
  }, [detail.data]);

  return (
    <RecordWorkspace
      navigation={
        id && detail.data ? (
          <EditorNavigation
            {...{ sections, section, locale }}
            onChange={setSection}
          />
        ) : (
          <DirectoryNavigation {...{ kind, projectId, locale }} />
        )
      }
    >
      <div className={styles.stack}>
        <div>
          <Button asChild size="sm" variant="outline">
            <Link href={listHref}>
              <ArrowLeft size={16} aria-hidden="true" />
              {kind === "manufacturers"
                ? L("Zur Herstellerliste", "Back to manufacturers")
                : L("Zur Markenliste", "Back to brands")}
            </Link>
          </Button>
        </div>
        {!id ? (
          <Empty title={L("Datensatz nicht gefunden", "Record not found")} />
        ) : detail.error ? (
          <InventoryRequestError
            error={detail.error}
            retry={detail.refresh}
            locale={locale}
          />
        ) : !detail.data ? (
          <Loading label={L("Details werden geladen …", "Loading details…")} />
        ) : (
          <>
            <header className={styles.fullHeading}>
              <span className={styles.identity}>
                <DirectoryLogo record={detail.data} path={path!} decorative />
                <h1 ref={heading} tabIndex={-1}>
                  {detail.data.name}
                </h1>
                <DirectoryBadge active={detail.data.active} locale={locale} />
              </span>
            </header>
            <section
              className={`panel ${styles.fullPanel}`}
              aria-label={
                sections.find(({ id: key }) => key === section)?.label
              }
            >
              <h2>{sections.find(({ id: key }) => key === section)?.label}</h2>
              <DirectoryEditor
                {...{ base, projectId, kind, locale, draft, section, write }}
                record={detail.data}
                reload={() => detail.refresh()}
              />
              {saved && !draft.dirty && (
                <p role="status">
                  {L("Änderungen gespeichert.", "Changes saved.")}
                </p>
              )}
            </section>
          </>
        )}
      </div>
      {transition.dialog}
    </RecordWorkspace>
  );
}

function DirectoryWorkspace({ kind }: { kind: DirectoryKind }) {
  const { project, identity, locale } = useWorkspace();
  const pathname = usePathname().replace(/\/$/, "");
  const listHref = directoryHref(project.id, kind);
  const suffix = pathname.slice(listHref.length + 1);
  const scope = `${project.workspaceId}:${project.id}:${identity.user.id}:${kind}`;
  const props: Scope = {
    base: inventoryPath(project.id),
    projectId: project.id,
    kind,
    scope,
    locale,
  };
  if (pathname === listHref) return <DirectoryList key={scope} {...props} />;
  return (
    <FullDirectoryRecord
      key={`${scope}:${suffix}`}
      {...props}
      id={recordIdPattern.test(suffix) ? suffix.toLowerCase() : null}
    />
  );
}

export function ManufacturerWorkspace() {
  return <DirectoryWorkspace kind="manufacturers" />;
}

export function BrandWorkspace() {
  return <DirectoryWorkspace kind="brands" />;
}
