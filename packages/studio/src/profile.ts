import { z } from "zod";

export const studioProfilePolicyKeys = [
  "tableColumns",
  "tableOrder",
  "tableWidths",
  "tablePinning",
  "tableFilters",
  "tableSorting",
  "tableViews",
  "personalForm",
  "fieldOrder",
  "optionalVisibility",
  "tabOrder",
  "customGroups",
  "profileChoice",
  "widgetPosition",
  "widgetSize",
  "widgetSelection",
  "widgetConfig",
  "dashboardSections",
  "globalPlacement",
] as const;

const profileId = z.uuid();
const registryKey = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
const lockedNodeIds = z.array(registryKey).max(128);
const policyFields = Object.fromEntries(
  studioProfilePolicyKeys.map((key) => [key, z.boolean().optional()]),
) as {
  [
    Key in (typeof studioProfilePolicyKeys)[number]
  ]: z.ZodOptional<z.ZodBoolean>;
};

export const studioProfilePolicySchema = z.strictObject({
  ...policyFields,
  lockedNodeIds: lockedNodeIds.optional(),
});
export type StudioProfilePolicy = z.infer<typeof studioProfilePolicySchema>;
export const studioProfileViewKindSchema = z.enum(["form", "table", "dashboard"]);

export type EffectiveStudioProfilePolicy = {
  [Key in (typeof studioProfilePolicyKeys)[number]]: boolean;
} & { lockedNodeIds: string[] };

const viewFields = {
  viewKey: registryKey,
  kind: studioProfileViewKindSchema,
  policy: studioProfilePolicySchema.optional(),
} as const;

export const studioProfileViewSchema = z.discriminatedUnion("source", [
  z.strictObject({ ...viewFields, source: z.literal("standard") }),
  z.strictObject({
    ...viewFields,
    source: z.literal("revision"),
    layoutId: z.uuid(),
    revision: z.int().positive().max(2147483647),
  }),
  z.strictObject({
    ...viewFields,
    source: z.literal("configuration"),
    configuration: z
      .record(z.string(), z.unknown())
      .refine(
        (value) => JSON.stringify(value).length <= 131072,
        "Layout exceeds the permitted size",
      ),
  }),
]);
export type StudioProfileView = z.infer<typeof studioProfileViewSchema>;

export const studioProfileRoleSchema = z.strictObject({
  role: z.enum(["owner", "editor", "viewer"]),
  module: registryKey.optional(),
});
export type StudioProfileRole = z.infer<typeof studioProfileRoleSchema>;

export const studioProfileDocumentSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(600).default(""),
    priority: z.int().min(-100).max(100).default(0),
    assignments: z
      .strictObject({
        userIds: z.array(z.string().trim().min(1).max(128)).max(100),
        roles: z.array(studioProfileRoleSchema).max(40),
      })
      .default({ userIds: [], roles: [] }),
    selectable: z.boolean().default(false),
    defaultForProject: z.boolean().default(false),
    policy: studioProfilePolicySchema.default({}),
    views: z.array(studioProfileViewSchema).max(40).default([]),
  })
  .superRefine((document, ctx) => {
    const unique = (values: string[]) => new Set(values).size === values.length;
    if (!unique(document.views.map(({ viewKey }) => viewKey)))
      ctx.addIssue({
        code: "custom",
        path: ["views"],
        message: "Duplicate view key",
      });
    if (!unique(document.assignments.userIds))
      ctx.addIssue({
        code: "custom",
        path: ["assignments", "userIds"],
        message: "Duplicate user",
      });
    if (
      !unique(
        document.assignments.roles.map(
          ({ role, module }) => (module ?? "") + ":" + role,
        ),
      )
    )
      ctx.addIssue({
        code: "custom",
        path: ["assignments", "roles"],
        message: "Duplicate role",
      });
    if (
      document.defaultForProject &&
      (document.assignments.userIds.length || document.assignments.roles.length)
    )
      ctx.addIssue({
        code: "custom",
        path: ["assignments"],
        message: "Project defaults cannot be assigned to specific people",
      });
    if (JSON.stringify(document).length > 262144)
      ctx.addIssue({
        code: "custom",
        path: ["views"],
        message: "Profile exceeds the permitted size",
      });
  });
export type StudioProfileDocument = z.infer<typeof studioProfileDocumentSchema>;

export const studioProfileCandidateSchema = z.strictObject({
  id: profileId,
  revision: z.int().positive(),
  origin: z.enum(["project", "organization"]),
  document: studioProfileDocumentSchema,
});
export type StudioProfileCandidate = z.infer<
  typeof studioProfileCandidateSchema
>;

export const studioProfileLevelSchema = z.enum([
  "personal",
  "user",
  "choice",
  "role",
  "project-profile",
  "project",
  "organization",
  "standard",
]);
export type StudioProfileLevel = z.infer<typeof studioProfileLevelSchema>;

