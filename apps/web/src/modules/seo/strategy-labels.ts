import type { Locale } from "@/lib/i18n";

export const strategyNav = {
  id: "seo-strategy",
  label: { en: "Strategy and automation", de: "Strategie und Automatisierung" },
  order: 20,
};

export const strategyViews = {
  goals: { en: "SEO goals", de: "SEO-Ziele" },
  content: { en: "Content strategy", de: "Content-Strategie" },
  analytics: { en: "Organic conversions", de: "Organische Conversions" },
  measures: { en: "Optimization measures", de: "SEO-Maßnahmen" },
  automation: { en: "Automations", de: "Automatisierungen" },
};

const labels = {
  none: ["No data available.", "Keine Daten verfügbar."],
  noRecords: ["No records found.", "Keine Einträge vorhanden."],
  save: ["Save", "Speichern"],
  saved: ["Saved.", "Gespeichert."],
  cancel: ["Cancel", "Abbrechen"],
  edit: ["Edit", "Bearbeiten"],
  archive: ["Archive", "Archivieren"],
  close: ["Close", "Schließen"],
  active: ["Active", "Aktiv"],
  paused: ["Paused", "Pausiert"],
  archived: ["Archived", "Archiviert"],
  completed: ["Completed", "Abgeschlossen"],
  website: ["Website", "Website"],
  title: ["Title", "Titel"],
  description: ["Description", "Beschreibung"],
  status: ["Status", "Status"],
  metric: ["Metric", "Kennzahl"],
  source: ["Source", "Quelle"],
  observedAt: ["Latest observation", "Letzte Beobachtung"],
  latestMeasurement: ["Data through", "Datenstand"],
  limited: ["Limited data", "Eingeschränkte Datenlage"],
  startDate: ["Start date", "Beginn"],
  endDate: ["End date", "Ende"],
  scopeKind: ["Scope", "Geltungsbereich"],
  project: ["Project", "Projekt"],
  market: ["Target market", "Zielmarkt"],
  keyword: ["Keyword", "Keyword"],
  cluster: ["Topic cluster", "Themencluster"],
  landing_page: ["Landing page", "Landingpage"],
  owner: ["Owner", "Verantwortung"],
  me: ["Me", "Ich"],
  choose: ["Select", "Auswählen"],
  leaveBlank: ["Optional", "Optional"],
  current: ["Current value", "Aktueller Wert"],
  landingPerformance: [
    "View landing page performance",
    "Landingpage-Performance ansehen",
  ],
  recordMeasure: ["Record measure", "Maßnahme erfassen"],
  measureGoal: ["Measure progress", "Fortschritt messen"],
  mapping: ["Conversion mapping", "Conversion-Zuordnung"],
  progress: ["Progress", "Fortschritt"],
  baseline: ["Baseline", "Ausgangswert"],
  target: ["Target", "Zielwert"],
  addGoal: ["Add SEO goal", "SEO-Ziel hinzufügen"],
  goalDescription: [
    "Set time-bound targets and track measured progress across the project.",
    "Zeitgebundene Ziele setzen und den gemessenen Fortschritt im Projekt verfolgen.",
  ],
  organic_clicks: ["Organic clicks", "Organische Klicks"],
  organic_impressions: ["Impressions", "Impressionen"],
  visibility: ["Visibility", "Sichtbarkeit"],
  rank: ["Ranking position", "Ranking-Position"],
  top10: ["Top-10 rankings", "Top-10-Rankings"],
  registration: ["Registrations", "Registrierungen"],
  download_click: ["Download clicks", "Download-Klicks"],
  sale: ["Sales", "Verkäufe"],
  subscription: ["Subscriptions", "Abonnements"],
  business_goal: ["Business goal", "Geschäftliches Ziel"],
  free_tool: ["Free tool", "Kostenloses Tool"],
  conversion_rate: ["Conversion rate", "Conversion-Rate"],
  contentDescription: [
    "Review content opportunities, version briefs and plan editorial work.",
    "Content-Chancen prüfen, Briefings versionieren und redaktionelle Arbeit planen.",
  ],
  analyticsDescription: [
    "Compare search visibility and organic conversions using the available provider coverage.",
    "Suchsichtbarkeit und organische Conversions anhand der verfügbaren Quellen auswerten.",
  ],
  measuresDescription: [
    "Record optimizations, propose tasks and assess the observed results.",
    "Optimierungen erfassen, Aufgaben vorschlagen und beobachtete Ergebnisse auswerten.",
  ],
  automationDescription: [
    "Configure recurring reports and alerts for this website.",
    "Wiederkehrende Berichte und Warnungen für diese Website konfigurieren.",
  ],
  dateInvalid: [
    "Enter dates in chronological order.",
    "Gib die Daten in chronologischer Reihenfolge ein.",
  ],
  assessmentPeriods: [
    "Use equal periods before and after the implementation day in the source timezone.",
    "Verwende gleich lange Zeiträume vor und nach dem Umsetzungstag in der Zeitzone der Datenquelle.",
  ],
  assessmentSource: [
    "The source calendar is unavailable. Check the analytics connection.",
    "Der Datenquellenkalender ist nicht verfügbar. Prüfe die Analytics-Verbindung.",
  ],
  staleVersion: [
    "The record changed. Load the latest version before saving again.",
    "Der Eintrag wurde geändert. Lade die aktuelle Version, bevor du erneut speicherst.",
  ],
  genericError: [
    "The request failed. Please try again.",
    "Die Anfrage ist fehlgeschlagen. Bitte versuche es erneut.",
  ],
  invalidFields: [
    "Check the entered values and their scope.",
    "Prüfe die eingegebenen Werte und ihren Geltungsbereich.",
  ],
  disabled: ["Unavailable", "Nicht verfügbar"],
  readonly: [
    "You can view these records. Changes require SEO management access.",
    "Du kannst diese Einträge ansehen. Änderungen erfordern SEO-Verwaltungszugriff.",
  ],
} as const;

export const strategyText = (locale: Locale) => (key: keyof typeof labels) =>
  labels[key][locale === "de" ? 1 : 0];

export type StrategyText = ReturnType<typeof strategyText>;
