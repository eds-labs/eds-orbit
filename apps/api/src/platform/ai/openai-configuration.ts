import {
  aiCatalogEnabled,
  aiDefaultsEnabled,
  projectCatalog,
  withPriceReviews,
  withCatalog,
} from "./catalog.ts";
import {
  centralProviderBudgets,
  centralRouteVersion,
  withCentralAi,
} from "./central-ai.ts";
import { z } from "zod";
import { authorize, PROJECT_OWN } from "../tenancy/permissions.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  aiDefaultsSchema,
  anthropicCatalog,
  anthropicCatalogRateCard,
  anthropicCatalogRegistry,
  environmentRuntimeConfig,
  fallbackConfigurationSchema,
  imageGenerationConfigurationSchema,
  imagePriceConfigured,
  modelPresets,
  modelRegistrySchema,
  presetModels,
  presetRouting,
  projectRoutingSchema,
  providerBudgetsSchema,
  providerIdSchema,
  providerOfModel,
  providerTierRoutesSchema,
  rateCardSchema,
  rateStatus,
  resolveRoute,
  taskClasses,
  taskRoutesSchema,
  type ModelRegistry,
  type ModelRoute,
  type OpenAiRuntimeConfig,
  type ProjectRouting,
  type ProviderBudgets,
  type ProviderId,
  type Rate,
  type TaskClass,
} from "../../../../../packages/ai/src/index.ts";
import {
  loadConfig,
  modelRoutes,
} from "../../../../../packages/config/src/index.ts";
import {
  create,
  data,
  decrypt,
  encrypt,
  update,
  DomainError,
} from "../shared.ts";
import { providersForData, type DataClass } from "./data-class.ts";

/**
 * The project's AI configuration: one entity of kind `openai_configuration`
 * (the name predates the second provider). `openai-configure` saves the
 * OpenAI keys, verified models, rate card, tiers, task routes and image
 * settings as before; `ai-provider-configure` saves the provider fields
 * added with the Anthropic provider (plan D-A4). Every save bumps the
 * entity version, which is the route version runs are bound to.
 */
const key = z.string().trim().min(20).max(1000);
export const openAiConfigurationInput = z
  .object({
    apiKey: key.optional(),
    imageApiKey: key.optional(),
    verifiedModels: z.array(z.string().trim().min(1).max(120)).max(40),
    rateCard: rateCardSchema,
    modelRoutes: z
      .object({
        fast: z.string().trim().min(1).max(120),
        standard: z.string().trim().min(1).max(120),
        quality: z.string().trim().min(1).max(120),
        escalation: z.string().trim().min(1).max(120),
      })
      .strict()
      .default(modelRoutes),
    taskRoutes: taskRoutesSchema.default({}),
    imageGeneration: imageGenerationConfigurationSchema.default({
      model: "gpt-image-2.5-flare",
      maxCostMicrosPerImage: 0,
    }),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.verifiedModels).size !== value.verifiedModels.length)
      context.addIssue({ code: "custom", message: "DUPLICATE_MODEL" });
    if (Object.keys(value.rateCard).length > 40)
      context.addIssue({ code: "custom", message: "RATE_CARD_LIMIT" });
    // Which routed and image models count as verified depends on the
    // project's default provider and the central catalog, so it is checked
    // on save (`assertModelsVerified`); `resolveRoute` repeats the
    // capability gate at call time either way.
  });

/**
 * The models a saved model section names must be verified: the project's
 * own list plus, with ORBIT_AI_CATALOG on, every active catalog model.
 * - OpenAI tiers (fast, standard, quality): only while OpenAI is the
 *   default provider, the only case in which they are used.
 * - Task routes: always (none while nothing is verified at all, as before).
 * - The image model: once images are on (a maximum per image above 0).
 */
export function assertModelsVerified(
  value: Pick<
    z.infer<typeof openAiConfigurationInput>,
    "verifiedModels" | "modelRoutes" | "taskRoutes" | "imageGeneration"
  >,
  defaultProvider: ProviderId | undefined,
  catalogModels: ReadonlySet<string> = new Set(),
) {
  const known = new Set([...value.verifiedModels, ...catalogModels]);
  if (
    defaultProvider !== "anthropic" &&
    value.verifiedModels.length &&
    [value.modelRoutes.fast, value.modelRoutes.standard, value.modelRoutes.quality].some(
      (model) => !known.has(model),
    )
  )
    throw new DomainError("ROUTED_MODEL_NOT_VERIFIED");
  if (
    known.size &&
    Object.values(value.taskRoutes).some((route) => !known.has(route!.model))
  )
    throw new DomainError("ROUTED_MODEL_NOT_VERIFIED");
  if (
    value.imageGeneration.maxCostMicrosPerImage > 0 &&
    !known.has(value.imageGeneration.model)
  )
    throw new DomainError("IMAGE_MODEL_NOT_VERIFIED");
}

/** The active catalog models while ORBIT_AI_CATALOG is on; none otherwise. */
export async function catalogModelIds(tx: DbTx, scope: Scope) {
  if (!aiCatalogEnabled()) return new Set<string>();
  return new Set(
    (await projectCatalog(tx, scope)).filter((m) => m.active).map((m) => m.id),
  );
}

