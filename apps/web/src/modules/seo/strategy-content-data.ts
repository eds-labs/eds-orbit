import type { Locale } from "@/lib/i18n";

export const briefKinds = ["blog", "landing_page", "refresh"] as const;
export const briefStatuses = [
  "backlog",
  "planned",
  "ready",
  "archived",
] as const;
export type Link = { label: string; url: string };
export type Source = { label: string; url?: string; reference?: string };
export type BriefDocument = {
  topic: string;
  objective: string;
  kind: (typeof briefKinds)[number];
  locale: string;
  audience: string;
  intent: string;
  primaryKeyword: string;
  secondaryKeywords: string[];
  sources: Source[];
  competitorInsights: string[];
  outline: string[];
  headings: string[];
  seoTitle: string;
  metaDescription: string;
  internalLinks: Link[];
  questions: string[];
  conversionGoal: string;
  successCriteria: string[];
  clusterId?: string;
  targetUrl?: string;
};
export type Brief = {
  id: string;
  currentVersion: number;
  document: BriefDocument;
  planStatus: (typeof briefStatuses)[number];
  plannedAt: string | null;
  publishedUrl?: string | null;
};
export type BriefRevision = {
  version: number;
  document: BriefDocument;
  createdAt: string;
};
export type ContentOpportunity = Pick<
  BriefDocument,
  | "topic"
  | "kind"
  | "locale"
  | "secondaryKeywords"
  | "sources"
  | "competitorInsights"
  | "questions"
  | "internalLinks"
> & {
  id: string;
  intent: string | null;
  primaryKeyword: string | null;
  clusterId: string | null;
  targetUrl: string | null;
  priority: "low" | "medium" | "high";
  reason: "unmapped_keyword" | "existing_page";
  duplicateBriefId: string | null;
};
export type CmsTargets = {
  available: boolean;
  sites: {
    id: string;
    name: string;
    baseUrl: string;
    locales: string[];
    entries: {
      id: string;
      locale: string;
      title: string;
      liveUrl: string | null;
    }[];
  }[];
  agents: { id: string; name: string; siteId: string; locales: string[] }[];
};

