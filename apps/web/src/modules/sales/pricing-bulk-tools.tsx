"use client";

import { useState, type ChangeEvent } from "react";
import { RecordChooser } from "@/components/erp/sales-pricing-editors";
import { DateField } from "@/components/ui/date-field";
import { Alert, Button, Input, Select } from "@/components/ui/primitives";
import { post } from "@/lib/api";
import {
  salesPriceCurrency,
  salesPriceDay,
  salesPositiveDecimal,
} from "../../../../../packages/schemas/src/sales-pricing";

type L10n = (de: string, en: string) => string;

export type PricingSelection =
  { ruleIds: string[] } | { query: Record<string, string> };
type Scope = "rules" | "conditions";

type Operation =
  | "percent"
  | "absolute"
  | "adjustment"
  | "validity"
  | "target"
  | "terms"
  | "round"
  | "assign"
  | "archive"
  | "restore";
type Values = Record<string, string>;

const fieldClass = "grid min-w-0 gap-ods-4";
const control =
  "min-h-[var(--ods-mobile-touch-target)] w-full min-w-0 truncate rounded-ods-control border border-border bg-ods-surface px-[var(--ods-space-8)]";
const decimal = (value: string) => value.trim().replace(",", ".");
const signedAmount = /^-?\d{1,10}(?:\.\d{1,6})?$/;

function parseTerms(value: string) {
  return value
    .trim()
    .split(/\r?\n/)
    .flatMap((line) =>
      line.trim() ? [line.trim().split(/\s+/).map(decimal)] : [],
    );
}

function operationInput(
  kind: Operation,
  field: Values,
): Record<string, unknown> | null {
  const net = decimal(field.net ?? "");
  const points = field.basisPoints ?? "";
  const basisPoints = /^-?\d{1,7}$/.test(points) ? Number(points) : NaN;
  switch (kind) {
    case "absolute":
      return salesPositiveDecimal.safeParse(net).success ? { kind, net } : null;
    case "adjustment":
      return signedAmount.test(net) && /[1-9]/.test(net) ? { kind, net } : null;
    case "percent":
      return Number.isInteger(basisPoints) &&
        basisPoints >= -9999 &&
        basisPoints <= 100000 &&
        basisPoints !== 0
        ? { kind, basisPoints }
        : null;
    case "validity": {
      const validFrom = field.validFrom ?? "";
      const validUntil = field.validUntil || null;
      return salesPriceDay.safeParse(validFrom).success &&
        (!validUntil ||
          (salesPriceDay.safeParse(validUntil).success &&
            validUntil >= validFrom))
        ? { kind, validFrom, validUntil }
        : null;
    }
    case "target": {
      const strategy = field.strategy || "targetMargin";
      const quantity = decimal(field.quantity || "1");
      const on = field.calculationOn || undefined;
      const additionalSetCostNet =
        decimal(field.additionalSetCostNet ?? "") || undefined;
      return (!on || salesPriceDay.safeParse(on).success) &&
        (!additionalSetCostNet ||
          /^\d{1,10}(?:\.\d{1,6})?$/.test(additionalSetCostNet)) &&
        Number.isInteger(basisPoints) &&
        basisPoints >= 0 &&
        basisPoints <= (strategy === "targetMargin" ? 9999 : 100000) &&
        salesPositiveDecimal.safeParse(quantity).success
        ? {
            kind,
            strategy,
            basisPoints,
            quantity,
            costBasis: field.costBasis || "preferred",
            rounding: field.rounding || "none",
            ...(on && { on }),
            ...(additionalSetCostNet && { additionalSetCostNet }),
          }
        : null;
    }
    case "round":
      return { kind, rounding: field.rounding || "none" };
    case "terms": {
      const tiers = parseTerms(field.tiers ?? "");
      const discounts = parseTerms(field.discounts ?? "");
      if (
        tiers.length > 20 ||
        discounts.length > 20 ||
        tiers.some(
          ([minimum, price, ...overflow]) =>
            overflow.length ||
            !salesPositiveDecimal.safeParse(minimum).success ||
            !salesPositiveDecimal.safeParse(price).success,
        ) ||
        discounts.some(
          ([minimum, points, ...overflow]) =>
            overflow.length ||
            !salesPositiveDecimal.safeParse(minimum).success ||
            !/^[1-9]\d{0,3}$/.test(points ?? ""),
        )
      )
        return null;
      return {
        kind,
        tiers: tiers.map(([minimum, net]) => ({ minimum, net })),
        quantityDiscounts: discounts.map(([minimum, points]) => ({
          minimum,
          basisPoints: Number(points),
        })),
      };
    }
    case "assign":
      return field.listId || field.groupId || field.customerId
        ? {
            kind,
            ...(field.listId && { listId: field.listId }),
            ...(field.groupId && { groupId: field.groupId }),
            ...(field.customerId && { customerId: field.customerId }),
            ...(field.exclusive !== undefined && {
              exclusive: field.exclusive === "true",
            }),
          }
        : null;
    case "archive":
      return { kind };
    case "restore":
      return !field.version || /^[1-9]\d{0,8}$/.test(field.version)
        ? { kind, ...(field.version && { version: Number(field.version) }) }
        : null;
  }
}

