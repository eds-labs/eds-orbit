import { z } from "zod";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";

export const legacyHomeWidgets = z
  .array(
    z.strictObject({
      id: z
        .string()
        .max(80)
        .regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_-]*$/),
      size: z.enum(["compact", "wide"]),
    }),
  )
  .max(100)
  .nullable();

export function dashboardPreferenceKey(scope: Scope, dashboardId: string) {
  return {
    projectId: scope.projectId,
    userId: scope.userId,
    listId: `studio.dashboard:${dashboardId}`,
  };
}
