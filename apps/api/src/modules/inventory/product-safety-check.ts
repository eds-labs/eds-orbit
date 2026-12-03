import { createHash } from "node:crypto";
import { plainText } from "../../../../../packages/content-doc/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import {
  isInventoryCode,
  isValidGtin,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  ProductSafetyAssessment,
  SafetyContext,
} from "../../../../../packages/schemas/src/inventory-safety.ts";
import { DomainError } from "../../shared.ts";
import { registeredOrderProductReference } from "../../platform/modules/contributions.ts";
import { projectDay } from "./article-master.ts";
import { activeBundleVersion } from "./bundles.ts";
import { contentLanguages } from "./localized-content.ts";
import {
  euMemberStates,
  requireRow,
  safetyProfiles,
  safetySource,
  tenant,
  validEmail,
  warningView,
} from "./product-safety-data.ts";
import { requireInventoryAccess } from "./service.ts";
import { assessTechnicalSafety } from "./regulatory-technical.ts";
import { evaluateRestrictions } from "./regulatory-rules.ts";

type Source = Awaited<ReturnType<typeof safetySource>>;
type Issue = ProductSafetyAssessment["issues"][number];
type Profile = NonNullable<ProductSafetyAssessment["profile"]>;
type Subject = NonNullable<ProductSafetyAssessment["product"]>;

async function setFor(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  context: SafetyContext,
  isBundle: boolean,
) {
  const where = tenant(scope);
  if (context.orderLineId) {
    const resolve = requireRow(registeredOrderProductReference("sales"));
    const reference = await resolve(tx, scope, context.orderLineId);
    if (reference.articleId !== articleId)
      throw new DomainError("NOT_FOUND", 404);
    return reference.set
      ? { ...reference.set, orderLineId: context.orderLineId }
      : null;
  }
  if (!isBundle && !context.setVersionId) return null;
  const version = context.setVersionId
    ? requireRow(
        await tx.inventorySetVersion.findFirst({
          where: {
            ...where,
            articleId,
            id: context.setVersionId,
            validFrom: { not: null },
          },
        }),
      )
    : await activeBundleVersion(tx, scope, articleId);
  if (!version) return null;
  const items = await tx.inventorySetComponent.findMany({
    where: { ...where, versionId: version.id },
    select: { articleId: true },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  });
  return {
    versionId: version.id,
    version: version.version,
    orderLineId: null,
    componentIds: items.map((item) => item.articleId),
  };
}

function completeContact(party: Subject["manufacturer"]) {
  return Boolean(
    party &&
    party.name.trim() &&
    party.street?.trim() &&
    party.postalCode?.trim() &&
    party.city?.trim() &&
    party.countryCode &&
    isErpCountryCode(party.countryCode) &&
    validEmail(party.email),
  );
}

function availableOn(
  value: { validFrom: string | null; validUntil: string | null },
  now: string,
) {
  return (
    (!value.validFrom || value.validFrom <= now) &&
    (!value.validUntil || value.validUntil >= now)
  );
}

