import { FieldLabel, Input, Select } from "@/components/ui/primitives";
import { collectionPath } from "@/lib/api";
import type {
  ErpWorkflowAction,
  ErpWorkflowStepConfig,
} from "../../../../../../packages/schemas/src/erp-workflow";
import type { Localize } from "./text";

export const documentOutputPath = (projectId: string) =>
  collectionPath(projectId, "erp/document-output");

export type RuleChoice = {
  id: string;
  name: string;
  action: string;
  active: boolean;
};

export function availableWorkflowAction(
  action: ErpWorkflowAction,
  outputEnabled: boolean,
) {
  return (
    outputEnabled ||
    ![
      "print_confirmation",
      "print_pick_list",
      "print_invoice",
      "email_confirmation",
      "email_delivery",
    ].includes(action)
  );
}

export function OutputStepFields({
  step,
  rules,
  onChange,
  L,
}: {
  step: ErpWorkflowStepConfig;
  rules: RuleChoice[];
  onChange: (step: ErpWorkflowStepConfig) => void;
  L: Localize;
}) {
  if (step.action.startsWith("print_")) {
    const canUseLegacy =
      step.action === "print_delivery" || step.action === "print_label";
    return (
      <div className="work-stack">
        {canUseLegacy && (
          <FieldLabel className="flex items-center gap-ods-8">
            <input
              type="checkbox"
              checked={!!step.print}
              onChange={(event) =>
                onChange({
                  ...step,
                  print: event.currentTarget.checked ? { site: "" } : undefined,
                })
              }
            />
            {L("Druckwarteschlange verwenden", "Use the print queue")}
          </FieldLabel>
        )}
        {(!canUseLegacy || step.print) && (
          <div className="flex flex-wrap gap-ods-8">
            <FieldLabel className="grid gap-ods-4">
              {L("Standort", "Site")}
              <Input
                value={step.print?.site ?? ""}
                maxLength={100}
                onChange={(event) =>
                  onChange({
                    ...step,
                    print: { ...step.print, site: event.currentTarget.value },
                  })
                }
              />
            </FieldLabel>
            <FieldLabel className="grid gap-ods-4">
              {L("Arbeitsplatz (optional)", "Workstation (optional)")}
              <Input
                value={step.print?.workplace ?? ""}
                maxLength={100}
                onChange={(event) =>
                  onChange({
                    ...step,
                    print: {
                      site: step.print?.site ?? "",
                      workplace: event.currentTarget.value || undefined,
                    },
                  })
                }
              />
            </FieldLabel>
          </div>
        )}
      </div>
    );
  }
  if (step.action !== "issue_invoice" && !step.action.startsWith("email_"))
    return null;
  const choices = rules.filter(({ action }) => action === step.action);
  const usesManualApproval =
    step.action === "issue_invoice" || step.action === "email_invoice";
  return (
    <FieldLabel className="grid gap-ods-4">
      {L("Finance-Regel", "Finance rule")}
      <Select
        value={step.outputRuleId ?? ""}
        onChange={(event) =>
          onChange({
            ...step,
            outputRuleId: event.currentTarget.value || undefined,
          })
        }
      >
        <option value="">
          {usesManualApproval
            ? L("Bestätigung im Workflow", "Workflow confirmation")
            : L("Regel auswählen", "Select a rule")}
        </option>
        {step.outputRuleId &&
          !choices.some(({ id }) => id === step.outputRuleId) && (
            <option value={step.outputRuleId}>
              {L(
                "Gespeicherte Regel nicht verfügbar",
                "Saved rule unavailable",
              )}
            </option>
          )}
        {choices.map(({ id, name, active }) => (
          <option key={id} value={id}>
            {name}
            {active ? "" : L(" (inaktiv)", " (inactive)")}
          </option>
        ))}
      </Select>
    </FieldLabel>
  );
}

export function OutputSimulation({
  output,
  L,
}: {
  output?: Record<string, unknown>;
  L: Localize;
}) {
  if (!output) return null;
  const documents = Array.isArray(output.plannedDocuments)
    ? output.plannedDocuments
    : [];
  const labels = [
    [L("Finance-Regel", "Finance rule"), output.ruleName],
    [L("Aussteller", "Issuer"), output.issuer],
    [
      L("Sprache", "Language"),
      output.language === "document"
        ? L("Belegsprache", "Document language")
        : output.language,
    ],
    [L("Vorlage", "Template"), output.templateVersion],
    [
      L("Anhänge", "Attachments"),
      output.attachment === "pdf_and_xrechnung"
        ? "PDF + XRechnung"
        : output.attachment === "pdf"
          ? "PDF"
          : undefined,
    ],
  ];
  return (
    <div className="grid gap-ods-4">
      {documents.flatMap((item, index) => {
        if (!item || typeof item !== "object") return [];
        const { reference, printer, copies, paper } = item as Record<
          string,
          unknown
        >;
        if (typeof reference !== "string" || typeof printer !== "string")
          return [];
        return [
          <p key={`${reference}-${index}`}>
            {reference} · {printer}
            {typeof paper === "string" && <> · {paper.toUpperCase()}</>}
            {typeof copies === "number" && (
              <>
                {" "}
                · {L("Kopien", "Copies")} {copies}
              </>
            )}
          </p>,
        ];
      })}
      {labels.flatMap(([label, value]) =>
        typeof value === "string"
          ? [
              <p key={String(label)}>
                {String(label)} · {value}
              </p>,
            ]
          : [],
      )}
    </div>
  );
}
