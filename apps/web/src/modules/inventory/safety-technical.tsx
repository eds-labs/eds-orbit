"use client";
import { useEffect, useRef, useState } from "react";
import { Loading } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { SafetyArticle } from "../../../../../packages/schemas/src/inventory-safety.ts";
import {
  technicalEdit,
  weeeRegistrationEdit,
  type TechnicalData,
  type TechnicalSafetyView,
} from "../../../../../packages/schemas/src/inventory-regulatory-technical.ts";
import { InventoryRequestError } from "./inventory-request-error";
import { safetyPath, type SafetyDraft } from "./safety-draft";
import { safetyCopy } from "./safety-fields";
import {
  TechnicalBatteries,
  TechnicalEnergy,
  TechnicalTransport,
} from "./safety-technical-details";
import type { TechnicalPane } from "./safety-technical-fields";
import {
  TechnicalRegistrations,
  type RegistrationDraft,
} from "./safety-technical-registration";
import { useInventoryQuery } from "./use-inventory-query";

export function TechnicalSafetyPanel({
  pane,
  view,
  base,
  locale,
  write,
  draft,
}: {
  pane: TechnicalPane;
  view: SafetyArticle;
  base: string;
  locale: Locale;
  write: boolean;
  draft: SafetyDraft;
}) {
  const L = safetyCopy(locale);
  const [query, setQuery] = useState("");
  const endpoint = `${safetyPath(base, view.articleId)}/technical`;
  const result = useInventoryQuery<TechnicalSafetyView>(
    query ? `${endpoint}?q=${encodeURIComponent(query)}` : endpoint,
  );
  const seenVersion = useRef(view.version);
  useEffect(() => {
    if (seenVersion.current === view.version) return;
    seenVersion.current = view.version;
    result.refresh();
  }, [view.version, result]);
  if (result.error)
    return (
      <InventoryRequestError
        error={result.error}
        retry={result.refresh}
        locale={locale}
      />
    );
  if (!result.data)
    return (
      <Loading
        label={L(
          "Technische Angaben werden geladen …",
          "Loading technical records…",
        )}
      />
    );
  const record = result.data;
  const pending = draft.local?.edits.find(
    (edit) => edit.kind === "external" && edit.key === "technical",
  );
  const pendingRegistration = draft.local?.edits.find(
    (edit) => edit.kind === "external" && edit.key === "technical-registration",
  );
  const data =
    pending?.kind === "external"
      ? (pending.value as TechnicalData)
      : record.data;
  const registration =
    pendingRegistration?.kind === "external"
      ? (pendingRegistration.value as RegistrationDraft)
      : undefined;
  function stage(value: TechnicalData) {
    draft.update(view.version, {
      kind: "external",
      key: "technical",
      pane,
      path: endpoint,
      method: "PUT",
      revision: "article",
      value,
      body: (version) => {
        const parsed = technicalEdit.safeParse({ version, data: value });
        return parsed.success ? parsed.data : null;
      },
    });
  }
  function stageRegistration(value: RegistrationDraft) {
    draft.update(view.version, {
      kind: "external",
      key: "technical-registration",
      pane: "registrations",
      path: `${endpoint}/registrations`,
      method: "POST",
      revision: "article",
      value,
      body: (version) => {
        const parsed = weeeRegistrationEdit.safeParse({ version, ...value });
        return parsed.success ? parsed.data : null;
      },
    });
  }
  const props = { locale, write, media: record.media };
  return (
    <>
      {pane === "registrations" && (
        <TechnicalRegistrations
          base={base}
          locale={locale}
          write={write}
          value={data.weee}
          data={record}
          registrationDraft={registration}
          onChange={(weee) => stage({ ...data, weee })}
          onDraft={stageRegistration}
          onDismiss={() => draft.undo("technical-registration")}
          onSearch={(value) => {
            if (value === query) result.refresh();
            else setQuery(value);
          }}
        />
      )}
      {pane === "batteries" && (
        <TechnicalBatteries
          {...props}
          value={data.battery}
          onChange={(battery) => stage({ ...data, battery })}
        />
      )}
      {pane === "transport" && (
        <TechnicalTransport
          {...props}
          value={data.transport}
          onChange={(transport) => stage({ ...data, transport })}
        />
      )}
      {pane === "energy" && (
        <TechnicalEnergy
          {...props}
          value={data.energy}
          onChange={(energy) => stage({ ...data, energy })}
        />
      )}
      {record.recordedAt && (
        <p className="field-hint">
          {L("Technische Angaben aktualisiert", "Technical records updated")}{" "}
          <time dateTime={record.recordedAt}>
            {new Date(record.recordedAt).toLocaleString(locale)}
          </time>
        </p>
      )}
    </>
  );
}
