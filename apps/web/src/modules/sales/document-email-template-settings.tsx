"use client";

import { FormActions } from "@/platform/ui/layout-patterns";

import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Input, Loading, Textarea, Select } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, put, useMutation, useResource } from "@/lib/api";
import type { SettingsSection } from "@/platform/shell/types";
import { salesOutputKind, type SalesOutputKind } from "../../../../../packages/schemas/src/sales-document-output";
import { salesEmailTemplate, type SalesEmailTemplateSettings } from "../../../../../packages/schemas/src/sales-email-templates";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";

const title = { de: "Beleg-E-Mail-Vorlagen", en: "Document email templates" };
const kinds: Record<SalesOutputKind, { de: string; en: string }> = {
  offer: { de: "Angebot", en: "Offer" },
  confirmation: { de: "Auftragsbestätigung", en: "Order confirmation" },
  delivery: { de: "Lieferschein", en: "Delivery note" },
  invoice: { de: "Rechnung", en: "Invoice" },
};

function DocumentEmailTemplateSettings() {
  const { project, locale } = useWorkspace();
  const { owner } = useFinanceAccess();
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const path = `${financePath(project.id)}/sales/document-email-templates`;
  const result = useResource<SalesEmailTemplateSettings>(owner ? path : null);
  const settings = result.path === path && !result.loading ? result.data : null;
  const [selected, setSelected] = useState<{ kind: SalesOutputKind; language: "de" | "en" }>({ kind: "offer", language: locale });
  const [saved, setSaved] = useState(false);

  if (!owner) return <Alert>{L("Für Vorlagen ist die Vertriebsverwaltung erforderlich.", "Managing templates requires Sales owner access.")}</Alert>;
  if (result.errorPath === path && result.error)
    return (
      <Alert kind="error">
        <p>{L("Die Vorlagen konnten nicht geladen werden.", "Could not load the templates.")}</p>
        <Button type="button" size="sm" variant="outline" onClick={result.refresh}>
          {L("Erneut laden", "Reload")}
        </Button>
      </Alert>
    );
  if (!settings) return <Loading label={L("Vorlagen werden geladen …", "Loading templates…")} />;
  return (
    <div className="work-stack">
      {saved && <p role="status">{L("Vorlage gespeichert.", "Template saved.")}</p>}
      <TemplateForm
        key={`${project.id}:${settings.version}:${selected.kind}:${selected.language}`}
        path={path}
        settings={settings}
        selected={selected}
        onSelect={(next) => { setSaved(false); setSelected(next); }}
        onSaved={() => { setSaved(true); result.refresh(); }}
        onReload={result.refresh}
      />
    </div>
  );
}

