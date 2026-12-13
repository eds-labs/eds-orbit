"use client";

import { useId, useState } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post } from "@/lib/api";
import {
  keywordStages,
  type Keyword,
  type KeywordCluster,
  type KeywordInput,
} from "./keyword-api";
import { keywordText } from "./keyword-labels";
import {
  KeywordFeedback,
  KeywordMarketFields,
  useKeywordMutation,
} from "./keyword-ui";
import styles from "./seo.module.css";
import intel from "./keyword.module.css";

type KeywordDraft = {
  keyword: string;
  country: string;
  language: string;
  market: string;
  stage: KeywordInput["stage"];
  clusterId: string;
  primaryPages: string;
  secondaryPages: string;
  intent: string;
  businessRelevance: string;
  priority: string;
  targetPosition: string;
  status: KeywordInput["status"];
  tags: string;
};

const intents = [
  "informational",
  "navigational",
  "commercial",
  "transactional",
] as const;

export function keywordDraft(
  entry: Keyword | null,
  locale: "en" | "de",
): KeywordDraft {
  return {
    keyword: entry?.keyword ?? "",
    country: entry?.country ?? (locale === "de" ? "DE" : "GB"),
    language: entry?.language ?? locale,
    market: entry?.market ?? "",
    stage: entry?.stage ?? "selected",
    clusterId: entry?.clusterId ?? "",
    primaryPages: (entry?.landingPages ?? [])
      .filter(({ role }) => role === "primary")
      .map(({ url }) => url)
      .join("\n"),
    secondaryPages: (entry?.landingPages ?? [])
      .filter(({ role }) => role === "secondary")
      .map(({ url }) => url)
      .join("\n"),
    intent: entry?.intent ?? "",
    businessRelevance: entry?.businessRelevance?.toString() ?? "",
    priority: entry?.priority?.toString() ?? "",
    targetPosition: entry?.targetPosition?.toString() ?? "",
    status: entry?.status ?? "active",
    tags: entry?.tags.join(", ") ?? "",
  };
}

function readLandingPages(
  raw: string,
  role: KeywordInput["landingPages"][number]["role"],
) {
  return raw
    .split(/\r?\n/)
    .map((text) => text.trim())
    .filter(Boolean)
    .map((rawUrl) => {
      const url = new URL(rawUrl);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        rawUrl.length > 2048
      )
        throw new Error("Invalid landing page");
      return { url: rawUrl, role };
    });
}
function score(value: string, max: number) {
  if (!value) return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > max)
    throw new Error("Invalid integer");
  return number;
}

export function keywordInput(draft: KeywordDraft): KeywordInput {
  const keyword = draft.keyword.trim();
  const country = draft.country.toUpperCase();
  const language = draft.language.toLowerCase();
  const landingPages = [
    ...readLandingPages(draft.primaryPages, "primary"),
    ...readLandingPages(draft.secondaryPages, "secondary"),
  ];
  const tags = draft.tags
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
  if (
    !keyword ||
    keyword.length > 160 ||
    /[\p{Cc}]/u.test(keyword) ||
    !/^[A-Z]{2}$/.test(country) ||
    !/^[a-z]{2,3}(?:-[a-z]{2})?$/.test(language) ||
    landingPages.length > 20 ||
    new Set(landingPages.map(({ url }) => url)).size !== landingPages.length ||
    tags.length > 25 ||
    tags.some((tag) => tag.length > 50)
  )
    throw new Error("Invalid keyword metadata");
  return {
    keyword,
    country,
    language,
    market: draft.market.trim() || null,
    stage: draft.stage,
    clusterId: draft.clusterId || null,
    intent: draft.intent || null,
    landingPages,
    businessRelevance: score(draft.businessRelevance, 5),
    priority: score(draft.priority, 5),
    targetPosition: score(draft.targetPosition, 100),
    status: draft.status,
    tags,
  };
}

