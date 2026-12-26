import type { Locale } from "@/lib/i18n";

const channels = {
  organic_search: ["Organic search", "Organische Suche"],
  paid_search: ["Paid search", "Bezahlte Suche"],
  paid_social: ["Paid social", "Bezahlte Social-Media-Werbung"],
  paid_other: ["Other paid traffic", "Sonstige bezahlte Zugriffe"],
  social: ["Social media", "Social Media"],
  email: ["Email or newsletter", "E-Mail oder Newsletter"],
  referral: ["External referral", "Externer Verweis"],
  direct: ["Observed direct", "Direkt beobachtet"],
  unknown: ["Unknown", "Unbekannt"],
} as const;

export const channelLabel = (channel: string | null, locale: Locale) =>
  channels[channel as keyof typeof channels]?.[locale === "de" ? 1 : 0] ??
  channels.unknown[locale === "de" ? 1 : 0];

const labels = {
  title: ["Attribution", "Attribution"],
  attributionIntro: [
    "Explore how observed sources and campaigns are associated with visits and conversions.",
    "Untersuche, welchen beobachteten Quellen und Kampagnen Besuche und Conversions zugeordnet werden.",
  ],
  analysis: ["Analyze attribution", "Attribution auswerten"],
  chooseSite: ["Choose a website or app", "Website oder App auswählen"],
  campaignLinks: ["Campaign link generator", "Kampagnenlink-Generator"],
  registeredCampaign: ["Registered campaign", "Registrierte Kampagne"],
  noCampaigns: ["No registered campaigns", "Keine registrierten Kampagnen"],
  chooseCampaign: [
    "Choose a registered campaign",
    "Registrierte Kampagne auswählen",
  ],
  destination: ["Destination URL", "Ziel-URL"],
  preview: ["Generate preview", "Vorschau erzeugen"],
  replaceExisting: [
    "Replace existing UTM parameters in the preview",
    "Vorhandene UTM-Parameter in der Vorschau ersetzen",
  ],
  generatedLink: ["Generated link", "Erzeugter Link"],
  copyLink: ["Copy link", "Link kopieren"],
  copied: ["Link copied.", "Link kopiert."],
  copyFailed: [
    "Select the link and copy it manually.",
    "Wähle den Link aus und kopiere ihn manuell.",
  ],
  newCampaign: ["Register campaign", "Kampagne registrieren"],
  saveCampaign: ["Save campaign", "Kampagne speichern"],
  cancel: ["Cancel", "Abbrechen"],
  campaignLabel: ["Campaign label", "Kampagnenbezeichnung"],
  registeredCodes: [
    "Use public campaign codes. Keep personal information, search phrases, and individual click identifiers out of the fields.",
    "Verwende öffentliche Kampagnencodes. Persönliche Angaben, Suchphrasen und individuelle Klickkennungen gehören nicht in die Felder.",
  ],
  chooseChannel: ["Choose a channel", "Kanal auswählen"],
  aliases: [
    "Exact historical aliases, one per line",
    "Exakte historische Aliasse, einer pro Zeile",
  ],
  model: ["Attribution model", "Attributionsmodell"],
  dataThrough: ["Latest event received", "Zuletzt empfangenes Ereignis"],
  dimension: ["Group by", "Gruppierung"],
  session_source: ["Observed session source", "Beobachtete Sitzungsquelle"],
  first_touch: ["First touch", "Erster Kontakt"],
  last_non_direct: ["Last non-direct", "Letzter nicht direkter Kontakt"],
  session_source_hint: [
    "Uses the first observed source in the session.",
    "Verwendet die erste beobachtete Quelle der Sitzung.",
  ],
  first_touch_hint: [
    "Uses the earliest eligible observed contact within the identification window.",
    "Verwendet den frühesten zulässigen beobachteten Kontakt im Wiedererkennungsfenster.",
  ],
  last_non_direct_hint: [
    "Uses the most recent eligible non-direct contact. An observed direct visit does not replace it.",
    "Verwendet den jüngsten zulässigen nicht direkten Kontakt. Ein direkt beobachteter Besuch überschreibt ihn nicht.",
  ],
  campaign: ["Campaign", "Kampagne"],
  source: ["Source", "Quelle"],
  allSources: ["All sources", "Alle Quellen"],
  country: ["Country", "Land"],
  region: ["Region", "Region"],
  channel: ["Channel", "Kanal"],
  unknown: ["Unknown", "Unbekannt"],
  unattributed: ["Unattributed", "Ohne Zuordnung"],
  allCampaigns: ["All campaigns", "Alle Kampagnen"],
  macroGoal: ["Confirmed macro goal", "Bestätigtes Macro-Ziel"],
  allGoals: ["All macro goals", "Alle Macro-Ziele"],
  events: ["Events", "Ereignisse"],
  testTraffic: ["Test traffic", "Testtraffic"],
  lookback: ["Lookback window", "Rückblickfenster"],
  days: ["days", "Tage"],
  shownRows: ["shown of", "angezeigt von"],
  previous: ["Previous", "Zurück"],
  next: ["Next", "Weiter"],
  clearCampaign: ["Clear campaign filter", "Kampagnenfilter entfernen"],
  costBinding: [
    "Link verified campaign costs",
    "Belegte Kampagnenkosten zuordnen",
  ],
  costSource: ["Cost source", "Kostenquelle"],
  costAccount: ["Advertising account ID", "Werbekonto-ID"],
  externalCampaign: ["External campaign ID", "Externe Kampagnen-ID"],
  currency: ["Currency code", "Währungscode"],
  timezone: ["Cost time zone (IANA)", "Zeitzone der Kosten (IANA)"],
  cost: ["Campaign cost", "Kampagnenkosten"],
  cpa: ["Cost per conversion", "Kosten pro Conversion"],
  roas: ["ROAS", "ROAS"],
  noCost: [
    "CPA and ROAS require verified costs for the same campaign, period, and currency.",
    "CPA und ROAS setzen belegte Kosten für dieselbe Kampagne, denselben Zeitraum und dieselbe Währung voraus.",
  ],
} as const;