function TemplateForm({
  path,
  settings,
  selected,
  onSelect,
  onSaved,
  onReload,
}: {
  path: string;
  settings: SalesEmailTemplateSettings;
  selected: { kind: SalesOutputKind; language: "de" | "en" };
  onSelect: (selection: typeof selected) => void;
  onSaved: () => void;
  onReload: () => void;
}) {
  const { locale } = useWorkspace();
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const matches = ({ kind, language }: typeof selected) => kind === selected.kind && language === selected.language;
  const stored = settings.templates.find(matches);
  const [custom, setCustom] = useState(Boolean(stored));
  const [subject, setSubject] = useState(stored?.subject ?? "");
  const [text, setText] = useState(stored?.text ?? "");
  const [conflict, setConflict] = useState(false);
  const mutation = useMutation(onSaved);
  const dirty = custom !== Boolean(stored) ||
    (custom && (subject !== (stored?.subject ?? "") || text !== (stored?.text ?? "")));
  const proposed = salesEmailTemplate.safeParse({ ...selected, subject, text });

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || conflict || mutation.pending || (custom && !proposed.success)) return;
    const templates = settings.templates.filter((entry) => !matches(entry));
    if (custom && proposed.success) templates.push(proposed.data);
    void mutation.run(async () => {
      try {
        await put<SalesEmailTemplateSettings>(path, { expectedVersion: settings.version, templates });
      } catch (issue) {
        if (issue instanceof ApiError && issue.status === 409) {
          setConflict(true);
          throw new Error(L("Die Vorlagen wurden inzwischen geändert. Lade die aktuelle Fassung.", "The templates changed. Reload the current version."));
        }
        throw new Error(L("Die Vorlage konnte nicht gespeichert werden.", "Could not save the template."));
      }
    });
  }

  return (
    <form className="work-stack min-w-0" aria-label={title[locale]} onSubmit={submit} data-testid="sales-email-template-settings">
      <div className="grid gap-ods-12 orbit-shipment-parcel-wide:grid-cols-2">
        <label>
          {L("Belegart", "Document type")}
          <Select density="compact" value={selected.kind} disabled={dirty || mutation.pending} onChange={(event) =>
            onSelect({ ...selected, kind: salesOutputKind.parse(event.target.value) })
          }>
            {salesOutputKind.options.map((kind) => <option key={kind} value={kind}>{kinds[kind][locale]}</option>)}
          </Select>
        </label>
        <label>
          {L("Belegsprache", "Document language")}
          <Select density="compact" value={selected.language} disabled={dirty || mutation.pending} onChange={(event) =>
            onSelect({ ...selected, language: event.target.value === "de" ? "de" : "en" })
          }>
            <option value="de">Deutsch</option>
            <option value="en">English</option>
          </Select>
        </label>
      </div>
      <label className="flex min-h-[var(--ods-mobile-touch-target)] items-center gap-ods-8">
        <input type="checkbox" checked={custom} disabled={mutation.pending} onChange={(event) => setCustom(event.target.checked)} />
        {L("Eigene Vorlage verwenden", "Use a custom template")}
      </label>
      {custom ? (
        <>
          <p>
            {L("Verfügbare Variablen", "Available variables")}{" "}
            <code>{"{{reference}}"}</code>, <code>{"{{recipient}}"}</code>
          </p>
          <label>
            {L("Betreff", "Subject")}
            <Input required maxLength={200} value={subject} disabled={mutation.pending} onChange={(event) => setSubject(event.target.value)} />
          </label>
          <label>
            {L("Nachricht", "Message")}
            <Textarea required maxLength={20000} rows={7} value={text} disabled={mutation.pending} onChange={(event) => setText(event.target.value)} />
          </label>
          {dirty && !proposed.success && (
            <p className="text-ods-label">{L("Gib Betreff und Nachricht als Klartext mit gültigen Variablen ein.", "Enter a plain-text subject and message with supported variables.")}</p>
          )}
        </>
      ) : <p>{L("Die Systemvorlage wird verwendet.", "The system template is used.")}</p>}
      {dirty && <p role="status">{L("Es gibt ungespeicherte Änderungen.", "You have unsaved changes.")}</p>}
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      <FormActions>
        {dirty && (
          <Button type="button" variant="outline" disabled={mutation.pending} onClick={() => {
            if (conflict) onReload();
            else {
              setCustom(Boolean(stored));
              setSubject(stored?.subject ?? "");
              setText(stored?.text ?? "");
            }
          }}>
            {L("Änderungen verwerfen", "Discard changes")}
          </Button>
        )}
        <Button type="submit" disabled={!dirty || conflict || mutation.pending || (custom && !proposed.success)}>{L("Vorlage speichern", "Save template")}</Button>
      </FormActions>
    </form>
  );
}

export const salesEmailTemplateSettingsSection: SettingsSection = {
  access: "owner",
  tab: { key: "sales-email-templates", label: title, order: 12 },
  description: {
    de: "Betreff und Klartext für Verkaufsbelege je Belegart und Sprache pflegen.",
    en: "Manage the subject and plain-text defaults for each sales document type and language.",
  },
  order: 12,
  useSection: () => ({ content: <DocumentEmailTemplateSettings /> }),
};
