"use client";
import { Alert, Input, Loading } from "@/components/ui/primitives";
import Link from "next/link";
import { useState } from "react";
import { useResource } from "@/lib/api";
import { formText as t, formNumber as n } from "@/platform/ui/action-form";
import type { output } from "zod";
import type { saleTransportContext } from "../../../../../packages/schemas/src/customer-shipping";
import type { ProductOperationAssessment } from "../../../../../packages/schemas/src/inventory-regulatory";
import type { Destination } from "./offer-draft";
import type { Localize } from "./offer-suggestions";

const kinds = ["delivery", "pickup", "service"] as const;
export function destinationFromForm(form: FormData) {
  const country = t(form, "destinationCountry").trim().toUpperCase();
  const kind = t(form, "destinationKind").trim();
  if (!country && !kind) return undefined;
  return { kind, country };
}
export type DestinationDraft = {
  kind: Destination["kind"] | "";
  country: string;
};

export function DestinationFields({
  L,
  initial,
  required,
  title,
  value,
  onChange,
}: {
  L: Localize;
  initial?: Destination | null;
  required?: boolean;
  title?: string;
  value?: DestinationDraft;
  onChange?: (destination: DestinationDraft) => void;
}) {
  const descriptions = {
    delivery: L("Versand / Lieferung", "Shipping / delivery"),
    pickup: L("Abholung", "Collection"),
    service: L("Leistungsort", "Place of service"),
  };
  return (
    <fieldset className="work-stack">
      <legend>{title ?? L("Erfüllungsort", "Fulfilment destination")}</legend>
      <label>
        {L("Erfüllungsart", "Fulfilment method")}
        <select
          className="input"
          name="destinationKind"
          value={value?.kind}
          defaultValue={value ? undefined : (initial?.kind ?? "")}
          onChange={
            value && onChange
              ? (event) => {
                  const kind =
                    kinds.find(
                      (candidate) => candidate === event.currentTarget.value,
                    ) ?? "";
                  onChange({ ...value, kind });
                }
              : undefined
          }
          required={required}
        >
          <option value="">{L("Noch offen", "Not yet specified")}</option>
          {kinds.map((kind) => (
            <option key={kind} value={kind}>
              {descriptions[kind]}
            </option>
          ))}
        </select>
      </label>
      <label>
        {L("Bestimmungsland (ISO-Code)", "Destination country (ISO code)")}
        <Input
          name="destinationCountry"
          value={value?.country}
          defaultValue={value ? undefined : initial?.country}
          onChange={
            value && onChange
              ? (event) =>
                  onChange({ ...value, country: event.currentTarget.value })
              : undefined
          }
          minLength={2}
          maxLength={2}
          required={required}
        />
      </label>
    </fieldset>
  );
}

export function saleTransportFromForm(form: FormData) {
  const mode = t(form, "transitMode");
  if (
    ![
      "transitMode",
      "transitCarrier",
      "transitService",
      "transitPackaging",
      "transitCondition",
      "transitWeight",
      "transitLength",
      "transitWidth",
      "transitHeight",
    ].some((key) => t(form, key).trim())
  )
    return undefined;
  return {
    mode,
    carrier: t(form, "transitCarrier"),
    service: t(form, "transitService"),
    packaging: t(form, "transitPackaging"),
    condition: t(form, "transitCondition"),
    weightGrams: n(form, "transitWeight"),
    lengthMm: n(form, "transitLength"),
    widthMm: n(form, "transitWidth"),
    heightMm: n(form, "transitHeight"),
  };
}

