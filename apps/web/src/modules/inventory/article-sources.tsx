"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { patch } from "@/lib/api";
import { packagingConversion } from "@/lib/purchasing-unit";
import { sourceDropshippingSummary } from "@/lib/purchasing-dropshipping";
import type { Locale } from "@/lib/i18n";
import type { ArticleSourcingPage } from "../../../../../packages/schemas/src/purchasing";
import type { ArticleUnit } from "./api";
import { ArticlePriceComparison } from "./article-price-comparison";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-details.module.css";

type Source = ArticleSourcingPage["items"][number];
const pageSize = 10;

export function ArticleSources({
  articleId,
  projectId,
  locale,
  canWrite,
  canReadPrices,
  allowManualEdit,
  baseUnitCode,
  articleUnits,
}: {
  articleId: string;
  projectId: string;
  locale: Locale;
  canWrite: boolean;
  canReadPrices: boolean;
  allowManualEdit: boolean;
  baseUnitCode: string | null;
  articleUnits: readonly ArticleUnit[];
}) {
  const de = locale === "de";
  const [page, setPage] = useState(1);
  const [sourcesRevision, setSourcesRevision] = useState(0);
  const [replacement, setReplacement] = useState<{
    row: Source;
    previous: string | null;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const base = `/projects/${encodeURIComponent(projectId)}/purchasing`;
  const sources = useInventoryQuery<ArticleSourcingPage>(
    `${base}/articles/${encodeURIComponent(articleId)}/sources?page=${page}&pageSize=${pageSize}`,
  );

  async function savePreference() {
    if (!replacement || pending || !canWrite) return;
    const { row, previous } = replacement;
    setPending(true);
    setError(false);
    try {
      await patch(`${base}/suppliers/${row.supplierId}/sources/${row.id}`, {
        version: row.version,
        preference: { preferred: true, expectedPreferredId: previous },
      });
    } catch {
      setError(true);
    } finally {
      sources.refresh();
      setReplacement(null);
      setPending(false);
      setSourcesRevision((revision) => revision + 1);
    }
  }

  const data = sources.fresh;
  return (
    <div className={styles.stack}>
      {canReadPrices && !sources.error && (
        <ArticlePriceComparison
          {...{ articleId, projectId, baseUnitCode, locale, allowManualEdit }}
          sourcesRevision={sourcesRevision}
          articleUnits={articleUnits}
        />
      )}
      {error && (
        <Alert kind="error">
          {de
            ? "Die bevorzugte Bezugsquelle konnte nicht geändert werden. Die Liste wurde aktualisiert."
            : "The preferred source could not be changed. The list has been refreshed."}
        </Alert>
      )}
      {sources.error ? (
        <InventoryRequestError
          error={sources.error}
          locale={locale}
          retry={sources.refresh}
        />
      ) : !data ? (
        <Loading
          label={
            de ? "Bezugsquellen werden geladen …" : "Loading supplier sources…"
          }
        />
      ) : (
        <>
          {data.items.length === 0 && (
            <Empty title={de ? "Keine Bezugsquellen" : "No supplier sources"} />
          )}
          <ul className={styles.sourcingList}>
            {data.items.map((row) => {
              const leadTime = row.leadTimeDays ?? row.supplierLeadTimeDays;
              const dropshipping = sourceDropshippingSummary(
                row.dropshipping,
                locale,
              );
              const query = new URLSearchParams({
                supplier: row.supplierId,
                section: "sources",
              });
              const supplierHref = `/p/${encodeURIComponent(projectId)}/purchasing?${query}`;
              return (
                <li key={row.id} className={styles.sourcingRow}>
                  <div className={styles.sourcingIdentity}>
                    <Link href={supplierHref}>{row.supplierName}</Link>
                    <span>
                      {row.supplierSku}
                      {row.supplierLabel && ` · ${row.supplierLabel}`}
                    </span>
                    {leadTime !== null && (
                      <span>
                        {de ? "Lieferzeit" : "Lead time"}: {leadTime}{" "}
                        {de ? "Kalendertage" : "calendar days"}
                        {row.leadTimeDays === null &&
                          (de
                            ? " · Lieferantenstandard"
                            : " · Supplier default")}
                      </span>
                    )}
                    {row.packagingUnitCode && (
                      <span>
                        {de ? "Verpackungseinheit" : "Packaging unit"}:{" "}
                        {row.packagingUnit
                          ? `${row.packagingUnit.label} · ${packagingConversion(row.packagingUnit)}`
                          : `${row.packagingUnitCode} · ${de ? "Nicht verfügbar" : "Unavailable"}`}
                      </span>
                    )}
                    {dropshipping && <span>{dropshipping}</span>}
                    {row.productUrl && (
                      <a
                        href={row.productUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {de
                          ? "Produkt beim Lieferanten"
                          : "Supplier product page"}
                      </a>
                    )}
                  </div>
                  <div className="work-actions">
                    {row.preferred && (
                      <Badge tone="success">
                        {de ? "Bevorzugt" : "Preferred"}
                      </Badge>
                    )}
                    {(!row.active || !row.supplierActive) && (
                      <Badge>{de ? "Archiviert" : "Archived"}</Badge>
                    )}
                    {canWrite &&
                      row.active &&
                      row.supplierActive &&
                      !row.preferred && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setReplacement({
                              row,
                              previous: data.preferredSourceId,
                            })
                          }
                          aria-label={
                            de
                              ? `${row.supplierName} bevorzugen`
                              : `Prefer ${row.supplierName}`
                          }
                        >
                          {de ? "Bevorzugen" : "Prefer"}
                        </Button>
                      )}
                  </div>
                </li>
              );
            })}
          </ul>
          {(page > 1 || data.total > pageSize) && (
            <div className="work-actions">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                {de ? "Zurück" : "Previous"}
              </Button>
              <span>
                {page} / {Math.max(1, Math.ceil(data.total / pageSize))}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page * pageSize >= data.total}
                onClick={() => setPage(page + 1)}
              >
                {de ? "Weiter" : "Next"}
              </Button>
            </div>
          )}
        </>
      )}
      {replacement && (
        <Modal
          title={
            de ? "Bevorzugte Bezugsquelle festlegen" : "Set preferred source"
          }
          description={
            replacement.previous
              ? de
                ? "Die bisher bevorzugte Bezugsquelle wird ersetzt."
                : "The current preferred source will be replaced."
              : undefined
          }
          onClose={() => {
            if (!pending) setReplacement(null);
          }}
        >
          <div className={styles.stack}>
            <p>
              {replacement.row.supplierName} · {replacement.row.supplierSku}
            </p>
            <div className="work-actions">
              <Button
                type="button"
                disabled={pending || !canWrite}
                onClick={() => void savePreference()}
              >
                {de ? "Speichern" : "Save"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setReplacement(null)}
              >
                {de ? "Abbrechen" : "Cancel"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
