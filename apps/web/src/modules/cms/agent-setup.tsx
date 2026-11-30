"use client";
import { useResource } from "@/lib/api";
import { Alert, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import type { AgentConfig, Catalog } from "@/platform/agents/types";
import { agentPaths } from "@/platform/agents/api";
import type { AgentSetup, AgentSetupStepProps } from "@/platform/shell/types";
import { cmsPath, type SiteList } from "./api";

export const BLOG_SEO_AGENT = "cms.blog_seo";
export type EditorialParameters = {
  siteId: string;
  locales: string[];
  audience: string;
  topics: string[];
  voice: string;
  minWords: number;
  maxWords: number;
  proposePublication: boolean;
  socialBrief: boolean;
  socialDrafts?: boolean;
  imagePolicy: "existing" | "brief" | "request" | "none";
};
export const editorialOf = (config: AgentConfig): EditorialParameters => ({
  siteId: "",
  locales: [],
  audience: "",
  topics: [],
  voice: "",
  minWords: 800,
  maxWords: 1500,
  proposePublication: false,
  socialBrief: false,
  imagePolicy: "existing",
  ...config.parameters,
});
export const withEditorial = (
  config: AgentConfig,
  changes: Partial<EditorialParameters>,
): AgentConfig => ({
  ...config,
  parameters: { ...editorialOf(config), ...changes },
});
export const SOCIAL_TOOLS = [
  "social_accounts",
  "social_validate",
  "social_draft_create",
];
export const IMAGE_TOOLS = ["marketing_image_propose"];
export const SEO_TOOLS = [
  "seo_websites_list",
  "seo_keywords",
  "seo_recommendations",
  "seo_content_performance",
];
export function withCapability(
  config: AgentConfig,
  on: boolean,
  moduleId: string,
  tools: string[],
): AgentConfig {
  return {
    ...config,
    modules: on
      ? [...new Set([...config.modules, moduleId])]
      : config.modules.filter((m) => m !== moduleId),
    tools: on
      ? [...new Set([...config.tools, ...tools])]
      : config.tools.filter((t) => !tools.includes(t)),
  };
}
export const withSeo = (config: AgentConfig, on: boolean) =>
  withCapability(config, on, "seo", SEO_TOOLS);
export function editorialProblems(config: AgentConfig, locale: "en" | "de") {
  const p = editorialOf(config),
    de = locale === "de";
  const out: string[] = [];
  if (!p.siteId || !p.locales.length)
    out.push(
      de
        ? "Wähle eine Website und mindestens eine ihrer Sprachen."
        : "Choose a website and at least one of its languages.",
    );
  if (!p.audience.trim() || !p.voice.trim() || !p.topics.some((v) => v.trim()))
    out.push(
      de
        ? "Ergänze Zielgruppe, Tonalität und mindestens ein Themenfeld."
        : "Enter the audience, voice and at least one topic.",
    );
  if (p.topics.some((v) => v.trim().length > 200))
    out.push(
      de
        ? "Ein Themenfeld darf höchstens 200 Zeichen haben."
        : "Each topic can contain at most 200 characters.",
    );
  if (p.topics.filter((v) => v.trim()).length > 10)
    out.push(
      de
        ? "Höchstens zehn Themenfelder sind möglich."
        : "Choose at most ten topics.",
    );
  if (
    !Number.isInteger(p.minWords) ||
    !Number.isInteger(p.maxWords) ||
    p.minWords < 300 ||
    p.minWords > 2000 ||
    p.maxWords < 300 ||
    p.maxWords > 2500 ||
    p.minWords > p.maxWords
  )
    out.push(
      de
        ? "Wähle ganze Wortzahlen: mindestens 300–2.000 und höchstens 300–2.500 Wörter. Das Minimum darf das Maximum nicht überschreiten."
        : "Use whole word counts: a minimum of 300–2,000 and a maximum of 300–2,500. The minimum must not exceed the maximum.",
    );
  return out;
}

export function EditorialSiteStep({
  config,
  locale,
  disabled,
  onChange,
}: AgentSetupStepProps) {
  const { project } = useWorkspace(),
    de = locale === "de",
    p = editorialOf(config);
  const sites = useResource<SiteList>(cmsPath(project.id, "/sites"));
  if (sites.loading) return <Loading />;
  if (sites.error || !sites.data)
    return (
      <Alert kind="error">
        {de
          ? "Die Websites sind nicht abrufbar."
          : "The websites could not be loaded."}
      </Alert>
    );
  const available = sites.data.items.filter((s) => !s.archived);
  const site = available.find((s) => s.id === p.siteId);
  return (
    <div className="agents-stack">
      <label className="agents-field">
        <span>{de ? "Name des Agenten" : "Agent name"}</span>
        <input
          className="input"
          value={config.name}
          maxLength={80}
          disabled={disabled}
          onChange={(e) => onChange({ ...config, name: e.target.value })}
        />
      </label>
      <label className="agents-field">
        <span>{de ? "Zielwebsite" : "Target website"}</span>
        <select
          className="input"
          value={p.siteId}
          disabled={disabled}
          onChange={(e) => {
            const next = available.find((s) => s.id === e.target.value);
            onChange(
              withEditorial(config, {
                siteId: e.target.value,
                locales: next ? [next.defaultLocale] : [],
              }),
            );
          }}
        >
          <option value="">{de ? "Website wählen" : "Choose a website"}</option>
          {available.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} · {s.baseUrl}
            </option>
          ))}
        </select>
      </label>
      {!available.length && (
        <Alert>
          {de
            ? "Verbinde zuerst eine Website unter Verwaltung & Einstellungen → Inhalte → Websites."
            : "Connect a website under Administration & settings → Content → Websites first."}
        </Alert>
      )}
      {site && (
        <fieldset className="agents-choices">
          <legend>
            {de
              ? "Artikelsprachen (höchstens drei)"
              : "Article languages (at most three)"}
          </legend>
          {site.locales.map((language) => (
            <label className="agents-check" key={language}>
              <input
                type="checkbox"
                className="input"
                checked={p.locales.includes(language)}
                disabled={
                  disabled ||
                  (!p.locales.includes(language) && p.locales.length >= 3)
                }
                onChange={(e) =>
                  onChange(
                    withEditorial(config, {
                      locales: e.target.checked
                        ? [...p.locales, language]
                        : p.locales.filter((l) => l !== language),
                    }),
                  )
                }
              />
              <span>{language}</span>
            </label>
          ))}
          <p className="agents-note">
            {de
              ? "Die zuerst ausgewählte Sprache ist die Ausgangssprache. Weitere Fassungen werden als Übersetzungen verknüpft."
              : "The first selected language is the source language. Other versions are linked as translations."}
          </p>
        </fieldset>
      )}
    </div>
  );
}