/** The provider fields of `ai-provider-configure` (plan D-A4..D-A7). */
export const aiProviderConfigurationInput = z
  .object({
    anthropicApiKey: key.optional(),
    /** Merge the reviewed Claude catalog atomically with the provider credentials. */
    applyAnthropicCatalog: z.boolean().default(false),
    /** Forgets the saved Anthropic key (the environment fallback applies again). */
    clearAnthropicApiKey: z.boolean().default(false),
    defaultProvider: providerIdSchema.default("openai"),
    anthropicTierRoutes: providerTierRoutesSchema.optional(),
    models: modelRegistrySchema.default({}),
    providerBudgets: providerBudgetsSchema.default({}),
    fallback: fallbackConfigurationSchema.default({
      onProviderBudgetStop: "none",
    }),
  })
  .strict()
  .superRefine((value, context) => {
    if (Object.keys(value.models).length > 40)
      context.addIssue({ code: "custom", message: "MODEL_REGISTRY_LIMIT" });
    if (value.anthropicApiKey && value.clearAnthropicApiKey)
      context.addIssue({ code: "custom", message: "ANTHROPIC_KEY_CONFLICT" });
  });

type StoredConfiguration = Omit<
  z.infer<typeof openAiConfigurationInput>,
  "apiKey" | "imageApiKey"
> &
  Omit<
    z.infer<typeof aiProviderConfigurationInput>,
    "anthropicApiKey" | "clearAnthropicApiKey" | "applyAnthropicCatalog"
  > & {
    encryptedApiKey?: string;
    encryptedImageApiKey?: string;
    encryptedAnthropicApiKey?: string;
    /** Organization standard or an own preset (phase B); absent: custom. */
    routing?: ProjectRouting;
    updatedBy: string;
    updatedAt: string;
  };

const defaultProviderFields = () => aiProviderConfigurationInput.parse({});

function stored(row: { data: unknown }): StoredConfiguration {
  const value = data(row);
  const providerFields = aiProviderConfigurationInput.parse({
    ...(value.defaultProvider
      ? { defaultProvider: value.defaultProvider }
      : {}),
    ...(value.anthropicTierRoutes
      ? { anthropicTierRoutes: value.anthropicTierRoutes }
      : {}),
    ...(value.models ? { models: value.models } : {}),
    ...(value.providerBudgets
      ? { providerBudgets: value.providerBudgets }
      : {}),
    ...(value.fallback ? { fallback: value.fallback } : {}),
  });
  return {
    encryptedApiKey: z.string().optional().parse(value.encryptedApiKey),
    encryptedImageApiKey: z
      .string()
      .optional()
      .parse(value.encryptedImageApiKey),
    encryptedAnthropicApiKey: z
      .string()
      .optional()
      .parse(value.encryptedAnthropicApiKey),
    verifiedModels: z.array(z.string()).parse(value.verifiedModels ?? []),
    rateCard: rateCardSchema.parse(value.rateCard ?? {}),
    modelRoutes: z
      .object({
        fast: z.string(),
        standard: z.string(),
        quality: z.string(),
        escalation: z.string(),
      })
      .parse(value.modelRoutes ?? modelRoutes),
    // Legacy rows predate task routes.
    taskRoutes: taskRoutesSchema.default({}).parse(value.taskRoutes),
    imageGeneration: imageGenerationConfigurationSchema.parse(
      value.imageGeneration ?? {},
    ),
    defaultProvider: providerFields.defaultProvider,
    anthropicTierRoutes: providerFields.anthropicTierRoutes,
    models: providerFields.models,
    providerBudgets: providerFields.providerBudgets,
    fallback: providerFields.fallback,
    routing: value.routing
      ? projectRoutingSchema.parse(value.routing)
      : undefined,
    updatedBy: z.string().parse(value.updatedBy),
    updatedAt: z.iso.datetime().parse(value.updatedAt),
  };
}

type EffectiveRoute =
  | (ModelRoute & {
      provider: ProviderId;
      price: ReturnType<typeof rateStatus>;
    })
  | { error: "MODEL_CAPABILITY_NOT_VERIFIED" | "ROUTE_EFFORT_UNSUPPORTED" };

// Never throws: unverified routes and missing or stale prices are reported
// instead of failing the view; a run fails closed on either.
function effectiveRoutes(
  runtime: Pick<
    OpenAiRuntimeConfig,
    | "verifiedModels"
    | "modelRoutes"
    | "taskRoutes"
    | "rateCard"
    | "models"
    | "defaultProvider"
    | "anthropicTierRoutes"
  >,
) {
  return Object.fromEntries(
    taskClasses.map((taskClass) => {
      try {
        const route = resolveRoute(taskClass, runtime);
        return [
          taskClass,
          {
            ...route,
            provider: providerOfModel(route.model, runtime.models),
            price: rateStatus(route.model, runtime.rateCard),
          },
        ];
      } catch (error) {
        return [
          taskClass,
          {
            error:
              error instanceof Error &&
              error.message === "ROUTE_EFFORT_UNSUPPORTED"
                ? "ROUTE_EFFORT_UNSUPPORTED"
                : "MODEL_CAPABILITY_NOT_VERIFIED",
          },
        ];
      }
    }),
  ) as Record<TaskClass, EffectiveRoute>;
}

/**
 * The dated Claude suggestion the admin view can prefill (plan D-A5): model
 * ids, prices, tiers and routes as read from the official documentation on
 * `verifiedAt`, with the sources. Nothing is applied without an owner save.
 */
export function anthropicSuggestions() {
  return {
    verifiedAt: anthropicCatalog.verifiedAt,
    sources: [...anthropicCatalog.sources],
    rateCard: anthropicCatalogRateCard(),
    models: anthropicCatalogRegistry(),
    tiers: { ...anthropicCatalog.tiers },
    routes: { ...anthropicCatalog.suggestedRoutes },
  };
}

