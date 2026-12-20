"use client";
import { usd } from "@/lib/api";
import { Badge } from "@/components/ui/primitives";
import { agentHref, triggerText } from "@/platform/agents/logic";
import { agentStatusText, modeText } from "@/platform/agents/text";
import type { AgentStatus, Trigger } from "@/platform/agents/types";
import { AppLink } from "@/platform/ui/app-link";

// How the approvals inbox explains a request (Approval UX v2): a readable
// title, what approving does (inside Orbit, paid, external, public,
// governance), why it waits for a person, when it expires, and the technical
// facts only in a collapsed diagnostics area. Module renderers keep their own
// content; this frames every request the same way.

export type Effect =
  | "internal"
  | "paid"
  | "external"
  | "public"
  | "deletion"
  | "governance";

export type Presentation = {
  module: string;
  effect: Effect;
  internal: boolean;
  mandatable: boolean;
};

type Text = { en: string; de: string };

const AGENT_LIFECYCLE = "platform.mcp.agent_lifecycle_propose";
const AGENT_RUN = "platform.mcp.agent_run_propose";
const INVENTORY_STOCK_BLOCK = "inventory.mcp.inventory_propose_stock_block";
const SEO_RESEARCH = "seo.mcp.seo_keyword_research_propose";
const SEO_RESEARCH_ADOPT = "seo.mcp.seo_keyword_research_adopt_propose";
const SEO_COMPETITIVE_RESEARCH = "seo.mcp.seo_competitive_research_propose";
const SEO_TRACK_SAVE = "seo.mcp.seo_competitive_track_save_propose";
const SEO_TRACK_RUN = "seo.mcp.seo_competitive_track_run_propose";
const SEO_PAID_ACTIONS = new Set([
  SEO_RESEARCH,
  SEO_COMPETITIVE_RESEARCH,
  SEO_TRACK_SAVE,
  SEO_TRACK_RUN,
]);
const AGENT_ACTIONS = new Map<string, Text>([
  ["activate", { en: "Activate agent", de: "Agenten aktivieren" }],
  ["pause", { en: "Pause agent", de: "Agenten pausieren" }],
  ["resume", { en: "Resume agent", de: "Agenten fortsetzen" }],
  ["disable", { en: "Disable agent", de: "Agenten deaktivieren" }],
  ["start", { en: "Start agent run", de: "Agentenlauf starten" }],
  ["cancel", { en: "Cancel agent run", de: "Agentenlauf abbrechen" }],
  ["retry", { en: "Retry agent run", de: "Agentenlauf wiederholen" }],
]);
const isAgentRequest = (actionType: string) =>
  actionType === AGENT_LIFECYCLE || actionType === AGENT_RUN;

