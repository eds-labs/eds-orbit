import { ArrowDown } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Badge } from "@/components/ui/primitives";
import type { ErpWorkflowSimulationView } from "../../../../../../packages/schemas/src/erp-workflow";
import {
  localizedField,
  conditionOptions,
  conditionText,
  type GuidedConfig,
  type GuidedNode,
  type WorkflowCatalog,
} from "./designer-model";
import styles from "./designer.module.css";
import { ManualHandoff, StartMarker } from "./designer-fields";
import { workflowAction, workflowReason, type Localize } from "./text";

type Selection = NonNullable<ErpWorkflowSimulationView["guided"]>;
type Decision = Selection["decisions"][number];

type Trace = {
  selection: Selection;
  visited: Set<string>;
  decisions: Map<string, Decision>;
  outcome: (nodeId: string) => ReactNode;
};

export function GuidedTrace({
  config,
  selection,
  outcome,
  catalog,
  L,
}: {
  config: GuidedConfig;
  selection?: Selection;
  outcome?: (nodeId: string) => ReactNode;
  catalog?: WorkflowCatalog;
  L: Localize;
}) {
  const id = useId();
  const trace = selection && {
    selection,
    visited: new Set(selection.nodeIds),
    decisions: new Map(
      selection.decisions.map((decision) => [decision.nodeId, decision]),
    ),
    outcome: outcome ?? (() => null),
  };
  return (
    <section
      className="work-stack min-w-0"
      aria-labelledby={id}
      data-testid="workflow-run-path"
    >
      <h3 id={id} className={styles.heading}>
        {selection
          ? L("Ausgewerteter Ablauf", "Evaluated workflow path")
          : L("Visueller Ablauf", "Visual workflow")}
      </h3>
      <StartMarker config={config} L={L} />
      <TraceSequence
        nodes={config.nodes}
        trace={trace}
        inheritedSkipped={false}
        catalog={catalog}
        L={L}
      />
      {config.handoff && (
        <div className={styles.marker}>
          <ManualHandoff handoff={config.handoff} L={L} />
        </div>
      )}
    </section>
  );
}

function TraceSequence({
  nodes,
  trace,
  inheritedSkipped,
  catalog,
  L,
}: {
  nodes: GuidedNode[];
  trace?: Trace;
  inheritedSkipped: boolean;
  catalog?: WorkflowCatalog;
  L: Localize;
}) {
  if (!nodes.length) return null;
  return (
    <ol className={styles.sequence}>
      {nodes.map((node) => {
        const branch = node.kind === "branch";
        const decision = trace?.decisions.get(node.id);
        const visited = !!decision || trace?.visited.has(node.id);
        const blocked =
          trace?.selection.blockedNodeId === node.id ||
          decision?.branch === "unknown";
        return (
          <li
            key={node.id}
            className="work-stack min-w-0"
            data-testid={`workflow-trace-node-${node.id}`}
          >
            <div className={`${styles.node} work-stack`}>
              <div className="flex flex-wrap items-center gap-ods-8">
                <strong className="wrap-anywhere">
                  {branch
                    ? conditionText(node.condition, L, catalog)
                    : workflowAction(node.step.action, L)}
                </strong>
                {blocked ? (
                  <Badge tone="danger">{L("Blockiert", "Blocked")}</Badge>
                ) : (
                  trace && (
                    <Badge tone={visited ? "blue" : "neutral"}>
                      {visited
                        ? trace.selection.blockedNodeId && !branch
                          ? L("Nicht ausgeführt", "Not executed")
                          : L("Gewählter Pfad", "Selected path")
                        : inheritedSkipped
                          ? L("Übersprungen", "Skipped")
                          : L("Nicht erreicht", "Not reached")}
                    </Badge>
                  )
                )}
              </div>
              {decision && (
                <p className="wrap-anywhere text-ods-label">
                  {describeDecision(decision, L, catalog)}
                </p>
              )}
              {blocked && (
                <p>{workflowReason("ERP_WORKFLOW_BRANCH_FACT_REQUIRED", L)}</p>
              )}
              {!branch && visited && trace?.outcome(node.id)}
            </div>
            {branch && (
              <>
                <div className={styles.laneGroup}>
                  {(["yes", "no"] as const).map((branch) => {
                    const selected = decision?.branch === branch;
                    const skipped =
                      inheritedSkipped ||
                      (!!decision &&
                        decision.branch !== "unknown" &&
                        !selected);
                    const label =
                      branch === "yes" ? L("Ja", "Yes") : L("Nein", "No");
                    return (
                      <section
                        key={branch}
                        className={`${styles.lane} work-stack`}
                        aria-label={`${label} · ${conditionText(node.condition, L, catalog)}`}
                      >
                        <div className="flex flex-wrap items-center gap-ods-8">
                          <strong className="text-ods-label">{label}</strong>
                          {selected && (
                            <Badge tone="blue">
                              {L("Gewählt", "Selected")}
                            </Badge>
                          )}
                          {skipped && (
                            <Badge>{L("Übersprungen", "Skipped")}</Badge>
                          )}
                        </div>
                        {node[branch].length ? (
                          <TraceSequence
                            nodes={node[branch]}
                            trace={trace}
                            inheritedSkipped={skipped}
                            catalog={catalog}
                            L={L}
                          />
                        ) : (
                          <p className="text-ods-label">
                            {L(
                              "Keine eigenen Schritte",
                              "No branch-specific steps",
                            )}
                          </p>
                        )}
                      </section>
                    );
                  })}
                </div>
                <p className={`${styles.connector} text-ods-label`}>
                  <ArrowDown aria-hidden="true" />
                  {L("Gemeinsame Fortsetzung", "Shared continuation")}
                </p>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function describeDecision(
  decision: Decision,
  L: Localize,
  catalog?: WorkflowCatalog,
) {
  const field = localizedField(decision.field, L);
  const observed =
    conditionOptions(decision.field, L, catalog).find(
      ({ id }) => id === decision.value,
    )?.label ??
    (decision.value ? L("Wert vorhanden", "Value available") : null);
  return `${field} · ${observed ?? L("Kein Wert vorhanden", "No value available")}`;
}
