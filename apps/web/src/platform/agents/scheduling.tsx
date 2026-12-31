"use client";

import { useState } from "react";
import { Badge, Button, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource, when } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { AppLink } from "@/platform/ui/app-link";
import type { AgentSchedulingStatus, AgentSchedulingView } from "../../../../../packages/schemas/src/agent-scheduling";
import { agentPaths, errorCode } from "./api";
import { executionHref } from "./logic";
import { AgentError } from "./parts";
import { deliveryText, scheduleReasonText, workStatusText } from "./text";
import type { WorkOrderStatus } from "./types";

const readiness = {
  ready: { en: "Schedule ready", de: "Zeitplan bereit", tone: "success" },
  disabled: { en: "Scheduling disabled", de: "Zeitplanung aus", tone: "neutral" },
  blocked: { en: "Scheduling blocked", de: "Zeitplanung blockiert", tone: "danger" },
  paused: { en: "Scheduling paused", de: "Zeitplanung pausiert", tone: "neutral" },
  degraded: { en: "Scheduling delayed", de: "Zeitplanung verzögert", tone: "warning" },
  unknown: { en: "Scheduling unverified", de: "Zeitplanung ungeprüft", tone: "warning" },
} as const;

const decisions = {
  queued: { en: "Run created", de: "Ausführung angelegt", tone: "blue" },
  recovered: { en: "Catch-up run created", de: "Nachholung angelegt", tone: "blue" },
  blocked: { en: "Blocked", de: "Blockiert", tone: "danger" },
  missed: { en: "Missed", de: "Verpasst", tone: "warning" },
  skipped: { en: "Skipped", de: "Übersprungen", tone: "neutral" },
} as const;

function slotDate(at: string, timeZone: string, locale: Locale) {
  return `${when(at, locale, timeZone)} · ${timeZone}`;
}

export function ScheduleReadiness({
  schedule, locale,
}: {
  schedule: AgentSchedulingStatus;
  locale: Locale;
}) {
  const state = readiness[schedule.state];
  return (
    <div>
      <Badge tone={state.tone}>{state[locale]}</Badge>
      {schedule.reasonCode && <p className="agents-note">{scheduleReasonText(schedule.reasonCode, locale)}</p>}
      {schedule.nextSlotAt && (
        <p className="agents-note">
          {locale === "de" ? "Nächster Termin" : "Next slot"}{" "}
          <time dateTime={schedule.nextSlotAt}>{slotDate(schedule.nextSlotAt, schedule.timeZone, locale)}</time>
        </p>
      )}
    </div>
  );
}

