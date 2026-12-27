"use client";

import { formatDateOnly } from "@/lib/date-only";
import { DateField } from "@/components/ui/date-field";
import { useState } from "react";
import {
  PriceRuleEditor,
  pricingControl,
  PricingCurrencySelect,
  PricingField,
} from "@/components/erp/sales-pricing-editors";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { formatPrice } from "@/platform/ui/price-format";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import type {
  SalesPriceListRevision,
  SalesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing";
import {
  salesVariantPolicyInput,
  type salesVariantPolicyView,
  type SalesVariantPolicyInput,
  type SalesVariantPricePolicyRevision,
} from "../../../../../packages/schemas/src/sales-variant-pricing";
import type { z } from "zod";
import type { Locale } from "@/lib/i18n";
import { useInventoryQuery } from "./use-inventory-query";

type PolicyView = z.output<typeof salesVariantPolicyView>;
type Currency = SalesVariantPolicyInput["currency"];
type Kind = SalesVariantPolicyInput["kind"];
type Page<T> = { items: T[]; total: number };

const today = () => new Date().toISOString().slice(0, 10);
const action = (locale: Locale) => (de: string, en: string) =>
  locale === "de" ? de : en;

function modeText(
  mode: SalesVariantPolicyInput["mode"] | undefined,
  L: ReturnType<typeof action>,
) {
  switch (mode) {
    case "inherit":
      return L("Vom Stammartikel erben", "Inherit from variant group");
    case "override":
      return L("Eigener Variantenwert", "Own variant value");
    case "exclude":
      return L("Wert ausschließen", "Exclude value");
    case "reset":
      return L("Wieder erben", "Restore inheritance");
    default:
      return L("Unabhängiger Variantenpreis", "Independent variant price");
  }
}

export function ArticleVariantPrices({
  articleId,
  projectId,
  locale,
  write,
  onChanged,
}: {
  articleId: string;
  projectId: string;
  locale: Locale;
  write: boolean;
  onChanged?: () => void;
}) {
  const L = action(locale);
  const base = `/projects/${projectId}/sales/pricing`;
  const policyPath = `${base}/articles/${articleId}/variant-policy`;
  const [currency, setCurrency] = useState<Currency>("EUR");
  const [kind, setKind] = useState<Kind>("price");
  const [on, setOn] = useState(today);
  const [search, setSearch] = useState("");
  const [listId, setListId] = useState("");
  const [edit, setEdit] = useState<{
    group: boolean;
    rule: SalesPriceRuleRevision | null;
  }>();
  const [history, setHistory] = useState<{ ruleId: string; page: number }>();
  const [draftPolicy, setDraftPolicy] = useState<{
    mode: SalesVariantPolicyInput["mode"];
    reason: string;
    version: number | null;
    requestId: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const identity = useInventoryQuery<PolicyView>(
    `${policyPath}?kind=retail&currency=EUR`,
  );
  const group = identity.data?.group;
  const listQuery = new URLSearchParams({ currency, on, pageSize: "50" });
  if (search.trim()) listQuery.set("q", search.trim());
  const lists = useInventoryQuery<Page<SalesPriceListRevision>>(
    group && kind === "price" && on ? `${base}/lists?${listQuery}` : null,
  );
  const books = lists.data?.items ?? [];
  const selected =
    books.find((book) => book.listId === listId) ?? books[0] ?? null;
  const targetListId = kind === "price" ? (selected?.listId ?? null) : null;
  const context = new URLSearchParams({ currency, kind, on });
  if (targetListId) context.set("listId", targetListId);
  const ready = Boolean(group && on && (kind !== "price" || targetListId));
  const policy = useInventoryQuery<PolicyView>(
    ready ? `${policyPath}?${context}` : null,
  );
  const ruleQuery = new URLSearchParams({ currency, kind, pageSize: "50" });
  if (targetListId) ruleQuery.set("listId", targetListId);
  const groupRules = useInventoryQuery<Page<SalesPriceRuleRevision>>(
    ready && group
      ? `${base}/rules?${ruleQuery}&variantGroupId=${group.id}`
      : null,
  );
  const childRules = useInventoryQuery<Page<SalesPriceRuleRevision>>(
    ready ? `${base}/rules?${ruleQuery}&articleId=${articleId}` : null,
  );
  const ruleHistory = useInventoryQuery<Page<SalesPriceRuleRevision>>(
    history
      ? `${base}/rules/${history.ruleId}/history?page=${history.page}&pageSize=10`
      : null,
  );
  const groupRows = groupRules.data?.items ?? [];
  const childRows = (childRules.data?.items ?? []).filter(
    ({ scope }) => scope === (kind === "price" ? "list" : "standard"),
  );
  if (!group) return null;

  function beginPolicy() {
    setError("");
    setSaved(false);
    setDraftPolicy({
      mode: policy.data?.effective?.mode ?? "inherit",
      reason: "",
      version: policy.data?.latest?.version ?? null,
      requestId: crypto.randomUUID(),
    });
  }

  async function publishPolicy(event: React.FormEvent) {
    event.preventDefault();
    if (!draftPolicy || !ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const input = salesVariantPolicyInput.parse({
        kind,
        currency,
        listId: targetListId,
        expectedVersion: draftPolicy.version,
        requestId: draftPolicy.requestId,
        mode: draftPolicy.mode,
        validFrom: on,
        reason: draftPolicy.reason,
      });
      await api<SalesVariantPricePolicyRevision>(policyPath, {
        method: "POST",
        body: JSON.stringify(input),
      });
      policy.refresh();
      onChanged?.();
      setDraftPolicy(undefined);
      setSaved(true);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : L("Freigabe fehlgeschlagen", "Publication failed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="card work-stack"
      aria-labelledby="variant-price-heading"
    >
      <h3 id="variant-price-heading">
        {L("Variantenpreise", "Variant pricing")}
      </h3>
      <p>
        {L("Variantengruppe", "Variant group")} · {group.code} · {group.name}
      </p>
      {!group.active && (
        <Alert kind="error">
          {L(
            "Die Variantengruppe ist inaktiv.",
            "The variant group is inactive.",
          )}
        </Alert>
      )}
      <div className="grid gap-3 md:grid-cols-3">
        <PricingField name={L("Preisart", "Price type")}>
          <select
            className={pricingControl}
            value={kind}
            onChange={(event) => {
              const next = event.target.value;
              if (next === "price" || next === "retail" || next === "floor")
                setKind(next);
            }}
          >
            <option value="price">{L("Listenpreis", "List price")}</option>
            <option value="retail">{L("UVP", "Retail reference price")}</option>
            <option value="floor">
              {L("Mindestverkaufspreis", "Minimum sale price")}
            </option>
          </select>
        </PricingField>
        <PricingField
          name={L("Währung für Variantenpreise", "Variant pricing currency")}
        >
          <PricingCurrencySelect
            value={currency}
            onChange={(value) => {
              setCurrency(value);
              setListId("");
            }}
          />
        </PricingField>
        <DateField
          label={L("Stichtag für Variantenpreise", "Variant pricing date")}
          locale={locale}
          value={on}
          onChange={(event) => setOn(event.target.value)}
        />
      </div>
      {kind === "price" && (
        <div className="grid gap-3 md:grid-cols-2">
          <PricingField
            name={L("Varianten-Preisliste suchen", "Find variant price list")}
          >
            <Input
              type="search"
              maxLength={120}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </PricingField>
          <PricingField name={L("Varianten-Preisliste", "Variant price list")}>
            <div className="min-w-0 overflow-clip [overflow-clip-margin:6px]">
              <select
                className={`${pricingControl} min-w-0 truncate`}
                value={selected?.listId ?? ""}
                onChange={(event) => setListId(event.target.value)}
              >
                {!selected && (
                  <option value="">
                    {L(
                      "Keine verfügbare Preisliste",
                      "No available price list",
                    )}
                  </option>
                )}
                {books.map((book) => (
                  <option key={book.listId} value={book.listId}>
                    {book.code} · {book.name}
                  </option>
                ))}
              </select>
            </div>
          </PricingField>
        </div>
      )}
      {ready &&
        (policy.loading || groupRules.loading || childRules.loading) && (
          <Loading label={L("Variantenpreise werden geladen …", "Loading variant prices…")} />
        )}
      {ready && (policy.error || groupRules.error || childRules.error) && (
        <Alert kind="error">
          {L(
            "Variantenpreise konnten nicht geladen werden.",
            "Variant prices could not be loaded.",
          )}
        </Alert>
      )}
      {ready && policy.data && (
        <div className="work-stack">
          <p>
            {modeText(policy.data.effective?.mode, L)}
            {policy.data.effective &&
              ` · ${L("Version", "Revision")} ${policy.data.effective.version}`}
          </p>
          {policy.data.recent.length > 0 && (
            <details>
              <summary>
                {L("Vererbungshistorie", "Inheritance history")}
              </summary>
              <ul>
                {policy.data.recent.map((revision) => (
                  <li key={revision.id}>
                    {formatDateOnly(revision.validFrom, locale)} · {modeText(revision.mode, L)} ·{" "}
                    {revision.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {saved && (
            <p role="status">
              {L(
                "Variantenpreisregel freigegeben.",
                "Variant pricing rule published.",
              )}
            </p>
          )}
          {write && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={beginPolicy}>
                {L("Vererbung ändern", "Change inheritance")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!group.active}
                onClick={() => setEdit({ group: true, rule: null })}
              >
                {L("Gruppenpreis anlegen", "Create group price")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEdit({ group: false, rule: null })}
              >
                {L("Variantenwert anlegen", "Create variant value")}
              </Button>
            </div>
          )}
          {(
            [
              [true, groupRows],
              [false, childRows],
            ] as const
          ).map(([isGroup, rows]) => (
            <div className="work-stack" key={String(isGroup)}>
              <h4>
                {isGroup
                  ? L("Gruppenpreise", "Group prices")
                  : L("Variantenwerte", "Variant values")}
              </h4>
              {rows.length === 0 && (
                <p>{L("Keine Regel erfasst.", "No rule recorded.")}</p>
              )}
              {rows.map((rule) => (
                <div
                  className="flex flex-wrap items-center justify-between gap-2"
                  key={rule.id}
                >
                  <span>
                    {"net" in rule.value ? formatPrice(rule.value.net, rule.currency, locale) : "–"} ·{" "}
                    {rule.unitCode && formatPriceUnit(rule.unitCode, locale)} · {formatDateOnly(rule.validFrom, locale)} · {L("Version", "Revision")} {rule.version}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {write && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setEdit({ group: isGroup, rule })}
                      >
                        {L("Preisversion bearbeiten", "Edit price revision")}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setHistory({ ruleId: rule.ruleId, page: 1 })
                      }
                    >
                      {L("Preishistorie anzeigen", "Show price history")}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {history && (
        <Modal
          title={L("Preishistorie der Variante", "Variant price history")}
          closeLabel={L("Dialog schließen", "Close dialog")}
          onClose={() => setHistory(undefined)}
        >
          <div className="work-stack">
            {ruleHistory.loading && <Loading label={L("Preishistorie wird geladen …", "Loading price history…")} />}
            {ruleHistory.error && (
              <Alert kind="error">
                {L(
                  "Preishistorie konnte nicht geladen werden.",
                  "Price history could not be loaded.",
                )}
              </Alert>
            )}
            {ruleHistory.data && (
              <>
                <ul>
                  {ruleHistory.data.items.map((row) => (
                    <li key={row.id}>
                      {L("Version", "Revision")} {row.version} · {"net" in row.value ? formatPrice(row.value.net, row.currency, locale, true) : "–"} ·{" "}
                      {formatDateOnly(row.validFrom, locale)} · {row.recordedBy}
                      {row.archived && ` · ${L("Archiviert", "Archived")}`}
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={history.page === 1}
                    onClick={() =>
                      setHistory({ ...history, page: history.page - 1 })
                    }
                  >
                    {L("Zurück", "Previous")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={history.page * 10 >= ruleHistory.data.total}
                    onClick={() =>
                      setHistory({ ...history, page: history.page + 1 })
                    }
                  >
                    {L("Weiter", "Next")}
                  </Button>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
      {draftPolicy && (
        <Modal
          title={L("Vererbung für Variantenpreis", "Variant price inheritance")}
          onClose={() => {
            if (!busy) setDraftPolicy(undefined);
          }}
        >
          <form
            className="work-stack"
            onSubmit={(event) => void publishPolicy(event)}
          >
            <p>
              {group.name} · {selected?.name ?? L("Standard", "Standard")} ·{" "}
              {currency} · {on}
            </p>
            <PricingField name={L("Preisquelle", "Price source")}>
              <select
                className={pricingControl}
                value={draftPolicy.mode}
                onChange={(event) => {
                  const mode = event.target.value;
                  if (
                    mode === "inherit" ||
                    mode === "override" ||
                    mode === "exclude" ||
                    mode === "reset"
                  )
                    setDraftPolicy({
                      ...draftPolicy,
                      mode,
                      requestId: crypto.randomUUID(),
                    });
                }}
              >
                {(["inherit", "override", "exclude", "reset"] as const).map(
                  (mode) => (
                    <option key={mode} value={mode}>
                      {modeText(mode, L)}
                    </option>
                  ),
                )}
              </select>
            </PricingField>
            <PricingField
              name={L("Begründung zur Freigabe", "Publication reason")}
            >
              <Input
                required
                maxLength={300}
                value={draftPolicy.reason}
                onChange={(event) =>
                  setDraftPolicy({
                    ...draftPolicy,
                    reason: event.target.value,
                    requestId: crypto.randomUUID(),
                  })
                }
              />
            </PricingField>
            {error && <Alert kind="error">{error}</Alert>}
            <Button type="submit" disabled={busy || !draftPolicy.reason.trim()}>
              {L(
                "Variantenpreisregel freigeben",
                "Publish variant pricing rule",
              )}
            </Button>
          </form>
        </Modal>
      )}
      {edit && (
        <PriceRuleEditor
          key={edit.rule?.id ?? String(edit.group)}
          endpoint={`${base}/rules`}
          selected={edit.rule}
          list={kind === "price" ? selected : null}
          initialKind={kind}
          initialCurrency={currency}
          conditions={false}
          variantGroup={
            edit.group
              ? {
                  id: group.id,
                  label: group.name,
                  baseUnitCode: group.baseUnitCode,
                }
              : undefined
          }
          lockedArticle={
            edit.group
              ? undefined
              : { id: articleId, label: L("Diese Variante", "This variant") }
          }
          owner={write}
          L={L}
          onClose={() => setEdit(undefined)}
          onPublish={() => {
            setEdit(undefined);
            groupRules.refresh();
            childRules.refresh();
            onChanged?.();
          }}
        />
      )}
    </section>
  );
}
