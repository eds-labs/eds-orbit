import { z } from "zod";
import { safetyApplicability } from "./inventory-safety.ts";

const uuid = z.uuid().toLowerCase();
const version = z.int().positive();
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\0-\x1f\x7f]+$/u);
const country = z.string().regex(/^[A-Z]{2}$/u);
const exact = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,9})?$/);
const day = z.iso.date();
const time = z.iso.datetime();
const designation = z
  .strictObject({
    state: safetyApplicability,
    reason: text(400).nullable(),
  })
  .refine(
    (value) => value.state !== "not_applicable" || value.reason !== null,
    { path: ["reason"] },
  );

const proof = z.strictObject({ assignmentId: uuid, fileVersionId: uuid });
const role = z.enum([
  "producer",
  "authorised_representative",
  "importer",
  "other",
]);
const scope = z.strictObject({ brand: text(120), equipment: text(160) });
const verification = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("manual"), source: text(400) }),
  z.strictObject({
    kind: z.literal("externally_checked"),
    source: text(400),
    checkedOn: day,
    registerReference: text(400),
  }),
]);

export const weeeRegistrationData = z
  .strictObject({
    holderId: uuid,
    market: country,
    system: z.enum(["de_ear", "other"]),
    authority: text(140),
    number: text(100),
    role,
    scopes: z.array(scope).min(1).max(40),
    validFrom: day.nullable(),
    validUntil: day.nullable(),
    verification,
    evidence: proof.nullable(),
  })
  .superRefine((row, ctx) => {
    if (
      row.system === "de_ear" &&
      (row.market !== "DE" || !/^(?:DE ?)?[0-9]{8}$/u.test(row.number))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["number"],
        message: "Expected eight digits, optionally prefixed with DE",
      });
    }
    if (row.validFrom && row.validUntil && row.validUntil < row.validFrom) {
      ctx.addIssue({
        code: "custom",
        path: ["validUntil"],
        message: "The end precedes the start",
      });
    }
    if (
      new Set(
        row.scopes.map((item) =>
          JSON.stringify([
            item.brand.toLowerCase(),
            item.equipment.toLowerCase(),
          ]),
        ),
      ).size !== row.scopes.length
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["scopes"],
        message: "Repeated registration coverage",
      });
    }
  });
export const weeeRegistrationEdit = z
  .strictObject({
    version,
    registrationId: uuid.optional(),
    registrationRevision: version.optional(),
    data: weeeRegistrationData,
  })
  .refine(
    (value) =>
      Boolean(value.registrationId) === Boolean(value.registrationRevision),
  );

export const weeeLink = z.strictObject({
  registrationId: uuid,
  market: country,
  holderId: uuid,
  role,
  brand: text(120),
  equipment: text(160),
});

const batteryApplicability = z
  .strictObject({
    state: z.enum([...safetyApplicability.options, "not_present"]),
    reason: text(400).nullable(),
  })
  .refine(
    (value) => value.state !== "not_applicable" || value.reason !== null,
    { path: ["reason"] },
  );

export const batteryFacts = z.strictObject({
  energy: z
    .strictObject({ value: exact, unit: z.enum(["Wh", "kWh"]) })
    .nullable(),
  capacity: z
    .strictObject({ value: exact, unit: z.enum(["mAh", "Ah"]) })
    .nullable(),
  voltage: z
    .strictObject({ value: exact, unit: z.enum(["mV", "V"]) })
    .nullable(),
  mass: z.strictObject({ value: exact, unit: z.enum(["g", "kg"]) }).nullable(),
  lithiumContent: z
    .strictObject({ value: exact, unit: z.enum(["mg", "g"]) })
    .nullable(),
});
export const batteryConfiguration = z.strictObject({
  placement: z.enum(["battery", "contained", "supplied"]),
  category: z.enum([
    "portable",
    "sli",
    "lmt",
    "ev",
    "industrial",
    "undetermined",
  ]),
  chemistry: text(120),
  count: z.int().positive().max(100_000),
  facts: batteryFacts,
  status: z.enum(["draft", "ready"]),
  source: text(400),
  evidence: proof.nullable(),
});
export const transportMode = z.enum([
  "road",
  "rail",
  "air",
  "sea",
  "inland_waterway",
]);
export const transportClass = z
  .strictObject({
    mode: transportMode,
    rulebook: text(80),
    ruleVersion: text(80),
    status: z.enum(["draft", "ready"]),
    unNumber: z
      .string()
      .regex(/^UN[0-9]{4}$/u)
      .nullable(),
    shippingName: text(160).nullable(),
    hazardClass: text(40).nullable(),
    subsidiaryRisk: text(80).nullable(),
    packingGroup: z.enum(["I", "II", "III", "not_applicable"]).nullable(),
    packingGroupReason: text(200).nullable(),
    basis: z
      .strictObject({
        value: exact,
        unit: z.enum(["g", "kg", "mL", "L"]),
      })
      .nullable(),
    source: text(400),
    evidence: proof.nullable(),
  })
  .refine(
    (row) =>
      row.packingGroup !== "not_applicable" || row.packingGroupReason !== null,
    {
      path: ["packingGroupReason"],
    },
  );