function Download({
  path,
  data,
  L,
  enabled,
  message,
}: {
  path: string;
  data: unknown;
  L: L10n;
  enabled: boolean;
  message: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="grid min-w-0 gap-ods-8">
      <Button
        variant="outline"
        type="button"
        disabled={!enabled || busy}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          setError("");
          try {
            const result = await post<{ filename: string; csv: string }>(
              path,
              data,
            );
            const url = URL.createObjectURL(
              new Blob([result.csv], { type: "text/csv;charset=utf-8" }),
            );
            const a = document.createElement("a");
            a.href = url;
            a.download = result.filename;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          } catch (reason) {
            setError(
              reason instanceof Error
                ? reason.message
                : L("Export fehlgeschlagen.", "Export failed."),
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        {message}
      </Button>
      {error && <Alert kind="error">{error}</Alert>}
    </div>
  );
}

export function PricingBulkTools({
  projectId,
  scope,
  L,
  canPrepare,
  canCalculate,
  selection,
  selectedCount,
  selectedList,
  currentQuery,
  exportAvailable,
  onInput,
}: {
  projectId: string;
  scope: Scope;
  L: L10n;
  canPrepare: boolean;
  canCalculate: boolean;
  selection: PricingSelection | null;
  selectedCount: number;
  selectedList?: { listId: string; currency: string } | null;
  currentQuery: Record<string, string>;
  exportAvailable: boolean;
  onInput: (input: unknown) => void;
}) {
  const [mode, setMode] = useState<"bulk" | "override" | "csv">("bulk");
  const [kind, setKind] = useState<Operation>("percent");
  const [fields, setFields] = useState<Values>({});
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [preparingFile, setPreparingFile] = useState(false);
  const base = `/projects/${projectId}`;
  const pricing = base + "/sales/pricing";
  const setField = (field: string, value: string) => {
    setFields((current) => ({ ...current, [field]: value }));
    setError("");
  };
  const labels: Record<Operation, string> = {
    absolute: L("Absoluter Neupreis", "New net price"),
    percent: L("Prozentänderung", "Percentage change"),
    adjustment: L("Fester Auf- oder Abschlag", "Fixed adjustment"),
    validity: L("Gültigkeit ändern", "Change validity"),
    target: L("Zielmarge oder Aufschlag", "Target margin or markup"),
    round: L("Preisrundung anwenden", "Apply price rounding"),
    terms: L(
      "Preisstaffeln und Mengenrabatte ersetzen",
      "Replace tiers and quantity discounts",
    ),
    assign: L(
      "Liste, Kunde oder Gruppe zuweisen",
      "Assign list, customer or group",
    ),
    archive: L("Archivieren", "Archive"),
    restore: L(
      "Frühere Revision wiederherstellen",
      "Restore an earlier revision",
    ),
  };
  const defaultKind = canCalculate || kind !== "target" ? kind : "percent";
  const effectiveKind =
    mode === "override" &&
    !["absolute", "percent", "adjustment", "target", "round"].includes(
      defaultKind,
    )
      ? "percent"
      : defaultKind;
  const options = (Object.keys(labels) as Operation[]).filter(
    (option) =>
      (mode !== "override" ||
        ["absolute", "percent", "adjustment", "target", "round"].includes(
          option,
        )) &&
      (option !== "target" || canCalculate),
  );
  const field = (
    name: string,
    label: string,
    options: {
      type?: string;
      other?: string;
      inputMode?: "decimal" | "numeric";
    } = {},
  ) => {
    const input = {
      value: fields[name] ?? options.other ?? "",
      onChange: (event: ChangeEvent<HTMLInputElement>) =>
        setField(name, event.currentTarget.value),
    };
    return options.type === "date" ? (
      <DateField label={label} locale={L("de", "en") === "de" ? "de" : "en"} density="compact" {...input} />
    ) : (
      <label className={fieldClass}>
        {label}
        <Input type={options.type ?? "text"} inputMode={options.inputMode} {...input} />
      </label>
    );
  };
  const current = operationInput(effectiveKind, fields);
  const overrideList = fields.overrideList || selectedList?.listId || "";
  const overrideCurrency =
    fields.overrideCurrency || selectedList?.currency || "EUR";
  const overrideOn = fields.overrideOn || "";
  const overrideQuantity = decimal(fields.overrideQuantity || "1");
  const overrideUnit = fields.overrideUnit || "";
  const validOverride = Boolean(
    fields.overrideArticle &&
    overrideList &&
    salesPriceDay.safeParse(overrideOn).success &&
    salesPriceCurrency.safeParse(overrideCurrency).success &&
    salesPositiveDecimal.safeParse(overrideQuantity).success &&
    /^[a-z0-9][a-z0-9_-]{0,31}$/.test(overrideUnit),
  );
  const canSubmit =
    canPrepare &&
    (mode === "csv"
      ? Boolean(csv) && !preparingFile
      : mode === "override"
        ? validOverride && Boolean(current)
        : Boolean(current && selection));
  return (
    <details className="my-[var(--ods-space-16)] min-w-0 rounded-ods-control border border-border p-[var(--ods-space-12)]">
      <summary className="cursor-pointer [font-weight:var(--ods-weight-medium)]">
        {L("Massenpflege und CSV", "Bulk changes and CSV")}
      </summary>
      <div className="mt-[var(--ods-space-12)] grid gap-ods-12">
        <Download
          path={pricing + "/price-change-export"}
          enabled={exportAvailable && (selectedCount > 0 || !selection)}
          data={{ scope, selection: selection ?? { query: currentQuery } }}
          L={L}
          message={
            selection
              ? L("Auswahl als CSV exportieren", "Export selection as CSV")
              : L(
                  "Gefilterte Preise als CSV exportieren",
                  "Export filtered prices as CSV",
                )
          }
        />
        {selectedList && (
          <Download
            path={pricing + "/price-change-export"}
            enabled={true}
            data={{ scope, listIds: [selectedList.listId] }}
            L={L}
            message={L(
              "Preislistendefinition als CSV exportieren",
              "Export price list definition as CSV",
            )}
          />
        )}
        {canPrepare && (
          <form
            className="grid gap-ods-12"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSubmit) return;
              if (mode === "csv") onInput({ kind: "csv", document: csv });
              else if (mode === "override") {
                onInput({
                  kind: "override",
                  articleId: fields.overrideArticle,
                  listId: overrideList,
                  unit: overrideUnit,
                  currency: overrideCurrency,
                  on: overrideOn,
                  quantity: overrideQuantity,
                  operation: current,
                });
              } else
                onInput({ kind: "bulk", scope, selection, operation: current });
            }}
          >
            <label className={fieldClass}>
              {L("Verfahren", "Method")}
              <Select
                density="compact"
                className={control}
                value={mode}
                onChange={(event) => {
                  setMode(event.target.value as typeof mode);
                  setError("");
                }}
              >
                <option value="bulk">
                  {L(
                    "Ausgewählte Preisregeln ändern",
                    "Change selected price rules",
                  )}
                </option>
                {scope === "rules" && (
                  <option value="override">
                    {L(
                      "Eigenpreis in der Zielliste vorschlagen",
                      "Propose fixed price in target list",
                    )}
                  </option>
                )}
                <option value="csv">
                  {L("CSV importieren", "Import CSV")}
                </option>
              </Select>
            </label>
            {mode === "csv" ? (
              <div className="grid gap-ods-12">
                <label className={fieldClass}>
                  {L("UTF-8-CSV", "UTF-8 CSV")}
                  <Input
                    type="file"
                    accept=".csv,text/csv"
                    className="min-w-0"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      setCsv("");
                      setFileName("");
                      setError("");
                      if (!file) return;
                      if (file.size > 256 * 1024) {
                        setError(
                          L(
                            "Die CSV darf höchstens 256 KiB groß sein.",
                            "CSV must be at most 256 KiB.",
                          ),
                        );
                        return;
                      }
                      setPreparingFile(true);
                      try {
                        setCsv(
                          new TextDecoder("utf-8", { fatal: true }).decode(
                            await file.arrayBuffer(),
                          ),
                        );
                        setFileName(file.name);
                      } catch {
                        setError(
                          L(
                            "Die Datei enthält kein gültiges UTF-8.",
                            "The file does not contain valid UTF-8.",
                          ),
                        );
                      } finally {
                        setPreparingFile(false);
                      }
                    }}
                    disabled={preparingFile}
                  />
                </label>
                {fileName && (
                  <p role="status" className="break-all">
                    {fileName}
                  </p>
                )}
                <p className="text-ods-label text-ods-muted-text">
                  {L(
                    "Verwende einen Export als Vorlage. Datumsformat JJJJ-MM-TT, Dezimalpunkt und Komma als Feldtrenner.",
                    "Use an export as the template. Use YYYY-MM-DD dates, decimal points, and comma field separators.",
                  )}
                </p>
              </div>
            ) : (
              <>
                {mode === "bulk" && (
                  <p>
                    {selection
                      ? L(
                          `${selectedCount} ausgewählte Regeln`,
                          `${selectedCount} selected rules`,
                        )
                      : L(
                          "Wähle zuerst Preisregeln aus der Tabelle.",
                          "Select price rules from the table first.",
                        )}
                  </p>
                )}
                {mode === "override" && (
                  <div className="grid min-w-0 gap-ods-12 md:grid-cols-2 xl:grid-cols-3">
                    <RecordChooser
                      L={L}
                      name={L("Artikel", "Article")}
                      path={base + "/inventory/articles"}
                      value={fields.overrideArticle ?? ""}
                      onChange={(value) => setField("overrideArticle", value)}
                    />
                    <RecordChooser
                      L={L}
                      name={L("Zielliste", "Target list")}
                      path={pricing + "/lists"}
                      value={overrideList}
                      onChange={(value) => setField("overrideList", value)}
                    />
                    {field("overrideUnit", L("Einheitencode", "Unit code"))}
                    {field(
                      "overrideQuantity",
                      L("Referenzmenge", "Reference quantity"),
                      { other: "1", inputMode: "decimal" },
                    )}
                    {field("overrideOn", L("Gültig ab", "Valid from"), {
                      type: "date",
                    })}
                    <label className={fieldClass}>
                      {L("Währung", "Currency")}
                      <Select
                        density="compact"
                        className={control}
                        value={overrideCurrency}
                        onChange={(event) =>
                          setField("overrideCurrency", event.target.value)
                        }
                      >
                        {salesPriceCurrency.options.map((currency) => (
                          <option key={currency}>{currency}</option>
                        ))}
                      </Select>
                    </label>
                  </div>
                )}
                <label className={fieldClass}>
                  {L("Preisoperation", "Price operation")}
                  <Select
                    density="compact"
                    className={control}
                    value={effectiveKind}
                    onChange={(event) =>
                      setKind(event.target.value as Operation)
                    }
                  >
                    {options.map((option) => (
                      <option key={option} value={option}>
                        {labels[option]}
                      </option>
                    ))}
                  </Select>
                </label>
                <div className="grid min-w-0 gap-ods-12 md:grid-cols-2 xl:grid-cols-3">
                  {effectiveKind === "percent" &&
                    field(
                      "basisPoints",
                      L(
                        "Änderung in Basispunkten (1000 = +10 %)",
                        "Change in basis points (1000 = +10%)",
                      ),
                    )}
                  {effectiveKind === "absolute" &&
                    field("net", L("Neuer Nettopreis", "New net price"), {
                      inputMode: "decimal",
                    })}
                  {effectiveKind === "adjustment" &&
                    field(
                      "net",
                      L(
                        "Vorzeichenbehafteter Nettobetrag",
                        "Signed net adjustment",
                      ),
                    )}
                  {effectiveKind === "validity" && (
                    <>
                      {field("validFrom", L("Gültig ab", "Valid from"), {
                        type: "date",
                      })}
                      {field("validUntil", L("Gültig bis", "Valid until"), {
                        type: "date",
                      })}
                    </>
                  )}
                  {effectiveKind === "target" && (
                    <>
                      <label className={fieldClass}>
                        {L("Berechnung", "Calculation")}
                        <Select
                          density="compact"
                          className={control}
                          value={fields.strategy ?? "targetMargin"}
                          onChange={(event) =>
                            setField("strategy", event.target.value)
                          }
                        >
                          <option value="targetMargin">
                            {L("Zielmarge", "Target margin")}
                          </option>
                          <option value="markup">
                            {L("Aufschlag", "Markup")}
                          </option>
                        </Select>
                      </label>
                      {field(
                        "basisPoints",
                        L(
                          "Ziel in Basispunkten (2000 = 20 %)",
                          "Target in basis points (2000 = 20%)",
                        ),
                      )}
                      <label className={fieldClass}>
                        {L("Kostenbasis", "Cost basis")}
                        <Select
                          density="compact"
                          className={control}
                          value={fields.costBasis ?? "preferred"}
                          onChange={(event) =>
                            setField("costBasis", event.target.value)
                          }
                        >
                          <option value="preferred">
                            {L("Bevorzugte Quelle", "Preferred source")}
                          </option>
                          <option value="cheapest">
                            {L(
                              "Günstigster vergleichbarer EK",
                              "Lowest comparable cost",
                            )}
                          </option>
                          <option value="lastActual">
                            {L("Letzter tatsächlicher EK", "Last actual cost")}
                          </option>
                          <option value="weightedAverage">
                            {L("Gewichteter Durchschnitt", "Weighted average")}
                          </option>
                          <option value="manual">
                            {L(
                              "Manueller Kalkulations-EK",
                              "Manual calculation cost",
                            )}
                          </option>
                        </Select>
                      </label>
                      {field(
                        "quantity",
                        L("Kalkulationsmenge", "Calculation quantity"),
                        { other: "1", inputMode: "decimal" },
                      )}
                      {field(
                        "calculationOn",
                        L(
                          "Kalkulationsstichtag (optional)",
                          "Calculation date (optional)",
                        ),
                        { type: "date" },
                      )}
                      {field(
                        "additionalSetCostNet",
                        L(
                          "Set-Zusatzkosten netto (optional)",
                          "Additional set costs (optional)",
                        ),
                        { inputMode: "decimal" },
                      )}
                    </>
                  )}
                  {(effectiveKind === "round" ||
                    effectiveKind === "target") && (
                    <label className={fieldClass}>
                      {L("Preisrundung", "Price rounding")}
                      <Select
                        density="compact"
                        className={control}
                        value={fields.rounding ?? "none"}
                        onChange={(event) =>
                          setField("rounding", event.target.value)
                        }
                      >
                        <option value="none">
                          {L("Währungspräzision", "Currency precision")}
                        </option>
                        <option value="90">.90</option>
                        <option value="99">.99</option>
                      </Select>
                    </label>
                  )}
                  {effectiveKind === "terms" && (
                    <>
                      <label className={fieldClass}>
                        {L(
                          "Je Zeile Mindestmenge und Nettopreis",
                          "Minimum quantity and net price per line",
                        )}
                        <textarea
                          className={control}
                          rows={4}
                          maxLength={1024}
                          value={fields.tiers ?? ""}
                          onChange={(event) =>
                            setField("tiers", event.target.value)
                          }
                        />
                      </label>
                      <label className={fieldClass}>
                        {L(
                          "Je Zeile Mindestmenge und Rabatt in Basispunkten",
                          "Minimum quantity and discount basis points per line",
                        )}
                        <textarea
                          className={control}
                          rows={4}
                          maxLength={1024}
                          value={fields.discounts ?? ""}
                          onChange={(event) =>
                            setField("discounts", event.target.value)
                          }
                        />
                      </label>
                    </>
                  )}
                  {effectiveKind === "assign" && (
                    <>
                      <RecordChooser
                        L={L}
                        name={L("Zielpreisliste", "Destination price list")}
                        path={pricing + "/lists"}
                        value={fields.listId ?? ""}
                        onChange={(value) => setField("listId", value)}
                      />
                      {scope === "conditions" && (
                        <>
                          <RecordChooser
                            L={L}
                            name={L("Kundengruppe", "Customer group")}
                            path={base + "/sales/customer-groups"}
                            value={fields.groupId ?? ""}
                            onChange={(value) => setField("groupId", value)}
                          />
                          <RecordChooser
                            L={L}
                            name={L("Kunde", "Customer")}
                            path={base + "/sales/customers"}
                            value={fields.customerId ?? ""}
                            onChange={(value) => setField("customerId", value)}
                          />
                          <label className={fieldClass}>
                            {L("Exklusive Zuweisung", "Exclusive assignment")}
                            <Select
                              density="compact"
                              className={control}
                              value={fields.exclusive ?? ""}
                              onChange={(event) =>
                                setField("exclusive", event.target.value)
                              }
                            >
                              <option value="">
                                {L("Beibehalten", "Keep current")}
                              </option>
                              <option value="true">
                                {L("Exklusiv", "Exclusive")}
                              </option>
                              <option value="false">
                                {L("Nicht exklusiv", "Non-exclusive")}
                              </option>
                            </Select>
                          </label>
                        </>
                      )}
                    </>
                  )}
                  {effectiveKind === "restore" &&
                    field(
                      "version",
                      L(
                        "Quellrevision (optional)",
                        "Source revision (optional)",
                      ),
                      { inputMode: "numeric" },
                    )}
                </div>
              </>
            )}
            {error && <Alert kind="error">{error}</Alert>}
            <div>
              <Button type="submit" disabled={!canSubmit}>
                {L("Zur Änderungsvorschau", "Continue to change preview")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </details>
  );
}
