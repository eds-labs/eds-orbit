"use client";

import { Alert, Button, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import type { PurchasingPriceRevision } from "../../../../../packages/schemas/src/purchasing-partner-history";
import { label, purchasingError, useScopedResource } from "./requests";
import { SupplierPriceConditions } from "@/components/erp/supplier-price-conditions";
import styles from "./supplier-workspace.module.css";

export function SupplierPriceRevision({
  base,
  supplierId,
  sourceId,
  priceId,
  allowed,
  onClose,
}: {
  base: string;
  supplierId: string;
  sourceId: string;
  priceId: string;
  allowed: boolean;
  onClose: () => void;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const path = `${base}/suppliers/${supplierId}/sources/${sourceId}/prices/${priceId}`;
  const result = useScopedResource<PurchasingPriceRevision>(
    allowed ? path : null,
  );
  const price = result.data;
  return (
    <section className={styles.stack} aria-labelledby="supplier-price-revision">
      <div>
        <Button type="button" variant="outline" onClick={onClose}>
          {L("Zu den Bezugsquellen", "Back to sources")}
        </Button>
      </div>
      <h2 className={styles.fullHeading} id="supplier-price-revision">
        {L("Preisrevision", "Price revision")}
      </h2>
      {!allowed ? (
        <Alert>
          {L("Preisrevision nicht verfügbar.", "Price revision unavailable.")}
        </Alert>
      ) : result.error ? (
        <Alert kind="error">{purchasingError(result.error, locale)}</Alert>
      ) : !price ? (
        <Loading label={L("Lädt …", "Loading…")} />
      ) : (
        <>
          <dl className={`${styles.formGrid} ${styles.priceRevisionDetails}`}>
            <div className={styles.field}>
              <dt className="field-label">
                {L("Lieferanten-SKU", "Supplier SKU")}
              </dt>
              <dd>{price.supplierSku}</dd>
            </div>
            <div className={styles.field}>
              <dt className="field-label">{L("Nettopreis", "Net price")}</dt>
              <dd>
                {price.net} {price.currency} / {price.unitCode}
              </dd>
            </div>
            <div className={styles.field}>
              <dt className="field-label">
                {L("Gültig ab", "Effective from")}
              </dt>
              <dd>
                <time dateTime={price.validFrom}>{price.validFrom}</time>
              </dd>
            </div>
            {price.validUntil && (
              <div className={styles.field}>
                <dt className="field-label">
                  {L("Gültig bis einschließlich", "Effective through")}
                </dt>
                <dd>
                  <time dateTime={price.validUntil}>{price.validUntil}</time>
                </dd>
              </div>
            )}
            <div className={styles.field}>
              <dt className="field-label">{L("Version", "Version")}</dt>
              <dd>{price.sourceVersion}</dd>
            </div>
            <div className={styles.field}>
              <dt className="field-label">
                {L("Umrechnung zur Basiseinheit", "Base unit conversion")}
              </dt>
              <dd>
                {price.numerator} / {price.denominator} {price.baseUnitCode}
              </dd>
            </div>
          </dl>
          {price.conditions && (
            <SupplierPriceConditions price={price} locale={locale} />
          )}
        </>
      )}
    </section>
  );
}
