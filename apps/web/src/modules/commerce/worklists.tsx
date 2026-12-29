"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Badge, Button, Empty, ErrorState, Input, Loading, Select } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { EmbeddedErpStudioTable } from "@/platform/studio/embedded-erp-table";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import { useStudioTable } from "@/platform/studio/table-runtime";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead } from "@/platform/ui/collection";
import { Panel, Toolbar } from "@/platform/ui/layout-patterns";
import {
  commerceWorkspaceSorts, type CommerceWorkspaceList, type CommerceWorkspaceRow,
} from "../../../../../packages/schemas/src/commerce-workspace";
import { studioTableFilterValues } from "../../../../../packages/studio/src/table";
import { commerceWorklistStudioTables } from "../../../../../packages/studio/src/table-references";
import styles from "./workspace.module.css";

const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const copy = {
  import: ["Import", "Import"],
  lifecycle: ["Bestellabwicklung", "Order follow-up"],
  order: ["Bestellung", "Order"],
  method: ["Versand- und Zahlungsart", "Shipping and payment method"],
  cancellation: ["Stornierung", "Cancellation"],
  return: ["Retoure", "Return"],
  payment: ["Zahlung", "Payment"],
  fee: ["Gebühr", "Fee"],
  refund: ["Erstattung", "Refund"],
  channel_default: ["Kanalstandard", "Channel default"],
  article_override: ["Artikelregel", "Article override"],
  pending_reconciliation: ["Abgleich erforderlich", "Reconciliation required"],
  count_conflict: ["Zählkonflikt", "Stock count conflict"],
  count: ["Lagerzählung", "Stock count"],
  publication: ["Bestandsmeldung", "Stock publication"],
  allocated: ["Zugeteilt", "Allocated"],
  settled: ["Abgeschlossen", "Closed"],
  native_bound: ["Im ERP gebunden", "Bound in ERP"],
  awaiting_native_handoff: ["Native Übergabe ausstehend", "Awaiting native handoff"],
  reversed: ["Storniert", "Reversed"],
  error: ["Fehler", "Error"],
  synchronized: ["Abgeglichen", "Synchronized"],
  needs_review: ["Klärung erforderlich", "Needs clarification"],
  accepted: ["Eingegangen", "Accepted"],
} satisfies Record<string, readonly [string, string]>;

