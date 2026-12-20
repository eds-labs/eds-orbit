import { createHash } from "node:crypto";

export type VatRateKind = "standard" | "reduced" | "special";

type Labels = { de: string; en: string };
type RateDefinition = readonly [
  basisPoints: number,
  category: VatRateKind,
  description?: Labels,
  effectiveFrom?: string,
];
type CountryDefinition = readonly [
  countryCode: string,
  standard: number,
  reduced: readonly RateDefinition[],
  sourceUrl?: string,
  standardFrom?: string,
];

const eu =
  "https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm";
const tedb = "https://ec.europa.eu/taxation_customs/tedb/index.html";
const auditedOn = "2026-12-20";

const label = (de: string, en: string): Labels => ({ de, en });
const reduced = (
  basisPoints: number,
  description?: Labels,
  effectiveFrom?: string,
): RateDefinition => [basisPoints, "reduced", description, effectiveFrom];
const special = (
  basisPoints: number,
  description?: Labels,
  effectiveFrom?: string,
): RateDefinition => [basisPoints, "special", description, effectiveFrom];

// The Commission country overview lists national rates, with the national tax
// authorities taking precedence for published changes. Regional rates do not
// apply to the country as a whole and are excluded from this country catalogue.
const definitions: readonly CountryDefinition[] = [
  [
    "AT",
    2000,
    [
      reduced(
        1000,
        label(
          "Beispielsweise Bücher, Beherbergung und bestimmte Lebensmittel",
          "For example books, accommodation and certain foods",
        ),
      ),
      reduced(
        1300,
        label(
          "Beispielsweise lebende Pflanzen und bestimmte Kulturleistungen",
          "For example live plants and certain cultural services",
        ),
      ),
      special(
        490,
        label(
          "Bestimmte Grundnahrungsmittel gemäß Anlage 3 UStG",
          "Specified staple foods under annex 3 of the Austrian VAT Act",
        ),
        "2026-07-01",
      ),
    ],
    "https://www.usp.gv.at/themen/steuern-finanzen/umsatzsteuer-ueberblick/steuersaetze-und-steuerbefreiungen-der-umsatzsteuer.html",
    "1984-01-01",
  ],
  ["BE", 2100, [reduced(600), reduced(1200)]],
  ["BG", 2000, [reduced(900)]],
  [
    "CH",
    810,
    [
      reduced(
        260,
        label(
          "Beispielsweise Lebensmittel und Medikamente",
          "For example food and medicines",
        ),
        "2024-01-01",
      ),
      special(380, label("Beherbergung", "Accommodation"), "2024-01-01"),
    ],
    "https://www.estv.admin.ch/de/mwst-steuersaetze-schweiz",
    "2024-01-01",
  ],
  ["CY", 1900, [reduced(500), reduced(900), special(300)]],
  ["CZ", 2100, [reduced(1200), special(0)]],
  [
    "DE",
    1900,
    [
      reduced(
        700,
        label(
          "Waren und Leistungen nach § 12 Abs. 2 UStG",
          "Goods and services under section 12(2) of the German VAT Act",
        ),
      ),
      special(
        0,
        label(
          "Bestimmte Photovoltaikanlagen nach § 12 Abs. 3 UStG",
          "Certain photovoltaic installations under section 12(3) of the German VAT Act",
        ),
        "2023-01-01",
      ),
    ],
    "https://www.gesetze-im-internet.de/ustg_1980/__12.html",
    "2021-01-01",
  ],
  ["DK", 2500, [special(0)]],
  [
    "EE",
    2400,
    [
      reduced(
        900,
        label(
          "Beispielsweise Presseveröffentlichungen",
          "For example press publications",
        ),
        "2025-01-01",
      ),
      reduced(1300, label("Beherbergung", "Accommodation"), "2025-01-01"),
    ],
    "https://www.emta.ee/en/business-client/taxes-and-payment/value-added-tax",
    "2025-07-01",
  ],
  ["ES", 2100, [reduced(1000), special(400)]],
  [
    "FI",
    2550,
    [
      reduced(
        1000,
        label("Zeitungen und Zeitschriften", "Newspapers and magazines"),
      ),
      reduced(
        1350,
        label(
          "Beispielsweise Lebensmittel, Bücher und Personenbeförderung",
          "For example food, books and passenger transport",
        ),
        "2026-01-01",
      ),
    ],
    "https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/rates-of-vat/",
    "2024-09-01",
  ],
  ["FR", 2000, [reduced(550), reduced(1000), special(210)]],
  [
    "GB",
    2000,
    [
      reduced(
        500,
        label(
          "Beispielsweise Kindersitze und Haushaltsenergie",
          "For example children's car seats and domestic energy",
        ),
      ),
      special(
        0,
        label(
          "Beispielsweise bestimmte Lebensmittel und Kinderkleidung",
          "For example certain food and children's clothing",
        ),
      ),
    ],
    "https://www.gov.uk/vat-rates",
    "2011-01-04",
  ],
  [
    "GR",
    2400,
    [reduced(600), reduced(1300), special(400)],
    "https://www.aade.gr/en/services-information/useful-guides/commencement-business-activity/basic-vat-rates",
    "2016-06-01",
  ],
  ["HR", 2500, [reduced(500), reduced(1300)]],
  ["HU", 2700, [reduced(500), reduced(1800)]],
  [
    "IE",
    2300,
    [reduced(900), reduced(1350), special(480, label("Vieh", "Livestock"))],
    "https://www.revenue.ie/en/vat/vat-rates/search-vat-rates/current-vat-rates.aspx",
    "2021-03-01",
  ],
  ["IT", 2200, [reduced(500), reduced(1000), special(400)]],
  [
    "LT",
    2100,
    [
      reduced(500),
      reduced(
        1200,
        label("Beispielsweise Beherbergung", "For example accommodation"),
        "2026-01-01",
      ),
    ],
    "https://www.vmi.lt/evmi/pvm-tarifai?lang=en",
  ],
  ["LU", 1700, [reduced(800), special(300), special(1400)]],
  ["LV", 2100, [reduced(500), reduced(1200)]],
  ["MT", 1800, [reduced(500), reduced(700), special(1200)]],
  ["NL", 2100, [reduced(900)]],
  [
    "NO",
    2500,
    [
      reduced(
        1200,
        label(
          "Beispielsweise Personenbeförderung und Beherbergung",
          "For example passenger transport and accommodation",
        ),
      ),
      reduced(
        1500,
        label(
          "Lebensmittel sowie Wasser- und Abwasserleistungen",
          "Food and water and wastewater services",
        ),
      ),
    ],
    "https://www.skatteetaten.no/en/Rates/Value-added-tax/",
  ],
  ["PL", 2300, [reduced(500), reduced(800)]],
  ["PT", 2300, [reduced(600), reduced(1300)]],
  [
    "RO",
    2100,
    [
      reduced(
        1100,
        label("Unter anderem bestimmte Lebensmittel", "Including certain food"),
        "2025-08-01",
      ),
    ],
    "https://static.anaf.ro/static/10/Iasi/material_informativ_17-12-2025.pdf",
    "2025-08-01",
  ],
  [
    "SE",
    2500,
    [
      reduced(600, label("Beispielsweise Bücher", "For example books")),
      reduced(
        1200,
        label(
          "Beispielsweise Hotel- und Restaurantleistungen",
          "For example hotels and restaurants",
        ),
      ),
    ],
    "https://www.skatteverket.se/foretag/moms/saljavarorochtjanster/momssatserochundantagfranmoms.4.58d555751259e4d66168000409.html",
  ],
  ["SI", 2200, [reduced(500), reduced(950)]],
  [
    "SK",
    2300,
    [
      reduced(
        500,
        label(
          "Bestimmte Waren nach § 27",
          "Specified supplies under section 27",
        ),
        "2025-01-01",
      ),
      reduced(
        1900,
        label(
          "Bestimmte Waren und Leistungen nach § 27",
          "Specified goods and services under section 27",
        ),
        "2025-01-01",
      ),
    ],
    "https://www.financnasprava.sk/sk/podnikatelia/dane/dan-z-pridanej-hodnoty/sadzby-dane/",
    "2025-01-01",
  ],
];

