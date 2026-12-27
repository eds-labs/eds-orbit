"use client";

import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
  Select,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, patch, post, useMutation, useResource } from "@/lib/api";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  erpWorkflowAction,
  erpWorkflowGuidedConfig,
  erpWorkflowLinearConfig,
  erpWorkflowDiagnostics,
  isErpWorkflowGuided,
  erpWorkflowDefinitionInput,
  erpWorkflowTrigger,
  type ErpWorkflowAction,
  type ErpWorkflowConditions,
  type ErpWorkflowConfig,
  type ErpWorkflowLinearConfig,
  type ErpWorkflowStepConfig,
  type ErpWorkflowDefinitionView,
  type ErpWorkflowTrigger,
  type ErpWorkflowSimulationView,
} from "../../../../../../packages/schemas/src/erp-workflow";
import { orderReviewSourceKind } from "../../../../../../packages/schemas/src/sales-order-review";
import type { SalesDocumentFlow } from "../../../../../../packages/schemas/src/sales-document-flow";
import type { SalesOrderListItem } from "../../../../../../packages/schemas/src/sales-order-list";
import { financePath } from "../api";
import { orderListReference } from "../order-reference";
import { orderReviewSourceName } from "../order-review-text";
import { SalesSearchPicker } from "../sales-search-picker";
import { WorkflowDesigner } from "./designer";
import {
  createTemplateConfig,
  newAction,
  workflowTemplates,
  type GuidedConfig,
  type WorkflowCatalog,
} from "./designer-model";
import styles from "./designer.module.css";
import { GuidedTrace } from "./guided-trace";
import {
  availableWorkflowAction,
  documentOutputPath,
  OutputStepFields,
  OutputSimulation,
  type RuleChoice,
} from "./output-fields";
import { ParcelSettings } from "./parcel-settings";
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

const initialConfig: ErpWorkflowLinearConfig = {
  trigger: "manual",
  priority: 0,
  allowAutomaticBooking: false,
  conditions: {},
  steps: [{ action: "review_order" }],
};

const idFields = [
  ["sourceId", "Auftragsquellen-ID", "Order source ID"],
  ["shopId", "Shop-ID", "Shop ID"],
  ["marketplaceId", "Marktplatz-ID", "Marketplace ID"],
] as const;