export const studioProfileResolutionSchema = z.object({
  level: studioProfileLevelSchema,
  profileId: profileId.nullable(),
  profileName: z.string().nullable(),
  profileRevision: z.int().nullable(),
  layoutId: z.uuid().nullable(),
  layoutRevision: z.int().nullable(),
  policy: studioProfilePolicySchema,
  diagnostics: z.array(
    z.enum([
      "conflict",
      "incompatible",
      "personal-incompatible",
      "personal-paused",
    ]),
  ),
});
export type StudioProfileResolution = Omit<
  z.infer<typeof studioProfileResolutionSchema>,
  "policy"
> & {
  policy: EffectiveStudioProfilePolicy;
};

type ProfileSubject = {
  userId: string;
  role: StudioProfileRole["role"];
  moduleRoles?: Readonly<Record<string, StudioProfileRole["role"] | "none">>;
  disabledModules?: ReadonlySet<string>;
};

export function matchesStudioProfileRole(
  subject: ProfileSubject,
  role: StudioProfileRole,
): boolean {
  if (role.module && subject.disabledModules?.has(role.module)) return false;
  const effective =
    role.module && subject.role !== "owner"
      ? (subject.moduleRoles?.[role.module] ?? subject.role)
      : subject.role;
  return effective === role.role;
}

export function canSelectStudioProfile(
  candidate: StudioProfileCandidate,
  subject: ProfileSubject,
): boolean {
  const { selectable, assignments } = candidate.document;
  return (
    candidate.origin === "project" &&
    selectable &&
    candidate.document.policy.profileChoice !== false &&
    (assignments.userIds.includes(subject.userId) ||
      assignments.roles.some((role) =>
        matchesStudioProfileRole(subject, role),
      ) ||
      (!assignments.userIds.length && !assignments.roles.length))
  );
}

export function studioProfilePolicy(
  ...layers: (StudioProfilePolicy | undefined)[]
): EffectiveStudioProfilePolicy {
  const optIn = new Set([
    "personalForm",
    "fieldOrder",
    "optionalVisibility",
    "tabOrder",
    "customGroups",
  ]);
  const values = Object.fromEntries(
    studioProfilePolicyKeys.map((key) => {
      const permissions = layers.map((policy) => policy?.[key]);
      return [
        key,
        !permissions.includes(false) &&
          (!optIn.has(key) || permissions.includes(true)),
      ];
    }),
  ) as Omit<EffectiveStudioProfilePolicy, "lockedNodeIds">;
  return {
    ...values,
    lockedNodeIds: [
      ...new Set(layers.flatMap((layer) => layer?.lockedNodeIds ?? [])),
    ].sort(),
  };
}

export type StudioProfileTier = {
  level: Exclude<StudioProfileLevel, "personal" | "standard">;
  candidates: StudioProfileCandidate[];
};

export function studioProfileTiers(
  candidates: StudioProfileCandidate[],
  subject: ProfileSubject,
  selection: string | null,
  viewKey: string,
  kind: StudioProfileView["kind"],
) {
  const applies = (entry: StudioProfileCandidate) =>
    entry.document.views.some(
      (view) => view.viewKey === viewKey && view.kind === kind,
    );
  const project = candidates.filter((entry) => entry.origin === "project");
  const defaults = project.filter((entry) => entry.document.defaultForProject);
  const organizations = candidates.filter(
    (entry) => entry.origin === "organization",
  );
  const viewPolicy = (entry: StudioProfileCandidate) =>
    entry.document.views.find(
      (view) => view.viewKey === viewKey && view.kind === kind,
    )?.policy;
  const inheritedPolicies = [...organizations, ...defaults].flatMap((entry) => [
    entry.document.policy,
    viewPolicy(entry),
  ]);
  const sortByPriority = (entries: StudioProfileCandidate[]) =>
    entries.sort((left, right) => right.document.priority - left.document.priority || left.id.localeCompare(right.id, "en"));
  const direct = sortByPriority(project.filter((entry) => entry.document.assignments.userIds.includes(subject.userId)));
  const roles = sortByPriority(project.filter((entry) =>
    entry.document.assignments.roles.some((role) => matchesStudioProfileRole(subject, role)),
  ));
  const highest = (entries: StudioProfileCandidate[]) =>
    entries[0] && entries[0].document.priority !== entries[1]?.document.priority ? entries[0] : undefined;
  const assigned = highest(direct) ?? highest(roles);
  const choiceAllowed = studioProfilePolicy(...inheritedPolicies, assigned?.document.policy).profileChoice;
  const picked = choiceAllowed ? project.find(
    (entry) => entry.id === selection && canSelectStudioProfile(entry, subject),
  ) : undefined;
  const context = highest(direct) ?? picked ?? highest(roles);
  const tiers: StudioProfileTier[] = [
    { level: "user", candidates: direct },
    { level: "choice", candidates: picked ? [picked] : [] },
    { level: "role", candidates: roles },
    { level: "project-profile", candidates: defaults },
    { level: "project", candidates: [] },
    { level: "organization", candidates: organizations },
  ];
  return {
    choiceAllowed,
    context,
    inheritedPolicies: [...inheritedPolicies, context?.document.policy],
    tiers: tiers.map((tier) => ({
      ...tier,
      candidates: sortByPriority(tier.candidates.filter(applies)),
    })),
  };
}
