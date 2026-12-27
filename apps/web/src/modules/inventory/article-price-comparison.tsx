"use client";

import { formatDateOnly } from "@/lib/date-only";
import { DateField } from "@/components/ui/date-field";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Badge,
  Button,
  Empty,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  formatPrice,
  formatPriceQuantity,
  formatPricePercent,
} from "@/platform/ui/price-format";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import { dropshippingCountry } from "../../../../../packages/schemas/src/purchasing-dropshipping";
import type { PriceComparisonView } from "../../../../../packages/schemas/src/purchasing-comparison";
import type { ArticleUnit } from "./api";
import { ArticleCostBasis } from "./article-cost-basis";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-price-comparison.module.css";

type Item = PriceComparisonView["items"][number];
type Request = {
  quantity: string;
  currency: string;
  asOf: string;
  page: number;
  dropshipCountry?: string;
  referenceUnitCode?: string;
};
const pageSize = 10;
const quantityPattern = "[0-9]{1,12}([.,][0-9]{1,6})?";

const failureText: Record<
  Item["unavailable"][number],
  readonly [string, string]
> = {
  no_current_price: [
    "Kein gültiger Preis in dieser Währung",
    "No current price in this currency",
  ],
  currency_incompatible: [
    "Kein gültiger Preis in dieser Währung",
    "No current price in this currency",
  ],
  unit_incompatible: [
    "Preiseinheit nicht mehr gültig",
    "Price unit is no longer valid",
  ],
  quantity_unrepresentable: [
    "Menge in Preiseinheit nicht exakt darstellbar",
    "Quantity cannot be represented exactly in the price unit",
  ],
  minimum_order_quantity: [
    "Mindestbestellmenge unterschritten",
    "Below minimum order quantity",
  ],
  order_multiple: ["Bestellvielfaches nicht erfüllt", "Order multiple not met"],
};

function StockReport({
  stock,
  locale,
}: {
  stock: Item["stock"];
  locale: Locale;
}) {
  const de = locale === "de";
  if (stock.status === "missing")
    return <span>{de ? "Kein Bestandsbericht" : "No stock report"}</span>;
  const coverage =
    stock.status === "stale"
      ? de
        ? "Veraltet"
        : "Stale"
      : stock.coverage === "sufficient"
        ? de
          ? "Menge verfügbar"
          : "Quantity reported available"
        : stock.coverage === "insufficient"
          ? de
            ? "Menge nicht verfügbar"
            : "Reported stock below quantity"
          : de
            ? "Verfügbarkeit unbekannt"
            : "Availability unknown";
  return (
    <div className={styles.cell}>
      <span>{coverage}</span>
      <span>
        {formatPriceQuantity(stock.quantity, locale)}{" "}
        {formatPriceUnit(stock.unitCode, locale)}
      </span>
      <time dateTime={stock.observedAt}>
        {new Intl.DateTimeFormat(de ? "de-DE" : "en", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "UTC",
        }).format(new Date(stock.observedAt))}{" "}
        UTC
      </time>
    </div>
  );
}

