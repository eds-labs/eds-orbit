import { renderTechnicalPdf } from "../../platform/documents/technical-pdf.ts";
import type { DatasheetSnapshot } from "./datasheet-schemas.ts";

const labels = {
  en: {
    title: "Technical data sheet",
    revision: "Version",
    date: "Generated",
    sku: "Article number",
    manufacturer: "Manufacturer",
    brand: "Brand",
    part: "Manufacturer part number",
    gtin: "GTIN",
    unit: "Base unit",
    summary: "Product overview",
    technical: "Technical description",
    documents: "Approved documents",
    yes: "Yes",
    no: "No",
    issuerLogo: "Issuer logo",
  },
  de: {
    title: "Technisches Datenblatt",
    revision: "Version",
    date: "Erstellt",
    sku: "Artikelnummer",
    manufacturer: "Hersteller",
    brand: "Marke",
    part: "Herstellerartikelnummer",
    gtin: "GTIN",
    unit: "Basiseinheit",
    summary: "Produktübersicht",
    technical: "Technische Beschreibung",
    documents: "Freigegebene Dokumente",
    yes: "Ja",
    no: "Nein",
    issuerLogo: "Unternehmenslogo",
  },
  fr: {
    title: "Fiche technique",
    revision: "Version",
    date: "Créée le",
    sku: "Référence article",
    manufacturer: "Fabricant",
    brand: "Marque",
    part: "Référence fabricant",
    gtin: "GTIN",
    unit: "Unité de base",
    summary: "Présentation du produit",
    technical: "Description technique",
    documents: "Documents approuvés",
    yes: "Oui",
    no: "Non",
    issuerLogo: "Logo de l’entreprise",
  },
  pl: {
    title: "Karta danych technicznych",
    revision: "Wersja",
    date: "Wygenerowano",
    sku: "Numer artykułu",
    manufacturer: "Producent",
    brand: "Marka",
    part: "Numer katalogowy producenta",
    gtin: "GTIN",
    unit: "Jednostka podstawowa",
    summary: "Informacje o produkcie",
    technical: "Opis techniczny",
    documents: "Zatwierdzone dokumenty",
    yes: "Tak",
    no: "Nie",
    issuerLogo: "Logo firmy",
  },
  el: {
    title: "Φύλλο τεχνικών δεδομένων",
    revision: "Έκδοση",
    date: "Δημιουργήθηκε",
    sku: "Κωδικός είδους",
    manufacturer: "Κατασκευαστής",
    brand: "Μάρκα",
    part: "Κωδικός κατασκευαστή",
    gtin: "GTIN",
    unit: "Βασική μονάδα",
    summary: "Επισκόπηση προϊόντος",
    technical: "Τεχνική περιγραφή",
    documents: "Εγκεκριμένα έγγραφα",
    yes: "Ναι",
    no: "Όχι",
    issuerLogo: "Λογότυπο εταιρείας",
  },
  ru: {
    title: "Техническое описание",
    revision: "Версия",
    date: "Создано",
    sku: "Артикул",
    manufacturer: "Производитель",
    brand: "Бренд",
    part: "Код производителя",
    gtin: "GTIN",
    unit: "Базовая единица",
    summary: "Обзор изделия",
    technical: "Технические характеристики",
    documents: "Утверждённые документы",
    yes: "Да",
    no: "Нет",
    issuerLogo: "Логотип компании",
  },
} as const;