const TITLES: Record<string, Text> = {
  "image.generate": { en: "Generate image", de: "Bild erzeugen" },
  "content.schedule": { en: "Schedule post", de: "Beitrag terminieren" },
  "content_package.start": {
    en: "Prepare content package",
    de: "Inhaltspaket vorbereiten",
  },
  "platform.task.start": {
    en: "Start an assistant work order",
    de: "Arbeitsauftrag für den Assistenten starten",
  },
  [AGENT_LIFECYCLE]: {
    en: "Change agent status",
    de: "Agentenstatus ändern",
  },
  [AGENT_RUN]: {
    en: "Control agent run",
    de: "Agentenlauf steuern",
  },
  "platform.mcp.project_configuration_update": {
    en: "Change project configuration",
    de: "Projektkonfiguration ändern",
  },
  "platform.mcp.ai_spend_policy_update": {
    en: "Change AI spending authority",
    de: "KI-Ausgabenrahmen ändern",
  },
  "platform.mcp.ai_models_update": {
    en: "Change AI models",
    de: "KI-Modelle ändern",
  },
  "marketing.mcp.marketing_create_campaign": {
    en: "Create campaign draft",
    de: "Kampagnenentwurf anlegen",
  },
  "marketing.mcp.marketing_update_campaign": {
    en: "Update campaign draft",
    de: "Kampagnenentwurf ändern",
  },
  "marketing.mcp.marketing_request_image": {
    en: "Request a generated image",
    de: "KI-Bild anfordern",
  },
  "marketing.mcp.marketing_schedule_content": {
    en: "Schedule content",
    de: "Inhalt terminieren",
  },
  "marketing.mcp.marketing_prepare_package": {
    en: "Prepare content package",
    de: "Inhaltspaket vorbereiten",
  },
  "marketing.mcp.marketing_creative_preview_create": {
    en: "Create internal creative preview",
    de: "Interne Creative-Vorschau erstellen",
  },
  "marketing.mcp.marketing_policy_update": {
    en: "Change publishing rules",
    de: "Veröffentlichungsregeln ändern",
  },
  "marketing.mcp.integrations_configure": {
    en: "Change Postiz integration",
    de: "Postiz-Anbindung ändern",
  },
  "knowledge.mcp.knowledge_add_source": {
    en: "Add knowledge source",
    de: "Wissensquelle hinzufügen",
  },
  "knowledge.mcp.knowledge_add_document": {
    en: "Add document to knowledge",
    de: "Dokument zum Wissen hinzufügen",
  },
  "knowledge.mcp.knowledge_import_url": {
    en: "Import web page into knowledge",
    de: "Webseite ins Wissen importieren",
  },
  "knowledge.mcp.knowledge_propose_fact": {
    en: "Propose fact",
    de: "Fakt vorschlagen",
  },
  "knowledge.mcp.knowledge_verify_fact": {
    en: "Verify fact",
    de: "Fakt bestätigen",
  },
  "knowledge.mcp.knowledge_withdraw_fact": {
    en: "Withdraw fact",
    de: "Fakt zurückziehen",
  },
  "knowledge.mcp.knowledge_evaluate": {
    en: "Evaluate knowledge search",
    de: "Wissenssuche bewerten",
  },
  [SEO_RESEARCH]: {
    en: "Run paid keyword research",
    de: "Kostenpflichtige Keyword-Recherche starten",
  },
  [SEO_COMPETITIVE_RESEARCH]: {
    en: "Run paid SEO analysis",
    de: "Kostenpflichtige SEO-Analyse starten",
  },
  [SEO_TRACK_SAVE]: {
    en: "Save rank tracking",
    de: "Rank-Tracking speichern",
  },
  [SEO_TRACK_RUN]: {
    en: "Run a paid rank measurement",
    de: "Kostenpflichtige Ranking-Messung starten",
  },
  "seo.mcp.seo_keyword_create_propose": {
    en: "Add keyword to the website",
    de: "Keyword zur Website hinzufügen",
  },
  "seo.mcp.seo_keyword_update_propose": {
    en: "Update website keyword",
    de: "Keyword der Website bearbeiten",
  },
  "seo.mcp.seo_keyword_bulk_update_propose": {
    en: "Update selected keywords",
    de: "Ausgewählte Keywords bearbeiten",
  },
  "seo.mcp.seo_keyword_cluster_save_propose": {
    en: "Save keyword cluster",
    de: "Keyword-Cluster speichern",
  },
  [SEO_RESEARCH_ADOPT]: {
    en: "Add selected research keywords",
    de: "Ausgewählte Recherche-Keywords übernehmen",
  },
  [INVENTORY_STOCK_BLOCK]: {
    en: "Temporarily block stock",
    de: "Bestand vorübergehend sperren",
  },
  "finance.mcp.finance_retry_extraction": {
    en: "Read document again",
    de: "Beleg erneut auslesen",
  },
};