export function ArticlePriceComparison({
  articleId,
  projectId,
  baseUnitCode,
  locale,
  allowManualEdit,
  sourcesRevision,
  articleUnits,
  onCostBasisChanged,
}: {
  articleId: string;
  projectId: string;
  baseUnitCode: string | null;
  locale: Locale;
  allowManualEdit: boolean;
  sourcesRevision: number;
  articleUnits: readonly ArticleUnit[];
  onCostBasisChanged?: () => void;
}) {
  const de = locale === "de";
  const heading = useId();
  const [submitted, setSubmitted] = useState<Request | null>(null);
  const [costRefresh, setCostRefresh] = useState(0);
  const [quantity, setQuantity] = useState("1");
  const [currency, setCurrency] = useState("EUR");
  const [referenceUnitCode, setReferenceUnitCode] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [direct, setDirect] = useState(false);
  const [destination, setDestination] = useState("");
  const destinationValid = dropshippingCountry.safeParse(destination);
  const comparable =
    /^[0-9]{1,12}(?:[.,][0-9]{1,6})?$/.test(quantity.trim()) &&
    /[1-9]/.test(quantity);
  const query = useInventoryQuery<PriceComparisonView>(
    submitted
      ? `/projects/${encodeURIComponent(projectId)}/purchasing/articles/${encodeURIComponent(articleId)}/price-comparison?${new URLSearchParams(
          {
            quantity: submitted.quantity,
            currency: submitted.currency,
            asOf: submitted.asOf,
            page: String(submitted.page),
            pageSize: String(pageSize),
            ...(submitted.referenceUnitCode && {
              referenceUnitCode: submitted.referenceUnitCode,
            }),
            ...(submitted.dropshipCountry && {
              dropshipCountry: submitted.dropshipCountry,
            }),
          },
        )}`
      : null,
  );
  const lastSourcesRevision = useRef(sourcesRevision);
  useEffect(() => {
    if (lastSourcesRevision.current === sourcesRevision) return;
    lastSourcesRevision.current = sourcesRevision;
    if (submitted) query.refresh();
  }, [sourcesRevision, submitted, query]);
  const data = query.fresh;
  const referenceUnits =
    query.last?.referenceUnits ??
    (baseUnitCode
      ? articleUnits
          .filter(({ roles }) => roles.includes("purchase"))
          .map(({ unitCode, numerator, denominator }) => ({
            unitCode,
            numerator,
            denominator,
            baseUnitCode,
          }))
      : []);
  const totalPages = data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1;

  function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!comparable || (direct && !destinationValid.success)) return;
    const next: Request = {
      quantity: quantity.trim().replace(",", "."),
      currency: currency.trim().toUpperCase(),
      asOf: date,
      page: 1,
      ...((referenceUnitCode || baseUnitCode) && {
        referenceUnitCode: referenceUnitCode || baseUnitCode || undefined,
      }),
      ...(direct && destinationValid.success
        ? { dropshipCountry: destinationValid.data }
        : {}),
    };
    setCostRefresh((revision) => revision + 1);
    if (submitted && JSON.stringify(next) === JSON.stringify(submitted))
      query.refresh();
    else setSubmitted(next);
  }

  return (
    <section className={styles.panel} aria-labelledby={heading}>
      <h3 id={heading}>
        {de ? "Einkaufspreise vergleichen" : "Compare purchase prices"}
      </h3>
      <form className={styles.form} onSubmit={compare}>
        <label>
          {referenceUnitCode
            ? de
              ? "Menge in Vergleichseinheit"
              : "Quantity in reference unit"
            : de
              ? "Menge in Basiseinheit"
              : "Quantity in base unit"}
          {(referenceUnitCode || baseUnitCode) &&
            ` (${formatPriceUnit(referenceUnitCode || baseUnitCode || "", locale)})`}
          <Input
            required
            inputMode="decimal"
            pattern={quantityPattern}
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </label>
        {referenceUnits.some((unit) => unit.unitCode !== baseUnitCode) && (
          <label>
            {de ? "Vergleichseinheit" : "Reference unit"}
            <select
              className="input"
              value={referenceUnitCode}
              onChange={(event) => setReferenceUnitCode(event.target.value)}
            >
              <option value="">
                {baseUnitCode
                  ? formatPriceUnit(baseUnitCode, locale)
                  : de
                    ? "Basiseinheit"
                    : "Base unit"}
              </option>
              {referenceUnits
                .filter((unit) => unit.unitCode !== baseUnitCode)
                .map((unit) => (
                  <option key={unit.unitCode} value={unit.unitCode}>
                    {formatPriceUnit(unit.unitCode, locale)} · {unit.numerator}/
                    {unit.denominator}{" "}
                    {formatPriceUnit(unit.baseUnitCode, locale)}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label>
          {de ? "Währung" : "Currency"}
          <Input
            required
            autoCapitalize="characters"
            minLength={3}
            maxLength={4}
            pattern="[A-Za-z]{3,4}"
            value={currency}
            onChange={(event) => setCurrency(event.target.value)}
          />
        </label>
        <DateField
          label={de ? "Preisdatum" : "Price date"}
          locale={locale}
          required
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
        <label>
          {de ? "Lieferweg" : "Delivery mode"}
          <select
            className="input"
            value={direct ? "direct" : "stock"}
            onChange={(event) => setDirect(event.target.value === "direct")}
          >
            <option value="stock">
              {de ? "Lagerbeschaffung" : "Stock purchasing"}
            </option>
            <option value="direct">
              {de ? "Direktversand" : "Dropshipping"}
            </option>
          </select>
        </label>
        {direct && (
          <label>
            {de ? "Zielland (ISO-Code)" : "Destination country (ISO code)"}
            <Input
              required
              autoCapitalize="characters"
              maxLength={2}
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
            />
          </label>
        )}
        <Button
          type="submit"
          disabled={!comparable || (direct && !destinationValid.success)}
        >
          {de ? "Vergleichen" : "Compare"}
        </Button>
      </form>
      {query.loading && (
        <Loading
          label={de ? "Preise werden verglichen …" : "Comparing prices…"}
        />
      )}
      {query.error &&
        (query.error instanceof ApiError &&
        query.error.code === "CURRENCY_UNSUPPORTED" ? (
          <p role="alert">
            {de
              ? "Diese Währung ist nicht verfügbar."
              : "This currency is not supported."}
          </p>
        ) : query.error instanceof ApiError &&
          query.error.code === "DROPSHIPPING_DESTINATION_BLOCKED" ? (
          <p role="alert">
            {de
              ? "Die Artikelprüfung erlaubt dieses Zielland nicht."
              : "The article policy does not allow this destination."}
          </p>
        ) : (
          <InventoryRequestError
            error={query.error}
            locale={locale}
            retry={query.refresh}
          />
        ))}
      {data && (
        <>
          <p role="status">
            {de
              ? "Sortiert nach Nettogesamtpreis für"
              : "Sorted by net total for"}{" "}
            {data.quantity} {data.referenceUnitCode ?? data.baseUnitCode},{" "}
            {data.currency} · <time dateTime={data.asOf}>{data.asOf}</time>.{" "}
            {de
              ? "Fracht, Steuern und Skonto werden separat behandelt."
              : "Freight, taxes and early-payment discounts are handled separately."}
          </p>
          {data.dropshipCountry && (
            <p>
              {de
                ? "Freigegebene Bezugsquellen für Direktversand nach"
                : "Approved dropshipping sources for"}{" "}
              {data.dropshipCountry}
            </p>
          )}
          {data.items.length === 0 ? (
            <Empty
              title={
                data.dropshipCountry
                  ? de
                    ? "Keine freigegebenen Bezugsquellen für dieses Zielland"
                    : "No approved sources for this destination"
                  : de
                    ? "Keine aktiven Angebote"
                    : "No active offers"
              }
            />
          ) : (
            <div
              className={styles.tableRegion}
              tabIndex={0}
              role="region"
              aria-label={
                de ? "Vergleichsergebnisse" : "Price comparison results"
              }
            >
              <table
                className={styles.table}
                aria-label={
                  de ? "Einkaufspreisvergleich" : "Purchase price comparison"
                }
              >
                <thead>
                  <tr>
                    <th scope="col">{de ? "Lieferant" : "Supplier"}</th>
                    <th scope="col">
                      {de ? "Preis / Menge" : "Price / quantity"}
                    </th>
                    <th scope="col" aria-sort="ascending">
                      {de ? "Netto gesamt" : "Net total"}
                    </th>
                    <th scope="col">
                      {de
                        ? "Gemeldeter Fremdbestand"
                        : "Reported supplier stock"}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row) => {
                    const { quote } = row;
                    const href = quote
                      ? `/p/${encodeURIComponent(projectId)}/purchasing?${new URLSearchParams(
                          {
                            supplier: row.supplierId,
                            source: row.sourceId,
                            price: quote.priceId,
                          },
                        )}`
                      : null;
                    return (
                      <tr key={row.sourceId}>
                        <th scope="row">
                          <div className={styles.cell}>
                            {href ? (
                              <Link href={href}>{row.supplierName}</Link>
                            ) : (
                              row.supplierName
                            )}
                            <span>
                              {row.supplierSku}
                              {row.supplierLabel && ` · ${row.supplierLabel}`}
                            </span>
                            {row.preferred && (
                              <span>
                                <Badge tone="success">
                                  {de ? "Bevorzugt" : "Preferred"}
                                </Badge>
                              </span>
                            )}
                            {quote &&
                              data.cheapestSourceId === row.sourceId && (
                                <span>
                                  <Badge>
                                    {de ? "Günstigster Preis" : "Lowest price"}
                                  </Badge>
                                </span>
                              )}
                            {row.leadTimeDays != null && (
                              <span>
                                {de ? "Lieferzeit" : "Lead time"} ·{" "}
                                {row.leadTimeDays} {de ? "Tage" : "days"}
                              </span>
                            )}
                            {row.packagingUnitCode && (
                              <span>
                                {de ? "Verpackung" : "Packaging"} ·{" "}
                                {formatPriceUnit(row.packagingUnitCode, locale)}
                              </span>
                            )}
                          </div>
                        </th>
                        <td>
                          {quote ? (
                            <div className={styles.cell}>
                              <span>
                                {formatPrice(
                                  quote.unitNet,
                                  data.currency,
                                  locale,
                                )}{" "}
                                / {formatPriceUnit(quote.unitCode, locale)}
                              </span>
                              <span>
                                {formatPriceQuantity(
                                  quote.orderQuantity,
                                  locale,
                                )}{" "}
                                {formatPriceUnit(quote.unitCode, locale)}
                              </span>
                              {quote.referenceUnitNet &&
                                quote.unitCode !== data.referenceUnitCode && (
                                  <span>
                                    {formatPrice(
                                      quote.referenceUnitNet,
                                      data.currency,
                                      locale,
                                    )}{" "}
                                    /{" "}
                                    {formatPriceUnit(
                                      data.referenceUnitCode ??
                                        data.baseUnitCode,
                                      locale,
                                    )}
                                  </span>
                                )}
                              {quote.appliedTierMinimum && (
                                <span>
                                  {de ? "Staffel ab" : "Tier from"}{" "}
                                  {formatPriceQuantity(
                                    quote.appliedTierMinimum,
                                    locale,
                                  )}
                                </span>
                              )}
                              {quote.appliedDiscountBasisPoints != null &&
                                quote.appliedDiscountMinimum && (
                                  <span>
                                    {de ? "Rabatt" : "Discount"}{" "}
                                    {formatPricePercent(
                                      String(
                                        quote.appliedDiscountBasisPoints / 100,
                                      ),
                                      locale,
                                    )}{" "}
                                    {de ? "ab" : "from"}{" "}
                                    {formatPriceQuantity(
                                      quote.appliedDiscountMinimum,
                                      locale,
                                    )}{" "}
                                    {formatPriceUnit(quote.unitCode, locale)}
                                  </span>
                                )}
                              {quote.priceList && (
                                <span>
                                  {quote.priceList.name} · Revision{" "}
                                  {quote.priceList.revision}
                                </span>
                              )}
                              <span>
                                {formatDateOnly(quote.validFrom, locale)}
                                {quote.validUntil && ` – ${formatDateOnly(quote.validUntil, locale)}`}
                              </span>
                            </div>
                          ) : (
                            <div className={styles.cell}>
                              {row.unavailable.map((reason) => (
                                <span key={reason}>
                                  {failureText[reason][de ? 0 : 1]}
                                </span>
                              ))}
                            </div>
                          )}
                          {row.options
                            ?.filter(
                              (option) =>
                                (quote
                                  ? option.unitCode === quote.unitCode
                                  : true) &&
                                (option.minimumOrderQuantity ||
                                  option.orderMultiple),
                            )
                            .map((option) => (
                              <div
                                className={styles.cell}
                                key={option.unitCode}
                              >
                                {option.minimumOrderQuantity && (
                                  <span>
                                    {de
                                      ? "Mindestbestellmenge"
                                      : "Minimum order quantity"}{" "}
                                    ·{" "}
                                    {formatPriceQuantity(
                                      option.minimumOrderQuantity,
                                      locale,
                                    )}{" "}
                                    {formatPriceUnit(option.unitCode, locale)}
                                  </span>
                                )}
                                {option.orderMultiple && (
                                  <span>
                                    {de
                                      ? "Bestellvielfaches"
                                      : "Order multiple"}{" "}
                                    ·{" "}
                                    {formatPriceQuantity(
                                      option.orderMultiple,
                                      locale,
                                    )}{" "}
                                    {formatPriceUnit(option.unitCode, locale)}
                                  </span>
                                )}
                              </div>
                            ))}
                          {!!row.otherCurrencies?.length && (
                            <p>
                              {de ? "Weitere Währungen" : "Other currencies"} ·{" "}
                              {row.otherCurrencies.join(", ")}
                            </p>
                          )}
                        </td>
                        <td>
                          {quote
                            ? formatPrice(quote.totalNet, data.currency, locale)
                            : "—"}
                        </td>
                        <td>
                          <StockReport stock={row.stock} locale={locale} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {submitted && (totalPages > 1 || submitted.page > 1) && (
            <div className="work-actions">
              <Button
                type="button"
                variant="outline"
                disabled={submitted.page <= 1}
                onClick={() =>
                  setSubmitted({ ...submitted, page: submitted.page - 1 })
                }
              >
                {de ? "Zurück" : "Previous"}
              </Button>
              <span>
                {submitted.page} / {totalPages}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={submitted.page >= totalPages}
                onClick={() =>
                  setSubmitted({ ...submitted, page: submitted.page + 1 })
                }
              >
                {de ? "Weiter" : "Next"}
              </Button>
            </div>
          )}
        </>
      )}
      {submitted && (
        <ArticleCostBasis
          key={costRefresh}
          projectId={projectId}
          articleId={articleId}
          locale={locale}
          currency={submitted.currency}
          asOf={submitted.asOf}
          unitCode={submitted.referenceUnitCode}
          allowManualEdit={allowManualEdit}
          onChanged={onCostBasisChanged}
          sourcesRevision={sourcesRevision}
        />
      )}
    </section>
  );
}