export function WorkflowDefinitions({
  projectId,
  designerEnabled,
  outputEnabled,
  L,
}: {
  projectId: string;
  designerEnabled: boolean;
  outputEnabled: boolean;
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
    <div className="grid min-w-0 items-start gap-ods-16 orbit-sales-review-split:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)]">
      <section
        className="card work-stack min-w-0"
        aria-label={L("Definitionen", "Definitions")}
      >
        <div className="flex flex-wrap items-center justify-between gap-ods-8">
          <h2 className={styles.heading}>{L("Definitionen", "Definitions")}</h2>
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
                  className="input flex w-full flex-wrap items-center justify-between gap-ods-8 p-ods-8 text-start"
                  aria-pressed={selected?.id === definition.id}
                  disabled={dirty || busy}
                  onClick={() => open(definition)}
                >
                  <span className={`break-all ${styles.medium}`}>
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
        designerEnabled={designerEnabled}
        outputEnabled={outputEnabled}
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
  designerEnabled,
  outputEnabled,
  selected,
  L,
  dirty,
  onDirty,
  onBusy,
  onReset,
  onSaved,
}: {
  projectId: string;
  designerEnabled: boolean;
  outputEnabled: boolean;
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
  const [config, setConfig] = useState<ErpWorkflowConfig>(
    () =>
      selected?.config ??
      (designerEnabled
        ? {
            format: "guided",
            trigger: "manual",
            priority: 0,
            allowAutomaticBooking: false,
            conditions: {},
            nodes: [],
          }
        : initialConfig),
  );
  const [priority, setPriority] = useState(String(config.priority));
  const [order, setOrder] = useState<SalesOrderListItem>();
  const [deliveryId, setDeliveryId] = useState("");
  const [simulation, setSimulation] = useState<ErpWorkflowSimulationView>();
  const [invalid, setInvalid] = useState<string>();
  const [confirmPublish, setConfirmPublish] = useState(false);
  const mutation = useMutation();
  const base = workflowPath(projectId);
  const guided = isErpWorkflowGuided(config) ? config : undefined;
  const legacy = isErpWorkflowGuided(config) ? undefined : config;
  const readOnlyGuided = !!guided && !designerEnabled;
  const designErrors = guided
    ? erpWorkflowDiagnostics(guided).some(
        ({ severity }) => severity === "error",
      )
    : false;
  const catalog = useResource<WorkflowCatalog>(
    guided && designerEnabled ? `${base}/catalog` : null,
  );
  const outputRules = useResource<RuleChoice[]>(
    outputEnabled ? `${documentOutputPath(projectId)}/rule-catalog` : null,
  );
  const documents = useResource<SalesDocumentFlow>(
    order && guided && designerEnabled
      ? `${financePath(projectId)}/sales/orders/${order.id}/document-flow`
      : null,
  );
  const deliveries =
    documents.data?.nodes.filter(({ kind }) => kind === "delivery") ?? [];

  function changed() {
    onDirty(true);
    setSimulation(undefined);
    setInvalid(undefined);
    setConfirmPublish(false);
    mutation.clear();
  }

  function updateConfig(
    values: Partial<
      Pick<
        ErpWorkflowConfig,
        "trigger" | "priority" | "allowAutomaticBooking" | "conditions"
      >
    >,
  ) {
    setConfig({ ...config, ...values });
    changed();
  }

  function updateConditions(values: Partial<ErpWorkflowConditions>) {
    updateConfig({ conditions: { ...config.conditions, ...values } });
  }

  function updateSteps(steps: ErpWorkflowStepConfig[]) {
    if (!legacy) return;
    setConfig({ ...legacy, steps });
    changed();
  }

  function updateGuided(value: GuidedConfig) {
    setConfig(value);
    changed();
  }

  function convertToGuided() {
    if (!legacy) return;
    const { steps, ...settings } = legacy;
    updateGuided({
      ...settings,
      format: "guided",
      nodes: steps.map((step) => ({ ...newAction(step.action), step })),
    });
  }

  function useTemplate(template: (typeof workflowTemplates)[number]) {
    setPriority("0");
    setName(L(template.title[0], template.title[1]));
    updateGuided(createTemplateConfig(template));
  }

  function moveStep(index: number, offset: number) {
    if (!legacy) return;
    const steps = legacy.steps.slice();
    const [item] = steps.splice(index, 1);
    if (!item) return;
    steps.splice(index + offset, 0, item);
    updateSteps(steps);
  }

  function validatedConfig() {
    const input = {
      ...config,
      priority: priority.trim() ? Number(priority) : undefined,
    };
    const schema = guided ? erpWorkflowGuidedConfig : erpWorkflowLinearConfig;
    const result = schema.safeParse(input);
    if (result.success) return result.data;
    const issue = result.error.issues[0];
    const subject = issue?.path[0];
    const errors: Record<string, string> = {
      nodes: L(
        "Prüfe die Werte der Bedingungen und die Einstellungen der Aktionen.",
        "Check the condition values and action settings.",
      ),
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
    if (
      !selected ||
      dirty ||
      (action === "publish" && (readOnlyGuided || designErrors))
    )
      return;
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
        ...(deliveryId ? { deliveryId } : {}),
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
        <h2 className={styles.heading}>
          {selected
            ? L("Workflow bearbeiten", "Edit workflow")
            : L("Neuer Workflow", "New workflow")}
        </h2>
        {selected && (
          <p className="text-ods-body opacity-80">
            {L(
              `Änderungsstand ${selected.version}`,
              `Revision ${selected.version}`,
            )}
          </p>
        )}
        {selected?.activeVersionId && (
          <p className="text-ods-body">
            {L(
              "Gespeicherte Änderungen gelten für neue Ausführungen ab der nächsten Veröffentlichung.",
              "Saved changes apply to new runs when you publish a new version.",
            )}
          </p>
        )}
        {designerEnabled && !selected && (
          <WorkflowTemplatePicker
            disabled={mutation.pending || dirty}
            L={L}
            onChoose={useTemplate}
          />
        )}
        <fieldset
          className="grid gap-ods-12 orbit-sales-review-fields-wide:grid-cols-2"
          disabled={mutation.pending || readOnlyGuided}
        >
          <label className="grid gap-ods-4 orbit-sales-review-fields-wide:col-span-2">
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
          <label className="grid gap-ods-4">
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
          <label className="grid gap-ods-4">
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
          <label className="flex items-start gap-ods-8 orbit-sales-review-fields-wide:col-span-2">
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
          className="grid gap-ods-12 orbit-sales-review-fields-wide:grid-cols-2"
          disabled={mutation.pending || readOnlyGuided}
        >
          <legend className={`mb-ods-8 ${styles.heading}`}>
            {L("Bedingungen", "Conditions")}
          </legend>
          <label className="grid gap-ods-4">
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
          <label className="grid gap-ods-4">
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
            <label className="grid gap-ods-4" key={key}>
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
        {guided && !readOnlyGuided && (
          <fieldset className="work-stack min-w-0" disabled={mutation.pending}>
            <legend className={`mb-ods-8 ${styles.heading}`}>
              {L("Visueller Workflow-Designer", "Visual workflow designer")}
            </legend>
            {catalog.error && (
              <Alert kind="warning">
                {L(
                  "Versand- und Zahlungsarten konnten nicht geladen werden.",
                  "Shipping and payment methods could not be loaded.",
                )}{" "}
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={catalog.refresh}
                >
                  {L("Erneut laden", "Reload")}
                </Button>
              </Alert>
            )}
            {catalog.loading && <Loading />}
            <WorkflowDesigner
              config={guided}
              onChange={updateGuided}
              catalog={catalog.data ?? undefined}
              outputEnabled={outputEnabled}
              rules={outputRules.data ?? []}
              L={L}
            />
          </fieldset>
        )}
        {guided && readOnlyGuided && (
          <>
            <Alert>
              {L(
                "Der visuelle Designer ist deaktiviert. Dieser Entwurf ist schreibgeschützt.",
                "The visual designer is off. This draft is read-only.",
              )}
            </Alert>
            <GuidedTrace config={guided} L={L} />
          </>
        )}
        {legacy && designerEnabled && (
          <div className="work-stack">
            <p>
              {L(
                "Beim Umwandeln entsteht ein visueller Entwurf. Die aktive Version gilt weiter, bis du den Entwurf veröffentlichst.",
                "Conversion creates a visual draft. The active version stays in use until you publish the draft.",
              )}
            </p>
            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={mutation.pending}
                onClick={convertToGuided}
              >
                {L("Visuellen Entwurf erstellen", "Create visual draft")}
              </Button>
            </div>
          </div>
        )}
        {legacy && (
          <fieldset className="work-stack" disabled={mutation.pending}>
            <legend className={`mb-ods-8 ${styles.heading}`}>
              {L("Aktionsfolge", "Action sequence")}
            </legend>
            <ol className="grid gap-ods-8">
              {legacy.steps.map(({ action, parcel }, index) => (
                <li className="grid gap-ods-8 border-b pb-ods-8" key={action}>
                  <div className="flex flex-wrap items-center justify-between gap-ods-8">
                    <span>
                      {index + 1}. {workflowAction(action, L)}
                    </span>
                    <div className="flex flex-wrap gap-ods-4">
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
                        disabled={index === legacy.steps.length - 1}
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
                          updateSteps(
                            legacy.steps.filter(
                              (step) => step.action !== action,
                            ),
                          )
                        }
                      >
                        {L("Entfernen", "Remove")}
                      </Button>
                    </div>
                  </div>
                  {outputEnabled && (
                    <OutputStepFields
                      step={legacy.steps[index]!}
                      rules={outputRules.data ?? []}
                      L={L}
                      onChange={(value) =>
                        updateSteps(
                          legacy.steps.map((item, i) =>
                            i === index ? value : item,
                          ),
                        )
                      }
                    />
                  )}
                  {action === "prepare_shipment" && (
                    <ParcelSettings
                      parcel={parcel}
                      L={L}
                      onChange={(value) =>
                        updateSteps(
                          legacy.steps.map((step) =>
                            step.action === action
                              ? { ...step, parcel: value }
                              : step,
                          ),
                        )
                      }
                    />
                  )}
                </li>
              ))}
            </ol>
            {legacy.steps.length < erpWorkflowAction.options.length && (
              <label className="grid gap-ods-4">
                {L("Aktion hinzufügen", "Add action")}
                <select
                  className="input"
                  value=""
                  onChange={(event) => {
                    const action = event.currentTarget
                      .value as ErpWorkflowAction;
                    if (action) updateSteps([...legacy.steps, { action }]);
                  }}
                >
                  <option value="">
                    {L("Aktion auswählen", "Select action")}
                  </option>
                  {erpWorkflowAction.options
                    .filter((action) =>
                      availableWorkflowAction(action, outputEnabled),
                    )
                    .filter(
                      (action) =>
                        !legacy.steps.some((step) => step.action === action),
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
        )}
        {(invalid || mutation.error) && (
          <Alert kind="error">{invalid ?? mutation.error}</Alert>
        )}
        <div className="flex flex-wrap gap-ods-8">
          <Button
            type="submit"
            disabled={!dirty || mutation.pending || readOnlyGuided}
          >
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
              disabled={
                dirty || mutation.pending || readOnlyGuided || designErrors
              }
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
            <div className="grid gap-ods-8">
              <p>
                {L(
                  "Die Veröffentlichung aktiviert diese Version für neue Ausführungen.",
                  "Publishing activates this version for new runs.",
                )}
              </p>
              <div className="flex flex-wrap gap-ods-8">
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
        {!readOnlyGuided && (
          <section
            className="work-stack border-t pt-ods-12"
            aria-label={L("Simulation", "Simulation")}
          >
            <h3 className={styles.heading}>{L("Simulation", "Simulation")}</h3>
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
                setDeliveryId("");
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
            {documents.error && (
              <Alert kind="warning">
                {L(
                  "Die zugehörigen Lieferscheine konnten nicht geladen werden.",
                  "The related delivery notes could not be loaded.",
                )}{" "}
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={documents.refresh}
                >
                  {L("Erneut laden", "Reload")}
                </Button>
              </Alert>
            )}
            {deliveries.length > 0 && (
              <label className="grid gap-ods-4">
                {L(
                  "Lieferschein für die Simulation",
                  "Delivery note for simulation",
                )}
                <Select
                  value={deliveryId}
                  disabled={mutation.pending}
                  onChange={(event) => {
                    setDeliveryId(event.currentTarget.value);
                    setSimulation(undefined);
                  }}
                >
                  <option value="">
                    {L("Auftragskontext verwenden", "Use order context")}
                  </option>
                  {deliveries.map(({ id, reference }) => (
                    <option key={id} value={id}>
                      {reference}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <div className="flex flex-wrap gap-ods-8">
              {order && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={mutation.pending}
                  onClick={() => {
                    setOrder(undefined);
                    setDeliveryId("");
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
              <div className="work-stack" aria-live="polite">
                <p>
                  {simulation.matches
                    ? L("Die Bedingungen treffen zu.", "The conditions match.")
                    : L(
                        "Die Bedingungen treffen nicht zu.",
                        "The conditions do not match.",
                      )}
                </p>
                {guided && simulation.guided ? (
                  <GuidedTrace
                    config={guided}
                    selection={simulation.guided}
                    catalog={catalog.data ?? undefined}
                    L={L}
                    outcome={(nodeId) => {
                      const step = simulation.steps.find(
                        (entry) => entry.nodeId === nodeId,
                      );
                      if (!step) return null;
                      const prerequisite = simulation.steps.find(
                        ({ nodeId }) =>
                          nodeId && nodeId === step.plannedPrerequisiteNodeId,
                      );
                      return (
                        <div className="work-stack">
                          <p>
                            {workflowState(step.state, L)}{" "}
                            {workflowReason(step.errorCode, L)}
                          </p>
                          <OutputSimulation output={step.output} L={L} />
                          {prerequisite && (
                            <p>
                              <Badge tone="blue">
                                {L(
                                  "Im Ablauf vorgesehen",
                                  "Planned in this path",
                                )}
                              </Badge>{" "}
                              {L(
                                "Diese Voraussetzung soll ein früherer Schritt liefern:",
                                "An earlier step is planned to provide this prerequisite:",
                              )}{" "}
                              {workflowAction(prerequisite.action, L)}
                            </p>
                          )}
                        </div>
                      );
                    }}
                  />
                ) : (
                  <ol className="grid gap-ods-8">
                    {simulation.steps.map((step) => (
                      <li key={step.nodeId ?? step.action}>
                        {workflowAction(step.action, L)} ·{" "}
                        {workflowState(step.state, L)}{" "}
                        {workflowReason(step.errorCode, L)}
                        <OutputSimulation output={step.output} L={L} />
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}
          </section>
        )}
      </form>
      {transition.dialog}
    </>
  );
}

function WorkflowTemplatePicker({
  disabled,
  L,
  onChoose,
}: {
  disabled: boolean;
  L: Localize;
  onChoose: (template: (typeof workflowTemplates)[number]) => void;
}) {
  const [key, setKey] = useState("");
  const template = workflowTemplates.find(({ id }) => id === key);
  return (
    <fieldset
      className="work-stack"
      disabled={disabled}
      data-testid="workflow-template-picker"
    >
      <legend className={`mb-ods-8 ${styles.heading}`}>
        {L("Vorlagen", "Templates")}
      </legend>
      <label className="grid gap-ods-4">
        {L("Vorlage auswählen", "Select a template")}
        <Select
          value={key}
          onChange={(event) => setKey(event.currentTarget.value)}
        >
          <option value="">
            {L("Ohne Vorlage beginnen", "Start without a template")}
          </option>
          {workflowTemplates.map(({ id, title }) => (
            <option value={id} key={id}>
              {L(title[0], title[1])}
            </option>
          ))}
        </Select>
      </label>
      {template && (
        <p className="text-ods-body">
          {L(template.description[0], template.description[1])}
        </p>
      )}
      <div>
        <Button
          type="button"
          variant="secondary"
          disabled={!template}
          onClick={() => {
            if (template) onChoose(template);
          }}
        >
          {L("Vorlage als Entwurf übernehmen", "Use template for draft")}
        </Button>
      </div>
    </fieldset>
  );
}
