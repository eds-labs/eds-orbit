"use client";

import type { ArticleLogistics, ArticleLogisticsSummary, LogisticsPackageInput, VariantGroupLogisticsInput } from "../../../../../packages/schemas/src/inventory-article-logistics.ts";
import type { ShippingClass } from "../../../../../packages/schemas/src/logistics-shipping-classes.ts";
import { useState, type FormEvent } from "react";
import { Alert, Button, Input, Loading } from "@/components/ui/primitives";
import { ApiError, patch } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import { PackagingPreference } from "./packaging-preference";
import { useInventoryQuery } from "./use-inventory-query";

type Labels = (de: string, en: string) => string;
type Values = Omit<VariantGroupLogisticsInput, "version">;
type Profile = ArticleLogisticsSummary & { version: number };
type Package = LogisticsPackageInput;
type PackageView = ArticleLogistics["packages"][number];

const measureFields = [
  ["lengthMm", "Länge (mm)", "Length (mm)"],
  ["widthMm", "Breite (mm)", "Width (mm)"],
  ["heightMm", "Höhe (mm)", "Height (mm)"],
  ["shippingWeightGrams", "Versandgewicht (g)", "Shipping weight (g)"],
] as const;
const valueFields = [...measureFields, ["netWeightGrams", "Nettogewicht (g)", "Net weight (g)"] as const];
const blankPackage: Omit<Package, "unitCode"> = {
  level: "carton", containsUnitCode: null, lengthMm: null, widthMm: null,
  heightMm: null, shippingWeightGrams: null,
};
const numberOrNull = (value: FormDataEntryValue | null) => value === "" || value === null ? null : Number(value);

