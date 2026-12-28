"use client";

import { useId, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import type { z } from "zod";
import { Badge, Button, Checkbox, ErrorState, Field, FieldLabel, Input, Loading, Select, Textarea } from "@/components/ui/primitives";
import { Disclosure } from "@/components/ui/disclosure";
import { useWorkspace } from "@/components/workspace-context";
import { api, post, put, useResource } from "@/lib/api";
import { FormActions } from "@/platform/ui/layout-patterns";
import { emptyDoc } from "../../../../../packages/content-doc/src/index";
import type {
  channelGallery, contentOverride, contentField, effectiveChannelContent, externalAttributeValue, taxonomy,
} from "../../../../../packages/schemas/src/commerce-content";
import { AttributeInput } from "./taxonomy-inputs";

const RichText = dynamic(() => import("@/platform/ui/content-rich-text"), { ssr: false });
type Labels = (de: string, en: string) => string;
type Override = z.infer<typeof contentOverride>;
type FieldKey = z.infer<typeof contentField>;
type LocalizedTexts = NonNullable<Override["texts"][string]>;
type Gallery = z.infer<typeof channelGallery>;
type Effective = z.infer<typeof effectiveChannelContent>;
type AttributeValue = z.infer<typeof externalAttributeValue>;
type Draft = {
  revision: number; data: Override; content?: Effective; locales: string[];
  mediaOptions?: { id: string; assignmentId: string; versionId: string; channelOnly?: boolean }[];
  nativeMedia?: { id: string; versionId: string; kind: string; role: string; fileName?: string }[];
  taxonomy: z.infer<typeof taxonomy>;
};

const fieldNames: Record<FieldKey, readonly [string, string]> = {
  name: ["Artikelname", "Article name"], productTitle: ["Produkttitel", "Product title"],
  shortDescription: ["Kurzbeschreibung", "Short description"], longDescription: ["Langbeschreibung", "Long description"],
  seoTitle: ["SEO-Titel", "SEO title"], seoDescription: ["Meta-Beschreibung", "Meta description"], slug: ["URL-Slug", "URL slug"],
  keywords: ["Suchbegriffe", "Search terms"], publicInformation: ["Zusatzinformationen", "Additional information"],
  brand: ["Markenanzeige", "Brand display name"], manufacturer: ["Herstelleranzeige", "Manufacturer display name"],
};

const issueLabels: Record<string, readonly [string, string]> = {
  sale_blocked: ["Artikel oder Kanal gesperrt", "Article or channel blocked"],
  required_content: ["Pflichttext fehlt", "Required text missing"],
  category_unavailable: ["Kategorie nicht verfügbar", "Category unavailable"],
  required_category: ["Kategorie fehlt", "Category required"],
  attribute_unavailable: ["Attribut nicht verfügbar", "Attribute unavailable"],
  attribute_mapping_stale: ["Attribut-Mapping veraltet", "Attribute mapping outdated"],
  variant_attribute_locked: ["Variantenmerkmal ist fest vorgegeben", "Variant attribute is fixed"],
  attribute_invalid: ["Attributwert ungültig", "Invalid attribute value"],
  required_attribute: ["Pflichtattribut fehlt", "Required attribute missing"],
  media_unavailable: ["Medienfreigabe fehlt oder ist abgelaufen", "Media release missing or expired"],
  required_media: ["Medium fehlt", "Media required"],
};

export function CommerceContentEditor({ channelId, subject, canManage, onClose, t }: {
  channelId: string; subject: { id: string; kind: "article" | "variant-group" }; canManage: boolean; onClose: () => void; t: Labels;
}) {
  const { project, isOwner } = useWorkspace();
  const base = `/projects/${encodeURIComponent(project.id)}/commerce/channels/${encodeURIComponent(channelId)}`;
  const path = `${base}/content/${subject.kind}/${encodeURIComponent(subject.id)}`;
  const [picked, setPicked] = useState("");
  const draft = useResource<Draft>(picked ? `${path}?locale=${encodeURIComponent(picked)}` : path);
  if (draft.loading) return <Loading />;
  if (draft.error || !draft.data) return <ErrorState title={t("Kanalinhalte konnten nicht geladen werden", "Could not load channel content")} retry={draft.refresh} />;
  const language = picked || draft.data.content?.locale || draft.data.locales[0] || "en";
  return <Editor key={`${language}:${draft.data.revision}`} draft={draft.data} language={language} changeLanguage={setPicked}
    owner={isOwner} canManage={canManage} t={t} path={path} base={base} onClose={onClose} refresh={draft.refresh} />;
}

function Editor({ draft, language, changeLanguage, owner, canManage, t, path, base, onClose, refresh }: {
  draft: Draft; language: string; changeLanguage: (language: string) => void; owner: boolean; canManage: boolean;
  t: Labels; path: string; base: string; onClose: () => void; refresh: () => void;
}) {
  const prefix = useId();
  const [value, setValue] = useState(draft.data);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [mediaOptions, setMediaOptions] = useState(draft.mediaOptions ?? []);
  const [makeRelease, setMakeRelease] = useState("");
  const own: LocalizedTexts = value.texts[language] ?? {};
  const effective = draft.content;
  const dirty = JSON.stringify(draft.data) !== JSON.stringify(value);
  function setText<K extends FieldKey>(key: K, field: LocalizedTexts[K]) {
    const texts: LocalizedTexts = { ...own, [key]: field };
    if (field === undefined) delete texts[key];
    setValue((previous) => ({ ...previous, texts: { ...previous.texts, [language]: texts } }));
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(false);
    try { await action(); } catch { setError(true); }
    finally { setBusy(false); }
  }
  function save(event: FormEvent) {
    event.preventDefault();
    void run(async () => { await put(path, { expectedRevision: draft.revision, data: value }); refresh(); });
  }
  function setGallery(gallery: Gallery | undefined) {
    setValue((previous) => ({ ...previous, gallery }));
  }
  const gallery = value.gallery;
  function movement(index: number, step: number) {
    if (!gallery) return;
    const items = [...gallery.items];
    const next = index + step;
    if (next < 0 || next >= items.length) return;
    [items[index], items[next]] = [items[next]!, items[index]!];
    setGallery({ ...gallery, items });
  }
  const release = draft.nativeMedia?.find(({ id }) => id === makeRelease);
  return <form className="settings-section" onSubmit={save}>
    {error && <ErrorState title={t("Änderung konnte nicht gespeichert werden", "Could not save change")} />}
    <Field>
      <FieldLabel htmlFor={prefix + "locale"}>{t("Inhaltssprache", "Content language")}</FieldLabel>
      <Select id={prefix + "locale"} value={language} disabled={dirty || busy} onChange={(event) => changeLanguage(event.currentTarget.value)}>
        {draft.locales.map((locale) => <option key={locale} value={locale}>{locale.toUpperCase()}</option>)}
      </Select>
    </Field>
    {dirty && <p>{t("Vor dem Sprachwechsel den Entwurf speichern oder verwerfen.", "Save or discard the draft before changing languages.")}</p>}
    {effective && <div>
      <Badge tone={effective.readiness.ready ? "success" : "neutral"}>
        {effective.readiness.ready ? t("Veröffentlichungsbereit", "Ready to publish") : t("Prüfhinweise", "Readiness issues")}
      </Badge>
      {effective.readiness.issues.length > 0 && <ul>{effective.readiness.issues.map(({ code, field }, index) =>
        <li key={`${code}:${field}:${index}`}>{t(...(issueLabels[code] ?? ["Prüfung fehlgeschlagen", "Validation failed"]))}
          {field && ` · ${field in fieldNames ? t(...fieldNames[field as FieldKey]) : draft.taxonomy.attributes.find(({ id }) => id === field)?.name ?? field}`}
        </li>)}</ul>}
      <p>{effective.readiness.required ? t("Prüfung bei Freigabe aktiv", "Validation enforced at approval")
        : t("Prüfung bei Freigabe optional", "Validation advisory at approval")}</p>
    </div>}
    <fieldset disabled={!canManage || busy} className="settings-section">
      <Disclosure title={t("Texte und SEO", "Text and SEO")}>
        {Object.entries(fieldNames).map(([field, names]) => {
          const key = field as FieldKey;
          const source = effective?.sources[key];
          const inherited = effective?.fields[key];
          const current = own[key];
          const label = t(...names);
          const mode = current === undefined ? "reset" : current === null ? "clear" : "set";
          const sourceLabel = source ? ({
            standard: t("Stammwert", "Master value"), inherited: t("Geerbt", "Inherited"), override: t("Überschrieben", "Overridden"),
            empty: t("Bewusst leer", "Explicitly empty"), missing: t("Kein Wert", "No value"),
          })[source.source] : "";
          return <Field key={key}>
            <FieldLabel htmlFor={prefix + key}>{label}</FieldLabel>
            <Select id={prefix + key} value={mode} onChange={(event) => {
              const next = event.currentTarget.value;
              setText(key, next === "reset" ? undefined : next === "clear" ? null : inherited ??
                (key === "longDescription" ? emptyDoc() : key === "keywords" ? [] : ""));
            }}>
              <option value="reset">{t("Standard oder Vererbung", "Default or inheritance")}</option>
              <option value="set">{t("Überschreiben", "Override")}</option>
              <option value="clear">{t("Bewusst leer", "Explicitly empty")}</option>
            </Select>
            {source && <small>{sourceLabel}{source.locale ? ` · ${source.locale.toUpperCase()}` : ""}</small>}
            {mode === "set" && (key === "longDescription"
              ? <RichText id={prefix + key + "-value"} label={label} value={own.longDescription ?? emptyDoc()} editable={canManage}
                onChange={(doc) => setText(key, doc)} L={t} />
              : <Textarea aria-label={label} rows={key === "shortDescription" || key === "publicInformation" ? 3 : 1}
                value={Array.isArray(current) ? current.join(", ") : String(current ?? "")}
                onChange={(event) => setText(key, key === "keywords" ? event.currentTarget.value.split(",") : event.currentTarget.value)} />)}
            {mode === "reset" && typeof inherited === "string" && inherited && <p>{inherited}</p>}
          </Field>;
        })}
      </Disclosure>
      <Disclosure title={t("Kategorien", "Categories")}>
        <Field><label><Checkbox checked={value.categories !== undefined} onChange={(event) => setValue({
          ...value, categories: event.currentTarget.checked ? effective?.categories ?? { ids: [], primaryId: null } : undefined,
        })} /> {t("Individuelle Kategorien", "Override categories")}</label></Field>
        {(value.categories?.ids ?? effective?.categories.ids ?? []).map((id) => {
          const category = draft.taxonomy.categories.find((entry) => entry.id === id);
          return <Field key={id}><span>{category?.name ?? id}</span>
            {value.categories && <Button size="sm" onClick={() => setValue({ ...value, categories: {
              ids: value.categories!.ids.filter((entry) => entry !== id),
              primaryId: value.categories!.primaryId === id ? null : value.categories!.primaryId,
            } })}>{t("Entfernen", "Remove")}</Button>}
          </Field>;
        })}
        {value.categories && <>
          <Field><FieldLabel htmlFor={prefix + "category"}>{t("Kategorie ergänzen", "Add category")}</FieldLabel>
            <Select id={prefix + "category"} value="" onChange={(event) => {
              if (event.currentTarget.value && value.categories) setValue({ ...value, categories: {
                ...value.categories, ids: [...value.categories.ids, event.currentTarget.value],
              } });
            }}><option value="">{t("Auswählen", "Select")}</option>
              {draft.taxonomy.categories.filter(({ id }) => !value.categories?.ids.includes(id)).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </Select>
          </Field>
          <Field><FieldLabel htmlFor={prefix + "primary-category"}>{t("Hauptkategorie", "Primary category")}</FieldLabel>
            <Select id={prefix + "primary-category"} value={value.categories.primaryId ?? ""} onChange={(event) => value.categories && setValue({
              ...value, categories: { ...value.categories, primaryId: event.currentTarget.value || null },
            })}><option value="">{t("Keine", "None")}</option>
              {value.categories.ids.map((id) => <option key={id} value={id}>{draft.taxonomy.categories.find((row) => row.id === id)?.name ?? id}</option>)}
            </Select></Field>
        </>}
      </Disclosure>
      <Disclosure title={t("Merkmale und Attribute", "Characteristics and attributes")}>
        {[...new Set([...(effective?.attributes ?? []), ...(value.attributes ?? [])].map(({ id }) => id))].map((id) => {
          const definition = draft.taxonomy.attributes.find((row) => row.id === id);
          const own = value.attributes?.find((row) => row.id === id);
          const inherited = effective?.attributes.find((row) => row.id === id);
          const set = (next: AttributeValue | null | undefined) => setValue({
            ...value, attributes: [...(value.attributes ?? []).filter((row) => row.id !== id), ...(next !== undefined ? [{ id, value: next }] : [])],
          });
          return <Field key={id}>
            <strong>{definition?.name ?? id}</strong>
            <Select aria-label={definition?.name ?? id} value={!own ? "default" : own.value ? "custom" : "empty"} onChange={(event) => {
              const mode = event.currentTarget.value;
              set(mode === "default" ? undefined : mode === "empty" ? null : inherited?.value ?? (definition && initialValue(definition)));
            }}>
              <option value="default">{t("Mapping oder Vererbung", "Mapping or inheritance")}</option>
              {definition && <option value="custom">{t("Überschreiben", "Override")}</option>}
              <option value="empty">{t("Bewusst leer", "Explicitly empty")}</option>
            </Select>
            {definition && (own?.value || inherited?.value) && <AttributeInput definition={definition}
              value={(own?.value ?? inherited?.value)!} disabled={!own?.value}
              onChange={set} />}
            {own && <Button size="sm" onClick={() => set(undefined)}>{t("Zurücksetzen", "Reset")}</Button>}
          </Field>;
        })}
        <Field><FieldLabel htmlFor={prefix + "attribute"}>{t("Attribut wählen", "Select attribute")}</FieldLabel>
          <Select id={prefix + "attribute"} value="" onChange={(event) => {
            const definition = draft.taxonomy.attributes.find(({ id }) => id === event.currentTarget.value);
            if (definition) setValue({ ...value, attributes: [...value.attributes ?? [], { id: definition.id, value: initialValue(definition) }] });
          }}><option value="">{t("Auswählen", "Select")}</option>
            {draft.taxonomy.attributes.filter(({ id }) => !value.attributes?.some((row) => row.id === id)
              && !effective?.attributes.some((row) => row.id === id)).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </Field>
      </Disclosure>
      <Disclosure title={t("Medien", "Media")}>
        <Field><label><Checkbox checked={gallery !== undefined}
          onChange={(event) => setGallery(event.currentTarget.checked ? {
            items: (effective?.media ?? []).map(({ releaseId }) => ({ releaseId, captions: {} })),
            mainId: effective?.media.find(({ main }) => main)?.releaseId ?? null,
          } : undefined)} /> {t("Individuelle Medienauswahl", "Override media selection")}</label></Field>
        {(gallery?.items ?? (effective?.media ?? []).map(({ releaseId }) => ({ releaseId, captions: {} }))).map((item, index) => {
          const media = mediaOptions.find(({ id }) => id === item.releaseId);
          const nativeMedia = draft.nativeMedia?.find(({ id }) => id === media?.assignmentId);
          const label = nativeMedia?.fileName ?? item.releaseId;
          const captions: Gallery["items"][number]["captions"] = item.captions;
          return <Field key={item.releaseId}>
            <strong>{label}</strong>
            {gallery && <>
              <label><Checkbox checked={gallery.mainId === item.releaseId} disabled={gallery.mainId !== item.releaseId && nativeMedia?.kind !== "image"} onChange={(event) =>
                setGallery({ ...gallery, mainId: event.currentTarget.checked ? item.releaseId : null })} /> {t("Hauptbild", "Main image")}</label>
              <Button size="sm" disabled={index === 0} onClick={() => movement(index, -1)}>{t("Nach oben", "Move up")}</Button>
              <Button size="sm" disabled={index + 1 === gallery.items.length} onClick={() => movement(index, 1)}>{t("Nach unten", "Move down")}</Button>
              <Button size="sm" onClick={() => setGallery({ items: gallery.items.filter(({ releaseId }) => releaseId !== item.releaseId),
                mainId: gallery.mainId === item.releaseId ? null : gallery.mainId })}>{t("Entfernen", "Remove")}</Button>
              {(["description", "altText"] as const).map((field) => <Input key={field}
                aria-label={field === "altText" ? t("Alternativtext", "Alternative text") : t("Bildbeschreibung", "Media description")}
                value={captions[language]?.[field] ?? ""} onChange={(event) => {
                  const input = event.currentTarget.value;
                  setGallery({ ...gallery, items: gallery.items.map((row) => row.releaseId === item.releaseId ? {
                    ...row, captions: { ...captions, [language]: { ...captions[language], [field]: input } },
                  } : row) });
                }} />)}
            </>}
          </Field>;
        })}
        {gallery && <Field><FieldLabel htmlFor={prefix + "release"}>{t("Freigegebenes Medium hinzufügen", "Add released media")}</FieldLabel>
          <Select id={prefix + "release"} value="" onChange={(event) => {
            if (event.currentTarget.value) setGallery({ ...gallery, items: [...gallery.items, { releaseId: event.currentTarget.value, captions: {} }] });
          }}><option value="">{t("Auswählen", "Select")}</option>
            {mediaOptions.filter(({ id }) => !gallery.items.some(({ releaseId }) => releaseId === id)).map(({ id, assignmentId }) =>
              <option key={id} value={id}>{draft.nativeMedia?.find((row) => row.id === assignmentId)?.fileName ?? id}</option>)}
          </Select>
        </Field>}
        {owner && !!draft.nativeMedia?.length && <Field>
          <FieldLabel htmlFor={prefix + "media-owner"}>{t("Medienversion für diesen Kanal freigeben", "Release media version to this channel")}</FieldLabel>
          <Select id={prefix + "media-owner"} value={makeRelease} onChange={(event) => setMakeRelease(event.currentTarget.value)}>
            <option value="">{t("Auswählen", "Select")}</option>
            {draft.nativeMedia.map(({ id, fileName, role }) => <option key={id} value={id}>{fileName ?? role}</option>)}
          </Select>
          <Button size="sm" disabled={!release} onClick={() => release && void run(async () => {
            const row = await post<(typeof mediaOptions)[number]>(`${base}/media-releases`, { assignmentId: release.id, versionId: release.versionId });
            setMediaOptions((rows) => [...rows.filter(({ id }) => id !== row.id), { ...row, channelOnly: true }]);
            setMakeRelease("");
          })}>{t("Kanalmedium freigeben", "Release channel media")}</Button>
          {mediaOptions.filter(({ channelOnly }) => channelOnly).map(({ id, assignmentId }) => <Button key={id} size="sm" onClick={() => void run(async () => {
              await api(`${base}/media-releases/${id}`, { method: "DELETE" });
              setMediaOptions((rows) => rows.filter((row) => row.id !== id));
            })}>{t("Freigabe widerrufen", "Revoke release")} · {draft.nativeMedia?.find((row) => row.id === assignmentId)?.fileName ?? id}</Button>)}
        </Field>}
      </Disclosure>
    </fieldset>
    <FormActions>
      <Button onClick={onClose}>{t("Schließen", "Close")}</Button>
      {dirty && <Button onClick={() => setValue(draft.data)}>{t("Änderungen verwerfen", "Discard changes")}</Button>}
      {canManage && <Button type="submit" variant="primary" loading={busy} disabled={!dirty}>{t("Kanalentwurf speichern", "Save channel draft")}</Button>}
    </FormActions>
  </form>;
}

function initialValue(definition: Draft["taxonomy"]["attributes"][number]): AttributeValue {
  switch (definition.kind) {
    case "single": case "multi": return { kind: definition.kind, optionIds: [] };
    case "boolean": return { kind: "boolean", boolean: false };
    case "measurement": return { kind: "measurement", number: "0", unitCode: definition.unitCode! };
    case "integer": case "decimal": return { kind: definition.kind, number: "0" };
    default: return { kind: definition.kind, text: "" };
  }
}
