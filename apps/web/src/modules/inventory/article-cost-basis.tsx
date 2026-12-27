"use client";

import { DateField } from "@/components/ui/date-field";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { api, ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { formatPrice, priceInputText } from "@/platform/ui/price-format";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import type { z } from "zod";
import type {
  PurchaseCostBasis,
  PurchaseManualCostInput,
  purchaseManualCostHistory,
} from "../../../../../packages/schemas/src/purchasing-cost-basis";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-price-comparison.module.css";

type ManualHistory = z.output<typeof purchaseManualCostHistory>;
type Unavailable = Extract<
  PurchaseCostBasis["lastActual"],
  { status: "unavailable" }
>;
const reasonLabels: Record<Unavailable["reason"], readonly [string, string]> = {
  no_history: [
    "Keine akzeptierten Eingänge verfügbar",
    "No accepted receipts available",
  ],
  incompatible_unit: [
    "Einheit lässt sich nicht sicher umrechnen",
    "Unit cannot be converted reliably",
  ],
  currency_mismatch: [
    "Keine Eingänge in dieser Währung",
    "No receipts in this currency",
  ],
  incomplete_history: [
    "Unvollständige Kostennachweise",
    "Incomplete cost evidence",
  ],
  history_limit: [
    "Auswertungsgrenze der Eingangshistorie erreicht",
    "Receipt history exceeds the calculation limit",
  ],
  no_manual_cost: [
    "Kein manueller Kalkulations-EK hinterlegt",
    "No manual calculation cost is set",
  ],
  missing_order_amounts: [
    "Auftragskosten unvollständig",
    "Order costs are incomplete",
  ],
};

const amountPattern = "[0-9]{1,12}([.,][0-9]{1,6})?";

function basisAmount(
  value:
    | Pick<
        Extract<PurchaseCostBasis["lastActual"], { status: "available" }>,
        "status" | "net"
      >
    | Unavailable,
  basis: Pick<PurchaseCostBasis, "currency" | "unitCode">,
  locale: Locale,
): string {
  return value.status === "available"
    ? `${formatPrice(value.net, basis.currency, locale)} / ${formatPriceUnit(basis.unitCode, locale)}`
    : reasonLabels[value.reason][locale === "de" ? 0 : 1];
}

function ReceiptCosts({
  basis,
  projectId,
  locale,
}: {
  basis: PurchaseCostBasis;
  projectId: string;
  locale: Locale;
}) {
  const actual = basis.lastActual;
  if (actual.status !== "available") return null;
  const de = locale === "de";
  const { provenance, landed } = actual;
  return (
    <>
      <p>
        <time dateTime={provenance.occurredAt}>
          {provenance.occurredAt.slice(0, 10)}
        </time>
        {" · "}
        <Link
          href={`/p/${encodeURIComponent(projectId)}/purchasing/orders?order=${encodeURIComponent(provenance.orderId)}`}
        >
          {de ? "Einkaufsbeleg öffnen" : "Open purchase order"}
        </Link>
      </p>
      <details className={styles.costDetails}>
        <summary>
          {de ? "Kalkulatorische Bezugskosten" : "Allocated landed costs"}
        </summary>
        {landed.status === "available" ? (
          <dl className={styles.costBreakdown}>
            <div>
              <dt>{de ? "Fracht" : "Freight"}</dt>
              <dd>{formatPrice(landed.freightNet, basis.currency, locale)}</dd>
            </div>
            <div>
              <dt>{de ? "Mindermengenzuschlag" : "Minimum order surcharge"}</dt>
              <dd>{formatPrice(landed.minimumNet, basis.currency, locale)}</dd>
            </div>
            <div>
              <dt>{de ? "Direktversand" : "Dropshipping"}</dt>
              <dd>{formatPrice(landed.dropshipNet, basis.currency, locale)}</dd>
            </div>
            <div>
              <dt>{de ? "Bezugskosten gesamt" : "Total allocated charges"}</dt>
              <dd>
                {formatPrice(landed.additionalNet, basis.currency, locale)}
              </dd>
            </div>
            <div>
              <dt>
                {de
                  ? "EK inklusive Bezugskosten je Einheit"
                  : "Cost including allocated charges per unit"}
              </dt>
              <dd>
                {formatPrice(landed.net, basis.currency, locale)} /{" "}
                {formatPriceUnit(basis.unitCode, locale)}
              </dd>
            </div>
          </dl>
        ) : (
          <p>{reasonLabels[landed.reason][de ? 0 : 1]}</p>
        )}
      </details>
    </>
  );
}

function ManualCostDialog({
  basis,
  path,
  contextPath,
  retire,
  locale,
  onClose,
  onSaved,
}: {
  basis: PurchaseCostBasis;
  path: string;
  contextPath: string;
  retire: boolean;
  locale: Locale;
  onClose: () => void;
  onSaved: () => void;
}) {
  const de = locale === "de";
  const [net, setNet] = useState(
    basis.manual.status === "available"
      ? priceInputText(basis.manual.net, locale, true)
      : "",
  );
  const [effectiveOn, setEffectiveOn] = useState(basis.asOf);
  const [reason, setReason] = useState("");
  const [expectedVersion, setExpectedVersion] = useState(basis.manualVersion);
  const [error, setError] = useState<
    "conflict" | "failed" | "permission" | null
  >(null);
  const [pending, setPending] = useState(false);
  const [review, setReview] = useState<PurchaseCostBasis["manual"] | null>(
    null,
  );
  const retry = useRef<{ payload: string; key: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || error === "conflict" || error === "permission") return;
    const data: Omit<PurchaseManualCostInput, "requestId"> = {
      expectedVersion,
      currency: basis.currency,
      unitCode: basis.unitCode,
      effectiveOn,
      net: retire ? null : net.trim().replace(",", "."),
      reason: reason.trim(),
    };
    if (!data.reason || !data.effectiveOn) return;
    const payload = JSON.stringify(data);
    if (retry.current?.payload !== payload)
      retry.current = { payload, key: crypto.randomUUID() };
    setPending(true);
    setError(null);
    try {
      await post(`${path}/manual`, { ...data, requestId: retry.current.key });
      onSaved();
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 409
          ? "conflict"
          : failure instanceof ApiError &&
              [401, 403, 404].includes(failure.status)
            ? "permission"
            : "failed",
      );
    } finally {
      setPending(false);
    }
  }

  async function reload() {
    setPending(true);
    try {
      const current = await api<PurchaseCostBasis>(contextPath);
      if (!current.canWriteManual) {
        setError("permission");
        return;
      }
      setExpectedVersion(current.manualVersion);
      setReview(current.manual);
      setError(null);
    } catch {
      setError("conflict");
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      closeLabel={de ? "Dialog schließen" : "Close dialog"}
      title={
        retire
          ? de
            ? "Manuellen EK beenden"
            : "Retire manual cost"
          : de
            ? "Manuellen EK festlegen"
            : "Set manual cost"
      }
      description={`${basis.currency} / ${formatPriceUnit(basis.unitCode, locale)}`}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <form className={styles.costEditor} onSubmit={submit}>
        {!retire && (
          <label>
            {de ? "Manueller Netto-EK je Einheit" : "Manual net cost per unit"}
            <Input
              required
              inputMode="decimal"
              pattern={amountPattern}
              disabled={pending}
              value={net}
              onChange={(event) => setNet(event.target.value)}
            />
          </label>
        )}
        <DateField
          label={de ? "Wirksam ab" : "Effective on"}
          locale={locale}
          required
          disabled={pending}
          value={effectiveOn}
          onChange={(event) => setEffectiveOn(event.target.value)}
        />
        <label>
          {de ? "Begründung" : "Reason"}
          <Input
            required
            maxLength={300}
            disabled={pending}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        {review && (
          <p role="status">
            {de ? "Aktuell gespeichert" : "Current saved value"} ·{" "}
            {basisAmount(review, basis, locale)}
          </p>
        )}
        {error === "conflict" && (
          <Alert kind="error">
            <p>
              {de
                ? "Der manuelle EK wurde zwischenzeitlich geändert. Lade den aktuellen Stand und prüfe deinen Entwurf."
                : "The manual cost changed. Reload the current value and review your draft."}
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => void reload()}
            >
              {de ? "Aktuellen Stand laden" : "Reload current value"}
            </Button>
          </Alert>
        )}
        {error === "permission" && (
          <Alert kind="error">
            {de
              ? "Der manuelle EK kann mit dieser Berechtigung nicht geändert werden."
              : "Your access does not allow changes to manual cost."}
          </Alert>
        )}
        {error === "failed" && (
          <Alert kind="error">
            {de
              ? "Die Änderung konnte nicht bestätigt werden. Versuche es mit denselben Werten erneut."
              : "The change could not be confirmed. Retry with the same values."}
          </Alert>
        )}
        <div className="work-actions">
          <Button
            type="submit"
            disabled={
              pending ||
              !reason.trim() ||
              error === "conflict" ||
              error === "permission"
            }
          >
            {retire
              ? de
                ? "Beendigung bestätigen"
                : "Confirm retirement"
              : de
                ? "Manuellen EK bestätigen"
                : "Confirm manual cost"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            {de ? "Abbrechen" : "Cancel"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ArticleCostBasis({
  projectId,
  articleId,
  locale,
  currency,
  asOf,
  unitCode,
  allowManualEdit,
  onChanged,
  sourcesRevision = 0,
}: {
  projectId: string;
  articleId: string;
  locale: Locale;
  currency: string;
  asOf: string;
  unitCode?: string;
  allowManualEdit: boolean;
  onChanged?: () => void;
  sourcesRevision?: number;
}) {
  const heading = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusSavedResult = useRef(false);
  const de = locale === "de";
  const path = `/projects/${encodeURIComponent(projectId)}/purchasing/articles/${encodeURIComponent(articleId)}/cost-basis`;
  const contextPath = `${path}?${new URLSearchParams({ currency, asOf, ...(unitCode && { unitCode }) })}`;
  const query = useInventoryQuery<PurchaseCostBasis>(contextPath);
  const basis = query.fresh;
  const lastSourcesRevision = useRef(sourcesRevision);
  useEffect(() => {
    if (lastSourcesRevision.current === sourcesRevision) return;
    lastSourcesRevision.current = sourcesRevision;
    query.refresh();
  }, [sourcesRevision, query]);
  const [editing, setEditing] = useState<"set" | "retire" | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    if (!focusSavedResult.current || query.loading) return;
    focusSavedResult.current = false;
    headingRef.current?.focus();
  }, [query.loading, confirmed]);
  const history = useInventoryQuery<ManualHistory>(
    historyOpen && basis
      ? `${path}/manual/history?${new URLSearchParams({ currency, page: String(page), pageSize: "10" })}`
      : null,
  );
  const manual = basis?.manual;
  const average = basis?.weightedAverage;
  return (
    <section className={styles.costPanel} aria-labelledby={heading}>
      <h4 id={heading} ref={headingRef} tabIndex={-1}>
        {de ? "Kalkulations-EK" : "Purchase cost basis"}
      </h4>
      {query.loading && (
        <Loading
          label={
            de ? "Kalkulations-EK wird geladen …" : "Loading purchase costs…"
          }
        />
      )}
      {query.error && (
        <InventoryRequestError
          error={query.error}
          retry={query.refresh}
          locale={locale}
        />
      )}
      {confirmed && (
        <p role="status">
          {de
            ? "Manueller Kalkulations-EK aktualisiert."
            : "Manual calculation cost updated."}
        </p>
      )}
      {basis && (
        <>
          <p>
            {basis.currency} / {formatPriceUnit(basis.unitCode, locale)} ·{" "}
            <time dateTime={basis.asOf}>{basis.asOf}</time>
          </p>
          <div className={styles.costGrid}>
            <article aria-labelledby={`${heading}-actual`}>
              <h5 id={`${heading}-actual`}>
                {de ? "Letzter tatsächlicher EK" : "Latest accepted cost"}
              </h5>
              <p>{basisAmount(basis.lastActual, basis, locale)}</p>
              <ReceiptCosts {...{ basis, locale, projectId }} />
            </article>
            <article aria-labelledby={`${heading}-average`}>
              <h5 id={`${heading}-average`}>
                {de
                  ? "Gewichteter Einkaufsdurchschnitt"
                  : "Weighted purchase average"}
              </h5>
              <p>{basisAmount(basis.weightedAverage, basis, locale)}</p>
              {average?.status === "available" && (
                <p>
                  {average.provenance.from} – {average.provenance.through} ·{" "}
                  {average.provenance.eventCount}{" "}
                  {average.provenance.eventCount === 1
                    ? de
                      ? "Eingang"
                      : "receipt"
                    : de
                      ? "Eingänge"
                      : "receipts"}
                </p>
              )}
            </article>
            <article aria-labelledby={`${heading}-manual`}>
              <h5 id={`${heading}-manual`}>
                {de ? "Manueller Kalkulations-EK" : "Manual calculation cost"}
              </h5>
              <p>{basisAmount(basis.manual, basis, locale)}</p>
              {manual?.status === "available" && (
                <p>
                  {manual.provenance.effectiveOn} · {manual.provenance.reason}
                </p>
              )}
              {allowManualEdit && basis.canWriteManual && (
                <div className="work-actions">
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    onClick={() => setEditing("set")}
                  >
                    {de ? "Manuellen EK festlegen" : "Set manual cost"}
                  </Button>
                  {manual?.status === "available" && (
                    <Button
                      size="sm"
                      type="button"
                      variant="outline"
                      onClick={() => setEditing("retire")}
                    >
                      {de ? "Beenden" : "Retire"}
                    </Button>
                  )}
                </div>
              )}
            </article>
          </div>
          <details
            className={styles.costDetails}
            onToggle={(event) => setHistoryOpen(event.currentTarget.open)}
          >
            <summary>
              {de ? "Historie des manuellen EK" : "Manual cost history"}
            </summary>
            {history.loading && (
              <Loading
                label={de ? "Historie wird geladen …" : "Loading history…"}
              />
            )}
            {history.error && (
              <InventoryRequestError
                error={history.error}
                retry={history.refresh}
                locale={locale}
              />
            )}
            {history.fresh?.items.length === 0 && (
              <p>
                {de
                  ? "Keine manuellen Revisionen vorhanden."
                  : "No manual revisions yet."}
              </p>
            )}
            {!!history.fresh?.items.length && (
              <ol className={styles.costHistory}>
                {history.fresh.items.map((row) => (
                  <li key={row.revisionId}>
                    <time dateTime={row.effectiveOn}>{row.effectiveOn}</time>
                    {" · "}
                    {row.net === null
                      ? de
                        ? "Beendet"
                        : "Retired"
                      : `${formatPrice(row.net, row.currency, locale)} / ${formatPriceUnit(row.unitCode, locale)}`}
                    {` · Version ${row.version} · ${row.reason}`}
                  </li>
                ))}
              </ol>
            )}
            {history.fresh &&
              (page > 1 ||
                history.fresh.total > page * history.fresh.pageSize) && (
                <div className="work-actions">
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    disabled={page === 1}
                    onClick={() => setPage(page - 1)}
                  >
                    {de ? "Zurück" : "Previous"}
                  </Button>
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    disabled={
                      history.fresh.total <= page * history.fresh.pageSize
                    }
                    onClick={() => setPage(page + 1)}
                  >
                    {de ? "Weiter" : "Next"}
                  </Button>
                </div>
              )}
          </details>
          {editing && basis.canWriteManual && (
            <ManualCostDialog
              {...{ basis, path, contextPath, locale }}
              retire={editing === "retire"}
              onClose={() => setEditing(null)}
              onSaved={() => {
                setEditing(null);
                focusSavedResult.current = true;
                setConfirmed(true);
                setPage(1);
                query.refresh();
                history.refresh();
                onChanged?.();
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
