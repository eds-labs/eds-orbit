"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { Alert, Button, Input, Modal, Checkbox, Select } from "@/components/ui/primitives";
import { DateField } from "@/components/ui/date-field";
import { ApiError, post, useResource } from "@/lib/api";
import {
  salesPositiveDecimal,
  type SalesPriceListRevision,
} from "../../../../../packages/schemas/src/sales-pricing";
import {
  salesPricingDraftInput,
  salesPricingDraftValue,
  type SalesPricingDraftKind,
  type SalesPricingDraftRevision,
  type SalesPricingDraftValue,
} from "../../../../../packages/schemas/src/sales-pricing-drafts";
import {
  PricingCurrencySelect,
  PricingDateFields,
  PricingField as Field,
  PricingReferenceChooser,
  RecordChooser,
} from "./pricing-editors";

export type PricingLocalize = (de: string, en: string) => string;
export type PricingDraftSubject = { id: string; label: string };
type GroupKind = "customerDiscountGroup" | "articleDiscountGroup";
type Derivation = Extract<SalesPricingDraftValue, { kind: "derivation" }>;
type Matrix = Extract<SalesPricingDraftValue, { kind: "matrix" }>;
type Discount = Matrix["discount"];
type AmountType = Discount["type"];
type Preview = {
  net: string;
  currency: string;
  unitCode: string;
  source: "fixed" | "derived" | "matrix" | "individual" | "non-combinable";
  revisions: Array<{ id: string; version: number }>;
};
type ArticleUnits = {
  baseUnitCode: string | null;
  unit: string;
  units: Array<{ unitCode: string; roles: string[] }>;
};