const labels: Record<VatRateKind, Labels> = {
  standard: label("Nationaler Regelsatz", "National standard rate"),
  reduced: label(
    "Ermäßigter Satz für die in der Quelle ausgewiesenen Waren und Leistungen",
    "Reduced rate for the goods and services specified by the source",
  ),
  special: label(
    "Sondersatz für die in der Quelle ausgewiesenen Waren und Leistungen",
    "Special rate for the goods and services specified by the source",
  ),
};

// Representative categories from the TEDB national entries, rather than a
// product classification. The source retains the exact exemptions and scope.
const examples: Record<string, Labels> = {
  "BE:600": label(
    "Beispielsweise bestimmte Lebensmittel und Arzneimittel",
    "For example certain food and medicines",
  ),
  "BE:1200": label(
    "Beispielsweise bestimmte Restaurantleistungen",
    "For example certain restaurant services",
  ),
  "BG:900": label("Beispielsweise Beherbergung", "For example accommodation"),
  "CY:300": label(
    "Beispielsweise Bücher und Zeitschriften",
    "For example books and journals",
  ),
  "CY:500": label(
    "Beispielsweise bestimmte Lebensmittel und Kindersitze",
    "For example certain food and child car seats",
  ),
  "CY:900": label(
    "Beispielsweise Beherbergung und Restaurantleistungen",
    "For example accommodation and restaurant services",
  ),
  "CZ:0": label("Beispielsweise bestimmte Bücher", "For example certain books"),
  "CZ:1200": label(
    "Beispielsweise bestimmte Lebensmittel und Beherbergung",
    "For example certain food and accommodation",
  ),
  "ES:400": label(
    "Besonders ermäßigter Satz für ausgewählte Lieferungen",
    "Super-reduced rate for selected supplies",
  ),
  "ES:1000": label(
    "Beispielsweise bestimmte Lebensmittel und Restaurantleistungen",
    "For example certain food and restaurant services",
  ),
  "FR:210": label(
    "Beispielsweise bestimmte Presseerzeugnisse und Arzneimittel",
    "For example certain press publications and medicines",
  ),
  "FR:550": label(
    "Beispielsweise bestimmte Lebensmittel und Bücher",
    "For example certain food and books",
  ),
  "FR:1000": label(
    "Beispielsweise Beherbergung und Personenbeförderung",
    "For example accommodation and passenger transport",
  ),
  "GR:400": label(
    "Bestimmte Renovierungsarbeiten",
    "Certain renovation services",
  ),
  "GR:600": label(
    "Beispielsweise bestimmte Arzneimittel und Presseerzeugnisse",
    "For example certain medicines and press publications",
  ),
  "GR:1300": label(
    "Beispielsweise bestimmte Lebensmittel und Beherbergung",
    "For example certain food and accommodation",
  ),
  "HR:500": label(
    "Beispielsweise bestimmte Lebensmittel und Bücher",
    "For example certain food and books",
  ),
  "HR:1300": label(
    "Beispielsweise Beherbergung und Restaurantleistungen",
    "For example accommodation and restaurant services",
  ),
  "HU:500": label(
    "Beispielsweise bestimmte Arzneimittel und Bücher",
    "For example certain medicines and books",
  ),
  "HU:1800": label(
    "Beispielsweise bestimmte Lebensmittel und Kulturleistungen",
    "For example certain food and cultural services",
  ),
  "IE:900": label(
    "Beispielsweise bestimmte Lebensmittel und Friseurdienstleistungen",
    "For example certain food and hairdressing services",
  ),
  "IE:1350": label(
    "Beispielsweise Beherbergung und bestimmte Bauleistungen",
    "For example accommodation and certain construction services",
  ),
  "IT:400": label(
    "Beispielsweise bestimmte Lebensmittel und Bücher",
    "For example certain food and books",
  ),
  "IT:500": label(
    "Beispielsweise bestimmte Medizinprodukte und Sozialleistungen",
    "For example certain medical devices and social services",
  ),
  "IT:1000": label(
    "Beispielsweise bestimmte Lebensmittel und Restaurantleistungen",
    "For example certain food and restaurant services",
  ),
  "LT:500": label(
    "Beispielsweise bestimmte Arzneimittel und Presseerzeugnisse",
    "For example certain medicines and press publications",
  ),
  "LU:300": label(
    "Beispielsweise bestimmte Lebensmittel und Bücher",
    "For example certain food and books",
  ),
  "LU:800": label(
    "Beispielsweise bestimmte Energie- und Handwerksleistungen",
    "For example certain energy and craft services",
  ),
  "LU:1400": label(
    "Beispielsweise bestimmte Brennstoffe und Weine",
    "For example certain fuels and wines",
  ),
  "LV:500": label(
    "Beispielsweise Zeitungen und Bücher",
    "For example newspapers and books",
  ),
  "LV:1200": label(
    "Beispielsweise Beherbergung und bestimmte Lebensmittel",
    "For example accommodation and certain food",
  ),
  "MT:500": label(
    "Beispielsweise bestimmte Bücher und Medizinleistungen",
    "For example certain books and medical supplies",
  ),
  "MT:700": label("Beispielsweise Beherbergung", "For example accommodation"),
  "MT:1200": label(
    "Beispielsweise bestimmte Körperpflegeleistungen",
    "For example certain personal care services",
  ),
  "NL:900": label(
    "Beispielsweise bestimmte Lebensmittel und Bücher",
    "For example certain food and books",
  ),
  "PL:500": label(
    "Beispielsweise bestimmte Lebensmittel und Bücher",
    "For example certain food and books",
  ),
  "PL:800": label(
    "Beispielsweise bestimmte Restaurantleistungen und Arzneimittel",
    "For example certain restaurant services and medicines",
  ),
  "PT:600": label(
    "Beispielsweise bestimmte Lebensmittel und Arzneimittel",
    "For example certain food and medicines",
  ),
  "PT:1300": label(
    "Beispielsweise bestimmte Lebensmittel und Restaurantleistungen",
    "For example certain food and restaurant services",
  ),
  "RO:1100": label(
    "Beispielsweise bestimmte Lebensmittel und Beherbergung",
    "For example certain food and accommodation",
  ),
  "SI:500": label(
    "Beispielsweise bestimmte Bücher und Rettungsausrüstung",
    "For example certain books and rescue equipment",
  ),
  "SI:950": label(
    "Beispielsweise bestimmte Lebensmittel und Beherbergung",
    "For example certain food and accommodation",
  ),
  "SK:500": label(
    "Beispielsweise bestimmte Arzneimittel und Bücher",
    "For example certain medicines and books",
  ),
  "SK:1900": label(
    "Beispielsweise bestimmte Lebensmittel und Stromlieferungen",
    "For example certain food and electricity supplies",
  ),
};

