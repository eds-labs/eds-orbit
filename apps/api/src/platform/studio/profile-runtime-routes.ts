import { z } from "zod";
import type { FastifyRequest } from "fastify";
import type { RouteContext } from "../http/routes.ts";
import { DomainError } from "../shared.ts";
import { scopeFor } from "../tenancy/auth.ts";
import { userScoped } from "../tenancy/scope.ts";
import { contract, projectIdInput, requireBusinessProject } from "./http.ts";
import { readStudioProfileRuntimeCandidates } from "./profile-store.ts";
import {
  readStudioProfileSelection,
  studioProfileChoices,
  writeStudioProfileSelection,
} from "./profile-runtime.ts";

export function registerStudioProfileRuntimeRoutes({
  app,
  auth,
  config,
}: RouteContext) {
  // Register guarded paths even with a disabled installation for the access matrix.
  const path = "/api/projects/:projectId/studio/profiles/selection";
  const shape = z.object({
    allowed: z.boolean(),
    choices: z.array(z.object({ id: z.uuid(), name: z.string() })),
    selected: z.uuid().nullable(),
  });
  const input = z.strictObject({ profileId: z.uuid().nullable() });
  function selection(req: FastifyRequest, write = false) {
    if (config.ORBIT_STUDIO_PROFILES !== "true")
      throw new DomainError("NOT_FOUND", 404);
    const { projectId } = req.params as { projectId: string };
    return scopeFor(auth, req, projectIdInput.parse(projectId)).then((scope) =>
      userScoped(scope, async (tx) => {
        await requireBusinessProject(tx, scope);
        const requested = write ? input.parse(req.body).profileId : undefined;
        const candidates = await readStudioProfileRuntimeCandidates(tx, scope);
        const state = await studioProfileChoices(tx, candidates, scope);
        const selected =
          requested === undefined
            ? await readStudioProfileSelection(tx, scope)
            : requested;
        const eligible =
          !selected || state.choices.some(({ id }) => id === selected);
        if (requested !== undefined) {
          if (!eligible)
            throw new DomainError("STUDIO_PROFILE_NOT_SELECTABLE", 403);
          await writeStudioProfileSelection(tx, scope, requested);
        }
        return { ...state, selected: eligible ? selected : null };
      }),
    );
  }
  app.get(path, contract(shape), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return selection(req);
  });
  app.put(path, contract(shape, input), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return selection(req, true);
  });
}