/** Lower-case words of an operation name without its module prefix. */
function words(actionType: string) {
  const name = actionType.split(".").at(-1) ?? actionType;
  const plain = name.replace(/^(marketing|support|knowledge|finance|work|issues|platform)_/u, "");
  const text = plain.replace(/[_.]+/gu, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : actionType;
}

/** A readable title for any action type; never the raw identifier. */
export function approvalTitle(
  actionType: string,
  de: boolean,
  operation?: Record<string, unknown>,
) {
  const agentAction =
    isAgentRequest(actionType) && typeof operation?.action === "string"
      ? AGENT_ACTIONS.get(operation.action)
      : undefined;
  const known = agentAction ?? TITLES[actionType];
  return known ? (de ? known.de : known.en) : words(actionType);
}

const MODULES: Record<string, Text> = {
  platform: { en: "Orbit", de: "Orbit" },
  marketing: { en: "Marketing", de: "Marketing" },
  support: { en: "Support", de: "Support" },
  knowledge: { en: "Knowledge", de: "Wissen" },
  finance: { en: "Finance", de: "Finanzen" },
  inventory: { en: "Inventory", de: "Lager" },
  work: { en: "Projects", de: "Projektmanagement" },
  issues: { en: "Issues", de: "Issues" },
  seo: { en: "SEO", de: "SEO" },
};
export function moduleLabel(module: string, de: boolean) {
  const known = MODULES[module];
  return known ? (de ? known.de : known.en) : module;
}

const EFFECTS: Record<
  Effect,
  {
    tone: "neutral" | "warning" | "danger" | "blue";
    label: Text;
    reason: Text;
  }
> = {
  internal: {
    tone: "neutral",
    label: { en: "Inside Orbit", de: "Nur in Orbit" },
    reason: {
      en: "It changes data in Orbit only.",
      de: "Ändert nur Daten in Orbit.",
    },
  },
  paid: {
    tone: "blue",
    label: { en: "Paid AI, inside Orbit", de: "Kostenpflichtige KI, nur in Orbit" },
    reason: {
      en: "It spends AI budget up to the amount shown. Nothing leaves Orbit.",
      de: "Verbraucht KI-Budget bis zum angezeigten Betrag. Nichts verlässt Orbit.",
    },
  },
  external: {
    tone: "warning",
    label: { en: "Leaves Orbit", de: "Verlässt Orbit" },
    reason: {
      en: "It sends or writes something outside Orbit (for example to a customer or another service). Every such action needs your decision.",
      de: "Sendet oder schreibt etwas außerhalb von Orbit (etwa an einen Kunden oder einen anderen Dienst). Jede solche Aktion braucht deine Entscheidung.",
    },
  },
  public: {
    tone: "danger",
    label: { en: "Public", de: "Öffentlich" },
    reason: {
      en: "It publishes or schedules public content. Every post needs its own approval of exactly this content.",
      de: "Veröffentlicht oder terminiert öffentliche Inhalte. Jeder Beitrag braucht eine eigene Freigabe genau dieses Inhalts.",
    },
  },
  deletion: {
    tone: "danger",
    label: { en: "Deletes", de: "Löscht" },
    reason: {
      en: "It deletes data. Deletions always need your decision.",
      de: "Löscht Daten. Löschungen brauchen immer deine Entscheidung.",
    },
  },
  governance: {
    tone: "warning",
    label: { en: "Rules and budget", de: "Regeln und Budget" },
    reason: {
      en: "It changes rules, budgets or integrations. Such changes always need an owner's decision.",
      de: "Ändert Regeln, Budgets oder Anbindungen. Solche Änderungen brauchen immer die Entscheidung eines Inhabers.",
    },
  },
};

/** "in 3 h", "in 2 days", "expired": how long the request can still be decided. */
export function expiresIn(iso: string, de: boolean, now = Date.now()) {
  const ms = Date.parse(iso) - now;
  if (Number.isNaN(ms)) return "—";
  if (ms <= 0) return de ? "abgelaufen" : "expired";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return de ? `in ${minutes} Min.` : `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return de ? `in ${hours} Std.` : `in ${hours} h`;
  const days = Math.round(hours / 24);
  return de ? `in ${days} Tagen` : `in ${days} days`;
}

type Item = {
  id: string;
  version: number;
  actionType: string;
  riskClass?: string;
  packageHash: string;
  costCeilingMicros: number;
  expiresAt: string;
  requestedBy: { kind: string; userId: string; clientId?: string };
  presentation?: Presentation;
  authorizationOnly?: boolean;
};

function seoApprovalUsd(micros: number, de: boolean) {
  return new Intl.NumberFormat(de ? "de-DE" : "en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 6,
  }).format(micros / 1_000_000);
}

/**
 * The frame line of every request: module, effect badge, why it waits,
 * the cost limit (when there is one) and the remaining time.
 */
export function ApprovalContext({
  item,
  de,
  isOwner,
  operation,
}: {
  item: Item;
  de: boolean;
  isOwner?: boolean;
  operation?: Record<string, unknown>;
}) {
  const p = item.presentation;
  if (!p) return null;
  const isAgentRun = item.actionType === AGENT_RUN;
  const cancelsRun = isAgentRun && operation?.action === "cancel";
  const savesInactiveTracking = item.actionType === SEO_TRACK_SAVE && item.costCeilingMicros === 0;
  const effect = EFFECTS[cancelsRun || savesInactiveTracking ? "internal" : p.effect] ?? EFFECTS.internal;
  const agentRunReason = cancelsRun
    ? {
        en: "Stops the run at its next check. Work already performed remains.",
        de: "Stoppt den Lauf bei der nächsten Prüfung. Bereits ausgeführte Arbeit bleibt bestehen.",
      }
    : {
        en: "Queues a run of the approved agent version within the displayed cost limit.",
        de: "Stellt einen Lauf der freigegebenen Agentenversion mit der angezeigten Kostenobergrenze in die Warteschlange.",
      };
  const isRecurringTracking =
    item.actionType === SEO_TRACK_SAVE && item.costCeilingMicros > 0;
  const isSeoResearch =
    SEO_PAID_ACTIONS.has(item.actionType) &&
    (item.actionType !== SEO_TRACK_SAVE || isRecurringTracking);
  const ceiling = isSeoResearch
    ? seoApprovalUsd(item.costCeilingMicros, de)
    : usd(item.costCeilingMicros);
  const reason = isRecurringTracking
    ? {
        en: "Allows recurring measurements at the displayed interval. Each authorized run sends the displayed search terms to the SEO provider and checks the available budget.",
        de: "Erlaubt wiederkehrende Messungen im angezeigten Intervall. Bei jeder freigegebenen Messung prüft Orbit das verfügbare Budget und sendet die angezeigten Suchparameter an den SEO-Anbieter.",
      }
    : isSeoResearch
      ? {
          en: "Queues a request that sends the displayed research inputs to the connected SEO provider within the displayed cost limit.",
          de: "Stellt eine Anfrage in die Warteschlange, die die angezeigten Recherche-Eingaben im Rahmen der Kostenobergrenze an den verbundenen SEO-Anbieter sendet.",
        }
      : isAgentRun
        ? agentRunReason
        : effect.reason;
  const label = isSeoResearch
    ? { en: "Paid provider request", de: "Kostenpflichtige Anbieteranfrage" }
    : isAgentRun && !cancelsRun
      ? { en: "Uses AI budget", de: "Verbraucht KI-Budget" }
      : effect.label;
  return (
    <div className="approval-context">
      <p className="approval-context-badges">
        <Badge tone="neutral">{moduleLabel(p.module, de)}</Badge>{" "}
        {item.authorizationOnly ? (
          <Badge tone="neutral">{de ? "Berechtigungsentscheidung" : "Authorization"}</Badge>
        ) : (
          <Badge tone={effect.tone}>{de ? label.de : label.en}</Badge>
        )}
        {item.costCeilingMicros > 0 && (
          <>
            {" "}
            <Badge tone="blue">
              {de ? "höchstens" : "at most"} {ceiling}
              {isRecurringTracking && (de ? " je Messung" : " per measurement")}
            </Badge>
          </>
        )}{" "}
        <span className="chat-package-note">
          {de ? "Entscheidung möglich" : "Can be decided"}{" "}
          <time dateTime={item.expiresAt} title={item.expiresAt}>
            {expiresIn(item.expiresAt, de)}
          </time>
        </span>
      </p>
      {!item.authorizationOnly && (
        <p className="chat-package-note">{de ? reason.de : reason.en}</p>
      )}
      {p.mandatable && (
        <p className="chat-package-note">
          {de
            ? "Keine Agentenberechtigung deckt diese Anfrage ab."
            : "No agent permission covers this request."}
          {isOwner &&
            (de
              ? " Du kannst Agenten diese Aktion innerhalb fester Grenzen ohne Einzelfreigabe erlauben: Verwaltung & Einstellungen → KI → Agentenrechte."
              : " You can let agents do this within fixed limits without a decision each time: Administration & settings → AI → Agent permissions.")}
        </p>
      )}
    </div>
  );
}

/** The technical facts, collapsed: identifiers an owner rarely needs. */
export function ApprovalDiagnostics({
  item,
  de,
  operation,
}: {
  item: Item;
  de: boolean;
  operation?: unknown;
}) {
  return (
    <details className="approval-diagnostics">
      <summary>{de ? "Technische Details" : "Technical details"}</summary>
      <dl>
        <dt>{de ? "Aktionstyp" : "Action type"}</dt>
        <dd>
          <code>{item.actionType}</code>
        </dd>
        {item.riskClass && (
          <>
            <dt>{de ? "Risikoklasse" : "Risk class"}</dt>
            <dd>
              <code>{item.riskClass}</code>
            </dd>
          </>
        )}
        <dt>{de ? "Anfrage" : "Request"}</dt>
        <dd>
          <code>
            {item.id} · v{item.version}
          </code>
        </dd>
        <dt>{de ? "Inhalts-Hash" : "Content hash"}</dt>
        <dd>
          <code>{item.packageHash}</code>
        </dd>
        <dt>{de ? "Angefragt von" : "Requested by"}</dt>
        <dd>
          <code>
            {item.requestedBy.kind}
            {item.requestedBy.clientId ? ` · ${item.requestedBy.clientId}` : ""}
          </code>
        </dd>
      </dl>
      {operation !== undefined && (
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {JSON.stringify(operation, null, 2)}
        </pre>
      )}
    </details>
  );
}

const HIDDEN_FIELDS = new Set(["approvalContext", "idempotencyKey"]);

/** A readable label for an argument name: `maxBudgetMicros` → "Max budget". */
function fieldLabel(key: string) {
  const plain = key
    .replace(/Micros$/u, "")
    .replace(/([a-z])([A-Z])/gu, "$1 $2")
    .replace(/_/gu, " ")
    .toLowerCase();
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}
function fieldValue(key: string, value: unknown): string {
  if (typeof value === "number" && /Micros$/u.test(key)) return usd(value);
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "✓" : "—";
  if (Array.isArray(value) && value.every((v) => typeof v === "string"))
    return value.join(", ");
  return JSON.stringify(value);
}

const AGENT_FIELDS = new Map<string, Text>([
  ["agentName", { en: "Agent", de: "Agent" }],
  ["version", { en: "Configuration revision", de: "Konfigurationsstand" }],
  ["status", { en: "Current status", de: "Aktueller Status" }],
  ["mode", { en: "Mode", de: "Modus" }],
  ["modules", { en: "Modules", de: "Module" }],
  ["tools", { en: "Tools", de: "Tools" }],
  ["activationVersion", { en: "Activated version", de: "Aktivierte Version" }],
  ["workOrderId", { en: "Run ID", de: "Lauf-ID" }],
  ["goal", { en: "Goal", de: "Auftrag" }],
  ["subject", { en: "Subject", de: "Bezugsobjekt" }],
  ["ceilingMicros", { en: "Cost limit per run", de: "Kostenobergrenze pro Lauf" }],
  ["monthlyCeilingMicros", { en: "Monthly cost limit", de: "Monatliche Kostenobergrenze" }],
  ["triggers", { en: "Triggers", de: "Auslöser" }],
]);
const INVENTORY_STOCK_BLOCK_FIELDS: Record<string, Text> = {
  itemId: { en: "Stock position", de: "Bestandsposition" },
  articleId: { en: "Article", de: "Artikel" },
  stockLocationId: { en: "Stock location", de: "Lagerplatz" },
  positionVersion: { en: "Stock position revision", de: "Stand der Bestandsposition" },
  articleVersion: { en: "Article revision", de: "Artikelstand" },
  baseUnit: { en: "Base unit", de: "Basiseinheit" },
  quantity: { en: "Quantity to block", de: "Sperrmenge" },
  freeBefore: { en: "Available before", de: "Vorher frei" },
  freeAfter: { en: "Available after", de: "Nachher frei" },
  expiresAt: { en: "Block expires at", de: "Sperre endet am" },
};
const SEO_KEYWORD_FIELDS: Record<string, Text> = {
  websiteId: { en: "Website ID", de: "Website-ID" },
  keywordId: { en: "Keyword ID", de: "Keyword-ID" },
  keywordIds: { en: "Keyword IDs", de: "Keyword-IDs" },
  researchId: { en: "Research run ID", de: "Recherchelauf-ID" },
  researchCount: { en: "Research runs", de: "Rechercheläufe" },
  reviewKeywords: { en: "Keywords to adopt", de: "Keywords zur Übernahme" },
  provider: { en: "Provider", de: "Anbieter" },
  capability: { en: "Operation", de: "Vorgang" },
  pricingVersion: { en: "Pricing version", de: "Preisstand" },
  country: { en: "Country", de: "Land" },
  language: { en: "Language", de: "Sprache" },
  limit: { en: "Result limit", de: "Ergebnislimit" },
  keyword: { en: "Keyword", de: "Keyword" },
  keywords: { en: "Keywords", de: "Keywords" },
  domain: { en: "Domain", de: "Domain" },
  url: { en: "URL", de: "URL" },
  market: { en: "Market", de: "Markt" },
  stage: { en: "Stage", de: "Phase" },
  clusterId: { en: "Cluster ID", de: "Cluster-ID" },
  parentId: { en: "Parent cluster ID", de: "Übergeordnete Cluster-ID" },
  moveToRoot: { en: "Move to top level", de: "Auf oberste Ebene verschieben" },
  landingPages: { en: "Landing pages", de: "Zielseiten" },
  intent: { en: "Search intent", de: "Suchintention" },
  businessRelevance: { en: "Business relevance", de: "Geschäftliche Relevanz" },
  priority: { en: "Priority", de: "Priorität" },
  targetPosition: { en: "Target position", de: "Zielposition" },
  status: { en: "Status", de: "Status" },
  tags: { en: "Tags", de: "Tags" },
  clearFields: { en: "Fields to clear", de: "Zu leerende Felder" },
  name: { en: "Name", de: "Name" },
  competitor: { en: "Competitor", de: "Wettbewerber" },
  competitors: { en: "Competitors", de: "Wettbewerber" },
  trackingId: { en: "Tracking ID", de: "Tracking-ID" },
  device: { en: "Device", de: "Gerät" },
  engine: { en: "Search engine", de: "Suchmaschine" },
  location: { en: "Location code", de: "Standortcode" },
  depth: { en: "Rank depth", de: "Ranking-Tiefe" },
  mode: { en: "Analysis type", de: "Analysetyp" },
  intervalHours: { en: "Interval in hours", de: "Intervall in Stunden" },
  maxCostMicros: {
    en: "Maximum per measurement",
    de: "Höchstbetrag je Messung",
  },
  enabled: { en: "Activate tracking", de: "Tracking aktivieren" },
};
const AGENT_DIAGNOSTIC_FIELDS = new Set(["agentId", "draftHash", "configHash"]);

const SEO_RESEARCH_STAGES = new Map<string, Text>([
  ["discovered", { en: "Discovered", de: "Entdeckt" }],
  ["selected", { en: "Strategically selected", de: "Strategisch ausgewählt" }],
  ["tracked", { en: "Actively tracked", de: "Aktiv überwacht" }],
]);

export function keywordAdoptionReviewUnavailable(
  actionType: string | undefined,
  operation: Record<string, unknown> | undefined,
) {
  return (
    actionType === SEO_RESEARCH_ADOPT && operation?.selectionUnavailable === true
  );
}

export function keywordAdoptionUnavailableText(de: boolean) {
  return de
    ? "Die ausgewählten Rechercheergebnisse sind nicht mehr verfügbar. Erstelle einen neuen Vorschlag aus verfügbaren Ergebnissen."
    : "The selected research results are no longer available. Create a new proposal using retained results.";
}

function isReviewedKeyword(value: unknown): value is {
  keyword: string;
  country: string;
  language: string;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    "keyword" in value &&
    typeof value.keyword === "string" &&
    "country" in value &&
    typeof value.country === "string" &&
    "language" in value &&
    typeof value.language === "string"
  );
}

function displayedAgentValue(key: string, value: unknown, de: boolean) {
  const locale = de ? "de" : "en";
  if (key === "status" && typeof value === "string")
    return agentStatusText(value as AgentStatus, locale);
  if (key === "mode" && (value === "read" || value === "draft" || value === "execute"))
    return modeText(value, locale);
  if (key === "triggers" && Array.isArray(value)) {
    if (!value.length) return de ? "Keine" : "None";
    return value
      .map((trigger) => {
        if (
          trigger?.kind === "manual" ||
          trigger?.kind === "event" ||
          (trigger?.kind === "schedule" &&
            Array.isArray(trigger.times) &&
            (trigger.days === undefined || Array.isArray(trigger.days)))
        ) {
          return triggerText(trigger as Trigger, locale);
        }
        return fieldValue(key, trigger);
      })
      .join(" · ");
  }
  if (
    key === "subject" &&
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string" &&
    "id" in value &&
    typeof value.id === "string"
  ) {
    return `${value.type} · ${value.id}`;
  }
  return fieldValue(key, value);
}

/** The proposed operation's arguments as labelled values, not raw JSON. */
export function OperationFields({
  operation,
  actionType,
  projectId,
  de = false,
}: {
  operation: Record<string, unknown>;
  actionType?: string;
  projectId?: string;
  de?: boolean;
}) {
  const agentRequest = actionType !== undefined && isAgentRequest(actionType);
  const seoKeywordRequest = actionType?.startsWith("seo.mcp.seo_keyword_") === true ||
    actionType?.startsWith("seo.mcp.seo_competitive_") === true;
  const isKeywordAdoption = actionType === SEO_RESEARCH_ADOPT;
  const reviewUnavailable = keywordAdoptionReviewUnavailable(
    actionType,
    operation,
  );
  const reviewDraft = agentRequest && operation.action === "activate" &&
    projectId && typeof operation.agentId === "string"
    ? agentHref(`/p/${encodeURIComponent(projectId)}/agents`, operation.agentId, "configuration")
    : null;
  const entries = Object.entries(operation).filter(
    ([key, value]) =>
      !HIDDEN_FIELDS.has(key) &&
      !(isKeywordAdoption && key === "selectionUnavailable") &&
      !(reviewUnavailable && key === "reviewKeywords") &&
      !(agentRequest && (AGENT_DIAGNOSTIC_FIELDS.has(key) || key === "action" || value === "")) &&
      value !== undefined &&
      value !== null,
  );
  if (!entries.length && !reviewUnavailable) return null;
  const fields = (
    <dl className="approval-fields">
      {entries.map(([key, value]) => {
        const label = agentRequest
          ? AGENT_FIELDS.get(key)
          : seoKeywordRequest
            ? SEO_KEYWORD_FIELDS[key]
            : actionType === INVENTORY_STOCK_BLOCK
              ? INVENTORY_STOCK_BLOCK_FIELDS[key]
              : undefined;
        return (
          <div key={key}>
            <dt>{label ? (de ? label.de : label.en) : fieldLabel(key)}</dt>
            <dd>
              {key === "agentName" && reviewDraft ? (
                <AppLink href={reviewDraft}>{fieldValue(key, value)}</AppLink>
              ) : agentRequest ? (
                displayedAgentValue(key, value, de)
              ) : seoKeywordRequest && key === "clearFields" && Array.isArray(value) ? (
                value.map((field) => {
                  const name = SEO_KEYWORD_FIELDS[String(field)];
                  return name ? (de ? name.de : name.en) : String(field);
                }).join(", ")
              ) : seoKeywordRequest && key.endsWith("Micros") && typeof value === "number" ? (
                seoApprovalUsd(value, de)
              ) : isKeywordAdoption &&
                key === "stage" &&
                typeof value === "string" ? (
                SEO_RESEARCH_STAGES.get(value)?.[de ? "de" : "en"] ?? value
              ) : isKeywordAdoption &&
                key === "reviewKeywords" &&
                Array.isArray(value) ? (
                <ul role="list">
                  {value
                    .filter(isReviewedKeyword)
                    .map(({ keyword, country, language }) => (
                      <li key={JSON.stringify([keyword, country, language])}>
                        {keyword} · {country}/{language}
                      </li>
                    ))}
                </ul>
              ) : (
                fieldValue(key, value)
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
  if (!reviewUnavailable) return fields;
  return (
    <>
      <p role="status">{keywordAdoptionUnavailableText(de)}</p>
      {entries.length > 0 && fields}
    </>
  );
}
