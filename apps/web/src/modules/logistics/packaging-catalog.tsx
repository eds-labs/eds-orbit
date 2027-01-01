"use client";
import { shippingCurrencyOptions, useShippingCurrencies } from "./shipping-currencies";

import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Loading,
  Select,
} from "@/components/ui/primitives";
import { api, ApiError, patch, post, useResource } from "@/lib/api";
import type { Packaging } from "../../../../../packages/schemas/src/logistics-packaging.ts";

export type LocalizePackaging = (de: string, en: string) => string;

const types = {
  carton: ["Karton", "Carton"],
  pallet: ["Palette", "Pallet"],
  envelope: ["Umschlag", "Envelope"],
} as const;

const measures = [
  ["innerLengthMm", "Innenlänge (mm)", "Inner length (mm)", 1],
  ["innerWidthMm", "Innenbreite (mm)", "Inner width (mm)", 1],
  ["innerHeightMm", "Innenhöhe (mm)", "Inner height (mm)", 1],
  ["outerLengthMm", "Außenlänge (mm)", "Outer length (mm)", 1],
  ["outerWidthMm", "Außenbreite (mm)", "Outer width (mm)", 1],
  ["outerHeightMm", "Außenhöhe (mm)", "Outer height (mm)", 1],
  ["tareGrams", "Tara (g)", "Tare (g)", 0],
  ["maxPayloadGrams", "Maximale Zuladung (g)", "Maximum payload (g)", 1],
] as const;

export type PackagingCatalogView = { items: Packaging[]; canManage: boolean };

