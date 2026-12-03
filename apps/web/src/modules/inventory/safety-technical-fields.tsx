"use client";
import type { Locale } from "@/lib/i18n";
import type { TechnicalSafetyView } from "../../../../../packages/schemas/src/inventory-regulatory-technical.ts";
import { Choice, safetyCopy, TextField } from "./safety-fields";
import styles from "./safety-panel.module.css";

type Status = "draft" | "ready";
type Proof = Pick<
  TechnicalSafetyView["media"][number],
  "assignmentId" | "fileVersionId"
>;
type ApplicabilityState =
  "unknown" | "applicable" | "not_applicable" | "not_present";
type Applicability<T extends ApplicabilityState> = {
  state: T;
  reason: string | null;
};

export type TechnicalPane =
  "registrations" | "batteries" | "transport" | "energy";
export type TechnicalMedia = TechnicalSafetyView["media"];

export function TechnicalApplicability<T extends ApplicabilityState>({
  locale,
  value,
  onChange,
  battery,
}: {
  locale: Locale;
  value: Applicability<T>;
  onChange: (value: Applicability<T>) => void;
  battery?: boolean;
}) {
  const L = safetyCopy(locale);
  return (
    <div className={styles.fields}>
      <Choice
        label={L("Anwendbarkeit", "Applicability")}
        value={value.state}
        onChange={(state) => state && onChange({ ...value, state })}
      >
        <option value="unknown">{L("Unbekannt", "Unknown")}</option>
        <option value="applicable">{L("Zutreffend", "Applicable")}</option>
        <option value="not_applicable">
          {L("Nicht zutreffend", "Not applicable")}
        </option>
        {battery && (
          <option value="not_present">
            {L("Keine Batterie vorhanden", "No battery present")}
          </option>
        )}
      </Choice>
      <TextField
        label={L("Begründung zur Anwendbarkeit", "Applicability reason")}
        value={value.reason ?? ""}
        onChange={(reason) => onChange({ ...value, reason: reason || null })}
        maxLength={400}
      />
    </div>
  );
}

export function TechnicalSource({
  locale,
  value,
  onChange,
  children,
}: {
  locale: Locale;
  value: { status: Status; source: string };
  onChange: (value: { status: Status; source: string }) => void;
  children?: React.ReactNode;
}) {
  const L = safetyCopy(locale);
  return (
    <>
      <Choice
        label={L("Bearbeitungsstand", "Record status")}
        value={value.status}
        onChange={(status) => onChange({ ...value, status: status || "draft" })}
      >
        <option value="draft">{L("Entwurf", "Draft")}</option>
        <option value="ready">{L("Fachlich erfasst", "Recorded")}</option>
      </Choice>
      <TextField
        label={L("Quelle", "Source")}
        value={value.source}
        onChange={(source) => onChange({ ...value, source })}
        maxLength={400}
      />
      {children}
    </>
  );
}

const proofKey = (row: Proof) => `${row.assignmentId}:${row.fileVersionId}`;

export function TechnicalEvidence({
  locale,
  label,
  value,
  media,
  pdf,
  onChange,
}: {
  locale: Locale;
  label?: string;
  value: Proof | null;
  media: TechnicalMedia;
  pdf?: boolean;
  onChange: (value: Proof | null) => void;
}) {
  const L = safetyCopy(locale);
  const items = media.filter((item) => !pdf || item.kind === "document");
  const current = value ? proofKey(value) : "";
  return (
    <Choice
      label={label ?? L("Dateiversion als Nachweis", "Evidence file version")}
      value={current}
      empty={L("Kein Nachweis ausgewählt", "No evidence selected")}
      onChange={(key) => {
        const row = items.find((item) => proofKey(item) === key);
        onChange(
          row
            ? {
                assignmentId: row.assignmentId,
                fileVersionId: row.fileVersionId,
              }
            : null,
        );
      }}
    >
      {current && !items.some((item) => proofKey(item) === current) && (
        <option value={current}>
          {L("Verknüpfte Version", "Linked version")} {value?.fileVersionId}
        </option>
      )}
      {items.map((item) => (
        <option key={proofKey(item)} value={proofKey(item)}>
          {item.title} · {item.versionLabel}
        </option>
      ))}
    </Choice>
  );
}