const safetyLabels = {
  en: {
    title: "Product safety",
    internal: "Internal draft",
    context: "Assessment context",
    complete: "Information complete for this profile",
    incomplete: "Information incomplete",
    not_checked: "Not assessed",
    responsible: "EU responsible party",
    warning: "Safety warning",
    noWarning: "No warning required according to the recorded assessment",
    ce: "CE applicability",
    unknown: "Undetermined",
    applicable: "Applicable",
    not_applicable: "Not applicable as recorded",
    declaration: "Declaration reference",
    internalEvidence: "Internal evidence",
    component: "Component",
    bill: "Bill of materials",
    model: "Model",
    variant: "Variant",
  },
  de: {
    title: "Produktsicherheit",
    internal: "Interner Entwurf",
    context: "Prüfkontext",
    complete: "Angaben nach Prüfprofil vollständig",
    incomplete: "Angaben unvollständig",
    not_checked: "Nicht geprüft",
    responsible: "Verantwortliche Stelle in der EU",
    warning: "Sicherheits- und Warnhinweis",
    noWarning: "Laut erfasster Entscheidung ist kein Warnhinweis erforderlich",
    ce: "CE-Anwendbarkeit",
    unknown: "Ungeklärt",
    applicable: "Zutreffend",
    not_applicable: "Als nicht zutreffend erfasst",
    declaration: "Verweis auf Konformitätserklärung",
    internalEvidence: "Interner Nachweis",
    component: "Komponente",
    bill: "Stückliste",
    model: "Modell",
    variant: "Variante",
  },
  fr: {
    title: "Sécurité du produit",
    internal: "Brouillon interne",
    context: "Contexte de vérification",
    complete: "Informations complètes selon le profil",
    incomplete: "Informations incomplètes",
    not_checked: "Non vérifié",
    responsible: "Opérateur responsable dans l’UE",
    warning: "Avertissement de sécurité",
    noWarning: "Aucun avertissement requis selon la décision enregistrée",
    ce: "Applicabilité du marquage CE",
    unknown: "Indéterminée",
    applicable: "Applicable",
    not_applicable: "Déclarée non applicable",
    declaration: "Référence de la déclaration",
    internalEvidence: "Justificatif interne",
    component: "Composant",
    bill: "Nomenclature",
    model: "Modèle",
    variant: "Variante",
  },
  pl: {
    title: "Bezpieczeństwo produktu",
    internal: "Wersja robocza",
    context: "Kontekst weryfikacji",
    complete: "Dane kompletne według profilu",
    incomplete: "Dane niekompletne",
    not_checked: "Nie sprawdzono",
    responsible: "Podmiot odpowiedzialny w UE",
    warning: "Ostrzeżenie dotyczące bezpieczeństwa",
    noWarning: "Brak wymaganych ostrzeżeń zgodnie z zapisaną decyzją",
    ce: "Zastosowanie oznakowania CE",
    unknown: "Nie ustalono",
    applicable: "Ma zastosowanie",
    not_applicable: "Zapisano jako nie mające zastosowania",
    declaration: "Odniesienie do deklaracji",
    internalEvidence: "Dowód wewnętrzny",
    component: "Komponent",
    bill: "Wykaz komponentów",
    model: "Model",
    variant: "Wariant",
  },
  el: {
    title: "Ασφάλεια προϊόντος",
    internal: "Εσωτερικό προσχέδιο",
    context: "Πλαίσιο ελέγχου",
    complete: "Πλήρη στοιχεία για το προφίλ",
    incomplete: "Ελλιπή στοιχεία",
    not_checked: "Δεν ελέγχθηκε",
    responsible: "Υπεύθυνος φορέας στην ΕΕ",
    warning: "Προειδοποίηση ασφαλείας",
    noWarning: "Δεν απαιτείται προειδοποίηση σύμφωνα με την καταχώριση",
    ce: "Εφαρμογή σήμανσης CE",
    unknown: "Δεν έχει καθοριστεί",
    applicable: "Εφαρμόζεται",
    not_applicable: "Καταχωρίστηκε ως μη εφαρμόσιμη",
    declaration: "Αναφορά δήλωσης",
    internalEvidence: "Εσωτερικό αποδεικτικό",
    component: "Εξάρτημα",
    bill: "Κατάλογος εξαρτημάτων",
    model: "Μοντέλο",
    variant: "Παραλλαγή",
  },
  ru: {
    title: "Безопасность изделия",
    internal: "Внутренний черновик",
    context: "Контекст проверки",
    complete: "Данные полны по профилю проверки",
    incomplete: "Данные неполны",
    not_checked: "Проверка не проведена",
    responsible: "Ответственный субъект в ЕС",
    warning: "Предупреждение о безопасности",
    noWarning: "Предупреждение не требуется согласно записи",
    ce: "Применимость маркировки CE",
    unknown: "Не определено",
    applicable: "Применяется",
    not_applicable: "Записано как неприменимое",
    declaration: "Ссылка на декларацию",
    internalEvidence: "Внутренний документ",
    component: "Компонент",
    bill: "Перечень компонентов",
    model: "Модель",
    variant: "Вариант",
  },
} as const;

