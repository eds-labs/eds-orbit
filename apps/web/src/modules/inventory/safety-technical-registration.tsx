"use client";
import { useState } from "react";
import { Alert, Button } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type {
  TechnicalData,
  TechnicalSafetyView,
  WeeeRegistrationEdit,
} from "../../../../../packages/schemas/src/inventory-regulatory-technical.ts";
import type { z } from "zod";
import type { safetyParties } from "../../../../../packages/schemas/src/inventory-safety.ts";
import { Choice, safetyCopy, TextField } from "./safety-fields";
import {
  TechnicalApplicability,
  TechnicalEvidence,
} from "./safety-technical-fields";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./safety-panel.module.css";

type Registration = TechnicalSafetyView["registrations"][number];
export type RegistrationDraft = Omit<WeeeRegistrationEdit, "version">;
type WeeeData = TechnicalData["weee"];
const roles = [
  "producer",
  "authorised_representative",
  "importer",
  "other",
] as const;

export const newWeeeRegistration: RegistrationDraft = {
  data: {
    holderId: "",
    market: "DE",
    system: "de_ear",
    authority: "stiftung ear",
    number: "",
    role: "producer",
    scopes: [{ brand: "", equipment: "" }],
    validFrom: null,
    validUntil: null,
    verification: { kind: "manual", source: "" },
    evidence: null,
  },
};

