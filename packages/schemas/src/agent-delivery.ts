import { z } from "zod";

export const agentArtifact = z.strictObject({
  kind: z.string().regex(/^[a-z_]{1,40}$/),
  id: z.uuid(),
  version: z.int().positive(),
  locale: z.string().max(32).optional(),
});

export const agentDelivery = z.strictObject({
  version: z.literal(1),
  state: z.enum(["completed", "partial", "blocked", "needs_human", "nothing_to_do"]),
  reason: z.string().regex(/^[A-Z_]{1,80}$/).optional(),
  artifacts: z.array(agentArtifact).max(10),
});

export type AgentArtifact = z.infer<typeof agentArtifact>;
export type AgentDelivery = z.infer<typeof agentDelivery>;
