"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, put } from "@/lib/api";
import type {
  GeoEntity,
  GeoPlatform,
  GeoPlatformId,
  GeoPrompt,
  GeoPromptInput,
} from "./advanced-api";
import { advancedText } from "./advanced-labels";
import { KeywordMarketFields, useKeywordMutation } from "./keyword-ui";
import type { KeywordCluster } from "./keyword-api";
import {
  StrategyEditor,
  StrategyFormActions,
  StrategyInput,
  StrategySelect,
  StrategyTextarea,
} from "./strategy-ui";
import styles from "./seo.module.css";
import advanced from "./competitive.module.css";

type DraftEntity = GeoEntity & { rowId: string };
const entityKinds = ["brand", "product", "competitor"] as const;
const initialEntity = (): DraftEntity => ({
  rowId: crypto.randomUUID(),
  kind: "brand",
  name: "",
  domain: "",
});

function matchesMarket(
  platform: GeoPlatform | undefined,
  country: string,
  language: string,
) {
  return (
    platform?.markets?.some(
      (market) =>
        market.country === country && market.languages.includes(language),
    ) ?? true
  );
}

export function GeoPromptEditor({
  base,
  prompt,
  platforms,
  clusters,
  onClose,
  onSaved,
}: {
  base: string;
  prompt: GeoPrompt | null;
  platforms: GeoPlatform[];
  clusters: KeywordCluster[];
  onClose: () => void;
  onSaved: (item: GeoPrompt) => void;
}) {
  const { locale } = useWorkspace();
  const c = advancedText(locale);
  const supported = platforms.filter((platform) => platform.supported);
  const first = supported[0];
  const initialMarket = first?.markets?.[0];
  const [values, setValues] = useState<Omit<GeoPromptInput, "entities">>(
    prompt
      ? {
          question: prompt.question,
          groupName: prompt.groupName,
          keywordClusterId: prompt.keywordClusterId,
          platform: prompt.platform,
          country: prompt.country,
          language: prompt.language,
          active: prompt.active,
        }
      : {
          question: "",
          groupName: "",
          keywordClusterId: null,
          platform: first?.id ?? "google_ai_mode",
          country: initialMarket?.country ?? (locale === "de" ? "DE" : "US"),
          language: initialMarket?.languages[0] ?? locale,
          active: true,
        },
  );
  const [entities, setEntities] = useState<DraftEntity[]>(() =>
    prompt?.entities.length
      ? prompt.entities.map((entity) => ({
          ...entity,
          rowId: crypto.randomUUID(),
        }))
      : [initialEntity()],
  );
  const [dirty, setDirty] = useState(false);
  const form = useKeywordMutation();
  const selected = platforms.find(({ id }) => id === values.platform);
  const valid = Boolean(
    selected?.supported &&
    matchesMarket(selected, values.country, values.language) &&
    values.question.trim().length >= 3 &&
    values.groupName.trim() &&
    entities.some(({ name }) => name.trim().length >= 2) &&
    entities.every(({ name, domain }) =>
      name.trim() || domain?.trim() ? name.trim().length >= 2 : true,
    ),
  );
  const update = (patch: Partial<typeof values>) =>
    setValues((current) => ({ ...current, ...patch }));
  const updateEntity = (id: string, patch: Partial<GeoEntity>) =>
    setEntities((current) =>
      current.map((entity) =>
        entity.rowId === id ? { ...entity, ...patch } : entity,
      ),
    );

  function changePlatform(id: GeoPlatformId) {
    const next = platforms.find(({ id: candidate }) => candidate === id);
    const market = matchesMarket(next, values.country, values.language)
      ? null
      : next?.markets?.[0];
    update({
      platform: id,
      ...(market
        ? {
            country: market.country,
            language: market.languages[0] ?? values.language,
          }
        : {}),
    });
  }

  return (
    <StrategyEditor
      title={c(prompt ? "editPrompt" : "addPrompt")}
      dirty={dirty}
      pending={form.pending}
      onClose={onClose}
    >
      {(close) => (
        <form
          className={styles.form}
          onChange={() => setDirty(true)}
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid) return;
            const body: GeoPromptInput = {
              ...values,
              question: values.question.trim(),
              groupName: values.groupName.trim(),
              country: values.country.trim().toUpperCase(),
              language: values.language.trim().toLowerCase(),
              entities: entities
                .filter(({ name }) => name.trim())
                .map(({ kind, name, domain }) => ({
                  kind,
                  name: name.trim(),
                  domain: domain?.trim().toLowerCase() || null,
                })),
            };
            void form
              .run(() =>
                prompt
                  ? put<GeoPrompt>(
                      `${base}/prompts/${encodeURIComponent(prompt.id)}`,
                      { ...body, expectedUpdatedAt: prompt.updatedAt },
                    )
                  : post<GeoPrompt>(`${base}/prompts`, body),
              )
              .then((result) => {
                if (result) onSaved(result.value);
              });
          }}
        >
          <StrategyTextarea
            label={c("question")}
            value={values.question}
            required
            minLength={3}
            maxLength={300}
            onChange={(event) =>
              update({ question: event.currentTarget.value })
            }
          />
          <div className={styles.fields}>
            <StrategyInput
              label={c("groupName")}
              value={values.groupName}
              required
              maxLength={100}
              onChange={(event) =>
                update({ groupName: event.currentTarget.value })
              }
            />
            <StrategySelect
              label={c("keywordCluster")}
              value={values.keywordClusterId ?? ""}
              onChange={(event) =>
                update({ keywordClusterId: event.currentTarget.value || null })
              }
            >
              <option value="">{c("noCluster")}</option>
              {values.keywordClusterId &&
                !clusters.some(({ id }) => id === values.keywordClusterId) && (
                  <option value={values.keywordClusterId}>
                    {values.keywordClusterId}
                  </option>
                )}
              {clusters.map((cluster) => (
                <option key={cluster.id} value={cluster.id}>
                  {cluster.name}
                </option>
              ))}
            </StrategySelect>
            <StrategySelect
              label={c("platform")}
              value={values.platform}
              onChange={(event) =>
                changePlatform(event.currentTarget.value as GeoPlatformId)
              }
            >
              {selected && !selected.supported && (
                <option value={selected.id} disabled>
                  {selected.label} · {c("unsupported")}
                </option>
              )}
              {supported.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </StrategySelect>
            {selected?.markets?.length ? (
              <StrategySelect
                label={`${c("country")} / ${c("language")}`}
                value={`${values.country}:${values.language}`}
                onChange={(event) => {
                  const [country, language] =
                    event.currentTarget.value.split(":");
                  if (country && language) update({ country, language });
                }}
              >
                {!matchesMarket(selected, values.country, values.language) && (
                  <option
                    value={`${values.country}:${values.language}`}
                    disabled
                  >
                    {values.country} · {values.language}
                  </option>
                )}
                {selected.markets.flatMap(({ country, languages }) =>
                  languages.map((language) => (
                    <option
                      key={`${country}:${language}`}
                      value={`${country}:${language}`}
                    >
                      {country} · {language}
                    </option>
                  )),
                )}
              </StrategySelect>
            ) : (
              <KeywordMarketFields
                country={values.country}
                language={values.language}
                onCountry={(country) => update({ country })}
                onLanguage={(language) => update({ language })}
              />
            )}
            <StrategySelect
              label={c("active")}
              value={values.active ? "yes" : "no"}
              onChange={(event) =>
                update({ active: event.currentTarget.value === "yes" })
              }
            >
              <option value="yes">{c("active")}</option>
              <option value="no">{c("inactive")}</option>
            </StrategySelect>
          </div>
          <div className={advanced.rows}>
            {entities.map((entity, index) => (
              <fieldset key={entity.rowId} className={advanced.checks}>
                <legend>
                  {c("entity")} {index + 1}
                </legend>
                <div className={styles.fields}>
                  <StrategySelect
                    label={c("entity")}
                    value={entity.kind}
                    onChange={(event) =>
                      updateEntity(entity.rowId, {
                        kind: event.currentTarget.value as GeoEntity["kind"],
                      })
                    }
                  >
                    {entityKinds.map((kind) => (
                      <option key={kind} value={kind}>
                        {c(kind === "competitor" ? "competitorEntity" : kind)}
                      </option>
                    ))}
                  </StrategySelect>
                  <StrategyInput
                    label={c("name")}
                    value={entity.name}
                    minLength={2}
                    maxLength={100}
                    onChange={(event) =>
                      updateEntity(entity.rowId, {
                        name: event.currentTarget.value,
                      })
                    }
                  />
                  <StrategyInput
                    label={c("domain")}
                    value={entity.domain ?? ""}
                    maxLength={253}
                    onChange={(event) =>
                      updateEntity(entity.rowId, {
                        domain: event.currentTarget.value,
                      })
                    }
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setDirty(true);
                    setEntities((current) =>
                      current.filter(({ rowId }) => rowId !== entity.rowId),
                    );
                  }}
                >
                  {c("removeEntity")}
                </Button>
              </fieldset>
            ))}
          </div>
          <div className={styles.actions}>
            <Button
              type="button"
              variant="outline"
              disabled={entities.length >= 12}
              onClick={() => {
                setDirty(true);
                setEntities((current) => [...current, initialEntity()]);
              }}
            >
              {c("addEntity")}
            </Button>
          </div>
          <StrategyFormActions
            pending={form.pending}
            disabled={!valid}
            error={form.error}
            onCancel={close}
            label={c("save")}
          />
        </form>
      )}
    </StrategyEditor>
  );
}