type SafetyAssessment = NonNullable<DatasheetSnapshot["safety"]>["assessment"];
type SafetyProduct = NonNullable<SafetyAssessment["product"]>;

function contactText(contact: SafetyProduct["manufacturer"]) {
  if (!contact) return "";
  return [
    contact.name,
    [contact.street, contact.houseNumber].filter(Boolean).join(" "),
    [contact.postalCode, contact.city].filter(Boolean).join(" "),
    contact.countryCode,
    contact.email,
  ]
    .filter(Boolean)
    .join("\n");
}

const regulatoryLabels = {
  en: {
    weee: "WEEE registration",
    battery: "Battery configuration",
    transport: "Transport declaration",
    energy: "Energy performance",
  },
  de: {
    weee: "WEEE-Registrierung",
    battery: "Batteriekonfiguration",
    transport: "Transportdeklaration",
    energy: "Energiekennzeichnung",
  },
  fr: {
    weee: "Enregistrement DEEE",
    battery: "Configuration de la batterie",
    transport: "Déclaration de transport",
    energy: "Performance énergétique",
  },
  pl: {
    weee: "Rejestracja ZSEE",
    battery: "Konfiguracja baterii",
    transport: "Deklaracja transportowa",
    energy: "Efektywność energetyczna",
  },
  el: {
    weee: "Καταχώριση ΑΗΗΕ",
    battery: "Διαμόρφωση μπαταρίας",
    transport: "Δήλωση μεταφοράς",
    energy: "Ενεργειακή απόδοση",
  },
  ru: {
    weee: "Регистрация WEEE",
    battery: "Конфигурация батареи",
    transport: "Транспортная декларация",
    energy: "Энергоэффективность",
  },
};

function safetySections(snapshot: DatasheetSnapshot) {
  const { safety, language } = snapshot;
  if (!safety) return [];
  const { assessment, mode } = safety;
  const t = safetyLabels[templateLanguage(language)];
  const labels = datasheetLabels(language);
  const rows: Array<{ label: string; value: string }> = [
    {
      label: t.context,
      value: [
        mode === "preview" ? t.internal : null,
        t[assessment.status],
        assessment.market,
        language,
        assessment.profile &&
          `${assessment.profile.label} · ${labels.revision} ${assessment.profile.version}`,
        assessment.evaluatedAt,
      ]
        .filter(Boolean)
        .join(" · "),
    },
  ];
  if (assessment.set)
    rows.push({
      label: t.bill,
      value: `${labels.revision} ${assessment.set.version}`,
    });

  function productRows(product: SafetyProduct) {
    const { identity, ce, declarations, warnings } = product;
    return [
      ...(identity.model ? [{ label: t.model, value: identity.model }] : []),
      ...(identity.variant?.options.length
        ? [
            {
              label: t.variant,
              value: identity.variant.options
                .map(({ label }) => label)
                .join(" · "),
            },
          ]
        : []),
      ...(product.manufacturer
        ? [
            {
              label: labels.manufacturer,
              value: contactText(product.manufacturer),
            },
          ]
        : []),
      ...(product.responsible
        ? [{ label: t.responsible, value: contactText(product.responsible) }]
        : []),
      {
        label: t.ce,
        value: [t[ce.state], ce.marking].filter(Boolean).join(" · "),
      },
      ...warnings
        .filter((warning) => warning.language === language)
        .map((warning) => ({
          label: `${t.warning} (${warning.language}, ${labels.revision} ${warning.revision})`,
          value: warning.text,
        })),
      ...(product.warningApplicability === "not_applicable"
        ? [{ label: t.warning, value: t.noWarning }]
        : []),
      ...(["weee", "battery", "transport", "energy"] as const).flatMap((key) =>
        (product.regulatory?.[key] ?? []).map((value) => ({
          label: regulatoryLabels[templateLanguage(language)][key],
          value,
        })),
      ),
      ...declarations.map((declaration) => ({
        label: t.declaration,
        value: [
          declaration.title,
          declaration.reference,
          `${labels.revision} ${declaration.versionLabel}`,
          declaration.releaseId ? null : t.internalEvidence,
        ]
          .filter(Boolean)
          .join(" · "),
      })),
    ];
  }
  if (assessment.product) rows.push(...productRows(assessment.product));
  return [
    { title: t.title, rows },
    ...assessment.items.map((product) => ({
      title: `${t.component} ${product.identity.sku} · ${product.identity.name}`,
      rows: productRows(product),
    })),
  ];
}