/**
 * Provider status for the admin view: configured where, never a key. It
 * follows the runtime's rule without central connections
 * (`runtimeOpenAiConfiguration`): once a configuration is saved, the
 * environment OpenAI key is no longer used, so it does not count here
 * either; the environment Anthropic key still does, until key rule v2.
 */
function providerStatus(
  fallback: OpenAiRuntimeConfig,
  value: StoredConfiguration | null,
) {
  const source = (orbit: boolean, environment: boolean) =>
    orbit ? "orbit" : environment ? "environment" : "none";
  const environmentOpenAi = !value && Boolean(fallback.apiKey);
  // Under key rule v2 the Anthropic environment key also ends with a save.
  const environmentAnthropic =
    (!value || !aiKeyRuleV2()) && Boolean(fallback.anthropicApiKey);
  return {
    openai: {
      keyConfigured: Boolean(value?.encryptedApiKey) || environmentOpenAi,
      source: source(Boolean(value?.encryptedApiKey), environmentOpenAi),
    },
    anthropic: {
      keyConfigured:
        Boolean(value?.encryptedAnthropicApiKey) || environmentAnthropic,
      source: source(
        Boolean(value?.encryptedAnthropicApiKey),
        environmentAnthropic,
      ),
    },
  };
}

type KeySource = "project" | "connection" | "environment" | "none";
/** The admin view's name for a key source: a project key is "orbit". */
const viewSource = (source: KeySource) =>
  source === "project" ? "orbit" : source;

/**
 * The admin view of the project's AI configuration, with key presence taken
 * from what calls would use now (`effectiveAiStatus`): a granted connection
 * counts, an environment key the runtime ignores does not. If a stored key
 * cannot be opened (after a key rotation, say), the view keeps the stored
 * presence flags instead of failing.
 */
/**
 * What the project can do with the keys it has now, per capability
 * (decisions E-8, E-9): text on any provider with a key for its routes;
 * semantic search only with an OpenAI key (Anthropic has no embedding
 * model), else full-text search; image generation only with an OpenAI image
 * key, a verified model and a current price, else off.
 */
export function aiCapabilities(status: {
  textKeyConfigured: boolean;
  imageKeyConfigured: boolean;
  anthropicKeyConfigured: boolean;
  verifiedModels: string[];
  effectiveRoutes?: Record<string, unknown>;
  imageGeneration: { model: string } & Parameters<typeof imagePriceConfigured>[0];
}) {
  const image = status.imageGeneration;
  return {
    text: textModelReady(status),
    search: status.textKeyConfigured ? ("semantic" as const) : ("full_text" as const),
    images:
      status.imageKeyConfigured &&
      status.verifiedModels.includes(image.model) &&
      imagePriceConfigured(image),
  };
}

/**
 * The project's own saved AI fields, exactly as stored: no environment value,
 * preset or organization standard is mixed in, so a form can send back only
 * what the project saved. Built field by field, so no key ever reaches it.
 */
export type StoredAiFields = {
  version: number;
  verifiedModels: string[];
  rateCard: Record<string, Rate>;
  modelRoutes: { fast: string; standard: string; quality: string; escalation: string };
  taskRoutes: Partial<Record<TaskClass, ModelRoute>>;
  imageGeneration: { model: string; maxCostMicrosPerImage: number; pricingVerifiedAt?: string };
  defaultProvider: ProviderId;
  anthropicTierRoutes: { fast: string; standard: string; quality: string } | null;
  models: ModelRegistry;
  providerBudgets: ProviderBudgets;
  fallback: { onProviderBudgetStop: "none" | "openai" };
  routing: ProjectRouting | null;
};

/** The project's own saved AI fields, never a key; null while it saved none. */
export function storedAiFields(
  row: { data: unknown; version: number } | null,
): StoredAiFields | null {
  if (!row) return null;
  const value = stored(row);
  return {
    version: row.version,
    verifiedModels: value.verifiedModels,
    rateCard: value.rateCard,
    modelRoutes: value.modelRoutes,
    taskRoutes: value.taskRoutes,
    imageGeneration: value.imageGeneration,
    defaultProvider: value.defaultProvider,
    anthropicTierRoutes: value.anthropicTierRoutes ?? null,
    models: value.models,
    providerBudgets: value.providerBudgets,
    fallback: value.fallback,
    routing: value.routing ?? null,
  };
}

/** Whether the project saved its own key, per key; no key is read. */
export function ownAiKeys(row: { data: unknown } | null): {
  openai: boolean;
  image: boolean;
  anthropic: boolean;
} {
  const value = row ? stored(row) : null;
  return {
    openai: Boolean(value?.encryptedApiKey),
    image: Boolean(value?.encryptedImageApiKey),
    anthropic: Boolean(value?.encryptedAnthropicApiKey),
  };
}