export function keywordChange(previous: KeywordDraft, next: KeywordDraft) {
  const {
    keyword: _keyword,
    country: _country,
    language: _language,
    ...after
  } = keywordInput(next);
  const before = keywordInput(previous);
  return Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) =>
        JSON.stringify(value) !==
        JSON.stringify(before[key as keyof KeywordInput]),
    ),
  );
}

export function clusterOptions(items: readonly KeywordCluster[]) {
  const byParent = new Map<string | null, KeywordCluster[]>();
  const knownIds = new Set(items.map(({ id }) => id));
  for (const item of items) {
    const parent =
      item.parentId && knownIds.has(item.parentId) ? item.parentId : null;
    const peers = byParent.get(parent) ?? [];
    peers.push(item);
    byParent.set(parent, peers);
  }
  const seen = new Set<string>();
  const result: {
    id: string;
    label: string;
    name: string;
    parentId: string | null;
    depth: number;
  }[] = [];
  function visit(parent: string | null, prefix: string, depth: number) {
    for (const item of byParent.get(parent) ?? []) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const label = prefix ? `${prefix} / ${item.name}` : item.name;
      result.push({ ...item, label, depth });
      visit(item.id, label, depth + 1);
    }
  }
  visit(null, "", 0);
  return result;
}

export function KeywordIdentityForm({
  draft,
  disabled,
  onChange,
}: {
  draft: KeywordDraft;
  disabled?: boolean;
  onChange: (draft: KeywordDraft) => void;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  const id = useId();
  return (
    <div className={styles.fields}>
      <Field>
        <FieldLabel htmlFor={`${id}-keyword`}>{t("keyword")}</FieldLabel>
        <Input
          id={`${id}-keyword`}
          value={draft.keyword}
          required
          maxLength={160}
          disabled={disabled}
          onChange={(event) =>
            onChange({ ...draft, keyword: event.currentTarget.value })
          }
        />
      </Field>
      <KeywordMarketFields
        country={draft.country}
        language={draft.language}
        disabled={disabled}
        onCountry={(country) => onChange({ ...draft, country })}
        onLanguage={(language) => onChange({ ...draft, language })}
      />
    </div>
  );
}

export function KeywordStrategyFields({
  draft,
  clusters,
  onChange,
  disabled,
}: {
  draft: KeywordDraft;
  clusters: readonly KeywordCluster[];
  onChange: (draft: KeywordDraft) => void;
  disabled?: boolean;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  const id = useId();
  const set = <T extends keyof KeywordDraft>(key: T, value: KeywordDraft[T]) =>
    onChange({ ...draft, [key]: value });
  return (
    <>
      <div className={styles.fields}>
        <Field>
          <FieldLabel htmlFor={`${id}-market`}>{t("market")}</FieldLabel>
          <Input
            id={`${id}-market`}
            value={draft.market}
            maxLength={80}
            disabled={disabled}
            onChange={(event) => set("market", event.currentTarget.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-stage`}>{t("stage")}</FieldLabel>
          <select
            id={`${id}-stage`}
            className="input"
            value={draft.stage}
            disabled={disabled}
            onChange={(event) =>
              set("stage", event.currentTarget.value as KeywordInput["stage"])
            }
          >
            {keywordStages.map((stage) => (
              <option key={stage} value={stage}>
                {t(stage)}
              </option>
            ))}
          </select>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-status`}>{t("status")}</FieldLabel>
          <select
            id={`${id}-status`}
            className="input"
            value={draft.status}
            disabled={disabled}
            onChange={(event) =>
              set("status", event.currentTarget.value as KeywordInput["status"])
            }
          >
            <option value="active">{t("active")}</option>
            <option value="archived">{t("archived")}</option>
          </select>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-clusterId`}>{t("cluster")}</FieldLabel>
          <select
            id={`${id}-clusterId`}
            className="input"
            value={draft.clusterId}
            disabled={disabled}
            onChange={(event) => set("clusterId", event.currentTarget.value)}
          >
            <option value="">{t("noCluster")}</option>
            {clusterOptions(clusters).map((cluster) => (
              <option key={cluster.id} value={cluster.id}>
                {cluster.label}
              </option>
            ))}
          </select>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-intent`}>{t("intent")}</FieldLabel>
          <select
            id={`${id}-intent`}
            className="input"
            value={draft.intent}
            disabled={disabled}
            onChange={(event) => set("intent", event.currentTarget.value)}
          >
            <option value="">—</option>
            {intents.map((intent) => (
              <option key={intent} value={intent}>
                {t(intent)}
              </option>
            ))}
          </select>
        </Field>
        {(["businessRelevance", "priority", "targetPosition"] as const).map(
          (key) => (
            <Field key={key}>
              <FieldLabel htmlFor={`${id}-${key}`}>{t(key)}</FieldLabel>
              <Input
                id={`${id}-${key}`}
                type="number"
                step={1}
                min={1}
                max={key === "targetPosition" ? 100 : 5}
                value={draft[key]}
                disabled={disabled}
                onChange={(event) => set(key, event.currentTarget.value)}
              />
            </Field>
          ),
        )}
      </div>
      <div className={styles.fields}>
        <Field>
          <FieldLabel htmlFor={`${id}-primaryPage`}>
            {t("primaryPages")}
          </FieldLabel>
          <Input
            id={`${id}-primaryPage`}
            type="url"
            maxLength={2048}
            value={draft.primaryPages}
            disabled={disabled}
            onChange={(event) => set("primaryPages", event.currentTarget.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-secondaryPages`}>
            {t("secondaryPages")}
          </FieldLabel>
          <Textarea
            id={`${id}-secondaryPages`}
            rows={3}
            value={draft.secondaryPages}
            disabled={disabled}
            aria-describedby={`${id}-urlsHint`}
            onChange={(event) =>
              set("secondaryPages", event.currentTarget.value)
            }
          />
        </Field>
      </div>
      <span className={intel.help} id={`${id}-urlsHint`}>
        {t("urlsHint")}
      </span>
      <Field>
        <FieldLabel htmlFor={`${id}-tags`}>{t("tags")}</FieldLabel>
        <Input
          id={`${id}-tags`}
          value={draft.tags}
          disabled={disabled}
          aria-describedby={`${id}-tagsHint`}
          onChange={(event) => set("tags", event.currentTarget.value)}
        />
        <span className={intel.help} id={`${id}-tagsHint`}>
          {t("tagsHint")}
        </span>
      </Field>
    </>
  );
}

export function KeywordCreateDialog({
  path,
  clusters,
  clusterId,
  onSaved,
  onClose,
}: {
  path: string;
  clusters: readonly KeywordCluster[];
  clusterId: string;
  onSaved: (keyword: Keyword) => void;
  onClose: () => void;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  const [draft, setDraft] = useState({
    ...keywordDraft(null, locale),
    clusterId,
  });
  const [invalid, setInvalid] = useState(false);
  const create = useKeywordMutation();

  return (
    <Modal title={t("add")} onClose={() => !create.pending && onClose()} wide>
      <form
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          setInvalid(false);
          let input: KeywordInput;
          try {
            input = keywordInput(draft);
          } catch {
            setInvalid(true);
            return;
          }
          const response = await create.run(() => post<Keyword>(path, input));
          if (response) onSaved(response.value);
        }}
      >
        <KeywordIdentityForm
          draft={draft}
          disabled={create.pending}
          onChange={setDraft}
        />
        <KeywordStrategyFields
          draft={draft}
          clusters={clusters}
          disabled={create.pending}
          onChange={setDraft}
        />
        {invalid && <Alert kind="error">{t("invalid")}</Alert>}
        <KeywordFeedback error={create.error} />
        <div className={styles.actions}>
          <Button type="submit" disabled={create.pending}>
            {t("save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={create.pending}
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
