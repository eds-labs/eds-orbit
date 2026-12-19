"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Input, Modal } from "@/components/ui/primitives";
import { GovernedPriceActions } from "./sales-price-review";
import { ApiError, post, useResource } from "@/lib/api";
import {
  salesPriceCurrency,
  salesPriceListInput,
  salesPriceRuleInput,
  type SalesPriceListInput,
  type SalesPriceListRevision,
  type SalesPriceRuleInput,
  type SalesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing";

type Currency = SalesPriceListInput["currency"];
type RuleValue = SalesPriceRuleInput["value"];
type Localize = (de: string, en: string) => string;
type Ref = { id: string; name: string; code?: string; sku?: string };
type Article = {
  baseUnitCode: string | null;
  unit: string;
  units: { unitCode: string; roles: string[] }[];
};

export const pricingControl =
  "min-h-11 w-full rounded border border-border bg-background px-2";
const control = pricingControl;
const dateNow = () => new Date().toISOString().slice(0, 10);
const decimal = (value: string) => value.trim().replace(",", ".");
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function PricingField({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  return (
    <label className="grid min-w-0 gap-1">
      <span>{name}</span>
      {children}
    </label>
  );
}
const Field = PricingField;

export function PricingCurrencySelect({
  value,
  onChange,
}: {
  value: Currency;
  onChange: (value: Currency) => void;
}) {
  return (
    <select
      className={control}
      value={value}
      onChange={(event) =>
        onChange(salesPriceCurrency.parse(event.target.value))
      }
    >
      {salesPriceCurrency.options.map((code) => (
        <option key={code}>{code}</option>
      ))}
    </select>
  );
}

function nativeRef(row: Ref) {
  return row;
}

export function RecordChooser(props: {
  name: string;
  path: string;
  value: string;
  onChange: (id: string) => void;
  L: Localize;
  required?: boolean;
  params?: Record<string, string>;
  currentLabel?: string;
}) {
  return <PricingReferenceChooser {...props} toRef={nativeRef} />;
}

export function PricingReferenceChooser<T>({
  name,
  path,
  value,
  onChange,
  L,
  toRef,
  required,
  params,
  currentLabel,
}: {
  name: string;
  path: string;
  value: string;
  onChange: (id: string) => void;
  L: Localize;
  toRef: (row: T) => Ref | null;
  required?: boolean;
  params?: Record<string, string>;
  currentLabel?: string;
}) {
  const [query, setQuery] = useState("");
  const endpoint =
    path +
    "?" +
    new URLSearchParams({
      ...(query.trim() ? { q: query.trim() } : {}),
      page: "1",
      pageSize: "20",
      ...params,
    });
  const result = useResource<{ items: T[] }>(endpoint);
  const items =
    result.path === endpoint
      ? (result.data?.items ?? []).flatMap((row) => {
          const reference = toRef(row);
          return reference ? [reference] : [];
        })
      : [];
  return (
    <div className="grid gap-2">
      <Field name={L(`${name} suchen`, `Search ${name.toLowerCase()}`)}>
        <Input
          maxLength={120}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </Field>
      <Field name={name}>
        <select
          className={`${control} min-w-0`}
          required={required}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">
            {result.loading
              ? L("Lädt …", "Loading…")
              : L("Bitte wählen", "Select")}
          </option>
          {value && !items.some(({ id }) => id === value) && (
            <option value={value}>
              {currentLabel ?? L("Aktuelle Auswahl", "Current selection")}
            </option>
          )}
          {items.map(({ id, name, sku, code }) => (
            <option key={id} value={id}>
              {[sku ?? code, name].filter(Boolean).join(" · ")}
            </option>
          ))}
        </select>
      </Field>
      {result.errorPath === endpoint && (
        <Alert kind="error">{result.error?.message}</Alert>
      )}
    </div>
  );
}

function RevisionActions({
  L,
  owner,
  busy,
  reviewed,
  reviewUnavailable = false,
  close,
  publish,
}: {
  L: Localize;
  owner: boolean;
  busy: boolean;
  reviewed: boolean;
  reviewUnavailable?: boolean;
  close: () => void;
  publish: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="submit"
        variant={reviewed ? "outline" : "default"}
        disabled={busy || reviewUnavailable}
      >
        {L("Änderung prüfen", "Review change")}
      </Button>
      {owner && reviewed && (
        <Button type="button" disabled={busy} onClick={publish}>
          {L("Version freigeben", "Publish revision")}
        </Button>
      )}
      <Button variant="ghost" type="button" disabled={busy} onClick={close}>
        {L("Schließen", "Close")}
      </Button>
    </div>
  );
}

export function PriceListEditor({
  path,
  current,
  owner,
  L,
  onClose,
  onPublish,
}: {
  path: string;
  current: SalesPriceListRevision | null;
  owner: boolean;
  L: Localize;
  onClose: () => void;
  onPublish: (row: SalesPriceListRevision) => void;
}) {
  const [draft, setDraft] = useState<SalesPriceListInput>(() => ({
    listId: current?.listId ?? crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    expectedVersion: current?.version ?? null,
    code: current?.code ?? "",
    name: current?.name ?? "",
    currency: current?.currency ?? "EUR",
    standard: current?.standard ?? false,
    validFrom: dateNow(),
    validUntil:
      current?.validUntil && current.validUntil >= dateNow()
        ? current.validUntil
        : null,
    archived: current?.archived ?? false,
  }));
  const [validated, setValidated] = useState<SalesPriceListInput | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function update(partial: Partial<SalesPriceListInput>) {
    setDraft({ ...draft, ...partial });
    setValidated(null);
    setError("");
  }
  async function review(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setValidated(null);
    try {
      const input = salesPriceListInput.parse(draft);
      await post(`${path}/preview`, input);
      setValidated(input);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  async function publish() {
    if (!validated) return;
    setBusy(true);
    setError("");
    try {
      onPublish(
        await post<SalesPriceListRevision>(`${path}/publish`, validated),
      );
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={
        current
          ? L("Preislistenversion bearbeiten", "Edit price list revision")
          : L("Preisliste anlegen", "Create price list")
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form className="grid gap-3" onSubmit={(event) => void review(event)}>
        <Field name={L("Listencode", "List code")}>
          <Input
            required
            maxLength={32}
            readOnly={Boolean(current)}
            value={draft.code}
            onChange={(event) => update({ code: event.target.value })}
          />
        </Field>
        <Field name={L("Name", "Name")}>
          <Input
            required
            maxLength={160}
            value={draft.name}
            onChange={(event) => update({ name: event.target.value })}
          />
        </Field>
        {current ? (
          <p>
            {L("Währung", "Currency")} · {current.currency}
          </p>
        ) : (
          <Field name={L("Währung", "Currency")}>
            <PricingCurrencySelect
              value={draft.currency}
              onChange={(currency) => update({ currency })}
            />
          </Field>
        )}
        {!current && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.standard}
              onChange={(event) => update({ standard: event.target.checked })}
            />
            {L(
              "Standardpreisliste dieser Währung",
              "Default price list for this currency",
            )}
          </label>
        )}
        <DateFields L={L} draft={draft} update={update} />
        {current && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.archived}
              onChange={(event) => update({ archived: event.target.checked })}
            />
            {L("Archivieren", "Archive")}
          </label>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        {validated && (
          <Alert>
            {L("Geprüfte Version", "Reviewed revision")}{" "}
            {1 + (validated.expectedVersion ?? 0)} · {validated.name} ·{" "}
            {validated.currency}
          </Alert>
        )}
        <RevisionActions
          {...{ L, owner, busy }}
          reviewed={Boolean(validated)}
          close={onClose}
          publish={() => void publish()}
        />
      </form>
    </Modal>
  );
}

export function PricingDateFields({
  L,
  draft,
  update,
}: {
  L: Localize;
  draft: Pick<SalesPriceListInput, "validFrom" | "validUntil">;
  update: (
    values: Partial<Pick<SalesPriceListInput, "validFrom" | "validUntil">>,
  ) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field name={L("Gültig ab (UTC)", "Effective from (UTC)")}>
        <Input
          type="date"
          required
          value={draft.validFrom}
          onChange={(event) => update({ validFrom: event.target.value })}
        />
      </Field>
      <Field name={L("Gültig bis einschließlich", "Valid through")}>
        <Input
          type="date"
          min={draft.validFrom}
          value={draft.validUntil ?? ""}
          onChange={(event) =>
            update({ validUntil: event.target.value || null })
          }
        />
      </Field>
    </div>
  );
}
const DateFields = PricingDateFields;

function defaultValue(kind: RuleValue["kind"]): RuleValue {
  switch (kind) {
    case "price":
      return {
        kind,
        net: "",
        campaign: false,
        combinable: false,
        convert: false,
      };
    case "floor":
    case "retail":
      return { kind, net: "", convert: false };
    case "discount":
      return { kind, discount: { type: "percent", basisPoints: 100 } };
    case "assignment":
      return { kind, exclusive: false };
  }
}

export function priceKindLabel(kind: RuleValue["kind"], L: Localize) {
  switch (kind) {
    case "price":
      return L("Verkaufspreis", "Sales price");
    case "floor":
      return L("Mindestverkaufspreis", "Minimum sales price");
    case "retail":
      return L("UVP", "Recommended retail price");
    case "discount":
      return L("Kundenrabatt", "Customer discount");
    case "assignment":
      return L("Preislistenzuordnung", "Price list assignment");
  }
}

export function pricingValueText(value: RuleValue) {
  if ("net" in value) return value.net;
  if (value.kind === "assignment") return null;
  return value.discount.type === "fixed"
    ? value.discount.net
    : percent(value.discount.basisPoints);
}

function percent(basisPoints: number) {
  const digits = String(basisPoints).padStart(3, "0");
  return digits.slice(0, -2) + "." + digits.slice(-2) + "%";
}

export function PriceRuleEditor({
  endpoint,
  list,
  selected,
  conditions,
  subject,
  articleId,
  lockedArticle,
  variantGroup,
  initialKind,
  initialCurrency,
  assignmentOnly = false,
  fixedOnly = false,
  onDraftStateChange,
  fullEditorLink,
  owner,
  L,
  onPublish,
  onClose,
}: {
  endpoint: string;
  list: SalesPriceListRevision | null;
  selected: SalesPriceRuleRevision | null;
  conditions: boolean;
  subject?: { scope: "customer" | "group"; id: string };
  articleId?: string;
  lockedArticle?: { id: string; label: string };
  variantGroup?: { id: string; label: string; baseUnitCode: string };
  initialKind?: RuleValue["kind"];
  initialCurrency?: Currency;
  assignmentOnly?: boolean;
  fixedOnly?: boolean;
  onDraftStateChange?: (state: { dirty: boolean; saving: boolean }) => void;
  fullEditorLink?: ReactNode;
  owner: boolean;
  L: Localize;
  onPublish: (row: SalesPriceRuleRevision) => void;
  onClose: () => void;
}) {
  const { project } = useWorkspace();
  const base = `/projects/${project.id}`;
  const defaultKind = initialKind ?? (assignmentOnly
    ? "assignment"
    : !conditions && !list
      ? "retail"
      : "price");
  const [draft, setDraft] = useState<SalesPriceRuleInput>(() => ({
    scope: conditions
      ? (subject?.scope ?? "customer")
      : list
        ? "list"
        : "standard",
    currency: list?.currency ?? initialCurrency ?? "EUR",
    articleId: variantGroup ? null : (lockedArticle?.id ?? articleId ?? null),
    ...(variantGroup && { variantGroupId: variantGroup.id }),
    unitCode: variantGroup?.baseUnitCode ?? null,
    listId: list?.listId ?? null,
    customerId: subject?.scope === "customer" ? subject.id : null,
    groupId: subject?.scope === "group" ? subject.id : null,
    ...(selected
      ? {
          scope: selected.scope,
          currency: selected.currency,
          articleId: selected.articleId,
          variantGroupId: selected.variantGroupId,
          unitCode: selected.unitCode,
          listId: selected.listId,
          customerId: selected.customerId,
          groupId: selected.groupId,
        }
      : {}),
    ruleId: selected?.ruleId ?? crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    expectedVersion: selected?.version ?? null,
    priority: selected?.priority ?? 0,
    validFrom: dateNow(),
    validUntil:
      selected?.validUntil && selected.validUntil >= dateNow()
        ? selected.validUntil
        : null,
    archived: selected?.archived ?? false,
    value: selected?.value ?? defaultValue(defaultKind),
  }));
  const value = draft.value;
  const [reviewed, setReviewed] = useState<SalesPriceRuleInput | null>(null);
  const [governed, setGoverned] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    onDraftStateChange?.({ dirty, saving: busy });
  }, [busy, dirty, onDraftStateChange]);
  const [listSearch, setListSearch] = useState("");
  const articlePath = !fixedOnly && draft.articleId
    ? `${base}/inventory/articles/${draft.articleId}`
    : null;
  const article = useResource<Article>(articlePath);
  const currentArticle = articlePath === article.path ? article.data : null;
  const isAssignment = value.kind === "assignment";
  const isDiscount = value.kind === "discount";
  const requiresPosition = !isDiscount || value.discount.type === "fixed";
  const hasUnit =
    !isAssignment && (requiresPosition || Boolean(draft.articleId));
  const units = currentArticle
    ? [
        currentArticle.baseUnitCode ?? currentArticle.unit,
        ...currentArticle.units
          .filter(({ roles }) => roles.includes("sale"))
          .map(({ unitCode }) => unitCode),
      ]
    : [];
  const listParams = new URLSearchParams({
    currency: draft.currency,
    on: draft.validFrom,
    pageSize: "50",
  });
  if (listSearch.trim()) listParams.set("q", listSearch.trim());
  const listsPath =
    isAssignment && !selected && draft.validFrom
      ? `${base}/sales/pricing/lists?${listParams}`
      : null;
  const lists = useResource<{ items: SalesPriceListRevision[] }>(listsPath);
  const listChoices = lists.path === listsPath ? (lists.data?.items ?? []) : [];
  const [selectedList, setSelectedList] =
    useState<SalesPriceListRevision | null>(null);
  const reviewUnavailable =
    !selected &&
    ((draft.scope === "customer" && !draft.customerId) ||
      (draft.scope === "group" && !draft.groupId) ||
      (isAssignment && !draft.listId) ||
      (!isAssignment &&
        requiresPosition &&
        ((!draft.articleId && !draft.variantGroupId) || !(draft.unitCode ?? units[0]))));

  function update(partial: Partial<SalesPriceRuleInput>) {
    setDirty(true);
    setDraft({ ...draft, ...partial });
    setReviewed(null);
    setGoverned(false);
    setError("");
  }
  function assignmentError(error: unknown) {
    if (!(error instanceof ApiError)) return errorText(error);
    if (fixedOnly && error.code === "VERSION_CONFLICT")
      return L(
        "Der Festpreis wurde geändert. Schließe den Dialog und prüfe die aktuelle Revision.",
        "The fixed price changed. Close this dialog and review the current revision.",
      );
    if (!isAssignment) return errorText(error);
    if (error.code === "VERSION_CONFLICT")
      return L(
        "Die Zuordnung wurde geändert. Schließe den Editor, lade die Ansicht neu und prüfe die aktuelle Version.",
        "The assignment has changed. Close the editor, reload the view, and review the current revision.",
      );
    if (error.status === 409)
      return L(
        "Die Zuordnung steht im Konflikt mit einer bestehenden Änderung. Prüfe Gültigkeit und Priorität.",
        "The assignment conflicts with an existing change. Check its dates and priority.",
      );
    if (error.status === 404)
      return L(
        "Die Preisliste oder Zuordnung ist für das gewählte Datum nicht verfügbar.",
        "The price list or assignment is unavailable for the selected date.",
      );
    if (error.status === 403)
      return L(
        "Die Preislistenzuordnung ist nicht erlaubt.",
        "This price list assignment is not permitted.",
      );
    return errorText(error);
  }

  function changeKind(kind: RuleValue["kind"]) {
    update({
      value: defaultValue(kind),
      listId: list?.listId ?? null,
      ...(kind === "assignment" ? { articleId: null, unitCode: null } : {}),
    });
  }
  async function review(event: FormEvent) {
    event.preventDefault();
    if (reviewUnavailable || (fixedOnly && !dirty)) return;
    setBusy(true);
    setError("");
    setReviewed(null);
    setGoverned(false);
    try {
      const input = salesPriceRuleInput.parse({
        ...draft,
        unitCode: hasUnit
          ? (draft.unitCode ?? (requiresPosition ? (units[0] ?? null) : null))
          : null,
      });
      await post(`${endpoint}/preview`, input);
      setReviewed(input);
    } catch (error) {
      setError(assignmentError(error));
    } finally {
      setBusy(false);
    }
  }
  async function publish() {
    if (!reviewed) return;
    setBusy(true);
    setError("");
    try {
      onPublish(
        await post<SalesPriceRuleRevision>(`${endpoint}/publish`, reviewed),
      );
    } catch (error) {
      if (error instanceof ApiError && error.code === "SALES_MARGIN_REVIEW_REQUIRED") {
        setGoverned(true);
      } else if (fixedOnly && error instanceof ApiError && error.code === "VERSION_CONFLICT") {
        setError(assignmentError(error));
        setReviewed(null);
      } else {
        setError(assignmentError(error));
      }
    } finally {
      setBusy(false);
    }
  }
  const kinds: RuleValue["kind"][] = conditions
    ? draft.scope === "customer"
      ? lockedArticle ? ["price", "discount"] : ["price", "discount", "assignment"]
      : lockedArticle ? ["price"] : ["price", "assignment"]
    : list
      ? ["price"]
      : ["retail", "floor"];

  return (
    <Modal
      wide
      title={
        fixedOnly ? L("Festpreis bearbeiten", "Edit fixed price") :
        assignmentOnly
          ? selected
            ? L("Preislistenzuordnung bearbeiten", "Edit price list assignment")
            : L("Preisliste zuordnen", "Assign price list")
          : selected
            ? L("Preisversion bearbeiten", "Edit price revision")
            : L("Preisregel anlegen", "Create price rule")
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form className="grid gap-3" onSubmit={(event) => void review(event)}>
        {conditions && !selected && !subject && (
          <Field name={L("Geltungsbereich", "Scope")}>
            <select
              className={control}
              value={draft.scope}
              onChange={(event) =>
                update({
                  scope: event.target.value === "group" ? "group" : "customer",
                  customerId: null,
                  groupId: null,
                  value: defaultValue(defaultKind),
                  listId: null,
                })
              }
            >
              <option value="customer">{L("Kunde", "Customer")}</option>
              <option value="group">
                {L("Kundengruppe", "Customer group")}
              </option>
            </select>
          </Field>
        )}
        {conditions &&
          !selected &&
          !subject &&
          (draft.scope === "customer" ? (
            <RecordChooser
              L={L}
              name={L("Kunde", "Customer")}
              path={`${base}/sales/customers`}
              params={{ active: "true" }}
              value={draft.customerId ?? ""}
              onChange={(id) => update({ customerId: id || null })}
            />
          ) : (
            <RecordChooser
              L={L}
              name={L("Kundengruppe", "Customer group")}
              path={`${base}/sales/customer-groups`}
              params={{ active: "true" }}
              value={draft.groupId ?? ""}
              onChange={(id) => update({ groupId: id || null })}
            />
          ))}
        {selected ? (
          <p>
            {priceKindLabel(value.kind, L)} · {selected.currency} ·{" "}
            {selected.unitCode ?? ""}
          </p>
        ) : (
          <>
            {!assignmentOnly && (
              <Field name={L("Regelart", "Rule type")}>
                <select
                  className={control}
                  value={value.kind}
                  onChange={(event) =>
                    changeKind(event.target.value as RuleValue["kind"])
                  }
                >
                  {kinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {priceKindLabel(kind, L)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {!list && (
              <Field name={L("Währung", "Currency")}>
                <PricingCurrencySelect
                  value={draft.currency}
                  onChange={(currency) => update({ currency, listId: null })}
                />
              </Field>
            )}
            {!isAssignment && lockedArticle && <p>{L("Artikel / Variante", "Article / variant")} · {lockedArticle.label}</p>}
            {variantGroup && <p>{L("Variantengruppe", "Variant group")} · {variantGroup.label} · {variantGroup.baseUnitCode}</p>}
            {!isAssignment && !lockedArticle && !variantGroup && (
              <RecordChooser
                L={L}
                name={L("Artikel / Variante", "Article / variant")}
                path={`${base}/inventory/articles`}
                value={draft.articleId ?? ""}
                onChange={(id) =>
                  update({ articleId: id || null, unitCode: null })
                }
              />
            )}
            {hasUnit && draft.articleId && (
              <Field name={L("Verkaufseinheit", "Sales unit")}>
                <select
                  className={control}
                  value={
                    draft.unitCode ?? (requiresPosition ? (units[0] ?? "") : "")
                  }
                  onChange={(event) =>
                    update({ unitCode: event.target.value || null })
                  }
                >
                  <option value="">{L("Bitte wählen", "Select")}</option>
                  {units.map((unit) => (
                    <option key={unit}>{unit}</option>
                  ))}
                </select>
              </Field>
            )}
            {isAssignment && (
              <>
                <Field name={L("Preisliste suchen", "Find price list")}>
                  <Input
                    type="search"
                    maxLength={120}
                    value={listSearch}
                    onChange={(event) => setListSearch(event.target.value)}
                  />
                </Field>
                <Field name={L("Preisliste", "Price list")}>
                  <select
                    required
                    className={control}
                    value={draft.listId ?? ""}
                    onChange={(event) => {
                      const id = event.target.value;
                      setSelectedList(
                        listChoices.find((choice) => choice.listId === id) ??
                          null,
                      );
                      update({ listId: id || null });
                    }}
                  >
                    <option value="">
                      {lists.loading
                        ? L("Lädt …", "Loading…")
                        : L("Bitte wählen", "Select")}
                    </option>
                    {selectedList &&
                      selectedList.listId === draft.listId &&
                      !listChoices.some(
                        ({ listId }) => listId === draft.listId,
                      ) && (
                        <option value={selectedList.listId}>
                          {selectedList.code} · {selectedList.name}
                        </option>
                      )}
                    {listChoices.map((choice) => (
                      <option key={choice.listId} value={choice.listId}>
                        {choice.code} · {choice.name}
                      </option>
                    ))}
                  </select>
                </Field>
                {lists.errorPath === listsPath && lists.error && (
                  <Alert kind="error">{lists.error.message}</Alert>
                )}
              </>
            )}
          </>
        )}
        {!fixedOnly && value.kind === "price" && (
          <Field name={L("Commerce-Kanal-ID (optional)", "Commerce channel ID (optional)")}>
            <Input
              maxLength={36}
              value={value.channelId ?? ""}
              readOnly={Boolean(selected)}
              onChange={(event) => update({ value: { ...value, channelId: event.target.value.trim() || undefined } })}
            />
          </Field>
        )}
        {fixedOnly && value.kind === "price" ? (
          <Field name={L("Nettopreis je Einheit", "Net unit price")}>
            <Input required inputMode="decimal" maxLength={17}
              value={value.net} onChange={(event) => update({ value: { ...value, net: decimal(event.target.value) } })} />
          </Field>
        ) : (
          <>
            <RuleValueFields
              L={L}
              value={value}
              onChange={(value) => update({ value })}
            />
            <Field
              name={L(
                "Priorität bei gleichem Geltungsbereich",
                "Priority within the same scope",
              )}
            >
              <Input
                type="number"
                min={-10000}
                max={10000}
                value={draft.priority}
                onChange={(event) =>
                  update({ priority: Number(event.target.value) })
                }
              />
            </Field>
            <DateFields L={L} draft={draft} update={update} />
            {selected && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.archived}
                  onChange={(event) => update({ archived: event.target.checked })}
                />
                {L("Archivieren", "Archive")}
              </label>
            )}
          </>
        )}
        {fixedOnly && <p>{L("Gültig ab", "Valid from")} {draft.validFrom}</p>}
        {error && <Alert kind="error">{error}</Alert>}
        {reviewed && (
          <Alert>
            {L("Geprüfte Version", "Reviewed revision")}{" "}
            {1 + (reviewed.expectedVersion ?? 0)} ·{" "}
            {pricingValueText(reviewed.value) ??
              L("Preislistenzuordnung", "Price list assignment")}{" "}
            · {reviewed.currency}
          </Alert>
        )}
        {governed && fixedOnly && <Alert kind="info">{L(
          "Für die Prüfung der Mindestmarge öffne die vollständige Preisbearbeitung.",
          "Open full price editing to review the minimum margin.",
        )}</Alert>}
        {governed && !fixedOnly && owner && reviewed && <GovernedPriceActions projectId={project.id} rule={reviewed} L={L} onPending={setBusy} onPublished={onPublish} />}
        {fullEditorLink}
        <RevisionActions
          {...{ L, busy }}
          owner={owner && !governed}
          reviewed={Boolean(reviewed)}
          reviewUnavailable={reviewUnavailable || (fixedOnly && !dirty)}
          close={onClose}
          publish={() => void publish()}
        />
      </form>
    </Modal>
  );
}

function RuleValueFields({
  L,
  value,
  onChange,
}: {
  L: Localize;
  value: RuleValue;
  onChange: (value: RuleValue) => void;
}) {
  if (value.kind === "assignment")
    return (
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={value.exclusive}
          onChange={(event) =>
            onChange({ ...value, exclusive: event.target.checked })
          }
        />
        {L("Exklusive Liste ohne Rückfall", "Exclusive list with no fallback")}
      </label>
    );

  if (value.kind === "discount")
    return (
      <div className="grid gap-2">
        <Field name={L("Rabattart", "Discount type")}>
          <select
            className={control}
            value={value.discount.type}
            onChange={(event) =>
              onChange({
                ...value,
                discount:
                  event.target.value === "fixed"
                    ? { type: "fixed", net: "" }
                    : { type: "percent", basisPoints: 100 },
              })
            }
          >
            <option value="percent">{L("Prozent", "Percentage")}</option>
            <option value="fixed">
              {L("Netto-Festbetrag", "Fixed net amount")}
            </option>
          </select>
        </Field>
        {value.discount.type === "fixed" ? (
          <Field name={L("Rabatt je Einheit", "Discount per unit")}>
            <Input
              required
              inputMode="decimal"
              value={value.discount.net}
              onChange={(event) =>
                onChange({
                  ...value,
                  discount: { type: "fixed", net: decimal(event.target.value) },
                })
              }
            />
          </Field>
        ) : (
          <Field
            name={L(
              "Rabatt in Basispunkten (100 = 1 %)",
              "Discount in basis points (100 = 1%)",
            )}
          >
            <Input
              required
              type="number"
              min={0}
              max={9999}
              value={
                Number.isNaN(value.discount.basisPoints)
                  ? ""
                  : value.discount.basisPoints
              }
              onChange={(event) =>
                onChange({
                  ...value,
                  discount: {
                    type: "percent",
                    basisPoints: event.target.valueAsNumber,
                  },
                })
              }
            />
          </Field>
        )}
      </div>
    );

  return (
    <div className="grid gap-3">
      <Field name={L("Nettopreis je Einheit", "Net unit price")}>
        <Input
          required
          inputMode="decimal"
          maxLength={17}
          value={value.net}
          onChange={(event) =>
            onChange({ ...value, net: decimal(event.target.value) })
          }
        />
      </Field>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={value.convert}
          onChange={(event) =>
            onChange({ ...value, convert: event.target.checked })
          }
        />
        {L(
          "Umrechnung in freigegebene Verkaufseinheiten erlauben",
          "Allow conversion to approved sales units",
        )}
      </label>
      {value.kind === "price" && (
        <>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={value.campaign}
              onChange={(event) =>
                onChange({ ...value, campaign: event.target.checked })
              }
            />
            {L("Sonderpreis / Aktion", "Special price / promotion")}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={value.combinable}
              onChange={(event) =>
                onChange({
                  ...value,
                  combinable: event.target.checked,
                  ...(!event.target.checked && value.combineQuantityDiscount && {
                    combineQuantityDiscount: false,
                  }),
                })
              }
            />
            {L(
              "Einen Einzel- oder Mengenrabatt zulassen",
              "Allow one customer or quantity discount",
            )}
          </label>
          {value.combinable && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={value.combineQuantityDiscount ?? false}
                onChange={(event) =>
                  onChange({ ...value, combineQuantityDiscount: event.target.checked })
                }
              />
              {L(
                "Mengenrabatt zusätzlich zur Kunden- oder Gruppenkondition anwenden",
                "Apply the quantity discount in addition to the customer or group discount",
              )}
            </label>
          )}
          <RuleTiers L={L} value={value} onChange={onChange} />
        </>
      )}
    </div>
  );
}

function RuleTiers({
  L,
  value,
  onChange,
}: {
  L: Localize;
  value: Extract<RuleValue, { kind: "price" }>;
  onChange: (value: RuleValue) => void;
}) {
  const tiers = value.tiers ?? [];
  const discounts = value.quantityDiscounts ?? [];
  return (
    <div className="grid gap-2">
      {tiers.map(({ minimum, net }, index) => (
        <div className="grid items-end gap-2 sm:grid-cols-3" key={index}>
          <Field name={L("Preisstaffel ab Menge", "Price tier from quantity")}>
            <Input
              required
              inputMode="decimal"
              value={minimum}
              onChange={(event) =>
                onChange({
                  ...value,
                  tiers: tiers.map((row, i) =>
                    i === index
                      ? { ...row, minimum: decimal(event.target.value) }
                      : row,
                  ),
                })
              }
            />
          </Field>
          <Field name={L("Netto je Einheit", "Net per unit")}>
            <Input
              required
              inputMode="decimal"
              value={net}
              onChange={(event) =>
                onChange({
                  ...value,
                  tiers: tiers.map((row, i) =>
                    i === index
                      ? { ...row, net: decimal(event.target.value) }
                      : row,
                  ),
                })
              }
            />
          </Field>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              onChange({ ...value, tiers: tiers.filter((_, i) => i !== index) })
            }
          >
            {L("Staffel entfernen", "Remove tier")}
          </Button>
        </div>
      ))}
      {discounts.map(({ minimum, basisPoints }, index) => (
        <div className="grid items-end gap-2 sm:grid-cols-3" key={index}>
          <Field name={L("Rabatt ab Menge", "Discount from quantity")}>
            <Input
              required
              inputMode="decimal"
              value={minimum}
              onChange={(event) =>
                onChange({
                  ...value,
                  quantityDiscounts: discounts.map((row, i) =>
                    i === index
                      ? { ...row, minimum: decimal(event.target.value) }
                      : row,
                  ),
                })
              }
            />
          </Field>
          <Field name={L("Rabatt in Basispunkten", "Discount in basis points")}>
            <Input
              required
              type="number"
              min={1}
              max={9999}
              value={basisPoints}
              onChange={(event) =>
                onChange({
                  ...value,
                  quantityDiscounts: discounts.map((row, i) =>
                    i === index
                      ? { ...row, basisPoints: Number(event.target.value) }
                      : row,
                  ),
                })
              }
            />
          </Field>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              onChange({
                ...value,
                quantityDiscounts: discounts.filter((_, i) => i !== index),
              })
            }
          >
            {L("Rabatt entfernen", "Remove discount")}
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={tiers.length >= 20}
          onClick={() =>
            onChange({ ...value, tiers: [...tiers, { minimum: "", net: "" }] })
          }
        >
          {L("Preisstaffel hinzufügen", "Add price tier")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={discounts.length >= 20}
          onClick={() =>
            onChange({
              ...value,
              quantityDiscounts: [
                ...discounts,
                { minimum: "", basisPoints: 100 },
              ],
            })
          }
        >
          {L("Mengenrabatt hinzufügen", "Add quantity discount")}
        </Button>
      </div>
    </div>
  );
}
