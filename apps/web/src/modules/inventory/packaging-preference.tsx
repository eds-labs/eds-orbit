"use client";

import { useState, type FormEvent } from "react";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { patch, useResource } from "@/lib/api";
import type { Packaging } from "../../../../../packages/schemas/src/logistics-packaging.ts";

type Preferences = { items: { unitCode: string; packagingId: string }[] };

export function PackagingPreference({
  path,
  articleId,
  units,
  write,
  L,
}: {
  path: string;
  articleId: string;
  units: string[];
  write: boolean;
  L: (de: string, en: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const preferencePath = `${path}/preferences/${encodeURIComponent(articleId)}`;
  const preferences = useResource<Preferences>(open ? preferencePath : null);
  const catalog = useResource<{ items: Packaging[] }>(open ? path : null);
  const [unit, setUnit] = useState(units[0] ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const current = preferences.data?.items.find(
    ({ unitCode }) => unitCode === unit,
  );
  const active = catalog.data?.items.filter(({ active }) => active) ?? [];
  const legacy =
    current && !active.some(({ id }) => id === current.packagingId)
      ? catalog.data?.items.find(({ id }) => id === current.packagingId)
      : undefined;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const packagingId =
      new FormData(event.currentTarget).get("packagingId")?.toString() || null;
    setError(false);
    setBusy(true);
    try {
      await patch(preferencePath, { unitCode: unit, packagingId });
      preferences.refresh();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details
      className="work-stack"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{L("Bevorzugte Verpackung", "Preferred packaging")}</summary>
      {open && (preferences.loading || catalog.loading) && <Loading />}
      {(preferences.error || catalog.error) && (
        <Alert kind="error">
          {L(
            "Verpackungszuordnung konnte nicht geladen werden.",
            "Could not load packaging preferences.",
          )}
        </Alert>
      )}
      {preferences.data && catalog.data && (
        <>
          {preferences.data.items.length === 0 && (
            <p>{L("Keine Verpackung bevorzugt.", "No preferred packaging.")}</p>
          )}
          <ul>
            {preferences.data.items.map((row) => {
              const item = catalog.data?.items.find(
                ({ id }) => id === row.packagingId,
              );
              return (
                <li key={row.unitCode}>
                  {row.unitCode} ·{" "}
                  {item
                    ? `${item.code} · ${item.name}${item.active ? "" : L(" · Inaktiv", " · Inactive")}`
                    : L("Nicht verfügbar", "Unavailable")}
                </li>
              );
            })}
          </ul>
          {write && units.length > 0 && (
            <form className="work-stack" onSubmit={(event) => void save(event)}>
              <fieldset disabled={busy} className="work-stack">
                <label>
                  {L("Artikeleinheit", "Article unit")}{" "}
                  <select
                    className="input"
                    value={unit}
                    onChange={(event) => setUnit(event.currentTarget.value)}
                  >
                    {units.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {L("Verpackung", "Packaging")}{" "}
                  <select
                    className="input"
                    key={`${unit}:${current?.packagingId ?? ""}`}
                    name="packagingId"
                    defaultValue={current?.packagingId ?? ""}
                  >
                    <option value="">
                      {L(
                        "Keine bevorzugte Verpackung",
                        "No preferred packaging",
                      )}
                    </option>
                    {legacy && (
                      <option value={legacy.id} disabled>
                        {legacy.name} {L("(inaktiv)", "(inactive)")}
                      </option>
                    )}
                    {active.map(({ id, code, name }) => (
                      <option key={id} value={id}>
                        {code} · {name}
                      </option>
                    ))}
                  </select>
                </label>
                <Button type="submit">
                  {L(
                    "Verpackungszuordnung speichern",
                    "Save packaging preference",
                  )}
                </Button>
              </fieldset>
            </form>
          )}
          {error && (
            <Alert kind="error">
              {L(
                "Verpackungszuordnung konnte nicht gespeichert werden. Prüfe Einheit und Verpackung.",
                "Could not save the packaging preference. Check the unit and packaging.",
              )}
            </Alert>
          )}
        </>
      )}
    </details>
  );
}