export const attributionText = (locale: Locale) => (key: keyof typeof labels) =>
  labels[key][locale === "de" ? 1 : 0];

const performanceReasons: Record<string, readonly [string, string]> = {
  COST_DATA_UNAVAILABLE: [
    "No verified campaign costs are available.",
    "Es liegen keine belegten Kampagnenkosten vor.",
  ],
  COST_ATTRIBUTION_MISMATCH: [
    "The cost binding does not match the campaign or period.",
    "Die Kostenzuordnung passt nicht zur Kampagne oder zum Zeitraum.",
  ],
  COST_DATA_INCOMPLETE: [
    "The cost data is incomplete.",
    "Die Kostendaten sind unvollständig.",
  ],
  ATTRIBUTION_COST_COHORT_UNVERIFIED: [
    "Cost and confirmed outcomes are not yet verified for the same acquisition cohort.",
    "Kosten und bestätigte Ergebnisse sind noch nicht für dieselbe Akquisitionskohorte belegt.",
  ],
  CAMPAIGN_DIMENSION_REQUIRED: [
    "Use campaign grouping for campaign cost and return ratios.",
    "Wähle die Gruppierung nach Kampagne für Kosten- und Renditekennzahlen.",
  ],
  REVENUE_CURRENCY_OR_COVERAGE_MISMATCH: [
    "Revenue and cost currency or coverage differ.",
    "Umsatz und Kosten unterscheiden sich in Währung oder Abdeckung.",
  ],
  ANALYTICS_COVERAGE_INCOMPLETE: [
    "Analytics coverage is incomplete.",
    "Die Analytics-Abdeckung ist unvollständig.",
  ],
};

export const performanceReason = (reason: string, locale: Locale) =>
  performanceReasons[reason]?.[locale === "de" ? 1 : 0];

const attributionReasons: Record<string, readonly [string, string]> = {
  MACRO_GOAL_UNAVAILABLE: [
    "The selected macro goal has no applicable definition in this period.",
    "Für das gewählte Macro-Ziel gilt in diesem Zeitraum keine Definition.",
  ],
  NO_ATTRIBUTION_OBSERVATIONS: [
    "No applicable attribution observations exist for this selection.",
    "Für diese Auswahl liegen keine passenden Attributionsbeobachtungen vor.",
  ],
  HISTORICAL_OBSERVATIONS_WITHOUT_AP04: [
    "Some observations predate versioned attribution.",
    "Einige Beobachtungen stammen aus der Zeit vor der versionierten Attribution.",
  ],
  UNKNOWN_ACQUISITION: [
    "Some events lack an eligible observed source.",
    "Für einige Ereignisse fehlt eine zulässige beobachtete Quelle.",
  ],
  UNKNOWN_IDENTITIES: [
    "Some events have no eligible visitor or session identifiers.",
    "Für einige Ereignisse fehlen zulässige Besucher- oder Sitzungskennungen.",
  ],
  AMBIGUOUS_SESSION_IDENTITIES: [
    "Some session identifiers match multiple visitors in this selection.",
    "Einige Sitzungskennungen passen in dieser Auswahl zu mehreren Besuchern.",
  ],
  UNRECOGNIZED_CAMPAIGN: [
    "Some entries contain a campaign code unavailable to the collector.",
    "Einige Einstiege enthalten einen Kampagnencode, der dem Collector nicht vorliegt.",
  ],
  INVALID_CAMPAIGN: [
    "Some entries contain invalid or conflicting campaign parameters.",
    "Einige Einstiege enthalten ungültige oder widersprüchliche Kampagnenparameter.",
  ],
  UNATTRIBUTED_CONFIRMED_OUTCOMES: [
    "Some confirmed conversions lack a verified acquisition link.",
    "Für einige bestätigte Conversions fehlt ein verifizierter Bezug zur Besucherquelle.",
  ],
  UNKNOWN_GEOGRAPHY: [
    "Some events lack consented or verified location data.",
    "Für einige Ereignisse fehlen freigegebene oder bestätigte Standortdaten.",
  ],
  PENDING_EVENTS: [
    "Some events are waiting to be processed.",
    "Einige Ereignisse warten auf die Verarbeitung.",
  ],
  QUARANTINED_EVENTS: [
    "Some events are quarantined.",
    "Einige Ereignisse liegen in Quarantäne.",
  ],
  PENDING_MATERIALIZATION: [
    "Some derived conversion data is still being processed.",
    "Einige abgeleitete Conversion-Daten werden noch verarbeitet.",
  ],
  RETENTION_LIMIT: [
    "Part of the selection falls outside the available retention period.",
    "Ein Teil der Auswahl liegt außerhalb der verfügbaren Aufbewahrungsfrist.",
  ],
  LATE_ARRIVAL_WINDOW_OPEN: [
    "Late events can still change this report.",
    "Verspätete Ereignisse können diesen Bericht noch verändern.",
  ],
  OPEN_PERIOD: [
    "The selected period is still open.",
    "Der gewählte Zeitraum läuft noch.",
  ],
};

export const attributionReason = (reason: string, locale: Locale) =>
  attributionReasons[reason]?.[locale === "de" ? 1 : 0] ??
  performanceReason(reason, locale);