export function PackagingCatalog({
  path,
  projectId,
  owner,
  L,
  initiallyOpen = false,
}: {
  path: string;
  projectId: string;
  owner: boolean;
  initiallyOpen?: boolean;
  L: LocalizePackaging;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const items = useResource<PackagingCatalogView>(open ? path : null);
  const [editing, setEditing] = useState<string | null>(null);
  const manage = owner && items.data?.canManage === true;
  const saved = () => {
    setEditing(null);
    items.refresh();
  };

  return (
    <details
      className="panel work-stack"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{L("Verpackungsstamm", "Packaging catalog")}</summary>
      {open && items.loading && <Loading />}
      {items.error && (
        <Alert kind="error">
          {L(
            "Verpackungen konnten nicht geladen werden.",
            "Could not load packaging.",
          )}
        </Alert>
      )}
      {items.data?.items.length === 0 && (
        <p>
          {L("Keine Verpackungen angelegt.", "No packaging has been created.")}
        </p>
      )}
      {items.data && (
        <ul className="work-stack">
          {items.data.items.map((row) => (
            <li key={row.id}>
              <p>
                {row.code} · {row.name} · {L(types[row.type][0], types[row.type][1])}
                {row.active ? "" : L(" · Inaktiv", " · Inactive")}
              </p>
              <dl className="grid gap-[var(--ods-space-8)] sm:grid-cols-2">
                <div>
                  <dt>{L("Innenmaße", "Inner dimensions")}</dt>
                  <dd>
                    {row.innerLengthMm} × {row.innerWidthMm} ×{" "}
                    {row.innerHeightMm} mm
                  </dd>
                </div>
                <div>
                  <dt>{L("Außenmaße", "Outer dimensions")}</dt>
                  <dd>
                    {row.outerLengthMm} × {row.outerWidthMm} ×{" "}
                    {row.outerHeightMm} mm
                  </dd>
                </div>
                <div>
                  <dt>
                    {L("Tara / maximale Zuladung", "Tare / maximum payload")}
                  </dt>
                  <dd>
                    {row.tareGrams} / {row.maxPayloadGrams} g
                  </dd>
                </div>
                {manage && row.costAmount != null && (
                  <div>
                    <dt>{L("Kosten pro Verpackung", "Cost per package")}</dt>
                    <dd>
                      {row.costAmount} {row.costCurrency}
                    </dd>
                  </div>
                )}
              </dl>
              {row.compatibleServices.length > 0 && (
                <p>
                  {L("Versandservices", "Shipping services")}:{" "}
                  {row.compatibleServices.join(", ")}
                </p>
              )}
              {row.trackMaterial && (
                <p>
                  {L(
                    "Verbrauch aus Lagerbestand",
                    "Consumption from inventory",
                  )}
                </p>
              )}
              {manage && editing !== row.id && (
                <Button
                  type="button"
                  variant="outline"
                  aria-label={L(`${row.name} bearbeiten`, `Edit ${row.name}`)}
                  onClick={() => setEditing(row.id)}
                >
                  {L("Bearbeiten", "Edit")}
                </Button>
              )}
              {manage && editing === row.id && (
                <PackagingForm
                  key={row.version}
                  row={row}
                  path={path}
                  projectId={projectId}
                  L={L}
                  cancel={() => setEditing(null)}
                  saved={saved}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {manage &&
        items.data &&
        (editing === "new" ? (
          <PackagingForm
            path={path}
            projectId={projectId}
            L={L}
            cancel={() => setEditing(null)}
            saved={saved}
          />
        ) : (
          <Button
            type="button"
            variant="outline"
            onClick={() => setEditing("new")}
          >
            {L("Verpackung anlegen", "Create packaging")}
          </Button>
        ))}
    </details>
  );
}

function PackagingForm({
  path,
  projectId,
  row,
  L,
  cancel,
  saved,
}: {
  path: string;
  projectId: string;
  row?: Packaging;
  L: LocalizePackaging;
  cancel: () => void;
  saved: () => void;
}) {
  const currencies = useShippingCurrencies(path.replace(/\/packaging$/u, ""));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [article, setArticle] = useState<{
    id: string;
    sku: string;
    name: string;
  } | null>(null);
  const [keepMaterial, setKeepMaterial] = useState(
    Boolean(row?.materialArticleId),
  );
  const [code, setCode] = useState("");

  async function lookup() {
    setError("");
    setBusy(true);
    try {
      const match = await api<{ id: string; sku: string; name: string }>(
        `/projects/${encodeURIComponent(projectId)}/inventory/articles/lookup?code=${encodeURIComponent(code.trim())}`,
      );
      setArticle(match);
      setCode("");
      setKeepMaterial(false);
    } catch {
      setError(
        L(
          "Artikel konnte nicht gefunden werden.",
          "Could not find that article.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    const dimensions = Object.fromEntries(
      measures.map(([key]) => [key, Number(value(key))]),
    );
    const materialArticleId =
      article?.id ?? (keepMaterial ? (row?.materialArticleId ?? null) : null);
    const fields = {
      ...dimensions,
      name: value("name"),
      type: value("type"),
      costAmount: value("costAmount") || null,
      costCurrency: value("costCurrency").toUpperCase() || null,
      compatibleServices: [
        ...new Set(
          value("compatibleServices")
            .split(",")
            .map((service) => service.trim())
            .filter(Boolean),
        ),
      ],
      materialArticleId,
      trackMaterial: Boolean(materialArticleId && data.has("trackMaterial")),
    };
    setBusy(true);
    setError("");
    try {
      if (row)
        await patch(`${path}/${row.id}`, {
          ...fields,
          active: data.has("active"),
          version: row.version,
        });
      else await post(path, { ...fields, code: value("code") });
      saved();
    } catch (reason) {
      setError(
        reason instanceof ApiError && reason.status === 409
          ? L(
              "Der Eintrag steht mit vorhandenen Daten in Konflikt. Prüfe Nummer und Artikel oder lade den Verpackungsstamm neu.",
              "This entry conflicts with existing data. Check the code and article or reload the catalog.",
            )
          : L(
              "Verpackung konnte nicht gespeichert werden. Prüfe Innen- und Außenmaße sowie Kosten und Währung.",
              "Could not save packaging. Check inner and outer dimensions, cost and currency.",
            ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="work-stack" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy} className="work-stack">
        {!row && (
          <label>
            {L("Verpackungsnummer", "Packaging code")}{" "}
            <Input name="code" required maxLength={40} />
          </label>
        )}
        <label>
          {L("Name", "Name")}{" "}
          <Input
            name="name"
            required
            maxLength={120}
            defaultValue={row?.name}
          />
        </label>
        <label>
          {L("Typ", "Type")}{" "}
          <Select
            name="type"
            defaultValue={row?.type ?? "carton"}
          >
            {Object.entries(types).map(([key, [de, en]]) => (
              <option key={key} value={key}>
                {L(de, en)}
              </option>
            ))}
          </Select>
        </label>
        <div className="grid gap-[var(--ods-space-8)] sm:grid-cols-2">
          {measures.map(([key, de, en, min]) => (
            <label key={key}>
              {L(de, en)}
              <Input
                required
                type="number"
                step={1}
                min={min}
                max={key.endsWith("Mm") ? 100000 : 2147483647}
                name={key}
                defaultValue={row?.[key]}
              />
            </label>
          ))}
          <label>
            {L("Kosten pro Verpackung", "Cost per package")}{" "}
            <Input
              name="costAmount"
              inputMode="decimal"
              defaultValue={row?.costAmount ?? ""}
            />
          </label>
          <label>
            {L("Währung", "Currency")}{" "}
            <Select name="costCurrency" defaultValue={row?.costCurrency ?? ""}>
              {shippingCurrencyOptions(currencies.data?.currencies, row?.costCurrency, L).map(({ value, label }) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
          </label>
        </div>
        <label>
          {L(
            "Kompatible Services (kommagetrennt)",
            "Compatible services (comma-separated)",
          )}
          <Input
            name="compatibleServices"
            defaultValue={row?.compatibleServices.join(", ")}
          />
        </label>
        <div className="work-stack">
          <label>
            {L("Artikelnummer oder GTIN", "Article number or GTIN")}
            <Input
              value={code}
              onChange={(event) => setCode(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (code.trim()) void lookup();
                }
              }}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={!code.trim()}
            onClick={() => void lookup()}
          >
            {L("Artikel suchen", "Find article")}
          </Button>
          {(article || keepMaterial) && (
            <div className="work-stack">
              <p>
                {article
                  ? `${article.sku} · ${article.name}`
                  : L(
                      "Verknüpfter Verpackungsartikel",
                      "Linked packaging article",
                    )}
              </p>
              <label>
                <Checkbox
                  name="trackMaterial"
                  defaultChecked={row?.trackMaterial}
                />{" "}
                {L(
                  "Verbrauch aus Lagerbestand buchen",
                  "Post consumption to inventory",
                )}
              </label>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setArticle(null);
                  setKeepMaterial(false);
                }}
              >
                {L("Artikelverknüpfung entfernen", "Remove article link")}
              </Button>
            </div>
          )}
        </div>
        {row && (
          <label>
            <Checkbox name="active" defaultChecked={row.active} />{" "}
            {L("Aktiv", "Active")}
          </label>
        )}
        <div className="flex flex-wrap gap-[var(--ods-space-8)]">
          <Button type="submit">
            {L("Verpackung speichern", "Save packaging")}
          </Button>
          <Button type="button" variant="outline" onClick={cancel}>
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </fieldset>
      {error && <Alert kind="error">{error}</Alert>}
    </form>
  );
}