export async function projectAiConfigurationView(tx: DbTx, scope: Scope) {
  const row = await configurationRow(tx, scope);
  const view = publicOpenAiConfiguration(row);
  const storedFields = storedAiFields(row);
  // The central price catalog the project draws on (phase A), when on.
  const catalog = aiCatalogEnabled()
    ? (await withPriceReviews(await projectCatalog(tx, scope), scope.workspaceId)).map((m) => ({
        id: m.id,
        provider: m.provider,
        purpose: m.purpose,
        displayName: m.displayName,
        rate: m.rate ?? null,
        perImageMicros: m.perImageMicros ?? null,
        unitPrice: m.unitPrice ?? null,
        verifiedAt: m.verifiedAt,
        priceSource: m.priceSource,
        active: m.active,
        needsReview: m.needsReview,
      }))
    : null;
  const defaults = aiDefaultsEnabled()
    ? { standard: await standardModels(tx, scope), presets: modelPresets }
    : null;
  let status: Awaited<ReturnType<typeof effectiveAiStatus>>;
  try {
    status = await effectiveAiStatus(tx, scope);
  } catch {
    return { ...view, catalog, defaults, stored: storedFields };
  }
  // A project on a preset or the standard shows what its calls use.
  const routed = defaults && view.routing;
  return {
    ...view,
    catalog,
    defaults,
    stored: storedFields,
    ...(routed
      ? {
          effectiveRoutes: status.effectiveRoutes,
          defaultProvider: status.defaultProvider,
        }
      : {}),
    capabilities: aiCapabilities(status),
    routesWithoutKey: routesWithoutKey(status),
    routesNotAllowedForData: routesNotAllowedForData(status.effectiveRoutes),
    textKeyConfigured: status.textKeyConfigured,
    imageKeyConfigured: status.imageKeyConfigured,
    providers: {
      openai: {
        keyConfigured: status.textKeyConfigured,
        source: viewSource(status.keySources.openai),
      },
      anthropic: {
        keyConfigured: status.anthropicKeyConfigured,
        source: viewSource(status.keySources.anthropic),
      },
    },
  };
}

/**
 * The standard models a project on "organization" uses: the organization's,
 * else the system's, with where they come from; null when neither set one.
 */
async function standardModels(tx: DbTx, scope: Scope) {
  const profiles = await tx.aiProfile.findMany({
    where: { OR: [{ scope: "system" }, { workspaceId: scope.workspaceId }] },
  });
  for (const level of ["workspace", "system"] as const) {
    const parsed = aiDefaultsSchema.safeParse(
      (profiles.find((p) => p.scope === level)?.data as { defaults?: unknown })
        ?.defaults,
    );
    if (parsed.success)
      return {
        source: level === "workspace" ? "organization" : "system",
        ...parsed.data,
      };
  }
  return null;
}

export function publicOpenAiConfiguration(
  row: { data: unknown; version?: number } | null,
  fallback = environmentRuntimeConfig(),
) {
  if (!row) {
    const providerFields = defaultProviderFields();
    const runtime = {
      verifiedModels: fallback.verifiedModels,
      modelRoutes,
      taskRoutes: fallback.taskRoutes,
      rateCard: fallback.rateCard,
      models: providerFields.models,
      defaultProvider: fallback.defaultProvider ?? "openai",
      anthropicTierRoutes: fallback.anthropicTierRoutes,
    };
    return {
      configured: Boolean(fallback.apiKey || fallback.imageApiKey),
      source: fallback.apiKey || fallback.imageApiKey ? "environment" : "none",
      textKeyConfigured: Boolean(fallback.apiKey),
      imageKeyConfigured: Boolean(fallback.imageApiKey || fallback.apiKey),
      dedicatedImageKeyConfigured: Boolean(fallback.imageApiKey),
      verifiedModels: fallback.verifiedModels,
      rateCard: fallback.rateCard,
      modelRoutes,
      taskRoutes: fallback.taskRoutes ?? {},
      effectiveRoutes: effectiveRoutes(runtime),
      routeVersion: null,
      imageGeneration:
        fallback.imageGeneration ??
        imageGenerationConfigurationSchema.parse({}),
      providers: providerStatus(fallback, null),
      defaultProvider: runtime.defaultProvider,
      anthropicTierRoutes: fallback.anthropicTierRoutes ?? null,
      models: providerFields.models,
      providerBudgets: providerFields.providerBudgets,
      fallback: providerFields.fallback,
      routing: null,
      suggestions: { anthropic: anthropicSuggestions() },
    };
  }
  const value = stored(row);
  return {
    configured: true,
    source: "orbit",
    textKeyConfigured: Boolean(value.encryptedApiKey),
    imageKeyConfigured: Boolean(
      value.encryptedImageApiKey || value.encryptedApiKey,
    ),
    dedicatedImageKeyConfigured: Boolean(value.encryptedImageApiKey),
    verifiedModels: value.verifiedModels,
    rateCard: value.rateCard,
    modelRoutes: value.modelRoutes,
    taskRoutes: value.taskRoutes,
    effectiveRoutes: effectiveRoutes(value),
    routeVersion: row.version ?? null,
    imageGeneration: value.imageGeneration,
    providers: providerStatus(fallback, value),
    defaultProvider: value.defaultProvider,
    anthropicTierRoutes: value.anthropicTierRoutes ?? null,
    models: value.models,
    providerBudgets: value.providerBudgets,
    fallback: value.fallback,
    routing: value.routing ?? null,
    suggestions: { anthropic: anthropicSuggestions() },
    updatedAt: value.updatedAt,
    version: row.version,
  };
}

/** The project's own AI configuration row; null while it saved none. */
export async function configurationRow(tx: DbTx, scope: Scope) {
  return tx.entity.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      kind: "openai_configuration",
    },
  });
}

/** Entity version of the stored configuration; null for the environment fallback. No secrets are read. */
export async function openAiConfigurationVersion(
  tx: DbTx,
  scope: Scope,
): Promise<number | null> {
  const row = await tx.entity.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      kind: "openai_configuration",
    },
    select: { version: true },
  });
  // Central profiles and granted keys take part in the version (ADR 0014).
  return centralRouteVersion(tx, scope, row?.version ?? null);
}

