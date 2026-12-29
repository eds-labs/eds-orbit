"use client";

import { useSearchParams } from "next/navigation";

import { useState } from "react";
import Link from "next/link";
import { useWorkspace } from "@/components/workspace-context";
import { Button, Empty, ErrorState, Input, Loading, Select } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { PageHead } from "@/platform/ui/collection";
import { useCommerceCatalog } from "@/platform/commerce/article-channels";
import { Toolbar } from "@/platform/ui/layout-patterns";
import { EmbeddedErpStudioTable } from "@/platform/studio/embedded-erp-table";
import { useStudioTable } from "@/platform/studio/table-runtime";
import { commerceCatalogStudioTables } from "../../../../../packages/studio/src/table-references";
import { studioTableFilterValues } from "../../../../../packages/studio/src/table";
import styles from "./workspace.module.css";

type CatalogView = "assignments" | "listings";
type CatalogRow = {
  id: string; subjectName?: string; articleName?: string; subjectKind?: string; subjectId?: string;
  articleId?: string; channelName: string; status: string; desiredState?: string; observedState?: string;
  references?: { externalSku: string | null }; lastSyncAt?: string | null; errorCode?: string | null; readinessIssue?: string | null;
};

function CatalogTable({ view }: { view: CatalogView }) {
  const { t, base, locale } = useCommerceCatalog();
  const { project } = useWorkspace();
  const params = useSearchParams();
  const table = commerceCatalogStudioTables[view];
  const studio = useStudioTable(project.id, table.id, true);
  const filters = studio.layout && studioTableFilterValues(studio.layout);
  const inheritedStatus = filters && typeof filters.status === "string" ? filters.status : "";
  const [status, setStatus] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [observed, setObserved] = useState(params.get("observed") ?? "");
  const [blocked, setBlocked] = useState(params.get("readiness") === "blocked");
  const [cursor, setCursor] = useState<string | null>(null);
  const query = new URLSearchParams({ limit: "25" });
  if (status ?? inheritedStatus) query.set("status", status ?? inheritedStatus);
  if (view === "listings" && ["published", "error", "unknown", "pending", "unpublished"].includes(observed)) query.set("observed", observed);
  if (view === "listings" && blocked) query.set("readiness", "blocked");
  if (cursor) query.set("cursor", cursor);
  if (search.trim()) query.set("q", search.trim());
  const resource = useResource<{ items: CatalogRow[]; nextCursor: string | null }>(`${base}/${view}?${query}`);
  const rows = resource.data?.items ?? [];
  const labels: Record<string, string> = {
    active: t("Aktiv", "Active"), inactive: t("Inaktiv", "Inactive"),
    archived: t("Archiviert", "Archived"), removed: t("Entfernt", "Removed"),
    published: t("Veröffentlicht", "Published"), unpublished: t("Unveröffentlicht", "Unpublished"),
    unknown: t("Unbekannt", "Unknown"), pending: t("Ausstehend", "Pending"), error: t("Fehler", "Error"),
  };
  function value(row: CatalogRow, column: string) {
    if (column === "errorCode") return row.errorCode ?? row.readinessIssue;
    if (column === "externalSku") return row.references?.externalSku;
    const field = row[column as keyof CatalogRow];
    return typeof field === "string" && ["status", "desiredState", "observedState"].includes(column) ? labels[field] ?? field : field;
  }
  function action(row: CatalogRow) {
    const articleId = row.articleId ?? (row.subjectKind === "article" ? row.subjectId : undefined);
    return articleId && <Button asChild size="sm" variant="ghost">
      <Link href={`/p/${encodeURIComponent(project.id)}/inventory/articles/${encodeURIComponent(articleId)}`} aria-label={`${t("Artikel öffnen", "Open article")} ${row.articleName ?? row.subjectName ?? ""}`}>
        {t("Artikel öffnen", "Open article")}
      </Link>
    </Button>;
  }
  const fallback = rows.length ? <div className="table-wrap" role="region" aria-label={table.label[locale]} tabIndex={0}>
    <table aria-label={table.label[locale]}>
      <thead><tr>{table.columns.map((column) => <th scope="col" key={column.id}>{column.label[locale]}</th>)}<th scope="col">{t("Aktionen", "Actions")}</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>{table.columns.map((column) => {
        const cell = value(row, column.id);
        return <td key={column.id}>{column.dataType === "dateTime" && typeof cell === "string" ? new Date(cell).toLocaleString(locale) : String(cell ?? "—")}</td>;
      })}<td>{action(row)}</td></tr>)}</tbody>
    </table>
  </div> : <Empty title={t("Keine Einträge gefunden", "No records found")} />;
  return <>
    <Toolbar search={<Input type="search" value={search} aria-label={t("Einträge suchen", "Find records")}
      placeholder={view === "listings" ? t("Kanal, SKU oder externe ID", "Channel, SKU or external ID") : t("Nach Kanal suchen", "Find by channel")}
      onChange={(event) => { setCursor(null); setSearch(event.currentTarget.value); }} />}
      filters={<><Select aria-label="Status" value={status ?? inheritedStatus} onChange={(event) => { setCursor(null); setStatus(event.currentTarget.value); }}>
        <option value="">{t("Alle Status", "All statuses")}</option>
        {(view === "listings" ? ["active", "inactive", "archived"] : ["active", "inactive", "removed"]).map((state) =>
          <option value={state} key={state}>{labels[state]}</option>)}
      </Select>
      {view === "listings" && <>
        <Select aria-label={t("Veröffentlichung", "Publication")} value={observed}
          onChange={event => { setCursor(null); setObserved(event.currentTarget.value); }}>
          <option value="">{t("Alle Meldungen", "All reports")}</option>
          {["published", "error", "unknown", "pending", "unpublished"].map(value =>
            <option key={value} value={value}>{labels[value]}</option>)}
        </Select>
        {blocked && <Button size="sm" onClick={() => { setCursor(null); setBlocked(false); }}>
          {t("Stammdatenfilter zurücksetzen", "Clear missing data filter")}
        </Button>}
      </>}
      </>} />
    {resource.loading ? <Loading /> : resource.error ? <ErrorState title={t("Einträge konnten nicht geladen werden", "Could not load records")} retry={resource.refresh} />
      : <EmbeddedErpStudioTable projectId={project.id} table={table} locale={locale}
          returnTo={`/p/${encodeURIComponent(project.id)}/commerce/${view === "listings" ? "listings" : "catalog"}`} rows={rows} rowId={(row) => row.id} value={value} actions={action} fallback={fallback} />}
    <Toolbar actions={<>
      {cursor && <Button size="sm" onClick={() => setCursor(null)}>{t("Erste Seite", "First page")}</Button>}
      {resource.data?.nextCursor && <Button size="sm" onClick={() => setCursor(resource.data?.nextCursor ?? null)}>{t("Nächste Seite", "Next page")}</Button>}
    </>} />
  </>;
}

export function CommerceCatalog({ initialView = "assignments" }: { initialView?: CatalogView } = {}) {
  const { t } = useCommerceCatalog();
  const [view, setView] = useState<CatalogView>(initialView);
  return <div className={styles.records}>
    <PageHead title={t("Artikel und Listings", "Articles and listings")} />
    <Select aria-label={t("Ansicht", "View")} value={view} onChange={(event) => setView(event.currentTarget.value as CatalogView)}>
      <option value="assignments">{t("Artikel-Kanal-Zuordnungen", "Article-channel assignments")}</option>
      <option value="listings">Listings</option>
    </Select>
    <CatalogTable key={view} view={view} />
  </div>;
}
