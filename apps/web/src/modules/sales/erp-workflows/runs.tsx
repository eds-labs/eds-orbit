"use client";

import { useState } from "react";
import { Alert, Badge, Button, Loading } from "@/components/ui/primitives";
import { post, useMutation, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  erpWorkflowId,
  type ErpWorkflowDefinitionView,
  type ErpWorkflowRunDetail,
  type ErpWorkflowRunList,
  type ErpWorkflowApprovalPreview,
  type ErpWorkflowStepView,
} from "../../../../../../packages/schemas/src/erp-workflow";
import type { SalesOrderListItem } from "../../../../../../packages/schemas/src/sales-order-list";
import { financePath } from "../api";
import { orderListReference } from "../order-reference";
import { SalesSearchPicker } from "../sales-search-picker";
import {
  workflowTrigger,
  workflowAction,
  type Localize,
  workflowDate,
  workflowError,
  workflowPath,
  workflowReason,
  workflowRunsPath,
  workflowState,
} from "./text";

function RunBadge({ state, L }: { state: string; L: Localize }) {
  const tones = {
    succeeded: "success",
    failed: "danger",
    queued: "blue",
    running: "blue",
    waiting: "warning",
    approval_required: "warning",
    reconcile_required: "warning",
  } as const;
  return (
    <Badge tone={tones[state as keyof typeof tones]}>
      {workflowState(state, L)}
    </Badge>
  );
}

function LoadError({
  error,
  refresh,
  L,
}: {
  error: Error;
  refresh: () => void;
  L: Localize;
}) {
  return (
    <Alert kind="error">
      <div className="flex flex-wrap items-center gap-2">
        {workflowError(error, L)}
        <Button type="button" size="sm" variant="outline" onClick={refresh}>
          {L("Erneut laden", "Reload")}
        </Button>
      </div>
    </Alert>
  );
}

function OrderLink({
  id,
  fallback,
  L,
}: {
  id: unknown;
  fallback?: string;
  L: Localize;
}) {
  const { hrefOf } = useShell();
  const result = erpWorkflowId.safeParse(id);
  return result.success ? (
    <AppLink
      href={`${hrefOf("sales-record")}?${new URLSearchParams({ kind: "order", id: result.data })}`}
    >
      {L("Auftrag öffnen", "Open order")}
    </AppLink>
  ) : fallback ? (
    <span className="break-all">{fallback}</span>
  ) : null;
}