/**
 * Key rule v2 (E-1b): the environment is a bootstrap for unsaved projects
 * only. Read from the environment directly, like ENABLE_EXTERNAL_WRITES, so
 * the pure admin view needs no full configuration.
 */
export const aiKeyRuleV2 = () => process.env.ORBIT_AI_KEY_RULE_V2 === "true";

export async function runtimeOpenAiConfiguration(
  tx: DbTx,
  scope: Scope,
  // The key rule to apply; the dry-run report compares both.
  keyRuleV2 = aiKeyRuleV2(),
): Promise<OpenAiRuntimeConfig> {
  const runtime = await configuredRuntime(tx, scope, keyRuleV2);
  // The central price catalog (phase A) under the project's own settings.
  return aiCatalogEnabled()
    ? withCatalog(runtime, await projectCatalog(tx, scope))
    : runtime;
}

/** The project's, profiles' and environment's settings, without the catalog. */
async function configuredRuntime(
  tx: DbTx,
  scope: Scope,
  keyRuleV2: boolean,
): Promise<OpenAiRuntimeConfig> {
  const row = await configurationRow(tx, scope);
  const environment = environmentRuntimeConfig();
  const credentialKey = loadConfig().CREDENTIAL_KEY;
  const value = row ? stored(row) : null;
  const routing = aiDefaultsEnabled() ? value?.routing : undefined;
  // Only what the project saved itself, keys included (no fallback here).
  const project: OpenAiRuntimeConfig | null = value
    ? {
        apiKey: value.encryptedApiKey
          ? decrypt(value.encryptedApiKey, credentialKey)
          : undefined,
        imageApiKey: value.encryptedImageApiKey
          ? decrypt(value.encryptedImageApiKey, credentialKey)
          : undefined,
        anthropicApiKey: value.encryptedAnthropicApiKey
          ? decrypt(value.encryptedAnthropicApiKey, credentialKey)
          : undefined,
        verifiedModels: value.verifiedModels,
        rateCard: value.rateCard,
        modelRoutes: value.modelRoutes,
        anthropicTierRoutes: value.anthropicTierRoutes,
        taskRoutes: value.taskRoutes,
        models: value.models,
        defaultProvider: value.defaultProvider,
        providerBudgets: value.providerBudgets,
        fallback: value.fallback,
        routeVersion: row!.version,
        imageGeneration: value.imageGeneration,
        ...(routing ? routedFields(routing, value.modelRoutes) : {}),
      }
    : null;
  const central = await withCentralAi(
    tx,
    scope,
    project,
    environment,
    row?.version ?? null,
    keyRuleV2,
    routing?.source === "organization",
  );
  if (central) return central;
  if (!project) return environment;
  // The saved key wins. Before key rule v2 the environment Anthropic key
  // stays a fallback even after a save; with it, saved settings use only
  // their own keys.
  return {
    ...project,
    anthropicApiKey:
      project.anthropicApiKey ??
      (keyRuleV2 ? undefined : environment.anthropicApiKey),
  };
}

/**
 * The routing fields of a project that chose its models by preset or from
 * the organization (phase B), in place of its saved tiers and task routes,
 * which stay stored for a return to custom settings. The organization's
 * standard comes from the central layer (`withCentralAi`).
 */
function routedFields(
  routing: ProjectRouting,
  savedOpenAiTiers: StoredConfiguration["modelRoutes"],
): Partial<OpenAiRuntimeConfig> {
  if (routing.source === "preset")
    return {
      anthropicTierRoutes: undefined,
      ...presetRouting(routing.provider, routing.level, savedOpenAiTiers),
      taskRoutes: routing.overrides,
    };
  return {
    defaultProvider: undefined,
    modelRoutes: undefined,
    anthropicTierRoutes: undefined,
    taskRoutes: routing.overrides,
  };
}

/**
 * What the project's calls would use now, with the central profiles and
 * granted keys applied (ADR 0014), as presence flags and models only: the
 * keys are read and dropped here, never returned. Readiness and the MCP
 * model view use it, so a project served by central keys counts as
 * configured.
 */
export async function effectiveAiStatus(
  tx: DbTx,
  scope: Scope,
  keyRuleV2 = aiKeyRuleV2(),
) {
  const runtime = await runtimeOpenAiConfiguration(tx, scope, keyRuleV2);
  const imageGeneration = imageGenerationConfigurationSchema.parse(
    runtime.imageGeneration ?? {},
  );
  const row = await configurationRow(tx, scope);
  const own = row ? stored(row) : null;
  const source = (
    key: "openai" | "image" | "anthropic",
    present: boolean,
    ownKey: boolean,
  ): KeySource =>
    !present
      ? "none"
      : ownKey
        ? "project"
        : runtime.keySources?.[key]
          ? "connection"
          : "environment";
  return {
    textKeyConfigured: Boolean(runtime.apiKey),
    imageKeyConfigured: Boolean(runtime.imageApiKey || runtime.apiKey),
    anthropicKeyConfigured: Boolean(runtime.anthropicApiKey),
    keySources: {
      openai: source("openai", Boolean(runtime.apiKey), Boolean(own?.encryptedApiKey)),
      image: source(
        "image",
        Boolean(runtime.imageApiKey),
        Boolean(own?.encryptedImageApiKey),
      ),
      anthropic: source(
        "anthropic",
        Boolean(runtime.anthropicApiKey),
        Boolean(own?.encryptedAnthropicApiKey),
      ),
    },
    // The granted connections the keys come from, by id (no secret).
    keyConnections: runtime.keySources ?? {},
    verifiedModels: runtime.verifiedModels ?? [],
    rateCard: runtime.rateCard ?? {},
    modelRoutes: runtime.modelRoutes ?? modelRoutes,
    taskRoutes: runtime.taskRoutes ?? {},
    anthropicTierRoutes: runtime.anthropicTierRoutes ?? null,
    defaultProvider: runtime.defaultProvider ?? "openai",
    models: runtime.models ?? {},
    providerBudgets: runtime.providerBudgets ?? {},
    fallback: runtime.fallback ?? { onProviderBudgetStop: "none" },
    imageGeneration,
    effectiveRoutes: effectiveRoutes({
      verifiedModels: runtime.verifiedModels ?? [],
      modelRoutes: runtime.modelRoutes ?? modelRoutes,
      taskRoutes: runtime.taskRoutes,
      rateCard: runtime.rateCard ?? {},
      models: runtime.models,
      defaultProvider: runtime.defaultProvider,
      anthropicTierRoutes: runtime.anthropicTierRoutes,
    }),
    routeVersion: runtime.routeVersion ?? null,
  };
}

