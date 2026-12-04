"use client";

import { useState } from "react";
import { Alert, Button, Input, Loading } from "@/components/ui/primitives";
import { put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { SupplierAgreementView } from "../../../../../packages/schemas/src/purchasing-supplier-agreement";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-workspace.module.css";

export function SupplierAgreement({
  path,
  active,
  locale,
  onSaved,
}: {
  path: string | null;
  active: boolean;
  locale: Locale;
  onSaved: () => void;
}) {
  const L = label(locale);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState("");
  const [dateDraft, setDateDraft] = useState<{
    from: string;
    through: string;
  } | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const search = query.trim()
    ? `?${new URLSearchParams({ q: query.trim() })}`
    : "";
  const result = useScopedResource<SupplierAgreementView>(
    path && path + search,
  );
  const { current, choices, available, linked, hasMore } = result.data ?? {};
  const revisionToSave =
    selection || (current?.active ? current.revisionId : "");
  const editsCurrent = revisionToSave === current?.revisionId;
  const dates = dateDraft ?? {
    from: editsCurrent ? (current?.validFrom ?? "") : "",
    through: editsCurrent ? (current?.validUntil ?? "") : "",
  };
  const invalidDates =
    dates.through && (!dates.from || dates.through < dates.from);
  const validityChanged =
    dates.from !== (current?.validFrom ?? "") ||
    dates.through !== (current?.validUntil ?? "");
  const status =
    current &&
    {
      undated: L("Ohne Bestellgültigkeit", "No order validity"),
      scheduled: L("Beginnt später", "Starts later"),
      effective: L("Heute gültig (UTC)", "Effective today (UTC)"),
      expired: L("Abgelaufen", "Expired"),
    }[current.applicability];

  async function save(revisionId: string | null) {
    if (!path || !result.data || pending) return;
    setPending(true);
    setError("");
    try {
      await put(path, {
        version: result.data.version,
        revisionId,
        ...(revisionId && {
          validFrom: dates.from || null,
          validUntil: dates.through || null,
        }),
      });
      setSelection("");
      setDateDraft(null);
      result.refresh();
      onSaved();
    } catch (reason) {
      setError(purchasingError(reason, locale));
      result.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <section className={styles.stack}>
      <h4>{L("Konditionsvereinbarung", "Terms agreement")}</h4>
      {result.loading && (
        <Loading
          label={L("Vereinbarung wird geladen …", "Loading agreement…")}
        />
      )}
      {(error || result.error) && (
        <Alert kind="error">
          {error || purchasingError(result.error, locale)}
        </Alert>
      )}
      {result.data && (
        <>
          <p aria-live="polite">
            {current
              ? `${current.title} · ${L("Freigabe", "Revision")} ${current.number} · ${current.approvedAt.slice(0, 10)}`
              : linked
                ? L(
                    "Die verknüpfte Vereinbarung ist in Verträge nicht verfügbar.",
                    "The linked agreement is unavailable in Contracts.",
                  )
                : L("Keine Vereinbarung verknüpft.", "No agreement linked.")}
          </p>
          {current && (
            <p>
              {status}
              {current.validFrom && (
                <>
                  {" "}
                  ·{" "}
                  <time dateTime={current.validFrom}>{current.validFrom}</time>
                  {" – "}
                  {current.validUntil ? (
                    <time dateTime={current.validUntil}>
                      {current.validUntil}
                    </time>
                  ) : (
                    L("offen", "open-ended")
                  )}
                </>
              )}
            </p>
          )}
          {current && !current.active && (
            <small>
              {L(
                "Eine neuere Vertragsfreigabe ist verfügbar.",
                "A newer contract revision is available.",
              )}
            </small>
          )}
          {!available && !linked && (
            <small>
              {L(
                "Freigegebene Lieferantenverträge sind für diese Akte nicht verfügbar.",
                "Approved supplier contracts are unavailable for this profile.",
              )}
            </small>
          )}
          {active && available && (
            <>
              {(hasMore || query) && (
                <label className={styles.field}>
                  {L("Vereinbarungen filtern", "Filter agreements")}
                  <Input
                    type="search"
                    maxLength={100}
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setSelection("");
                      setDateDraft(null);
                    }}
                  />
                </label>
              )}
              {!!choices?.length && (
                <label className={styles.field}>
                  {L(
                    "Freigegebene Vereinbarung auswählen",
                    "Select an approved agreement",
                  )}
                  <select
                    className="input"
                    value={selection}
                    disabled={pending}
                    onChange={(event) => {
                      setSelection(event.target.value);
                      setDateDraft(null);
                    }}
                  >
                    <option value="">{L("Auswählen", "Select")}</option>
                    {choices.map((choice) => (
                      <option key={choice.revisionId} value={choice.revisionId}>
                        {choice.title} · {L("Freigabe", "Revision")}{" "}
                        {choice.number}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {revisionToSave && (
                <fieldset className={styles.formGrid} disabled={pending}>
                  <label className={styles.field}>
                    {L("Gültig ab", "Valid from")}
                    <Input
                      type="date"
                      min="0001-01-01"
                      max={dates.through || "9999-12-31"}
                      value={dates.from}
                      onChange={(event) =>
                        setDateDraft({ ...dates, from: event.target.value })
                      }
                    />
                  </label>
                  <label className={styles.field}>
                    {L("Gültig bis", "Valid through")}
                    <Input
                      type="date"
                      min={dates.from || "0001-01-01"}
                      max="9999-12-31"
                      value={dates.through}
                      onChange={(event) =>
                        setDateDraft({ ...dates, through: event.target.value })
                      }
                    />
                  </label>
                  <small>
                    {L(
                      "Mit Startdatum kann die Vereinbarung bei der Bestellfreigabe ausgewählt werden. Das Enddatum ist optional und zählt zur Gültigkeit.",
                      "A start date makes the agreement selectable during order approval. The optional end date is included in the validity period.",
                    )}
                  </small>
                </fieldset>
              )}
              {!!invalidDates && (
                <Alert kind="error">
                  {L(
                    "Gib ein Startdatum am oder vor dem Enddatum ein.",
                    "Enter a start date on or before the end date.",
                  )}
                </Alert>
              )}
            </>
          )}
          <div className={styles.actions}>
            {active && available && !!revisionToSave && (
              <Button
                type="button"
                disabled={
                  Boolean(invalidDates) ||
                  (editsCurrent && !validityChanged) ||
                  pending ||
                  result.loading
                }
                onClick={() => void save(revisionToSave)}
              >
                {editsCurrent
                  ? L("Gültigkeit speichern", "Save validity")
                  : L("Vereinbarung verknüpfen", "Link agreement")}
              </Button>
            )}
            {linked && (
              <Button
                type="button"
                variant="outline"
                disabled={pending || result.loading}
                onClick={() => void save(null)}
              >
                {L("Verknüpfung lösen", "Remove agreement link")}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
