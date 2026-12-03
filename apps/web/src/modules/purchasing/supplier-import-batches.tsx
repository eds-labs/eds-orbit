"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useModuleAccess } from "@/platform/ui/module-access";
import { ApiError, api, post } from "@/lib/api";
import type {
  DecideSupplierImportBatch,
  SupplierImportApplication,
  SupplierImportBatch,
  SupplierImportBatchPage,
} from "../../../../../packages/schemas/src/supplier-import-batches";
import { purchaseQuantityText } from "./purchase-quantity-action";
import { label, useScopedResource } from "./requests";
import {
  readImportRequestId,
  supplierImportError,
  supplierImportRequestUncertain,
  writeImportRequestId,
} from "./supplier-import-requests";
import styles from "./supplier-workspace.module.css";

const reviewTones = {
  prepared: "warning",
  approved: "blue",
  rejected: "danger",
  applied: "success",
} as const;

function BatchStatus({ status }: { status: SupplierImportBatch["status"] }) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const reviewLabels = {
    prepared: L("Vorbereitet", "Prepared"),
    approved: L("Freigegeben", "Approved"),
    rejected: L("Abgelehnt", "Rejected"),
    applied: L("Übernommen", "Applied"),
  };
  return <Badge tone={reviewTones[status]}>{reviewLabels[status]}</Badge>;
}

function Stamp({ value }: { value: string }) {
  const { locale } = useWorkspace();
  return (
    <time dateTime={value}>
      {new Date(value).toLocaleString(locale, {
        dateStyle: "medium",
        timeStyle: "short",
      })}
    </time>
  );
}

