import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  walkStudioNodes,
  type StudioLayout,
  type StudioView,
} from "../../../../../packages/studio/src/layout.ts";
import { studioProfilePolicySchema } from "../../../../../packages/studio/src/profile.ts";
import type { RouteContext } from "../http/routes.ts";
import { DomainError } from "../shared.ts";
import { studioDesignerEntitled, type studioPermissions } from "./access.ts";
import { contract, expectedInput, jsonObject } from "./http.ts";
import {
  type StudioPersonalFormBase,
  type StudioPersonalFormState,
  personalFormStatus,
  resolveStudioPersonalForm,
  studioPersonalBaseReference,
  studioPersonalBaseToken,
  updateStudioPersonalForm,
} from "./profile-personal.ts";

const personalPath = "/api/projects/:projectId/studio/views/:viewKey/personal";
const personalWrite = expectedInput.extend({
  baseToken: studioPersonalBaseToken,
});
const result = z.strictObject({
  detail: jsonObject,
  status: personalFormStatus,
  revision: z.int().nonnegative(),
  hasSaved: z.boolean(),
  base: studioPersonalBaseReference,
  baseToken: studioPersonalBaseToken,
  baseNodeIds: z.array(z.string()),
  policy: studioProfilePolicySchema.pick({
    personalForm: true,
    fieldOrder: true,
    optionalVisibility: true,
    tabOrder: true,
    customGroups: true,
    lockedNodeIds: true,
  }),
});

type Permissions = ReturnType<typeof studioPermissions>;
type InView = <T>(
  req: FastifyRequest,
  run: (
    tx: DbTx,
    scope: Scope,
    view: StudioView,
    permissions: Permissions,
  ) => Promise<T>,
) => Promise<T>;

export function registerStudioPersonalFormRoutes(
  app: RouteContext["app"],
  enabled: boolean,
  inView: InView,
  resolveBase: (
    tx: DbTx,
    scope: Scope,
    view: StudioView,
  ) => Promise<StudioPersonalFormBase>,
  editorDetail: (
    view: StudioView,
    permissions: Permissions,
    layout: StudioLayout,
  ) => object,
) {
  const handle =
    (method: "read" | "save" | "reset") =>
    (req: FastifyRequest, reply: FastifyReply) => {
      reply.header("Cache-Control", "private, no-store");
      if (!enabled) throw new DomainError("NOT_FOUND", 404);
      return inView(req, async (tx, scope, view, permissions) => {
        if (!permissions.view) throw new DomainError("FORBIDDEN", 403);
        const base = await resolveBase(tx, scope, view);
        const edit =
          base.policy.personalForm &&
          (await studioDesignerEntitled(scope.workspaceId));
        if (method === "save" && !edit) throw new DomainError("FORBIDDEN", 403);
        let state: StudioPersonalFormState;
        if (method === "read") {
          state = await resolveStudioPersonalForm(tx, scope, view, base);
        } else {
          const input = (
            method === "save"
              ? personalWrite.extend({ layout: jsonObject })
              : personalWrite
          ).parse(req.body);
          state = await updateStudioPersonalForm(tx, scope, view, base, input);
        }
        const { layout, ...metadata } = state;
        return {
          ...metadata,
          policy: base.policy,
          baseNodeIds: Array.from(
            walkStudioNodes(base.layout.nodes),
            ({ node }) => node.id,
          ),
          detail: editorDetail(
            view,
            { view: true, edit, publish: false, restore: false, admin: false },
            layout,
          ),
        };
      });
    };

  app.get(personalPath, contract(result), handle("read"));
  app.put(
    personalPath,
    contract(result, personalWrite.extend({ layout: jsonObject })),
    handle("save"),
  );
  app.post(
    `${personalPath}/reset`,
    contract(result, personalWrite),
    handle("reset"),
  );
}
