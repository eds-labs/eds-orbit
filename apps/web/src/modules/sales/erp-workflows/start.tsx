"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldLabel,
  Loading,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, post, useMutation, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { FormActions } from "@/platform/ui/layout-patterns";
import type {
  ErpWorkflowDefinitionView,
  ErpWorkflowStartPreviewView,
  ErpWorkflowStartView,
} from "../../../../../../packages/schemas/src/erp-workflow";
import {
  type Localize,
  workflowError,
  workflowPath,
  workflowReason,
  workflowRunsPath,
} from "./text";

type SelectedOrder = { id: string; label?: string };
type DeliveryTarget = { id: string; label: string };

export function WorkflowStartAction({
  orders,
  canWrite,
  delivery,
}: {
  orders: readonly SelectedOrder[];
  canWrite: boolean;
  delivery?: DeliveryTarget;
}) {
  const { locale } = useWorkspace();
  const { features } = useShell();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const [selected, setSelected] = useState<{
    orders: readonly SelectedOrder[];
    delivery?: DeliveryTarget;
  }>();
  if (
    features?.erpWorkflows !== true ||
    !canWrite ||
    !orders.length ||
    (delivery && orders.length !== 1)
  )
    return null;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setSelected({ orders: orders.slice(), delivery })}
      >
        {delivery
          ? L(
              "Workflow für Lieferschein starten",
              "Start workflow for delivery note",
            )
          : L("Workflow starten", "Start workflow")}
      </Button>
      {selected &&
        createPortal(
          <WorkflowStartDialog
            {...selected}
            L={L}
            close={() => setSelected(undefined)}
          />,
          document.body,
        )}
    </>
  );
}