const labels = {
  opportunities: ["Content opportunities", "Content-Chancen"],
  pipeline: ["Editorial pipeline", "Redaktionspipeline"],
  search: ["Topic or keyword", "Thema oder Keyword"],
  filter: ["Apply filters", "Filter anwenden"],
  all: ["All", "Alle"],
  previous: ["Previous page", "Vorherige Seite"],
  next: ["Next page", "Nächste Seite"],
  newBrief: ["New content brief", "Neues Content-Briefing"],
  create: ["Create brief", "Briefing erstellen"],
  open: ["Open brief", "Briefing öffnen"],
  revision: ["Create revision", "Neue Version erstellen"],
  version: ["Version", "Version"],
  revisedAt: ["Version created", "Version erstellt"],
  history: ["Version history", "Versionsverlauf"],
  plan: ["Edit editorial plan", "Redaktionsplanung bearbeiten"],
  plannedAt: ["Planned date and time", "Geplantes Datum und Uhrzeit"],
  blog: ["Blog article", "Blogartikel"],
  landing_page: ["New landing page", "Neue Landingpage"],
  refresh: ["Content refresh", "Content-Aktualisierung"],
  backlog: ["Backlog", "Vormerkungen"],
  planned: ["Planned", "Geplant"],
  ready: ["Ready", "Bereit"],
  archived: ["Archived", "Archiviert"],
  high: ["High priority", "Hohe Priorität"],
  medium: ["Medium priority", "Mittlere Priorität"],
  low: ["Low priority", "Niedrige Priorität"],
  unmapped_keyword: [
    "Keyword without an assigned page",
    "Keyword ohne zugeordnete Seite",
  ],
  existing_page: [
    "Existing page with refresh potential",
    "Bestehende Seite mit Aktualisierungspotenzial",
  ],
  topic: ["Topic", "Thema"],
  objective: ["Objective", "Ziel"],
  kind: ["Content type", "Inhaltstyp"],
  locale: ["Language version", "Sprachversion"],
  audience: ["Audience", "Zielgruppe"],
  intent: ["Search intent", "Suchintention"],
  primaryKeyword: ["Primary keyword", "Primäres Keyword"],
  secondaryKeywords: ["Secondary keywords", "Sekundäre Keywords"],
  sources: ["Data sources", "Datenquellen"],
  competitorInsights: ["Competitor insights", "Wettbewerber-Erkenntnisse"],
  outline: ["Article outline", "Artikelstruktur"],
  headings: ["Headings", "Überschriften"],
  seoTitle: ["SEO title", "SEO-Titel"],
  metaDescription: ["Meta description", "Meta-Description"],
  internalLinks: ["Internal links", "Interne Links"],
  questions: ["User questions", "Nutzerfragen"],
  conversionGoal: ["Conversion goal", "Conversion-Ziel"],
  successCriteria: ["Success criteria", "Erfolgskriterien"],
  targetUrl: ["Existing page URL", "URL der bestehenden Seite"],
  fieldsHint: [
    "Enter one item per line in list fields.",
    "Gib in Listenfeldern jeweils einen Eintrag pro Zeile ein.",
  ],
  sourcesHint: [
    "One source per line: label | URL (optional) | reference (optional).",
    "Eine Quelle pro Zeile: Bezeichnung | URL (optional) | Referenz (optional).",
  ],
  linksHint: [
    "One link per line: label | URL.",
    "Ein Link pro Zeile: Bezeichnung | URL.",
  ],
  duplicates: [
    "A matching brief already exists.",
    "Ein passendes Briefing ist bereits vorhanden.",
  ],
  handoff: ["Prepare CMS handoff", "CMS-Übergabe vorbereiten"],
  handoffHelp: [
    "Select the destination for this version. The proposed change goes to Orbit approvals.",
    "Wähle das Ziel für diese Version. Der Vorschlag geht an die Orbit-Freigaben.",
  ],
  handoffSent: [
    "CMS handoff submitted for approval.",
    "CMS-Übergabe zur Freigabe eingereicht.",
  ],
  handoffUnavailable: [
    "No linked CMS site is available for this language version.",
    "Für diese Sprachversion ist keine verknüpfte CMS-Site verfügbar.",
  ],
  approval: ["Open approvals", "Freigaben öffnen"],
  request: ["Submit for approval", "Zur Freigabe einreichen"],
  site: ["CMS site", "CMS-Site"],
  mode: ["CMS change", "CMS-Änderung"],
  draft: ["Prepare new draft", "Neuen Entwurf vorbereiten"],
  metadata: ["Update SEO metadata", "SEO-Metadaten aktualisieren"],
  reviseDraft: [
    "Revise existing CMS draft",
    "Bestehenden CMS-Entwurf überarbeiten",
  ],
  agent: ["Blog SEO agent", "Blog-SEO-Agent"],
  entry: ["CMS entry", "CMS-Eintrag"],
  translationOf: ["Translation of", "Übersetzung von"],
  noTarget: [
    "No eligible target is currently available for this change.",
    "Für diese Änderung ist derzeit kein passendes Ziel verfügbar.",
  ],
  scheduledAt: ["Proposed schedule", "Vorgeschlagener Veröffentlichungstermin"],
  invalidSources: [
    "Enter each source with a label and each internal link with a label and URL.",
    "Gib für jede Quelle eine Bezeichnung und für jeden internen Link eine Bezeichnung und eine URL ein.",
  ],
} as const;

export const contentText = (locale: Locale) => (key: keyof typeof labels) =>
  labels[key][locale === "de" ? 1 : 0];

export function localDateTime(value: string | null) {
  if (!value) return "";
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) return "";
  const offset = time.getTimezoneOffset() * 60_000;
  return new Date(time.getTime() - offset).toISOString().slice(0, 16);
}