function evaluate(
  source: Source,
  profile: Profile,
  configuredLanguages: string[],
  now: string,
) {
  const { identity, settings, maker } = source;
  const { articleId } = identity;
  const issues: Issue[] = [];
  const issue = (
    code: string,
    field: string,
    extra?: Pick<Issue, "sourceId" | "language">,
  ) => issues.push({ code, articleId, field, ...extra });

  const latestWarnings = new Map<string, ReturnType<typeof warningView>>();
  for (const row of source.warnings) {
    if (!latestWarnings.has(row.language))
      latestWarnings.set(row.language, warningView(row));
  }
  const warningText = (language: string) => {
    const row = latestWarnings.get(language);
    if (row?.status !== "ready" || !row.body) return null;
    const value = plainText(row.body);
    return value.trim()
      ? { revisionId: row.id, revision: row.revision, language, text: value }
      : null;
  };
  const makerContact = maker?.active
    ? (source.manufacturer?.party ?? null)
    : null;
  const designation = settings.responsible;
  const responsibleContact =
    designation &&
    availableOn(designation, now) &&
    source.designated?.party.countryCode &&
    euMemberStates.has(source.designated.party.countryCode)
      ? source.designated.party
      : null;
  const eligibleDocuments = source.declarations.filter(
    (doc) =>
      doc.coverage.includes(articleId) &&
      doc.usable &&
      doc.title?.trim() &&
      doc.issuer?.trim() &&
      doc.language &&
      availableOn(doc, now) &&
      (!doc.issuedOn || doc.issuedOn <= now),
  );

  for (const rule of profile.rules) {
    switch (rule) {
      case "identity":
        if (
          !isInventoryCode(identity.sku.trim()) ||
          !identity.name.trim() ||
          (identity.variant && !identity.variant.options.length)
        )
          issue("IDENTITY_INCOMPLETE", "identity");
        if (profile.requireGtin) {
          if (!identity.gtin?.trim()) issue("GTIN_MISSING", "identity");
          else if (!isValidGtin(identity.gtin))
            issue("GTIN_INVALID", "identity");
        }
        if (
          profile.requireModel &&
          !identity.model?.trim() &&
          !identity.mpn?.trim()
        )
          issue("MODEL_MISSING", "identity");
        break;
      case "manufacturer":
        if (!completeContact(makerContact))
          issue(
            "MANUFACTURER_CONTACT_INCOMPLETE",
            "manufacturer",
            maker ? { sourceId: maker.id } : undefined,
          );
        break;
      case "responsible":
        if (!completeContact(responsibleContact))
          issue(
            designation
              ? "RESPONSIBLE_CONTACT_INCOMPLETE"
              : "RESPONSIBLE_DESIGNATION_MISSING",
            "responsible",
            designation ? { sourceId: designation.partnerId } : undefined,
          );
        break;
      case "warning":
        if (settings.warningApplicability.state === "unknown")
          issue("WARNING_APPLICABILITY_UNKNOWN", "warnings");
        for (const language of new Set([
          profile.language,
          ...profile.warningLanguages,
        ])) {
          if (!configuredLanguages.includes(language))
            issue("WARNING_LANGUAGE_NOT_CONFIGURED", "warnings", { language });
          if (
            settings.warningApplicability.state === "applicable" &&
            !warningText(language)
          )
            issue("WARNING_LANGUAGE_MISSING", "warnings", {
              language,
              sourceId: latestWarnings.get(language)?.id,
            });
        }
        break;
      case "ce":
        if (settings.ce.state === "applicable" && !settings.ce.marking)
          issue("CE_MARKING_MISSING", "ce");
        break;
      case "declaration":
        if (settings.ce.state === "applicable" && !eligibleDocuments.length)
          issue("DECLARATION_MISSING", "declarations");
        break;
      case "released_declaration":
        if (
          settings.ce.state === "applicable" &&
          !eligibleDocuments.some(({ releaseId }) => releaseId)
        )
          issue("DECLARATION_RELEASE_MISSING", "declarations");
        break;
      case "released_image":
        if (!identity.image?.releaseId)
          issue(
            "IMAGE_RELEASE_MISSING",
            "identity",
            identity.image
              ? { sourceId: identity.image.assignmentId }
              : undefined,
          );
        break;
    }
  }
  if (
    settings.ce.state === "unknown" &&
    profile.rules.some(
      (rule) =>
        rule === "ce" ||
        rule === "declaration" ||
        rule === "released_declaration",
    )
  )
    issue("CE_APPLICABILITY_UNKNOWN", "ce");

  const warning =
    settings.warningApplicability.state === "applicable"
      ? warningText(profile.language)
      : null;
  const external = profile.channel === "external";
  const product: Subject = {
    identity: {
      ...identity,
      image: external && !identity.image?.releaseId ? null : identity.image,
    },
    manufacturer: makerContact,
    responsible: responsibleContact,
    warnings: warning ? [warning] : [],
    warningApplicability: settings.warningApplicability.state,
    ce: { state: settings.ce.state, marking: settings.ce.marking },
    declarations: eligibleDocuments
      .filter(({ releaseId }) => !external || releaseId)
      .map((doc) => ({
        id: doc.id,
        reference: doc.reference,
        fileVersionId: doc.fileVersionId,
        title: doc.title,
        versionLabel: doc.versionLabel,
        releaseId: doc.releaseId,
      })),
  };
  return {
    issues,
    product,
    revisions: {
      articleId,
      articleVersion: source.version,
      settingsRecordedAt: source.row?.updatedAt.toISOString() ?? null,
      manufacturer:
        maker && source.manufacturer
          ? {
              manufacturerId: maker.id,
              manufacturerVersion: maker.version,
              partnerId: maker.partnerId,
              ...source.manufacturer.revision,
            }
          : null,
      responsible:
        designation && source.designated
          ? { partnerId: designation.partnerId, ...source.designated.revision }
          : null,
    },
    sources: {
      articleVersion: source.version,
      settings: source.settings,
      manufacturer: source.manufacturer,
      maker,
      designation: source.designated,
      warnings: [...latestWarnings.values()],
      declarations: source.declarations,
    },
  };
}

