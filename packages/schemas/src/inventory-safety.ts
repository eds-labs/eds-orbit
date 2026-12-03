import { z } from "zod";
import { richContent } from "./inventory-content.ts";
import { languageCode } from "./project-settings.ts";

const uuid = z.uuid().toLowerCase();
const version = z.int().positive().max(2_147_483_647);
const text = (size: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(size)
    .refine((value) => !value.includes("\0"));
const date = z.iso.date();
const country = z.string().regex(/^[A-Z]{2}$/);
const detail = text(800).nullable();
const timestamp = z.iso.datetime();
export const safetyApplicability = z.enum([
  "unknown",
  "applicable",
  "not_applicable",
]);
export const safetyChannel = z.enum(["internal", "datasheet", "external"]);
export const safetyRules = z.enum([
  "identity",
  "manufacturer",
  "responsible",
  "warning",
  "ce",
  "declaration",
  "released_image",
  "released_declaration",
  "weee",
  "battery",
  "transport",
  "energy",
  "country_restrictions",
  "recalls",
]);
export const safetyRoles = z.enum([
  "manufacturer",
  "importer",
  "authorised_representative",
  "fulfilment_provider",
  "other",
]);
const warningApplicability = z
  .strictObject({ state: safetyApplicability, reason: detail })
  .refine(
    (value) => value.state !== "not_applicable" || value.reason !== null,
    { path: ["reason"] },
  );
const ce = z
  .strictObject({ state: safetyApplicability, reason: detail, marking: detail })
  .refine((value) => value.state === "unknown" || value.reason !== null, {
    path: ["reason"],
  })
  .refine((value) => value.state === "applicable" || value.marking === null, {
    path: ["marking"],
  });
const responsible = z
  .strictObject({
    partnerId: uuid,
    addressId: uuid,
    contactId: uuid,
    role: safetyRoles,
    reason: text(800),
    validFrom: date.nullable(),
    validUntil: date.nullable(),
  })
  .refine(
    (value) =>
      !value.validFrom ||
      !value.validUntil ||
      value.validFrom <= value.validUntil,
    { path: ["validUntil"] },
  );
export const safetySettings = z.strictObject({
  model: text(160).nullable(),
  responsible: responsible.nullable(),
  warningApplicability,
  ce,
});
export const safetySettingsEdit = safetySettings.extend({ version });
export type SafetySettings = z.infer<typeof safetySettings>;

export const safetyWarningEdit = z.strictObject({
  version,
  language: languageCode,
  status: z.enum(["draft", "ready"]),
  body: richContent.nullable(),
  sourceRevisionId: uuid.nullish(),
  source: detail.optional(),
});
export const safetyWarning = z.strictObject({
  id: uuid,
  articleId: uuid,
  language: languageCode,
  revision: version,
  status: z.enum(["draft", "ready"]),
  body: richContent.nullable(),
  sourceRevisionId: uuid.nullable(),
  source: detail,
  recordedAt: timestamp,
  recordedBy: z.string(),
});
export const safetyDeclarationEdit = z.strictObject({
  version,
  assignmentId: uuid,
  fileVersionId: uuid,
  reference: text(160),
  coverage: z.array(uuid).min(1).max(500),
  reviewOn: date.nullable(),
});
export const safetyVersionEdit = z.strictObject({ version });
export const safetyDeclaration = z.strictObject({
  id: uuid,
  ownerArticleId: uuid,
  assignmentId: uuid,
  fileVersionId: uuid,
  reference: z.string(),
  coverage: z.array(uuid),
  reviewOn: date.nullable(),
  archivedAt: timestamp.nullable(),
  title: z.string().nullable(),
  issuer: z.string().nullable(),
  language: languageCode.nullable(),
  issuedOn: date.nullable(),
  validFrom: date.nullable(),
  validUntil: date.nullable(),
  versionLabel: z.string(),
  releaseId: uuid.nullable(),
});
export const safetyProfileEdit = z
  .strictObject({
    key: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/),
    label: text(100),
    baseVersion: version.nullable(),
    market: country,
    language: languageCode,
    channel: safetyChannel,
    rules: z.array(safetyRules).min(1).max(safetyRules.options.length),
    warningLanguages: z.array(languageCode).max(24),
    requireGtin: z.boolean(),
    requireModel: z.boolean(),
    includeComponents: z.boolean(),
  })
  .refine(
    (value) =>
      new Set(value.rules).size === value.rules.length &&
      new Set(value.warningLanguages).size === value.warningLanguages.length,
  );
export const safetyProfile = z.strictObject({
  id: uuid,
  key: z.string(),
  label: z.string(),
  version,
  market: country,
  language: languageCode,
  channel: safetyChannel,
  rules: z.array(safetyRules),
  warningLanguages: z.array(languageCode),
  requireGtin: z.boolean(),
  requireModel: z.boolean(),
  includeComponents: z.boolean(),
});
export const safetyProfileList = z.strictObject({
  items: z.array(safetyProfile),
});
export const safetyContextQuery = z
  .strictObject({
    profileId: uuid.optional(),
    market: country.optional(),
    language: languageCode.optional(),
    channel: safetyChannel.default("internal"),
    orderLineId: uuid.optional(),
    setVersionId: uuid.optional(),
  })
  .refine((value) => !(value.orderLineId && value.setVersionId));
export type SafetyContext = z.infer<typeof safetyContextQuery>;

