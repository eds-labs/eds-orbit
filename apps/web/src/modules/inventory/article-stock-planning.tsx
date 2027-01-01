"use client";

import { unitLabelForCode } from "./unit-label";
import Link from "next/link";
import type { output } from "zod";
import { useId, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Input, Modal } from "@/components/ui/primitives";
import { ApiError, post, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  planningPolicyInput,
  type PlanningProposal,
  type PlanningView,
} from "../../../../../packages/schemas/src/inventory-planning";
import type {
  planningProcurementOptions,
  planningProcurementResult,
} from "../../../../../packages/schemas/src/purchasing-replenishment";
import type { ArticleDetail, InventoryUnit } from "./api";
import type { WarehouseCatalog } from "./warehouse-api";
import { useInventoryQuery } from "./use-inventory-query";

const fields = [
  ["minimum", "Mindestbestand", "Minimum stock", 0],
  ["reorderPoint", "Meldebestand", "Reorder point", 0],
  ["maximum", "Maximalbestand", "Target maximum", 1],
  ["safetyStock", "Sicherheitsbestand", "Safety stock", 0],
  ["minimumOrder", "Mindestbestellmenge", "Minimum order quantity", 1],
  ["multiple", "Bestellvielfaches", "Order multiple", 1],
  ["orderLot", "Festes Bestelllos", "Fixed order lot", 1],
  ["salesWindowDays", "Verkaufszeitraum in Tagen", "Sales window in days", 1],
] as const;