export async function assessProductSafety(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  context: SafetyContext,
): Promise<ProductSafetyAssessment> {
  await requireInventoryAccess(tx, scope);
  const article = requireRow(
    await tx.inventoryArticle.findFirst({
      where: { ...tenant(scope), id: articleId },
      select: { articleType: true },
    }),
  );
  const config = await contentLanguages(tx, scope);
  const { items: profiles } = await safetyProfiles(tx, scope);
  const profile = profiles.find(({ id }) => id === context.profileId) ?? null;
  const isBundle = article.articleType === "bundle";
  const set = await setFor(tx, scope, articleId, context, isBundle);
  const issues: Issue[] = [];
  const base = {
    articleId,
    market: context.market ?? null,
    language: context.language ?? null,
    channel: context.channel,
    profile,
    set,
    history: context.orderLineId
      ? ("current_assessment_of_order" as const)
      : ("current_article" as const),
  };
  const evaluatedAt = new Date().toISOString();
  const versioned = (
    view: Omit<ProductSafetyAssessment, "evaluatedAt" | "revision">,
    sources?: unknown,
  ) => ({
    ...view,
    evaluatedAt,
    revision: createHash("sha256")
      .update(JSON.stringify({ view, sources }))
      .digest("hex"),
  });
  if (!context.market || !isErpCountryCode(context.market) || !context.language)
    issues.push({
      code: "SAFETY_CONTEXT_REQUIRED",
      articleId,
      field: "context",
    });
  if (context.language && !config.languages.includes(context.language))
    issues.push({
      code: "LANGUAGE_NOT_CONFIGURED",
      articleId,
      field: "context",
      language: context.language,
    });
  if (!profile || !profile.rules.length)
    issues.push({
      code: context.profileId ? "PROFILE_NOT_FOUND" : "PROFILE_REQUIRED",
      articleId,
      field: "profile",
    });
  if (
    profile &&
    (profile.market !== context.market ||
      profile.language !== context.language ||
      profile.channel !== context.channel)
  )
    issues.push({
      code: "PROFILE_CONTEXT_MISMATCH",
      articleId,
      field: "profile",
      sourceId: profile.id,
    });
  if (!profile || issues.length)
    return versioned({
      ...base,
      status: "not_checked",
      issues,
      product: null,
      sourceRevisions: [],
      items: [],
    });

  const period = await projectDay(tx, scope);
  const componentIds = profile.includeComponents
    ? [...new Set(set?.componentIds ?? [])]
    : [];
  const sources = await Promise.all(
    [articleId, ...componentIds].map((id) =>
      safetySource(tx, scope, id, profile.language, config.defaultLanguage),
    ),
  );
  const at = new Date(evaluatedAt);
  const subjectIds = sources.map(({ identity }) => identity.articleId);
  const policy = profile.rules.some(
    (rule) => rule === "recalls" || rule === "country_restrictions",
  )
    ? await evaluateRestrictions(
        tx,
        scope,
        subjectIds,
        "accept",
        profile.market,
        at,
      )
    : null;
  const [checked, ...components] = await Promise.all(
    sources.map(async (source) => {
      const checked = evaluate(source, profile, config.languages, period);
      const id = source.identity.articleId;
      const technical = await assessTechnicalSafety(tx, scope, id, {
        ...profile,
        at,
      });
      checked.issues.push(...technical.issues);
      const country = profile.rules.includes("country_restrictions");
      const recalls = profile.rules.includes("recalls");
      if (country && policy && !policy.required.has(id))
        checked.issues.push({
          code: "PRODUCT_COUNTRY_RULE_NOT_CONFIGURED",
          articleId: id,
          field: "country_restrictions",
        });
      for (const issue of policy?.issues ?? []) {
        if (issue.articleId !== id) continue;
        const isRecall = issue.code === "PRODUCT_RECALL_HOLD";
        if ((isRecall && recalls) || (!isRecall && country))
          checked.issues.push({
            ...issue,
            field: isRecall ? "recalls" : "country_restrictions",
          });
      }
      return {
        ...checked,
        product: {
          ...checked.product,
          ...(Object.keys(technical.projection).length
            ? { regulatory: technical.projection }
            : {}),
        },
        sources: { ...checked.sources, technical: technical.revision },
      };
    }),
  );
  if (profile.includeComponents && isBundle && !set)
    issues.push({ code: "SET_VERSION_MISSING", articleId, field: "set" });
  issues.push(
    ...checked!.issues,
    ...components.flatMap((component) => component.issues),
  );
  return versioned(
    {
      ...base,
      status: issues.length ? "incomplete" : "complete",
      issues,
      sourceRevisions: [checked!, ...components].map(
        (component) => component.revisions,
      ),
      product: checked!.product,
      items: components.map((component) => component.product),
    },
    {
      subjects: [
        checked!.sources,
        ...components.map((component) => component.sources),
      ],
      policy: policy?.revisions,
    },
  );
}
