"use client";

import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, patch, post, useMutation, useResource } from "@/lib/api";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  erpWorkflowAction,
  erpWorkflowConfig as erpWorkflowConfigSchema,
  erpWorkflowDefinitionInput,
  erpWorkflowTrigger,
  type ErpWorkflowAction,
  type ErpWorkflowConditions,
  type ErpWorkflowConfig,
  type ErpWorkflowDefinitionView,
  type ErpWorkflowTrigger,
  type ErpWorkflowSimulationView,
} from "../../../../../../packages/schemas/src/erp-workflow";
import { orderReviewSourceKind } from "../../../../../../packages/schemas/src/sales-order-review";
import type { SalesOrderListItem } from "../../../../../../packages/schemas/src/sales-order-list";
import { financePath } from "../api";
import { orderListReference } from "../order-reference";
import { orderReviewSourceName } from "../order-review-text";
import { SalesSearchPicker } from "../sales-search-picker";
import {
  actionLabels,
  workflowTrigger,
  workflowAction,
  type Localize,
  workflowError,
  workflowPath,
  workflowReason,
  workflowState,
} from "./text";

const initialConfig: ErpWorkflowConfig = {
  trigger: "manual",
  priority: 0,
  allowAutomaticBooking: false,
  conditions: {},
  steps: [{ action: "review_order" }],
};

const parcelFields = [
  ["weightGrams", 70000, "Gewicht (g)", "Weight (g)"],
  ["lengthMm", 3000, "Länge (mm)", "Length (mm)"],
  ["widthMm", 3000, "Breite (mm)", "Width (mm)"],
  ["heightMm", 3000, "Höhe (mm)", "Height (mm)"],
] as const;

const emptyParcel = { weightGrams: 0, lengthMm: 0, widthMm: 0, heightMm: 0 };

const idFields = [
  ["sourceId", "Auftragsquellen-ID", "Order source ID"],
  ["shopId", "Shop-ID", "Shop ID"],
  ["marketplaceId", "Marktplatz-ID", "Marketplace ID"],
] as const;