type VatRateReference = {
  basisPoints: number;
  category: VatRateKind;
  description: Labels;
  sourceUrl: string;
  checkedOn: string;
  effectiveFrom: string;
  statutoryEffectiveFrom: string | null;
  validUntilExclusive: string | null;
};

const swissHistory = "https://www.estv.admin.ch/en/development-swiss-vat-rates";
const germanTemporary =
  "https://www.baden-wuerttemberg.de/fileadmin/redaktion/m-fm/intern/Publikationen/Leistungsbilanz_2020.pdf";
const swedishFood =
  "https://www.skatteverket.se/servicelankar/otherlanguages/englishengelska/businessesandemployers/startingandrunningaswedishbusiness/declaringtaxesbusinesses/vat/vatratesandvatexemption.4.676f4884175c97df419255d.html";
const slovakTransition =
  "https://www.financnasprava.sk/_img/pfsedit/Dokumenty_PFS/Zverejnovane_dok/Aktualne/DPH/2024/2024.12.03_008_DPH_2024_IM.pdf";

function datedReference(
  basisPoints: number,
  category: VatRateKind,
  sourceUrl: string,
  effectiveFrom: string,
  validUntilExclusive: string | null,
  description = labels[category],
): VatRateReference {
  return {
    basisPoints,
    category,
    sourceUrl,
    description,
    effectiveFrom,
    statutoryEffectiveFrom: effectiveFrom,
    validUntilExclusive,
    checkedOn: auditedOn,
  };
}

