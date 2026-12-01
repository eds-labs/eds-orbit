import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { validateModuleMembers } from "../../platform/tenancy/module-members.ts";
export const membersInput = z.array(z.string().min(1).max(200)).max(100);
export const notFound = () => new DomainError("NOT_FOUND", 404);
export const recordId = (s: Scope) => ({
  id: randomUUID(),
  workspaceId: s.workspaceId,
  projectId: s.projectId,
});
export const validateMembers = (s: Scope, ids: string[]) =>
  validateModuleMembers(s, "collaboration", ids);
export const fromDate = (v: Date | null) =>
  v ? v.toISOString().slice(0, 10) : null;
