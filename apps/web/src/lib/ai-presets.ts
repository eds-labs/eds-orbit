import type { Locale } from "./i18n";
import { budgetRefusalText } from "./budget-refusals";

// Shared wording for the organization's standard models and the project's
// model choice (plans/ai-central-management.md, phase B).

export type AiProvider = "openai" | "anthropic";
export type PresetLevel = "economy" | "balanced" | "quality";
export type PresetTiers = {
  fast: string;
  standard: string;
  quality: string;
  escalation?: string;
};
export type Presets = Record<AiProvider, Record<PresetLevel, PresetTiers>>;
export type TaskRoute = {
  model: string;
  reasoningEffort?: string;
  maxOutputTokens: number;
};
export type AiDefaults = {
  provider: AiProvider;
  level: PresetLevel;
  imageModel?: string;
  taskRoutes: Partial<Record<string, TaskRoute>>;
};

export const presetLevels: PresetLevel[] = ["economy", "balanced", "quality"];
export const aiProviderName: Record<AiProvider, string> = {
  openai: "OpenAI",
  anthropic: "Claude",
};

const levelText = {
  en: { economy: "Economy", balanced: "Balanced", quality: "Best quality" },
  de: { economy: "Günstig", balanced: "Ausgewogen", quality: "Beste Qualität" },
} as const;
export const levelName = (level: PresetLevel, locale: Locale) =>
  levelText[locale === "de" ? "de" : "en"][level];

/** "Claude · Balanced" */
export const presetName = (
  preset: { provider: AiProvider; level: PresetLevel },
  locale: Locale,
) => `${aiProviderName[preset.provider]} · ${levelName(preset.level, locale)}`;

/** "fast Haiku, standard Sonnet, quality Opus" from a preset's tiers. */
export function tiersText(tiers: PresetTiers, locale: Locale) {
  const de = locale === "de";
  return [
    `${de ? "schnell" : "fast"} ${tiers.fast}`,
    `${de ? "Standard" : "standard"} ${tiers.standard}`,
    `${de ? "Qualität" : "quality"} ${tiers.quality}`,
  ].join(", ");
}

/** The task classes with their names and default output tokens. */
export const aiTasks = [
  { id: "chat_operator", en: "Assistant chat", de: "Assistent-Chat", tokens: 3000 },
  { id: "draft_social", en: "Social drafts", de: "Social-Entwürfe", tokens: 1800 },
  { id: "draft_blog", en: "Blog drafts", de: "Blog-Entwürfe", tokens: 1800 },
  { id: "agent_strategy", en: "Agent strategy", de: "Agent Strategie", tokens: 3000 },
  { id: "agent_research", en: "Agent research", de: "Agent Recherche", tokens: 3000 },
  { id: "agent_analytics", en: "Agent analytics", de: "Agent Analyse", tokens: 1800 },
  { id: "agent_review", en: "Agent review", de: "Agent Prüfung", tokens: 1800 },
  { id: "support_triage", en: "Support triage", de: "Support-Einordnung", tokens: 800 },
  { id: "support_draft", en: "Support replies", de: "Support-Antworten", tokens: 1800 },
  { id: "finance_extraction", en: "Finance extraction", de: "Finanz-Auslesen", tokens: 4000 },
  // AI project manager (ADR 0017).
  { id: "pm_plan", en: "Project manager plans", de: "KI-Projektleiter: Pläne", tokens: 12000 },
  { id: "pm_analysis", en: "Project manager reports", de: "KI-Projektleiter: Berichte", tokens: 3000 },
  { id: "knowledge_evaluation", en: "Knowledge test questions", de: "Wissensprüfung: Testfragen", tokens: 6000 },
  { id: "knowledge_analysis", en: "Knowledge analysis", de: "Wissensanalyse", tokens: 12000 },
  { id: "erp_transfer_mapping", en: "ERP CSV field mapping", de: "ERP CSV-Feldzuordnung", tokens: 2400 },
  // Issue center (ADR 0018).
  { id: "issue_triage", en: "Issue triage", de: "Issue-Einordnung", tokens: 1500 },
  // Creative Studio: the optional vision review of a composed creative.
  { id: "creative_review", en: "Creative vision review", de: "Creative: Bildprüfung", tokens: 1500 },
  // Agent platform (ADR 0021): work orders of configured agents.
  { id: "agent_custom", en: "Configured agents", de: "Agenten: eigene Agenten", tokens: 3000 },
] as const;
/**
 * The task classes a page offers: the Creative Studio's vision review only
 * while the studio is on (CS-D6), from the shell's `features`.
 */
