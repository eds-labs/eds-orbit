"use client";
// Executions (work orders) of the agent platform (ADR 0021, WP1.8): the
// list with a status filter and cost, and the detail with origin, the
// people it acts for, the step log, linked approvals, the result and
// readable error texts. Retry and cancel for owners and editors.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, post, useResource, usd, when } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { agentPaths, errorCode, requestId, useAgentAction } from "./api";
import { agentHref, executionHref, OPEN_WORK } from "./logic";
import { AgentError, WorkStatusBadge } from "./parts";
import {
  agentErrorText,
  deliveryText,
  originText,
  riskText,
  WORK_ORDER_STATUSES,
  workStatusText,
} from "./text";
import type {
  AgentView,
  ModelDiagnostic,
  WorkOrderPage,
  WorkOrderView,
} from "./types";

const outcomeLabels: Record<string, Record<Locale, string>> = {
  done: { de: "Aufgabe abgeschlossen", en: "Task complete" },
  needs_human: { de: "Entscheidung nötig", en: "Decision required" },
  nothing_to_do: { de: "Kein Handlungsbedarf", en: "No action needed" },
};

function ExecutionStatus({ item, locale }: { item: WorkOrderView; locale: Locale }) {
  const delivery = item.result?.delivery;
  if (item.status === "succeeded" && delivery) {
    const tone = delivery.state === "completed" ? "success"
      : delivery.state === "nothing_to_do" ? "neutral" : "warning";
    return <Badge tone={tone}>{deliveryText(delivery.state, locale)}</Badge>;
  }
  if (item.status === "succeeded" && item.result?.outcome === "needs_human")
    return <Badge tone="warning">{outcomeLabels.needs_human![locale]}</Badge>;
  return <WorkStatusBadge status={item.status} locale={locale} />;
}

/** "$0.12 of $0.50", or the unclear note. */
export function costText(
  item: Pick<WorkOrderView, "spentMicros" | "ceilingMicros" | "costUnknown">,
  locale: Locale,
) {
  const de = locale === "de";
  const spent = `${usd(item.spentMicros)} ${de ? "von" : "of"} ${usd(item.ceilingMicros)}`;
  return item.costUnknown
    ? `${spent} (${de ? "Kosten unklar" : "cost unclear"})`
    : spent;
}

/** Who a person is on the page: "you" for the member, else a short id (no names in the API). */
export function personText(
  userId: string | null | undefined,
  me: string,
  locale: Locale,
) {
  if (!userId) return "—";
  if (userId === me) return locale === "de" ? "Du" : "You";
  return `${locale === "de" ? "Mitglied" : "Member"} ${userId.slice(0, 8)}`;
}

