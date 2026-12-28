"use client";

import { useId, useState, type FormEvent } from "react";
import type { z } from "zod";
import { useWorkspace } from "@/components/workspace-context";
import { useCommerceCatalog } from "@/platform/commerce/article-channels";
import { Disclosure } from "@/components/ui/disclosure";
import { Button, Checkbox, Empty, ErrorState, Field, FieldLabel, Input, Loading, Modal, Select } from "@/components/ui/primitives";
import { post, put, useResource } from "@/lib/api";
import { EmbeddedErpStudioTable } from "@/platform/studio/embedded-erp-table";
import { useStudioTable } from "@/platform/studio/table-runtime";
import { PageHead } from "@/platform/ui/collection";
import { FormActions, Panel, Toolbar } from "@/platform/ui/layout-patterns";
import { commerceMappingStudioTables } from "../../../../../packages/studio/src/table-references";
import { studioTableFilterValues } from "../../../../../packages/studio/src/table";
import type { attributeMapping, categoryMapping, contentPolicy, taxonomy, taxonomyReceipt } from "../../../../../packages/schemas/src/commerce-content";
import styles from "./workspace.module.css";

type Translator = (de: string, en: string) => string;
type Kind = "category" | "attribute";
type Taxonomy = z.infer<typeof taxonomy>;
type Category = z.infer<typeof categoryMapping>;
type Attribute = z.infer<typeof attributeMapping>;
type Policy = z.infer<typeof contentPolicy> & { revision: number; availableLocales: string[] };
type Report = z.infer<typeof taxonomyReceipt>;
type ReportDetail = Report & { taxonomy: Taxonomy | null };
type Row = { id: string; name: string; state: string; revision: number; kind: string | null; unitCode: string | null;
  options: { id: string; name: string }[]; data: Category | Attribute | null };
type Page<T> = { items: T[]; nextCursor: string | null };

export function CommerceCategoryMappings() { return <MappingWorkspace kind="category" />; }
export function CommerceAttributeMappings() { return <MappingWorkspace kind="attribute" />; }