function WorkflowStartDialog({
  orders,
  delivery,
  L,
  close,
}: {
  orders: readonly SelectedOrder[];
  delivery?: DeliveryTarget;
  L: Localize;
  close: () => void;
}) {
  const { project } = useWorkspace();
  const { hrefOf } = useShell();
  const resource = useResource<{ items: ErpWorkflowDefinitionView[] }>(
    workflowPath(project.id),
  );
  const definitions = (resource.data?.items ?? []).filter(
    (definition) => definition.activeVersionId,
  );
  const workflowFieldId = useId();
  const [definitionId, setDefinitionId] = useState("");
  const [result, setResult] = useState<ErpWorkflowStartView>();
  const [targets, setTargets] = useState(orders.map(({ id }) => id));
  const [preflight, setPreflight] = useState<{
    key: string;
    value?: ErpWorkflowStartPreviewView;
    error?: unknown;
  }>();
  const [previewRevision, setPreviewRevision] = useState(0);
  const request = useRef<{ definitionId: string; id: string } | undefined>(
    undefined,
  );
  const mutation = useMutation();
  const preflightKey = JSON.stringify([
    project.id,
    definitionId,
    targets,
    previewRevision,
  ]);
  const needsPreview = orders.length > 1;
  useEffect(() => {
    if (!needsPreview || !definitionId || !targets.length) return;
    const controller = new AbortController();
    void api<ErpWorkflowStartPreviewView>(
      `${workflowRunsPath(project.id)}/preview`,
      {
        method: "POST",
        body: JSON.stringify({ definitionId, orderIds: targets }),
        signal: controller.signal,
      },
    )
      .then((value) => {
        if (!controller.signal.aborted)
          setPreflight({ key: preflightKey, value });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setPreflight({ key: preflightKey, error });
      });
    return () => controller.abort();
  }, [needsPreview, definitionId, targets, project.id, preflightKey]);
  const preview = preflight?.key === preflightKey ? preflight : undefined;
  const eligible = needsPreview
    ? (preview?.value?.items
        .filter(({ errorCode }) => !errorCode)
        .map(({ orderId }) => orderId) ?? [])
    : targets;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !definitions.some((definition) => definition.id === definitionId) ||
      result ||
      !eligible.length
    )
      return;
    if (request.current?.definitionId !== definitionId)
      request.current = { definitionId, id: crypto.randomUUID() };
    const requestId = request.current.id;
    const value = await mutation.run(async () => {
      try {
        return await post<ErpWorkflowStartView>(workflowRunsPath(project.id), {
          definitionId,
          orderIds: eligible,
          ...(preview?.value && { expectedVersionId: preview.value.versionId }),
          ...(delivery ? { deliveryId: delivery.id } : {}),
          requestId,
        });
      } catch (error) {
        throw new Error(workflowError(error, L));
      }
    });
    if (value) {
      const byOrder = new Map(value.items.map((item) => [item.orderId, item]));
      setResult({
        items: targets.map(
          (orderId) =>
            byOrder.get(orderId) ?? {
              orderId,
              runId: null,
              errorCode:
                preview?.value?.items.find((item) => item.orderId === orderId)
                  ?.errorCode ?? null,
            },
        ),
      });
    }
  }

  return (
    <Modal
      title={L("Workflow starten", "Start workflow")}
      description={
        delivery && `${L("Lieferschein", "Delivery note")} ${delivery.label}`
      }
      closeLabel={L("Schließen", "Close")}
      onClose={() => {
        if (!mutation.pending) close();
      }}
    >
      {resource.error ? (
        <Alert kind="error">
          <div className="flex flex-wrap items-center gap-ods-8">
            {workflowError(resource.error, L)}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={resource.refresh}
            >
              {L("Erneut laden", "Reload")}
            </Button>
          </div>
        </Alert>
      ) : resource.loading ? (
        <Loading />
      ) : !definitions.length && !result ? (
        <p>
          {L(
            "Es gibt keine aktiven Workflows.",
            "There are no active workflows.",
          )}
        </p>
      ) : result ? (
        <>
          <ul
            className="work-stack"
            aria-label={L("Startergebnisse", "Start results")}
          >
            {result.items.map((item) => {
              const order = orders.find(({ id }) => id === item.orderId);
              return (
                <li
                  key={item.orderId}
                  className="flex flex-wrap items-center gap-ods-8"
                >
                  <span className="break-all">
                    {order?.label ?? item.orderId}
                  </span>
                  {item.runId ? (
                    <AppLink
                      href={`${hrefOf("sales-erp-workflows")}?run=${encodeURIComponent(item.runId)}`}
                    >
                      {L("Ausführung öffnen", "Open execution")}
                    </AppLink>
                  ) : (
                    <Badge tone="warning">
                      {workflowReason(item.errorCode, L) ??
                        L("Start nicht möglich", "Unable to start")}
                    </Badge>
                  )}
                </li>
              );
            })}
          </ul>
          {needsPreview && result.items.some(({ runId }) => !runId) && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setTargets(
                  result.items
                    .filter(({ runId }) => !runId)
                    .map(({ orderId }) => orderId),
                );
                request.current = undefined;
                setPreviewRevision((value) => value + 1);
                setResult(undefined);
              }}
            >
              {L(
                "Fehlgeschlagene erneut prüfen",
                "Check unsuccessful starts again",
              )}
            </Button>
          )}
        </>
      ) : (
        <form className="work-stack" onSubmit={(event) => void submit(event)}>
          <p>
            {orders.length === 1
              ? (orders[0]?.label ??
                L("1 Auftrag ausgewählt", "1 order selected"))
              : L(
                  `${orders.length} Aufträge ausgewählt`,
                  `${orders.length} orders selected`,
                )}
          </p>
          <Field>
            <FieldLabel htmlFor={workflowFieldId}>
              {L("Workflow", "Workflow")}
            </FieldLabel>
            <Select
              id={workflowFieldId}
              value={definitionId}
              required
              disabled={mutation.pending}
              onChange={(event) => setDefinitionId(event.currentTarget.value)}
            >
              <option value="">
                {L("Workflow auswählen", "Select workflow")}
              </option>
              {definitions.map((definition) => (
                <option key={definition.id} value={definition.id}>
                  {definition.name}
                </option>
              ))}
            </Select>
          </Field>
          {needsPreview &&
            definitionId &&
            (!preview ? (
              <p role="status">
                {L("Auswahl wird geprüft …", "Checking selection…")}
              </p>
            ) : preview.error !== undefined ? (
              <Alert kind="error">
                {workflowError(preview.error, L)}{" "}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPreviewRevision((value) => value + 1)}
                >
                  {L("Erneut prüfen", "Check again")}
                </Button>
              </Alert>
            ) : (
              <ul className="work-stack">
                {preview.value?.items.map(({ orderId, errorCode }) => (
                  <li
                    key={orderId}
                    className="flex flex-wrap gap-ods-8 break-all"
                  >
                    <span>
                      {orders.find(({ id }) => id === orderId)?.label ??
                        orderId}
                    </span>
                    <Badge tone={errorCode ? "warning" : "neutral"}>
                      {workflowReason(errorCode, L) ?? L("Bereit", "Ready")}
                    </Badge>
                  </li>
                ))}
              </ul>
            ))}
          {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
          <FormActions>
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={mutation.pending}
            >
              {L("Abbrechen", "Cancel")}
            </Button>
            <Button type="submit" disabled={!definitionId || !eligible.length || mutation.pending}>
              {mutation.pending
                ? L("Ausführung wird gestartet …", "Starting execution…")
                : L("Ausführen", "Run")}
            </Button>
          </FormActions>
        </form>
      )}
    </Modal>
  );
}
