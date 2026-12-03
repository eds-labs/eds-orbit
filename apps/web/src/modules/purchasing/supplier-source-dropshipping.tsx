"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";
import { ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { SupplierDropshippingView } from "../../../../../packages/schemas/src/purchasing-dropshipping";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-source-dropshipping.module.css";

type Policy = Pick<SupplierDropshippingView, "enabled" | "countries">;

export function useSourceDropshippingEditor({
  path,
  active,
  initial,
}: {
  path: string;
  active: boolean;
  initial?: Policy;
}) {
  const policy = useScopedResource<SupplierDropshippingView>(path);
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [countries, setCountries] = useState(initial?.countries ?? []);
  const [restricted, setRestricted] = useState(
    (initial?.countries.length ?? 0) > 0,
  );

  const approvedCountries = policy.data?.countries ?? [];
  const canEnable =
    active &&
    !policy.loading &&
    !policy.error &&
    policy.data?.enabled === true &&
    approvedCountries.length > 0;
  const value = { enabled, countries: enabled && restricted ? countries : [] };
  const missingCountries = enabled && restricted && countries.length === 0;
  const changed =
    enabled !== (initial?.enabled ?? false) ||
    missingCountries ||
    (enabled &&
      (value.countries.length !== (initial?.countries.length ?? 0) ||
        value.countries.some(
          (country) => !initial?.countries.includes(country),
        )));
  const canSave =
    !changed ||
    !enabled ||
    (canEnable &&
      !missingCountries &&
      value.countries.every((country) => approvedCountries.includes(country)));

  function setCountry(country: string, selected: boolean) {
    setCountries((previous) =>
      selected
        ? [...previous, country]
        : previous.filter((previousCode) => previousCode !== country),
    );
  }

  function reset() {
    setEnabled(initial?.enabled ?? false);
    setCountries(initial?.countries ?? []);
    setRestricted((initial?.countries.length ?? 0) > 0);
  }

  function recheckAfter(reason: unknown) {
    if (approvalErrorCode(reason)) policy.refresh();
  }

  return {
    reset,
    recheckAfter,
    changes: changed ? value : undefined,
    canSave,
    enabled,
    setEnabled,
    canEnable,
    loading: policy.loading,
    approvalUnavailable: Boolean(policy.error),
    countries,
    approvedCountries,
    restricted,
    setRestricted,
    setCountry,
    missingCountries,
  };
}

export function SourceDropshippingFields({
  editor,
  disabled,
  locale,
}: {
  editor: ReturnType<typeof useSourceDropshippingEditor>;
  disabled: boolean;
  locale: Locale;
}) {
  const L = label(locale);
  const countryNames = new Intl.DisplayNames(locale, { type: "region" });
  const countryOptions = [
    ...new Set([...editor.approvedCountries, ...editor.countries]),
  ].sort();
  const includesChangedApproval = editor.countries.some(
    (country) => !editor.approvedCountries.includes(country),
  );

  return (
    <fieldset className={styles.fields} disabled={disabled}>
      <legend className="field-label">Dropshipping</legend>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={editor.enabled}
          disabled={!editor.canEnable && !editor.enabled}
          onChange={(event) => editor.setEnabled(event.target.checked)}
        />
        {L(
          "Dropshipping für diese Quelle freigeben",
          "Enable dropshipping for this source",
        )}
      </label>
      {editor.loading ? (
        <span>
          {L(
            "Lieferantenfreigabe wird geladen …",
            "Loading supplier approval…",
          )}
        </span>
      ) : editor.approvalUnavailable ? (
        <span>
          {L(
            "Lieferantenfreigabe konnte nicht geladen werden.",
            "Supplier approval could not be loaded.",
          )}
        </span>
      ) : !editor.canEnable ? (
        <span>
          {L(
            "Dropshipping erfordert eine aktive Quelle und freigegebene Lieferländer.",
            "Dropshipping requires an active source and approved supplier countries.",
          )}
        </span>
      ) : null}
      {editor.enabled && (editor.canEnable || editor.restricted) && (
        <>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={editor.restricted}
              disabled={!editor.canEnable}
              onChange={(event) => editor.setRestricted(event.target.checked)}
            />
            {L(
              "Lieferländer weiter einschränken",
              "Limit to selected countries",
            )}
          </label>
          {editor.restricted ? (
            <div
              className={styles.countries}
              role="group"
              aria-label={L(
                "Dropshipping-Lieferländer",
                "Dropshipping countries",
              )}
            >
              {countryOptions.map((country) => {
                const approved = editor.approvedCountries.includes(country);
                return (
                  <label key={country} className={styles.check}>
                    <input
                      type="checkbox"
                      checked={editor.countries.includes(country)}
                      disabled={
                        !editor.canEnable ||
                        (!approved && !editor.countries.includes(country))
                      }
                      onChange={(event) =>
                        editor.setCountry(country, event.target.checked)
                      }
                    />
                    {countryNames.of(country) ?? country} ({country})
                    {!approved &&
                      L(" · Freigabe entzogen", " · Approval revoked")}
                  </label>
                );
              })}
            </div>
          ) : (
            <span>
              {L("Freigegebene Lieferländer", "Approved supplier countries")}:{" "}
              {editor.approvedCountries.join(", ")}
            </span>
          )}
          {editor.missingCountries && (
            <span role="alert">
              {L(
                "Wähle mindestens ein freigegebenes Lieferland aus.",
                "Select at least one approved country.",
              )}
            </span>
          )}
          {editor.canEnable && editor.restricted && includesChangedApproval && (
            <span>
              {L(
                "Entferne Länder ohne Freigabe, um die Dropshipping-Auswahl zu ändern.",
                "Remove countries without approval to change the dropshipping selection.",
              )}
            </span>
          )}
        </>
      )}
      {editor.changes &&
        !editor.canSave &&
        (!editor.canEnable || includesChangedApproval) && (
          <div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={editor.reset}
            >
              {L(
                "Dropshipping-Änderungen zurücksetzen",
                "Revert dropshipping changes",
              )}
            </Button>
          </div>
        )}
    </fieldset>
  );
}

function approvalErrorCode(reason: unknown) {
  if (
    reason instanceof ApiError &&
    (reason.code === "SUPPLIER_DROPSHIPPING_NOT_APPROVED" ||
      reason.code === "SUPPLIER_DROPSHIPPING_COUNTRY_NOT_APPROVED")
  )
    return reason.code;
  return undefined;
}

export function sourceDropshippingError(reason: unknown, locale: Locale) {
  const L = label(locale);
  const code = approvalErrorCode(reason);
  if (code === "SUPPLIER_DROPSHIPPING_NOT_APPROVED") {
    return L(
      "Die Dropshipping-Freigabe des Lieferanten ist nicht mehr aktiv.",
      "The supplier’s dropshipping approval is no longer active.",
    );
  }
  if (code === "SUPPLIER_DROPSHIPPING_COUNTRY_NOT_APPROVED") {
    return L(
      "Für mindestens eines der Länder fehlt die Lieferantenfreigabe.",
      "At least one country lacks supplier approval.",
    );
  }
  return purchasingError(reason, locale);
}