function MappingWorkspace({ kind }: { kind: Kind }) {
  const { project } = useWorkspace();
  const { base, locale, t, contentEnabled } = useCommerceCatalog();
  const [picked, setPicked] = useState("");
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const list = useResource<Page<{ id: string; name: string }> & { canManage: boolean }>(
    contentEnabled ? `${base}/channels?limit=25&q=${encodeURIComponent(search)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}` : null,
  );
  const table = commerceMappingStudioTables[kind];
  if (!contentEnabled) return <Empty title={t("Kanalinhalte sind deaktiviert", "Channel content is disabled")} />;
  return <div className={styles.records}>
    <PageHead title={table.label[locale]} />
    <Toolbar search={<Input value={search} type="search" aria-label={t("Verkaufskanäle suchen", "Find sales channels")}
      onChange={(event) => { setCursor(null); setSearch(event.currentTarget.value); }} />} filters={<Select
      aria-label={t("Verkaufskanal", "Sales channel")} value={picked} onChange={(event) => setPicked(event.currentTarget.value)}>
      <option value="">{t("Kanal auswählen", "Select channel")}</option>
      {list.data?.items.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </Select>} actions={<>
      {cursor && <Button onClick={() => setCursor(null)}>{t("Erste Seite", "First page")}</Button>}
      {list.data?.nextCursor && <Button onClick={() => setCursor(list.data?.nextCursor ?? null)}>{t("Nächste Kanäle", "Next channels")}</Button>}
    </>} />
    {list.loading && <Loading />}
    {list.error && <ErrorState title={t("Verkaufskanäle konnten nicht geladen werden", "Could not load sales channels")} retry={list.refresh} />}
    {picked && <Mappings key={picked} kind={kind} canManage={list.data?.canManage === true} projectId={project.id}
      path={`/projects/${encodeURIComponent(project.id)}/commerce/channels/${encodeURIComponent(picked)}`} />}
  </div>;
}

function Mappings({ kind, canManage, projectId, path }: { kind: Kind; canManage: boolean; projectId: string; path: string }) {
  const { locale, t } = useCommerceCatalog();
  const { isOwner } = useWorkspace();
  const table = commerceMappingStudioTables[kind];
  const studio = useStudioTable(projectId, table.id, true);
  const filters = studio.layout && studioTableFilterValues(studio.layout);
  const [state, setState] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [editing, setEditing] = useState<Row[] | null>(null);
  const [selected, setSelected] = useState<Row[]>([]);
  const [confirmation, setConfirmation] = useState("");
  const filter = state ?? (typeof filters?.state === "string" ? filters.state : "");
  const params = new URLSearchParams({ kind, q: query });
  if (filter) params.set("state", filter);
  if (cursor) params.set("cursor", cursor);
  const resource = useResource<Page<Row>>(`${path}/taxonomy/mappings?${params}`);
  const active = useResource<Taxonomy & { revision: string | null }>(`${path}/taxonomy`);
  const reports = useResource<Page<Report>>(`${path}/taxonomy/reports`);
  const proposal = useResource<ReportDetail>(confirmation ? `${path}/taxonomy/reports/${confirmation}` : null);
  const policy = useResource<Policy>(isOwner && canManage ? `${path}/content-policy` : null);
  const rows = resource.data?.items ?? [];
  const labels: Record<string, string> = { valid: t("Gültig", "Valid"), missing: t("Fehlt", "Missing"), invalid: t("Fehlerhaft", "Invalid") };
  function action(row: Row) {
    return canManage && <>
      <Checkbox aria-label={`${t("Auswählen", "Select")} ${row.name}`}
        checked={selected.some(({ id }) => id === row.id)}
        disabled={!selected.some(({ id }) => id === row.id) && (selected.length >= 100
          || (kind === "attribute" && selected.some((entry) => entry.kind !== row.kind)))}
        onChange={(event) => setSelected(
          event.currentTarget.checked ? [...selected, row] : selected.filter(({ id }) => id !== row.id),
        )} />
      <Button size="sm" onClick={() => setEditing([row])}>{t("Bearbeiten", "Edit")}</Button>
    </>;
  }
  function value(row: Row, column: string) { return column === "state" ? labels[row.state] : row.name; }
  const fallback = rows.length ? <div className="table-wrap" role="region" aria-label={table.label[locale]} tabIndex={0}>
    <table><thead><tr><th scope="col">{t("Name", "Name")}</th><th scope="col">{t("Status", "Status")}</th>
      {canManage && <th scope="col">{t("Aktionen", "Actions")}</th>}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}><td>{row.name}</td><td>{labels[row.state]}</td>{canManage && <td>{action(row)}</td>}</tr>)}</tbody>
    </table></div> : <Empty title={t("Keine Mappings gefunden", "No mappings found")} />;
  return <>
    <Toolbar search={<Input type="search" value={query} aria-label={t("Native Einträge suchen", "Find native entries")}
      onChange={(event) => { setCursor(null); setQuery(event.currentTarget.value); }} />}
      filters={<Select aria-label={t("Mappingstatus", "Mapping status")} value={filter} onChange={(event) => { setCursor(null); setState(event.currentTarget.value); }}>
        <option value="">{t("Alle Status", "All statuses")}</option>
        {Object.entries(labels).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
      </Select>}
      actions={selected.length > 0 && <Button onClick={() => setEditing(selected)}>{t("Auswahl zuordnen", "Map selection")} ({selected.length})</Button>} />
    {resource.loading ? <Loading /> : resource.error ? <ErrorState title={t("Mappings konnten nicht geladen werden", "Could not load mappings")} retry={resource.refresh} />
      : <EmbeddedErpStudioTable projectId={projectId} table={table} locale={locale}
        returnTo={`/p/${encodeURIComponent(projectId)}/commerce/${kind}-mappings`} rows={rows} rowId={(row) => row.id}
        value={value} actions={action} fallback={fallback} />}
    <Toolbar actions={<>
      {cursor && <Button onClick={() => setCursor(null)}>{t("Erste Seite", "First page")}</Button>}
      {resource.data?.nextCursor && <Button onClick={() => setCursor(resource.data?.nextCursor ?? null)}>{t("Nächste Seite", "Next page")}</Button>}
    </>} />
    <Panel title={t("Taxonomie-Vorschläge", "Taxonomy proposals")}>
      {reports.loading && <Loading />}
      {reports.error && <ErrorState title={t("Vorschläge konnten nicht geladen werden", "Could not load proposals")} retry={reports.refresh} />}
      {reports.data && !reports.data.items.length && <Empty title={t("Keine offenen Vorschläge", "No pending proposals")} />}
      {reports.data?.items.map((report) => <Button key={report.id} size="sm" onClick={() => setConfirmation(report.id)}>
        {report.sourceRevision} · {report.received}/{report.parts}
      </Button>)}
    </Panel>
    {policy.data && <Disclosure title={t("Veröffentlichungsprüfung konfigurieren", "Configure publication validation")}>
      <PolicyForm key={policy.data.revision} value={policy.data} t={t} path={path} refresh={policy.refresh} />
    </Disclosure>}
    {editing && active.data && <MappingForm kind={kind} t={t} taxonomy={active.data} rows={editing} path={path}
      onClose={() => setEditing(null)} refresh={() => { setSelected([]); setEditing(null); resource.refresh(); }} />}
    {confirmation && <Modal title={t("Taxonomie-Vorschlag", "Taxonomy proposal")} closeLabel={t("Dialog schließen", "Close dialog")} onClose={() => setConfirmation("")}>
      {proposal.loading && <Loading />}
      {proposal.error && <ErrorState title={t("Vorschlag konnte nicht geladen werden", "Could not load proposal")} retry={proposal.refresh} />}
      {proposal.data && <TaxonomyDecision key={proposal.data.id} report={proposal.data} t={t} path={path} canManage={canManage}
        refresh={() => { setConfirmation(""); reports.refresh(); resource.refresh(); active.refresh(); }} />}
    </Modal>}
  </>;
}