export function SupplierImportBatches({
  path,
  selectedId,
  onSelect,
  revision,
  supplierActive,
}: {
  path: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  revision: number;
  supplierActive: boolean;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState(false);
  const history = useScopedResource<SupplierImportBatchPage>(
    `${path}?page=${page}&pageSize=8`,
  );
  const refresh = history.refresh;

  useEffect(() => {
    if (revision) refresh();
  }, [revision, refresh]);

  return (
    <section className={styles.stack}>
      <h3>{L("Preisimporte", "Price imports")}</h3>
      {history.loading && !history.data && (
        <Loading label={L("Importe laden …", "Loading imports…")} />
      )}
      {history.error && (
        <div className={styles.stack}>
          <Alert kind="error">
            {supplierImportError(history.error, locale)}
          </Alert>
          <div>
            <Button type="button" variant="outline" onClick={refresh}>
              {L("Importe neu laden", "Reload imports")}
            </Button>
          </div>
        </div>
      )}
      {history.data?.total === 0 && (
        <p>{L("Keine Preisimporte vorhanden.", "No price imports yet.")}</p>
      )}
      {!!history.data?.items.length && (
        <ul className={styles.sourceList}>
          {history.data.items.map((batch) => (
            <li className={styles.sourceRow} key={batch.id}>
              <div className={styles.field}>
                <span>
                  <Stamp value={batch.preparedAt} /> · {batch.rowCount}{" "}
                  {batch.rowCount === 1
                    ? L("Preisänderung", "price change")
                    : L("Preisänderungen", "price changes")}
                </span>
                <span>
                  <BatchStatus status={batch.status} />
                </span>
              </div>
              <Button
                variant="outline"
                type="button"
                aria-pressed={selectedId === batch.id}
                disabled={pending}
                onClick={() => onSelect(batch.id)}
              >
                {L("Import", "Import")} {batch.id.slice(0, 8)}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {history.data && history.data.total > history.data.pageSize && (
        <div className={styles.actions}>
          <Button
            type="button"
            variant="outline"
            disabled={page === 1 || pending}
            onClick={() => setPage(page - 1)}
          >
            {L("Zurück", "Previous")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={
              page * history.data.pageSize >= history.data.total || pending
            }
            onClick={() => setPage(page + 1)}
          >
            {L("Weiter", "Next")}
          </Button>
        </div>
      )}
      {selectedId && (
        <SupplierImportReview
          key={selectedId}
          path={`${path}/${selectedId}`}
          supplierActive={supplierActive}
          onPending={setPending}
          onChanged={refresh}
        />
      )}
    </section>
  );
}

function SupplierImportReview({
  path,
  supplierActive,
  onPending,
  onChanged,
}: {
  path: string;
  supplierActive: boolean;
  onPending: (value: boolean) => void;
  onChanged: () => void;
}) {
  const { identity, locale } = useWorkspace();
  const { owner, write } = useModuleAccess("purchasing");
  const applyKey = `orbit.supplier-import-apply:${identity.user.id}:${path}`;
  const L = label(locale);
  const selected = useScopedResource<SupplierImportBatch>(path);
  const [updated, setUpdated] = useState<SupplierImportBatch | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [applyRequestId, setApplyRequestId] = useState(() =>
    readImportRequestId(applyKey),
  );
  const lock = useRef(false);
  const decisionAttempt = useRef<DecideSupplierImportBatch | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const batch = updated ?? selected.data;
  const batchId = batch?.id;

  useEffect(() => {
    if (batchId) heading.current?.focus();
  }, [batchId]);

  useEffect(() => {
    if (batch?.status === "applied") writeImportRequestId(applyKey, null);
  }, [applyKey, batch?.status]);

  function begin() {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    onPending(true);
    setError(null);
    return true;
  }

  function end() {
    lock.current = false;
    setBusy(false);
    onPending(false);
  }

  function rememberApplication(id: string | null) {
    setApplyRequestId(id);
    writeImportRequestId(applyKey, id);
  }

  function update(value: SupplierImportBatch) {
    setUpdated(value);
    decisionAttempt.current = null;
    setUncertain(false);
    if (value.status === "applied") rememberApplication(null);
    onChanged();
    heading.current?.focus();
  }

  async function check(previousStatus: SupplierImportBatch["status"]) {
    try {
      const current = await api<SupplierImportBatch>(path);
      if (current.status === previousStatus) return;
      update(current);
      setError(null);
    } catch (problem) {
      setError(supplierImportError(problem, locale));
    }
  }

  async function decide(decision: DecideSupplierImportBatch["decision"]) {
    if (
      !batch ||
      batch.status !== "prepared" ||
      (decisionAttempt.current &&
        decisionAttempt.current.decision !== decision) ||
      !begin()
    )
      return;
    const attempt = decisionAttempt.current ?? {
      requestId: crypto.randomUUID(),
      packageHash: batch.packageHash,
      decision,
    };
    decisionAttempt.current = attempt;
    try {
      update(await post<SupplierImportBatch>(`${path}/decision`, attempt));
    } catch (problem) {
      const unknownOutcome = supplierImportRequestUncertain(problem);
      setUncertain(unknownOutcome);
      if (!unknownOutcome) decisionAttempt.current = null;
      setError(
        unknownOutcome
          ? L(
              "Die Bestätigung steht aus. Prüfe den Status oder wiederhole dieselbe Entscheidung.",
              "Confirmation is pending. Check the status or retry the same decision.",
            )
          : supplierImportError(problem, locale),
      );
      await check(batch.status);
    } finally {
      end();
    }
  }

  async function apply() {
    if (!batch || batch.status !== "approved" || !begin()) return;
    const requestId = applyRequestId ?? crypto.randomUUID();
    rememberApplication(requestId);
    try {
      const application = await post<SupplierImportApplication>(
        `${path}/apply`,
        {
          requestId,
          packageHash: batch.packageHash,
        },
      );
      update({ ...batch, status: "applied", application });
    } catch (problem) {
      const unknownOutcome = supplierImportRequestUncertain(problem);
      const alreadyApplied =
        problem instanceof ApiError &&
        problem.code === "SUPPLIER_IMPORT_ALREADY_APPLIED";
      if (!unknownOutcome && !alreadyApplied) rememberApplication(null);
      setError(
        unknownOutcome
          ? L(
              "Die Bestätigung steht aus. Prüfe den Status oder wiederhole dieselbe Übernahme.",
              "Confirmation is pending. Check the status or retry the same application.",
            )
          : supplierImportError(problem, locale),
      );
      if (unknownOutcome || alreadyApplied) await check(batch.status);
    } finally {
      end();
    }
  }

  async function checkStatus() {
    if (!batch || !begin()) return;
    try {
      await check(batch.status);
    } finally {
      end();
    }
  }

  if (!batch && selected.error)
    return (
      <div className={styles.stack}>
        <Alert kind="error">
          {supplierImportError(selected.error, locale)}
        </Alert>
        <div>
          <Button type="button" variant="outline" onClick={selected.refresh}>
            {L("Import neu laden", "Reload import")}
          </Button>
        </div>
      </div>
    );
  if (!batch) return <Loading label={L("Import laden …", "Loading import…")} />;

  const date = (value: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(new Date(`${value}T00:00:00Z`));

  type Price =
    | NonNullable<SupplierImportBatch["rows"][number]["previous"]>
    | SupplierImportBatch["rows"][number]["next"];

  const appliedRows = new Map(
    batch.application?.rows.map((entry) => [entry.row, entry]) ?? [],
  );

  function priceText(price: Price) {
    return `${purchaseQuantityText(price.net, locale)} ${price.currency} / ${price.unitCode}`;
  }

  return (
    <section className={styles.stack}>
      <h4 ref={heading} tabIndex={-1}>
        {L("Preisimport", "Price import")} {batch.id.slice(0, 8)}
      </h4>
      <div className={styles.actions}>
        <BatchStatus status={batch.status} />
        <Stamp value={batch.preparedAt} />
      </div>
      {batch.decision && (
        <p>
          {batch.decision.decision === "approve"
            ? L("Freigabe erteilt", "Approved on")
            : L("Ablehnung erfasst", "Rejected on")}{" "}
          <Stamp value={batch.decision.decidedAt} />
        </p>
      )}
      {batch.application && (
        <p role="status">
          {L("Übernommen am", "Applied on")}{" "}
          <Stamp value={batch.application.appliedAt} /> ·{" "}
          {batch.application.rows.length}{" "}
          {batch.application.rows.length === 1
            ? L("Preisrevision", "price revision")
            : L("Preisrevisionen", "price revisions")}
        </p>
      )}
      {batch.unchangedCount > 0 && (
        <p>
          {batch.unchangedCount} {L("unveränderte Zeilen", "unchanged rows")}
        </p>
      )}
      <ul
        className={styles.sourceList}
        aria-label={L("Preisänderungen", "Price changes")}
      >
        {batch.rows.map((row) => (
          <li key={row.row} className={styles.receiptLine}>
            <strong>
              {L("Zeile", "Row")} {row.row} · {row.article.sku} ·{" "}
              {row.article.name}
            </strong>
            <dl className={`${styles.formGrid} ${styles.priceDiff}`}>
              <div className={styles.field}>
                <dt>{L("Bisher", "Previous")}</dt>
                <dd>
                  {row.previous
                    ? `${priceText(row.previous)} · ${L("gültig ab", "effective")} ${date(row.previous.validFrom)}`
                    : L(
                        "Kein Einkaufspreis vorhanden",
                        "No purchase price yet",
                      )}
                </dd>
                {row.previous && (
                  <dd>
                    1 {row.previous.unitCode} = {row.previous.numerator}/
                    {row.previous.denominator} {row.previous.baseUnitCode}
                  </dd>
                )}
              </div>
              <div className={styles.field}>
                <dt>{L("Vorschlag", "Proposed")}</dt>
                <dd>
                  {priceText(row.next)} · {L("gültig ab", "effective")}{" "}
                  {date(row.next.validFrom)}
                </dd>
                <dd>
                  1 {row.next.unitCode} = {row.next.numerator}/
                  {row.next.denominator} {row.next.baseUnitCode}
                </dd>
              </div>
            </dl>
            {appliedRows.has(row.row) && (
              <span>
                {L("Preisrevision", "Price revision")}{" "}
                {appliedRows.get(row.row)?.sourceVersion}
              </span>
            )}
          </li>
        ))}
      </ul>
      {error && <Alert kind="error">{error}</Alert>}
      {owner && supplierActive && batch.status === "prepared" && (
        <div className={styles.actions}>
          <Button
            type="button"
            disabled={
              busy ||
              (uncertain && decisionAttempt.current?.decision !== "approve")
            }
            onClick={() => void decide("approve")}
          >
            {L("Preisimport freigeben", "Approve price import")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={
              busy ||
              (uncertain && decisionAttempt.current?.decision !== "reject")
            }
            onClick={() => void decide("reject")}
          >
            {L("Preisimport ablehnen", "Reject price import")}
          </Button>
          {uncertain && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void checkStatus()}
            >
              {L("Entscheidung prüfen", "Check decision status")}
            </Button>
          )}
        </div>
      )}
      {write && supplierActive && batch.status === "approved" && (
        <>
          {applyRequestId && !busy && !error && (
            <Alert kind="warning">
              {L(
                "Eine Übernahme wartet auf Bestätigung.",
                "An application is awaiting confirmation.",
              )}
            </Alert>
          )}
          <div className={styles.actions}>
            <Button type="button" disabled={busy} onClick={() => void apply()}>
              {applyRequestId
                ? L("Übernahme erneut senden", "Retry application")
                : L("Freigegebene Preise übernehmen", "Apply approved prices")}
            </Button>
            {applyRequestId && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void checkStatus()}
              >
                {L("Übernahme prüfen", "Check application status")}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
