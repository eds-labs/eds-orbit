type ReportMetric =
  | "pageviews"
  | "sessions"
  | "visitors"
  | "events"
  | "conversions"
  | "bounceRate"
  | "averageDurationSeconds";
export type AnalyticsSites = {
  sites: { id: string; name: string; trafficClass?: "measurement" | "test" }[];
};
export const analyticsPath = (projectId: string, suffix: string) =>
  `/projects/${encodeURIComponent(projectId)}/analytics${suffix}`;
export const dateLabel = (value: string | null, locale: string) =>
  value
    ? new Date(value).toLocaleString(locale === "de" ? "de-DE" : "en-GB")
    : "—";
const en = {
  site: "Website or app",
  sourceName: "Orbit Native Analytics",
  dataThrough: "Last observed event",
  observedHint:
    "Observed data does not prove complete capture. Days without observations may have no traffic or unreceived events.",
  pageviews: "Pageviews",
  sessions: "Sessions",
  visitorsMetric: "Unique visitor identifiers",
  missingDays: "Days without observations",
  noRows: "No observations for this selection.",
  campaigns: "Campaigns",
  label: "Value",
  limitations: "Measurement limits",
  start: "Start date",
  end: "End date",
  apply: "Apply filters",
  invalidDates: "Choose a valid date range of up to 366 days.",
  empty: "No observations",
  partial: "Partial data",
  observed: "Observed data",
  unknownReason: "Additional measurement limitations apply.",
};
const de: typeof en = {
  site: "Website oder App",
  sourceName: "Orbit Native Analytics",
  dataThrough: "Letztes beobachtetes Ereignis",
  observedHint:
    "Beobachtete Daten belegen keine vollständige Erfassung. An fehlenden Tagen kann es keinen Traffic oder nicht empfangene Ereignisse geben.",
  pageviews: "Seitenaufrufe",
  sessions: "Sitzungen",
  visitorsMetric: "Eindeutige Besucherkennungen",
  missingDays: "Tage ohne Beobachtungen",
  noRows: "Keine Beobachtungen für diese Auswahl.",
  campaigns: "Kampagnen",
  label: "Wert",
  limitations: "Messgrenzen",
  start: "Startdatum",
  end: "Enddatum",
  apply: "Filter anwenden",
  invalidDates: "Wähle einen gültigen Zeitraum mit höchstens 366 Tagen.",
  empty: "Keine Beobachtungen",
  partial: "Eingeschränkte Daten",
  observed: "Beobachtete Daten",
  unknownReason: "Weitere Messgrenzen gelten.",
};
export const reportText = (locale: string) => (locale === "de" ? de : en);
export const conversionText = (locale: string) =>
  locale === "de"
    ? {
        conversions: "Conversions",
        revenue: "Erfasster Wert nach Währung",
        unavailable: "Nicht messbar",
        reportDefinition: "Conversion-Definition",
        currentDefinition: "Browser- und Geschäftsereignisse (v2)",
        legacyDefinition: "Historische Version",
        macro: "Macro-Conversions",
        micro: "Micro-Conversions",
        rate: "Conversion-Rate",
        grossPaid: "Bezahlte Bruttobeträge",
        orderValue: "Erfasster Bestellwert",
        allGoals: "Alle Ziele",
      }
    : {
        conversions: "Conversions",
        revenue: "Recorded value by currency",
        unavailable: "Not measurable",
        reportDefinition: "Conversion definition",
        currentDefinition: "Versioned browser and business outcomes",
        legacyDefinition: "Historical version",
        macro: "Macro-conversions",
        micro: "Micro-conversions",
        rate: "Conversion rate",
        grossPaid: "Gross payments received",
        orderValue: "Recorded order value",
        allGoals: "All goals",
      };