function MappingForm({ kind, t, taxonomy, rows, path, onClose, refresh }: {
  kind: Kind; t: Translator; taxonomy: Taxonomy; rows: Row[]; path: string; onClose: () => void; refresh: () => void;
}) {
  const prefix = useId();
  const [category, setCategory] = useState<Category>(rows.length === 1 && rows[0]?.data && "ids" in rows[0].data ? rows[0].data : { ids: [], primaryId: null });
  const [attribute, setAttribute] = useState<Attribute>(rows.length === 1 && rows[0]?.data && "targets" in rows[0].data ? rows[0].data : { targets: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const root = rows[0]!;
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(false);
    try {
      await put(`${path}/taxonomy/mappings/${kind}`, rows.map(({ id, revision, options }) => ({
        nativeId: id, expectedRevision: revision, data: kind === "category" ? category : {
          targets: attribute.targets.map((target) => ({ ...target,
            options: target.options.filter(({ nativeId }) => options.some((option) => option.id === nativeId)),
          })),
        },
      })));
      refresh();
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <Modal title={t("Mapping bearbeiten", "Edit mapping")} closeLabel={t("Dialog schließen", "Close dialog")} onClose={onClose}>
    <form className="settings-section" onSubmit={(event) => void submit(event)}>
      {error && <ErrorState title={t("Mapping konnte nicht gespeichert werden", "Could not save mapping")} />}
      <p>{rows.map(({ name }) => name).join(", ")}</p>
      {kind === "category" ? <>
        {category.ids.map((id) => <Field key={id}><span>{taxonomy.categories.find((row) => row.id === id)?.name ?? id}</span>
          <Button size="sm" onClick={() => setCategory({ ids: category.ids.filter((entry) => entry !== id),
            primaryId: category.primaryId === id ? null : category.primaryId })}>{t("Entfernen", "Remove")}</Button></Field>)}
        <Field><FieldLabel htmlFor={prefix + "category"}>{t("Externe Kategorie hinzufügen", "Add external category")}</FieldLabel>
          <Select id={prefix + "category"} value="" onChange={(event) => event.currentTarget.value && setCategory({ ...category, ids: [...category.ids, event.currentTarget.value] })}>
            <option value="">{t("Auswählen", "Select")}</option>
            {taxonomy.categories.filter(({ id }) => !category.ids.includes(id)).map(({ id, parentId, name }) => <option key={id} value={id}>
              {parentId ? `${taxonomy.categories.find((entry) => entry.id === parentId)?.name ?? parentId} / ` : ""}{name}
            </option>)}
          </Select></Field>
        <Field><FieldLabel htmlFor={prefix + "primary"}>{t("Hauptkategorie", "Primary category")}</FieldLabel>
          <Select id={prefix + "primary"} value={category.primaryId ?? ""} onChange={(event) => setCategory({ ...category, primaryId: event.currentTarget.value || null })}>
            <option value="">{t("Keine", "None")}</option>
            {category.ids.map((id) => <option value={id} key={id}>{taxonomy.categories.find((row) => row.id === id)?.name ?? id}</option>)}
          </Select></Field>
      </> : <>
        {attribute.targets.map((target) => {
          const definition = taxonomy.attributes.find(({ id }) => id === target.id);
          return <fieldset key={target.id}><legend>{definition?.name ?? target.id}</legend>
            <Button size="sm" onClick={() => setAttribute({ targets: attribute.targets.filter(({ id }) => id !== target.id) })}>{t("Entfernen", "Remove")}</Button>
            {definition && rows.flatMap((source) => source.options.map(({ id, name }) => <Field key={id}>
              <FieldLabel htmlFor={prefix + target.id + id}>{rows.length > 1 ? `${source.name} · ${name}` : name}</FieldLabel>
              <Select id={prefix + target.id + id} value={target.options.find((row) => row.nativeId === id)?.externalId ?? ""}
                onChange={(event) => {
                  const externalId = event.currentTarget.value;
                  setAttribute({ targets: attribute.targets.map((row) => row.id === target.id ? {
                    ...row, options: [...row.options.filter(({ nativeId }) => nativeId !== id), ...(externalId ? [{ nativeId: id, externalId }] : [])],
                  } : row) });
                }}><option value="">{t("Unzugeordnet", "Unmapped")}</option>
                {definition.options.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
              </Select>
            </Field>))}
          </fieldset>;
        })}
        <Field><FieldLabel htmlFor={prefix + "attribute"}>{t("Externes Attribut hinzufügen", "Add external attribute")}</FieldLabel>
          <Select id={prefix + "attribute"} value="" onChange={(event) => event.currentTarget.value && setAttribute({
            targets: [...attribute.targets, { id: event.currentTarget.value, options: rows.flatMap(({ data }) =>
              data && "targets" in data ? data.targets.find(({ id }) => id === event.currentTarget.value)?.options ?? [] : [],
            ) }],
          })}><option value="">{t("Auswählen", "Select")}</option>
            {taxonomy.attributes.filter(({ id, kind }) => kind === root.kind && !attribute.targets.some((row) => row.id === id))
              .map(({ id, name, unitCode }) => <option key={id} value={id}>{name}{unitCode ? ` · ${unitCode}` : ""}</option>)}
          </Select></Field>
      </>}
      <FormActions><Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
        <Button type="submit" variant="primary" loading={busy}>{t("Mapping speichern", "Save mapping")}</Button></FormActions>
    </form>
  </Modal>;
}

function TaxonomyDecision({ path, report, t, canManage, refresh }: {
  path: string; report: ReportDetail; t: Translator; canManage: boolean; refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function decide(accept: boolean) {
    setBusy(true);
    setError(false);
    try { await post(`${path}/taxonomy/reports/${report.id}/decision`, { accept }); refresh(); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  return <>
    {error && <ErrorState title={t("Entscheidung konnte nicht gespeichert werden", "Could not save decision")} />}
    <p>{report.sourceRevision} · {report.received}/{report.parts}</p>
    {report.taxonomy && <><Disclosure title={t("Kategorien", "Categories")}>
      <ul>{report.taxonomy.categories.map(({ id, name, parentId }) => <li key={id}>{name} · {id}{parentId ? ` · ${parentId}` : ""}</li>)}</ul>
    </Disclosure><Disclosure title={t("Attribute", "Attributes")}>
      <ul>{report.taxonomy.attributes.map(({ id, name, kind, options }) => <li key={id}>{name} · {kind}{options.length ? ` · ${options.map((row) => row.name).join(", ")}` : ""}</li>)}</ul>
    </Disclosure></>}
    {canManage && report.status === "pending" && <FormActions>
      <Button disabled={busy} onClick={() => void decide(false)}>{t("Ablehnen", "Reject")}</Button>
      <Button variant="primary" loading={busy} disabled={!report.complete} onClick={() => void decide(true)}>{t("Übernehmen", "Confirm")}</Button>
    </FormActions>}
  </>;
}

function PolicyForm({ value, t, path, refresh }: { value: Policy; t: Translator; path: string; refresh: () => void }) {
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(false);
    try {
      await put(`${path}/content-policy`, { expectedRevision: value.revision, enabled: data.has("enabled"),
        requireCategory: data.has("category"), requireMedia: data.has("media"), requiredFields: data.getAll("field"), locales: data.getAll("locale") });
      refresh();
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <form className="settings-section" onSubmit={(event) => void submit(event)}>
    {error && <ErrorState title={t("Prüfregeln konnten nicht gespeichert werden", "Could not save validation settings")} />}
    <Field><label><Checkbox name="enabled" defaultChecked={value.enabled} /> {t("Prüfung bei Freigabe verlangen", "Enforce validation at approval")}</label></Field>
    <Field><label><Checkbox name="category" defaultChecked={value.requireCategory} /> {t("Kategorie erforderlich", "Require category")}</label></Field>
    <Field><label><Checkbox name="media" defaultChecked={value.requireMedia} /> {t("Medium erforderlich", "Require media")}</label></Field>
    <fieldset><legend>{t("Erforderliche Texte", "Required text")}</legend>
      {([["name", t("Artikelname", "Article name")], ["productTitle", t("Produkttitel", "Product title")],
        ["shortDescription", t("Kurzbeschreibung", "Short description")], ["longDescription", t("Langbeschreibung", "Long description")],
        ["seoTitle", t("SEO-Titel", "SEO title")], ["seoDescription", t("Meta-Beschreibung", "Meta description")], ["slug", "URL-Slug"],
        ["keywords", t("Suchbegriffe", "Search terms")], ["publicInformation", t("Zusatzinformationen", "Additional information")],
        ["brand", t("Markenanzeige", "Brand display name")], ["manufacturer", t("Herstelleranzeige", "Manufacturer display name")]] as const).map(([id, name]) =>
        <label key={id}><Checkbox name="field" value={id} defaultChecked={value.requiredFields.includes(id)} /> {name}</label>)}
    </fieldset>
    <fieldset><legend>{t("Freizugebende Inhaltssprachen", "Content languages to approve")}</legend>
      {value.availableLocales.map((locale) => <label key={locale}><Checkbox name="locale" value={locale}
        defaultChecked={value.locales.includes(locale)} /> {locale.toUpperCase()}</label>)}
    </fieldset>
    <Button type="submit" variant="primary" loading={busy}>{t("Prüfregeln speichern", "Save validation settings")}</Button>
  </form>;
}