export const shownAiTasks = (features?: Record<string, boolean>) =>
  aiTasks.filter(
    (task) =>
      task.id !== "creative_review" || features?.creativeStudio === true,
  );
export const taskName = (task: (typeof aiTasks)[number], locale: Locale) =>
  locale === "de" ? task.de : task.en;

/**
 * The options of a select, plus the stored value when it is set and no
 * longer offered (such as a model switched off since): an uncontrolled
 * select would otherwise show and save its first option instead.
 */
export function withStoredOption(
  options: Array<{ value: string; label: string }>,
  stored: string | undefined,
): Array<{ value: string; label: string }> {
  return stored && !options.some((option) => option.value === stored)
    ? [...options, { value: stored, label: stored }]
    : options;
}

/**
 * Task deviations from form values `task-<id>`: a chosen model keeps the
 * route's effort and tokens if it had one, else the task's default tokens.
 * A task the form has no field for (such as the Creative Studio's while it
 * is off, or a task class this list does not know) keeps its current route:
 * a form saves only what it shows (F-8).
 */
export function taskRoutesFrom(
  values: Record<string, unknown>,
  current: Partial<Record<string, TaskRoute>> = {},
): Record<string, TaskRoute> {
  const kept = Object.entries(current).filter(
    (entry): entry is [string, TaskRoute] =>
      entry[1] !== undefined && !(`task-${entry[0]}` in values),
  );
  return Object.fromEntries([
    ...kept,
    ...aiTasks.flatMap((task) => {
      const name = `task-${task.id}`;
      if (!(name in values)) return [];
      const model = String(values[name] ?? "");
      if (!model) return [];
      const previous = current[task.id];
      return [
        [
          task.id,
          previous && previous.model === model
            ? previous
            : { model, maxOutputTokens: previous?.maxOutputTokens ?? task.tokens },
        ],
      ] as Array<[string, TaskRoute]>;
    }),
  ]);
}

const errors: Record<string, { en: string; de: string }> = {
  PRESET_MODEL_INACTIVE: {
    en: "A model of this level is switched off under “Models & prices”. Switch it on or pick another level.",
    de: "Ein Modell dieser Stufe ist unter „Modelle & Preise“ ausgeschaltet. Schalte es ein oder wähle eine andere Stufe.",
  },
  ROUTED_MODEL_NOT_VERIFIED: {
    en: "A chosen task model is not available. Pick a model from the list.",
    de: "Ein gewähltes Aufgabenmodell ist nicht verfügbar. Wähle ein Modell aus der Liste.",
  },
  IMAGE_MODEL_NOT_VERIFIED: {
    en: "The image model is not available. Pick an image model from the list.",
    de: "Das Bildmodell ist nicht verfügbar. Wähle ein Bildmodell aus der Liste.",
  },
  ROUTE_EFFORT_UNSUPPORTED: {
    en: "Claude models do not support the effort “none”.",
    de: "Claude-Modelle unterstützen den Aufwand „none“ nicht.",
  },
  AI_DEFAULTS_DISABLED: {
    en: "Standard models are not switched on for this installation yet.",
    de: "Standard-Modelle sind für diese Installation noch nicht eingeschaltet.",
  },
  AI_KEY_REQUIRED: {
    en: "Add an API key first, or ask the organization owner to grant one.",
    de: "Hinterlege zuerst einen API-Key oder lass dir einen von der Organisation zuteilen.",
  },
  OPENAI_API_KEY_REQUIRED: {
    en: "Enter an OpenAI API key.",
    de: "Gib einen OpenAI-API-Key ein.",
  },
  ANTHROPIC_API_KEY_REQUIRED: {
    en: "Enter a Claude API key.",
    de: "Gib einen Claude-API-Key ein.",
  },
};

/** A readable message for an AI settings error code; the code otherwise. */
export function aiErrorText(message: string | null | undefined, locale: Locale) {
  if (!message) return null;
  return (
    errors[message.replaceAll(" ", "_")]?.[locale === "de" ? "de" : "en"] ??
    budgetRefusalText(message, locale === "de") ??
    message
  );
}