/** Whether a granted central connection serves any of the project's keys. */
async function grantedAnyKey(tx: DbTx, scope: Scope) {
  const status = await effectiveAiStatus(tx, scope).catch(() => null);
  return Boolean(
    status && Object.values(status.keySources).includes("connection"),
  );
}

/** Task classes whose route decides whether chat and text drafting can run. */
export const TEXT_TASKS = ["chat_operator", "draft_social"] as const;

/**
 * Whether chat and text drafting can call a verified model now: an OpenAI
 * text key with verified models (the rule before the Anthropic provider)
 * while no text route goes to Claude, or routes for chat and social drafts
 * that resolve to a verified, priced model whose provider has a key, so a
 * project on Claude counts too and one routed to Claude without an
 * Anthropic key does not.
 */
export function textModelReady(status: {
  textKeyConfigured: boolean;
  anthropicKeyConfigured: boolean;
  verifiedModels: string[];
  effectiveRoutes?: Record<string, unknown>;
}) {
  const routes = TEXT_TASKS.map(
    (task) =>
      status.effectiveRoutes?.[task] as
        | { error?: string; provider?: ProviderId; price?: string }
        | undefined,
  );
  if (
    status.textKeyConfigured &&
    status.verifiedModels.length &&
    !routes.some((route) => route?.provider === "anthropic")
  )
    return true;
  return routes.every((route) => {
    if (!route || route.error || route.price !== "current") return false;
    return route.provider === "anthropic"
      ? status.anthropicKeyConfigured
      : status.textKeyConfigured;
  });
}

/**
 * Task classes whose effective route names a model of a provider without a
 * usable key. Saving such a route is allowed (an owner may add the key
 * next), but a call on it fails with PAID_CALL_NOT_AUTHORIZED, so the
 * settings and the MCP model view show it.
 */
export function routesWithoutKey(status: {
  textKeyConfigured: boolean;
  anthropicKeyConfigured: boolean;
  effectiveRoutes?: Record<string, unknown>;
}) {
  return Object.entries(status.effectiveRoutes ?? {})
    .filter(([, value]) => {
      const route = value as
        | { error?: string; provider?: ProviderId }
        | undefined;
      if (!route || route.error || !route.provider) return false;
      return route.provider === "anthropic"
        ? !status.anthropicKeyConfigured
        : !status.textKeyConfigured;
    })
    .map(([task]) => task)
    .sort();
}

/**
 * The task classes whose input is personal customer or financial data, by
 * data class (ADR 0021 D-11). `enforced`: the pipeline refuses a call on a
 * provider the class does not allow before anything is reserved
 * (AGENT_PROVIDER_NOT_ALLOWED_FOR_DATA, Support triage and draft); finance
 * extraction has no such check yet (follow-up in the 2026-11-10 plan).
 */
export const TASK_DATA_CLASSES: Readonly<
  Partial<Record<TaskClass, { dataClass: Exclude<DataClass, "internal">; enforced: boolean }>>
> = {
  erp_transfer_mapping: { dataClass: "customer_personal", enforced: true },
  support_triage: { dataClass: "customer_personal", enforced: true },
  support_draft: { dataClass: "customer_personal", enforced: true },
  finance_extraction: { dataClass: "financial", enforced: false },
};

/**
 * Task classes whose effective route names a provider their data class
 * does not allow (`providersForData`). Read only: saving such a route stays
 * possible and nothing switches the provider; the settings show the warning
 * and name the setting to change (MODEL_ROUTING: an explicit route never
 * falls back).
 */
export function routesNotAllowedForData(
  effectiveRoutes: Record<string, unknown> | undefined,
) {
  return Object.entries(TASK_DATA_CLASSES)
    .flatMap(([task, rule]) => {
      const route = effectiveRoutes?.[task] as
        | { error?: string; provider?: ProviderId }
        | undefined;
      if (!rule || !route || route.error || !route.provider) return [];
      const allowed = providersForData(rule.dataClass);
      if (!allowed || allowed.includes(route.provider)) return [];
      return [
        {
          task,
          dataClass: rule.dataClass,
          provider: route.provider,
          allowed: [...allowed],
          enforced: rule.enforced,
        },
      ];
    })
    .sort((a, b) => a.task.localeCompare(b.task));
}