// Periods explicitly documented by the competent authorities. Historical and
// temporary entries are suggestions for a managed class, not automatic changes
// to the rates that a project has already selected.
const datedReferences: Readonly<Record<string, readonly VatRateReference[]>> = {
  CH: [
    datedReference(770, "standard", swissHistory, "2018-01-01", "2024-01-01"),
    datedReference(250, "reduced", swissHistory, "2018-01-01", "2024-01-01"),
    datedReference(
      370,
      "special",
      swissHistory,
      "2018-01-01",
      "2024-01-01",
      label("Beherbergung", "Accommodation"),
    ),
  ],
  DE: [
    datedReference(
      1600,
      "standard",
      germanTemporary,
      "2020-07-01",
      "2021-01-01",
    ),
    datedReference(500, "reduced", germanTemporary, "2020-07-01", "2021-01-01"),
  ],
  SE: [
    datedReference(
      600,
      "reduced",
      swedishFood,
      "2026-04-01",
      "2028-01-01",
      label("Befristeter Satz für Lebensmittel", "Temporary rate for food"),
    ),
  ],
  SK: [
    {
      ...datedReference(
        2000,
        "standard",
        slovakTransition,
        "2024-01-01",
        "2025-01-01",
      ),
      // The transitional guidance covers 2024 without asserting when the preceding rate originally started.
      statutoryEffectiveFrom: null,
    },
  ],
};

