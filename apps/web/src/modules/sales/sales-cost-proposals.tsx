"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Loading,
  Select,
} from "@/components/ui/primitives";
import {
  PricingCurrencySelect,
  PricingField as Field,
  PricingReferenceChooser,
  RecordChooser,
} from "@/components/erp/sales-pricing-editors";
import { ApiError, post, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { FormActions } from "@/platform/ui/layout-patterns";
import {
  salesCostWatchInput,
  type SalesCostProposalView,
  type SalesCostWatchInput,
  type SalesCostWatchView,
} from "../../../../../packages/schemas/src/sales-cost-proposals.ts";
import type { SalesPriceListRevision } from "../../../../../packages/schemas/src/sales-pricing.ts";

type Page<T> = { items: T[]; hasNextPage: boolean };
type Settings = SalesCostWatchInput["settings"];
type Localize = (de: string, en: string) => string;

type TargetChange = {
  kind: "target";
  strategy: Settings["strategy"]["kind"];
  basisPoints: number;
  costBasis: Settings["costBasis"];
  quantity: string;
  rounding: Settings["rounding"];
  on: string;
  additionalSetCostNet?: string;
};
export type CostProposalSelection =
  | {
      kind: "bulk";
      scope: "rules";
      selection: { ruleIds: string[] };
      on: string;
      operation: TargetChange;
    }
  | {
      kind: "override";
      articleId: string;
      listId: string;
      currency: SalesCostProposalView["currency"];
      unit: string;
      on: string;
      quantity: string;
      operation: TargetChange;
    };

function basisLabel(value: Settings["costBasis"], L: Localize) {
  switch (value) {
    case "preferred":
      return L("Bevorzugte Quelle", "Preferred source");
    case "cheapest":
      return L("Günstigste Quelle", "Lowest comparable source");
    case "lastActual":
      return L("Letzter tatsächlicher EK", "Last actual cost");
    case "weightedAverage":
      return L("Gewichteter EK", "Weighted cost");
    case "manual":
      return L("Manueller Kalkulations-EK", "Manual calculation cost");
  }
}

function issueLabel(issue: string, L: Localize) {
  switch (issue) {
    case "incomplete_components":
      return L(
        "Für mindestens eine Set-Komponente fehlen Kosten.",
        "A set component has no available cost.",
      );
    case "no_effective_bom":
      return L("Keine wirksame Stückliste.", "No effective bill of materials.");
    case "no_preferred_source":
      return L(
        "Keine bevorzugte Bezugsquelle.",
        "No preferred supplier source.",
      );
    case "no_comparable_source":
      return L(
        "Keine vergleichbare Bezugsquelle.",
        "No comparable supplier source.",
      );
    case "no_manual_cost":
      return L("Kein bestätigter manueller EK.", "No confirmed manual cost.");
    case "no_history":
      return L(
        "Kein akzeptierter Wareneingang.",
        "No accepted receipt history.",
      );
    case "currency_mismatch":
      return L(
        "Keine Kostenquelle für die ausgewählte Währung.",
        "No cost source for the selected currency.",
      );
    case "incompatible_unit":
      return L("Keine kompatible Kosteneinheit.", "No compatible cost unit.");
    case "SALES_COST_WATCH_LIST_UNAVAILABLE":
      return L(
        "Die Zielliste ist nicht wirksam.",
        "The target list is unavailable.",
      );
    default:
      return L(
        "Kostenbasis oder Berechtigung aktuell nicht verfügbar.",
        "Cost basis or access is currently unavailable.",
      );
  }
}

function CostSource({
  cost,
  L,
}: {
  cost: SalesCostProposalView["cost"];
  L: Localize;
}) {
  if (cost.status === "unavailable" || !cost.provenance) return null;
  const source = cost.provenance;
  if ("supplierName" in source)
    return (
      <span>
        {L("Bezugsquelle", "Supplier source")} · {source.supplierName}
      </span>
    );
  if ("receiptId" in source)
    return (
      <span className="break-all">
        {L("Wareneingang", "Accepted receipt")} · {source.receiptId} ·{" "}
        {source.occurredAt.slice(0, 10)}
      </span>
    );
  if ("eventCount" in source)
    return (
      <span>
        {source.eventCount} {L("Kostenereignisse", "cost events")} ·{" "}
        {source.from} – {source.through}
      </span>
    );
  return (
    <span>
      {L("Manuelle Revision", "Manual revision")} {source.version} ·{" "}
      {source.effectiveOn} · {source.reason}
    </span>
  );
}

function toSelection(proposal: SalesCostProposalView): CostProposalSelection {
  const { articleId, listId, currency, unit, on, settings } = proposal;
  const { strategy, ...options } = settings;
  const operation = {
    ...options,
    kind: "target" as const,
    strategy: strategy.kind,
    basisPoints: strategy.basisPoints,
    on,
  };
  if (proposal.source === "own" && proposal.sourceRuleId) {
    return {
      kind: "bulk",
      scope: "rules",
      selection: { ruleIds: [proposal.sourceRuleId] },
      on,
      operation,
    };
  }
  return {
    kind: "override",
    articleId,
    listId,
    currency,
    unit,
    on,
    quantity: settings.quantity,
    operation,
  };
}

const blank = {
  articleId: "",
  listId: "",
  currency: "EUR" as const,
  unit: "",
  enabled: true,
  reason: "",
};
const defaultSettings = {
  quantity: "1",
  costBasis: "preferred",
  strategy: { kind: "targetMargin", basisPoints: 2000 },
  rounding: "none",
} satisfies Settings;
const rowClass = "grid gap-ods-12 sm:grid-cols-2";
const sectionClass =
  "grid min-w-0 gap-ods-16 rounded-ods-control border border-border p-[var(--ods-space-12)] sm:p-[var(--ods-space-16)]";

function WatchEditor({
  projectId,
  existing,
  onSave,
  onClose,
  L,
}: {
  projectId: string;
  existing?: SalesCostWatchView;
  onSave: (row: SalesCostWatchView) => void;
  onClose: () => void;
  L: Localize;
}) {
  type Header = Omit<
    SalesCostWatchInput,
    "settings" | "expectedVersion" | "requestId"
  >;
  const [values, setValues] = useState<Header>(() =>
    existing
      ? {
          articleId: existing.articleId,
          listId: existing.listId,
          currency: existing.currency,
          unit: existing.unit,
          enabled: existing.enabled,
          reason: "",
        }
      : blank,
  );
  const [settings, setSettings] = useState<Settings>(
    existing?.settings ?? defaultSettings,
  );
  const [percent, setPercent] = useState(
    String(settings.strategy.basisPoints / 100),
  );
  const [state, setState] = useState<"idle" | "saving" | "invalid" | "failed">(
    "idle",
  );
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const base = `/projects/${projectId}`;
  const articlePath = values.articleId
    ? `${base}/inventory/articles/${values.articleId}`
    : null;
  const detail = useResource<{
    baseUnitCode: string;
    units: { unitCode: string; roles: string[] }[];
  }>(articlePath);
  const baseUnit =
    detail.path === articlePath ? detail.data?.baseUnitCode : undefined;
  const units = baseUnit
    ? [
        ...new Set([
          baseUnit,
          ...(detail.data?.units ?? [])
            .filter(({ roles }) => roles.includes("sale"))
            .map(({ unitCode }) => unitCode),
        ]),
      ]
    : [];
  function patch(data: Partial<Header>) {
    setValues((old) => ({ ...old, ...data }));
    setRequestId(crypto.randomUUID());
  }
  function changeSettings(data: Partial<Settings>) {
    setSettings((old) => ({ ...old, ...data }));
    setRequestId(crypto.randomUUID());
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const [whole, fraction = ""] = percent.replace(",", ".").split(".");
    const basisPoints = /^\d{1,4}(?:[.,]\d{1,2})?$/.test(percent)
      ? Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
      : -1;
    const parsed = salesCostWatchInput.safeParse({
      ...values,
      unit: values.unit || baseUnit,
      settings: {
        ...settings,
        quantity: settings.quantity.replace(",", "."),
        strategy: { ...settings.strategy, basisPoints },
      },
      requestId,
      expectedVersion: existing?.version ?? null,
    });
    if (!parsed.success) {
      setState("invalid");
      return;
    }
    setState("saving");
    try {
      onSave(
        await post<SalesCostWatchView>(
          `${base}/sales/pricing/cost-proposals/watches`,
          parsed.data,
        ),
      );
    } catch {
      setState("failed");
    }
  }

  return (
    <form className={sectionClass} onSubmit={submit}>
      <h3 className="font-semibold">
        {existing
          ? L("Kostenbeobachtung bearbeiten", "Edit cost watch")
          : L("Kostenbeobachtung einrichten", "Set up cost watch")}
      </h3>
      {!existing && (
        <div className={rowClass}>
          <RecordChooser
            name={L("Artikel", "Article")}
            path={`${base}/inventory/articles`}
            value={values.articleId}
            onChange={(articleId) => patch({ articleId, unit: "" })}
            L={L}
            required
          />
          <PricingReferenceChooser<SalesPriceListRevision>
            name={L("Zielpreisliste", "Target price list")}
            path={`${base}/sales/pricing/lists`}
            value={values.listId}
            onChange={(listId) => patch({ listId })}
            L={L}
            required
            params={{ currency: values.currency }}
            toRef={(item) =>
              item.archived
                ? null
                : { id: item.listId, name: item.name, code: item.code }
            }
          />
          <Field name={L("Währung", "Currency")}>
            <PricingCurrencySelect
              value={values.currency}
              onChange={(currency) => patch({ currency, listId: "" })}
            />
          </Field>
          <Field name={L("Verkaufseinheit", "Sales unit")}>
            <Select
              className="w-full min-w-0"
              value={values.unit || baseUnit || ""}
              onChange={(event) => patch({ unit: event.target.value })}
              required
            >
              {!units.length && (
                <option value="">
                  {L("Zuerst Artikel wählen", "Select an article first")}
                </option>
              )}
              {units.map((unit) => (
                <option key={unit}>{unit}</option>
              ))}
            </Select>
          </Field>
        </div>
      )}
      <div className={rowClass}>
        <Field name={L("Referenzmenge", "Reference quantity")}>
          <Input
            value={settings.quantity}
            inputMode="decimal"
            required
            onChange={(event) =>
              changeSettings({ quantity: event.target.value })
            }
          />
        </Field>
        <Field name={L("Einkaufskostenbasis", "Purchase cost basis")}>
          <Select
            className="w-full min-w-0"
            value={settings.costBasis}
            onChange={(event) =>
              changeSettings({
                costBasis: event.target.value as Settings["costBasis"],
              })
            }
          >
            {(
              [
                "preferred",
                "cheapest",
                "lastActual",
                "weightedAverage",
                "manual",
              ] as const
            ).map((basis) => (
              <option key={basis} value={basis}>
                {basisLabel(basis, L)}
              </option>
            ))}
          </Select>
        </Field>
        <Field name={L("Kalkulationsverfahren", "Calculation method")}>
          <Select
            className="w-full min-w-0"
            value={settings.strategy.kind}
            onChange={(event) =>
              changeSettings({
                strategy: {
                  ...settings.strategy,
                  kind: event.target.value as Settings["strategy"]["kind"],
                },
              })
            }
          >
            <option value="targetMargin">
              {L("Zielmarge", "Target margin")}
            </option>
            <option value="markup">{L("Aufschlag", "Markup")}</option>
          </Select>
        </Field>
        <Field name={L("Prozent", "Percentage")}>
          <Input
            inputMode="decimal"
            value={percent}
            required
            onChange={(event) => {
              setPercent(event.target.value);
              setRequestId(crypto.randomUUID());
            }}
          />
        </Field>
        <Field name={L("Preisrundung", "Price rounding")}>
          <Select
            className="w-full min-w-0"
            value={settings.rounding}
            onChange={(event) =>
              changeSettings({
                rounding: event.target.value as Settings["rounding"],
              })
            }
          >
            <option value="none">
              {L("Währungspräzision", "Currency precision")}
            </option>
            <option value="90">{L("Endung .90", "Ending .90")}</option>
            <option value="99">{L("Endung .99", "Ending .99")}</option>
          </Select>
        </Field>
        <Field
          name={L(
            "Zusatzkosten für Set (optional)",
            "Additional set costs (optional)",
          )}
        >
          <Input
            inputMode="decimal"
            value={settings.additionalSetCostNet ?? ""}
            onChange={(event) =>
              changeSettings({
                additionalSetCostNet:
                  event.target.value.replace(",", ".") || undefined,
              })
            }
          />
        </Field>
      </div>
      <Field name={L("Anlass", "Reason")}>
        <Input
          required
          maxLength={300}
          value={values.reason}
          onChange={(event) => patch({ reason: event.target.value })}
        />
      </Field>
      {existing && (
        <label className="flex items-center gap-ods-8">
          <Checkbox
            density="compact"
            checked={values.enabled}
            onChange={(event) => patch({ enabled: event.target.checked })}
          />
          {L("Beobachtung aktiv", "Watch enabled")}
        </label>
      )}
      {state === "invalid" && (
        <Alert kind="error">
          {L(
            "Bitte prüfe Artikel, Zielliste, Einheit und Kalkulationswerte.",
            "Check the article, target list, unit and calculation values.",
          )}
        </Alert>
      )}
      {state === "failed" && (
        <Alert kind="error">
          {L(
            "Die Beobachtung wurde nicht gespeichert. Aktualisiere die Liste bei einem Versionskonflikt.",
            "The watch could not be saved. Refresh the list if the version changed.",
          )}
        </Alert>
      )}
      <FormActions>
        <Button type="button" variant="outline" onClick={onClose}>
          {L("Schließen", "Close")}
        </Button>
        <Button type="submit" disabled={state === "saving"}>
          {L("Beobachtung speichern", "Save watch")}
        </Button>
      </FormActions>
    </form>
  );
}

function CostValue({
  cost,
  currency,
  L,
}: {
  cost: SalesCostProposalView["cost"];
  currency: string;
  L: Localize;
}) {
  if (cost.status === "unavailable") return <>{issueLabel(cost.reason, L)}</>;
  return (
    <>
      {cost.net} {currency}
    </>
  );
}

export function SalesCostProposals({
  projectId,
  locale,
  onSelect,
}: {
  projectId: string;
  locale: Locale;
  onSelect?: (selection: CostProposalSelection) => void;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const [watchPage, setWatchPage] = useState(1);
  const [proposalPage, setProposalPage] = useState(1);
  const [selected, setSelected] = useState<SalesCostWatchView | null>(null);
  const [editing, setEditing] = useState<SalesCostWatchView | "new" | null>(
    null,
  );
  const [checkState, setCheckState] = useState<"idle" | "checking" | "failed">(
    "idle",
  );
  const base = `/projects/${projectId}/sales/pricing/cost-proposals`;
  const watchesPath = `${base}/watches?page=${watchPage}`;
  const proposalsPath = selected
    ? `${base}?watchId=${selected.id}&page=${proposalPage}`
    : null;
  const watches = useResource<Page<SalesCostWatchView>>(watchesPath);
  const proposals = useResource<Page<SalesCostProposalView>>(proposalsPath);
  const denied =
    watches.error instanceof ApiError &&
    [401, 403, 404].includes(watches.error.status);
  if (denied)
    return (
      <Alert kind="info">
        {L(
          "Kostenbeobachtung erfordert Zugriff auf Einkaufspreise und Kalkulation.",
          "Cost watches require access to purchase prices and calculations.",
        )}
      </Alert>
    );

  async function check(watch: SalesCostWatchView) {
    setCheckState("checking");
    try {
      const result = await post<{ watch: SalesCostWatchView }>(
        `${base}/watches/${watch.id}/check`,
        {},
      );
      setSelected(result.watch);
      watches.refresh();
      proposals.refresh();
      setCheckState("idle");
    } catch {
      setCheckState("failed");
    }
  }

  return (
    <div className="grid min-w-0 gap-ods-16">
      <section
        className={sectionClass}
        aria-label={L("Kostenbeobachtungen", "Cost watches")}
      >
        <div className="flex flex-wrap items-center justify-between gap-ods-12">
          <h2 className="font-semibold">
            {L(
              "Preisvorschläge bei EK-Änderung",
              "Price proposals after purchase cost changes",
            )}
          </h2>
          <Button
            type="button"
            variant="outline"
            onClick={() => setEditing("new")}
          >
            {L("Neue Beobachtung", "New cost watch")}
          </Button>
        </div>
        {watches.loading && (
          <Loading
            label={L("Beobachtungen werden geladen", "Loading cost watches")}
          />
        )}
        {watches.errorPath === watchesPath && (
          <Alert kind="error">
            {L(
              "Beobachtungen konnten nicht geladen werden.",
              "Cost watches could not be loaded.",
            )}
          </Alert>
        )}
        {!watches.loading && watches.data?.items.length === 0 && (
          <p>
            {L(
              "Es gibt noch keine Kostenbeobachtungen.",
              "There are no cost watches yet.",
            )}
          </p>
        )}
        <ul className="grid min-w-0 gap-ods-8">
          {watches.path === watchesPath &&
            watches.data?.items.map((watch) => (
              <li
                key={watch.id}
                className="flex min-w-0 flex-wrap items-center gap-ods-8 rounded-ods-control border border-border p-[var(--ods-space-8)]"
              >
                <Link
                  className="min-w-0 break-all underline"
                  href={`/p/${projectId}/inventory/articles/${watch.articleId}`}
                >
                  {watch.articleLabel ?? watch.reason}
                </Link>
                <span>
                  {watch.listCode && `${watch.listCode} · `}
                  {watch.currency} · {watch.unit} ·{" "}
                  {basisLabel(watch.settings.costBasis, L)}
                </span>
                <span>
                  {watch.enabled
                    ? L("Aktiv", "Active")
                    : L("Deaktiviert", "Disabled")}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={selected?.id === watch.id}
                  onClick={() => {
                    setSelected(watch);
                    setProposalPage(1);
                    setCheckState("idle");
                  }}
                >
                  {L("Vorschläge ansehen", "See proposals")}
                </Button>
              </li>
            ))}
        </ul>
        <div className="flex gap-ods-8">
          {watchPage > 1 && (
            <Button
              variant="outline"
              onClick={() => setWatchPage((page) => page - 1)}
            >
              {L("Zurück", "Previous")}
            </Button>
          )}
          {watches.data?.hasNextPage && (
            <Button
              variant="outline"
              onClick={() => setWatchPage((page) => page + 1)}
            >
              {L("Weiter", "Next")}
            </Button>
          )}
        </div>
      </section>
      {editing && (
        <WatchEditor
          key={editing === "new" ? "new" : editing.id}
          {...{ projectId, L }}
          existing={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
          onSave={(watch) => {
            setEditing(null);
            setSelected(watch);
            setProposalPage(1);
            setWatchPage(1);
            watches.refresh();
            proposals.refresh();
          }}
        />
      )}
      {selected && (
        <section
          className={sectionClass}
          aria-label={L("Vorschlagsverlauf", "Proposal history")}
        >
          <div className="flex flex-wrap gap-ods-8">
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditing(selected)}
            >
              {L("Beobachtung bearbeiten", "Edit watch")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!selected.enabled || checkState === "checking"}
              onClick={() => void check(selected)}
            >
              {checkState === "checking"
                ? L("Prüft …", "Checking…")
                : L("Kostenänderung prüfen", "Check cost change")}
            </Button>
          </div>
          {selected.lastIssue && (
            <Alert kind="info">{issueLabel(selected.lastIssue, L)}</Alert>
          )}
          {checkState === "failed" && (
            <Alert kind="error">
              {L(
                "Kosten konnten nicht geprüft werden.",
                "The cost check failed.",
              )}
            </Alert>
          )}
          {proposals.loading && (
            <Loading
              label={L("Vorschläge werden geladen", "Loading proposals")}
            />
          )}
          {proposals.errorPath === proposalsPath && proposals.error && (
            <Alert kind="error">
              {L(
                "Vorschläge konnten nicht geladen werden.",
                "Proposals could not be loaded.",
              )}
            </Alert>
          )}
          {proposals.data?.items.length === 0 && (
            <p>
              {L(
                "Bisher wurde keine Änderung der Kostenbasis festgestellt.",
                "No change in cost has been detected yet.",
              )}
            </p>
          )}
          <ul className="grid min-w-0 gap-ods-12">
            {proposals.path === proposalsPath &&
              proposals.data?.items.map((proposal) => (
                <li key={proposal.id} className={sectionClass}>
                  <span>
                    {proposal.on} · {basisLabel(proposal.settings.costBasis, L)}
                  </span>
                  <span>
                    {L("EK zuvor", "Previous cost")}{" "}
                    <CostValue
                      cost={proposal.previousCost}
                      currency={proposal.currency}
                      L={L}
                    />{" "}
                    →{" "}
                    <CostValue
                      cost={proposal.cost}
                      currency={proposal.currency}
                      L={L}
                    />
                  </span>
                  <span>
                    {L(
                      "Wirksamer VK bei Vorschlag",
                      "Effective sale price when proposed",
                    )}{" "}
                    {proposal.previousNet ??
                      L("nicht verfügbar", "unavailable")}{" "}
                    {proposal.previousNet && proposal.currency}
                  </span>
                  {proposal.proposal && "net" in proposal.proposal && (
                    <span>
                      {L("Vorgeschlagener VK", "Proposed sales price")}{" "}
                      {proposal.proposal.net} {proposal.currency} ·{" "}
                      {L("vor Rundung", "before rounding")}{" "}
                      {proposal.proposal.unroundedNet} {proposal.currency}
                    </span>
                  )}
                  {proposal.deltaNet && (
                    <span>
                      {L(
                        "Änderung zum wirksamen VK",
                        "Change from effective sales price",
                      )}{" "}
                      {proposal.deltaNet} {proposal.currency}
                    </span>
                  )}
                  <CostSource cost={proposal.cost} L={L} />
                  {proposal.set?.version && (
                    <details>
                      <summary className="cursor-pointer">
                        {L("Stücklistenrevision", "Bill of materials revision")}{" "}
                        {proposal.set.version}
                      </summary>
                      <ul className="mt-[var(--ods-space-8)] grid gap-ods-8">
                        {proposal.set.components.map((component) => (
                          <li key={component.articleId} className="break-words">
                            {component.sku} · {component.quantityPerSet}{" "}
                            {component.baseUnitCode} ·{" "}
                            {component.lineCostNet ??
                              issueLabel(
                                component.cost.status === "unavailable"
                                  ? component.cost.reason
                                  : "",
                                L,
                              )}{" "}
                            <CostSource cost={component.cost} L={L} />
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {proposal.source === "derived" && (
                    <span>
                      {L(
                        "Der Vorschlag betrifft einen Festpreis in der Zielliste.",
                        "This proposal creates a fixed price in the target list.",
                      )}
                    </span>
                  )}
                  {proposal.source === "inherited" && (
                    <Link
                      className="underline"
                      href={`/p/${projectId}/inventory/articles/${proposal.articleId}`}
                    >
                      {L(
                        "Geerbten Preis im Artikel prüfen",
                        "Review inherited pricing in the article",
                      )}
                    </Link>
                  )}
                  {(proposal.proposal?.status === "blocked" ||
                    proposal.marginPolicy?.outcome === "blocked") && (
                    <Alert kind="warning">
                      {L(
                        "Preisfloor oder Mindestmarge sperrt diesen Vorschlag.",
                        "The price floor or minimum margin blocks this proposal.",
                      )}
                    </Alert>
                  )}
                  {proposal.marginPolicy?.outcome === "warning" && (
                    <Alert kind="warning">
                      {L(
                        "Die Mindestmarge benötigt eine ausdrückliche Bestätigung.",
                        "The minimum margin needs explicit acknowledgment.",
                      )}
                    </Alert>
                  )}
                  {onSelect &&
                    proposal.source !== "inherited" &&
                    proposal.proposal?.status === "ready" &&
                    proposal.marginPolicy?.outcome !== "blocked" && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => onSelect(toSelection(proposal))}
                      >
                        {L(
                          "Im Freigabeprozess neu prüfen",
                          "Recheck in approval workflow",
                        )}
                      </Button>
                    )}
                </li>
              ))}
          </ul>
          <div className="flex gap-ods-8">
            {proposalPage > 1 && (
              <Button
                variant="outline"
                onClick={() => setProposalPage((page) => page - 1)}
              >
                {L("Zurück", "Previous")}
              </Button>
            )}
            {proposals.data?.hasNextPage && (
              <Button
                variant="outline"
                onClick={() => setProposalPage((page) => page + 1)}
              >
                {L("Weiter", "Next")}
              </Button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