export const energyScheme = z
  .strictObject({
    productGroup: text(120),
    scale: text(100),
    ruleVersion: text(100),
    classes: z.array(text(20)).min(1).max(32),
  })
  .refine((value) => new Set(value.classes).size === value.classes.length, {
    path: ["classes"],
  });

export const energyClassification = z
  .strictObject({
    scheme: energyScheme,
    rating: text(20),
    status: z.enum(["draft", "ready"]),
    label: proof.nullable(),
    productSheet: proof.nullable(),
    eprelReference: z
      .url()
      .max(400)
      .refine((value) => {
        const url = new URL(value);
        return (
          url.protocol === "https:" &&
          url.hostname === "eprel.ec.europa.eu" &&
          !url.port &&
          !url.username &&
          !url.password
        );
      })
      .nullable(),
    consumption: z
      .strictObject({
        metric: text(120),
        value: exact,
        unit: text(40),
        basis: text(120),
      })
      .nullable(),
    source: text(400),
  })
  .refine((value) => value.scheme.classes.includes(value.rating), {
    path: ["rating"],
  });

export const technicalData = z
  .strictObject({
    weee: designation.extend({ links: z.array(weeeLink).max(40) }),
    battery: batteryApplicability.extend({
      configurations: z.array(batteryConfiguration).max(24),
    }),
    transport: designation.extend({
      requireForDispatch: z.boolean(),
      declarations: z.array(transportClass).max(5),
    }),
    energy: designation.extend({
      classification: energyClassification.nullable(),
    }),
  })
  .superRefine((value, ctx) => {
    if (
      new Set(value.transport.declarations.map((row) => row.mode)).size !==
      value.transport.declarations.length
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["transport", "declarations"],
        message: "Use one current declaration per transport mode",
      });
    }
    if (
      new Set(
        value.weee.links.map((row) =>
          JSON.stringify([
            row.registrationId,
            row.brand.toLowerCase(),
            row.equipment.toLowerCase(),
          ]),
        ),
      ).size !== value.weee.links.length
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["weee", "links"],
        message: "Repeated registration assignment",
      });
    }
  });
export const technicalEdit = z.strictObject({ version, data: technicalData });
export const registrationView = z.strictObject({
  id: uuid,
  revision: version,
  holderName: z.string(),
  recordedAt: time,
  data: weeeRegistrationData,
});
export const technicalSafetyView = z.strictObject({
  revision: uuid.nullable(),
  recordedAt: time.nullable(),
  recordedBy: z.string().nullable(),
  data: technicalData,
  registrations: z.array(registrationView),
  media: z.array(
    proof.extend({
      title: z.string(),
      versionLabel: z.string(),
      kind: z.enum(["document", "image"]),
      ownerKind: z.enum(["articles", "variant-groups"]),
      ownerId: uuid,
    }),
  ),
});

export type TechnicalData = z.infer<typeof technicalData>;
export type TechnicalSafetyView = z.infer<typeof technicalSafetyView>;
export type WeeeRegistrationEdit = z.infer<typeof weeeRegistrationEdit>;
export type WeeeRegistrationData = z.infer<typeof weeeRegistrationData>;
export type TechnicalRule = "weee" | "battery" | "transport" | "energy";
export type TechnicalProjection = Partial<Record<TechnicalRule, string[]>>;

export const emptyTechnicalData: TechnicalData = {
  weee: { state: "unknown", reason: null, links: [] },
  battery: { state: "unknown", reason: null, configurations: [] },
  transport: {
    state: "unknown",
    reason: null,
    requireForDispatch: false,
    declarations: [],
  },
  energy: { state: "unknown", reason: null, classification: null },
};
