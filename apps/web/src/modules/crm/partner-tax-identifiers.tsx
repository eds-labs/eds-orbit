"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, patch, useResource } from "@/lib/api";
import { erpCountryCodes } from "../../../../../packages/module-contracts/src/countries";
import {
  crmPartnerTaxIdentifiersPatch,
  type CrmPartnerTaxIdentifiers,
  type CrmPartnerTaxIdentifiersPatch,
} from "../../../../../packages/schemas/src/crm-partner-tax-identifiers";

type IdentifierField = "vatId" | "nationalTaxNumber";
const identifierFields = ["vatId", "nationalTaxNumber"] as const;

export function PartnerTaxIdentifiers({
  path,
  locale,
  blocked,
}: {
  path: string;
  locale: "de" | "en";
  blocked: boolean;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = L("Steuerkennzeichen", "Tax identifiers");
  const {
    data,
    error: loadError,
    loading,
    refresh,
  } = useResource<CrmPartnerTaxIdentifiers>(path);
  const [saved, setSaved] = useState<CrmPartnerTaxIdentifiers | null>(null);
  const [field, setField] = useState<IdentifierField | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);
  const identifiers = saved ?? data;
  const labels = {
    vatId: L("USt-IdNr.", "VAT identification number"),
    nationalTaxNumber: L("Nationale Steuernummer", "National tax number"),
  };
  const displayCountry = useMemo(
    () => new Intl.DisplayNames(locale, { type: "region" }),
    [locale],
  );
  const countries = useMemo(
    () =>
      erpCountryCodes
        .map((code) => ({ code, name: displayCountry.of(code) ?? code }))
        .sort((left, right) => left.name.localeCompare(right.name, locale)),
    [displayCountry, locale],
  );

  function close() {
    if (submitting.current) return;
    setField(null);
    setError(null);
  }

  async function save(next: CrmPartnerTaxIdentifiers["vatId"]) {
    if (submitting.current || !field || !identifiers) return;
    const change: CrmPartnerTaxIdentifiersPatch = {
      version: identifiers.version,
      [field]: next,
    };
    const validated = crmPartnerTaxIdentifiersPatch.safeParse(change);
    if (!validated.success) {
      setError("VALIDATION_FAILED");
      return;
    }
    submitting.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await patch<CrmPartnerTaxIdentifiers>(
        path,
        validated.data,
      );
      setSaved(result);
      setField(null);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.code : "REQUEST_FAILED");
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void save({
      countryCode: String(data.get("countryCode") ?? ""),
      number: String(data.get("number") ?? ""),
    });
  }

  function reload() {
    close();
    setSaved(null);
    refresh();
  }

  const editable = field && identifiers && !blocked && !loadError;
  const editValue = field ? identifiers?.[field] : null;
  const errorText =
    error === "VERSION_CONFLICT"
      ? L(
          "Die Angaben wurden zwischenzeitlich geändert. Lade die gespeicherten Angaben neu, bevor du sie bearbeitest.",
          "The identifiers have changed. Reload the stored identifiers before editing them again.",
        )
      : error === "PARTNER_BLOCKED"
        ? L(
            "Der Geschäftspartner ist gesperrt.",
            "The business partner is blocked.",
          )
        : error === "VALIDATION_FAILED" ||
            error?.startsWith("PARTNER_TAX_") ||
            error === "PARTNER_VAT_FORMAT_INVALID" ||
            error === "PARTNER_NATIONAL_TAX_FORMAT_INVALID"
          ? L(
              "Prüfe das Ausstellungsland und das Format der Nummer.",
              "Check the issuing country and the number format.",
            )
          : L(
              "Die Änderung konnte nicht gespeichert werden.",
              "Could not save the change.",
            );

  return (
    <section aria-label={title} className="space-y-3">
      {loadError ? (
        <Alert kind="error">
          {L(
            "Steuerkennzeichen können nicht geladen werden.",
            "Could not load tax identifiers.",
          )}
        </Alert>
      ) : loading && !identifiers ? (
        <Loading />
      ) : identifiers ? (
        <>
          <dl className="grid gap-3 sm:grid-cols-2">
            {identifierFields.map((kind) => {
              const value = identifiers[kind];
              return (
                <div key={kind} className="min-w-0 space-y-1">
                  <dt>{labels[kind]}</dt>
                  <dd className="wrap-anywhere">
                    {value
                      ? `${value.number} · ${displayCountry.of(value.countryCode)}`
                      : L("Nicht hinterlegt", "Not recorded")}
                  </dd>
                  {!blocked && (
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={L(
                        `${labels[kind]} bearbeiten`,
                        `Edit ${labels[kind]}`,
                      )}
                      onClick={() => setField(kind)}
                    >
                      {L("Bearbeiten", "Edit")}
                    </Button>
                  )}
                </div>
              );
            })}
          </dl>
          {blocked && (
            <Alert>
              {L(
                "Der Geschäftspartner ist gesperrt.",
                "The business partner is blocked.",
              )}
            </Alert>
          )}
          {(identifiers.vatId || identifiers.nationalTaxNumber) && (
            <p className="text-sm text-muted-foreground">
              {L(
                "Die Angaben werden auf ihr Format geprüft. Eine amtliche Bestätigung liegt hier nicht vor.",
                "Orbit checks the format of these identifiers. It does not confirm registration with a tax authority.",
              )}
            </p>
          )}
        </>
      ) : null}
      {editable && (
        <Modal
          title={L(`${labels[field]} bearbeiten`, `Edit ${labels[field]}`)}
          onClose={close}
        >
          <form className="space-y-4" onSubmit={submit} autoComplete="off">
            {error && <Alert kind="error">{errorText}</Alert>}
            <fieldset
              disabled={pending || error === "VERSION_CONFLICT"}
              className="space-y-3"
            >
              <label className="grid gap-1">
                {L("Ausstellungsland", "Issuing country")}
                <select
                  name="countryCode"
                  className="input w-full min-w-0"
                  defaultValue={editValue?.countryCode ?? ""}
                  required
                >
                  <option value="">
                    {L("Land auswählen", "Select country")}
                  </option>
                  {countries.map(({ code, name }) => (
                    <option key={code} value={code}>
                      {name} ({code})
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1">
                {labels[field]}
                <Input
                  name="number"
                  defaultValue={editValue?.number ?? ""}
                  maxLength={64}
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </label>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              {error === "VERSION_CONFLICT" ? (
                <Button type="button" onClick={reload}>
                  {L("Neu laden", "Reload")}
                </Button>
              ) : (
                <>
                  <Button type="submit" disabled={pending}>
                    {L("Speichern", "Save")}
                  </Button>
                  {editValue && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pending}
                      onClick={() => void save(null)}
                    >
                      {L("Nummer entfernen", "Remove identifier")}
                    </Button>
                  )}
                </>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={close}
              >
                {L("Abbrechen", "Cancel")}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
