import { Badge, FieldLabel, Select } from "@/components/ui/primitives";
import type {
  ErpWorkflowAction,
  ErpWorkflowDiagnostic,
} from "../../../../../../packages/schemas/src/erp-workflow";
import { orderReviewSourceName } from "../order-review-text";
import {
  branchFields,
  conditionOptions,
  handoffText,
  localizedField,
  type BranchCondition,
  type BranchNode,
  type GuidedConfig,
  type WorkflowCatalog,
} from "./designer-model";
import styles from "./designer.module.css";
import {
  workflowAction,
  workflowReason,
  workflowTrigger,
  type Localize,
} from "./text";

export function StartMarker({
  config,
  L,
}: {
  config: GuidedConfig;
  L: Localize;
}) {
  const { sourceKind, sourceId, shopId, marketplaceId, ready } =
    config.conditions;
  const conditions = [
    sourceKind && orderReviewSourceName(sourceKind, L),
    sourceId && L("Ausgewählte Auftragsquelle", "Selected order source"),
    shopId && L("Ausgewählter Shop", "Selected shop"),
    marketplaceId && L("Ausgewählter Marktplatz", "Selected marketplace"),
    ready === undefined
      ? undefined
      : ready
        ? L("Versandbereit", "Ready to ship")
        : L("Nicht versandbereit", "Not ready to ship"),
  ].filter(Boolean);
  return (
    <div className={`${styles.marker} work-stack`}>
      <div className="flex flex-wrap items-center gap-ods-8">
        <Badge tone="blue">{L("Start", "Start")}</Badge>
        <span>{workflowTrigger(config.trigger, L)}</span>
      </div>
      {conditions.length > 0 && (
        <p className="text-ods-label">{conditions.join(" · ")}</p>
      )}
    </div>
  );
}

export function ManualHandoff({
  handoff,
  L,
}: {
  handoff: NonNullable<GuidedConfig["handoff"]>;
  L: Localize;
}) {
  return (
    <div className="work-stack">
      <span>
        <Badge tone="warning">{L("Manuelle Übergabe", "Manual handoff")}</Badge>
      </span>
      <p>{handoffText(handoff, L)}</p>
    </div>
  );
}

const actionHints: Partial<
  Record<ErpWorkflowAction, readonly [string, string]>
> = {
  book_delivery: [
    "Automatische Buchung erfordert eine bestätigte Kommissionierung und die ausdrückliche Freigabe in diesem Entwurf.",
    "Automatic booking requires confirmed picking and explicit authorization in this draft.",
  ],
  print_delivery: [
    "Der Lieferschein wird im Workflow zum manuellen Druck vorgelegt.",
    "The workflow presents the delivery note for manual printing.",
  ],
  print_label: [
    "Das gespeicherte Etikett wird zum manuellen Druck vorgelegt.",
    "The saved label is presented for manual printing.",
  ],
  issue_invoice: [
    "Zur Ausstellung sind bestätigte Versandübergabe und die Freigabe von Finance erforderlich.",
    "Issuing requires confirmed dispatch and Finance approval.",
  ],
  email_invoice: [
    "Der E-Mail-Versand erfordert eine Freigabe von Finance.",
    "Sending email requires Finance approval.",
  ],
  push_tracking: [
    "Tracking-Übermittlung erfordert eine aktive Connect-Anbindung.",
    "Sending tracking requires an active Connect integration.",
  ],
};

export function ActionHint({
  action,
  managedPrint,
  L,
}: {
  action: ErpWorkflowAction;
  managedPrint?: boolean;
  L: Localize;
}) {
  const hint = managedPrint
    ? ([
        "Der Workflow wartet auf eine bestätigte Übernahme oder einen bestätigten Ausdruck.",
        "The workflow waits for confirmed queue acceptance or confirmed print.",
      ] as const)
    : actionHints[action];
  return hint ? <p className="text-ods-label">{L(hint[0], hint[1])}</p> : null;
}

export function BranchSettings({
  node,
  onChange,
  catalog,
  L,
  issueId,
}: {
  node: BranchNode;
  onChange: (node: BranchNode) => void;
  catalog?: WorkflowCatalog;
  L: Localize;
  issueId?: string;
}) {
  const { condition } = node;
  const options = conditionOptions(condition.field, L, catalog);
  const unavailable =
    condition.value && !options.some(({ id }) => id === condition.value);
  const labels = Object.keys(branchFields) as (keyof typeof branchFields)[];
  return (
    <div className="flex min-w-0 flex-wrap gap-ods-8">
      <FieldLabel className="grid min-w-0 flex-1 gap-ods-4">
        {L("Merkmal", "Field")}
        <Select
          className="w-full"
          value={condition.field}
          onChange={(event) =>
            onChange({
              ...node,
              condition: newConditionField(
                event.currentTarget.value,
                condition.operator,
              ),
            })
          }
        >
          {labels.map((field) => (
            <option key={field} value={field}>
              {localizedField(field, L)}
            </option>
          ))}
        </Select>
      </FieldLabel>
      <FieldLabel className="grid min-w-0 flex-1 gap-ods-4">
        {L("Vergleich", "Comparison")}
        <Select
          className="w-full"
          value={condition.operator}
          onChange={(event) =>
            onChange({
              ...node,
              condition: {
                ...condition,
                operator: event.currentTarget.value === "is" ? "is" : "is_not",
              },
            })
          }
        >
          <option value="is">{L("ist", "is")}</option>
          <option value="is_not">{L("ist nicht", "is not")}</option>
        </Select>
      </FieldLabel>
      <FieldLabel className="grid w-full min-w-0 gap-ods-4">
        {localizedField(condition.field, L)}
        <Select
          className="max-w-full"
          value={condition.value}
          required
          aria-describedby={issueId}
          aria-invalid={!condition.value || undefined}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (condition.field === "salesChannel") {
              if (
                value === "orbit" ||
                value === "shop" ||
                value === "marketplace" ||
                value === "import"
              ) {
                onChange({ ...node, condition: { ...condition, value } });
              }
            } else {
              onChange({ ...node, condition: { ...condition, value } });
            }
          }}
        >
          <option value="">
            {options.length
              ? L("Wert auswählen", "Select a value")
              : L(
                  "Keine Werte im Projekt verfügbar",
                  "No values available in this project",
                )}
          </option>
          {unavailable && (
            <option value={condition.value}>
              {L("Gespeicherter Wert", "Saved value")} · {condition.value}
            </option>
          )}
          {options.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </Select>
      </FieldLabel>
    </div>
  );
}

function newConditionField(
  field: string,
  operator: BranchCondition["operator"],
): BranchCondition {
  if (field === "salesChannel") return { field, operator, value: "orbit" };
  return {
    field: field === "paymentMethod" ? field : "shippingMethod",
    operator,
    value: "",
  };
}

export function DiagnosticMessage({
  diagnostic,
  L,
}: {
  diagnostic: ErpWorkflowDiagnostic;
  L: Localize;
}) {
  return (
    <p className="flex flex-wrap items-center gap-ods-8 text-ods-label">
      <Badge tone={diagnostic.severity === "error" ? "danger" : "warning"}>
        {diagnostic.severity === "error"
          ? L("Fehler", "Error")
          : L("Voraussetzung", "Prerequisite")}
      </Badge>
      <span>
        {workflowReason(diagnostic.code, L)}
        {diagnostic.predecessor
          ? ` ${workflowAction(diagnostic.predecessor, L)}`
          : ""}
      </span>
    </p>
  );
}
