import { ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { ContentLanguageConfig } from "../../../../../packages/schemas/src/inventory-content.ts";

export type MediaOwner =
  "articles" | "categories" | "manufacturers" | "brands" | "variant-groups";
export type MediaKind = "image" | "document" | "video";
export type MediaVisibility = "internal" | "external";

export const mediaRoles = {
  image: [
    "product",
    "detail",
    "packaging",
    "application",
    "technical_drawing",
    "dimension_drawing",
    "logo",
    "other_image",
  ],
  document: [
    "datasheet",
    "manual",
    "installation",
    "safety_datasheet",
    "certificate",
    "conformity",
    "warranty",
    "maintenance",
    "catalog",
    "spare_parts",
    "other_document",
  ],
  video: ["product_video"],
} as const;

export type MediaRole = (typeof mediaRoles)[MediaKind][number];
export type DocumentRole = (typeof mediaRoles.document)[number];

const roleLabels = {
  product: ["Produktbild", "Product image"],
  detail: ["Detailaufnahme", "Detail image"],
  packaging: ["Verpackungsbild", "Packaging image"],
  application: ["Anwendungsbild", "Application image"],
  technical_drawing: ["Technische Zeichnung", "Technical drawing"],
  dimension_drawing: ["Maßzeichnung", "Dimension drawing"],
  logo: ["Logo", "Logo"],
  other_image: ["Sonstiges Bild", "Other image"],
  datasheet: ["Technisches Datenblatt", "Technical datasheet"],
  manual: ["Bedienungsanleitung", "User manual"],
  installation: ["Montageanleitung", "Installation instructions"],
  safety_datasheet: ["Sicherheitsdatenblatt", "Safety datasheet"],
  certificate: ["Zertifikat", "Certificate"],
  conformity: ["Konformitätserklärung", "Declaration of conformity"],
  warranty: ["Garantiebedingungen", "Warranty terms"],
  maintenance: ["Wartungsanleitung", "Maintenance instructions"],
  catalog: ["Herstellerkatalog", "Manufacturer catalog"],
  spare_parts: ["Ersatzteilzeichnung", "Spare parts drawing"],
  other_document: ["Sonstiges Dokument", "Other document"],
  product_video: ["Produktvideo", "Product video"],
} satisfies Record<MediaRole, [string, string]>;

export const mediaRoleLabel = (role: MediaRole, locale: Locale) =>
  roleLabels[role]?.[locale === "de" ? 0 : 1] ?? role;

export const mediaTypeLabel = (kind: MediaKind, locale: Locale) =>
  ({
    image: locale === "de" ? "Bild" : "Image",
    video: locale === "de" ? "Video" : "Video",
    document: locale === "de" ? "Dokument" : "Document",
  })[kind];

export const mediaFileTypes = {
  image: "image/png,image/jpeg,image/webp,image/gif",
  document:
    "application/pdf,text/plain,image/png,image/jpeg,image/webp,image/gif",
  video: "video/mp4",
} as const;

export type MediaMetadata = {
  locale: string;
  title?: string | null;
  alt?: string | null;
  description?: string | null;
  decorative?: boolean;
};

export type MediaVersion = {
  id: string;
  number: number;
  label: string;
  title?: string | null;
  generated?: boolean;
  language: string | null;
  file: {
    id: string;
    name: string;
    mime: string;
    size: number;
    sha256: string | null;
  } | null;
  externalUrl: string | null;
  issuedOn: string | null;
  validFrom: string | null;
  validUntil: string | null;
  issuer: string | null;
  changeNote: string | null;
  predecessorId: string | null;
  createdAt: string;
  createdBy: string | null;
  distributionSafe: boolean;
};

export type MediaAssignment = {
  id: string;
  assetId: string;
  kind: MediaKind;
  role: MediaRole;
  sortOrder: number;
  main: boolean;
  visibility: MediaVisibility;
  metadata: MediaMetadata[];
  version: number;
  currentVersion: MediaVersion;
  poster?: { assetId: string; versionId: string } | null;
  release: {
    id: string;
    versionId: string;
    scope: "public";
    releasedAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
};

export type MediaCollection = {
  items: MediaAssignment[];
  filesAvailable: boolean;
  contentLanguages?: ContentLanguageConfig;
};

export type MediaLibraryEntry = Pick<
  MediaAssignment,
  "kind" | "role" | "currentVersion"
> & { id: string };

export function mediaPath(base: string, owner: MediaOwner, id: string) {
  return `${base}/${owner}/${encodeURIComponent(id)}/media`;
}

export function assignmentPath(path: string, id: string) {
  return `${path}/${encodeURIComponent(id)}`;
}

export function mediaBytes(
  path: string,
  assignmentId: string,
  versionId: string,
  view: "thumbnail" | "preview" | "download",
) {
  return `/api${assignmentPath(path, assignmentId)}/versions/${encodeURIComponent(versionId)}/content?view=${view}`;
}

export function mediaStillVersion(item: MediaAssignment) {
  if (item.kind === "image" && item.currentVersion.file)
    return item.currentVersion.id;
  return item.poster?.versionId;
}

export function mediaLabel(
  item: MediaAssignment,
  wanted: string,
  fallback: string,
  locale: Locale,
) {
  return (
    item.metadata.find((row) => row.locale === wanted)?.title ??
    item.metadata.find((row) => row.locale === fallback)?.title ??
    item.currentVersion.title ??
    item.currentVersion.file?.name ??
    mediaRoleLabel(item.role, locale)
  );
}

export function mediaAlt(
  item: MediaAssignment,
  wanted: string,
  fallback: string,
) {
  const relevant = new Set([wanted, fallback]);
  for (const language of relevant) {
    const row = item.metadata.find(({ locale }) => locale === language);
    if (row?.decorative) return "";
    if (row?.alt != null) return row.alt;
  }
  return "";
}

export function externalMediaLink(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password)
      return url.href;
  } catch {
    return null;
  }
  return null;
}

