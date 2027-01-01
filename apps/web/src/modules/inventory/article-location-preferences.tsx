"use client";

import { useState, type FormEvent } from "react";
import { Alert, Button, Modal } from "@/components/ui/primitives";
import { useMutation } from "@/lib/api";
import type { ArticleDetail } from "./api";
import {
  locationLabel,
  saveArticleDefault,
  saveArticlePickRank,
  type WarehouseCatalog,
} from "./warehouse-api";
import { warehouseError } from "./warehouse-editor";

type Preferences = Pick<
  ArticleDetail,
  | "defaultLocationId"
  | "effectiveDefaultLocationId"
  | "stockLocationPreferences"
>;

type Localize = (de: string, en: string) => string;

export function ArticleLocationPreferences({
  article,
  base,
  catalog,
  write,
  L,
  onChanged,
}: {
  article: ArticleDetail;
  base: string;
  catalog: WarehouseCatalog;
  write: boolean;
  L: Localize;
  onChanged: (detail: ArticleDetail) => void;
}) {
  const [dialog, setDialog] = useState<"default" | "rank">();
  const [rankLocation, setRankLocation] = useState("");
  const mutation = useMutation();
  const activeLocations = catalog.locations.filter(
    (location) =>
      location.active &&
      catalog.warehouses.some(
        ({ id, active }) => id === location.warehouseId && active,
      ),
  );
  const defaultLocation = catalog.locations.find(
    ({ id }) =>
      id === (article.effectiveDefaultLocationId ?? article.defaultLocationId),
  );

  function close() {
    setDialog(undefined);
    setRankLocation("");
    mutation.clear();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const locationId = String(fields.get("locationId") ?? "");
    const rank = String(fields.get("pickRank") ?? "");
    const result = await mutation.run(async () => {
      try {
        return dialog === "default"
          ? await saveArticleDefault<Preferences>(
              base,
              article.id,
              locationId || null,
            )
          : await saveArticlePickRank<Preferences>(
              base,
              article.id,
              locationId,
              rank ? Number(rank) : null,
            );
      } catch (error) {
        throw new Error(warehouseError(error, L));
      }
    });
    if (result) {
      onChanged({ ...article, ...result });
      close();
    }
  }

  const preferences = article.stockLocationPreferences ?? [];
  const existingRank = preferences.find(
    ({ locationId }) => locationId === rankLocation,
  )?.pickRank;
  return (
    <>
      <p>
        {L("Standardlagerplatz", "Default location")}:{" "}
        {defaultLocation ? locationLabel(defaultLocation, catalog) : "—"}
      </p>
      {preferences.length > 0 && (
        <dl>
          <dt>
            {L("Bevorzugte Entnahmeplätze", "Preferred picking locations")}
          </dt>
          {[...preferences]
            .sort((a, b) => a.pickRank - b.pickRank)
            .map(({ locationId, pickRank }) => {
              const location = catalog.locations.find(
                ({ id }) => id === locationId,
              );
              return location ? (
                <dd key={locationId}>
                  {pickRank}. {locationLabel(location, catalog)}
                </dd>
              ) : null;
            })}
        </dl>
      )}
      {write && (
        <div className="flex flex-wrap gap-[var(--ods-space-8)]">
          <Button
            type="button"
            variant="outline"
            onClick={() => setDialog("default")}
          >
            {L("Artikelstandard ändern", "Change article default")}
          </Button>
          {(activeLocations.length > 0 || preferences.length > 0) && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialog("rank")}
            >
              {L("Entnahmerang ändern", "Change pick rank")}
            </Button>
          )}
        </div>
      )}
      {dialog && (
        <Modal
          title={
            dialog === "default"
              ? L("Artikelstandard ändern", "Change article default")
              : L("Entnahmerang ändern", "Change pick rank")
          }
          onClose={() => {
            if (!mutation.pending) close();
          }}
        >
          <form className="grid gap-[var(--ods-space-12)]" onSubmit={(event) => void submit(event)}>
            <label className="field-label">
              {L("Lagerplatz", "Warehouse location")}
              {dialog === "default" ? (
                <select
                  className="input"
                  name="locationId"
                  defaultValue={article.defaultLocationId ?? ""}
                  disabled={mutation.pending}
                >
                  <option value="">
                    {L(
                      "Standard des Projekts verwenden",
                      "Use project default",
                    )}
                  </option>
                  {article.defaultLocationId &&
                    !activeLocations.some(
                      ({ id }) => id === article.defaultLocationId,
                    ) && (
                      <option value={article.defaultLocationId} disabled>
                        {L(
                          "Bisheriger Platz nicht verfügbar",
                          "Previous location unavailable",
                        )}
                      </option>
                    )}
                  {activeLocations.map((location) => (
                    <option value={location.id} key={location.id}>
                      {locationLabel(location, catalog)}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  className="input"
                  name="locationId"
                  required
                  value={rankLocation}
                  onChange={(event) =>
                    setRankLocation(event.currentTarget.value)
                  }
                  disabled={mutation.pending}
                >
                  <option value="">
                    {L("Lagerplatz auswählen", "Choose a location")}
                  </option>
                  {catalog.locations
                    .filter(
                      (location) =>
                        activeLocations.includes(location) ||
                        preferences.some(
                          ({ locationId }) => locationId === location.id,
                        ),
                    )
                    .map((location) => (
                      <option value={location.id} key={location.id}>
                        {locationLabel(location, catalog)}
                      </option>
                    ))}
                </select>
              )}
            </label>
            {dialog === "rank" && (
              <label className="field-label">
                {L("Entnahmerang", "Pick rank")}
                <input
                  className="input"
                  key={rankLocation}
                  name="pickRank"
                  type="number"
                  step={1}
                  min={1}
                  max={1000000}
                  defaultValue={existingRank}
                  disabled={mutation.pending}
                />
                <span className="field-hint">
                  {L(
                    "Ein leerer Rang entfernt die Präferenz.",
                    "Leave the rank blank to clear this preference.",
                  )}
                </span>
              </label>
            )}
            {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
            <Button type="submit" disabled={mutation.pending}>
              {L("Speichern", "Save")}
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}
