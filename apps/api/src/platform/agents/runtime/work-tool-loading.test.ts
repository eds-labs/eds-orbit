import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AGENTS_RUN } from "../../tenancy/permissions.ts";
import { responsesTool, type OrbitTool } from "../tools/registry.ts";
import {
  LOAD_WORK_TOOLS,
  prepareWorkToolLoading,
} from "./work-tool-loading.ts";

function tool(name: string, risk: OrbitTool["risk"], padding = 0): OrbitTool {
  return {
    name,
    risk,
    deferLoading: true,
    namespace: "work",
    permission: AGENTS_RUN,
    description: `Fixture ${"schema detail. ".repeat(padding)}`,
    parameters: z.strictObject({}),
    execute: async () => ({ output: {}, cards: [] }),
  };
}

const tools = [
  tool("fixture_read", "R0_read"),
  tool("fixture_eager", "W0_internal", 20),
  ...Array.from({ length: 10 }, (_, index) =>
    tool(`fixture_write_${index}`, "W0_internal", 145),
  ),
];
const definitions = tools.map(responsesTool);

describe("configured agent schema loading", () => {
  it("keeps reads and required tools and loads explicitly named bounded batches for later requests", async () => {
    const loading = prepareWorkToolLoading(tools, definitions, {
      maxModelCalls: 8,
      eagerToolNames: ["fixture_eager"],
    });
    expect(loading?.staticTools.map((entry) => entry.name)).toEqual([
      "fixture_read",
      "fixture_eager",
      LOAD_WORK_TOOLS,
    ]);
    expect(loading?.loadedTools()).toEqual([]);
    const authorize = vi.fn(async (_tool: OrbitTool) => {});
    await expect(
      loading?.load(
        { names: ["fixture_write_3", "fixture_write_3", "fixture_write_4"] },
        authorize,
      ),
    ).resolves.toEqual({ loadedTools: ["fixture_write_3", "fixture_write_4"] });
    expect(loading?.loadedTools().map((entry) => entry.name)).toEqual([
      "fixture_write_3",
      "fixture_write_4",
    ]);
    expect(authorize).toHaveBeenCalledTimes(2);
    await expect(
      loading?.load({ names: ["other_project_tool"] }, authorize),
    ).rejects.toThrow("AGENT_TOOL_NOT_ALLOWED");
    await expect(
      loading?.load({ names: ["fixture_write_1"] }, async () => {
        throw new Error("FORBIDDEN");
      }),
    ).rejects.toThrow("FORBIDDEN");
    expect(loading?.loadedTools().map((entry) => entry.name)).toEqual([
      "fixture_write_3",
      "fixture_write_4",
    ]);
  });

  it("avoids the extra model round for small schemas or small loop budgets", () => {
    expect(
      prepareWorkToolLoading(tools, definitions, { maxModelCalls: 3 }),
    ).toBeNull();
    expect(
      prepareWorkToolLoading(tools.slice(0, 3), definitions.slice(0, 3), {
        maxModelCalls: 8,
      }),
    ).toBeNull();
  });
});
