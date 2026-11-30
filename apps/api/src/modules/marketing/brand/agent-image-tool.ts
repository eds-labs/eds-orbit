import { z } from "zod";
import {
  modelParameters,
  serviceArgs,
} from "../../../platform/tasks/operation-tools.ts";
import { defineTool } from "../../../platform/agents/tools/registry.ts";
import { agentExecutionRequester } from "../../../platform/agents/agent-execution.ts";
import { assertModuleEnabled } from "../../../platform/modules/enforcement.ts";
import { userScoped } from "../../../platform/tenancy/scope.ts";
import {
  authorize,
  PROJECT_WRITE,
} from "../../../platform/tenancy/permissions.ts";
import { data, DomainError, hash } from "../../../shared.ts";
import { imageRequestBrief } from "./image-generation.ts";
import { proposeImageRequest } from "./image-requests.ts";

/** One exact image approval, never a provider call or an inferred rights consent. */
export const agentImageTool = defineTool({
  name: "marketing_image_propose",
  namespace: "marketing",
  feature: "mcp_tasks",
  description:
    "Prepare one brand-aware image generation request for human approval of the exact prompt, model and cost. No image is generated now. The approved image is stored in Marketing; a person must review its rights/label and import it into Content before it can be an article hero. Image cost is approved separately from the text run budget.",
  parameters: modelParameters(imageRequestBrief),
  risk: "P_proposal",
  permission: PROJECT_WRITE,
  exposure: { assistant: false, mcp: false, agent: true },
  deferLoading: true,
  catalog: {
    title: {
      en: "Image generation proposal",
      de: "Bildgenerierung vorschlagen",
    },
    summary: {
      en: "Prepares an exact prompt and cost for human approval.",
      de: "Legt Bildprompt und Kosten zur menschlichen Freigabe vor.",
    },
  },
  outputSchema: z.strictObject({
    actionRequestId: z.uuid(),
    status: z.literal("pending_approval"),
  }),
  async execute(ctx, raw) {
    const args = imageRequestBrief.parse(serviceArgs(imageRequestBrief, raw));
    const requester = agentExecutionRequester();
    if (!requester) throw new DomainError("AGENT_PRINCIPAL_FORBIDDEN", 403);
    const output = await userScoped(ctx.scope, async (tx) => {
      await assertModuleEnabled(tx, ctx.scope, "marketing");
      authorize(ctx.scope, PROJECT_WRITE);
      // Repeated calls in the same work order reuse this exact pending request.
      const pending = await tx.entity.findMany({
        where: {
          projectId: ctx.scope.projectId,
          kind: "action_requests",
          AND: [
            { data: { path: ["actionType"], equals: "image.generate" } },
            {
              data: {
                path: ["requestedBy", "workOrderId"],
                equals: requester.workOrderId,
              },
            },
            { data: { path: ["status"], equals: "pending" } },
          ],
        },
      });
      const match = pending.find((r) => {
        const d = data(r);
        if (
          d.status !== "pending" ||
          Date.parse(d.expiresAt) <= Date.now() ||
          d.requestedBy?.workOrderId !== requester.workOrderId
        )
          return false;
        const {
          model: _m,
          maxCostMicros: _c,
          budgetRunKey: _b,
          ...brief
        } = d.payload;
        return hash(brief) === hash(args);
      });
      const row =
        match ?? (await proposeImageRequest(tx, ctx.scope, args, requester));
      return { actionRequestId: row.id, status: "pending_approval" as const };
    });
    return { output, cards: [] };
  },
});