/**
 * The provider budgets and model registry of the project, for the budget
 * check inside `reserve`: one row read, no key decrypted.
 */
const stripEmpty = <T extends object>(value: T | undefined) =>
  Object.fromEntries(
    Object.entries(value ?? {}).filter(([, v]) => v !== undefined),
  ) as Partial<T>;

export async function runtimeProviderBudgets(
  tx: DbTx,
  scope: Scope,
): Promise<Pick<OpenAiRuntimeConfig, "providerBudgets" | "models">> {
  const row = await configurationRow(tx, scope);
  // A provider the project sets no budget for inherits the organization's
  // or the system's (phase 3.4); the project's own always wins.
  const inherited = await centralProviderBudgets(tx, scope);
  if (!row) return { providerBudgets: inherited, models: {} };
  const value = stored(row);
  return {
    providerBudgets: { ...inherited, ...stripEmpty(value.providerBudgets) },
    models: value.models,
  };
}

/**
 * The one save path for a project's AI settings (plan phase 3.2): the model
 * section (keys, verified models, rate card, routes, images) and the
 * provider section (Anthropic key, default provider, tiers, registry,
 * budgets, fallback) of the same configuration, in one transaction, models
 * first so a first save creates the row with its key. The actions
 * `openai-configure` and `ai-provider-configure` remain as aliases for one
 * section each.
 */
