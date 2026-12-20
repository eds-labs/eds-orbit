"use client";

import { useRef, useState, type FormEvent } from "react";
import { Alert, Button, Input, Loading } from "@/components/ui/primitives";
import { ApiError, post, useResource } from "@/lib/api";
import type {
  LocalizePackaging,
  PackagingCatalogView,
} from "./packaging-catalog";
import type { TrackingPage } from "@/lib/inventory-tracking";
import type { ShipmentPackagingDetails } from "../../../../../packages/schemas/src/logistics-packaging.ts";

export function ShipmentPackaging({
  path,
  catalogPath,
  projectId,
  write,
  owner,
  L,
}: {
  path: string;
  catalogPath: string;
  projectId: string;
  write: boolean;
  owner: boolean;
  L: LocalizePackaging;
}) {
  const [open, setOpen] = useState(false);
  const review = useResource<ShipmentPackagingDetails>(open ? path : null);
  const catalog = useResource<PackagingCatalogView>(open ? catalogPath : null);
  const requests = useRef(new Map<string, string>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [position, setPosition] = useState("");
  const [traceCursor, setTraceCursor] = useState<string>();
  const context = review.data;
  const selection = context?.selection;
  const snapshot = selection?.snapshot.packaging;
  const parcel = selection?.snapshot.parcel;
  const canEdit = write && context?.canChange;
  const active = catalog.data?.items.filter(({ active }) => active) ?? [];
  const recommended = active.find(
    ({ id }) => id === context?.recommendation.packagingId,
  );
  const trackedPositions = context?.materialPositions ?? [];
  const selectedPosition = trackedPositions.find(
    ({ itemId }) => itemId === position,
  );

  const materialPath =
    open && canEdit && snapshot?.trackMaterial && snapshot.materialArticleId
      ? `/projects/${encodeURIComponent(projectId)}/inventory/articles/${encodeURIComponent(snapshot.materialArticleId)}`
      : null;
  const traces = useResource<TrackingPage>(
    materialPath && selectedPosition?.traceRequired
      ? `${materialPath}/tracking${traceCursor ? `?traceCursor=${encodeURIComponent(traceCursor)}` : ""}`
      : null,
  );
  const usableTraces =
    traces.data?.items.filter(
      (entry) =>
        entry.itemId === position &&
        !entry.expired &&
        entry.onHand > entry.reserved,
    ) ?? [];

  async function act(command: string, payload: Record<string, unknown>) {
    if (busy) return;
    const fingerprint = JSON.stringify([command, payload]);
    let requestKey = requests.current.get(fingerprint);
    if (!requestKey) {
      requestKey = crypto.randomUUID();
      requests.current.set(fingerprint, requestKey);
    }
    setBusy(true);
    setError("");
    try {
      await post(path + command, { ...payload, requestKey });
      review.refresh();
    } catch (reason) {
      setError(
        reason instanceof ApiError && reason.status === 409
          ? L(
              "Der aktuelle Sendungs- oder Bestandszustand erlaubt diese Aktion nicht. Lade die Verpackungsdaten erneut und prüfe Auswahl und Bestand.",
              "The current shipment or inventory state prevents this action. Reload the packaging details and check selection and stock.",
            )
          : L(
              "Verpackungsaktion konnte nicht gespeichert werden.",
              "Could not save this packaging action.",
            ),
      );
    } finally {
      setBusy(false);
    }
  }

  function select(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const packaging = active.find(({ id }) => id === form.get("packagingId"));
    if (packaging)
      void act("", {
        packagingId: packaging.id,
        version: packaging.version,
        manualReviewConfirmed: form.has("manualReviewConfirmed"),
      });
  }

  return (
    <details
      className="work-stack"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {L(
          "Verpackung und Materialverbrauch",
          "Packaging and material consumption",
        )}
      </summary>
      {open && (review.loading || catalog.loading) && <Loading />}
      {(review.error || catalog.error) && (
        <Alert kind="error">
          {L(
            "Verpackungsdaten nicht verfügbar.",
            "Packaging details are unavailable.",
          )}
        </Alert>
      )}
      {context && (
        <>
          {selection && snapshot && (
            <div className="work-stack">
              <p>
                {snapshot.code} · {snapshot.name}
              </p>
              <p>
                {L("Verpackungs-Außenmaße", "Packaging outer dimensions")}:{" "}
                {snapshot.outerLengthMm} × {snapshot.outerWidthMm} ×{" "}
                {snapshot.outerHeightMm} mm · {L("Tara", "Tare")}{" "}
                {snapshot.tareGrams} g
              </p>
              {parcel && (
                <p>
                  {L(
                    "Erfasste Paketmaße und -gewicht",
                    "Recorded parcel dimensions and weight",
                  )}
                  : {parcel.lengthMm} × {parcel.widthMm} × {parcel.heightMm} mm
                  · {parcel.weightGrams} g
                </p>
              )}
              {owner && snapshot.costAmount != null && (
                <p>
                  {L("Verpackungskosten", "Packaging cost")}:{" "}
                  {snapshot.costAmount} {snapshot.costCurrency}
                </p>
              )}
              {selection.confirmedAt && (
                <p>{L("Verpackung bestätigt", "Packaging confirmed")}</p>
              )}
              {selection.consumptionMovementId && (
                <p>{L("Verbrauch gebucht", "Consumption posted")}</p>
              )}
              {selection.returnedAt && (
                <p>
                  {L("Materialrückführung gebucht", "Material return posted")}
                </p>
              )}
            </div>
          )}
          {canEdit && !selection && (
            <>
              <p>
                {recommended
                  ? `${L("Empfehlung", "Recommendation")}: ${recommended.code} · ${recommended.name}`
                  : L(
                      "Manuelle Verpackungsprüfung erforderlich.",
                      "Manual packaging review required.",
                    )}
              </p>
              {context.recommendation.reason ===
                "PACKAGING_CONTENTS_UNKNOWN" && (
                <p>
                  {L(
                    "Maße, Gewicht oder Zusammenstellung reichen für eine Empfehlung nicht aus.",
                    "Dimensions, weight, or contents are insufficient for a recommendation.",
                  )}
                </p>
              )}
              {context.recommendation.reason === "PACKAGING_NO_MATCH" && (
                <p>
                  {L(
                    "Keine geeignete verfügbare Verpackung gefunden.",
                    "No suitable available packaging was found.",
                  )}
                </p>
              )}
              {active.length > 0 && (
                <form className="work-stack" onSubmit={select}>
                  <fieldset disabled={busy} className="work-stack">
                    <label>
                      {L("Verpackung wählen", "Select packaging")}
                      <select
                        className="input"
                        name="packagingId"
                        required
                        defaultValue={recommended?.id ?? ""}
                      >
                        <option value="">
                          {L("Verpackung auswählen", "Choose packaging")}
                        </option>
                        {active.map(({ id, code, name }) => (
                          <option key={id} value={id}>
                            {code} · {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <input type="checkbox" name="manualReviewConfirmed" />{" "}
                      {L(
                        "Bei manueller Auswahl habe ich Passform und Zuladung geprüft.",
                        "For a manual selection, I checked fit and payload.",
                      )}
                    </label>
                    <Button type="submit">
                      {L("Verpackung zuordnen", "Assign packaging")}
                    </Button>
                  </fieldset>
                </form>
              )}
            </>
          )}
          {canEdit && selection && snapshot && !selection.confirmedAt && (
            <form
              className="work-stack"
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                const trace = data.get("traceId")?.toString().trim();
                void act("/confirm", {
                  confirmed: true,
                  ...(snapshot.trackMaterial
                    ? { materialItemId: position }
                    : {}),
                  ...(trace ? { traceId: trace } : {}),
                });
              }}
            >
              <fieldset disabled={busy} className="work-stack">
                {snapshot.trackMaterial && (
                  <>
                    {trackedPositions.length === 0 && (
                      <p>
                        {L(
                          "Keine verfügbare Materialposition.",
                          "No material stock position is available.",
                        )}
                      </p>
                    )}
                    <label>
                      {L("Materialposition", "Material stock position")}
                      <select
                        className="input"
                        required
                        value={position}
                        onChange={(event) => {
                          setPosition(event.currentTarget.value);
                          setTraceCursor(undefined);
                        }}
                      >
                        <option value="">
                          {L("Position wählen", "Select stock position")}
                        </option>
                        {trackedPositions.map(
                          ({
                            itemId,
                            available,
                            locationCode,
                            warehouseCode,
                          }) => (
                            <option key={itemId} value={itemId}>
                              {[warehouseCode, locationCode]
                                .filter(Boolean)
                                .join(" / ") || itemId}{" "}
                              · {available}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    {selectedPosition?.traceRequired && (
                      <div className="work-stack">
                        <label>
                          {L("Charge oder Serie", "Lot or serial")}
                          <select
                            className="input"
                            name="traceId"
                            required
                            key={`${position}:${traceCursor ?? ""}`}
                          >
                            <option value="">
                              {L(
                                "Charge oder Serie wählen",
                                "Select lot or serial",
                              )}
                            </option>
                            {usableTraces.map(
                              ({ id, lotCode, serial, expiresOn }) => (
                                <option key={id} value={id}>
                                  {[lotCode, serial, expiresOn]
                                    .filter(Boolean)
                                    .join(" · ") || id}
                                </option>
                              ),
                            )}
                          </select>
                        </label>
                        {traces.loading && <Loading />}
                        {traces.error && (
                          <Alert kind="error">
                            {L(
                              "Chargen und Serien konnten nicht geladen werden.",
                              "Could not load lots and serials.",
                            )}
                          </Alert>
                        )}
                        {traces.data?.nextTraceCursor && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              setTraceCursor(
                                traces.data?.nextTraceCursor ?? undefined,
                              )
                            }
                          >
                            {L(
                              "Weitere Chargen und Serien",
                              "More lots and serials",
                            )}
                          </Button>
                        )}
                        {traceCursor && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setTraceCursor(undefined)}
                          >
                            {L("Erste Seite", "First page")}
                          </Button>
                        )}
                      </div>
                    )}
                  </>
                )}
                <label>
                  <input type="checkbox" required />{" "}
                  {L(
                    "Ich bestätige den physischen Versand mit dieser Verpackung.",
                    "I confirm physical dispatch with this packaging.",
                  )}
                </label>
                <Button type="submit">
                  {L(
                    "Verpackungsverbrauch bestätigen",
                    "Confirm packaging consumption",
                  )}
                </Button>
              </fieldset>
            </form>
          )}
          {owner &&
            context.canUndo &&
            selection?.consumptionMovementId &&
            !selection.returnedAt && (
              <form
                className="work-stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  const reason = new FormData(event.currentTarget)
                    .get("reason")
                    ?.toString()
                    .trim();
                  if (reason)
                    void act("/undo", { physicallyReturned: true, reason });
                }}
              >
                <fieldset disabled={busy} className="work-stack">
                  <label>
                    <input type="checkbox" required />{" "}
                    {L(
                      "Die Sendung wurde storniert und das Material liegt wieder am Lagerplatz.",
                      "The shipment was cancelled and the material is back at its stock position.",
                    )}
                  </label>
                  <label>
                    {L("Grund", "Reason")}{" "}
                    <Input name="reason" required maxLength={250} />
                  </label>
                  <Button type="submit">
                    {L("Rückführung buchen", "Post material return")}
                  </Button>
                </fieldset>
              </form>
            )}
          {error && (
            <Alert kind="error">
              {error}{" "}
              <Button type="button" variant="outline" onClick={review.refresh}>
                {L("Verpackungsdaten neu laden", "Reload packaging details")}
              </Button>
            </Alert>
          )}
        </>
      )}
    </details>
  );
}