export function WorkflowDefinitions({
  projectId,
  L,
}: {
  projectId: string;
  L: Localize;
}) {
  const base = workflowPath(projectId);
  const resource = useResource<{ items: ErpWorkflowDefinitionView[] }>(base);
  const [selected, setSelected] = useState<ErpWorkflowDefinitionView>();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formKey, setFormKey] = useState(0);

  function open(definition?: ErpWorkflowDefinitionView) {
    setSelected(definition);
    setDirty(false);
    setFormKey((value) => value + 1);
  }

  return (
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)]">
      <section
        className="card work-stack min-w-0"
        aria-label={L("Definitionen", "Definitions")}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{L("Definitionen", "Definitions")}</h2>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={dirty || busy}
            onClick={() => open()}
          >
            {L("Neuer Workflow", "New workflow")}
          </Button>
        </div>
        {resource.error ? (
          <Alert kind="error">
            {workflowError(resource.error, L)}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={resource.refresh}
            >
              {L("Erneut laden", "Reload")}
            </Button>
          </Alert>
        ) : resource.loading ? (
          <Loading />
        ) : resource.data?.items.length ? (
          <ul className="work-stack">
            {resource.data.items.map((definition) => (
              <li key={definition.id}>
                <button
                  type="button"
                  className="input flex w-full flex-wrap items-center justify-between gap-2 p-2 text-start"
                  aria-pressed={selected?.id === definition.id}
                  disabled={dirty || busy}
                  onClick={() => open(definition)}
                >
                  <span className="break-all font-medium">
                    {definition.name}
                  </span>
                  {definition.activeVersionId ? (
                    <Badge tone="success">{L("Aktiv", "Active")}</Badge>
                  ) : (
                    <Badge>{L("Inaktiv", "Inactive")}</Badge>
                  )}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>
            {L("Es gibt noch keine Workflows.", "There are no workflows yet.")}
          </p>
        )}
      </section>
      <WorkflowDefinitionForm
        key={formKey}
        projectId={projectId}
        selected={selected}
        L={L}
        dirty={dirty}
        onDirty={setDirty}
        onBusy={setBusy}
        onReset={() => open(selected)}
        onSaved={(definition) => {
          open(definition);
          resource.refresh();
        }}
      />
    </div>
  );
}

function WorkflowDefinitionForm({
  projectId,
  selected,
  L,
  dirty,
  onDirty,
  onBusy,
  onReset,
  onSaved,
}: {
  projectId: string;
  selected?: ErpWorkflowDefinitionView;
  L: Localize;
  dirty: boolean;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  onReset: () => void;
  onSaved: (definition: ErpWorkflowDefinitionView) => void;
}) {
  const { locale } = useWorkspace();
  const [name, setName] = useState(selected?.name ?? "");
  const [config, setConfig] = useState(selected?.config ?? initialConfig);
  const [priority, setPriority] = useState(String(config.priority));
  const [order, setOrder] = useState<SalesOrderListItem>();
  const [simulation, setSimulation] = useState<ErpWorkflowSimulationView>();
  const [invalid, setInvalid] = useState<string>();
  const [confirmPublish, setConfirmPublish] = useState(false);
  const mutation = useMutation();
  const base = workflowPath(projectId);

  function changed() {
    onDirty(true);
    setSimulation(undefined);
    setInvalid(undefined);
    setConfirmPublish(false);
    mutation.clear();
  }

  function updateConfig(values: Partial<ErpWorkflowConfig>) {
    setConfig({ ...config, ...values });
    changed();
  }

  function updateConditions(values: Partial<ErpWorkflowConditions>) {
    updateConfig({ conditions: { ...config.conditions, ...values } });
  }

  function updateParcel(parcel: ErpWorkflowConfig["steps"][number]["parcel"]) {
    updateConfig({
      steps: config.steps.map((step) =>
        step.action === "prepare_shipment" ? { ...step, parcel } : step,
      ),
    });
  }

  function moveStep(index: number, offset: number) {
    const steps = config.steps.slice();
    const [item] = steps.splice(index, 1);
    if (!item) return;
    steps.splice(index + offset, 0, item);
    updateConfig({ steps });
  }

  function validatedConfig() {
    const result = erpWorkflowConfigSchema.safeParse({
      ...config,
      priority: priority.trim() ? Number(priority) : undefined,
    });
    if (result.success) return result.data;
    const issue = result.error.issues[0];
    const subject = issue?.path[0];
    const errors: Record<string, string> = {
      steps: L(
        "Prüfe die Schrittfolge. Jeder Schritt darf einmal vorkommen und seine Voraussetzungen müssen davor stehen.",
        "Check step order. Each action can appear once and prerequisites must come first.",
      ),
      priority: L(
        "Die Priorität muss eine ganze Zahl zwischen −1000 und 1000 sein.",
        "Priority must be a whole number between −1000 and 1000.",
      ),
      conditions: L(
        "Verwende für Quellen, Shops und Marktplätze gültige IDs.",
        "Use valid IDs for order sources, shops and marketplaces.",
      ),
    };
    setInvalid(
      issue?.path.includes("parcel")
        ? L(
            "Trage für das Standardpaket Gewicht und alle drei Maße ein.",
            "Enter weight and all three dimensions for the standard parcel.",
          )
        : (errors[String(subject)] ??
            L(
              "Prüfe die Workflow-Einstellungen.",
              "Check the workflow settings.",
            )),
    );
  }

  async function request<T>(task: () => Promise<T>) {
    onBusy(true);
    setInvalid(undefined);
    try {
      return await mutation.run(async () => {
        try {
          return await task();
        } catch (error) {
          throw new Error(workflowError(error, L));
        }
      });
    } finally {
      onBusy(false);
    }
  }

  async function save() {
    const valid = validatedConfig();
    if (!valid) return false;
    const input = erpWorkflowDefinitionInput.safeParse({ name, config: valid });
    if (!input.success) {
      setInvalid(
        L(
          "Gib einen Namen mit höchstens 120 Zeichen ein.",
          "Enter a name of up to 120 characters.",
        ),
      );
      return false;
    }
    const saved = await request(() =>
      selected
        ? patch<ErpWorkflowDefinitionView>(`${base}/${selected.id}`, {
            ...input.data,
            expectedVersion: selected.version,
          })
        : post<ErpWorkflowDefinitionView>(base, input.data),
    );
    if (!saved) return false;
    onSaved(saved);
    return true;
  }

  async function changeState(action: "publish" | "pause") {
    if (!selected || dirty) return;
    const saved = await request(() =>
      post<ErpWorkflowDefinitionView>(`${base}/${selected.id}/${action}`, {
        expectedVersion: selected.version,
      }),
    );
    if (saved) onSaved(saved);
  }

  async function simulate() {
    const valid = validatedConfig();
    if (!valid) return;
    setSimulation(undefined);
    const result = await request(() =>
      post<ErpWorkflowSimulationView>(`${base}/simulate`, {
        config: valid,
        ...(order ? { orderId: order.id } : {}),
      }),
    );
    if (result) setSimulation(result);
  }

  async function reload() {
    if (!selected) return;
    const fresh = await request(() =>
      api<ErpWorkflowDefinitionView>(`${base}/${selected.id}`),
    );
    if (fresh) onSaved(fresh);
  }

  const transition = useRecordTransition({
    locale,
    dirty,
    saving: mutation.pending,
    save,
    discard: onReset,
  });

  return (
    <>
      <form
        className="card work-stack min-w-0"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty) void save();
        }}
      >
        <h2 className="font-semibold">
          {selected
            ? L("Workflow bearbeiten", "Edit workflow")
            : L("Neuer Workflow", "New workflow")}
        </h2>
        {selected && (
          <p className="text-sm opacity-80">
            {L(
              `Änderungsstand ${selected.version}`,
              `Revision ${selected.version}`,
            )}
          </p>
        )}
        {selected?.activeVersionId && (
          <p className="text-sm">
            {L(
              "Gespeicherte Änderungen gelten für neue Ausführungen ab der nächsten Veröffentlichung.",
              "Saved changes apply to new runs when you publish a new version.",
            )}
          </p>
        )}
        <fieldset
          className="grid gap-3 md:grid-cols-2"
          disabled={mutation.pending}
        >
          <label className="grid gap-1 md:col-span-2">
            {L("Name", "Name")}
            <Input
              required
              maxLength={120}
              value={name}
              onChange={(event) => {
                setName(event.currentTarget.value);
                changed();
              }}
            />
          </label>
          <label className="grid gap-1">
            {L("Auslöser", "Trigger")}
            <select
              className="input"
              value={config.trigger}
              onChange={(event) =>
                updateConfig({
                  trigger: event.currentTarget.value as ErpWorkflowTrigger,
                })
              }
            >
              {erpWorkflowTrigger.options.map((trigger) => (
                <option key={trigger} value={trigger}>
                  {workflowTrigger(trigger, L)}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            {L("Priorität", "Priority")}
            <Input
              type="number"
              min={-1000}
              max={1000}
              step={1}
              required
              value={priority}
              onChange={(event) => {
                setPriority(event.currentTarget.value);
                changed();
              }}
            />
          </label>
          <label className="flex items-start gap-2 md:col-span-2">
            <input
              type="checkbox"
              checked={config.allowAutomaticBooking}
              onChange={(event) =>
                updateConfig({
                  allowAutomaticBooking: event.currentTarget.checked,
                })
              }
            />
            {L(
              "Automatische Lieferscheinbuchung nach bestätigter Kommissionierung zulassen",
              "Allow automatic delivery note booking after picking is confirmed",
            )}
          </label>
        </fieldset>
        <fieldset
          className="grid gap-3 md:grid-cols-2"
          disabled={mutation.pending}
        >
          <legend className="mb-2 font-semibold">
            {L("Bedingungen", "Conditions")}
          </legend>
          <label className="grid gap-1">
            {L("Quelltyp", "Source type")}
            <select
              className="input"
              value={config.conditions.sourceKind ?? ""}
              onChange={(event) =>
                updateConditions({
                  sourceKind: (event.currentTarget.value ||
                    undefined) as ErpWorkflowConditions["sourceKind"],
                })
              }
            >
              <option value="">{L("Alle", "Any")}</option>
              {orderReviewSourceKind.options.map((kind) => (
                <option key={kind} value={kind}>
                  {orderReviewSourceName(kind, L)}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            {L("Versandbereitschaft", "Shipping readiness")}
            <select
              className="input"
              value={String(config.conditions.ready ?? "")}
              onChange={(event) =>
                updateConditions({
                  ready:
                    event.currentTarget.value === ""
                      ? undefined
                      : event.currentTarget.value === "true",
                })
              }
            >
              <option value="">{L("Alle", "Any")}</option>
              <option value="true">
                {L("Versandbereit", "Ready to ship")}
              </option>
              <option value="false">
                {L("Nicht versandbereit", "Not ready to ship")}
              </option>
            </select>
          </label>
          {idFields.map(([key, de, en]) => (
            <label className="grid gap-1" key={key}>
              {L(de, en)}
              <Input
                value={config.conditions[key] ?? ""}
                onChange={(event) =>
                  updateConditions({
                    [key]: event.currentTarget.value || undefined,
                  })
                }
              />
            </label>
          ))}
        </fieldset>
        <fieldset className="work-stack" disabled={mutation.pending}>
          <legend className="mb-2 font-semibold">
            {L("Aktionsfolge", "Action sequence")}
          </legend>
          <ol className="grid gap-2">
            {config.steps.map(({ action, parcel }, index) => (
              <li className="grid gap-2 border-b pb-2" key={action}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {index + 1}. {workflowAction(action, L)}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={L(
                        `${actionLabels[action][0]} nach oben`,
                        `Move ${actionLabels[action][1]} up`,
                      )}
                      disabled={index === 0}
                      onClick={() => moveStep(index, -1)}
                    >
                      {L("Nach oben", "Move up")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={L(
                        `${actionLabels[action][0]} nach unten`,
                        `Move ${actionLabels[action][1]} down`,
                      )}
                      disabled={index === config.steps.length - 1}
                      onClick={() => moveStep(index, 1)}
                    >
                      {L("Nach unten", "Move down")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={L(
                        `${actionLabels[action][0]} entfernen`,
                        `Remove ${actionLabels[action][1]}`,
                      )}
                      onClick={() =>
                        updateConfig({
                          steps: config.steps.filter(
                            (step) => step.action !== action,
                          ),
                        })
                      }
                    >
                      {L("Entfernen", "Remove")}
                    </Button>
                  </div>
                </div>
                {action === "prepare_shipment" && (
                  <div className="grid gap-2">
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={!!parcel}
                        onChange={(event) =>
                          updateParcel(
                            event.currentTarget.checked
                              ? emptyParcel
                              : undefined,
                          )
                        }
                      />
                      {L(
                        "Standardpaket mit festen Maßen verwenden",
                        "Use a standard parcel with fixed dimensions",
                      )}
                    </label>
                    {parcel && (
                      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                        {parcelFields.map(([key, max, de, en]) => (
                          <label key={key} className="grid gap-1">
                            {L(de, en)}
                            <Input
                              type="number"
                              min={1}
                              max={max}
                              step={1}
                              required
                              value={parcel[key] || ""}
                              onChange={(event) =>
                                updateParcel({
                                  ...parcel,
                                  [key]: Number(event.currentTarget.value),
                                })
                              }
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {config.steps.length < erpWorkflowAction.options.length && (
            <label className="grid gap-1">
              {L("Aktion hinzufügen", "Add action")}
              <select
                className="input"
                value=""
                onChange={(event) => {
                  const action = event.currentTarget.value as ErpWorkflowAction;
                  if (action)
                    updateConfig({ steps: [...config.steps, { action }] });
                }}
              >
                <option value="">
                  {L("Aktion auswählen", "Select action")}
                </option>
                {erpWorkflowAction.options
                  .filter(
                    (action) =>
                      !config.steps.some((step) => step.action === action),
                  )
                  .map((action) => (
                    <option key={action} value={action}>
                      {workflowAction(action, L)}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </fieldset>
        {(invalid || mutation.error) && (
          <Alert kind="error">{invalid ?? mutation.error}</Alert>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!dirty || mutation.pending}>
            {L("Entwurf speichern", "Save draft")}
          </Button>
          {dirty && (
            <Button
              type="button"
              variant="outline"
              disabled={mutation.pending}
              onClick={onReset}
            >
              {L("Änderungen verwerfen", "Discard changes")}
            </Button>
          )}
          {selected && (
            <Button
              type="button"
              variant="outline"
              disabled={dirty || mutation.pending}
              onClick={() => setConfirmPublish(true)}
            >
              {L("Veröffentlichen", "Publish")}
            </Button>
          )}
          {selected?.activeVersionId && (
            <Button
              type="button"
              variant="outline"
              disabled={mutation.pending || dirty}
              onClick={() => void changeState("pause")}
            >
              {L("Pausieren", "Pause")}
            </Button>
          )}
          {selected && !dirty && mutation.error && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void reload()}
            >
              {L("Erneut laden", "Reload")}
            </Button>
          )}
        </div>
        {confirmPublish && (
          <Alert>
            <div className="grid gap-2">
              <p>
                {L(
                  "Die Veröffentlichung aktiviert diese Version für neue Ausführungen.",
                  "Publishing activates this version for new runs.",
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={mutation.pending}
                  onClick={() => void changeState("publish")}
                >
                  {L("Version aktivieren", "Activate version")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={mutation.pending}
                  onClick={() => setConfirmPublish(false)}
                >
                  {L("Abbrechen", "Cancel")}
                </Button>
              </div>
            </div>
          </Alert>
        )}
        <section
          className="work-stack border-t pt-3"
          aria-label={L("Simulation", "Simulation")}
        >
          <h3 className="font-semibold">{L("Simulation", "Simulation")}</h3>
          <p>
            {L(
              "Simuliere die aktuelle Konfiguration optional mit einem vorhandenen Auftrag. Dabei werden keine Aktionen ausgeführt.",
              "Preview the current configuration with or without an existing order. Simulation executes no actions.",
            )}
          </p>
          <SalesSearchPicker
            base={`${financePath(projectId)}/sales/orders`}
            label={L("Auftrag suchen", "Find order")}
            placeholder={L(
              "Auftragsnummer oder Kunde",
              "Order number or customer",
            )}
            selected={order && orderListReference(order)}
            disabled={mutation.pending}
            onSelect={(value: SalesOrderListItem) => {
              setOrder(value);
              setSimulation(undefined);
            }}
            option={(value) => ({
              key: value.id,
              label: orderListReference(value),
              detail: value.customerName ?? undefined,
            })}
            empty={L("Keine passenden Aufträge", "No matching orders")}
            L={L}
          />
          <div className="flex flex-wrap gap-2">
            {order && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={mutation.pending}
                onClick={() => {
                  setOrder(undefined);
                  setSimulation(undefined);
                }}
              >
                {L("Auftrag entfernen", "Remove order")}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={mutation.pending}
              onClick={() => void simulate()}
            >
              {L("Simulieren", "Simulate")}
            </Button>
          </div>
          {simulation && (
            <div className="work-stack" role="status">
              <p>
                {simulation.matches
                  ? L("Die Bedingungen treffen zu.", "The conditions match.")
                  : L(
                      "Die Bedingungen treffen nicht zu.",
                      "The conditions do not match.",
                    )}
              </p>
              <ol className="grid gap-2">
                {simulation.steps.map((step) => (
                  <li key={step.action}>
                    {workflowAction(step.action, L)} ·{" "}
                    {workflowState(step.state, L)}{" "}
                    {workflowReason(step.errorCode, L)}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </section>
      </form>
      {transition.dialog}
    </>
  );
}
