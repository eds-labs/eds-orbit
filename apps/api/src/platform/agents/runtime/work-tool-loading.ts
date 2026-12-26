import { z } from "zod";
import { DomainError } from "../../shared.ts";
import { responsesTool, type OrbitTool } from "../tools/registry.ts";

export const LOAD_WORK_TOOLS = "agent_load_tools";
const MIN_SCHEMA_BYTES = 16_384;
const MIN_SAVINGS_BYTES = 4_096;
const MAX_TOOLS_PER_LOAD = 8;
const loadInput = z.strictObject({
  names: z.array(z.string().max(64)).min(1).max(MAX_TOOLS_PER_LOAD),
});
const schemaBytes = (tools: unknown[]) =>
  Buffer.byteLength(JSON.stringify(tools));

type Definition = ReturnType<typeof responsesTool>;

export function prepareWorkToolLoading(
  tools: readonly OrbitTool[],
  definitions: Definition[],
  options: { maxModelCalls: number; eagerToolNames?: readonly string[] },
) {
  if (
    options.maxModelCalls < 4 ||
    schemaBytes(definitions) < MIN_SCHEMA_BYTES ||
    tools.some((tool) => tool.name === LOAD_WORK_TOOLS)
  )
    return null;
  const staticTools: Definition[] = [];
  const deferred = new Map<
    string,
    { tool: OrbitTool; definition: Definition }
  >();
  for (const [index, tool] of tools.entries()) {
    const definition = definitions[index]!;
    if (
      tool.deferLoading &&
      tool.risk !== "R0_read" &&
      !options.eagerToolNames?.includes(tool.name)
    )
      deferred.set(tool.name, { tool, definition });
    else staticTools.push(definition);
  }
  if (deferred.size === 0) return null;
  const discovery = {
    type: "function" as const,
    name: LOAD_WORK_TOOLS,
    strict: true as const,
    description: `Load these optional tool schemas when needed. Name up to ${MAX_TOOLS_PER_LOAD} tools together, then use them after loading: ${[...deferred.keys()].join(", ")}.`,
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["names"],
      properties: {
        names: {
          type: "array",
          items: { type: "string", enum: [...deferred.keys()] },
        },
      },
    },
  };
  staticTools.push(discovery);
  if (schemaBytes(definitions) - schemaBytes(staticTools) < MIN_SAVINGS_BYTES)
    return null;
  const loaded = new Map<string, Definition>();
  return {
    staticTools,
    loadedTools: () => [...loaded.values()],
    async load(raw: unknown, authorize: (tool: OrbitTool) => Promise<void>) {
      const { names } = loadInput.parse(raw);
      for (const name of new Set(names)) {
        const found = deferred.get(name);
        if (!found) throw new DomainError("AGENT_TOOL_NOT_ALLOWED", 403);
        await authorize(found.tool);
      }
      for (const name of new Set(names))
        loaded.set(name, deferred.get(name)!.definition);
      return { loadedTools: [...new Set(names)] };
    },
  };
}
