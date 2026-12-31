import { scoped, type DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { agentDelivery, type AgentDelivery } from "../../../../../../packages/schemas/src/agent-delivery.ts";
import type { StructuredRunDiagnostic } from "../structured-run.ts";

type ProjectScope = Pick<Scope, "workspaceId" | "projectId">;
type Step = {
  index: number;
  tool: string;
  risk: string;
  outcome: string;
  code?: string;
  rawOutputBytes?: number;
  outputBytes?: number;
};

const MAX_MODEL_DIAGNOSTICS = 16;
const MAX_STEPS = 64;
function resultObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function readWorkOrderDelivery(value: unknown) {
  const result = resultObject(value);
  return agentDelivery.safeParse(result.delivery).data;
}

export function workOrderDiagnosticsResult(value: unknown) {
  const { modelDiagnostics } = resultObject(value);
  return Array.isArray(modelDiagnostics)
    ? {
        modelDiagnostics: modelDiagnostics.slice(
          0,
          MAX_MODEL_DIAGNOSTICS,
        ) as StructuredRunDiagnostic[],
      }
    : {};
}

export function publicWorkOrderResult(value: unknown) {
  if (value == null) return null;
  const { modelDiagnostics: _internal, ...result } = resultObject(value);
  return result;
}

export async function workOrderProgressView(
  tx: DbTx,
  scope: ProjectScope,
  row: { id: string; result: unknown },
) {
  // Child model calls billed to the same order share this reservation prefix.
  const totals = await tx.budgetReservation.groupBy({
    by: ["state"],
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      key: { startsWith: `${scope.projectId}:agent-work-order:${row.id}:` },
      state: { in: ["reserved", "in_flight", "settled", "unknown"] },
    },
    _sum: { amountMicros: true, settledMicros: true },
  });
  const spend = { settledMicros: 0, reservedMicros: 0, unknownMicros: 0 };
  for (const { state, _sum } of totals) {
    if (state === "settled")
      spend.settledMicros = Number(_sum.settledMicros ?? 0n);
    else if (state === "unknown")
      spend.unknownMicros = Number(_sum.amountMicros ?? 0n);
    else spend.reservedMicros += Number(_sum.amountMicros ?? 0n);
  }
  return {
    calls: workOrderDiagnosticsResult(row.result).modelDiagnostics ?? [],
    spend,
  };
}

/** A best-effort projection of an active lease. Its failure cannot change the run outcome. */
export function makeWorkOrderProgress(
  scope: ProjectScope,
  id: string,
  startedAt: Date | null,
) {
  async function write(
    project: (row: { steps: unknown; result: unknown }) => {
      steps?: object[];
      result?: object;
    },
  ) {
    if (!startedAt) return;
    try {
      await scoped(scope.workspaceId, scope.projectId, async (tx) => {
        const where = {
          id,
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          target: "agent",
          status: "running",
          startedAt,
        };
        const row = await tx.agentWorkOrder.findFirst({
          where,
          select: { result: true, steps: true },
        });
        if (row)
          await tx.agentWorkOrder.updateMany({ where, data: project(row) });
      });
    } catch (error) {
      console.warn(
        "Orbit work-order progress write failed",
        error instanceof Error ? error.name : "unknown",
      );
    }
  }

  return {
    step(step: Step) {
      return write((row) => {
        const steps = Array.isArray(row.steps) ? (row.steps as Step[]) : [];
        return {
          steps: [
            ...steps.filter((item) => item.index !== step.index),
            step,
          ].slice(-MAX_STEPS),
        };
      });
    },
    delivery(value: AgentDelivery) {
      return write((row) => ({ result: { ...resultObject(row.result), delivery: value } }));
    },
    diagnostic(diagnostic: StructuredRunDiagnostic) {
      return write((row) => {
        const previous =
          workOrderDiagnosticsResult(row.result).modelDiagnostics ?? [];
        const calls = [
          ...previous.filter((call) => call.attempt !== diagnostic.attempt),
          diagnostic,
        ].sort((a, b) => a.attempt - b.attempt);
        return {
          result: {
            ...resultObject(row.result),
            modelDiagnostics: calls.slice(-MAX_MODEL_DIAGNOSTICS),
          },
        };
      });
    },
  };
}