function RegistrationEditor({
  base,
  locale,
  value,
  registrations,
  media,
  onChange,
  onDismiss,
}: {
  base: string;
  locale: Locale;
  value: RegistrationDraft;
  registrations: Registration[];
  media: TechnicalSafetyView["media"];
  onChange: (value: RegistrationDraft) => void;
  onDismiss: () => void;
}) {
  const L = safetyCopy(locale);
  const [query, setQuery] = useState("");
  const raw = query.trim();
  const parties = useInventoryQuery<z.output<typeof safetyParties>>(
    raw.length >= 2
      ? `${base}/safety-parties?q=${encodeURIComponent(raw)}`
      : null,
  );
  const data = value.data;
  const verification = data.verification;
  const identityLocked = Boolean(value.registrationId);
  const selected = parties.data?.items.find((row) => row.id === data.holderId);
  const current = registrations.find(
    (row) => row.data.holderId === data.holderId,
  );
  const patch = (change: Partial<typeof data>) =>
    onChange({ ...value, data: { ...data, ...change } });
  const putScope = (
    index: number,
    patchScope: Partial<(typeof data.scopes)[number]>,
  ) =>
    patch({
      scopes: data.scopes.map((item, offset) =>
        offset === index ? { ...item, ...patchScope } : item,
      ),
    });
  return (
    <section className={styles.stack}>
      <h4>
        {identityLocked
          ? L("Registrierung revidieren", "Revise registration")
          : L("Registrierung erfassen", "Record registration")}
      </h4>
      <fieldset disabled={identityLocked} className={styles.fields}>
        <TextField
          label={L("Registrierungsinhaber suchen", "Find registered holder")}
          value={query}
          onChange={setQuery}
          type="search"
          maxLength={120}
        />
        <Choice
          label={L("Registrierungsinhaber", "Registered holder")}
          value={data.holderId}
          onChange={(holderId) => patch({ holderId })}
          empty={L("Geschäftspartner auswählen", "Choose business partner")}
        >
          {data.holderId && !selected && (
            <option value={data.holderId}>
              {current?.holderName ?? data.holderId}
            </option>
          )}
          {parties.data?.items.map((party) => (
            <option value={party.id} key={party.id}>
              {party.name}
            </option>
          ))}
        </Choice>
        {parties.error && (
          <Alert kind="error">
            {L(
              "Geschäftspartner konnten nicht geladen werden.",
              "Business partners could not be loaded.",
            )}
          </Alert>
        )}
        <TextField
          label={L(
            "Registrierungsmarkt (Ländercode)",
            "Registration market (country code)",
          )}
          value={data.market}
          onChange={(market) => patch({ market: market.toUpperCase() })}
          maxLength={2}
        />
        <Choice
          label={L("Registrierungssystem", "Registration system")}
          value={data.system}
          onChange={(system) => {
            if (system) patch({ system });
          }}
        >
          <option value="de_ear">DE · stiftung ear</option>
          <option value="other">
            {L("Anderes dokumentiertes System", "Other documented system")}
          </option>
        </Choice>
        <TextField
          label={L("Registrierungsnummer", "Registration number")}
          value={data.number}
          onChange={(number) => patch({ number })}
          maxLength={100}
        />
      </fieldset>
      <div className={styles.fields}>
        <TextField
          label={L("Zuständige Stelle", "Registration authority")}
          value={data.authority}
          onChange={(authority) => patch({ authority })}
          maxLength={140}
        />
        <Choice
          label={L("Rolle des Inhabers", "Holder role")}
          value={data.role}
          onChange={(role) => {
            if (role) patch({ role });
          }}
        >
          {roles.map((value, index) => (
            <option key={value} value={value}>
              {
                [
                  L("Hersteller", "Producer"),
                  L("Bevollmächtigter", "Authorised representative"),
                  L("Importeur", "Importer"),
                  L("Sonstige Rolle", "Other role"),
                ][index]
              }
            </option>
          ))}
        </Choice>
        <TextField
          label={L("Gültig ab", "Valid from")}
          type="date"
          value={data.validFrom ?? ""}
          onChange={(value) => patch({ validFrom: value || null })}
        />
        <TextField
          label={L("Gültig bis", "Valid until")}
          type="date"
          value={data.validUntil ?? ""}
          onChange={(value) => patch({ validUntil: value || null })}
        />
        <Choice
          label={L("Art des Nachweises", "Verification record")}
          value={verification.kind}
          onChange={(kind) => {
            if (kind === "externally_checked")
              patch({
                verification: {
                  kind,
                  source: verification.source,
                  checkedOn: "",
                  registerReference: "",
                },
              });
            else if (kind === "manual")
              patch({ verification: { kind, source: verification.source } });
          }}
        >
          <option value="manual">
            {L("Manuell dokumentiert", "Manually documented")}
          </option>
          <option value="externally_checked">
            {L(
              "Durchgeführte Registerprüfung dokumentieren",
              "Record a completed registry check",
            )}
          </option>
        </Choice>
        <TextField
          label={L("Quelle der Registrierung", "Registration source")}
          value={verification.source}
          onChange={(source) =>
            patch({ verification: { ...verification, source } })
          }
          maxLength={400}
        />
        {verification.kind === "externally_checked" && (
          <>
            <TextField
              label={L("Datum der Registerprüfung", "Date of registry check")}
              type="date"
              value={verification.checkedOn}
              onChange={(checkedOn) =>
                patch({ verification: { ...verification, checkedOn } })
              }
            />
            <TextField
              label={L(
                "Referenz der Registerprüfung",
                "Registry check reference",
              )}
              value={verification.registerReference}
              onChange={(registerReference) =>
                patch({ verification: { ...verification, registerReference } })
              }
              maxLength={400}
            />
          </>
        )}
        <TechnicalEvidence
          locale={locale}
          pdf
          value={data.evidence}
          media={media}
          onChange={(evidence) => patch({ evidence })}
        />
      </div>
      <h5>{L("Sachlicher Registrierungsumfang", "Registration scope")}</h5>
      {data.scopes.map((item, index) => (
        <div className={styles.fields} key={index}>
          <TextField
            label={L("Marke", "Brand")}
            value={item.brand}
            onChange={(brand) => putScope(index, { brand })}
            maxLength={120}
          />
          <TextField
            label={L("Geräteart", "Equipment category")}
            value={item.equipment}
            onChange={(equipment) => putScope(index, { equipment })}
            maxLength={160}
          />
          {data.scopes.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                patch({
                  scopes: data.scopes.filter((_, offset) => offset !== index),
                })
              }
            >
              {L("Umfang entfernen", "Remove coverage")}
            </Button>
          )}
        </div>
      ))}
      <div className={styles.actions}>
        <Button
          type="button"
          variant="outline"
          disabled={data.scopes.length >= 40}
          onClick={() =>
            patch({ scopes: [...data.scopes, { brand: "", equipment: "" }] })
          }
        >
          {L("Umfang ergänzen", "Add coverage")}
        </Button>
        <Button type="button" variant="ghost" onClick={onDismiss}>
          {L("Registrierungsentwurf verwerfen", "Discard registration draft")}
        </Button>
      </div>
    </section>
  );
}