export function ArticleStockPlanning({
  initiallyOpen = false,
  article,
  base,
  projectId,
  warehouses,
  locale,
  unitCatalog,
  write,
  purchasingWrite,
}: {
  initiallyOpen?: boolean;
  article: ArticleDetail;
  base: string;
  projectId: string;
  warehouses: WarehouseCatalog | null;
  locale: Locale;
  unitCatalog?: readonly InventoryUnit[];
  write: boolean;
  purchasingWrite: boolean;
}) {
  const titleId = useId();
  const [open, setOpen] = useState(initiallyOpen);
  const [selection, setSelection] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [purchasingProposalId, setPurchasingProposalId] = useState<string>();
  const [purchasingPrice, setPurchasingPrice] = useState("");
  const [draftId, setDraftId] = useState<string>();
  const adoptionRequest = useRef<{ key: string; requestId: string } | null>(
    null,
  );
  const busy = useRef(false);
  const proposalRequest = useRef<{ token: string; requestId: string } | null>(
    null,
  );
  const active =
    warehouses?.warehouses.filter(
      ({ type, active }) => active && type === "standard",
    ) ?? [];
  const warehouseId =
    active.find(({ id }) => id === selection)?.id ??
    active.find(({ id }) => id === warehouses?.defaultWarehouseId)?.id ??
    active[0]?.id;
  const path = warehouseId
    ? `${base}/articles/${encodeURIComponent(article.id)}/warehouses/${encodeURIComponent(warehouseId)}/planning`
    : null;
  const query = useInventoryQuery<PlanningView>(open ? path : null);
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = L(
    "Disposition und Reichweite",
    "Replenishment and stock coverage",
  );
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const result = query.data;
  const proposal = result?.proposal;
  const draft = draftId ?? proposal?.purchasingDraftId;
  const purchasePath =
    purchasingWrite &&
    proposal?.status === "open" &&
    proposal.id === purchasingProposalId
      ? `/projects/${encodeURIComponent(projectId)}/purchasing/replenishment/${encodeURIComponent(proposal.id)}`
      : null;
  const purchasing = useInventoryQuery<
    output<typeof planningProcurementOptions>
  >(open && purchasePath ? `${purchasePath}/options` : null);
  const unit = unitLabelForCode(result?.unitCode ?? article.baseUnitCode ?? article.unit, locale, unitCatalog);
  const amount = (quantity: number | undefined | null) =>
    quantity == null
      ? L("Unbekannt", "Unknown")
      : `${number.format(quantity)} ${unit}`;
  const allowed =
    article.master.stockMode === "tracked" &&
    ["stock", "packaging"].includes(article.master.articleType);
  if (!allowed) return null;

  function close() {
    if (busy.current) return;
    setOpen(false);
    setError("");
    setNotice("");
    setPurchasingProposalId(undefined);
    setPurchasingPrice("");
    setDraftId(undefined);
  }

  async function mutate<T>(
    operation: () => Promise<T>,
    message: string,
    confirmedView?: (value: T) => PlanningView,
  ) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const updated = await operation();
      query.refresh(confirmedView?.(updated));
      setNotice(message);
    } catch (issue) {
      if (issue instanceof ApiError && issue.status === 409) {
        setError(
          L(
            "Der Stand wurde geändert. Lade die Daten neu und prüfe die Eingaben.",
            "Planning data changed. Reload and review your entries.",
          ),
        );
      } else if (issue instanceof ApiError && issue.status < 500) {
        setError(
          L(
            "Die Aktion wurde abgelehnt. Prüfe Werte und Berechtigungen.",
            "The action was rejected. Check values and permissions.",
          ),
        );
      } else {
        setError(
          L(
            "Das Ergebnis ist unbekannt. Prüfe den aktuellen Stand oder wiederhole denselben Auftrag.",
            "The result is unknown. Reload or retry the same request.",
          ),
        );
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!path || !query.fresh) return;
    const values = new FormData(event.currentTarget);
    const policy = Object.fromEntries(
      fields.map(([key]) => {
        const value = values.get(key);
        return [key, key === "orderLot" && !value ? null : Number(value)];
      }),
    );
    const input = planningPolicyInput.safeParse({
      ...policy,
      version: query.fresh.policy?.version ?? 0,
    });
    if (!input.success) {
      setError(
        L(
          "Prüfe Sicherheitsbestand, Mindestbestand, Meldebestand und Maximalbestand sowie die Losgrößen.",
          "Check safety stock, minimum stock, reorder point, target maximum and order quantities.",
        ),
      );
      return;
    }
    void mutate(
      () => put<PlanningView>(`${path}/policy`, input.data),
      L("Dispositionsregeln gespeichert.", "Replenishment policy saved."),
      (value) => value,
    );
  }

  function createProposal() {
    const previewToken = query.fresh?.previewToken;
    if (!path || !previewToken) return;
    if (proposalRequest.current?.token !== previewToken) {
      proposalRequest.current = {
        token: previewToken,
        requestId: crypto.randomUUID(),
      };
    }
    const { requestId } = proposalRequest.current;
    void mutate(
      () =>
        post<PlanningProposal>(`${path}/proposals`, {
          requestId,
          previewToken,
        }),
      L("Vorschlag gespeichert.", "Proposal saved."),
    );
  }

  function dismissProposal(id: string) {
    if (!path || !query.fresh) return;
    void mutate(
      () =>
        post<PlanningProposal>(
          `${path}/proposals/${encodeURIComponent(id)}/dismiss`,
          {},
        ),
      L("Vorschlag verworfen.", "Proposal dismissed."),
    );
  }

  function adoptProposal() {
    const options = purchasing.fresh;
    const source = options?.options.find(
      ({ priceId }) => priceId === purchasingPrice,
    );
    if (!purchasePath || !options || !source) return;
    const { sourceId, sourceVersion, priceId } = source;
    const { priceOn } = options;
    const key = JSON.stringify([
      purchasePath,
      sourceId,
      sourceVersion,
      priceId,
      priceOn,
    ]);
    if (adoptionRequest.current?.key !== key) {
      adoptionRequest.current = { key, requestId: crypto.randomUUID() };
    }
    const { requestId } = adoptionRequest.current;
    void mutate(
      async () => {
        const result = await post<output<typeof planningProcurementResult>>(
          `${purchasePath}/adopt`,
          {
            requestId,
            sourceId,
            sourceVersion,
            priceId,
            priceOn,
          },
        );
        setDraftId(result.draftId);
        setPurchasingProposalId(undefined);
        setPurchasingPrice("");
        return result;
      },
      L("Bestellentwurf angelegt.", "Purchase order draft created."),
    );
  }

  const thresholds = {
    below_minimum: L("Unter Mindestbestand", "Below minimum stock"),
    at_or_below_reorder: L(
      "Am oder unter dem Meldebestand",
      "At or below reorder point",
    ),
    above_reorder: L("Über Meldebestand", "Above reorder point"),
    unconfigured: L(
      "Keine Dispositionsregeln hinterlegt",
      "No replenishment policy set",
    ),
    unknown: L("Unvollständige Dispositionsdaten", "Incomplete planning data"),
  };
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        {title}
      </Button>
      {open && (
        <Modal title={title} onClose={close} wide>
          <div
            className="work-stack min-w-0"
            aria-busy={pending || query.loading}
          >
            <label className="field-label">
              {L("Lager für Disposition", "Planning warehouse")}
              <select
                className="input"
                value={warehouseId ?? ""}
                disabled={pending || !active.length}
                onChange={(event) => {
                  setSelection(event.target.value);
                  setError("");
                  setNotice("");
                  setPurchasingProposalId(undefined);
                  setPurchasingPrice("");
                  setDraftId(undefined);
                }}
              >
                {!active.length && (
                  <option value="">
                    {L(
                      "Kein aktives Standardlager",
                      "No active standard warehouse",
                    )}
                  </option>
                )}
                {active.map(({ id, code, name }) => (
                  <option key={id} value={id}>
                    {code} · {name}
                  </option>
                ))}
              </select>
            </label>
            {query.loading && (
              <p role="status">
                {L("Disposition wird geladen …", "Loading replenishment data…")}
              </p>
            )}
            {query.error && (
              <Alert kind="error">
                {L(
                  "Disposition konnte nicht geladen werden.",
                  "Could not load replenishment data.",
                )}
              </Alert>
            )}
            {error && <Alert kind="error">{error}</Alert>}
            {notice && <Alert kind="success">{notice}</Alert>}
            {path && (error || query.error) && (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setError("");
                  query.refresh();
                  if (purchasePath) purchasing.refresh();
                }}
              >
                {L("Daten neu laden", "Reload data")}
              </Button>
            )}
            {result && (
              <>
                <section aria-labelledby={titleId} className="work-stack">
                  <h3 id={titleId}>
                    {L("Planungsgrundlage", "Planning inputs")}
                  </h3>
                  <p>
                    {L(
                      "Planbestand = freier Bestand + zugeordneter Zulauf − nicht reservierter Bedarf.",
                      "Projected stock = free stock + assigned inbound − unreserved demand.",
                    )}
                  </p>
                  {result.policy && (
                    <p>
                      {L(
                        `Reichweite aus gebuchten Verkäufen der letzten ${result.policy.salesWindowDays} abgeschlossenen Tage.`,
                        `Coverage uses posted sales from the last ${result.policy.salesWindowDays} completed days.`,
                      )}
                    </p>
                  )}
                  <dl className="grid gap-[var(--ods-space-12)] sm:grid-cols-2">
                    {[
                      [L("Freier Bestand", "Free stock"), amount(result.free)],
                      [
                        L("Normaler Zulauf", "Open regular inbound"),
                        amount(result.inbound?.normal),
                      ],
                      [
                        L("Ersatz im Zulauf", "Open replacement inbound"),
                        amount(result.inbound?.replacement),
                      ],
                      [
                        L(
                          "Zulauf ohne Termin",
                          "Inbound with no confirmed date",
                        ),
                        amount(result.inbound?.undated),
                      ],
                      [
                        L(
                          "Zulauf ohne Lagerzuordnung",
                          "Inbound without a warehouse",
                        ),
                        amount(result.inbound?.unassigned),
                      ],
                      [
                        L("Nicht reservierter Bedarf", "Unreserved demand"),
                        amount(result.sales?.unreserved),
                      ],
                      [
                        L("Planbestand", "Projected stock"),
                        amount(result.projected),
                      ],
                      [
                        L("Gebuchte Verkäufe", "Posted sales"),
                        amount(result.sales?.sold),
                      ],
                      [
                        L("Physische Rückgaben", "Physical returns"),
                        amount(result.sales?.returned),
                      ],
                      [
                        L(
                          "Reichweite aus freiem Bestand",
                          "Free stock coverage",
                        ),
                        result.coverageDays === null
                          ? result.coverageState === "no_sales"
                            ? L("Unbekannt – kein Absatz", "Unknown – no sales")
                            : L("Unbekannt", "Unknown")
                          : `${number.format(result.coverageDays)} ${L("Tage", "days")}`,
                      ],
                      [
                        L("Einkaufskosten", "Purchase cost"),
                        L("Nicht verfügbar", "Unavailable"),
                      ],
                    ].map(([label, value]) => (
                      <div key={label} className="[overflow-wrap:anywhere]">
                        <dt>{label}</dt>
                        <dd className="font-semibold">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
                <section
                  className="work-stack"
                  aria-label={L("Bestellvorschlag", "Replenishment suggestion")}
                >
                  <h3>{L("Bestellvorschlag", "Replenishment suggestion")}</h3>
                  {result.policy && (
                    <p>
                      {L("Mindestbestand", "Minimum stock")}{" "}
                      {amount(result.policy.minimum)} ·{" "}
                      {L("Sicherheit", "Safety stock")}{" "}
                      {amount(result.policy.safetyStock)} ·{" "}
                      {L("Meldebestand", "Reorder point")}{" "}
                      {amount(result.policy.reorderPoint)} ·{" "}
                      {L("Maximalbestand", "Target maximum")}{" "}
                      {amount(result.policy.maximum)}
                    </p>
                  )}
                  <p>
                    {thresholds[result.threshold]} · {amount(result.suggested)}
                  </p>
                  {result.exceedsMaximum && (
                    <Alert>
                      {L(
                        "Die vorgeschlagene Menge überschreitet den Maximalbestand.",
                        "The suggested order would exceed the target maximum.",
                      )}
                    </Alert>
                  )}
                  {result.belowSafety && (
                    <Alert kind="warning">
                      {L(
                        "Der Planbestand liegt unter dem Sicherheitsbestand.",
                        "Projected stock is below the safety stock.",
                      )}
                    </Alert>
                  )}
                  {proposal?.status === "open" ? (
                    <>
                      <p>
                        {L("Offener Vorschlag", "Open proposal")} ·{" "}
                        {amount(proposal.quantity)}
                      </p>
                      <div className="flex flex-wrap gap-[var(--ods-space-8)]">
                        {purchasingWrite && !purchasePath && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={!query.fresh || pending}
                            onClick={() => setPurchasingProposalId(proposal.id)}
                          >
                            {L(
                              "Bezugsquellen prüfen",
                              "Review purchasing sources",
                            )}
                          </Button>
                        )}
                        {write && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={!query.fresh || pending}
                            onClick={() => dismissProposal(proposal.id)}
                          >
                            {L("Vorschlag verwerfen", "Dismiss proposal")}
                          </Button>
                        )}
                      </div>
                    </>
                  ) : (
                    write &&
                    result.previewToken && (
                      <Button
                        type="button"
                        disabled={!query.fresh || pending}
                        onClick={createProposal}
                      >
                        {L("Vorschlag speichern", "Save proposal")}
                      </Button>
                    )
                  )}
                  {purchasePath && (
                    <>
                      {purchasing.loading && (
                        <p role="status">
                          {L(
                            "Bezugsquellen werden geprüft …",
                            "Checking purchasing sources…",
                          )}
                        </p>
                      )}
                      {purchasing.error && (
                        <Alert kind="error">
                          {L(
                            "Bezugsquellen konnten nicht geprüft werden.",
                            "Could not check purchasing sources.",
                          )}
                        </Alert>
                      )}
                      {purchasing.fresh && !purchasing.fresh.options.length && (
                        <p>
                          {L(
                            "Keine passende Bezugsquelle mit freigegebenem Preis für diese Menge.",
                            "No eligible purchasing source with a released price for this quantity.",
                          )}
                        </p>
                      )}
                      {purchasing.fresh &&
                        purchasing.fresh.options.length > 0 && (
                          <>
                            <label className="field-label">
                              {L("Bezugsquelle", "Purchasing source")}
                              <select
                                className="input"
                                value={purchasingPrice}
                                disabled={pending}
                                onChange={(event) =>
                                  setPurchasingPrice(event.target.value)
                                }
                              >
                                <option value="">
                                  {L(
                                    "Bezugsquelle wählen",
                                    "Select purchasing source",
                                  )}
                                </option>
                                {purchasing.fresh.options.map((option) => (
                                  <option
                                    key={option.priceId}
                                    value={option.priceId}
                                  >
                                    {option.supplierName} ·{" "}
                                    {locale === "de"
                                      ? option.quantity.replace(".", ",")
                                      : option.quantity}{" "}
                                    {option.unitCode} · {option.unitNet}{" "}
                                    {option.currency} / {option.unitCode}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <Button
                              type="button"
                              disabled={!purchasingPrice || pending}
                              onClick={adoptProposal}
                            >
                              {L(
                                "Bestellentwurf anlegen",
                                "Create purchase order draft",
                              )}
                            </Button>
                          </>
                        )}
                    </>
                  )}
                  {proposal?.status === "accepted" && (
                    <p>
                      {L("An Einkauf übergeben", "Handed off to Purchasing")} ·{" "}
                      {amount(proposal.quantity)}
                    </p>
                  )}
                  {draft && purchasingWrite && (
                    <Button asChild variant="outline">
                      <Link
                        href={`/p/${encodeURIComponent(projectId)}/purchasing/orders?draft=${encodeURIComponent(draft)}`}
                      >
                        {L(
                          "Bestellentwurf öffnen",
                          "Open purchase order draft",
                        )}
                      </Link>
                    </Button>
                  )}
                </section>
                {write && (
                  <form
                    className="work-stack"
                    onSubmit={savePolicy}
                    key={`${warehouseId}:${result.policy?.version ?? 0}`}
                  >
                    <h3>{L("Dispositionsregeln", "Replenishment policy")}</h3>
                    <fieldset
                      className="grid gap-[var(--ods-space-12)] sm:grid-cols-2"
                      disabled={pending || !query.fresh}
                    >
                      {fields.map(([name, de, en, min]) => (
                        <label key={name} className="field-label">
                          {L(de, en)}
                          {name !== "salesWindowDays" &&
                            ` (${result.unitCode})`}
                          <Input
                            name={name}
                            type="number"
                            step={1}
                            min={min}
                            max={
                              name === "salesWindowDays" ? 365 : 2_147_483_647
                            }
                            required={name !== "orderLot"}
                            defaultValue={result.policy?.[name] ?? undefined}
                          />
                        </label>
                      ))}
                    </fieldset>
                    <Button type="submit" disabled={!query.fresh || pending}>
                      {L("Regeln speichern", "Save policy")}
                    </Button>
                  </form>
                )}
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
