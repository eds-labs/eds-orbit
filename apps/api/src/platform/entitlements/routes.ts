import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { Auth } from "../tenancy/auth.ts";
import { workspaceOwnerFor } from "../administration/authz.ts";
import { entitlementsFor } from "./entitlements.ts";
import { installLicenseEvidence, revokeLicenseEvidence } from "./management.ts";

/** Existing administration/session/origin gates apply; system admins are not implicit owners. */
export function registerEntitlementRoutes(app: FastifyInstance, auth: Auth) {
  const base = "/api/organizations/:workspaceId/license";
  app.get(base, async (req) => {
    const { workspaceId } = z.object({ workspaceId: z.uuid() }).parse(req.params);
    await workspaceOwnerFor(auth, req, workspaceId);
    const rights = await entitlementsFor(workspaceId);
    return { license: rights.license ?? null, features: rights.features ?? {}, limits: rights.limits ?? {} };
  });
  app.put(base, { bodyLimit: 160_000, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const { workspaceId } = z.object({ workspaceId: z.uuid() }).parse(req.params);
    const actor = await workspaceOwnerFor(auth, req, workspaceId);
    const license = await installLicenseEvidence(actor, req.body);
    return { license };
  });
  app.post(`${base}/revoke`, async (req) => {
    const { workspaceId } = z.object({ workspaceId: z.uuid() }).parse(req.params);
    const actor = await workspaceOwnerFor(auth, req, workspaceId);
    const { expectedRevision } = z.strictObject({ expectedRevision: z.number().int().positive() }).parse(req.body);
    await revokeLicenseEvidence(actor, expectedRevision);
    return { license: (await entitlementsFor(workspaceId)).license ?? null };
  });
}