export function SaleTransportFields({
  L,
  initial,
}: {
  L: Localize;
  initial?: output<typeof saleTransportContext>;
}) {
  return (
    <details open={initial ? true : undefined}>
      <summary>
        {L("Tatsächliche Transportangaben", "Actual transport details")}
      </summary>
      <div className="work-stack">
        <label>
          {L("Verkehrsträger", "Transport mode")}
          <select
            className="input"
            name="transitMode"
            defaultValue={initial?.mode ?? ""}
          >
            <option value="">{L("Noch offen", "Not yet specified")}</option>
            <option value="road">{L("Straße", "Road")}</option>
            <option value="rail">{L("Schiene", "Rail")}</option>
            <option value="air">{L("Luft", "Air")}</option>
            <option value="sea">{L("See", "Sea")}</option>
            <option value="inland_waterway">
              {L("Binnenwasserstraße", "Inland waterways")}
            </option>
          </select>
        </label>
        <label>
          {L("Versanddienstleister (Kennung)", "Carrier (identifier)")}
          <Input name="transitCarrier" defaultValue={initial?.carrier} />
        </label>
        <label>
          {L("Versandservice", "Carrier service")}
          <Input name="transitService" defaultValue={initial?.service} />
        </label>
        <label>
          {L("Verpackung", "Packaging")}
          <Input name="transitPackaging" defaultValue={initial?.packaging} />
        </label>
        <label>
          {L("Zustand", "Condition")}
          <select
            className="input"
            name="transitCondition"
            defaultValue={initial?.condition ?? ""}
          >
            <option value="">{L("Noch offen", "Not yet specified")}</option>
            <option value="normal">{L("Unbeschädigt", "Undamaged")}</option>
            <option value="damaged">{L("Beschädigt", "Damaged")}</option>
            <option value="defective">{L("Defekt", "Defective")}</option>
          </select>
        </label>
        <label>
          {L("Paketmasse in g", "Parcel weight in g")}
          <Input
            name="transitWeight"
            defaultValue={initial?.weightGrams}
            type="number"
            min={1}
          />
        </label>
        <label>
          {L("Paketlänge in mm", "Parcel length in mm")}
          <Input
            name="transitLength"
            defaultValue={initial?.lengthMm}
            type="number"
            min={1}
          />
        </label>
        <label>
          {L("Paketbreite in mm", "Parcel width in mm")}
          <Input
            name="transitWidth"
            defaultValue={initial?.widthMm}
            type="number"
            min={1}
          />
        </label>
        <label>
          {L("Pakethöhe in mm", "Parcel height in mm")}
          <Input
            name="transitHeight"
            defaultValue={initial?.heightMm}
            type="number"
            min={1}
          />
        </label>
      </div>
    </details>
  );
}

export function OrderOperationPreview({
  url,
  articleHref,
  L,
}: {
  url: string;
  articleHref?: string;
  L: Localize;
}) {
  const [open, setOpen] = useState(false);
  const review = useResource<{ assessments: ProductOperationAssessment[] }>(
    open ? url : null,
  );
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {L("Regeln und Sperren prüfen", "Review rules and holds")}
      </summary>
      {review.loading && <Loading />}
      {review.error && (
        <Alert kind="error">
          {L(
            "Die Prüfung konnte nicht geladen werden.",
            "The assessment could not be loaded.",
          )}
        </Alert>
      )}
      {review.data?.assessments.length === 0 && (
        <p>
          {L("Keine offene Artikelposition.", "No outstanding item position.")}
        </p>
      )}
      {review.data?.assessments.map((assessment) => (
        <div className="work-stack" key={assessment.action}>
          <p>
            {assessment.action === "reserve"
              ? L("Reservierung", "Reservation")
              : L("Lieferung", "Delivery")}{" "}
            ·{" "}
            {assessment.decision === "blocked"
              ? L("Gesperrt", "Blocked")
              : assessment.decision === "incomplete"
                ? L("Offene Angaben", "Missing information")
                : assessment.configured
                  ? L(
                      "Nach den ausgewerteten Regeln zulässig",
                      "Allowed under the evaluated rules",
                    )
                  : L(
                      "Keine einschlägige Regel konfiguriert",
                      "No applicable rule configured",
                    )}
          </p>
          {assessment.issues.length > 0 && (
            <ul>
              {assessment.issues.map((issue, index) => {
                const recall = issue.code.includes("RECALL");
                const pane = recall
                  ? "recalls"
                  : issue.code.includes("COUNTRY")
                    ? "restrictions"
                    : "transport";
                const link = articleHref
                  ? `${articleHref}/${encodeURIComponent(issue.articleId)}?safetyPane=${pane}${recall && issue.sourceId ? "&recall=" + encodeURIComponent(issue.sourceId) : ""}`
                  : undefined;
                return (
                  <li key={index}>
                    {issueLabel(issue.code, L)}
                    {link && (
                      <>
                        {" "}
                        ·{" "}
                        <Link href={link}>
                          {L(
                            "Betroffenen Artikel öffnen",
                            "Open affected article",
                          )}
                        </Link>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ))}
    </details>
  );
}

function issueLabel(code: string, L: Localize) {
  if (code.includes("RECALL"))
    return L("Aktive Rückrufsperre.", "Active recall hold.");
  if (code.includes("DESTINATION"))
    return L(
      "Das erforderliche Bestimmungsland fehlt.",
      "The required destination country is missing.",
    );
  if (code.includes("COUNTRY"))
    return L(
      "Für das Land greift eine Verkaufsbeschränkung.",
      "A sales restriction applies to the destination country.",
    );
  return L(
    "Transportangaben oder Nachweise müssen geprüft werden.",
    "Transport details or evidence need review.",
  );
}