function ProfileEditor({
  value, classes, packages, units, L, save, reset,
}: {
  value: Profile;
  classes: ShippingClass[] | null;
  packages?: PackageView[];
  units?: ArticleLogistics["unitOptions"];
  L: Labels;
  save: (values: Values & { packages?: Package[] }) => Promise<unknown>;
  reset?: () => Promise<unknown>;
}) {
  const [rows, setRows] = useState<Package[]>(packages?.map((row) => ({
    unitCode: row.unitCode, level: row.level, containsUnitCode: row.containsUnitCode,
    lengthMm: row.lengthMm, widthMm: row.widthMm, heightMm: row.heightMm,
    shippingWeightGrams: row.shippingWeightGrams,
  })) ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const unused = units?.filter(({ unitCode }) => !rows.some((row) => row.unitCode === unitCode)) ?? [];

  async function act(run: () => Promise<unknown>) {
    if (busy) return;
    setError("");
    setSaved(false);
    setBusy(true);
    try {
      await run();
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 409
        ? L("Die Daten wurden geändert. Lade die Ansicht neu und prüfe deine Eingaben.", "The profile changed. Reload the view and review your changes.")
        : L("Das Profil konnte nicht gespeichert werden. Prüfe Maße, Mengenrelationen und Versandklasse.", "Could not save the profile. Check measurements, package units and shipping class."));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void act(() => save({
      lengthMm: numberOrNull(data.get("lengthMm")),
      widthMm: numberOrNull(data.get("widthMm")),
      heightMm: numberOrNull(data.get("heightMm")),
      netWeightGrams: numberOrNull(data.get("netWeightGrams")),
      shippingWeightGrams: numberOrNull(data.get("shippingWeightGrams")),
      shippingClassId: classes ? (String(data.get("shippingClassId") ?? "") || null) : value.shippingClassId,
      separatelyShipped: data.has("separatelyShipped"),
      ...(packages && { packages: rows }),
    }));
  }

  function updateRow(code: string, changes: Partial<Package>) {
    setRows((current) => current.map((row) => row.unitCode === code ? { ...row, ...changes } : row));
  }

  return (
    <form className="work-stack" onSubmit={submit}>
      <fieldset disabled={busy} className="work-stack">
        <div className="grid gap-3 sm:grid-cols-2">
          {valueFields.map(([key, de, en]) => (
            <label key={key} className="field-label">
              {L(de, en)}
              <Input type="number" step={1} min={1} name={key} defaultValue={value[key] ?? ""} />
            </label>
          ))}
        </div>
        {classes && (
          <label className="field-label">
            {L("Versandklasse", "Shipping class")}
            <select className="input" name="shippingClassId" defaultValue={value.shippingClassId ?? ""}>
              <option value="">{L("Ohne Versandklasse", "No shipping class")}</option>
              {value.shippingClassId && !classes.some(({ id }) => id === value.shippingClassId) && (
                <option value={value.shippingClassId}>{L("Zugewiesene Klasse (nicht verfügbar)", "Assigned class (unavailable)")}</option>
              )}
              {classes.filter(({ active, id }) => active || id === value.shippingClassId).map(({ id, name, code, active }) => (
                <option key={id} value={id}>{code} · {name}{active ? "" : L(" (inaktiv)", " (inactive)")}</option>
              ))}
            </select>
          </label>
        )}
        <label><input type="checkbox" name="separatelyShipped" defaultChecked={value.separatelyShipped} /> {L("Separat versenden", "Ship separately")}</label>
        {packages && (
          <section aria-label={L("Verpackungseinheiten", "Package units")} className="work-stack">
            <h4>{L("Verpackungseinheiten", "Package units")}</h4>
            {rows.map((row) => {
              const unit = units?.find(({ unitCode }) => unitCode === row.unitCode);
              return (
                <fieldset key={row.unitCode} className="work-stack rounded-lg border p-3">
                  <legend>{row.unitCode} · {unit?.baseQuantity} {L("Basiseinheiten", "base units")}</legend>
                  {unit?.gtins.length ? <p>GTIN {unit.gtins.join(", ")}</p> : null}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="field-label">
                      {L("Verpackungsstufe", "Package level")}
                      <select className="input" value={row.level} onChange={(event) => {
                        updateRow(row.unitCode, { level: event.target.value === "pallet" ? "pallet" : "carton", containsUnitCode: null });
                      }}>
                        <option value="carton">{L("Karton", "Carton")}</option>
                        <option value="pallet">{L("Palette", "Pallet")}</option>
                      </select>
                    </label>
                    {row.level === "pallet" && (
                      <label className="field-label">
                        {L("Enthaltener Karton", "Contained carton")}
                        <select className="input" required value={row.containsUnitCode ?? ""} onChange={(event) => updateRow(row.unitCode, { containsUnitCode: event.target.value || null })}>
                          <option value="">{L("Karton wählen", "Select carton")}</option>
                          {rows.filter(({ level }) => level === "carton").map(({ unitCode }) => <option key={unitCode}>{unitCode}</option>)}
                        </select>
                      </label>
                    )}
                    {measureFields.map(([key, de, en]) => (
                      <label className="field-label" key={key}>
                        {L(de, en)}
                        <Input type="number" step={1} min={1} value={row[key] ?? ""} onChange={(event) => updateRow(row.unitCode, { [key]: numberOrNull(event.target.value) })} />
                      </label>
                    ))}
                  </div>
                  <div><Button type="button" variant="outline" onClick={() => setRows((current) => current.filter(({ unitCode }) => unitCode !== row.unitCode))}>{L("Verpackung entfernen", "Remove package")}</Button></div>
                </fieldset>
              );
            })}
            {unused.length > 0 && (
              <label className="field-label">
                {L("Vorhandene Einheit ergänzen", "Add existing unit")}
                <select className="input" value="" onChange={(event) => {
                  const unitCode = event.target.value;
                  if (unitCode) setRows((current) => [...current, { unitCode, ...blankPackage }]);
                }}>
                  <option value="">{L("Verpackungseinheit wählen", "Select packaging unit")}</option>
                  {unused.map(({ unitCode }) => <option key={unitCode}>{unitCode}</option>)}
                </select>
              </label>
            )}
          </section>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{L("Profil speichern", "Save profile")}</Button>
          {reset && <Button type="button" variant="outline" onClick={() => void act(reset)}>{L("Gruppenprofil übernehmen", "Restore group profile")}</Button>}
        </div>
      </fieldset>
      {error && <Alert kind="error">{error}</Alert>}
      {saved && <Alert kind="success">{L("Logistikprofil gespeichert.", "Logistics profile saved.")}</Alert>}
    </form>
  );
}

export function ArticleLogistics({
  articleId, baseUnitCode, base, projectId, locale, write, onChanged,
}: {
  articleId: string; baseUnitCode: string | null; base: string; projectId: string; locale: Locale;
  write: boolean; onChanged: () => void;
}) {
  const L: Labels = (de, en) => locale === "de" ? de : en;
  const [edit, setEdit] = useState(false);
  const [manageGroup, setManageGroup] = useState(false);
  const path = `${base}/articles/${encodeURIComponent(articleId)}/logistics`;
  const query = useInventoryQuery<ArticleLogistics>(path);
  const logisticsModule = useShell().modules.find(({ id }) => id === "logistics");
  const classesPath = logisticsModule?.enabled && ["owner", "editor", "viewer"].includes(logisticsModule.access ?? "")
    ? `/projects/${encodeURIComponent(projectId)}/finance/shipping/classes`
    : null;
  const classes = useInventoryQuery<{ items: ShippingClass[] }>(classesPath);
  const profile = query.data;
  const groupPath = manageGroup && profile?.groupId ? `${base}/variant-groups/${profile.groupId}/logistics` : null;
  const group = useInventoryQuery<Profile>(groupPath);
  const fmt = new Intl.NumberFormat(locale);
  const amount = (quantity: number | null, unit: string) => quantity === null ? L("Unbekannt", "Unknown") : `${fmt.format(quantity)} ${unit}`;
  if (!profile && query.loading) return <Loading label={L("Logistikprofil wird geladen", "Loading logistics profile")} />;
  if (!profile) return <Alert kind="error">{L("Logistikprofil nicht verfügbar.", "Logistics profile unavailable.")}</Alert>;
  const assignedClass = classes.data?.items.find(({ id }) => id === profile.shippingClassId);
  async function save(values: object) {
    const confirmed = await patch<ArticleLogistics>(path, { version: profile!.version, ...values });
    query.refresh(confirmed);
    setEdit(false);
    onChanged();
  }
  return (
    <section aria-label={L("Artikel-Logistik", "Article logistics")} className="work-stack">
      <h3>{L("Artikel-Logistik", "Article logistics")}</h3>
      {profile.inheritedFromGroupId && <p>{L("Logistikdaten aus der Variantengruppe.", "Logistics data inherited from the variant group.")}</p>}
      <dl className="grid gap-2 sm:grid-cols-2">
        {valueFields.map(([key, de, en]) => (
          <div key={key}><dt>{L(de, en)}</dt><dd>{amount(profile[key], key.endsWith("Grams") ? "g" : "mm")}</dd></div>
        ))}
        <div><dt>{L("Volumen", "Volume")}</dt><dd>{amount(profile.volumeMm3, "mm³")}</dd></div>
        <div><dt>{L("Versandklasse", "Shipping class")}</dt><dd>{assignedClass?.name ?? (profile.shippingClassId
          ? L("Zugewiesene Klasse", "Assigned class") : L("Ohne Versandklasse", "No shipping class"))}</dd></div>
      </dl>
      {profile.separatelyShipped && <p>{L("Separat versenden", "Ship separately")}</p>}
      {profile.packages.length > 0 && (
        <ul className="work-stack">
          {profile.packages.map((unit) => (
            <li key={unit.unitCode}>
              <strong>{unit.unitCode}</strong> · {unit.level === "pallet" ? L("Palette", "Pallet") : L("Karton", "Carton")} · {unit.baseQuantity} {L("Basiseinheiten", "base units")}
              {unit.containsUnitCode && <> · {L("Enthält", "Contains")} {unit.containsUnitCode}</>}
              {profile.unitOptions.find(({ unitCode }) => unitCode === unit.unitCode)?.gtins.map((gtin) => <span key={gtin}> · GTIN {gtin}</span>)}
              <div>{[unit.lengthMm, unit.widthMm, unit.heightMm].map((value) => amount(value, "mm")).join(" × ")} · {amount(unit.shippingWeightGrams, "g")} · {amount(unit.volumeMm3, "mm³")}</div>
            </li>
          ))}
        </ul>
      )}
      {classesPath && <PackagingPreference
        path={classesPath.replace(/classes$/, "packaging")}
        articleId={articleId}
        units={[...new Set([...(baseUnitCode ? [baseUnitCode] : []), ...profile.unitOptions.map(({ unitCode }) => unitCode)])]}
        write={write && ["owner", "editor"].includes(logisticsModule?.access ?? "")}
        L={L}
      />}
      {write && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => setEdit(!edit)}>
            {edit ? L("Bearbeitung schließen", "Close editor") : profile.inheritedFromGroupId
              ? L("Eigene Logistikdaten erfassen", "Override inherited logistics")
              : L("Logistikprofil bearbeiten", "Edit logistics profile")}
          </Button>
          {profile.groupId && <Button type="button" variant="outline" onClick={() => setManageGroup(!manageGroup)}>{L("Logistik der Variantengruppe", "Variant group logistics")}</Button>}
        </div>
      )}
      {write && edit && (
        <ProfileEditor key={`${articleId}:${profile.version}`} value={profile} classes={classes.data?.items ?? null}
          packages={profile.packages} units={profile.unitOptions} L={L} save={save}
          reset={profile.groupId && profile.version > 0 ? () => save({ inherit: true }) : undefined} />
      )}
      {groupPath && group.loading && <Loading label={L("Gruppenprofil wird geladen", "Loading group profile")} />}
      {groupPath && group.error && <Alert kind="error">{L("Gruppenprofil nicht verfügbar.", "Group profile unavailable.")}</Alert>}
      {write && groupPath && group.data && (
        <div className="work-stack">
          <h4>{L("Gemeinsames Gruppenprofil", "Shared group profile")}</h4>
          <ProfileEditor key={`${groupPath}:${group.data.version}`} value={group.data} classes={classes.data?.items ?? null} L={L}
            save={async (values) => {
              const confirmed = await patch<Profile>(groupPath, { version: group.data!.version, ...values });
              group.refresh(confirmed);
              query.refresh();
              setManageGroup(false);
              onChanged();
            }} />
        </div>
      )}
    </section>
  );
}