export function AgentScheduling({ agentId, base }: { agentId: string; base: string }) {
  const { project, locale } = useWorkspace();
  const de = locale === "de";
  const [before, setBefore] = useState<string>();
  const result = useResource<AgentSchedulingView>(agentPaths.scheduling(project.id, agentId, before));
  const history = result.data;
  const schedule = history?.scheduling;
  const timeZone = schedule?.timeZone ?? project.timezone;
  const date = (value: string | null) => value ? when(value, locale, timeZone) : "—";

  return (
    <section className="panel" aria-labelledby="agent-scheduling-title">
      <div className="panel-head">
        <h2 id="agent-scheduling-title">{de ? "Zeitplanung" : "Scheduling"}</h2>
      </div>
      <div className="agents-section-body">
        {result.loading && <Loading />}
        {result.error && <AgentError code={errorCode(result.error)} locale={locale} />}
        {history && schedule && (
          <>
            <ScheduleReadiness schedule={schedule} locale={locale} />
            {schedule.overdueSince ? (
              <p>{de ? "Fällig seit" : "Due since"}{" "}{slotDate(schedule.overdueSince, timeZone, locale)}</p>
            ) : schedule.state === "ready" && (
              <p className="agents-note">{de ? "Aktuell ist kein Termin offen." : "No slot is currently due."}</p>
            )}
            <dl className="agents-facts">
              <div><dt>{de ? "Letzter erfasster Termin" : "Last recorded slot"}</dt><dd>{date(history.lastPlannedAt)}</dd></div>
              <div><dt>{de ? "Letzte Ausführung angelegt" : "Latest run created"}</dt><dd>{date(history.lastCreatedAt)}</dd></div>
              <div><dt>{de ? "Letzter Start" : "Latest start"}</dt><dd>{date(history.lastStartedAt)}</dd></div>
              <div><dt>{de ? "Letzter Erfolg" : "Latest success"}</dt><dd>{date(history.lastSucceededAt)}</dd></div>
              {history.lastDeliveredAt && (
                <div><dt>{de ? "Letztes bestätigtes Arbeitsergebnis" : "Last verified deliverable"}</dt><dd>{date(history.lastDeliveredAt)}</dd></div>
              )}
              <div><dt>{de ? "Status der letzten Ausführung" : "Latest run status"}</dt><dd>{history.latestDelivery
                ? deliveryText(history.latestDelivery.state, locale)
                : history.latestWorkOrderStatus ? workStatusText(history.latestWorkOrderStatus as WorkOrderStatus, locale) : "—"}</dd></div>
              {history.testCapacity && (
                <div>
                  <dt>{de ? "Verfügbare Testläufe" : "Available test runs"}</dt>
                  <dd>{history.testCapacity.remaining}/{history.testCapacity.max}
                    {history.testCapacity.reserved > 0 && (
                      <small>{history.testCapacity.reserved} {de ? "für Zeitplan reserviert" : "reserved for scheduled runs"}</small>
                    )}
                    <small>{de ? "Tageswechsel" : "Daily reset"} {date(history.testCapacity.resetsAt)}</small>
                  </dd>
                </div>
              )}
              <div><dt>{de ? "Letzte Scheduler-Prüfung" : "Last scheduler check"}</dt><dd>{date(schedule.lastSuccessfulSweepAt)}</dd></div>
              <div><dt>{de ? "Verpasste Termine" : "Missed slots"}</dt><dd>{history.counts.missed}</dd></div>
              <div><dt>{de ? "Blockierte Termine" : "Blocked slots"}</dt><dd>{history.counts.blocked}</dd></div>
            </dl>
            <details>
              <summary>{de ? "Betriebsdaten" : "Operations"}</summary>
              <dl className="agents-facts">
                <div>
                  <dt>{de ? "Projekt erneut prüfen ab" : "Project due marker"}</dt>
                  <dd>{date(history.operations.workDueAt)}</dd>
                </div>
                <div>
                  <dt>{de ? "Scheduler-Verzug" : "Scheduler lag"}</dt>
                  <dd>{history.operations.schedulerLagSeconds === null ? "—" : `${history.operations.schedulerLagSeconds} s`}</dd>
                </div>
                <div>
                  <dt>{de ? "An Queue übergeben (24 h)" : "Dispatched to queue (24 h)"}</dt>
                  <dd>{history.operations.outboxLast24h.dispatched}</dd>
                </div>
                <div>
                  <dt>{de ? "Warten auf Queue (24 h)" : "Awaiting dispatch (24 h)"}</dt>
                  <dd>{history.operations.outboxLast24h.pending}</dd>
                </div>
              </dl>
            </details>
            <h3 className="agents-subhead">{de ? "Terminverlauf" : "Slot history"}</h3>
            {history.items.length === 0 ? (
              <p className="agents-note">{de ? "Es sind keine Terminentscheidungen erfasst." : "No slot decisions have been recorded."}</p>
            ) : (
              <ol className="agents-list">
                {history.items.map((item) => {
                  const decision = decisions[item.state];
                  return (
                    <li key={item.plannedAt}>
                      <div className="agents-wrap">
                        <time dateTime={item.plannedAt}>{slotDate(item.plannedAt, item.timeZone, locale)}</time>
                        <Badge tone={decision.tone}>{decision[locale]}</Badge>
                      </div>
                      {item.reasonCode && <small>{scheduleReasonText(item.reasonCode, locale)}</small>}
                      {item.nextRetryAt && <small>{de ? "Erneute Prüfung" : "Next check"}{" "}{date(item.nextRetryAt)}</small>}
                      {item.workOrderId && (
                        <AppLink
                          href={executionHref(base, agentId, item.workOrderId)}
                          aria-label={`${de ? "Ausführung öffnen" : "Open run"} · ${slotDate(item.plannedAt, item.timeZone, locale)}`}
                        >
                          {de ? "Ausführung öffnen" : "Open run"}
                        </AppLink>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
            {(before || history.nextCursor) && (
              <div className="agents-actions">
                {before && <Button variant="outline" onClick={() => setBefore(undefined)}>{de ? "Neueste Termine" : "Newest slots"}</Button>}
                {history.nextCursor && <Button variant="outline" onClick={() => setBefore(history.nextCursor ?? undefined)}>{de ? "Ältere Termine" : "Older slots"}</Button>}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