export function mediaError(error: unknown, locale: Locale) {
  const de = locale === "de";
  if (error instanceof ApiError) {
    if (error.status === 413)
      return de
        ? "Die Datei überschreitet das Größenlimit."
        : "This file exceeds the upload limit.";
    if (error.status === 415)
      return de
        ? "Das Dateiformat wird nicht unterstützt."
        : "This file format is not supported.";
    switch (error.code) {
      case "FILES_NOT_CONFIGURED":
        return de
          ? "Die Projektdateiablage ist nicht verfügbar."
          : "Project file storage is unavailable.";
      case "INVENTORY_MEDIA_VERSION_CONFLICT":
        return de
          ? "Die Mediendaten wurden geändert. Lade die aktuelle Fassung und prüfe deine Eingaben."
          : "The media records changed. Load the latest version and review your changes.";
      case "INVENTORY_MEDIA_ALREADY_ATTACHED":
        return de
          ? "Dieses Medium ist bereits zugeordnet."
          : "This media record is already attached.";
      case "INVENTORY_MEDIA_ISSUER_REQUIRED":
        return de
          ? "Für diese Freigabe sind Aussteller und Ausstellungsdatum erforderlich."
          : "This release requires an issuer and issue date.";
      case "INVENTORY_MEDIA_DATES_INVALID":
        return de
          ? "Prüfe den Gültigkeitszeitraum dieser Version."
          : "Review the validity interval for this version.";
      case "INVENTORY_MEDIA_RELEASE_EXISTS":
        return de
          ? "Widerrufe zuerst die bestehende Freigabe."
          : "Revoke the existing release first.";
      case "INVENTORY_MEDIA_DISTRIBUTION_BLOCKED":
        return de
          ? "Diese Version erfüllt die Voraussetzungen für eine externe Freigabe nicht."
          : "This version does not meet the external release criteria.";
      case "INVENTORY_MEDIA_VIDEO_URL_INVALID":
        return de
          ? "Verwende einen unterstützten HTTPS-Link zu einem Video."
          : "Use a supported HTTPS video link.";
    }
    if (error.status === 403 || error.status === 404)
      return de
        ? "Dieses Medium ist für das Projekt oder deine Rolle nicht verfügbar."
        : "This media record is unavailable to this project or role.";
    return de
      ? `Die Medienänderung konnte nicht gespeichert werden (${error.code}).`
      : `The media change could not be saved (${error.code}).`;
  }
  return de
    ? "Die Medienänderung konnte nicht gespeichert werden."
    : "The media change could not be saved.";
}

export type ArticleMediaSummary = {
  imageCount: number;
  documentCount: number;
  mainImage: {
    assignmentId: string;
    versionId: string;
    alt: string | null;
    decorative: boolean;
  } | null;
  hasExpiredDocuments: boolean;
  missingAlt: boolean;
  hasUnreleasedDocuments: boolean;
};

export const articleMediaBooleanFilters = [
  "hasImages",
  "hasMainImage",
  "hasExpiredDocuments",
  "missingAlt",
  "hasUnreleasedDocuments",
] as const;
export type ArticleMediaBooleanFilter =
  (typeof articleMediaBooleanFilters)[number];
export type ArticleMediaFilters = Partial<
  Record<ArticleMediaBooleanFilter, boolean>
> & { mediaDocumentType?: DocumentRole; mediaDocumentMissing?: boolean };

export function mediaFilterLabel(
  field: ArticleMediaBooleanFilter,
  locale: Locale,
) {
  const de = locale === "de";
  return {
    hasImages: de ? "Bilder vorhanden" : "Has images",
    hasMainImage: de ? "Hauptbild vorhanden" : "Has main image",
    hasExpiredDocuments: de ? "Abgelaufene Dokumente" : "Expired documents",
    missingAlt: de ? "Fehlende Alt-Texte" : "Missing alt text",
    hasUnreleasedDocuments: de
      ? "Dokumente ohne Freigabe"
      : "Unreleased documents",
  }[field];
}
