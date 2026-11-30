"use client";

import { useEffect, useState } from "react";
import { Button, Loading, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { action, useMutation, useResource, when } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import styles from "./matomo-trend.module.css";
import { DataForm, num, str } from "@/platform/ui/form";

const durations = [7, 28, 90, 180, 365];
const states = {
  queued: ["Queued", "In Warteschlange"],
  running: ["Importing", "Import läuft"],
  retry_scheduled: ["Retry scheduled", "Wiederholung eingeplant"],
  succeeded: ["Completed", "Abgeschlossen"],
  partial: ["Completed with gaps", "Mit Lücken abgeschlossen"],
  failed: ["Failed", "Fehlgeschlagen"],
} as const;

type Stream = { importedDays: string[]; missingDays: string[] };
type View = {
  configured: boolean;
  lastSuccessfulSyncAt: string | null;
  run: {
    status: keyof typeof states;
    processedReports: number;
    totalReports: number;
    importedReports: number;
    skippedReports: number;
    failedReports: number;
    finishedAt: string | null;
    window: { startDate: string; endDate: string };
    error: string | null;
  } | null;
  coverage: {
    siteId: number;
    expectedDays: number;
    all: Stream;
    organic: Stream | null;
    organicGoals?: {
      startDate: string;
      endDate: string;
      expectedDays: number;
      goals: {
        id: number;
        name: string;
        coveredDays: number;
        visits: number | null;
        convertedVisits: number | null;
        rate: number | null;
      }[];
    } | null;
  } | null;
};

export function MatomoSync({
  days,
  setDays,
  onFinished,
}: {
  days: number;
  setDays(days: number): void;
  onFinished(): void;
}) {
  const { project, isOwner, revision, locale } = useWorkspace();
  const de = locale === "de";
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("missing");
  const [wasActive, setWasActive] = useState(false);
  const path = `/projects/${project.id}/marketing/matomo-sync?days=${days}&revision=${revision}`;
  const view = useResource<View>(path);
  const current = view.path === path ? view.data : null;
  const run = current?.run;
  const active =
    !!run && ["queued", "running", "retry_scheduled"].includes(run.status);
  const mutation = useMutation(view.refresh);
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(view.refresh, 3000);
    return () => window.clearTimeout(timer);
  }, [active, view.refresh, current]);
  useEffect(() => {
    if (!current) return;
    if (active) setWasActive(true);
    else if (wasActive) {
      setWasActive(false);
      onFinished();
    }
  }, [active, current, onFinished, wasActive]);
  const coverage = current?.coverage;
  const streams = coverage
    ? [
        { title: de ? "Alle Besuche" : "All visits", stream: coverage.all },
        ...(coverage.organic
          ? [
              {
                title: de ? "Organische Suchbesuche" : "Organic search visits",
                stream: coverage.organic,
              },
            ]
          : []),
      ]
    : [];
  return (
    <section className={`panel ${styles.panel}`} aria-labelledby="matomo-sync">
      <h2 id="matomo-sync">
        {de ? "Matomo-Synchronisierung" : "Matomo synchronization"}
      </h2>
      {view.loading && !current && <Loading />}
      <ResourceError error={view.error} retry={view.refresh} />
      {current && !current.configured && (
        <p>
          {de
            ? "Speichere zuerst die Website unter Automatischer Abruf."
            : "Save the site under Scheduled import first."}
        </p>
      )}
      {current?.configured && (
        <>
          <div className={styles.controls}>
            <label>
              {de ? "Zeitraum" : "Date range"}
              <select
                className="input"
                value={days}
                onChange={(event) => setDays(Number(event.target.value))}
              >
                {durations.map((duration) => (
                  <option key={duration} value={duration}>
                    {duration} {de ? "Tage" : "days"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {coverage?.organicGoals && (
            <div className={styles.goalTable}>
              <table>
                <caption>
                  {de
                    ? "Conversion je Ziel aus Suchmaschinen"
                    : "Goal conversion from search engines"}{" "}
                  · {coverage.organicGoals.startDate} –{" "}
                  {coverage.organicGoals.endDate}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{de ? "Ziel (ID)" : "Goal (ID)"}</th>
                    <th scope="col">
                      {de ? "Besuche mit Ziel" : "Converted visits"}
                    </th>
                    <th scope="col">{de ? "Suchbesuche" : "Search visits"}</th>
                    <th scope="col">{de ? "Zielrate" : "Conversion rate"}</th>
                    <th scope="col">{de ? "Messtage" : "Days covered"}</th>
                  </tr>
                </thead>
                <tbody>
                  {coverage.organicGoals.goals.map((goal) => (
                    <tr key={goal.id}>
                      <th scope="row">
                        {goal.name} ({goal.id})
                      </th>
                      <td>{goal.convertedVisits ?? "—"}</td>
                      <td>{goal.visits ?? "—"}</td>
                      <td>
                        {goal.rate === null
                          ? "—"
                          : new Intl.NumberFormat(locale, {
                              style: "percent",
                              maximumFractionDigits: 2,
                            }).format(goal.rate)}
                      </td>
                      <td>
                        {goal.coveredDays} /{" "}
                        {coverage.organicGoals!.expectedDays}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className={styles.note}>
                {de
                  ? "Einschließlich des laufenden Tages. Die Zähler umfassen gemeinsam gemessene Tage. Die Rate erscheint bei vollständiger Abdeckung und mindestens einem Suchbesuch."
                  : "Includes today. Counts cover days with both measurements. Rates require complete coverage and at least one search visit."}
              </p>
            </div>
          )}
          {streams.map(({ title, stream }) => (
            <details key={title}>
              <summary>
                {title} ·{" "}
                {de
                  ? `${stream.importedDays.length} von ${coverage!.expectedDays} Tagen importiert`
                  : `${stream.importedDays.length} of ${coverage!.expectedDays} days imported`}
              </summary>
              <p style={{ overflowWrap: "anywhere" }}>
                {de ? "Fehlende Tage" : "Missing days"} ·{" "}
                {stream.missingDays.join(", ") || "—"}
              </p>
            </details>
          ))}
          <p>
            {de
              ? "Letzte vollständig erfolgreiche Synchronisierung"
              : "Last fully successful synchronization"}{" "}
            ·{" "}
            {current.lastSuccessfulSyncAt
              ? when(current.lastSuccessfulSyncAt, locale, project.timezone)
              : de
                ? "Noch kein vollständig erfolgreicher Lauf"
                : "No fully successful run yet"}
          </p>
          {run && (
            <div className={styles.syncResult}>
              <p role="status">{states[run.status][de ? 1 : 0]}</p>
              <p className={styles.note}>
                {de ? "Zeitraum dieses Laufs" : "This run’s date range"} ·{" "}
                {run.window.startDate} – {run.window.endDate}
              </p>
              <p>
                {de
                  ? `${run.processedReports} von ${run.totalReports} Berichtsschritten verarbeitet`
                  : `${run.processedReports} of ${run.totalReports} report steps processed`}
              </p>
              <progress
                className={styles.syncProgress}
                aria-label={
                  de ? "Verarbeitungsfortschritt" : "Processing progress"
                }
                value={run.processedReports}
                max={run.totalReports || 1}
              />
              <dl className={styles.syncCounts}>
                <div>
                  <dt>
                    {de ? "Erfolgreich importiert" : "Successfully imported"}
                  </dt>
                  <dd>{run.importedReports}</dd>
                </div>
                <div>
                  <dt>{de ? "Bereits vorhanden" : "Already available"}</dt>
                  <dd>{run.skippedReports}</dd>
                </div>
                <div>
                  <dt>{de ? "Fehlgeschlagen" : "Failed"}</dt>
                  <dd>{run.failedReports}</dd>
                </div>
              </dl>
              {run.finishedAt && (
                <p className={styles.note}>
                  {de ? "Beendet" : "Finished"} ·{" "}
                  {when(run.finishedAt, locale, project.timezone)}
                </p>
              )}
              {(run.status === "partial" || run.status === "failed") && (
                <p className={styles.note}>
                  {de
                    ? "Bereits importierte Werte bleiben verfügbar. Die Besuchstage oben zeigen nur die Abdeckung der Besuchsberichte."
                    : "Imported values remain available. The visit days above only show coverage of visit reports."}
                </p>
              )}
              {run.error && (
                <details>
                  <summary>
                    {de
                      ? "Technische Fehlerdetails"
                      : "Technical error details"}
                  </summary>
                  <p className={styles.errorCode}>{run.error}</p>
                </details>
              )}
            </div>
          )}
          {isOwner && (
            <Button
              variant="outline"
              disabled={active}
              onClick={() => {
                mutation.clear();
                setOpen(true);
              }}
            >
              {de ? "Synchronisierung starten" : "Start synchronization"}
            </Button>
          )}
        </>
      )}
      {open && (
        <Modal
          title={de ? "Matomo synchronisieren" : "Synchronize Matomo"}
          onClose={() => setOpen(false)}
        >
          <DataForm
            fields={[
              {
                name: "mode",
                label: de ? "Importmodus" : "Import mode",
                type: "select",
                value: mode,
                options: [
                  {
                    value: "missing",
                    label: de ? "Nur fehlende Daten" : "Missing data only",
                  },
                  {
                    value: "historical",
                    label: de
                      ? "Zeitraum vollständig neu abrufen"
                      : "Refresh the whole range",
                  },
                  {
                    value: "incremental",
                    label: de
                      ? "Letzte Tage erneut abrufen"
                      : "Refresh recent days",
                  },
                ],
              },
              {
                name: "days",
                label: de ? "Historischer Zeitraum" : "Historical range",
                type: "select",
                value: String(days),
                options: durations.map((duration) => ({
                  value: String(duration),
                  label: `${duration} ${de ? "Tage" : "days"}`,
                })),
              },
            ]}
            pending={mutation.pending}
            error={mutation.error}
            submitLabel={de ? "Import einplanen" : "Queue import"}
            onSubmit={async (values) => {
              const input = {
                days: num(values, "days"),
                mode: str(values, "mode"),
              };
              const result = await mutation.run(() =>
                action(project.id, "request-matomo-sync", input),
              );
              if (result) {
                setDays(input.days);
                setMode(input.mode);
                setOpen(false);
              }
            }}
          />
        </Modal>
      )}
    </section>
  );
}
