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
