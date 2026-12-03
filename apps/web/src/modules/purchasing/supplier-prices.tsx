"use client";

import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  PurchasePriceUnit,
  SourcePrice,
  SupplierSource,
} from "../../../../../packages/schemas/src/purchasing";
import {
  label,
  purchasingError,
  useScopedResource,
  type Page,
} from "./requests";
import { PurchaseOrderDraftPanel } from "./purchase-order-draft";
import styles from "./supplier-workspace.module.css";

export function SupplierPricesDialog({
  path,
  source,
  supplierActive,
  locale,
  onClose,
}: {
  path: string;
  source: SupplierSource;
  supplierActive: boolean;
  locale: Locale;
  onClose: () => void;
}) {
  const L = label(locale);
  const [page, setPage] = useState(1);
  const [unitCode, setUnit] = useState("");
  const [currency, setCurrency] = useState("");
  const [net, setNet] = useState("");
  const [validFrom, setValidFrom] = useState("");
  const [pending, setPending] = useState(false);
  const [draftPending, setDraftPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const writeAvailable = source.active && supplierActive;
  const history = useScopedResource<
    Page<SourcePrice> & { sourceVersion: number }
  >(`${path}/prices?page=${page}`);
  const options = useScopedResource<{
    currencies: string[];
    units: PurchasePriceUnit[];
  }>(writeAvailable ? `${path}/price-options` : null);
  const selectedUnit = options.data?.units.find(
    (unit) => unit.unitCode === unitCode,
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !history.data || !selectedUnit || !currency || !validFrom)
      return;
    setError(null);
    setPending(true);
    try {
      await post(`${path}/prices`, {
        version: history.data.sourceVersion,
        unitCode,
        currency,
        net: net.trim().replace(",", "."),
        validFrom,
      });
      setNet("");
      setPage(1);
      history.refresh();
    } catch (reason) {
      setError(purchasingError(reason, locale));
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Einkaufspreise", "Purchase prices")}
      description={`${source.article.name} · ${source.supplierSku}`}
      onClose={() => {
        if (!pending && !draftPending) onClose();
      }}
    >
      <div className={styles.stack}>
        {writeAvailable && options.error && (
          <Alert kind="error">{purchasingError(options.error, locale)}</Alert>
        )}
        {writeAvailable && !options.error && options.loading && (
          <Loading label={L("Lädt …", "Loading…")} />
        )}
        {options.data && (
          <form className={styles.stack} onSubmit={submit}>
            <div className={styles.formGrid}>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Nettopreis", "Net price")}
                </span>
                <Input
                  required
                  type="text"
                  inputMode="decimal"
                  maxLength={19}
                  value={net}
                  pattern="[0-9]{1,12}([.,][0-9]{1,6})?"
                  onChange={(event) => setNet(event.target.value)}
                />
              </label>
              <label className={styles.field}>
                <span className="field-label">{L("Währung", "Currency")}</span>
                <select
                  className="input"
                  required
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                >
                  <option value="">
                    {L("Währung auswählen", "Select currency")}
                  </option>
                  {options.data.currencies.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Einkaufseinheit", "Purchasing unit")}
                </span>
                <select
                  className="input"
                  required
                  value={unitCode}
                  onChange={(event) => setUnit(event.target.value)}
                >
                  <option value="">
                    {L("Einheit auswählen", "Select unit")}
                  </option>
                  {options.data.units.map((unit) => (
                    <option key={unit.unitCode} value={unit.unitCode}>
                      {unit.unitCode}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Gültig ab", "Effective from")}
                </span>
                <Input
                  type="date"
                  required
                  value={validFrom}
                  onChange={(event) => setValidFrom(event.target.value)}
                />
              </label>
            </div>
            {selectedUnit && (
              <p>
                {L("Umrechnung", "Conversion")} · 1 {selectedUnit.unitCode} ={" "}
                {selectedUnit.numerator}/{selectedUnit.denominator}{" "}
                {selectedUnit.baseUnitCode}
              </p>
            )}
            {error && <Alert kind="error">{error}</Alert>}
            <div className={styles.actions}>
              <Button
                type="submit"
                disabled={
                  pending ||
                  !history.data ||
                  !selectedUnit ||
                  !currency ||
                  !net ||
                  !validFrom
                }
              >
                {L("Preisrevision anlegen", "Append price revision")}
              </Button>
            </div>
          </form>
        )}
        {history.error && (
          <Alert kind="error">{purchasingError(history.error, locale)}</Alert>
        )}
        {history.loading && <Loading label={L("Lädt …", "Loading…")} />}
        {history.data?.items.length === 0 && (
          <p>
            {L("Keine Preisrevisionen vorhanden.", "No price revisions yet.")}
          </p>
        )}
        {!!history.data?.items.length && (
          <ul
            className={styles.sourceList}
            aria-label={L("Preisrevisionen", "Price revisions")}
          >
            {history.data.items.map((row) => (
              <li className={styles.sourceRow} key={row.id}>
                <span>
                  {row.net} {row.currency} / {row.unitCode}
                </span>
                <span>
                  {L("Gültig ab", "Effective from")} {row.validFrom} ·{" "}
                  {L("Version", "Version")} {row.sourceVersion}
                </span>
              </li>
            ))}
          </ul>
        )}
        {(page > 1 ||
          (history.data?.total ?? 0) > (history.data?.pageSize ?? 30)) && (
          <div className={styles.actions}>
            <Button
              type="button"
              variant="outline"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              {L("Zurück", "Previous")}
            </Button>
            <span>{page}</span>
            <Button
              type="button"
              variant="outline"
              disabled={
                !history.data ||
                history.data.total <= page * history.data.pageSize
              }
              onClick={() => setPage(page + 1)}
            >
              {L("Weiter", "Next")}
            </Button>
          </div>
        )}
        <PurchaseOrderDraftPanel
          source={source}
          path={path}
          sourceVersion={history.data?.sourceVersion ?? null}
          options={options.data}
          refreshSource={history.refresh}
          onPending={setDraftPending}
        />
      </div>
    </Modal>
  );
}