export function EditorialBriefStep({
  config,
  locale,
  disabled,
  onChange,
}: AgentSetupStepProps) {
  const p = editorialOf(config),
    de = locale === "de";
  return (
    <div className="agents-stack">
      <label className="agents-field">
        <span>{de ? "Zielgruppe" : "Audience"}</span>
        <textarea
          className="input textarea"
          rows={2}
          maxLength={500}
          value={p.audience}
          disabled={disabled}
          onChange={(e) =>
            onChange(withEditorial(config, { audience: e.target.value }))
          }
        />
      </label>
      <label className="agents-field">
        <span>
          {de ? "Themenfelder – eines pro Zeile" : "Topics – one per line"}
        </span>
        <textarea
          className="input textarea"
          rows={4}
          maxLength={2009}
          value={p.topics.join("\n")}
          disabled={disabled}
          onChange={(e) =>
            onChange(
              withEditorial(config, { topics: e.target.value.split("\n") }),
            )
          }
        />
      </label>
      <label className="agents-field">
        <span>{de ? "Tonalität" : "Voice"}</span>
        <textarea
          className="input textarea"
          rows={2}
          maxLength={500}
          value={p.voice}
          disabled={disabled}
          onChange={(e) =>
            onChange(withEditorial(config, { voice: e.target.value }))
          }
        />
      </label>
      <div className="agents-grid">
        {(["minWords", "maxWords"] as const).map((key) => (
          <label className="agents-field" key={key}>
            <span>
              {key === "minWords"
                ? de
                  ? "Mindestens Wörter"
                  : "Minimum words"
                : de
                  ? "Höchstens Wörter"
                  : "Maximum words"}
            </span>
            <input
              className="input"
              type="number"
              min={300}
              max={key === "minWords" ? 2000 : 2500}
              value={p[key]}
              disabled={disabled}
              onChange={(e) =>
                onChange(
                  withEditorial(config, { [key]: Number(e.target.value) }),
                )
              }
            />
          </label>
        ))}
      </div>
    </div>
  );
}

