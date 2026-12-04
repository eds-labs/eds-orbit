"use client";

import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { patch, post, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  PartnerLegacyPreview,
  PartnerLegacyResult,
  PartnerNumberingSettings,
} from "../../../../../packages/schemas/src/partner-numbering";

type Copy = (de: string, en: string) => string;

function pastedNumbers(source: string): PartnerLegacyPreview | undefined {
  const lines = source.trim().split(/\r?\n/u);
  if (lines.length > 100) return undefined;
  const entries = [];
  for (const line of lines) {
    const [current, legacyNumber, extra] = line
      .split(";")
      .map((part) => part.trim());
    const profileNumber = Number(current);
    if (
      !/^[1-9]\d{0,9}$/u.test(current ?? "") ||
      profileNumber > 2_147_483_647 ||
      !/^[A-Z0-9][A-Z0-9_./ -]{0,79}$/u.test(
        legacyNumber?.toUpperCase() ?? "",
      ) ||
      extra !== undefined
    )
      return undefined;
    entries.push({ profileNumber, legacyNumber: legacyNumber! });
  }
  return { entries };
}

function NumberFormat({
  path,
  settings,
  L,
  refresh,
}: {
  path: string;
  settings: PartnerNumberingSettings;
  L: Copy;
  refresh: () => void;
}) {
  const [prefix, setPrefix] = useState(settings.prefix);
  const [width, setWidth] = useState(String(settings.width));
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setFailed(false);
    try {
      await patch<PartnerNumberingSettings>(path, {
        prefix,
        width: Number(width),
        version: settings.version,
      });
      refresh();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="grid gap-3" onSubmit={(event) => void save(event)}>
      <h3>{L("Format für neue Nummern", "Format for new numbers")}</h3>
      <label className="grid gap-1">
        {L("Präfix", "Prefix")}
        <Input
          autoComplete="off"
          maxLength={12}
          pattern="[A-Za-z][A-Za-z0-9]*"
          value={prefix}
          onChange={(event) => setPrefix(event.target.value)}
        />
      </label>
      <label className="grid gap-1">
        {L("Mindeststellen", "Minimum digits")}
        <Input
          type="number"
          min={1}
          max={12}
          required
          value={width}
          onChange={(event) => setWidth(event.target.value)}
        />
      </label>
      {failed && (
        <Alert kind="error">
          {L(
            "Das Format konnte nicht gespeichert werden. Prüfe die Eingabe oder lade den aktuellen Stand.",
            "Could not save the format. Check your input or reload the current settings.",
          )}{" "}
          <Button type="button" variant="outline" onClick={refresh}>
            {L("Neu laden", "Reload")}
          </Button>
        </Alert>
      )}
      <Button type="submit" disabled={pending}>
        {L("Format speichern", "Save format")}
      </Button>
    </form>
  );
}

