"use client";

import { useState } from "react";
import { Badge, Button, Checkbox } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  transferFieldLabel,
  transferIssue,
  type Dataset,
  type Preview,
  type RowStatus,
  type Translate,
} from "./transfer-types";

import styles from "./transfer.module.css";

const statuses: RowStatus[] = ["new", "update", "unchanged", "book", "error"];
const tones = {
  new: "success",
  update: "blue",
  unchanged: "neutral",
  book: "warning",
  error: "danger",
} as const;

export function PreviewCounts({
  counts,
  L,
}: {
  counts: Preview["counts"];
  L: Translate;
}) {
  const values = labels(L);
  return (
    <ul
      className={styles.actions}
      aria-label={L("Ergebnis nach Status", "Results by status")}
    >
      {statuses.map((status) => (
        <li key={status}>
          <Badge tone={tones[status]}>
            {values[status]} · {counts[status]}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function labels(L: Translate): Record<RowStatus, string> {
  return {
    new: L("Neu", "New"),
    update: L("Aktualisieren", "Update"),
    unchanged: L("Unverändert", "Unchanged"),
    book: L("Buchen", "Post movement"),
    error: L("Fehler", "Error"),
  };
}

const PAGE_SIZE = 25;

export function PreviewRows({
  dataset,
  locale,
  L,
  preview,
}: {
  dataset: Dataset;
  locale: Locale;
  L: Translate;
  preview: Preview;
}) {
  const [page, setPage] = useState(0);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const rows = errorsOnly
    ? preview.rows.filter((row) => row.status === "error")
    : preview.rows;
  const lastPage = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1);
  const i = page * PAGE_SIZE;
  const values = labels(L);
  const fieldLabel = (key: string) => {
    if (
      key === "quantity" &&
      (dataset.key === "openingStock" || dataset.key === "stockCorrections")
    )
      return L("Istbestand / Zielbestand", "Current / target stock");
    const field = dataset.fields.find((item) => item.key === key);
    return field
      ? transferFieldLabel(field, locale)
      : transferFieldLabel(
          {
            key,
            label: key === "movementQuantity" ? "Movement quantity" : key,
          },
          locale,
        );
  };
  return (
    <>
      {preview.counts.error > 0 && (
        <label className={styles.choice}>
          <Checkbox
            checked={errorsOnly}
            onChange={(event) => {
              setErrorsOnly(event.currentTarget.checked);
              setPage(0);
            }}
          />
          {L("Nur Fehler anzeigen", "Show errors only")}
        </label>
      )}
      <div
        className="table-wrap"
        role="region"
        aria-label={L("Prüfergebnis je Zeile", "Test results by row")}
        tabIndex={0}
      >
        <table className="table-plain-head">
          <thead>
            <tr>
              <th scope="col" data-column-id="line">
                {L("Zeile", "Row")}
              </th>
              <th scope="col" data-column-id="record-key">
                {L("Schlüssel", "Key")}
              </th>
              <th scope="col" data-column-id="status">
                Status
              </th>
              <th scope="col" data-column-id="changes-and-issues">
                {L("Änderungen und Hinweise", "Changes and issues")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(i, i + PAGE_SIZE).map((row, index) => (
              <tr key={i + index}>
                <th scope="row">{row.line}</th>
                <td className={styles.wrappingCell}>{row.key || "—"}</td>
                <td>
                  <Badge tone={tones[row.status]}>{values[row.status]}</Badge>
                </td>
                <td className={styles.issueCell}>
                  {row.changes.length === 0 && row.issues.length === 0 ? (
                    "—"
                  ) : (
                    <ul className={styles.issues}>
                      {row.changes.map((change, changeIndex) => (
                        <li key={changeIndex}>
                          <strong>{fieldLabel(change.field)}</strong>{" "}
                          {change.field !== "movementQuantity" && (
                            <>
                              <span>{change.before ?? "—"}</span>{" "}
                              <span aria-label={L("wird zu", "changes to")}>
                                →
                              </span>{" "}
                            </>
                          )}
                          <span>{change.after ?? "—"}</span>
                        </li>
                      ))}
                      {row.issues.map((issue, issueIndex) => (
                        <li key={issueIndex}>
                          {issue.field && (
                            <>
                              <strong>{fieldLabel(issue.field)}</strong>{" "}
                            </>
                          )}
                          {issue.severity === "warning" && (
                            <>
                              <Badge tone="warning">
                                {L("Warnung", "Warning")}
                              </Badge>{" "}
                            </>
                          )}
                          {transferIssue(issue.message, L)}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lastPage > 0 && (
        <div className={styles.actions}>
          <Button
            type="button"
            variant="outline"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            {L("Zurück", "Previous")}
          </Button>
          <span role="status">
            {i + 1}–{Math.min(i + PAGE_SIZE, rows.length)} {L("von", "of")}{" "}
            {rows.length}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={page === lastPage}
            onClick={() => setPage(page + 1)}
          >
            {L("Weiter", "Next")}
          </Button>
        </div>
      )}
    </>
  );
}