function CommerceWorklist({ list }: { list: CommerceWorkspaceList }) {
  const { project, locale } = useWorkspace();
  const { features, hrefOf } = useShell();
  const params = useSearchParams();
  const table = commerceWorklistStudioTables[list];
  const studio = useStudioTable(project.id, table.id, features?.studioTables === true);
  const preset = studio.layout ? studioTableFilterValues(studio.layout) : {};
  const t = (de: string, en: string) => locale === "de" ? de : en;
  function label(value: string) {
    const pair = copy[value as keyof typeof copy];
    return pair ? t(...pair) : value;
  }
  const [channelOverride, setChannel] = useState<string>();
  const [stateOverride, setState] = useState<string>();
  const [sourceOverride, setSource] = useState<string>();
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<string>();
  const [page, setPage] = useState<{ key: string; cursor: string }>();
  const [selectedId, setSelectedId] = useState("");
  const base = `/projects/${encodeURIComponent(project.id)}/commerce`;
  const statusOptions = table.filters.find(filter => filter.id === "status")?.values ?? [];
  const sourceOptions = table.filters.find(filter => filter.id === "source")?.values ?? [];
  const urlChannel = params.get("channel") ?? "";
  const channel = channelOverride ?? (idPattern.test(urlChannel) ? urlChannel : "");
  const urlArticle = params.get("article") ?? "";
  const status = stateOverride ?? statusOptions.find(value => value === params.get("status")) ?? statusOptions.find(value => value === preset.status) ?? "";
  const source = sourceOverride ?? sourceOptions.find(value => value === params.get("source")) ?? sourceOptions.find(value => value === preset.source) ?? "";
  const layoutSort = studio.layout?.sorting[0];
  const effectiveSort = sorting ?? (layoutSort && commerceWorkspaceSorts.some(id => id === layoutSort.id)
    ? `${layoutSort.id}:${layoutSort.direction}` : "date:desc");
  const [sort = "date", direction = "desc"] = effectiveSort.split(":");
  const query = new URLSearchParams({ sort, direction });
  if (channel) query.set("channelId", channel);
  if (idPattern.test(urlArticle)) query.set("articleId", urlArticle);
  if (status) query.set("status", status);
  if (source) query.set("source", source);
  if (search.trim()) query.set("q", search.trim());
  const key = query.toString();
  const cursor = page?.key === key ? page.cursor : undefined;
  if (cursor) query.set("cursor", cursor);
  const path = `${base}/worklists/${list}?${query}`;
  const resource = useResource<{ items: CommerceWorkspaceRow[]; nextCursor: string | null }>(path);
  const channels = useResource<{ items: { id: string; name: string }[] }>(`${base}/channels?limit=100`);
  const chosenChannel = useResource<{ name: string }>(channel && !channels.data?.items.some(row => row.id === channel)
    ? `${base}/channels/${channel}` : null);
  const data = resource.path === path && !resource.error ? resource.data : undefined;
  const rows = data?.items ?? [];
  const selected = rows.find(row => row.id === selectedId);
  const title = table.label[locale];

  function cell(row: CommerceWorkspaceRow, id: string) {
    const value = row[id as keyof CommerceWorkspaceRow];
    return typeof value === "string" && ["status", "kind", "source"].includes(id) ? label(value) : value;
  }
  function select(row: CommerceWorkspaceRow) {
    return <Button size="sm" variant="ghost" onClick={() => setSelectedId(row.id)}
      aria-label={`${t("Details öffnen", "Open details")} ${row.reference}`}>{t("Details", "Details")}</Button>;
  }
  function action(row: CommerceWorkspaceRow) {
    const channelQuery = new URLSearchParams({ channel: row.channelId });
    if (row.receiptId) channelQuery.set("receipt", row.receiptId);
    if (row.kind) channelQuery.set("kind", row.kind);
    const channelRecord = new URLSearchParams({ record: row.channelId });
    if (row.listingId) channelRecord.set("listing", row.listingId);
    if (row.articleId) channelRecord.set("article", row.articleId);
    return <>
      {row.source ? <AppLink href={hrefOf(row.source === "import" ? "commerce-order-imports" : "commerce-order-lifecycle") + "?" + channelQuery}>
        {t("Vorgang öffnen", "Open process")}
      </AppLink> : <AppLink href={hrefOf("commerce-channels") + "?" + channelRecord}>{t("Kanal öffnen", "Open channel")}</AppLink>}
      {row.articleId && <AppLink href={`/p/${encodeURIComponent(project.id)}/inventory/articles/${row.articleId}?articleSection=stock`}>
        {t("Artikelbestand öffnen", "Open article stock")}
      </AppLink>}
    </>;
  }
  const nativeColumns = table.columns.filter(column => column.defaultVisible);
  const empty = <Empty title={t("Keine passenden Einträge", "No matching records")} />;
  const fallback = rows.length ? <div className="table-wrap" role="region" aria-label={title} tabIndex={0}>
    <table aria-label={title}>
      <thead><tr>{nativeColumns.map(column => <th scope="col" key={column.id}
        aria-sort={sort === column.id ? direction === "asc" ? "ascending" : "descending" : undefined}>{column.label[locale]}</th>)}
        <th scope="col">{t("Aktionen", "Actions")}</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>{nativeColumns.map(column => {
        const value = cell(row, column.id);
        return <td key={column.id}>{column.dataType === "dateTime" && typeof value === "string"
          ? new Date(value).toLocaleString(locale) : value ?? "—"}</td>;
      })}<td>{select(row)}</td></tr>)}</tbody>
    </table>
  </div> : empty;
  const reset = () => { setPage(undefined); setSelectedId(""); };

  return <div className={styles.records}>
    <Toolbar search={<Input type="search" aria-label={t("Arbeitsliste durchsuchen", "Search worklist")}
      value={search} maxLength={120} onChange={event => { setSearch(event.currentTarget.value); reset(); }} />}
      filters={<StudioNativeFilters filters={studio.layout?.filters} locale={locale}>
        <Select key="channel" aria-label={t("Verkaufskanal", "Sales channel")} value={channel}
          onChange={event => { setChannel(event.currentTarget.value); reset(); }}>
          <option value="">{t("Alle Kanäle", "All channels")}</option>
          {chosenChannel.data && <option value={channel}>{chosenChannel.data.name}</option>}
          {channels.data?.items.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
        </Select>
        {statusOptions.length > 1 && <Select key="status" aria-label="Status" value={status}
          onChange={event => { setState(event.currentTarget.value); reset(); }}>
          <option value="">{t("Alle Status", "All statuses")}</option>
          {statusOptions.map(value => <option key={value} value={value}>{label(value)}</option>)}
        </Select>}
        {sourceOptions.length > 0 && <Select key="source" aria-label={t("Herkunft", "Source")} value={source}
          onChange={event => { setSource(event.currentTarget.value); reset(); }}>
          <option value="">{t("Alle Herkünfte", "All sources")}</option>
          {sourceOptions.map(value => <option key={value} value={value}>{label(value)}</option>)}
        </Select>}
        <Select key="sort" aria-label={t("Sortierung", "Sort order")} value={effectiveSort}
          onChange={event => { setSorting(event.currentTarget.value); reset(); }}>
          {table.sorts.flatMap(option => (["asc", "desc"] as const).map(order =>
            <option key={`${option.id}:${order}`} value={`${option.id}:${order}`}>
              {option.label[locale]} · {order === "asc" ? t("aufsteigend", "ascending") : t("absteigend", "descending")}
            </option>))}
        </Select>
      </StudioNativeFilters>} />
    {resource.error ? <ErrorState title={t("Arbeitsliste konnte nicht geladen werden", "Could not load worklist")}
      description={t("Überprüfe Kanal, Filter und Berechtigungen.", "Check the channel, filters and permissions.")} retry={resource.refresh} />
      : resource.loading || !data ? <Loading /> : features?.studioTables
        ? <EmbeddedErpStudioTable projectId={project.id} table={table} locale={locale}
          returnTo={list === "reservations" ? hrefOf("commerce-stock-conflicts") + "?view=reservations" : list === "open-follow-up" ? hrefOf("commerce-order-lifecycle") + "?queue=open" : hrefOf(`commerce-${list}`)}
          rows={rows} rowId={row => row.id} value={cell} actions={select} fallback={fallback}
          sorting={{ id: sort, direction: direction === "asc" ? "asc" : "desc" }} />
        : fallback}
    {(cursor || data?.nextCursor) && <Toolbar actions={<>
      {cursor && <Button size="sm" onClick={reset}>{t("Erste Seite", "First page")}</Button>}
      {data?.nextCursor && <Button size="sm" onClick={() => { setSelectedId(""); setPage({ key, cursor: data.nextCursor! }); }}>
        {t("Nächste Seite", "Next page")}
      </Button>}
    </>} />}
    {selected && <Panel title={selected.reference}>
      <p>{selected.channelName} · <Badge>{label(selected.status)}</Badge></p>
      {selected.reason && <p>{selected.reason}</p>}
      <Toolbar actions={action(selected)} />
    </Panel>}
  </div>;
}

export function CommerceWorklistView({ list }: { list: Exclude<CommerceWorkspaceList, "reservations"> }) {
  const { locale, project } = useWorkspace();
  const search = useSearchParams();
  const [viewOverride, setView] = useState<"stock-conflicts" | "reservations">();
  const view = list === "stock-conflicts"
    ? viewOverride ?? (search.get("view") === "reservations" ? "reservations" : list)
    : list;
  return <>
    <PageHead title={list === "stock-conflicts"
      ? locale === "de" ? "Reservierungen und Konflikte" : "Reservations and conflicts"
      : commerceWorklistStudioTables[list].label[locale]} />
    {list === "stock-conflicts" && <Select
      aria-label={locale === "de" ? "Ansicht" : "View"} value={view}
      onChange={event => setView(event.currentTarget.value === "reservations" ? "reservations" : "stock-conflicts")}>
      {(["stock-conflicts", "reservations"] as const).map(key =>
        <option key={key} value={key}>{commerceWorklistStudioTables[key].label[locale]}</option>)}
    </Select>}
    <CommerceWorklist key={`${project.workspaceId}:${project.id}:${view}`} list={view} />
  </>;
}