export function TechnicalRegistrations({
  base,
  locale,
  write,
  value,
  data,
  registrationDraft,
  onChange,
  onDraft,
  onDismiss,
  onSearch,
}: {
  base: string;
  locale: Locale;
  write: boolean;
  value: WeeeData;
  data: TechnicalSafetyView;
  registrationDraft: RegistrationDraft | undefined;
  onChange: (value: WeeeData) => void;
  onDraft: (value: RegistrationDraft) => void;
  onDismiss: () => void;
  onSearch: (q: string) => void;
}) {
  const L = safetyCopy(locale);
  const [query, setQuery] = useState("");
  return (
    <div className={styles.stack}>
      <fieldset className={styles.fieldset} disabled={!write}>
        <TechnicalApplicability
          locale={locale}
          value={value}
          onChange={(next) => onChange({ ...value, ...next })}
        />
      </fieldset>
      <h4>
        {L(
          "Konkrete Zuordnungen dieses Artikels",
          "Assignments for this article",
        )}
      </h4>
      {value.links.length ? (
        <ul className={styles.records}>
          {value.links.map((link, index) => (
            <li key={index} className={styles.actions}>
              <span>
                {link.market} · {link.brand} · {link.equipment} ·{" "}
                {data.registrations.find(
                  (row) => row.id === link.registrationId,
                )?.data.number ?? link.registrationId}
              </span>
              {write && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    onChange({
                      ...value,
                      links: value.links.filter(
                        (_, offset) => offset !== index,
                      ),
                    })
                  }
                >
                  {L("Zuordnung entfernen", "Remove assignment")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>{L("Keine Registrierung verknüpft.", "No registration linked.")}</p>
      )}
      <h4>{L("Registrierungsverzeichnis", "Registration directory")}</h4>
      <form
        className={styles.actions}
        onSubmit={(event) => {
          event.preventDefault();
          onSearch(query.trim());
        }}
      >
        <TextField
          label={L("Nummer oder Inhaber suchen", "Find number or holder")}
          value={query}
          onChange={setQuery}
          maxLength={120}
          type="search"
        />
        <Button type="submit" variant="outline">
          {L("Suchen", "Search")}
        </Button>
      </form>
      {write && !registrationDraft && (
        <Button
          type="button"
          variant="outline"
          onClick={() => onDraft(newWeeeRegistration)}
        >
          {L("Registrierung erfassen", "Record registration")}
        </Button>
      )}
      {write && registrationDraft && (
        <RegistrationEditor
          base={base}
          locale={locale}
          value={registrationDraft}
          registrations={data.registrations}
          media={data.media}
          onChange={onDraft}
          onDismiss={onDismiss}
        />
      )}
      {!data.registrations.length && (
        <p>
          {L(
            "Keine Registrierungen in dieser Auswahl.",
            "No registrations in this selection.",
          )}
        </p>
      )}
      <ul className={styles.records}>
        {data.registrations.map((row) => (
          <li key={row.id} className={styles.stack}>
            <span>
              <strong>{row.data.number}</strong> · {row.holderName} ·{" "}
              {row.data.market} · {row.data.authority} ·{" "}
              {L("Revision", "Revision")} {row.revision}
            </span>
            <span>
              {row.data.verification.kind === "manual"
                ? L("Manuell dokumentiert", "Manually documented")
                : `${L("Registerprüfung dokumentiert", "Registry check recorded")} · ${row.data.verification.checkedOn} · ${row.data.verification.registerReference}`}
            </span>
            <span>{row.data.verification.source}</span>
            {(row.data.validFrom || row.data.validUntil) && (
              <span>
                {row.data.validFrom} – {row.data.validUntil}
              </span>
            )}
            {row.data.scopes.map((item) => {
              const assigned = value.links.some(
                (link) =>
                  link.registrationId === row.id &&
                  link.brand === item.brand &&
                  link.equipment === item.equipment,
              );
              return (
                <div
                  key={JSON.stringify([item.brand, item.equipment])}
                  className={styles.actions}
                >
                  <span>
                    {item.brand} · {item.equipment}
                  </span>
                  {write && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={assigned || value.links.length >= 40}
                      onClick={() =>
                        onChange({
                          ...value,
                          links: [
                            ...value.links,
                            {
                              ...item,
                              registrationId: row.id,
                              market: row.data.market,
                              holderId: row.data.holderId,
                              role: row.data.role,
                            },
                          ],
                        })
                      }
                    >
                      {assigned
                        ? L("Zugeordnet", "Assigned")
                        : L(
                            "Diesem Artikel zuordnen",
                            "Assign to this article",
                          )}
                    </Button>
                  )}
                </div>
              );
            })}
            {write && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={Boolean(registrationDraft)}
                onClick={() =>
                  onDraft({
                    registrationId: row.id,
                    registrationRevision: row.revision,
                    data: row.data,
                  })
                }
              >
                {L("Registrierung revidieren", "Revise registration")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