function ImportLegacyNumbers({
  path,
  L,
  onApplied,
}: {
  path: string;
  L: Copy;
  onApplied: () => void;
}) {
  const [source, setSource] = useState("");
  const [result, setResult] = useState<PartnerLegacyResult>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const labels = {
    ready: L("Bereit", "Ready"),
    applied: L("Übernommen", "Imported"),
    unchanged: L("Bereits zugeordnet", "Already assigned"),
    missing: L("Nummer nicht gefunden", "Number not found"),
    duplicate_profile: L("Profil mehrfach enthalten", "Duplicate profile"),
    duplicate_number: L(
      "Altnummer mehrfach vergeben",
      "Duplicate legacy number",
    ),
    assigned: L(
      "Andere Altnummer bereits vorhanden",
      "Different legacy number already assigned",
    ),
    version_conflict: L("Profil wurde geändert", "Profile changed"),
  };

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = pastedNumbers(source);
    if (!input) {
      setMessage(
        L(
          "Verwende je Zeile eine gültige laufende Nummer, ein Semikolon und die Altnummer. Höchstens 100 Zeilen.",
          "Enter a valid sequence number, a semicolon and the legacy number on each line. Up to 100 lines.",
        ),
      );
      return;
    }
    setPending(true);
    setMessage("");
    setConfirmed(false);
    try {
      setResult(
        await post<PartnerLegacyResult>(path + "/legacy-preview", input),
      );
    } catch {
      setResult(undefined);
      setMessage(
        L(
          "Die Vorschau konnte nicht geladen werden.",
          "Could not load the preview.",
        ),
      );
    } finally {
      setPending(false);
    }
  }

  async function apply() {
    if (!confirmed || !result) return;
    setPending(true);
    setMessage("");
    try {
      const updated = await post<PartnerLegacyResult>(path + "/legacy-apply", {
        confirmed,
        entries: result.rows.map(
          ({ profileNumber, profileId, version, legacyNumber }) => ({
            profileNumber,
            profileId,
            version,
            legacyNumber,
          }),
        ),
      });
      setResult(updated);
      if (updated.rows.some(({ status }) => status === "applied")) onApplied();
      else if (updated.rows.some(({ status }) => status !== "unchanged"))
        setMessage(
          L(
            "Die Zuordnung ist unverändert. Prüfe die Konflikte und öffne die Vorschau erneut.",
            "Assignments remain unchanged. Review the conflicts and preview the assignment again.",
          ),
        );
    } catch {
      setMessage(
        L(
          "Die Übernahme konnte nicht bestätigt werden. Prüfe die Zuordnung erneut.",
          "Could not confirm the import. Preview the assignment again.",
        ),
      );
    } finally {
      setPending(false);
      setConfirmed(false);
    }
  }

  const applicable =
    result?.rows.some(({ status }) => status === "ready") &&
    result.rows.every(
      ({ status }) => status === "ready" || status === "unchanged",
    );

  return (
    <section className="grid gap-4">
      <form className="grid gap-3" onSubmit={(event) => void preview(event)}>
        <h3>{L("Altnummern zuordnen", "Assign legacy numbers")}</h3>
        <label className="grid gap-1">
          {L(
            "Laufende Nummer und Altnummer",
            "Sequence number and legacy number",
          )}
          <Textarea
            required
            rows={4}
            maxLength={9_300}
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              setResult(undefined);
              setConfirmed(false);
            }}
            placeholder="42;ALT-1042"
          />
        </label>
        <Button type="submit" disabled={pending} variant="outline">
          {L("Vorschau prüfen", "Preview assignment")}
        </Button>
      </form>
      {message && <Alert kind="error">{message}</Alert>}
      {result && (
        <ul aria-label={L("Zuordnungsvorschau", "Assignment preview")}>
          {result.rows.map((row, index) => (
            <li className="wrap-anywhere" key={index}>
              {row.displayNumber ?? row.profileNumber} → {row.legacyNumber} ·{" "}
              {labels[row.status]}
            </li>
          ))}
        </ul>
      )}
      {applicable && (
        <>
          <label>
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />{" "}
            {L(
              "Ich bestätige die angezeigte Zuordnung.",
              "I confirm the assignment shown.",
            )}
          </label>
          <Button
            type="button"
            disabled={!confirmed || pending}
            onClick={() => void apply()}
          >
            {L("Altnummern übernehmen", "Import legacy numbers")}
          </Button>
        </>
      )}
    </section>
  );
}

export function PartnerNumberingDialog({
  path,
  title,
  locale,
  onClose,
  onApplied,
}: {
  path: string;
  title: string;
  locale: Locale;
  onClose: () => void;
  onApplied: () => void;
}) {
  const settings = useResource<PartnerNumberingSettings>(path);
  const L: Copy = (de, en) => (locale === "de" ? de : en);
  return (
    <Modal title={title} onClose={onClose}>
      {settings.loading && (
        <Loading
          label={L("Nummernkreis wird geladen", "Loading numbering settings")}
        />
      )}
      {settings.error && (
        <Alert kind="error">
          {L(
            "Nummernkreis konnte nicht geladen werden.",
            "Could not load numbering settings.",
          )}
        </Alert>
      )}
      {settings.data && (
        <div className="grid gap-4">
          <NumberFormat
            key={settings.data.version}
            path={path}
            settings={settings.data}
            L={L}
            refresh={settings.refresh}
          />
          <ImportLegacyNumbers path={path} L={L} onApplied={onApplied} />
        </div>
      )}
    </Modal>
  );
}