export function pricingDraftLabel(
  kind: SalesPricingDraftKind,
  L: PricingLocalize,
) {
  switch (kind) {
    case "derivation":
      return L("Listenformel", "List formula");
    case "customerDiscountGroup":
      return L("Kundenrabattgruppe", "Customer discount group");
    case "articleDiscountGroup":
      return L("Artikelrabattgruppe", "Article discount group");
    case "customerDiscountMembership":
      return L("Kundenrabatt-Zuordnung", "Customer discount assignment");
    case "articleDiscountMembership":
      return L("Artikelrabatt-Zuordnung", "Article discount assignment");
    case "matrix":
      return L("Matrixregel", "Matrix rule");
  }
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function newValue(
  kind: SalesPricingDraftKind,
  subjectId = "",
): SalesPricingDraftValue {
  const validFrom = today();
  if (kind === "derivation")
    return {
      kind,
      listId: subjectId,
      referenceListId: "",
      validFrom,
      validUntil: null,
      adjustment: { type: "percent", basisPoints: 0 },
    };
  if (kind === "matrix")
    return {
      kind,
      customerGroupId: "",
      articleGroupId: "",
      currency: "EUR",
      unitCode: "",
      validFrom,
      validUntil: null,
      priority: 0,
      combinable: false,
      discount: { type: "percent", basisPoints: 0 },
    };
  if (kind === "customerDiscountMembership")
    return { kind, customerId: subjectId, groupId: "" };
  if (kind === "articleDiscountMembership")
    return { kind, articleId: subjectId, groupId: "" };
  return { kind, code: "", name: "" };
}

function decimal(text: string) {
  return text.trim().replace(/^\+/, "").replace(",", ".");
}

function basisPoints(text: string) {
  const normalized = decimal(text);
  if (!/^-?\d{1,5}(?:\.\d{1,2})?$/.test(normalized)) return NaN;
  const [whole = "0", fraction = ""] = normalized.replace(/^-/, "").split(".");
  return (
    (normalized.startsWith("-") ? -1 : 1) *
    (Number(whole) * 100 + Number(fraction.padEnd(2, "0")))
  );
}

function percent(points: number) {
  const digits = String(Math.abs(points)).padStart(3, "0");
  const fraction = digits.slice(-2).replace(/0+$/, "");
  return `${points < 0 ? "-" : ""}${digits.slice(0, -2)}${fraction ? `.${fraction}` : ""}`;
}

function pricingAmount(type: AmountType, input: string): Discount {
  return type === "percent"
    ? { type, basisPoints: basisPoints(input) }
    : { type, net: decimal(input) };
}

function amountValue(value: SalesPricingDraftValue) {
  const amount =
    value.kind === "matrix"
      ? value.discount
      : value.kind === "derivation"
        ? value.adjustment
        : null;
  if (!amount) return "";
  return amount.type === "percent" ? percent(amount.basisPoints) : amount.net;
}

export function pricingDraftAmount(value: Derivation | Matrix) {
  const adjustment =
    value.kind === "derivation" ? value.adjustment : value.discount;
  return adjustment.type === "percent"
    ? `${percent(adjustment.basisPoints)} %`
    : `${adjustment.net}${value.kind === "matrix" ? ` ${value.currency} / ${value.unitCode}` : ""}`;
}

export function pricingDraftError(error: unknown, L: PricingLocalize) {
  if (error instanceof z.ZodError) {
    const field = error.issues[0]?.path.at(-1);
    if (field === "net" || field === "basisPoints")
      return L(
        "Bitte gib einen gültigen Betrag oder Prozentsatz ein.",
        "Enter a valid amount or percentage.",
      );
    if (field === "validUntil")
      return L(
        "Das Enddatum muss am oder nach dem Startdatum liegen.",
        "The end date must be on or after the start date.",
      );
    if (field === "code")
      return L(
        "Erlaubt sind bis zu 32 Buchstaben, Zahlen, Bindestriche und Unterstriche.",
        "Use up to 32 letters, digits, hyphens and underscores.",
      );
    return L(
      "Bitte prüfe die Eingaben und Pflichtfelder.",
      "Check the entered values and required fields.",
    );
  }
  if (error instanceof ApiError) {
    if (error.code.includes("CYCLE"))
      return L(
        "Die gewählte Referenz erzeugt eine zyklische Listenformel.",
        "The selected reference creates a list formula cycle.",
      );
    if (error.code.includes("DEPTH") || error.code.includes("LIMIT"))
      return L(
        "Die Referenzkette ist zu lang oder enthält zu viele Regeln.",
        "The reference chain is too long or contains too many rules.",
      );
    if (error.code.includes("STALE") || error.code === "VERSION_CONFLICT")
      return L(
        "Eine neuere Version ist vorhanden. Schließe den Editor, lade die aktuelle Version und prüfe deine Änderung erneut.",
        "A newer revision exists. Close the editor, reload the current revision, then review your change.",
      );
    if (error.code === "SALES_PRICING_DRAFT_IN_USE")
      return L(
        "Archiviere zuerst die aktiven Zuordnungen und Matrixregeln dieser Gruppe.",
        "Archive this group's active assignments and matrix rules first.",
      );
    if (error.code === "RETRY_CONFLICT")
      return L(
        "Die Anfrage wurde bereits mit anderen Werten verarbeitet.",
        "The request was already processed with different values.",
      );
    if (error.code.includes("CURRENCY"))
      return L(
        "Die Währungen müssen übereinstimmen.",
        "The currencies must match.",
      );
    if (error.code.includes("UNIT"))
      return L(
        "Für den Artikel oder die Regel steht diese Einheit nicht zur Verfügung.",
        "This unit is unavailable for the article or rule.",
      );
    if (error.code.includes("CONFLICT") || error.status === 409)
      return L(
        "Die Regel überschneidet sich mit einer bestehenden Regel oder Zuordnung. Prüfe Gültigkeit und Priorität.",
        "The rule overlaps with an existing rule or assignment. Check validity and priority.",
      );
    if (
      error.code.includes("POSITIVE") ||
      error.code.endsWith("PRICE_OUT_OF_RANGE")
    )
      return L(
        "Der berechnete Nettopreis muss größer als null sein.",
        "The calculated net price must be greater than zero.",
      );
    if (
      error.code.endsWith("PRICE_MISSING") ||
      error.code.endsWith("LIST_UNAVAILABLE")
    )
      return L(
        "Für Artikel, Einheit und Stichtag ist kein gültiger Referenzpreis vorhanden.",
        "No valid reference price exists for the article, unit and date.",
      );
    if (error.status === 404)
      return L(
        "Die Auswahl ist nicht verfügbar. Prüfe auch Gültigkeit und Archivstatus.",
        "The selection is unavailable. Check its dates and archive status.",
      );
    if (error.status === 403)
      return L(
        "Du hast keine Berechtigung für diese Preisfunktion.",
        "You do not have permission for this pricing feature.",
      );
    if (error.status === 429)
      return L(
        "Zu viele Anfragen. Versuche es in Kürze erneut.",
        "Too many requests. Try again shortly.",
      );
    return (
      L(
        "Die Preisregel konnte nicht verarbeitet werden.",
        "The pricing rule could not be processed.",
      ) + ` (${error.code})`
    );
  }
  return L(
    "Die Anfrage konnte nicht abgeschlossen werden.",
    "The request could not be completed.",
  );
}

function ListChooser({
  name,
  base,
  value,
  target,
  currency,
  currentLabel,
  L,
  onChange,
}: {
  name: string;
  base: string;
  value: string;
  target?: string;
  currency?: string;
  currentLabel?: string;
  L: PricingLocalize;
  onChange: (id: string) => void;
}) {
  return (
    <PricingReferenceChooser
      name={name}
      path={`${base}/sales/pricing/lists`}
      params={currency ? { currency } : undefined}
      value={value}
      currentLabel={currentLabel}
      onChange={onChange}
      required
      L={L}
      toRef={(row: SalesPriceListRevision) =>
        row.archived || row.listId === target
          ? null
          : {
              id: row.listId,
              name: `${row.name} · ${row.currency}`,
              code: row.code,
            }
      }
    />
  );
}

function GroupChooser({
  path,
  kind,
  value,
  currentLabel,
  onChange,
  L,
}: {
  path: string;
  kind: GroupKind;
  value: string;
  currentLabel?: string;
  onChange: (id: string) => void;
  L: PricingLocalize;
}) {
  return (
    <PricingReferenceChooser
      name={pricingDraftLabel(kind, L)}
      path={path}
      params={{ kind, archived: "false" }}
      value={value}
      currentLabel={currentLabel}
      onChange={onChange}
      required
      L={L}
      toRef={(row: SalesPricingDraftRevision) =>
        row.value.kind === kind
          ? { id: row.draftId, code: row.value.code, name: row.value.name }
          : null
      }
    />
  );
}

function AmountFields({
  type,
  amount,
  onType,
  onAmount,
  formula,
  L,
}: {
  type: AmountType;
  amount: string;
  onType: (type: AmountType) => void;
  onAmount: (value: string) => void;
  formula?: boolean;
  L: PricingLocalize;
}) {
  return (
    <div className="grid gap-ods-12 sm:grid-cols-2">
      <Field
        name={
          formula
            ? L("Berechnungsart", "Calculation type")
            : L("Rabattart", "Discount type")
        }
      >
        <Select
          density="compact"
          className="w-full min-w-0"
          value={type}
          onChange={(event) =>
            onType(event.target.value === "fixed" ? "fixed" : "percent")
          }
        >
          <option value="percent">{L("Prozent", "Percentage")}</option>
          <option value="fixed">
            {L("Festbetrag je Einheit", "Fixed amount per unit")}
          </option>
        </Select>
      </Field>
      <Field
        name={
          type === "percent"
            ? L("Prozentsatz (%)", "Percentage (%)")
            : L("Nettobetrag je Einheit", "Net amount per unit")
        }
      >
        <Input
          inputMode={formula ? "text" : "decimal"}
          required
          maxLength={18}
          value={amount}
          onChange={(event) => onAmount(event.target.value)}
        />
      </Field>
      {formula && (
        <p className="text-ods-label text-ods-muted-text sm:col-span-2">
          {L(
            "Minus für Abschläge, positive Werte für Aufschläge.",
            "Use a minus sign for reductions and positive values for increases.",
          )}
        </p>
      )}
    </div>
  );
}

export function PricingDraftEditor({
  base,
  kind,
  current,
  subject,
  list,
  L,
  canArchive,
  onClose,
  onSave,
}: {
  base: string;
  kind: SalesPricingDraftKind;
  current: SalesPricingDraftRevision | null;
  subject?: PricingDraftSubject;
  list?: SalesPriceListRevision;
  L: PricingLocalize;
  canArchive: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  const path = `${base}/sales/pricing/drafts`;
  const [entryId] = useState(() => current?.draftId ?? crypto.randomUUID());
  const [value, setValue] = useState(
    () => current?.value ?? newValue(kind, subject?.id ?? list?.listId),
  );
  const [amount, setAmount] = useState(() =>
    current ? amountValue(current.value) : "",
  );
  const [archived, setArchived] = useState(current?.archived ?? false);
  const [reason, setReason] = useState("");
  const [articleId, setArticleId] = useState("");
  const [unitCode, setUnitCode] = useState("");
  const [on, setOn] = useState(
    value.kind === "derivation" || value.kind === "matrix"
      ? value.validFrom
      : today(),
  );
  const [quantity, setQuantity] = useState("1");
  const [baseNet, setBaseNet] = useState("");
  const [baseCombinable, setBaseCombinable] = useState(true);
  const [individualType, setIndividualType] = useState<AmountType | "">("");
  const [individualAmount, setIndividualAmount] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const lastRequest = useRef<{ payload: string; id: string } | null>(null);
  const articlePath =
    value.kind === "derivation" && articleId
      ? `${base}/inventory/articles/${articleId}`
      : null;
  const article = useResource<ArticleUnits>(articlePath);
  const articleData =
    articlePath && article.path === articlePath ? article.data : null;
  const saleUnits = articleData
    ? [
        ...new Set([
          articleData.baseUnitCode ?? articleData.unit,
          ...articleData.units
            .filter((unit) => unit.roles.includes("sale"))
            .map((unit) => unit.unitCode),
        ]),
      ]
    : [];
  const unitsPath =
    value.kind === "matrix" && !current ? `${base}/inventory/units` : null;
  const units = useResource<{ items: Array<{ code: string; label: string }> }>(
    unitsPath,
  );

  function clearFeedback() {
    setError("");
    setPreview(null);
  }

  function update(next: SalesPricingDraftValue) {
    if (
      (value.kind === "matrix" || value.kind === "derivation") &&
      (next.kind === "matrix" || next.kind === "derivation") &&
      on === value.validFrom &&
      next.validFrom !== value.validFrom
    )
      setOn(next.validFrom);
    setValue(next);
    clearFeedback();
  }

  function adjustmentType(next: AmountType) {
    if (value.kind !== "derivation" && value.kind !== "matrix") return;
    setAmount("");
    const empty = pricingAmount(next, "");
    update(
      value.kind === "matrix"
        ? { ...value, discount: empty }
        : { ...value, adjustment: empty },
    );
  }

  function candidate() {
    return value.kind === "matrix"
      ? { ...value, discount: pricingAmount(value.discount.type, amount) }
      : value.kind === "derivation"
        ? { ...value, adjustment: pricingAmount(value.adjustment.type, amount) }
        : value;
  }

  async function run(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    clearFeedback();
    try {
      await task();
    } catch (problem) {
      setError(pricingDraftError(problem, L));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const fields = {
        draftId: entryId,
        expectedVersion: current?.version ?? null,
        archived,
        reason,
        value: candidate(),
      };
      const payload = JSON.stringify(fields);
      if (lastRequest.current?.payload !== payload)
        lastRequest.current = { payload, id: crypto.randomUUID() };
      const input = salesPricingDraftInput.parse({
        ...fields,
        requestId: lastRequest.current.id,
      });
      await post<SalesPricingDraftRevision>(path, input);
      onSave();
    });
  }

  function review() {
    void run(async () => {
      const parsed = salesPricingDraftValue.parse(candidate());
      const draftId = current?.draftId;
      const date = z.iso.date().parse(on);
      if (parsed.kind === "derivation") {
        const payload = {
          value: parsed,
          draftId,
          on: date,
          articleId: z.uuid().parse(articleId),
          unitCode: z
            .string()
            .min(1)
            .parse(unitCode || saleUnits[0]),
          quantity: salesPositiveDecimal.parse(decimal(quantity)),
        };
        setPreview(await post<Preview>(`${path}/preview`, payload));
      } else if (parsed.kind === "matrix") {
        const optionalDiscount = individualType
          ? pricingAmount(individualType, individualAmount)
          : undefined;
        if (optionalDiscount?.type === "percent")
          z.int().min(0).max(9999).parse(optionalDiscount.basisPoints);
        if (optionalDiscount?.type === "fixed")
          z.string()
            .regex(/^\d{1,10}(?:\.\d{1,6})?$/)
            .parse(optionalDiscount.net);
        setPreview(
          await post<Preview>(`${path}/preview`, {
            value: parsed,
            draftId,
            on: date,
            currency: parsed.currency,
            unitCode: parsed.unitCode,
            baseNet: salesPositiveDecimal.parse(decimal(baseNet)),
            baseCombinable,
            individualDiscount: optionalDiscount,
          }),
        );
      }
    });
  }

  const title = pricingDraftLabel(kind, L);
  const hasPreview = value.kind === "derivation" || value.kind === "matrix";
  return (
    <Modal
      wide
      title={
        current
          ? L(`${title} bearbeiten`, `Edit ${title.toLowerCase()}`)
          : L(`${title} anlegen`, `Create ${title.toLowerCase()}`)
      }
      description={L(
        "Entwurf · ohne Wirkung auf Aufträge und Angebote",
        "Draft · does not affect orders and offers",
      )}
      onClose={() => {
        if (!lock.current) onClose();
      }}
    >
      <form className="grid min-w-0 gap-ods-16" onSubmit={save} aria-busy={busy}>
        <fieldset className="grid min-w-0 gap-ods-16" disabled={busy}>
          {(value.kind === "customerDiscountGroup" ||
            value.kind === "articleDiscountGroup") && (
            <div className="grid gap-ods-12 sm:grid-cols-2">
              <Field name={L("Code", "Code")}>
                <Input
                  value={value.code}
                  maxLength={32}
                  required
                  readOnly={Boolean(current)}
                  onChange={(event) =>
                    update({ ...value, code: event.target.value })
                  }
                />
              </Field>
              <Field name={L("Name", "Name")}>
                <Input
                  value={value.name}
                  maxLength={160}
                  required
                  onChange={(event) =>
                    update({ ...value, name: event.target.value })
                  }
                />
              </Field>
            </div>
          )}
          {(value.kind === "customerDiscountMembership" ||
            value.kind === "articleDiscountMembership") && (
            <>
              {subject ? (
                <p>{subject.label}</p>
              ) : value.kind === "customerDiscountMembership" ? (
                <fieldset disabled={Boolean(current)} className="min-w-0">
                  <RecordChooser
                    L={L}
                    name={L("Kunde", "Customer")}
                    path={`${base}/sales/customers`}
                    value={value.customerId}
                    currentLabel={current?.labels?.customer}
                    params={{ active: "true" }}
                    required
                    onChange={(customerId) => update({ ...value, customerId })}
                  />
                </fieldset>
              ) : (
                <fieldset disabled={Boolean(current)} className="min-w-0">
                  <RecordChooser
                    L={L}
                    name={L("Artikel / Variante", "Article / variant")}
                    path={`${base}/inventory/articles`}
                    value={value.articleId}
                    currentLabel={current?.labels?.article}
                    params={{ salesEnabled: "true" }}
                    required
                    onChange={(articleId) => update({ ...value, articleId })}
                  />
                </fieldset>
              )}
              <GroupChooser
                path={path}
                L={L}
                kind={
                  value.kind === "customerDiscountMembership"
                    ? "customerDiscountGroup"
                    : "articleDiscountGroup"
                }
                value={value.groupId}
                currentLabel={
                  current?.value.kind === "customerDiscountMembership"
                    ? current.labels?.customerGroup
                    : current?.labels?.articleGroup
                }
                onChange={(groupId) => update({ ...value, groupId })}
              />
            </>
          )}
          {value.kind === "derivation" && (
            <>
              {list ? (
                <p>
                  <strong>{L("Zielliste", "Target list")}</strong> · {list.code}{" "}
                  · {list.name} · {list.currency}
                </p>
              ) : (
                <fieldset disabled={Boolean(current)} className="min-w-0">
                  <ListChooser
                    base={base}
                    name={L("Zielliste", "Target list")}
                    value={value.listId}
                    currentLabel={current?.labels?.list}
                    L={L}
                    onChange={(listId) =>
                      update({ ...value, listId, referenceListId: "" })
                    }
                  />
                </fieldset>
              )}
              <ListChooser
                base={base}
                name={L("Referenzpreisliste", "Reference price list")}
                value={value.referenceListId}
                currentLabel={current?.labels?.referenceList}
                target={value.listId}
                L={L}
                currency={list?.currency}
                onChange={(referenceListId) =>
                  update({ ...value, referenceListId })
                }
              />
            </>
          )}
          {value.kind === "matrix" && (
            <>
              {current ? (
                <dl className="grid min-w-0 gap-ods-8 rounded-ods-control border border-border p-[var(--ods-space-12)] sm:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-ods-label text-ods-muted-text">
                      {pricingDraftLabel("customerDiscountGroup", L)}
                    </dt>
                    <dd className="[overflow-wrap:anywhere]">
                      {current.labels?.customerGroup ?? value.customerGroupId}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-ods-label text-ods-muted-text">
                      {pricingDraftLabel("articleDiscountGroup", L)}
                    </dt>
                    <dd className="[overflow-wrap:anywhere]">
                      {current.labels?.articleGroup ?? value.articleGroupId}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-ods-label text-ods-muted-text">
                      {L("Währung / Verkaufseinheit", "Currency / sales unit")}
                    </dt>
                    <dd className="[overflow-wrap:anywhere]">
                      {value.currency} / {value.unitCode}
                    </dd>
                  </div>
                </dl>
              ) : (
                <div className="grid min-w-0 gap-ods-12 sm:grid-cols-2">
                  <GroupChooser
                    path={path}
                    kind="customerDiscountGroup"
                    L={L}
                    value={value.customerGroupId}
                    onChange={(customerGroupId) =>
                      update({ ...value, customerGroupId })
                    }
                  />
                  <GroupChooser
                    path={path}
                    kind="articleDiscountGroup"
                    L={L}
                    value={value.articleGroupId}
                    onChange={(articleGroupId) =>
                      update({ ...value, articleGroupId })
                    }
                  />
                  <Field name={L("Währung", "Currency")}>
                    <PricingCurrencySelect
                      value={value.currency}
                      onChange={(currency) => update({ ...value, currency })}
                    />
                  </Field>
                  <Field name={L("Verkaufseinheit", "Sales unit")}>
                    <Input
                      required
                      list="pricing-matrix-unit-codes"
                      value={value.unitCode}
                      maxLength={32}
                      onChange={(event) =>
                        update({ ...value, unitCode: event.target.value })
                      }
                    />
                  </Field>
                  <datalist id="pricing-matrix-unit-codes">
                    {units.path === unitsPath &&
                      units.data?.items.map((unit) => (
                        <option key={unit.code} value={unit.code}>
                          {unit.label}
                        </option>
                      ))}
                  </datalist>
                </div>
              )}
              <div className="grid items-end gap-ods-12 sm:grid-cols-2">
                <Field name={L("Priorität", "Priority")}>
                  <Input
                    type="number"
                    min={-10000}
                    max={10000}
                    value={value.priority}
                    onChange={(event) =>
                      update({
                        ...value,
                        priority: event.currentTarget.valueAsNumber,
                      })
                    }
                  />
                </Field>
                <label className="flex min-h-[var(--ods-mobile-touch-target)] items-center gap-ods-8">
                  <Checkbox
                    density="compact"
                    checked={value.combinable}
                    onChange={(event) =>
                      update({ ...value, combinable: event.target.checked })
                    }
                  />
                  {L(
                    "Mit Mengenrabatt kombinierbar",
                    "Can combine with quantity discount",
                  )}
                </label>
              </div>
            </>
          )}
          {(value.kind === "derivation" || value.kind === "matrix") && (
            <>
              <AmountFields
                L={L}
                formula={value.kind === "derivation"}
                type={
                  value.kind === "derivation"
                    ? value.adjustment.type
                    : value.discount.type
                }
                amount={amount}
                onType={adjustmentType}
                onAmount={(next) => {
                  setAmount(next);
                  clearFeedback();
                }}
              />
              <PricingDateFields
                L={L}
                draft={value}
                update={(partial) => update({ ...value, ...partial })}
              />
            </>
          )}
          {current && canArchive && (
            <label className="flex min-h-[var(--ods-mobile-touch-target)] items-center gap-ods-8">
              <Checkbox
                density="compact"
                checked={archived}
                onChange={(event) => {
                  setArchived(event.target.checked);
                  clearFeedback();
                }}
              />
              {L("Archivieren", "Archive")}
            </label>
          )}
          {hasPreview && !archived && (
            <fieldset className="grid min-w-0 gap-ods-12 rounded-ods-control border border-border p-[var(--ods-space-12)]">
              <legend className="px-[var(--ods-space-4)] [font-weight:var(--ods-weight-medium)]">
                {L("Preisvorschau", "Price preview")}
              </legend>
              {value.kind === "derivation" && (
                <>
                  <RecordChooser
                    name={L("Artikel für Vorschau", "Preview article")}
                    path={`${base}/inventory/articles`}
                    value={articleId}
                    params={{ salesEnabled: "true" }}
                    onChange={(id) => {
                      setArticleId(id);
                      setUnitCode("");
                      clearFeedback();
                    }}
                    L={L}
                  />
                  {article.errorPath === articlePath && article.error && (
                    <Alert kind="error">
                      {pricingDraftError(article.error, L)}
                    </Alert>
                  )}
                  <div className="grid gap-ods-12 sm:grid-cols-2">
                    <Field name={L("Vorschau-Einheit", "Preview unit")}>
                      <Select
                        density="compact"
                        className="w-full min-w-0"
                        value={unitCode || saleUnits[0] || ""}
                        onChange={(event) => {
                          setUnitCode(event.target.value);
                          clearFeedback();
                        }}
                      >
                        {!saleUnits.length && (
                          <option value="">
                            {articlePath && article.loading
                              ? L(
                                  "Einheiten werden geladen …",
                                  "Loading sales units…",
                                )
                              : L("Artikel auswählen", "Select an article")}
                          </option>
                        )}
                        {saleUnits.map((unit) => (
                          <option key={unit}>{unit}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field name={L("Vorschau-Menge", "Preview quantity")}>
                      <Input
                        value={quantity}
                        inputMode="decimal"
                        maxLength={17}
                        onChange={(event) => {
                          setQuantity(event.target.value);
                          clearFeedback();
                        }}
                      />
                    </Field>
                  </div>
                </>
              )}
              {value.kind === "matrix" && (
                <>
                  <div className="grid items-end gap-ods-12 sm:grid-cols-2">
                    <Field
                      name={L(
                        "Netto-Basispreis je Einheit",
                        "Base net price per unit",
                      )}
                    >
                      <Input
                        value={baseNet}
                        inputMode="decimal"
                        maxLength={17}
                        onChange={(event) => {
                          setBaseNet(event.target.value);
                          clearFeedback();
                        }}
                      />
                    </Field>
                    <label className="flex min-h-[var(--ods-mobile-touch-target)] items-center gap-ods-8">
                      <Checkbox
                        density="compact"
                        checked={baseCombinable}
                        onChange={(event) => {
                          setBaseCombinable(event.target.checked);
                          clearFeedback();
                        }}
                      />
                      {L(
                        "Basispreis ist rabattierbar",
                        "Base price allows discounts",
                      )}
                    </label>
                  </div>
                  <div className="grid gap-ods-12 sm:grid-cols-2">
                    <Field
                      name={L(
                        "Individueller Rabatt zur Vorschau",
                        "Individual discount for preview",
                      )}
                    >
                      <Select
                        density="compact"
                        className="w-full min-w-0"
                        value={individualType}
                        onChange={(event) => {
                          const next = event.target.value;
                          setIndividualType(
                            next === "percent" || next === "fixed" ? next : "",
                          );
                          setIndividualAmount("");
                          clearFeedback();
                        }}
                      >
                        <option value="">
                          {L(
                            "Kein individueller Rabatt",
                            "No individual discount",
                          )}
                        </option>
                        <option value="percent">
                          {L("Prozent", "Percentage")}
                        </option>
                        <option value="fixed">
                          {L("Festbetrag", "Fixed amount")}
                        </option>
                      </Select>
                    </Field>
                    {individualType && (
                      <Field
                        name={L(
                          "Individueller Rabattwert",
                          "Individual discount amount",
                        )}
                      >
                        <Input
                          value={individualAmount}
                          inputMode="decimal"
                          maxLength={17}
                          onChange={(event) => {
                            setIndividualAmount(event.target.value);
                            clearFeedback();
                          }}
                        />
                      </Field>
                    )}
                  </div>
                </>
              )}
              <DateField
                label={L("Vorschau-Stichtag", "Preview date")}
                locale={L("de", "en") === "de" ? "de" : "en"}
                density="compact"
                value={on}
                onChange={(event) => {
                  setOn(event.currentTarget.value);
                  clearFeedback();
                }}
              />
              <div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={review}
                  disabled={
                    value.kind === "derivation" && saleUnits.length === 0
                  }
                >
                  {L("Preis berechnen", "Calculate price")}
                </Button>
              </div>
              {preview && <PreviewResult result={preview} L={L} />}
            </fieldset>
          )}
          <Field name={L("Änderungsgrund", "Reason for change")}>
            <Input
              value={reason}
              required
              maxLength={300}
              onChange={(event) => {
                setReason(event.target.value);
                setError("");
              }}
            />
          </Field>
          {error && <Alert kind="error">{error}</Alert>}
          <div className="flex flex-wrap gap-ods-8">
            <Button type="submit">
              {L("Entwurf speichern", "Save draft")}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              {L("Schließen", "Close")}
            </Button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

function PreviewResult({ result, L }: { result: Preview; L: PricingLocalize }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    element.current?.scrollIntoView({ block: "nearest" });
  }, [result]);
  const label = {
    fixed: L("Festpreis der Zielliste", "Fixed price in the target list"),
    derived: L("Abgeleiteter Preis", "Derived price"),
    matrix: L("Rabattmatrix", "Discount matrix"),
    individual: L("Individueller Rabatt", "Individual discount"),
    "non-combinable": L("Unveränderter Basispreis", "Unchanged base price"),
  };
  return (
    <div ref={element}>
      <Alert>
        <p>
          <strong>
            {result.net} {result.currency} / {result.unitCode}
          </strong>{" "}
          · {label[result.source]}
        </p>
        {result.revisions.length > 0 && (
          <details className="mt-[var(--ods-space-4)]">
            <summary>{L("Verwendete Revisionen", "Source revisions")}</summary>
            <ul className="mt-[var(--ods-space-4)] text-ods-label">
              {result.revisions.map(({ id, version }) => (
                <li className="break-all" key={id}>
                  {L("Version", "Revision")} {version} · {id}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Alert>
    </div>
  );
}
