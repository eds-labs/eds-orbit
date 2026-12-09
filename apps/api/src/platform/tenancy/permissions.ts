import type {
  PermissionDef,
  Role,
} from "../../../../../packages/module-contracts/src/index.ts";
import { DomainError } from "../shared.ts";

/**
 * The permission catalogue (ADR 0009, AD-07). Keys are declared by the
 * platform and by modules and mapped to the three project roles; modules
 * pass the definition itself, so a check never depends on a runtime lookup.
 * The first catalogue reproduces the role checks Orbit had before it.
 */
const ALL: readonly Role[] = ["owner", "editor", "viewer"];
const WRITERS: readonly Role[] = ["owner", "editor"];
const OWNERS: readonly Role[] = ["owner"];

export function permission(
  key: string,
  description: string,
  defaultRoles: readonly Role[],
): PermissionDef {
  return { key, description, defaultRoles };
}

/** Any project member may read. */
export const PROJECT_READ = permission(
  "platform.project.read",
  "Read the project",
  ALL,
);
/** Owners and editors may change project content. */
export const PROJECT_WRITE = permission(
  "platform.project.write",
  "Change project content",
  WRITERS,
);
/** Owners administer the project. */
export const PROJECT_OWN = permission(
  "platform.project.own",
  "Administer the project",
  OWNERS,
);

export function can(scope: { role: Role }, required: PermissionDef) {
  return required.defaultRoles.includes(scope.role);
}

/** Throws `code` (403) unless the scope's role holds the permission. */
export function authorize(
  scope: { role: Role },
  required: PermissionDef,
  code = "FORBIDDEN",
) {
  if (!can(scope, required)) throw new DomainError(code, 403);
}

/**
 * One permission per action of POST /api/projects/:id/actions/:action, keyed
 * `<module>.action.<name>`: owner-only, writer (owner and editor) or read
 * (any member).
 */
export function actionPermissions(
  module: string,
  groups: { owner?: string[]; write?: string[]; read?: string[] },
): Record<string, PermissionDef> {
  const entries: [string, PermissionDef][] = [];
  for (const [roles, names] of [
    [OWNERS, groups.owner ?? []],
    [WRITERS, groups.write ?? []],
    [ALL, groups.read ?? []],
  ] as const)
    for (const name of names)
      entries.push([
        name,
        permission(
          `${module}.action.${name.replaceAll("-", "_")}`,
          `Action ${name}`,
          roles,
        ),
      ]);
  return Object.fromEntries(entries);
}

export const platformActionPermissions = actionPermissions("platform", {
  owner: [
    "add-member",
    "ai-configure",
    "ai-provider-configure",
    "ai-spend-policy",
    "connector",
    "connector-attach",
    "connector-health",
    "customer-context-connect",
    "customer-context-disconnect",
    "email-connect",
    "email-disconnect",
    "openai-configure",
    "pause",
    "project-settings",
    "resolve-exception",
    "retention",
    "settle-unknown-reservations",
  ],
});

/**
 * The agent platform (ADR 0021 §3, D-03): owners and editors see agents and
 * their executions and start manual runs; only owners create, edit,
 * activate, pause and disable them. Each agent's module roles apply on top.
 */
export const AGENTS_READ = permission(
  "platform.agents.read",
  "See agents and their executions",
  WRITERS,
);
export const AGENTS_RUN = permission(
  "platform.agents.run",
  "Start and cancel agent executions",
  WRITERS,
);
export const AGENTS_MANAGE = permission(
  "platform.agents.manage",
  "Create, edit, activate, pause and disable agents",
  OWNERS,
);

export const STUDIO_VIEW = permission("platform.studio.view", "View Studio layouts", ALL);
export const STUDIO_EDIT = permission("platform.studio.edit", "Edit Studio layout drafts", WRITERS);
export const STUDIO_PUBLISH = permission("platform.studio.publish", "Publish Studio layouts", OWNERS);
export const STUDIO_RESTORE = permission("platform.studio.restore", "Restore published Studio layouts", OWNERS);
export const STUDIO_ADMIN = permission("platform.studio.admin", "Administer Studio layouts", OWNERS);

/** Everything the platform declares, for the registry's uniqueness check. */
export const platformPermissions: readonly PermissionDef[] = [
  PROJECT_READ,
  PROJECT_WRITE,
  PROJECT_OWN,
  AGENTS_READ,
  AGENTS_RUN,
  AGENTS_MANAGE,
  STUDIO_VIEW,
  STUDIO_EDIT,
  STUDIO_PUBLISH,
  STUDIO_RESTORE,
  STUDIO_ADMIN,
  ...Object.values(platformActionPermissions),
];