export function defaultPeriod(timezone: string, days = 28, now = new Date()) {
  let date: string;
  try {
    date = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    date = now.toISOString().slice(0, 10);
  }
  const end = Date.parse(date) - 86400000;
  return {
    startDate: new Date(end - (days - 1) * 86400000).toISOString().slice(0, 10),
    endDate: new Date(end).toISOString().slice(0, 10),
  };
}
export function validReportRange(start: string, end: string) {
  const valid = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
  return (
    valid(start) &&
    valid(end) &&
    end >= start &&
    Date.parse(end) - Date.parse(start) < 366 * 86400000
  );
}
export function metricNumber(
  value: number | null | undefined,
  metric: ReportMetric,
  locale: string,
) {
  if (value == null || !Number.isFinite(value)) return "—";
  if (metric === "bounceRate")
    return new Intl.NumberFormat(locale, {
      style: "percent",
      maximumFractionDigits: 1,
    }).format(value);
  if (metric === "averageDurationSeconds")
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)} s`;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
    value,
  );
}
const reasons: Record<string, [string, string]> = {
  CONVERSION_ELIGIBLE_SESSIONS_UNAVAILABLE: [
    "No eligible browser sessions were observed.",
    "Es wurden keine auswertbaren Browsersitzungen beobachtet.",
  ],
  CONFIRMED_CONVERSIONS_UNATTRIBUTED: [
    "Some confirmed outcomes have no verified browser attribution.",
    "Für einige bestätigte Ergebnisse fehlt eine verifizierte Browserzuordnung.",
  ],
  CPA_MACRO_GOAL_REQUIRED: [
    "Select an individual macro-conversion goal to calculate CPA.",
    "Wähle ein einzelnes Macro-Conversion-Ziel für den CPA.",
  ],
  CONFIRMED_ATTRIBUTION_INCOMPLETE: [
    "The confirmed outcomes cannot all be matched to the campaign and period.",
    "Die bestätigten Ergebnisse lassen sich nicht vollständig der Kampagne und dem Zeitraum zuordnen.",
  ],
  CONVERSIONS_PENDING: [
    "Conversion processing is catching up. Counts and values are not yet available.",
    "Conversions werden noch verarbeitet. Anzahl und Werte sind noch nicht verfügbar.",
  ],
  CONVERSION_VALUE_PARTIAL: [
    "Some conversions have no authenticated value.",
    "Für einige Conversions fehlt ein authentifizierter Wert.",
  ],
  CONVERSION_CURRENCY_MISMATCH: [
    "Some values do not match the goal currency.",
    "Einige Werte entsprechen nicht der Zielwährung.",
  ],
  GOALS_NOT_CONFIGURED_FOR_PERIOD: [
    "No goal definitions exist for this period.",
    "Für diesen Zeitraum sind keine Zieldefinitionen vorhanden.",
  ],
  FUNNEL_IDENTIFIERS_INCOMPLETE: [
    "Some funnel conversions have no session identity.",
    "Einigen Funnel-Conversions fehlt eine Sitzungskennung.",
  ],
  FUNNEL_WINDOW_INCOMPLETE: [
    "Some funnel time windows are still open.",
    "Einige Funnel-Zeitfenster sind noch offen.",
  ],
  FUNNELS_NOT_CONFIGURED_FOR_PERIOD: [
    "No funnel definitions exist for this period.",
    "Für diesen Zeitraum sind keine Funnel-Definitionen vorhanden.",
  ],

  SESSION_IDENTIFIERS_INCOMPLETE: [
    "Some events lack session identifiers.",
    "Für einige Ereignisse fehlen Sitzungskennungen.",
  ],
  VISITOR_IDENTIFIERS_INCOMPLETE: [
    "Some events lack visitor identifiers.",
    "Für einige Ereignisse fehlen Besucherkennungen.",
  ],
  NO_OBSERVATIONS: [
    "No observations exist for this selection.",
    "Für diese Auswahl liegen keine Beobachtungen vor.",
  ],
  MATOMO_IMPORTED_AGGREGATES: [
    "Imported Matomo aggregates; provider definitions apply.",
    "Importierte Matomo-Summen; die Definitionen des Providers gelten.",
  ],
  MATOMO_RANGE_UNIQUE_VISITORS_UNAVAILABLE: [
    "Unique visitors cannot be added across imported days.",
    "Eindeutige Besucher lassen sich nicht über importierte Tage addieren.",
  ],
  MATOMO_CURRENCY_OPERATOR_SUPPLIED: [
    "Currency labels originate from the imported report.",
    "Währungsangaben stammen aus dem importierten Bericht.",
  ],
  MATOMO_INCOMPATIBLE_REPORT_DENOMINATORS: [
    "Imported report denominators are incompatible.",
    "Die Bezugsgrößen der importierten Berichte sind nicht kompatibel.",
  ],
  MATOMO_DIMENSION_UNAVAILABLE: [
    "This breakdown is unavailable in the imported reports.",
    "Diese Aufschlüsselung ist in den importierten Berichten nicht verfügbar.",
  ],
  MISSING_OBSERVATION_DAYS: [
    "Some days have no observations.",
    "Für einige Tage fehlen Beobachtungen.",
  ],
  MATOMO_ROW_LIMIT: [
    "The imported report row limit was reached.",
    "Das Zeilenlimit des importierten Berichts wurde erreicht.",
  ],
  COST_DATA_UNAVAILABLE: [
    "Matching campaign cost and click data are unavailable.",
    "Passende Kampagnenkosten und Klickdaten sind nicht verfügbar.",
  ],
  AGGREGATES_PENDING: [
    "Hourly and daily summary tables are catching up. Raw report queries remain current.",
    "Stunden- und Tageszusammenfassungen werden nachgeführt. Berichtsabfragen aus Rohdaten bleiben aktuell.",
  ],
  PENDING_EVENTS: [
    "Received events are still being processed.",
    "Empfangene Ereignisse werden noch verarbeitet.",
  ],
  QUARANTINED_EVENTS: [
    "Some events could not be processed.",
    "Einige Ereignisse konnten nicht verarbeitet werden.",
  ],
  CONFIGURATION_STALE: [
    "The collector configuration refresh is overdue.",
    "Die Prüfung der Collector-Konfiguration ist überfällig.",
  ],
  TRACKING_DISABLED: [
    "Collection is disabled for this site.",
    "Die Erfassung ist für diese Website deaktiviert.",
  ],
  RETENTION_LIMIT: [
    "The requested period exceeds retained raw data.",
    "Der Zeitraum reicht über die aufbewahrten Rohdaten hinaus.",
  ],
  GEOGRAPHY_PARTIAL: [
    "Only some events carry trusted server geography.",
    "Nur einige Ereignisse enthalten Geodaten aus authentifizierten Serverereignissen.",
  ],
  GEOGRAPHY_UNAVAILABLE: [
    "Geographic data is unavailable.",
    "Geodaten sind nicht verfügbar.",
  ],
  CONVERSIONS_NOT_IMPLEMENTED: [
    "Conversions are unavailable.",
    "Conversions sind nicht verfügbar.",
  ],
  OPEN_PERIOD: [
    "This period is still in progress.",
    "Dieser Zeitraum ist noch nicht abgeschlossen.",
  ],
  OBSERVATION_COVERAGE_UNKNOWN: [en.observedHint, de.observedHint],
};
export const reasonText = (reason: string, locale: "en" | "de") =>
  reasons[reason]?.[locale === "de" ? 1 : 0] ??
  reportText(locale).unknownReason;
