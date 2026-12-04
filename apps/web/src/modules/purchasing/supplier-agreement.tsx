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
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const search = query.trim()
    ? `?${new URLSearchParams({ q: query.trim() })}`
    : "";
  const result = useScopedResource<SupplierAgreementView>(
    path && path + search,
  );
  const { current, choices, available, linked, hasMore } = result.data ?? {};

  async function save(revisionId: string | null) {
    if (!path || !result.data || pending) return;
    setPending(true);
    setError("");
    try {
      await put(path, { version: result.data.version, revisionId });
      setSelection("");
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
                    onChange={(event) => setSelection(event.target.value)}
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
            </>
          )}
          <div className={styles.actions}>
            {active && available && !!choices?.length && (
              <Button
                type="button"
                disabled={!selection || pending || result.loading}
                onClick={() => void save(selection)}
              >
                {L("Vereinbarung verknüpfen", "Link agreement")}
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