export const aiConfigurationInput = z
  .object({
    models: z.unknown().optional(),
    providers: z.unknown().optional(),
    // Phase B: organization standard, an own preset or custom settings.
    routing: z.unknown().optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.models !== undefined ||
      v.providers !== undefined ||
      v.routing !== undefined,
    { message: "AI_CONFIGURATION_SECTION_REQUIRED" },
  );

export async function saveAiConfiguration(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
  options: { grantedKey?: boolean } = {},
) {
  const input = aiConfigurationInput.parse(raw);
  let result: ReturnType<typeof publicOpenAiConfiguration> | undefined;
  if (input.models !== undefined)
    result = await saveOpenAiConfiguration(tx, scope, input.models, options);
  if (input.providers !== undefined)
    result = await saveAiProviderConfiguration(tx, scope, input.providers);
  if (input.routing !== undefined)
    result = await saveAiRouting(tx, scope, input.routing);
  return {
    result: result!,
    sections: [
      ...(input.models !== undefined ? ["models"] : []),
      ...(input.providers !== undefined ? ["providers"] : []),
      ...(input.routing !== undefined ? ["routing"] : []),
    ],
  };
}

/** The routing section: `custom` returns to the project's own settings. */
export const aiRoutingInput = z.union([
  projectRoutingSchema,
  z.object({ source: z.literal("custom") }).strict(),
]);

/**
 * Saves how the project chooses its models (phase B). The preset's models
 * and every deviation must be active in the catalog (or verified by the
 * project); a Claude deviation may not use the effort `none`. The saved
 * tiers and task routes stay as they are, so "custom" restores them, and
 * a first save needs a key the project keeps using, as every first save.
 */
export async function saveAiRouting(tx: DbTx, scope: Scope, raw: unknown) {
  authorize(scope, PROJECT_OWN, "OWNER_REQUIRED");
  if (!aiDefaultsEnabled()) throw new DomainError("AI_DEFAULTS_DISABLED", 409);
  const input = aiRoutingInput.parse(raw);
  const current = await configurationRow(tx, scope);
  const currentValue = current ? stored(current) : null;
  if (input.source === "custom") {
    if (!current || !currentValue?.routing)
      return publicOpenAiConfiguration(current);
    const { routing: _r, ...rest } = currentValue;
    const row = await update(tx, scope, current, {
      ...rest,
      updatedBy: scope.userId,
      updatedAt: new Date().toISOString(),
    });
    return publicOpenAiConfiguration(row);
  }
  const known = new Set([
    ...(currentValue?.verifiedModels ?? []),
    ...(await catalogModelIds(tx, scope)),
  ]);
  if (
    input.source === "preset" &&
    presetModels(input.provider, input.level).some((model) => !known.has(model))
  )
    throw new DomainError("PRESET_MODEL_INACTIVE");
  for (const route of Object.values(input.overrides)) {
    if (!known.has(route!.model))
      throw new DomainError("ROUTED_MODEL_NOT_VERIFIED");
    if (
      route!.reasoningEffort === "none" &&
      providerOfModel(route!.model, currentValue?.models) === "anthropic"
    )
      throw new DomainError("ROUTE_EFFORT_UNSUPPORTED");
  }
  if (!current && !(await grantedAnyKey(tx, scope)))
    throw new DomainError("AI_KEY_REQUIRED");
  const base = currentValue ?? {
    ...defaultProviderFields(),
    verifiedModels: [],
    rateCard: {},
    modelRoutes,
    taskRoutes: {},
    imageGeneration: imageGenerationConfigurationSchema.parse({}),
  };
  const next = {
    ...base,
    routing: input,
    updatedBy: scope.userId,
    updatedAt: new Date().toISOString(),
  };
  const row = current
    ? await update(tx, scope, current, next)
    : await create(tx, scope, "openai_configuration", next);
  return publicOpenAiConfiguration(row);
}

export async function saveOpenAiConfiguration(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
  // A granted central connection supplies the key (ADR 0014); the caller checked it.
  options: { grantedKey?: boolean } = {},
) {
  authorize(scope, PROJECT_OWN, "OWNER_REQUIRED");
  const input = openAiConfigurationInput.parse(raw);
  const current = await configurationRow(tx, scope);
  const currentValue = current ? stored(current) : null;
  // A first save ends the environment fallback for OpenAI (and, under key
  // rule v2, for Anthropic too): it needs a key the project keeps using.
  if (
    !current &&
    !input.apiKey &&
    !input.imageApiKey &&
    !options.grantedKey &&
    (aiKeyRuleV2() || !environmentRuntimeConfig().anthropicApiKey) &&
    !(await grantedAnyKey(tx, scope))
  )
    throw new DomainError("OPENAI_API_KEY_REQUIRED");
  assertModelsVerified(
    input,
    currentValue?.defaultProvider ?? environmentRuntimeConfig().defaultProvider,
    await catalogModelIds(tx, scope),
  );
  // A model that leaves the verified list must not stay in a saved Anthropic tier.
  if (
    currentValue?.anthropicTierRoutes &&
    input.verifiedModels.length &&
    Object.values(currentValue.anthropicTierRoutes).some(
      (model) => !input.verifiedModels.includes(model),
    )
  )
    throw new DomainError("ROUTED_MODEL_NOT_VERIFIED");
  const next = {
    ...(currentValue ?? defaultProviderFields()),
    encryptedApiKey: input.apiKey
      ? encrypt(input.apiKey, loadConfig().CREDENTIAL_KEY)
      : currentValue?.encryptedApiKey,
    encryptedImageApiKey: input.imageApiKey
      ? encrypt(input.imageApiKey, loadConfig().CREDENTIAL_KEY)
      : currentValue?.encryptedImageApiKey,
    encryptedAnthropicApiKey: currentValue?.encryptedAnthropicApiKey,
    verifiedModels: input.verifiedModels,
    rateCard: input.rateCard,
    modelRoutes: input.modelRoutes,
    taskRoutes: input.taskRoutes,
    imageGeneration: input.imageGeneration,
    updatedBy: scope.userId,
    updatedAt: new Date().toISOString(),
  };
  const row = current
    ? await update(tx, scope, current, next)
    : await create(tx, scope, "openai_configuration", next);
  return publicOpenAiConfiguration(row);
}

/**
 * Saves the provider fields (Anthropic key, default provider, Anthropic
 * tiers, model registry, provider budgets, fallback). Tier models must be
 * verified; a Claude route may not use the effort `none`. Creating the
 * configuration with an Anthropic key alone is allowed: OpenAI then stays
 * unconfigured until its key is saved.
 */
export async function saveAiProviderConfiguration(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
) {
  authorize(scope, PROJECT_OWN, "OWNER_REQUIRED");
  const input = aiProviderConfigurationInput.parse(raw);
  const current = await configurationRow(tx, scope);
  const currentValue = current ? stored(current) : null;
  const catalog = input.applyAnthropicCatalog ? anthropicSuggestions() : null;
  const verifiedModels = catalog
    ? [
        ...new Set([
          ...(currentValue?.verifiedModels ?? []),
          ...Object.keys(catalog.models),
        ]),
      ]
    : (currentValue?.verifiedModels ?? []);
  const models = catalog
    ? { ...catalog.models, ...input.models }
    : input.models;
  if (verifiedModels.length > 40 || Object.keys(models).length > 40)
    throw new DomainError("MODEL_REGISTRY_LIMIT");
  if (
    input.anthropicTierRoutes &&
    Object.values(input.anthropicTierRoutes).some(
      (model) => !verifiedModels.includes(model),
    )
  )
    throw new DomainError("ROUTED_MODEL_NOT_VERIFIED");
  for (const route of Object.values(currentValue?.taskRoutes ?? {}))
    if (
      route.reasoningEffort === "none" &&
      providerOfModel(route.model, models) === "anthropic"
    )
      throw new DomainError("ROUTE_EFFORT_UNSUPPORTED");
  const encryptedAnthropicApiKey = input.anthropicApiKey
    ? encrypt(input.anthropicApiKey, loadConfig().CREDENTIAL_KEY)
    : input.clearAnthropicApiKey
      ? undefined
      : currentValue?.encryptedAnthropicApiKey;
  if (
    !current &&
    !encryptedAnthropicApiKey &&
    (aiKeyRuleV2()
      ? !(await grantedAnyKey(tx, scope))
      : !environmentRuntimeConfig().anthropicApiKey &&
        !environmentRuntimeConfig().apiKey)
  )
    throw new DomainError("ANTHROPIC_API_KEY_REQUIRED");
  const base = currentValue ?? {
    verifiedModels: [],
    rateCard: {},
    modelRoutes,
    taskRoutes: {},
    imageGeneration: imageGenerationConfigurationSchema.parse({}),
  };
  const rateCard = catalog
    ? { ...catalog.rateCard, ...base.rateCard }
    : base.rateCard;
  if (Object.keys(rateCard).length > 40)
    throw new DomainError("RATE_CARD_LIMIT");
  const next = {
    ...base,
    verifiedModels,
    rateCard,
    encryptedAnthropicApiKey,
    defaultProvider: input.defaultProvider,
    anthropicTierRoutes: input.anthropicTierRoutes,
    models,
    providerBudgets: input.providerBudgets,
    fallback: input.fallback,
    updatedBy: scope.userId,
    updatedAt: new Date().toISOString(),
  };
  const row = current
    ? await update(tx, scope, current, next)
    : await create(tx, scope, "openai_configuration", next);
  return publicOpenAiConfiguration(row);
}