export function ExecutionList({
  agentId,
  agentNames,
}: {
  agentId?: string;
  agentNames?: ReadonlyMap<string, string>;
}) {
  const { project, locale } = useWorkspace();
  const shell = useShell();
  const de = locale === "de";
  const base = shell.hrefOf("agents");
  const [status, setStatus] = useState("");
  const [cursor, setCursor] = useState<string | undefined>();
  const [older, setOlder] = useState<WorkOrderView[]>([]);
  const page = useResource<WorkOrderPage>(
    agentPaths.workOrders(project.id, { agentId, status, cursor, limit: 25 }),
  );
  const items = [...older, ...(page.data?.items ?? [])];
  return (
    <section className="panel" aria-labelledby="agent-executions-title">
      <div className="panel-head">
        <div>
          <h2 id="agent-executions-title">
            {de ? "Ausführungen" : "Executions"}
          </h2>
          <p>{de ? "Neueste zuerst." : "Newest first."}</p>
        </div>
        <label className="agents-filter">
          <span>{de ? "Status" : "Status"}</span>
          <select
            className="input"
            value={status}
            onChange={(e) => {
              // A new filter starts the list again.
              setStatus(e.target.value);
              setCursor(undefined);
              setOlder([]);
            }}
          >
            <option value="">{de ? "Alle" : "All"}</option>
            {WORK_ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {workStatusText(s, locale)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {page.error && (
        <AgentError code={errorCode(page.error)} locale={locale} />
      )}
      {page.loading && !items.length && <Loading />}
      {!page.loading && !page.error && !items.length && (
        <Empty title={de ? "Noch keine Ausführungen." : "No executions yet."} />
      )}
      {items.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{de ? "Gestartet" : "Started"}</th>
                {!agentId && <th scope="col">{de ? "Agent" : "Agent"}</th>}
                <th scope="col">{de ? "Status" : "Status"}</th>
                <th scope="col">{de ? "Herkunft" : "Origin"}</th>
                <th scope="col">{de ? "Kosten" : "Cost"}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    {item.agentId ? (
                      <AppLink
                        href={executionHref(base, item.agentId, item.id)}
                      >
                        {when(item.createdAt, locale, project.timezone)}
                      </AppLink>
                    ) : (
                      when(item.createdAt, locale, project.timezone)
                    )}
                  </td>
                  {!agentId && (
                    <td>
                      {(item.agentId && agentNames?.get(item.agentId)) ||
                        item.agentId?.slice(0, 8) ||
                        "—"}
                    </td>
                  )}
                  <td>
                    <ExecutionStatus item={item} locale={locale} />
                    {item.errorCode && (
                      <small>{agentErrorText(item.errorCode, locale)}</small>
                    )}
                  </td>
                  <td>{originText(item.origin, locale)}</td>
                  <td>{costText(item, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page.data?.nextCursor && (
        <div className="agents-actions agents-inset">
          <Button
            variant="outline"
            size="sm"
            disabled={page.loading}
            onClick={() => {
              setOlder(items);
              setCursor(page.data!.nextCursor!);
            }}
          >
            {de ? "Ältere laden" : "Load older"}
          </Button>
        </div>
      )}
    </section>
  );
}

export function ExecutionDetail({
  agentId,
  workOrderId,
}: {
  agentId: string;
  workOrderId: string;
}) {
  const { project, locale, canEdit } = useWorkspace();
  const path = agentPaths.workOrder(project.id, workOrderId);
  const [snapshot, setSnapshot] = useState<{
    path: string;
    item: WorkOrderView;
  }>();
  const [failure, setFailure] = useState<{ path: string; code: string }>();
  const [revision, setRevision] = useState(0);
  const item = snapshot?.path === path ? snapshot.item : undefined;
  const code = failure?.path === path ? failure.code : undefined;
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let delay = 2000;
    async function read() {
      try {
        const value = await api<WorkOrderView>(path, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setSnapshot({ path, item: value });
        setFailure(undefined);
        delay = 2000;
        const stopping =
          value.status === "canceled" && value.startedAt && !value.finishedAt;
        if (!OPEN_WORK.has(value.status) && !stopping) return;
      } catch (error) {
        if (controller.signal.aborted) return;
        setFailure({ path, code: errorCode(error) });
        if (
          error instanceof ApiError &&
          [401, 403, 404].includes(error.status)
        ) {
          setSnapshot(undefined);
          return;
        }
        delay = Math.min(delay * 2, 15_000);
      }
      timer = setTimeout(poll, delay);
    }
    function poll() {
      if (document.visibilityState === "hidden")
        timer = setTimeout(poll, delay);
      else void read();
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, revision]);
  if (!item)
    return code ? <AgentError code={code} locale={locale} /> : <Loading />;
  return (
    <>
      {code && <AgentError code={code} locale={locale} />}
      <ExecutionView
        item={item}
        agentId={agentId}
        canRun={canEdit}
        onChanged={() => setRevision((n) => n + 1)}
      />
    </>
  );
}

/** One execution, rendered from the API's view (exported for tests). */
export function ExecutionView({
  item,
  agentId,
  canRun,
  onChanged,
}: {
  item: WorkOrderView;
  agentId: string;
  canRun: boolean;
  onChanged(): void;
}) {
  const { project, locale, identity } = useWorkspace();
  const shell = useShell();
  const de = locale === "de";
  const base = shell.hrefOf("agents");
  const cancel = useAgentAction();
  const [confirmRetry, setConfirmRetry] = useState(false);
  const open = OPEN_WORK.has(item.status);
  const eligible =
    item.retryable ??
    (["failed", "blocked", "canceled"].includes(item.status) &&
      !item.costUnknown);
  const spend = item.progress?.spend;
  const currentCost = spend
    ? {
        ...item,
        spentMicros: Math.max(item.spentMicros, spend.settledMicros),
        costUnknown: item.costUnknown || spend.unknownMicros > 0,
      }
    : item;
  const steps = item.steps ?? [];
  const requests = item.result?.actionRequestIds ?? [];
  const delivery = item.result?.delivery;
  const usage = item.result?.usage;
  const me = identity.user.id;
  return (
    <div className="agents-stack">
      <p>
        <AppLink
          className="back-link"
          href={agentHref(base, agentId, "executions")}
        >
          ←{" "}
          {de ? "Alle Ausführungen des Agenten" : "All executions of the agent"}
        </AppLink>
      </p>
      <section className="panel" aria-labelledby="execution-title">
        <div className="panel-head">
          <div>
            <h2 id="execution-title">
              {de ? "Ausführung" : "Execution"}{" "}
              {when(item.createdAt, locale, project.timezone)}
            </h2>
            <p role="status">
              <ExecutionStatus item={item} locale={locale} /> ·{" "}
              {originText(item.origin, locale)}
              {item.mode === "test" && (de ? " · Testlauf" : " · Test run")}
              {item.agentVersion !== null &&
                ` · ${de ? "Version" : "version"} ${item.agentVersion}`}
            </p>
            {!!delivery?.artifacts.length && (
              <ul className="agents-list">
                {delivery.artifacts.map((artifact) => (
                  <li key={artifact.id}>
                    {artifact.kind === "cms_draft" ? (
                      <AppLink
                        href={`${shell.hrefOf("cms.entries")}?entry=${artifact.id}`}
                      >
                        {de ? "CMS-Entwurf" : "CMS draft"} {artifact.locale} ·{" "}
                        {de ? "Version" : "version"} {artifact.version}
                      </AppLink>
                    ) : (
                      <code>{artifact.id}</code>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {canRun && (
            <div className="page-actions agents-wrap">
              {open && (
                <Button
                  variant="outline"
                  disabled={cancel.pending}
                  onClick={async () => {
                    const done = await cancel.run(() =>
                      post(
                        `${agentPaths.workOrder(project.id, item.id)}/cancel`,
                        {},
                      ),
                    );
                    if (done) onChanged();
                  }}
                >
                  {de ? "Abbrechen" : "Cancel"}
                </Button>
              )}
              {!open && eligible && (
                <Button onClick={() => setConfirmRetry(true)}>
                  {de ? "Erneut ausführen" : "Retry"}
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="agents-section-body">
          <AgentError code={cancel.code} locale={locale} />
          {item.errorCode ? (
            <Alert kind={item.status === "canceled" ? "info" : "error"}>
              <p>{agentErrorText(item.errorCode, locale)}</p>
              <p className="agents-code"><code>{item.errorCode}</code></p>
            </Alert>
          ) : <AgentError code={delivery?.reason} locale={locale} />}
          <dl className="agents-facts">
            <div>
              <dt>
                {de ? "Im Auftrag von (Sponsor)" : "On behalf of (sponsor)"}
              </dt>
              <dd>{personText(item.onBehalfOf.sponsorUserId, me, locale)}</dd>
            </div>
            <div>
              <dt>{de ? "Angestoßen von" : "Requested by"}</dt>
              <dd>{personText(item.onBehalfOf.requesterUserId, me, locale)}</dd>
            </div>
            <div>
              <dt>{de ? "Kosten" : "Cost"}</dt>
              <dd>
                {costText(currentCost, locale)}
                {spend && spend.reservedMicros > 0 && (
                  <small>
                    {de ? "Reserviert" : "Reserved"} {usd(spend.reservedMicros)}
                  </small>
                )}
                {spend && spend.unknownMicros > 0 && (
                  <small>
                    {de ? "Ungeklärt" : "Unknown"} {usd(spend.unknownMicros)}
                  </small>
                )}
              </dd>
            </div>
            <div>
              <dt>{de ? "Gestartet / beendet" : "Started / finished"}</dt>
              <dd>
                {when(item.startedAt, locale, project.timezone)} /{" "}
                {when(item.finishedAt, locale, project.timezone)}
              </dd>
            </div>
            {usage && (
              <div>
                <dt>{de ? "Verbrauch" : "Usage"}</dt>
                <dd>
                  {usage.modelCalls}/{usage.limits.maxModelCalls} {de ? "Modellaufrufe" : "model calls"}
                  {" · "}{usage.toolCalls}/{usage.limits.maxToolCalls} {de ? "Tool-Aufrufe" : "tool calls"}
                  {" · "}{usage.webSearches}/{usage.limits.maxWebSearches ?? 0} {de ? "Websuchen" : "web searches"}
                </dd>
              </div>
            )}
            {item.subject && (
              <div>
                <dt>{de ? "Gegenstand" : "Subject"}</dt>
                <dd>
                  {item.subject.type} {item.subject.id ?? ""}
                </dd>
              </div>
            )}
            {item.testTargetAt && (
              <div>
                <dt>{de ? "Zieltermin für die Vorschau" : "Test preview target"}</dt>
                <dd><time dateTime={item.testTargetAt}>{when(item.testTargetAt, locale, project.timezone)}</time> · {project.timezone}</dd>
              </div>
            )}
            {item.originRef && (
              <div>
                <dt>{de ? "Bezug" : "Refers to"}</dt>
                <dd>
                  {item.origin === "manual" ? (
                    <AppLink
                      href={executionHref(base, agentId, item.originRef)}
                    >
                      {de ? "Vorherige Ausführung" : "Previous execution"}
                    </AppLink>
                  ) : (
                    item.originRef
                  )}
                </dd>
              </div>
            )}
            {item.depth > 0 && (
              <div>
                <dt>{de ? "Delegationstiefe" : "Delegation depth"}</dt>
                <dd>{item.depth}</dd>
              </div>
            )}
          </dl>
          {item.goal && (
            <>
              <h3 className="agents-subhead">{de ? "Ziel" : "Goal"}</h3>
              <p className="agents-prose">{item.goal}</p>
            </>
          )}
          <h3 className="agents-subhead">{de ? "Ergebnis" : "Result"}</h3>
          {item.result?.summary ? (
            <>
              {item.result.outcome && !delivery &&
                !(item.status === "succeeded" && item.result.outcome === "needs_human") && (
                <p className="agents-note">
                  {outcomeLabels[item.result.outcome]?.[locale] ?? item.result.outcome}
                </p>
              )}
              <p className="agents-prose">{item.result.summary}</p>
            </>
          ) : (
            <p className="agents-note">
              {de ? "Kein Ergebnis." : "No result."}
            </p>
          )}
          {item.mode === "test" &&
            item.result?.testPreviews?.map((preview, index) => (
              <details key={index}>
                <summary>
                  {de ? "Testvorschau" : "Test preview"} · {preview.title}
                  {preview.locale && ` (${preview.locale})`}
                </summary>
                {preview.excerpt && <p>{preview.excerpt}</p>}
                {preview.text && <p className="agents-prose">{preview.text}</p>}
              </details>
            ))}
          <h3 className="agents-subhead">{de ? "Freigaben" : "Approvals"}</h3>
          {requests.length ? (
            <ul className="agents-list">
              {requests.map((id) => (
                <li key={id}>
                  <AppLink href={shell.hrefOf("decisions")}>
                    {de ? "Freigabe" : "Approval"} <code>{id.slice(0, 8)}</code>
                  </AppLink>
                </li>
              ))}
            </ul>
          ) : (
            <p className="agents-note">
              {de
                ? "Diese Ausführung hat keine Freigaben angefragt."
                : "This execution requested no approvals."}
            </p>
          )}
        </div>
      </section>
      <section className="panel" aria-labelledby="execution-steps-title">
        <div className="panel-head">
          <div>
            <h2 id="execution-steps-title">{de ? "Schritte" : "Steps"}</h2>
            <p>
              {de
                ? "Tool-Aufrufe mit Risiko und Ergebnis."
                : "Tool calls with risk and outcome."}
            </p>
          </div>
        </div>
        {steps.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Tool</th>
                  <th scope="col">{de ? "Risiko" : "Risk"}</th>
                  <th scope="col">{de ? "Ergebnis" : "Outcome"}</th>
                  <th scope="col">{de ? "Antwortgröße" : "Response size"}</th>
                  <th scope="col">Code</th>
                </tr>
              </thead>
              <tbody>
                {steps.map((step) => (
                  <tr key={step.index}>
                    <td>{step.index}</td>
                    <td>
                      <code>{step.tool}</code>
                    </td>
                    <td>{riskText(step.risk, locale)}</td>
                    <td>
                      {step.outcome === "succeeded"
                        ? de
                          ? "Erfolgreich"
                          : "Succeeded"
                        : de
                          ? "Fehlgeschlagen"
                          : "Failed"}
                    </td>
                    <td>
                      {step.outputBytes == null
                        ? "—"
                        : `${step.outputBytes.toLocaleString(locale)} B`}
                      {step.rawOutputBytes != null &&
                        step.rawOutputBytes !== step.outputBytes && (
                          <small>
                            {de ? "Ursprünglich" : "Original"}{" "}
                            {step.rawOutputBytes.toLocaleString(locale)} B
                          </small>
                        )}
                    </td>
                    <td>
                      {step.code ? (
                        <code title={agentErrorText(step.code, locale)}>
                          {step.code}
                        </code>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="agents-note agents-inset">
            {de ? "Keine Schritte aufgezeichnet." : "No steps recorded."}
          </p>
        )}
      </section>
      <ModelCalls calls={item.progress?.calls ?? []} locale={locale} />
      {confirmRetry && (
        <ConfirmRetry
          item={item}
          agentId={agentId}
          onClose={() => setConfirmRetry(false)}
        />
      )}
    </div>
  );
}

function ModelCalls({
  calls,
  locale,
}: {
  calls: ModelDiagnostic[];
  locale: Locale;
}) {
  const de = locale === "de";
  const number = (n: number | null) =>
    n == null ? "—" : n.toLocaleString(locale);
  const phases = de
    ? {
        preflight: "Gestartet",
        succeeded: "Erfolgreich",
        blocked: "Blockiert",
        failed: "Fehlgeschlagen",
        unknown: "Ungeklärt",
      }
    : {
        preflight: "Started",
        succeeded: "Succeeded",
        blocked: "Blocked",
        failed: "Failed",
        unknown: "Unknown",
      };
  return (
    <section className="panel" aria-labelledby="execution-model-title">
      <div className="panel-head">
        <h2 id="execution-model-title">
          {de ? "Modellaufrufe und Kontext" : "Model calls and context"}
        </h2>
      </div>
      {!calls.length ? (
        <p className="agents-note agents-inset">
          {de
            ? "Keine Kontextmessungen vorhanden."
            : "No context measurements available."}
        </p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">{de ? "Modell / Status" : "Model / status"}</th>
                <th scope="col">
                  {de ? "Eingabetokens / Limit" : "Input tokens / limit"}
                </th>
                <th scope="col">
                  {de ? "Ausgabetokens / Limit" : "Output tokens / limit"}
                </th>
                <th scope="col">
                  {de ? "Werkzeugantworten" : "Tool responses"}
                </th>
                <th scope="col">{de ? "Komprimierung" : "Compaction"}</th>
                <th scope="col">{de ? "Kosten" : "Cost"}</th>
              </tr>
            </thead>
            <tbody>
              {calls.map((call) => (
                <tr key={call.attempt}>
                  <td>{call.attempt}</td>
                  <td>
                    {call.model ?? "—"}{" "}
                    <small>
                      {phases[call.phase]}
                      {call.durationMs != null &&
                        ` · ${number(call.durationMs)} ms`}
                    </small>
                    {call.routeVersion != null && (
                      <small>
                        {call.provider} · {de ? "Route" : "Route"}{" "}
                        {number(call.routeVersion)}
                      </small>
                    )}
                    {call.errorCode && (
                      <small title={agentErrorText(call.errorCode, locale)}>
                        {call.errorCode}
                      </small>
                    )}
                  </td>
                  <td>
                    {number(call.inputTokens ?? call.estimatedInputTokens)} /{" "}
                    {number(call.inputLimitTokens)}
                    <small>
                      {number(call.inputBytes)} B ·{" "}
                      {call.inputTokens == null
                        ? de
                          ? "geschätzt"
                          : "estimated"
                        : de
                          ? "gemessen"
                          : "measured"}
                    </small>
                    {call.cachedTokens != null && call.cachedTokens > 0 && (
                      <small>Cache {number(call.cachedTokens)}</small>
                    )}
                    {call.contextWindowTokens != null && (
                      <small>
                        {de ? "Modellfenster" : "Model window"}{" "}
                        {number(call.contextWindowTokens)}
                      </small>
                    )}
                  </td>
                  <td>
                    {number(call.outputTokens)} / {number(call.maxOutputTokens)}
                    {call.reasoningTokens != null && (
                      <small>Reasoning {number(call.reasoningTokens)}</small>
                    )}
                  </td>
                  <td>
                    {number(call.toolOutputBytes)} B
                    {call.rawToolOutputBytes !== call.toolOutputBytes && (
                      <small>
                        {de ? "Ursprünglich" : "Original"}{" "}
                        {number(call.rawToolOutputBytes)} B
                      </small>
                    )}
                  </td>
                  <td>
                    {number(call.compactedGroups)}
                    {call.bytesBeforeCompaction > call.inputBytes && (
                      <small>
                        −{number(call.bytesBeforeCompaction - call.inputBytes)}{" "}
                        B
                      </small>
                    )}
                  </td>
                  <td>
                    {call.costMicros == null ? "—" : usd(call.costMicros)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ConfirmRetry({
  item,
  agentId,
  onClose,
}: {
  item: WorkOrderView;
  agentId: string;
  onClose(): void;
}) {
  const { project, locale } = useWorkspace();
  const router = useRouter();
  const shell = useShell();
  const agent = useResource<AgentView>(agentPaths.agent(project.id, agentId));
  const [id] = useState(requestId);
  const retry = useAgentAction();
  const de = locale === "de";
  const test = item.retryMode === "test" || item.mode === "test";
  const version = agent.data?.activation?.version;
  return (
    <Modal
      title={de ? "Ausführung erneut starten" : "Retry execution"}
      onClose={onClose}
      description={
        test
          ? de
            ? "Die Ausführung wird als Test wiederholt."
            : "This execution will be retried in test mode."
          : undefined
      }
    >
      {agent.loading && <Loading />}
      {agent.error && (
        <AgentError code={errorCode(agent.error)} locale={locale} />
      )}
      {version && (
        <p>
          {de ? "Aktive Version" : "Active version"} {version} ·{" "}
          {usd(agent.data?.active?.budget.runCeilingMicros)}
        </p>
      )}
      <AgentError code={retry.code} locale={locale} />
      <div className="agents-actions">
        <Button
          disabled={
            retry.pending || !version || agent.data?.status !== "active"
          }
          onClick={async () => {
            const next = await retry.run(() =>
              post<WorkOrderView>(
                `${agentPaths.workOrder(project.id, item.id)}/retry`,
                {
                  requestId: id,
                  expectedActivationVersion: version,
                  ...(test ? { mode: "test" } : {}),
                },
              ),
            );
            if (next)
              router.push(
                executionHref(shell.hrefOf("agents"), agentId, next.id),
              );
          }}
        >
          {de ? "Erneut ausführen" : "Retry"}
        </Button>
        <Button variant="outline" onClick={onClose}>
          {de ? "Abbrechen" : "Cancel"}
        </Button>
      </div>
    </Modal>
  );
}