export function WorkflowRuns({
  projectId,
  runId,
  canResume,
  canApprove,
  L,
  locale,
}: {
  projectId: string;
  runId?: string;
  canResume: boolean;
  canApprove: boolean;
  L: Localize;
  locale: string;
}) {
  const base = workflowRunsPath(projectId);
  const [order, setOrder] = useState<SalesOrderListItem>();
  const path = order
    ? `${base}?${new URLSearchParams({ orderId: order.id })}`
    : base;
  const resource = useResource<ErpWorkflowRunList>(path);
  const definitions = useResource<{ items: ErpWorkflowDefinitionView[] }>(
    workflowPath(projectId),
  );
  const { hrefOf } = useShell();
  const records = definitions.data?.items ?? [];
  const names = new Map(records.map(({ id, name }) => [id, name]));
  const activeNames = new Map(
    records.map(({ activeVersionId, name }) => [activeVersionId, name]),
  );
  const rows =
    resource.path === path && !resource.loading ? resource.data : null;

  function refresh() {
    resource.refresh();
    definitions.refresh();
  }

  return (
    <div className="work-stack">
      {runId && (
        <WorkflowRun
          key={runId}
          canResume={canResume}
          canApprove={canApprove}
          locale={locale}
          L={L}
          base={base}
          runId={runId}
          names={names}
          refreshList={refresh}
        />
      )}
      <section
        className="card work-stack"
        aria-label={L("Ausführungen", "Executions")}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{L("Ausführungen", "Executions")}</h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={resource.loading}
            onClick={refresh}
          >
            {L("Aktualisieren", "Refresh")}
          </Button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <SalesSearchPicker
            base={`${financePath(projectId)}/sales/orders`}
            label={L("Nach Auftrag filtern", "Filter by order")}
            placeholder={L(
              "Auftragsnummer oder Kunde",
              "Order number or customer",
            )}
            selected={order && orderListReference(order)}
            onSelect={(value: SalesOrderListItem) => setOrder(value)}
            option={(value) => ({
              key: value.id,
              label: orderListReference(value),
              detail: value.customerName ?? undefined,
            })}
            empty={L("Keine passenden Aufträge", "No matching orders")}
            L={L}
          />
          {order && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setOrder(undefined)}
            >
              {L("Filter entfernen", "Clear filter")}
            </Button>
          )}
        </div>
        {resource.errorPath === path && resource.error ? (
          <LoadError error={resource.error} refresh={refresh} L={L} />
        ) : !rows ? (
          <Loading />
        ) : (
          <>
            {!!rows.conflicts.length && (
              <div className="work-stack">
                <h3 className="font-semibold">
                  {L("Prioritätskonflikte", "Priority conflicts")}
                </h3>
                <ul className="grid gap-2">
                  {rows.conflicts.map((conflict) => (
                    <li key={conflict.id}>
                      <Alert>
                        <p>
                          {workflowTrigger(conflict.trigger, L)} ·{" "}
                          {workflowDate(conflict.createdAt, locale)}
                        </p>
                        <p>
                          {L(
                            `${conflict.candidateVersionIds.length} passende Versionen haben dieselbe Priorität.`,
                            `${conflict.candidateVersionIds.length} matching versions share the same priority.`,
                          )}
                        </p>
                        <OrderLink
                          id={
                            conflict.subjectKey.startsWith("order:")
                              ? conflict.subjectKey.split(":")[1]
                              : undefined
                          }
                          fallback={conflict.subjectKey}
                          L={L}
                        />
                        <ul className="grid gap-1">
                          {conflict.candidateVersionIds.map((id) => (
                            <li className="break-all" key={id}>
                              {activeNames.get(id) ?? id}
                            </li>
                          ))}
                        </ul>
                      </Alert>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {rows.items.length ? (
              <div className="table-wrap">
                <table className="table-plain-head">
                  <thead>
                    <tr>
                      <th scope="col">{L("Workflow", "Workflow")}</th>
                      <th scope="col">{L("Auslöser", "Trigger")}</th>
                      <th scope="col">{L("Status", "Status")}</th>
                      <th scope="col">{L("Auftrag", "Order")}</th>
                      <th scope="col">{L("Gestartet", "Started")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.items.map((run) => (
                      <tr key={run.id}>
                        <td>
                          <AppLink
                            href={`${hrefOf("sales-erp-workflows")}?run=${encodeURIComponent(run.id)}`}
                            aria-current={run.id === runId ? "true" : undefined}
                          >
                            {names.get(run.definitionId) ??
                              L("Ausführung öffnen", "Open execution")}
                          </AppLink>
                        </td>
                        <td>{workflowTrigger(run.trigger, L)}</td>
                        <td>
                          <RunBadge state={run.state} L={L} />
                        </td>
                        <td>
                          <OrderLink id={run.refs.orderId} L={L} />
                        </td>
                        <td>{workflowDate(run.createdAt, locale)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>
                {L(
                  "Es gibt noch keine Ausführungen.",
                  "There are no executions yet.",
                )}
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function WorkflowRun({
  base,
  runId,
  names,
  canResume,
  canApprove,
  locale,
  L,
  refreshList,
}: {
  base: string;
  runId: string;
  names: ReadonlyMap<string, string>;
  canResume: boolean;
  canApprove: boolean;
  locale: string;
  L: Localize;
  refreshList: () => void;
}) {
  const path = `${base}/${runId}`;
  const resource = useResource<ErpWorkflowRunDetail>(path);
  const [confirm, setConfirm] = useState<"approve" | "cancel">();
  const mutation = useMutation();
  const run = resource.data;
  const approvalStep = run?.steps.find(
    ({ state }) => state === "approval_required",
  );
  const printApproval =
    approvalStep?.action === "print_delivery" ||
    approvalStep?.action === "print_label";
  const mayApprove = printApproval ? canResume : canApprove;
  const previewPath = `${path}/approval-preview`;
  const preview = useResource<ErpWorkflowApprovalPreview>(
    confirm === "approve" && mayApprove ? previewPath : null,
  );
  const approval =
    preview.path === previewPath && !preview.loading ? preview.data : null;
  const cancellable =
    run &&
    ["failed", "waiting", "approval_required"].includes(run.state) &&
    !run.refs.mailIntentKey;
  const resumable =
    run && ["failed", "waiting", "reconcile_required"].includes(run.state);

  function refresh() {
    setConfirm(undefined);
    resource.refresh();
    refreshList();
  }

  async function mutate(action: "resume" | "approve" | "cancel") {
    if (!run) return;
    const approvalHash = approval?.approvalHash;
    if (action === "approve" && (!mayApprove || !approvalHash)) return;
    const response = await mutation.run(async () => {
      try {
        await post(`${path}/${action}`, {
          expectedRevision: run.revision,
          ...(action === "approve" ? { approvalHash } : {}),
        });
        return true;
      } catch (error) {
        throw new Error(workflowError(error, L));
      }
    });
    if (response) refresh();
  }

  return (
    <section
      className="card work-stack"
      aria-label={L("Ausführungsdetails", "Execution details")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          {(run && names.get(run.definitionId)) ??
            L("Ausführungsdetails", "Execution details")}
        </h2>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={resource.loading || mutation.pending}
          onClick={refresh}
        >
          {L("Details aktualisieren", "Refresh details")}
        </Button>
      </div>
      {resource.error ? (
        <LoadError error={resource.error} refresh={refresh} L={L} />
      ) : !run ? (
        <Loading />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <RunBadge state={run.state} L={L} />
            <span>{workflowTrigger(run.trigger, L)}</span>
            <span>{workflowDate(run.updatedAt, locale)}</span>
            <OrderLink id={run.refs.orderId} fallback={run.subjectKey} L={L} />
          </div>
          <p className="break-all text-sm">
            {L("Workflow-Version", "Workflow version")} {run.versionId}
          </p>
          <DocumentLinks refs={run.refs} L={L} />
          {run.errorCode && <Alert>{workflowReason(run.errorCode, L)}</Alert>}
          <ol className="grid gap-2">
            {run.steps.map((step) => (
              <li key={step.id} className="grid gap-1 border-b pb-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    {step.index + 1}. {workflowAction(step.action, L)}
                  </span>
                  <RunBadge state={step.state} L={L} />
                  {step.attempt > 0 && (
                    <span className="text-sm">
                      {L(`Versuch ${step.attempt}`, `Attempt ${step.attempt}`)}
                    </span>
                  )}
                </div>
                {step.errorCode && <p>{workflowReason(step.errorCode, L)}</p>}
                <StepResult step={step} L={L} />
              </li>
            ))}
          </ol>
          <AttemptHistory run={run} locale={locale} L={L} />
          {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
          <div className="flex flex-wrap gap-2">
            {canResume && resumable && (
              <Button
                type="button"
                variant="outline"
                disabled={mutation.pending}
                onClick={() => void mutate("resume")}
              >
                {run.state === "reconcile_required"
                  ? L("Ergebnis abgleichen", "Reconcile result")
                  : L("Fortsetzen", "Resume")}
              </Button>
            )}
            {mayApprove && approvalStep && !confirm && (
              <Button
                type="button"
                variant="outline"
                disabled={mutation.pending}
                onClick={() => setConfirm("approve")}
              >
                {printApproval
                  ? L("Manuellen Druck öffnen", "Open manual printing")
                  : L("Finance-Freigabe prüfen", "Review Finance approval")}
              </Button>
            )}
            {canResume && cancellable && !confirm && (
              <Button
                type="button"
                variant="outline"
                disabled={mutation.pending}
                onClick={() => setConfirm("cancel")}
              >
                {L("Ausführung abbrechen", "Cancel execution")}
              </Button>
            )}
          </div>
          {confirm === "cancel" && (
            <Alert>
              <div className="work-stack">
                <p>
                  {L(
                    "Bereits ausgeführte Buchungen bleiben bestehen. Die verbleibenden Schritte werden abgebrochen.",
                    "Work already completed remains booked. The remaining steps will be cancelled.",
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={mutation.pending}
                    onClick={() => void mutate("cancel")}
                  >
                    {L("Abbruch bestätigen", "Confirm cancellation")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={mutation.pending}
                    onClick={() => setConfirm(undefined)}
                  >
                    {L("Zurück", "Back")}
                  </Button>
                </div>
              </div>
            </Alert>
          )}
          {confirm === "approve" && approvalStep && (
            <section
              className="work-stack border-t pt-3"
              aria-label={
                printApproval
                  ? L("Manueller Druck", "Manual printing")
                  : L("Finance-Freigabe", "Finance approval")
              }
            >
              <h3 className="font-semibold">
                {workflowAction(approvalStep.action, L)}
              </h3>
              {preview.errorPath === previewPath && preview.error ? (
                <LoadError
                  error={preview.error}
                  refresh={preview.refresh}
                  L={L}
                />
              ) : !approval ? (
                <Loading />
              ) : (
                <>
                  {approval.errorCode && !approval.approvalHash && (
                    <Alert>{workflowReason(approval.errorCode, L)}</Alert>
                  )}
                  {approval.result &&
                    (printApproval ? (
                      <PrintLinks
                        action={approvalStep.action}
                        result={approval.result}
                        L={L}
                      />
                    ) : (
                      <ApprovalDetails result={approval.result} L={L} />
                    ))}
                </>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={
                    !approval?.approvalHash ||
                    !approval.result ||
                    mutation.pending
                  }
                  onClick={() => void mutate("approve")}
                >
                  {printApproval
                    ? L("Erfolgten Druck bestätigen", "Confirm printed")
                    : L("Finance-Schritt bestätigen", "Approve Finance step")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={mutation.pending}
                  onClick={() => setConfirm(undefined)}
                >
                  {L("Schließen", "Close")}
                </Button>
              </div>
            </section>
          )}
        </>
      )}
    </section>
  );
}

function AttemptHistory({
  run,
  locale,
  L,
}: {
  run: ErpWorkflowRunDetail;
  locale: string;
  L: Localize;
}) {
  if (!run.attempts?.length) return null;
  const steps = new Map(run.steps.map((step) => [step.id, step.action]));
  return (
    <details className="min-w-0">
      <summary className="cursor-pointer font-medium">
        {L("Versuchsverlauf", "Attempt history")}
      </summary>
      <ol className="mt-2 grid gap-2">
        {run.attempts.map((attempt) => {
          const action = steps.get(attempt.stepId);
          const reference = attempt.result?.reference;
          return (
            <li
              className="grid gap-1 border-b pb-2"
              key={`${attempt.stepId}:${attempt.number}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                {action && <span>{workflowAction(action, L)}</span>}
                <span>
                  {L(`Versuch ${attempt.number}`, `Attempt ${attempt.number}`)}
                </span>
                <RunBadge state={attempt.outcome} L={L} />
                <span className="text-sm">
                  {workflowDate(attempt.createdAt, locale)}
                </span>
              </div>
              {attempt.errorCode && (
                <p>{workflowReason(attempt.errorCode, L)}</p>
              )}
              {typeof reference === "string" && (
                <p className="break-all">{reference}</p>
              )}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

function DocumentLinks({
  refs,
  L,
}: {
  refs: Record<string, unknown>;
  L: Localize;
}) {
  const { hrefOf } = useShell();
  const deliveryId = erpWorkflowId.safeParse(refs.deliveryId).data;
  const invoiceId = erpWorkflowId.safeParse(refs.invoiceId).data;
  const invoiceDraftId = erpWorkflowId.safeParse(refs.invoiceDraftId).data;
  const invoiceDocumentId = invoiceId ?? invoiceDraftId;
  return (
    <div className="flex flex-wrap gap-2">
      {deliveryId && (
        <AppLink
          href={`${hrefOf("sales-record")}?${new URLSearchParams({ kind: "delivery", id: deliveryId })}`}
        >
          {L("Lieferschein öffnen", "Open delivery note")}
        </AppLink>
      )}
      {invoiceDocumentId && (
        <AppLink
          href={`${hrefOf("sales-record")}?${new URLSearchParams({ kind: "invoice", id: invoiceDocumentId, ...(!invoiceId && { mode: "draft" }) })}`}
        >
          {invoiceId
            ? L("Rechnung öffnen", "Open invoice")
            : L("Rechnungsentwurf öffnen", "Open invoice draft")}
        </AppLink>
      )}
    </div>
  );
}

function StepResult({ step, L }: { step: ErpWorkflowStepView; L: Localize }) {
  return (
    step.result && (
      <PrintLinks action={step.action} result={step.result} L={L} />
    )
  );
}

function PrintLinks({
  action,
  result,
  L,
}: {
  action: ErpWorkflowStepView["action"];
  result: Record<string, unknown>;
  L: Localize;
}) {
  const deliveryPdf = result.documentUrl;
  const urls =
    action === "print_delivery" && typeof deliveryPdf === "string"
      ? [deliveryPdf]
      : action === "print_label" && Array.isArray(result.labelUrls)
        ? result.labelUrls
        : [];
  const printable = urls.filter(
    (value): value is string =>
      typeof value === "string" &&
      /^\/api\/projects\/[\w%-]+\/finance\//u.test(value),
  );
  if (!printable.length) return null;
  return (
    <ul className="grid gap-1">
      {printable.map((url, index) => (
        <li key={url}>
          <a href={url} target="_blank" rel="noreferrer">
            {action === "print_delivery"
              ? L("Lieferschein-PDF öffnen", "Open delivery note PDF")
              : L(
                  `Versandetikett ${index + 1} öffnen`,
                  `Open shipping label ${index + 1}`,
                )}
          </a>
        </li>
      ))}
    </ul>
  );
}

function ApprovalDetails({
  result,
  L,
}: {
  result: Record<string, unknown>;
  L: Localize;
}) {
  const rows = [
    [L("Rechnungsempfänger", "Bill to"), result.customerName],
    [L("Rechnungsaussteller", "Invoice issuer"), result.issuer],
    [L("Rechnungsdatum", "Issue date"), result.issueDate],
    [L("Fällig am", "Due date"), result.dueDate],
    [
      L("Bruttobetrag", "Gross amount"),
      [result.gross, result.currency]
        .filter(
          (value) => typeof value === "string" || typeof value === "number",
        )
        .join(" "),
    ],
    [L("Empfänger", "Recipient"), result.recipient],
    [L("Absender", "Sender"), result.senderEmail],
    [L("Betreff", "Subject"), result.subject],
    [L("Nachricht", "Message"), result.text],
  ] as const;
  return (
    <dl className="grid gap-2">
      {rows.map(([label, value]) =>
        typeof value === "string" && value ? (
          <div key={label} className="grid gap-1">
            <dt className="font-medium">{label}</dt>
            <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
              {value}
            </dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}