const documentNames: Record<string, readonly [string, string, string]> = {
  datasheet: [
    "Technical data sheet",
    "Technisches Datenblatt",
    "Fiche technique",
  ],
  manual: ["Operating instructions", "Bedienungsanleitung", "Mode d'emploi"],
  installation: [
    "Installation instructions",
    "Montageanleitung",
    "Notice d'installation",
  ],
  safety_datasheet: [
    "Safety data sheet",
    "Sicherheitsdatenblatt",
    "Fiche de données de sécurité",
  ],
  certificate: ["Certificate", "Zertifikat", "Certificat"],
  conformity: [
    "Declaration of conformity",
    "Konformitätserklärung",
    "Déclaration de conformité",
  ],
  warranty: ["Warranty terms", "Garantiebedingungen", "Conditions de garantie"],
  maintenance: ["Maintenance guide", "Wartungsanleitung", "Guide d'entretien"],
  catalog: ["Manufacturer catalog", "Herstellerkatalog", "Catalogue fabricant"],
  spare_parts: [
    "Spare parts drawing",
    "Ersatzteilzeichnung",
    "Dessin des pièces détachées",
  ],
  other_document: ["Document", "Dokument", "Document"],
};

export function templateLanguage(language: string): keyof typeof labels {
  const base = new Intl.Locale(language).language;
  return Object.hasOwn(labels, base) ? (base as keyof typeof labels) : "en";
}

export function datasheetLabels(language: string) {
  return labels[templateLanguage(language)];
}

export function documentRoleLabel(role: string, language: string) {
  const label = documentNames[role];
  if (!label) return documentNames.other_document![0];
  const template = templateLanguage(language);
  return label[template === "de" ? 1 : template === "fr" ? 2 : 0];
}

export function renderDatasheet(
  snapshot: DatasheetSnapshot,
  image?: Buffer,
  logo?: Buffer,
) {
  const {
    language,
    companyName,
    generatedAt,
    documentVersion,
    product,
    groups,
    documents,
  } = snapshot;
  const t = datasheetLabels(language);
  const identity = [
    [t.sku, product.sku],
    [t.manufacturer, product.manufacturer],
    [t.brand, product.brand],
    [t.part, product.manufacturerPartNumber],
    [t.gtin, product.gtin],
    [t.unit, product.unit],
  ].flatMap(([label, value]) => (label && value ? [{ label, value }] : []));
  const localizedDate = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(generatedAt));
  return renderTechnicalPdf({
    language,
    heading: product.name,
    subtitle: t.title,
    issuer: companyName,
    generatedAt,
    revision: `${t.revision} ${documentVersion} | ${t.date} ${localizedDate}`,
    image: image
      ? { bytes: image, alt: snapshot.mainImage?.alt ?? "" }
      : undefined,
    logo,
    identity,
    sections: [
      ...safetySections(snapshot),
      ...(product.shortDescription
        ? [{ title: t.summary, description: product.shortDescription }]
        : []),
      ...(product.technicalDescription
        ? [{ title: t.technical, description: product.technicalDescription }]
        : []),
      ...groups.map(({ name, rows }) => ({ title: name, rows })),
      ...(documents.length
        ? [
            {
              title: t.documents,
              rows: documents.map((document) => ({
                label: documentRoleLabel(document.role, language),
                value: `${document.title} (${t.revision} ${document.versionLabel}${document.language ? `, ${document.language}` : ""})`,
              })),
            },
          ]
        : []),
    ],
  });
}