export const safetyContact = z.strictObject({
  name: z.string(),
  street: z.string().nullable(),
  houseNumber: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  countryCode: z.string().nullable(),
  email: z.string().nullable(),
});
export const safetyIdentity = z.strictObject({
  articleId: uuid,
  name: z.string(),
  sku: z.string(),
  gtin: z.string().nullable(),
  mpn: z.string().nullable(),
  articleType: z.string(),
  model: z.string().nullable(),
  variant: z
    .strictObject({
      groupId: uuid,
      options: z.array(z.strictObject({ optionId: uuid, label: z.string() })),
    })
    .nullable(),
  image: z
    .strictObject({
      assignmentId: uuid,
      versionId: uuid,
      releaseId: uuid.nullable(),
    })
    .nullable(),
});
export const safetyAssessmentIssue = z.strictObject({
  code: z.string(),
  articleId: uuid,
  field: z.string(),
  language: languageCode.optional(),
  sourceId: uuid.optional(),
});
const safetyAssessmentProduct = z.strictObject({
  identity: safetyIdentity,
  regulatory: z
    .strictObject({
      weee: z.array(z.string()).optional(),
      battery: z.array(z.string()).optional(),
      transport: z.array(z.string()).optional(),
      energy: z.array(z.string()).optional(),
    })
    .optional(),
  manufacturer: safetyContact.nullable(),
  responsible: safetyContact.nullable(),
  ce: z.strictObject({
    state: safetyApplicability,
    marking: z.string().nullable(),
  }),
  warningApplicability: safetyApplicability,
  warnings: z.array(
    z.strictObject({
      revisionId: uuid,
      revision: version,
      language: languageCode,
      text: z.string(),
    }),
  ),
  declarations: z.array(
    z.strictObject({
      id: uuid,
      fileVersionId: uuid,
      reference: z.string(),
      title: z.string().nullable(),
      versionLabel: z.string(),
      releaseId: uuid.nullable(),
    }),
  ),
});
const safetyContactRevision = z.strictObject({
  partnerId: uuid,
  partnerVersion: version,
  addressId: uuid.nullable(),
  contactId: uuid.nullable(),
});
const safetySourceRevision = z.strictObject({
  articleId: uuid,
  articleVersion: version,
  settingsRecordedAt: timestamp.nullable(),
  manufacturer: safetyContactRevision
    .extend({ manufacturerId: uuid, manufacturerVersion: version })
    .nullable(),
  responsible: safetyContactRevision.nullable(),
});
export const productSafetyAssessment = z.strictObject({
  articleId: uuid,
  market: country.nullable(),
  language: languageCode.nullable(),
  channel: safetyChannel,
  profile: safetyProfile.nullable(),
  status: z.enum(["complete", "incomplete", "not_checked"]),
  evaluatedAt: timestamp,
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  issues: z.array(safetyAssessmentIssue),
  sourceRevisions: z.array(safetySourceRevision),
  product: safetyAssessmentProduct.nullable(),
  items: z.array(safetyAssessmentProduct),
  set: z
    .strictObject({
      versionId: uuid,
      version,
      orderLineId: uuid.nullable(),
      componentIds: z.array(uuid),
    })
    .nullable(),
  history: z.enum(["current_article", "current_assessment_of_order"]),
});
export type ProductSafetyAssessment = z.infer<typeof productSafetyAssessment>;
export const safetyArticle = z.strictObject({
  articleId: uuid,
  version,
  groupId: uuid.nullable(),
  identity: safetyIdentity,
  manufacturer: z.strictObject({ id: uuid, party: safetyContact }).nullable(),
  resolvedResponsible: safetyContact.nullable(),
  settings: safetySettings,
  settingsHistory: z.array(
    z.strictObject({
      id: uuid,
      articleVersion: version,
      settings: safetySettings,
      recordedAt: timestamp,
      recordedBy: z.string(),
    }),
  ),
  updatedAt: timestamp.nullable(),
  updatedBy: z.string().nullable(),
  warnings: z.array(safetyWarning),
  warningSources: z.array(safetyWarning),
  declarations: z.array(safetyDeclaration),
  media: z.array(
    z.strictObject({
      assignmentId: uuid,
      fileVersionId: uuid,
      versionLabel: z.string(),
      title: z.string().nullable(),
      issuer: z.string().nullable(),
      language: languageCode.nullable(),
      ownerKind: z.enum(["articles", "variant-groups"]),
      ownerId: uuid,
      releaseId: uuid.nullable(),
    }),
  ),
  profiles: z.array(safetyProfile),
  languages: z.array(languageCode),
  defaultLanguage: languageCode,
});
export type SafetyArticle = z.infer<typeof safetyArticle>;
export const safetyParties = z.strictObject({
  items: z.array(
    z.strictObject({
      id: uuid,
      name: z.string(),
      addresses: z.array(
        z.strictObject({
          id: uuid,
          street: z.string(),
          houseNumber: z.string().nullable(),
          postalCode: z.string(),
          city: z.string(),
          countryCode: z.string(),
        }),
      ),
      contacts: z.array(
        z.strictObject({
          id: uuid,
          name: z.string().nullable(),
          email: z.string().nullable(),
          kind: z.string(),
        }),
      ),
    }),
  ),
});
export const safetyPartyQuery = z.strictObject({
  q: z
    .string()
    .trim()
    .max(160)
    .refine((value) => !value.includes("\0"))
    .default(""),
});