export const vatRateReferences = definitions.map(
  ([countryCode, standard, options, sourceUrl = eu, standardFrom]) => {
    const rates: readonly RateDefinition[] = [
      [standard, "standard", undefined, standardFrom],
      ...options,
    ];
    return {
      countryCode,
      candidates: [
        ...rates.map(
          ([
            basisPoints,
            category,
            description,
            effectiveFrom,
          ]): VatRateReference => ({
            basisPoints,
            category,
            description:
              description ??
              examples[`${countryCode}:${basisPoints}`] ??
              labels[category],
            sourceUrl:
              category === "standard" && countryCode === "AT"
                ? "https://www.statistik.at/fileadmin/user_upload/Umsatzsteuer_2020.pdf"
                : !description && examples[`${countryCode}:${basisPoints}`]
                  ? tedb
                  : sourceUrl,
            checkedOn: auditedOn,
            // A current-rate publication without a historical start supports an
            // initial reference from the verification date only.
            effectiveFrom: effectiveFrom ?? auditedOn,
            statutoryEffectiveFrom: effectiveFrom ?? null,
            validUntilExclusive: null,
          }),
        ),
        ...(datedReferences[countryCode] ?? []),
      ],
    };
  },
);

// Preserve the identities carried by rows provisioned before these national
// sources were added. The Swedish 6% alias is intentionally absent: the
// previous source is retained on the explicitly bounded food candidate.
const legacyReferenceSources: Readonly<Record<string, string>> = {
  "AT:2000":
    "https://www.usp.gv.at/themen/steuern-finanzen/umsatzsteuer-ueberblick/steuersaetze-und-steuerbefreiungen-der-umsatzsteuer.html",
  "RO:2100": eu,
  "RO:1100": tedb,
  "SE:2500": swedishFood,
  "SE:1200": swedishFood,
  "SK:2300": eu,
  "SK:500": tedb,
  "SK:1900": tedb,
};

export function matchesVatReferenceSource(
  countryCode: string,
  rate: VatRateReference,
  sourceUrl: string,
) {
  return (
    rate.sourceUrl === sourceUrl ||
    (!rate.validUntilExclusive &&
      legacyReferenceSources[`${countryCode}:${rate.basisPoints}`] ===
        sourceUrl)
  );
}

export function isVatReferenceEffective(
  rate: Pick<VatRateReference, "effectiveFrom" | "validUntilExclusive">,
  on: string,
) {
  return (
    rate.effectiveFrom <= on &&
    (!rate.validUntilExclusive || on < rate.validUntilExclusive)
  );
}

export type BuiltinTaxKind = "standard" | "reduced";
export const builtinTaxKinds = ["standard", "reduced"] as const;

/** Stable synthetic identifiers keep project-managed default evidence referentially stable. */
export function builtinTaxId(...parts: string[]) {
  const hash = createHash("sha256")
    .update(JSON.stringify(["orbit-vat", ...parts]))
    .digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