export function EditorialOptionsStep({
  config,
  locale,
  disabled,
  onChange,
}: AgentSetupStepProps) {
  const { project } = useWorkspace(),
    p = editorialOf(config),
    de = locale === "de";
  const catalog = useResource<Catalog>(agentPaths.catalog(project.id));
  const available = (tools: string[]) =>
    tools.every((name) =>
      catalog.data?.tools.some((t) => t.name === name && t.grantable),
    );
  const seoAvailable = available(SEO_TOOLS);
  return (
    <div className="agents-stack">
      <label className="agents-check">
        <input
          className="input"
          type="checkbox"
          checked={config.modules.includes("seo")}
          disabled={
            disabled || (!seoAvailable && !config.modules.includes("seo"))
          }
          onChange={(e) => onChange(withSeo(config, e.target.checked))}
        />
        <span>
          {de
            ? "Suchdaten und SEO-Erfolgskontrolle verwenden"
            : "Use search data and SEO performance reports"}
        </span>
      </label>
      {!seoAvailable && (
        <p className="agents-note">
          {de
            ? "Dafür muss das SEO-Modul im Projekt aktiviert und zugänglich sein. Artikel können auch ohne Suchdaten erstellt werden."
            : "The SEO module must be enabled and accessible. Articles can also be drafted without search data."}
        </p>
      )}
      <label className="agents-field">
        <span>
          {de
            ? "Externe Webrecherchen pro Ausführung"
            : "Public web searches per execution"}
        </span>
        <select
          className="input"
          value={config.limits.maxWebSearches ?? 0}
          disabled={disabled}
          onChange={(e) =>
            onChange({
              ...config,
              limits: {
                ...config.limits,
                maxWebSearches: Number(e.target.value),
              },
            })
          }
        >
          {[0, 1, 2, 3].map((n) => (
            <option key={n} value={n}>
              {n === 0 ? (de ? "Aus" : "Off") : String(n)}
            </option>
          ))}
        </select>
      </label>
      <p className="agents-note">
        {de
          ? "Webrecherche benötigt ein dafür geeignetes Modell und zählt zum Budget dieses Agenten. Suchergebnisse sind keine geprüften Produktfakten."
          : "Web research needs a compatible model and counts toward this agent's budget. Search results are not verified product facts."}
      </p>
      <label className="agents-field">
        <span>{de ? "Titelbild" : "Hero image"}</span>
        <select
          className="input"
          value={p.imagePolicy}
          disabled={disabled}
          onChange={(e) =>
            onChange(
              withEditorial(
                withCapability(
                  config,
                  e.target.value === "request",
                  "marketing",
                  IMAGE_TOOLS,
                ),
                {
                  imagePolicy: e.target
                    .value as EditorialParameters["imagePolicy"],
                },
              ),
            )
          }
        >
          <option value="existing">
            {de
              ? "Passendes Bild aus der Medienbibliothek"
              : "Suitable image from the media library"}
          </option>
          <option value="request" disabled={!available(IMAGE_TOOLS)}>
            {de
              ? "Bildgenerierung zur Freigabe vorbereiten"
              : "Prepare image generation for approval"}
          </option>
          <option value="brief">
            {de
              ? "Bildbriefing zur weiteren Erstellung"
              : "Image brief for later creation"}
          </option>
          <option value="none">{de ? "Kein Bild" : "No image"}</option>
        </select>
      </label>
      <p className="agents-note">
        {de
          ? "Bildgenerierung benötigt das Marketing-Modul und eine eingerichtete Bildroute. Prompt und maximale Bildkosten werden separat freigegeben. Das fertige Bild wird anschließend geprüft und in die Medienbibliothek übernommen."
          : "Image generation needs Marketing and a configured image route. The prompt and maximum image cost are approved separately. The finished image is then reviewed and imported into the media library."}
      </p>
      <label className="agents-check">
        <input
          className="input"
          type="checkbox"
          checked={p.socialDrafts ?? false}
          disabled={disabled || (!available(SOCIAL_TOOLS) && !p.socialDrafts)}
          onChange={(e) =>
            onChange(
              withEditorial(
                withCapability(
                  config,
                  e.target.checked,
                  "social",
                  SOCIAL_TOOLS,
                ),
                { socialDrafts: e.target.checked },
              ),
            )
          }
        />
        <span>
          {de
            ? "Social-Entwürfe im Social-Modul zur Freigabe vorlegen"
            : "Submit social drafts for approval in Social"}
        </span>
      </label>
      <p className="agents-note">
        {de
          ? "Benötigt das Social-Modul und verbundene Konten. Die Entwurfsfreigabe veröffentlicht keinen Beitrag; fehlende Kanalbilder werden als offene Aufgabe gemeldet."
          : "Needs Social and connected accounts. Approving a draft does not publish it; missing channel images are reported as remaining work."}
      </p>
      <label className="agents-check">
        <input
          className="input"
          type="checkbox"
          checked={p.socialBrief}
          disabled={disabled}
          onChange={(e) =>
            onChange(withEditorial(config, { socialBrief: e.target.checked }))
          }
        />
        <span>
          {de
            ? "Passende Social-Texte im Ergebnis vorbereiten"
            : "Prepare matching social copy in the result"}
        </span>
      </label>
      <label className="agents-check">
        <input
          className="input"
          type="checkbox"
          checked={p.proposePublication}
          disabled={disabled}
          onChange={(e) =>
            onChange(
              withEditorial(config, { proposePublication: e.target.checked }),
            )
          }
        />
        <span>
          {de
            ? "Fertige Artikel zur Veröffentlichung vorlegen"
            : "Submit completed articles for publication approval"}
        </span>
      </label>
      <p className="agents-note">
        {de
          ? "Ohne diese Auswahl bleiben Artikel als Entwurf gespeichert. Eine Veröffentlichung braucht immer eine menschliche Freigabe. Regelmäßige Läufe stellst du unter Auslöser ein."
          : "Otherwise articles remain drafts. Publication always needs human approval. Configure recurring runs under Triggers."}
      </p>
    </div>
  );
}

export const cmsAgentSetups: Readonly<Record<string, AgentSetup>> = {
  [BLOG_SEO_AGENT]: {
    validate: editorialProblems,
    prepare: (config) =>
      withEditorial(config, {
        topics: editorialOf(config)
          .topics.map((v) => v.trim())
          .filter(Boolean),
      }),
    steps: [
      {
        key: "site",
        title: { en: "Website and languages", de: "Website und Sprachen" },
        component: EditorialSiteStep,
      },
      {
        key: "brief",
        title: { en: "Editorial brief", de: "Redaktionelle Vorgaben" },
        component: EditorialBriefStep,
      },
      {
        key: "options",
        title: { en: "Research and delivery", de: "Recherche und Übergabe" },
        component: EditorialOptionsStep,
      },
    ],
  },
};
