"use client";
import { profileCampaignTypes } from "./profile-fields";
import { contentLanguageOptions } from "@/platform/project-settings/project-configuration";
import { AppLink } from "@/platform/ui/app-link";
import {
  approvalLanes,
  approvalSlots,
  closedDraftStatus,
  groupByBase,
  hasActiveHandoff,
  openExceptions,
  pausedPosts,
  type LaneItem,
} from "./approval-lists";
import {
  ContentLaneList,
  Lane,
  liveHandoff,
  releaseNote,
} from "./approvals-lanes";
import { CalendarBlocks, calendarBlockConflicts } from "./calendar-blocks";
import { marketingText } from "./labels";
import { ExceptionWords } from "./exception-words";
import { APPROVAL_STATUSES } from "./draft-cleanup";
import { DraftCleanup } from "./draft-cleanup-panel";
import { ContentGroupRows, contentGroups } from "./content-studio";
import {
  ChannelLabel,
  channelInfo,
  useChannelDirectory,
} from "./channel-names";
import {
  AdaptationDialog,
  BriefProposalDialog,
  CommunityQuestions,
  type BriefProposal,
} from "./editorial";
import { useContext, useEffect, useState } from "react";
import {
  Target,
  CircleCheck,
  FileText,
  Plus,
  ArrowRight,
  Play,
  Search,
  CalendarDays,
  BookOpen,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";
import {
  action,
  api,
  collectionPath,
  post,
  useMutation,
  useResource,
  value,
  when,
  usd,
  type Entity,
} from "@/lib/api";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
  Modal,
  Status,
  Input,
  Textarea,
} from "@/components/ui/primitives";
import {
  DataForm,
  csv,
  iso,
  num,
  options,
  str,
  dateField,
  type FormField,
  type FormValues,
} from "@/platform/ui/form";
import { CreativeRenderer } from "./advanced";
import { CreativePanel } from "./creative/creative-panel";
import { ShellContext } from "@/platform/shell/shell-context";
import { useWorkspace } from "@/components/workspace-context";
import {
  EntityRows,
  PageHead,
  ResourceError,
  useCollection,
} from "@/platform/ui/collection";
import { EvidenceItems } from "@/platform/ui/evidence";
import {
  AwaitingOwnerDraftList,
  decisionErrorText,
  draftGroups,
  UpcomingPostControls,
  UpcomingPostList,
  useAssignmentApprovals,
  type AwaitingOwnerDraft,
} from "./assignments";
import { useSearchParams } from "next/navigation";
/** Every content format (packages/schemas content `type`) with its words. */
const CONTENT_TYPES = [
  "social",
  "blog",
  "newsletter",
  "ad",
  "script",
  "community",
] as const;
function contentTypeOptions(locale: "en" | "de") {
  const words = marketingText(locale).contentTypes;
  return CONTENT_TYPES.map((value) => ({
    value,
    label: words[value] ?? value,
  }));
}

export function Missions() {
  const { t, locale, project, canEdit, isOwner, refresh } = useWorkspace();
  const resource = useCollection("missions");
  const [create, setCreate] = useState(false),
    [selected, setSelected] = useState<Entity | null>(null);
  const [brief, setBrief] = useState(false),
    [proposal, setProposal] = useState<BriefProposal | undefined>(),
    [liveDraftConfirm, setLiveDraftConfirm] = useState(false),
    [batchConfirm, setBatchConfirm] = useState(false);
  const [showArchived, setShowArchived] = useState(false),
    [page, setPage] = useState(0);
  const mutation = useMutation(refresh);
  const pageSize = 20;
  const visible = (resource.data?.items ?? []).filter(
    (item) => (item.data.status === "archived") === showArchived,
  );
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const current = Math.min(page, pages - 1);
  return (
    <>
      <PageHead
        title={t("missions")}
        description={
          locale === "de"
            ? "Klare Ziele. Begrenzte Arbeit. Belegbare Ergebnisse."
            : "Clear objectives. Bounded work. Traceable outcomes."
        }
      >
        {canEdit && (
          <Button variant="outline" onClick={() => setBrief(true)}>
            Start from a brief
          </Button>
        )}
        {canEdit && (
          <Button
            onClick={() => {
              setProposal(undefined);
              setCreate(true);
            }}
          >
            <Plus data-icon="inline-start" />
            {t("newMission")}
          </Button>
        )}
      </PageHead>
      <ResourceError error={resource.error} retry={resource.refresh} />
      {resource.loading ? (
        <Loading />
      ) : (
        <section className="panel">
          <div className="list-toolbar">
            <label className="list-toggle">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(event) => {
                  setShowArchived(event.target.checked);
                  setPage(0);
                }}
              />
              <span>
                {locale === "de" ? "Archivierte anzeigen" : "Show archived"}
              </span>
            </label>
            {pages > 1 && (
              <div className="list-pager">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={current === 0}
                  onClick={() => setPage(current - 1)}
                >
                  {locale === "de" ? "Zurück" : "Previous"}
                </Button>
                <span>
                  {current + 1} / {pages}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={current >= pages - 1}
                  onClick={() => setPage(current + 1)}
                >
                  {locale === "de" ? "Weiter" : "Next"}
                </Button>
              </div>
            )}
          </div>
          {visible.length ? (
            <EntityRows
              items={visible.slice(
                current * pageSize,
                (current + 1) * pageSize,
              )}
              fields={["title", "audience", "status", "createdAt"]}
              stackOnMobile
              onSelect={(item) => {
                setSelected(item);
                setLiveDraftConfirm(false);
              }}
            />
          ) : showArchived ? (
            <Empty
              title={
                locale === "de"
                  ? "Keine archivierten Missionen"
                  : "No archived missions"
              }
              description={
                locale === "de"
                  ? "Archivierte Missionen erscheinen hier."
                  : "Archived missions appear here."
              }
              icon={Target}
            />
          ) : (
            <Empty
              title={t("startMission")}
              description={t("missionHint")}
              icon={Target}
            >
              {canEdit && (
                <Button onClick={() => setCreate(true)}>
                  {t("createMission")}
                </Button>
              )}
            </Empty>
          )}
        </section>
      )}
      {brief && (
        <BriefProposalDialog
          onClose={() => setBrief(false)}
          onUse={(p) => {
            setProposal(p);
            setBrief(false);
            setCreate(true);
          }}
        />
      )}
      {create && (
        <MissionEditor initial={proposal} onClose={() => setCreate(false)} />
      )}
      {selected && (
        <Modal
          title={value(selected, "title")}
          onClose={() => setSelected(null)}
          wide
        >
          <div className="detail-summary">
            <Status value={selected.data.status} />
            <span>Version {selected.version}</span>
          </div>
          <p className="prose">{value(selected, "goal")}</p>
          <dl className="detail-grid">
            <dt>{locale === "de" ? "Zielgruppe" : "Audience"}</dt>
            <dd>{value(selected, "audience")}</dd>
            <dt>{locale === "de" ? "Zeitraum" : "Period"}</dt>
            <dd>
              {when(selected.data.startAt, locale, project.timezone)} —{" "}
              {when(selected.data.endAt, locale, project.timezone)}
            </dd>
            <dt>{locale === "de" ? "Zielaktion" : "Target action"}</dt>
            <dd>{value(selected, "targetAction")}</dd>
            <dt>Channels</dt>
            <dd>{value(selected, "channels")}</dd>
            <dt>Maximum content packages</dt>
            <dd>{value(selected, "maxContents")}</dd>
            {batchOf(selected) && (
              <>
                <dt>{locale === "de" ? "Entwurfsstapel" : "Draft batch"}</dt>
                <dd>
                  {Number(selected.data.completedRuns ?? 0)} /{" "}
                  {batchOf(selected)!.size}{" "}
                  {locale === "de" ? "erstellt" : "created"} ·{" "}
                  {locale === "de" ? "max." : "max"}{" "}
                  {usd(batchOf(selected)!.costCeilingMicros)} ·{" "}
                  <Status value={batchOf(selected)!.status} />
                </dd>
              </>
            )}
          </dl>
          <Alert>
            Runs use your current knowledge, permissions and cost limits.
            External publishing remains governed separately.
          </Alert>
          {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
          {mutation.success && (
            <Alert kind="success">
              Mission job queued. Follow its actual state in Operations.
            </Alert>
          )}
          {isOwner &&
            selected.data.status === "ready" &&
            selected.data.maxContents === 1 &&
            typeof selected.data.startAt === "string" &&
            typeof selected.data.chatProposalId === "string" &&
            typeof selected.data.endAt === "string" &&
            Date.parse(selected.data.endAt) > Date.now() && (
              <div>
                <Alert>
                  {Date.parse(selected.data.startAt) > Date.now()
                    ? locale === "de"
                      ? "Einmaliger interner Live-Draft mit der aktiven Kosten-Policy. Der bestehende Job startet jetzt mit höchstens einem Versuch. Kein Review, Zeitplan oder externer Post."
                      : "One internal live draft under the active cost policy. The existing job starts now with at most one attempt. No review, schedule, or external post."
                    : locale === "de"
                      ? "Nur wenn der ursprüngliche Job nach genau einem Evidence-Fehler blockiert ist und keine Kosten oder Inhalte entstanden sind, wird ein neuer interner Job mit genau einem Versuch angelegt. Kein Review, Zeitplan oder externer Post."
                      : "Only when the original job was blocked after one evidence failure with no cost or content will a new internal single-attempt job be queued. No review, schedule, or external post."}
                </Alert>
                <label className="review-confirm">
                  <Input
                    type="checkbox"
                    checked={liveDraftConfirm}
                    onChange={(event) =>
                      setLiveDraftConfirm(event.target.checked)
                    }
                  />
                  <span>
                    {locale === "de"
                      ? "Ich bestätige genau einen kostenpflichtigen internen Draft-Lauf ohne Retry."
                      : "I confirm exactly one paid internal draft run without retry."}
                  </span>
                </label>
                <Button
                  disabled={mutation.pending || !liveDraftConfirm}
                  onClick={async () => {
                    const result = await mutation.run(() =>
                      action(project.id, "start-approved-live-draft-once", {
                        missionId: selected.id,
                        version: selected.version,
                        confirmPaidInternalDraft: true,
                      }),
                    );
                    if (result) setLiveDraftConfirm(false);
                  }}
                >
                  <Play data-icon="inline-start" />
                  {locale === "de"
                    ? "Einmaligen Live-Draft jetzt starten"
                    : "Start one live draft now"}
                </Button>
              </div>
            )}
          {isOwner &&
            selected.data.status === "ready" &&
            !selected.data.batch &&
            Number(selected.data.maxContents) >= 2 &&
            Number(selected.data.maxContents) <= 5 &&
            typeof selected.data.chatProposalId === "string" &&
            Number.isSafeInteger(selected.data.chatCostCeilingMicros) &&
            Date.parse(String(selected.data.startAt)) > Date.now() &&
            Date.parse(String(selected.data.endAt)) > Date.now() && (
              <div>
                <Alert>
                  {locale === "de"
                    ? `Erstellt nacheinander ${selected.data.maxContents} interne Entwürfe mit der aktiven Kosten-Policy, jeweils mit höchstens einem Versuch und insgesamt höchstens ${usd(Number(selected.data.maxContents) * Number(selected.data.chatCostCeilingMicros))}. Bei einem Fehler stoppt der Stapel. Kein Review, Zeitplan oder externer Post.`
                    : `Creates ${selected.data.maxContents} internal drafts one after another under the active cost policy, each with at most one attempt and at most ${usd(Number(selected.data.maxContents) * Number(selected.data.chatCostCeilingMicros))} in total. The batch stops on any failure. No review, schedule, or external post.`}
                </Alert>
                <label className="review-confirm">
                  <Input
                    type="checkbox"
                    checked={batchConfirm}
                    onChange={(event) => setBatchConfirm(event.target.checked)}
                  />
                  <span>
                    {locale === "de"
                      ? `Ich bestätige genau ${selected.data.maxContents} kostenpflichtige interne Entwürfe ohne Retry.`
                      : `I confirm exactly ${selected.data.maxContents} paid internal drafts without retry.`}
                  </span>
                </label>
                <Button
                  disabled={mutation.pending || !batchConfirm}
                  onClick={async () => {
                    const result = await mutation.run(() =>
                      action(project.id, "start-approved-live-draft-batch", {
                        missionId: selected.id,
                        version: selected.version,
                        confirmPaidInternalDrafts: Number(
                          selected.data.maxContents,
                        ),
                      }),
                    );
                    if (result) setBatchConfirm(false);
                  }}
                >
                  <Play data-icon="inline-start" />
                  {locale === "de"
                    ? `${selected.data.maxContents} Entwürfe jetzt erstellen`
                    : `Create ${selected.data.maxContents} drafts now`}
                </Button>
              </div>
            )}
          {isOwner &&
            batchOf(selected)?.status === "running" &&
            selected.data.status === "ready" &&
            Number(selected.data.completedRuns ?? 0) <
              Number(selected.data.maxContents) && (
              <div>
                <Alert>
                  {locale === "de"
                    ? "Nur wenn der letzte Lauf ohne Kosten und ohne Inhalt blockiert ist, wird der Stapel mit genau einem neuen Versuch fortgesetzt. Läuft noch ein Job, lehnt der Server ab."
                    : "Only when the last run was blocked without cost or content does the batch continue with exactly one new attempt. The server refuses while a job is still running."}
                </Alert>
                <label className="review-confirm">
                  <Input
                    type="checkbox"
                    checked={batchConfirm}
                    onChange={(event) => setBatchConfirm(event.target.checked)}
                  />
                  <span>
                    {locale === "de"
                      ? "Ich bestätige einen weiteren kostenpflichtigen internen Entwurf ohne Retry."
                      : "I confirm one more paid internal draft without retry."}
                  </span>
                </label>
                <Button
                  variant="outline"
                  disabled={mutation.pending || !batchConfirm}
                  onClick={async () => {
                    const result = await mutation.run(() =>
                      action(project.id, "resume-live-draft-batch", {
                        missionId: selected.id,
                        version: selected.version,
                        confirmPaidInternalDraft: true,
                      }),
                    );
                    if (result) setBatchConfirm(false);
                  }}
                >
                  <Play data-icon="inline-start" />
                  {locale === "de" ? "Stapel fortsetzen" : "Resume batch"}
                </Button>
              </div>
            )}
          {canEdit && (
            <div className="form-actions">
              <Button
                disabled={mutation.pending}
                onClick={() =>
                  mutation.run(() =>
                    action(project.id, "run-mission", {
                      missionId: selected.id,
                    }),
                  )
                }
              >
                <Play data-icon="inline-start" />
                {locale === "de" ? "Mission ausführen" : "Run mission"}
              </Button>
              {isOwner && (
                <Button
                  variant="outline"
                  disabled={mutation.pending}
                  onClick={async () => {
                    const archived = selected.data.status !== "archived";
                    const result = await mutation.run(() =>
                      action(project.id, "archive-mission", {
                        missionId: selected.id,
                        version: selected.version,
                        archived,
                      }),
                    );
                    if (result) setSelected(null);
                  }}
                >
                  {selected.data.status === "archived"
                    ? locale === "de"
                      ? "Wiederherstellen"
                      : "Restore"
                    : locale === "de"
                      ? "Archivieren"
                      : "Archive"}
                </Button>
              )}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
type MissionBatch = {
  status: string;
  size: number;
  costCeilingMicros: number;
};
const batchOf = (mission: Entity) =>
  mission.data.batch as MissionBatch | undefined;
export function MissionEditor({
  onClose,
  initial,
}: {
  onClose: () => void;
  initial?: BriefProposal;
}) {
  const { project, t, locale, isOwner, refresh } = useWorkspace();
  const sources = useCollection("sources");
  const profile = useResource<{
    version: number;
    data: Record<string, unknown>;
  } | null>(`/projects/${project.id}/marketing-profile`);
  const mutation = useMutation(() => {
    refresh();
    onClose();
  });
  const de = locale === "de";
  // Only the campaign types the Marketing profile enables.
  const campaignTypes = profileCampaignTypes(profile.data?.data);
  const fields: FormField[] = [
    { name: "title", label: t("title"), required: true, value: initial?.title },
    {
      name: "goal",
      value: initial?.goal,
      label: de ? "Beschreibe dein Ziel" : "Describe your objective",
      type: "textarea",
      required: true,
      min: 5,
      max: 2000,
    },
    { name: "product", label: de ? "Produkt / Angebot" : "Product / offering" },
    {
      name: "allowedTopics",
      label: de
        ? "Erlaubte Themen (kommagetrennt)"
        : "Allowed topics (comma separated)",
    },
    { name: "audience", label: de ? "Zielgruppe" : "Audience", required: true },
    {
      name: "targetAction",
      label: de ? "Primäre CTA" : "Primary CTA",
      type: "select",
      options: (
        (profile.data?.data?.primaryCtas as string[] | undefined) ?? []
      ).map((cta) => ({ value: cta, label: cta })),
      required: true,
    },
    {
      name: "targetUrl",
      label: de ? "Offizieller Ziel-Link" : "Official target link",
      type: "select",
      options: (
        (profile.data?.data?.officialLinks as
          { label: string; url: string }[] | undefined) ?? []
      ).map((link) => ({
        value: link.url,
        label: `${link.label} · ${link.url}`,
      })),
      required: true,
    },
    {
      name: "targetValue",
      label: de ? "Zielwert (optional)" : "Target value (optional)",
      type: "number",
      min: 0,
    },
    {
      name: "language",
      label: t("language"),
      type: "select",
      value: initial?.language || project.language,
      options: contentLanguageOptions(project, locale, initial?.language),
    },
    {
      name: "contentType",
      label: de ? "Inhaltstyp" : "Content type",
      type: "select",
      options: contentTypeOptions(locale),
      value: "social",
    },
    {
      name: "campaignType",
      label: t("campaignArea"),
      type: "select",
      value: campaignTypes[0] ?? "product",
      // Only the campaign types the Marketing profile enables.
      options: campaignTypes.map((type) => ({
        value: type,
        label: t(type === "presale" ? "campaignPresale" : "campaignProduct"),
      })),
      hint: t("campaignAreaHint"),
    },
    {
      name: "channels",
      label: de
        ? "Erlaubte Kanäle, kommagetrennt"
        : "Allowed channels, comma separated",
      required: true,
      placeholder: "blog, linkedin",
    },
    {
      name: "maxContents",
      label: de ? "Maximale Anzahl Inhalte" : "Maximum content packages",
      type: "number",
      required: true,
      min: 1,
      max: 30,
    },
    dateField(
      "startAt",
      de ? "Start (lokale Browserzeit)" : "Start (browser local time)",
    ),
    dateField(
      "endAt",
      de ? "Ende (lokale Browserzeit)" : "End (browser local time)",
    ),
    {
      name: "sourceId",
      label: de ? "Verbindliche Quelle" : "Required source",
      type: "select",
      required: true,
      options: (sources.data?.items || [])
        .filter((s) => s.data.status === "active")
        .map((s) => ({ value: s.id, label: value(s, "name") })),
    },
  ];
  if (isOwner)
    fields.push({
      name: "allowLive",
      label: de
        ? "Live-Publikation für diese Mission innerhalb der aktiven Owner-Policy erlauben"
        : "Allow live publication for this mission within the active owner policy",
      type: "checkbox",
      hint: "Off by default. Does not create a policy, budget or provider verification.",
    });
  return (
    <Modal
      title={t("newMission")}
      description={
        de
          ? "Zahlenziele und Grenzen werden ausschließlich von dir festgelegt."
          : "You define the objective, limits and permitted channels."
      }
      onClose={onClose}
    >
      <DataForm
        fields={fields}
        t={t}
        pending={mutation.pending}
        error={mutation.error}
        submitLabel={t("createMission")}
        onCancel={onClose}
        onSubmit={(v) =>
          mutation
            .run(() => {
              if (!profile.data)
                throw new Error(
                  "Configure the project marketing profile before creating a campaign.",
                );
              return post(collectionPath(project.id, "missions"), {
                title: str(v, "title"),
                product: str(v, "product"),
                allowedTopics: csv(v, "allowedTopics"),
                allowedActions: [
                  "draft",
                  "review",
                  "publish_test",
                  ...(v.allowLive === true ? ["publish_live"] : []),
                ],
                goal: str(v, "goal"),
                audience: str(v, "audience"),
                language: str(v, "language"),
                channels: csv(v, "channels"),
                startAt: iso(v, "startAt"),
                endAt: iso(v, "endAt"),
                maxContents: num(v, "maxContents"),
                targetAction: str(v, "targetAction"),
                targetUrl: str(v, "targetUrl"),
                ...(str(v, "targetValue")
                  ? { targetValue: num(v, "targetValue") }
                  : {}),
                sourceIds: [str(v, "sourceId")],
                contentType: str(v, "contentType"),
                campaignType: str(v, "campaignType"),
                profileVersion: profile.data.version,
              });
            })
            .then(() => {})
        }
      />
    </Modal>
  );
}
export function ContentStudio() {
  const { t, locale, canEdit, project } = useWorkspace();
  const words = marketingText(locale);
  const resource = useCollection("content");
  const channels = useChannelDirectory();
  const [community, setCommunity] = useState(false);
  const [filter, setFilter] = useState(""),
    [type, setType] = useState("all"),
    [create, setCreate] = useState(false),
    [showReplaced, setShowReplaced] = useState(false),
    [selected, setSelected] = useState<Entity | null>(null);
  const items = (resource.data?.items || []).filter(
    (e) =>
      (type === "all" || e.data.type === type) &&
      `${value(e, "title")} ${value(e, "body")}`
        .toLowerCase()
        .includes(filter.toLowerCase()),
  );
  const { groups, replaced } = contentGroups(items, { showReplaced });
  if (community)
    return (
      <>
        <PageHead
          title={words.content.community}
          description={words.content.communityIntro}
        >
          <Button variant="outline" onClick={() => setCommunity(false)}>
            {words.content.studio}
          </Button>
        </PageHead>
        <CommunityQuestions />
      </>
    );
  return (
    <>
      <PageHead title={t("content")} description={words.content.description}>
        <Button variant="outline" onClick={() => setCommunity(true)}>
          {words.content.community}
        </Button>
        {canEdit && (
          <Button onClick={() => setCreate(true)}>
            <Plus data-icon="inline-start" />
            {t("newContent")}
          </Button>
        )}
      </PageHead>
      <div className="filter-bar">
        <div className="search-field">
          <Search />
          <Input
            aria-label={words.content.search}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={words.content.search}
          />
        </div>
        <select
          className="input"
          aria-label={words.content.format}
          value={type}
          onChange={(e) => setType(e.target.value)}
        >
          <option value="all">{words.content.allFormats}</option>
          {contentTypeOptions(locale).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {replaced > 0 && (
          <label className="approval-history-toggle">
            <input
              type="checkbox"
              checked={showReplaced}
              onChange={(e) => setShowReplaced(e.target.checked)}
            />{" "}
            {words.content.showReplaced(replaced)}
          </label>
        )}
        <Button asChild variant="outline">
          <AppLink href="/calendar">
            <CalendarDays data-icon="inline-start" />
            {words.calendar.title}
          </AppLink>
        </Button>
      </div>
      <ResourceError error={resource.error} retry={resource.refresh} />
      {resource.loading ? (
        <Loading />
      ) : (
        <section className="panel">
          {groups.length ? (
            <ContentGroupRows
              groups={groups}
              channels={channels}
              locale={locale}
              timezone={project.timezone}
              onSelect={setSelected}
            />
          ) : (
            <Empty
              icon={FileText}
              title={filter ? t("emptySearch") : t("emptyContent")}
              description={t("contentHint")}
            >
              {canEdit && (
                <Button onClick={() => setCreate(true)}>
                  {t("newContent")}
                </Button>
              )}
            </Empty>
          )}
        </section>
      )}
      {create && <ContentEditor onClose={() => setCreate(false)} />}
      {selected && (
        <ContentDetail entity={selected} onClose={() => setSelected(null)} />
      )}
    </>
  );
}
export function ContentEditor({
  entity,
  onClose,
}: {
  entity?: Entity;
  onClose: () => void;
}) {
  const { project, t, locale, refresh } = useWorkspace();
  const evidence = useCollection("evidence"),
    facts = useCollection("facts"),
    missions = useCollection("missions"),
    connectors = useCollection("connectors");
  const mutation = useMutation(() => {
    refresh();
    onClose();
  });
  const d = entity?.data;
  const recovery = typeof d?.recoveredFromPublicationId === "string";
  const priorClaims = recovery
    ? ((d?.claims as
        | { text: string; kind: string; factId?: string; chunkId?: string }[]
        | undefined) ?? [])
    : [];
  const factOptions = (facts.data?.items || [])
    .filter((fact) => fact.data.status === "verified")
    .map((fact) => ({
      value: fact.id,
      label: `${value(fact, "key")}: ${value(fact, "value")}`,
    }));
  const de = locale === "de";
  const postizChannels = (connectors.data?.items || [])
    .filter(
      (connector) =>
        connector.data.provider === "postiz" &&
        Array.isArray(connector.data.channels),
    )
    .flatMap((connector) => {
      const assigned = Array.isArray(connector.data.assignedIntegrationIds)
        ? connector.data.assignedIntegrationIds
        : [];
      return (connector.data.channels as Record<string, unknown>[]).filter(
        (channel) => !channel.disabled && assigned.includes(channel.id),
      );
    })
    .map((channel) => ({
      value: String(channel.id),
      label: `${String(channel.name || channel.id)} · ${String(channel.identifier || "unknown")}`,
    }));
  const fields: FormField[] = [
    {
      name: "title",
      label: t("title"),
      required: true,
      value: d?.title as string,
    },
    {
      name: "body",
      label: "Content",
      type: "textarea",
      required: true,
      max: 40000,
      value: d?.body as string,
    },
    {
      name: "type",
      label: "Format",
      type: "select",
      value: String(d?.type || "social"),
      options: contentTypeOptions(locale),
    },
    {
      name: "language",
      label: t("language"),
      type: "select",
      value: String(d?.language || project.language),
      options: contentLanguageOptions(
        project,
        locale,
        d?.language ? String(d.language) : undefined,
      ),
    },
    {
      name: "channel",
      label: "Channel",
      type: postizChannels.length ? "select" : "text",
      required: true,
      value: d?.channel as string,
      options: postizChannels,
      hint: postizChannels.length
        ? "Channels explicitly assigned to this project. IDs are stored with the approved content package."
        : "No Postiz channel assigned to this project. Ask an owner to assign channels in Connections.",
    },
    {
      name: "missionId",
      label: "Campaign",
      type: "select",
      required: true,
      value: d?.missionId as string,
      options: (missions.data?.items || []).map((mission) => ({
        value: mission.id,
        label: `${value(mission, "title")} · ${value(mission, "campaignType", "legacy")}`,
      })),
      hint: "Every draft belongs to a campaign and inherits its official target link.",
    },
    {
      name: "evidenceId",
      label: "Evidence pack",
      type: "select",
      required: true,
      value: d?.evidenceId as string,
      options: (evidence.data?.items || []).map((e) => ({
        value: e.id,
        label: `${value(e, "query")} · v${e.version}`,
      })),
      hint: "Run a question in Knowledge → Inspector to build an evidence pack.",
    },
    {
      name: "claim",
      label: "Factual claim",
      type: "textarea",
      hint: "Use a verified fact to support each factual claim. Claims are checked again before publishing.",
    },
    {
      name: "factId",
      label: "Supporting verified fact",
      type: "select",
      options: factOptions,
    },
    ...priorClaims.flatMap((claim, index): FormField[] => [
      {
        name: `claim-${index}`,
        label: de ? "Aussage im Beitrag" : "Claim in the post",
        type: "textarea",
        value: claim.text,
        max: 2000,
        hint: de
          ? "Leere das Feld, wenn du die Aussage auch aus dem Beitrag entfernt hast."
          : "Clear this field if you also removed the claim from the post.",
      },
      {
        name: `fact-${index}`,
        label: de ? "Beleg für diese Aussage" : "Evidence for this claim",
        type: "select",
        value: claim.factId ?? "",
        options:
          claim.factId &&
          !factOptions.some((fact) => fact.value === claim.factId)
            ? [
                {
                  value: claim.factId,
                  label: de
                    ? "Bisheriger Beleg (erneut prüfen)"
                    : "Previous evidence (review required)",
                },
                ...factOptions,
              ]
            : factOptions,
      },
    ]),
    {
      name: "scheduledAt",
      label: "Schedule (browser local time)",
      type: "datetime-local",
      value:
        typeof d?.scheduledAt === "string"
          ? new Date(
              new Date(d.scheduledAt).getTime() -
                new Date(d.scheduledAt).getTimezoneOffset() * 60000,
            )
              .toISOString()
              .slice(0, 16)
          : "",
      hint: `Project timezone: ${project.timezone}`,
    },
    {
      name: "description",
      label: "Blog description",
      type: "textarea",
      value: d?.description as string,
      max: 500,
      showWhen: { name: "type", values: ["blog"] },
    },
    {
      name: "slug",
      label: "Blog URL slug",
      value: d?.slug as string,
      placeholder: "your-article-title",
      showWhen: { name: "type", values: ["blog"] },
    },
    {
      name: "outline",
      label: "Blog outline (one section per line)",
      type: "textarea",
      value: Array.isArray(d?.outline) ? d.outline.join("\n") : "",
      showWhen: { name: "type", values: ["blog"] },
    },
    {
      name: "internalLinks",
      label: "Suggested internal links (one URL per line)",
      type: "textarea",
      value: Array.isArray(d?.internalLinks) ? d.internalLinks.join("\n") : "",
      showWhen: { name: "type", values: ["blog"] },
    },
    {
      name: "altTexts",
      label: "Image alt text (one description per line)",
      type: "textarea",
      value: Array.isArray(d?.altTexts) ? d.altTexts.join("\n") : "",
      showWhen: { name: "type", values: ["blog", "social", "ad"] },
    },
    {
      name: "subjects",
      label: "Newsletter subject variants (one per line)",
      type: "textarea",
      value: Array.isArray(
        (d?.newsletter as Record<string, unknown> | undefined)?.subjects,
      )
        ? (
            (d?.newsletter as Record<string, unknown>).subjects as string[]
          ).join("\n")
        : "",
      required: true,
      showWhen: { name: "type", values: ["newsletter"] },
    },
    {
      name: "preview",
      label: "Newsletter preview text",
      value: String(
        (d?.newsletter as Record<string, unknown> | undefined)?.preview || "",
      ),
      showWhen: { name: "type", values: ["newsletter"] },
    },
    {
      name: "segmentRef",
      label: "Audience segment reference",
      value: String(
        (d?.newsletter as Record<string, unknown> | undefined)?.segmentRef ||
          "",
      ),
      hint: "Reference an authorized segment. No recipient list is imported here.",
      showWhen: { name: "type", values: ["newsletter"] },
    },
    {
      name: "consentRef",
      label: "Consent record reference",
      value: String(
        (d?.newsletter as Record<string, unknown> | undefined)?.consentRef ||
          "",
      ),
      showWhen: { name: "type", values: ["newsletter"] },
    },
    {
      name: "suppressionRef",
      label: "Suppression list reference",
      value: String(
        (d?.newsletter as Record<string, unknown> | undefined)
          ?.suppressionRef || "",
      ),
      showWhen: { name: "type", values: ["newsletter"] },
    },
    {
      name: "risk",
      label: "Review sensitivity",
      type: "select",
      value: String(d?.risk || "routine"),
      options: options(["routine", "sensitive"]),
    },
  ];
  return (
    <Modal title={entity ? t("edit") : t("newContent")} onClose={onClose} wide>
      <DataForm
        fields={
          recovery
            ? fields.filter(
                (field) =>
                  !["type", "language", "channel", "missionId"].includes(
                    field.name,
                  ),
              )
            : fields
        }
        t={t}
        pending={mutation.pending}
        error={mutation.error}
        onCancel={onClose}
        submitLabel={t("save")}
        onSubmit={(v) =>
          mutation
            .run(async () => {
              if (str(v, "claim") && !str(v, "factId"))
                throw new Error(
                  "Select the verified fact that supports your claim.",
                );
              const missionId = recovery ? d?.missionId : str(v, "missionId");
              const selectedMission = missions.data?.items.find(
                (mission) => mission.id === missionId,
              );
              if (!selectedMission?.data.targetUrl)
                throw new Error(
                  "Select a campaign with an official target link.",
                );
              const addedClaim = str(v, "claim")
                ? [
                    {
                      text: str(v, "claim"),
                      factId: str(v, "factId"),
                      kind: "fact",
                    },
                  ]
                : [];
              const editedClaims = priorClaims.flatMap((claim, index) => {
                const text = str(v, `claim-${index}`);
                if (!text) return [];
                const factId = str(v, `fact-${index}`);
                return [
                  factId && factId !== claim.factId
                    ? { text, factId, kind: "fact" }
                    : { ...claim, text },
                ];
              });
              const data = {
                title: str(v, "title"),
                body: str(v, "body"),
                type: recovery ? d?.type : str(v, "type"),
                language: recovery ? d?.language : str(v, "language"),
                channel: recovery ? d?.channel : str(v, "channel"),
                missionId,
                evidenceId: str(v, "evidenceId"),
                claims: recovery
                  ? [...editedClaims, ...addedClaim]
                  : addedClaim.length
                    ? addedClaim
                    : d?.claims || [],
                targetUrl: selectedMission.data.targetUrl,
                ...(str(v, "scheduledAt")
                  ? { scheduledAt: iso(v, "scheduledAt") }
                  : {}),
                ...(str(v, "description")
                  ? { description: str(v, "description") }
                  : {}),
                ...(str(v, "slug") ? { slug: str(v, "slug") } : {}),
                ...(str(v, "outline")
                  ? {
                      outline: str(v, "outline")
                        .split("\n")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }
                  : {}),
                ...(str(v, "internalLinks")
                  ? {
                      internalLinks: str(v, "internalLinks")
                        .split("\n")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }
                  : {}),
                ...(str(v, "altTexts")
                  ? {
                      altTexts: str(v, "altTexts")
                        .split("\n")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }
                  : {}),
                ...(str(v, "type") === "newsletter"
                  ? {
                      newsletter: {
                        subjects: str(v, "subjects")
                          .split("\n")
                          .map((s) => s.trim())
                          .filter(Boolean),
                        preview: str(v, "preview"),
                        segmentRef: str(v, "segmentRef"),
                        consentRef: str(v, "consentRef"),
                        suppressionRef: str(v, "suppressionRef"),
                      },
                    }
                  : {}),
                risk: str(v, "risk"),
                campaignType: selectedMission.data.campaignType,
                profileVersion: selectedMission.data.profileVersion,
                ...(d?.assetId ? { assetId: d.assetId } : {}),
              };
              return entity
                ? api(collectionPath(project.id, `content/${entity.id}`), {
                    method: "PATCH",
                    body: JSON.stringify({ version: entity.version, data }),
                  })
                : post(collectionPath(project.id, "content"), data);
            })
            .then(() => {})
        }
      />
    </Modal>
  );
}
/** Platform identifier and name of a post's Postiz channel id, when known. */
function postizChannelOf(
  connectors: Entity[] | undefined,
  channelId: unknown,
): { channelIdentifier?: string; channelName?: string } {
  for (const connector of connectors ?? []) {
    if (connector.data.provider !== "postiz") continue;
    const channels = Array.isArray(connector.data.channels)
      ? (connector.data.channels as Record<string, unknown>[])
      : [];
    const found = channels.find((channel) => channel.id === channelId);
    if (found)
      return {
        ...(found.identifier
          ? { channelIdentifier: String(found.identifier) }
          : {}),
        ...(found.name ? { channelName: String(found.name) } : {}),
      };
  }
  return {};
}
export function ContentDetail({
  entity,
  onClose,
}: {
  entity: Entity;
  onClose: () => void;
}) {
  const { project, t, locale, canEdit, isOwner, refresh } = useWorkspace();
  const connectors = useCollection("connectors");
  const publications = useCollection("publications"),
    handoffs = useCollection("postiz_drafts");
  const studio = useContext(ShellContext)?.features?.creativeStudio === true;
  const [creative, setCreative] = useState(false);
  const [humanConfirm, setHumanConfirm] = useState(false),
    [edit, setEdit] = useState(false),
    [preflight, setPreflight] = useState<Record<string, unknown> | null>(null);
  const resource = useCollection("content");
  const stored = resource.data?.items.find((e) => e.id === entity.id);
  const current = stored && stored.version >= entity.version ? stored : entity;
  const [adapting, setAdapting] = useState(false);
  const mutation = useMutation(() => {
    refresh();
    resource.refresh();
  });
  const evidence = useResource<{ items: Entity[] }>(
    collectionPath(project.id, "evidence"),
  );
  const ev = evidence.data?.items.find((e) => e.id === current.data.evidenceId);
  const recovery = typeof current.data.recoveredFromPublicationId === "string";
  const slot = Date.parse(String(current.data.scheduledAt ?? ""));
  const booked = (publications.data?.items ?? []).some(
    (p) =>
      p.data.contentId === current.id &&
      !["canceled", "blocked_dependency", "failed"].includes(
        String(p.data.status),
      ),
  );
  const blockers =
    (current.data.review as { problems?: string[] } | undefined)?.problems ??
    [];
  if (adapting)
    return (
      <AdaptationDialog
        parent={current}
        onClose={() => {
          setAdapting(false);
          onClose();
        }}
      />
    );
  if (creative)
    return (
      <CreativeRenderer entity={current} onClose={() => setCreative(false)} />
    );
  if (edit)
    return (
      <ContentEditor
        entity={current}
        onClose={() => {
          setEdit(false);
          onClose();
        }}
      />
    );
  async function run(name: string) {
    if (name === "approve") {
      const pre = await action<Record<string, unknown>>(
        project.id,
        "preflight",
        { contentId: current.id },
      );
      setPreflight(pre);
      if (!pre.packageHash)
        throw new Error("Preflight did not return an approvable package.");
      return action(project.id, "approve", {
        contentId: current.id,
        version: current.version,
        packageHash: pre.packageHash,
      });
    }
    const result = await action<{
      readOnly?: boolean;
      review?: { valid: boolean; problems: string[] };
    }>(project.id, name, {
      contentId: current.id,
      version: current.version,
      ...(name === "review" ? { humanConfirm } : {}),
      ...(name === "publish" && current.data.scheduledAt
        ? { scheduledAt: current.data.scheduledAt }
        : {}),
    });
    if (result?.readOnly && result.review)
      setPreflight({
        status:
          locale === "de" ? "Aktuelle Belegprüfung" : "Current evidence review",
        blockers: result.review.problems,
      });
    return result;
  }
  return (
    <Modal title={value(current, "title")} onClose={onClose} wide>
      <div className="detail-summary">
        <Status value={current.data.status} />
        <Badge>{value(current, "type")}</Badge>
        <span>
          {value(current, "channel")} ·{" "}
          {value(current, "language").toUpperCase()} · v{current.version}
        </span>
        {current.data.synthetic === true && (
          <Badge tone="warning">Synthetic test content</Badge>
        )}
      </div>
      {current.data.parentContentId ? (
        <Alert>
          Adapted from content {String(current.data.parentContentId)}, version{" "}
          {String(current.data.parentContentVersion)}. Current evidence and
          review are required.
        </Alert>
      ) : null}
      <article className="content-preview">{value(current, "body")}</article>
      <details className="evidence-details">
        <summary>
          <BookOpen />{" "}
          {locale === "de" ? "Belege und Quellen" : "Evidence and sources"}
        </summary>
        {ev ? (
          <>
            <p>{value(ev, "query")}</p>
            <Status value={ev.data.status} />
            <EvidenceItems evidence={ev} />
          </>
        ) : (
          <p>Evidence pack unavailable or not selected.</p>
        )}
      </details>
      <dl className="detail-grid">
        <dt>{t("calendar")}</dt>
        <dd>
          {when(current.data.scheduledAt, locale, project.timezone)} ·{" "}
          {project.timezone}
        </dd>
        <dt>Version</dt>
        <dd>{current.version}</dd>
        <dt>Target</dt>
        <dd>{value(current, "targetUrl")}</dd>
      </dl>
      {preflight && (
        <Alert>
          {String(
            preflight.allowed ?? preflight.status ?? "Preflight completed",
          )}{" "}
          {Array.isArray(preflight.blockers) && preflight.blockers.join(", ")}
        </Alert>
      )}
      {studio && (
        <CreativePanel
          projectId={project.id}
          content={{
            id: current.id,
            body: String(current.data.body ?? ""),
            channel: String(current.data.channel ?? ""),
            ...postizChannelOf(connectors.data?.items, current.data.channel),
            creativeCopy: current.data.creativeCopy as never,
          }}
          access={isOwner ? "owner" : canEdit ? "editor" : "viewer"}
        />
      )}
      {mutation.error && (
        <Alert kind="error">
          {mutation.error === "RECOVERY SLOT OCCUPIED"
            ? locale === "de"
              ? "Für diesen Kanal ist zur gewählten Zeit bereits ein Beitrag eingeplant. Wähle einen anderen Termin."
              : "This channel already has a post scheduled for that time. Choose another time."
            : mutation.error}
        </Alert>
      )}
      {mutation.success && (
        <Alert kind="success">
          Action recorded. The current server status is shown above.
        </Alert>
      )}
      {isOwner && !recovery && current.data.status === "reviewed" && (
        <PostizDraftSection content={current} />
      )}
      {recovery && !booked && (
        <Alert>
          {locale === "de"
            ? "Prüfe den Text und die aktuellen Belege. Den Termin kannst du unter „Bearbeiten“ ändern."
            : "Review the text and current evidence. Use Edit to change the posting time."}
          {blockers.length > 0 && <p>{blockers.join(", ")}</p>}
        </Alert>
      )}
      {isOwner && !booked && (
        <label className="review-confirm">
          <Input
            type="checkbox"
            checked={humanConfirm}
            onChange={(e) => setHumanConfirm(e.target.checked)}
          />
          <span>
            {locale === "de"
              ? "Ich habe den vollständigen Text geprüft: Alle öffentlichen Tatsachenbehauptungen sind durch die ausgewählten Belege gedeckt."
              : "I reviewed the complete text: all public factual claims are supported by the selected evidence."}
          </span>
        </label>
      )}
      <div className="form-actions">
        <Button asChild variant="outline">
          <a
            href={`/api${collectionPath(project.id, `content/${current.id}/export`)}`}
            download
          >
            {t("export")}
          </a>
        </Button>
        {canEdit && (
          <>
            {current.data.status === "reviewed" && (
              <Button variant="outline" onClick={() => setAdapting(true)}>
                Create social variant
              </Button>
            )}
            {!studio && (
              <Button variant="outline" onClick={() => setCreative(true)}>
                Creative
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => {
                if (recovery) setHumanConfirm(false);
                setEdit(true);
              }}
            >
              {t("edit")}
            </Button>
            <Button
              variant="outline"
              disabled={mutation.pending}
              onClick={() => mutation.run(() => run("review"))}
            >
              <ShieldCheck data-icon="inline-start" />
              {t("review")}
            </Button>
            {recovery && isOwner && (
              <Button
                disabled={
                  mutation.pending ||
                  booked ||
                  current.data.status !== "reviewed" ||
                  !(slot > Date.now())
                }
                onClick={() => {
                  const time = when(
                    current.data.scheduledAt,
                    locale,
                    project.timezone,
                  );
                  const title = value(current, "title");
                  if (
                    window.confirm(
                      locale === "de"
                        ? `„${title}“ für ${time} freigeben und einplanen?`
                        : `Approve and schedule “${title}” for ${time}?`,
                    )
                  )
                    void mutation.run(() =>
                      run("release-publication-recovery"),
                    );
                }}
              >
                {locale === "de"
                  ? "Erneut freigeben und einplanen"
                  : "Approve again and schedule"}
              </Button>
            )}
            {!recovery && isOwner && !booked && (
              <Button
                disabled={mutation.pending}
                onClick={() => mutation.run(() => run("approve"))}
              >
                {t("approve")}
              </Button>
            )}
            {!recovery && !booked && (
              <Button
                variant="outline"
                disabled={mutation.pending}
                onClick={() => mutation.run(() => run("publish"))}
              >
                {t("testPublish")}
              </Button>
            )}
          </>
        )}
      </div>
      {!closedDraftStatus(current.data) &&
        APPROVAL_STATUSES.includes(String(current.data.status)) && (
          <DraftDecisionSection
            content={current}
            canDecide={isOwner}
            handedOn={hasActiveHandoff(
              current.id,
              publications.data?.items ?? [],
              handoffs.data?.items ?? [],
            )}
            de={locale === "de"}
            onDone={() => {
              refresh();
              resource.refresh();
              onClose();
            }}
          />
        )}
    </Modal>
  );
}

/**
 * The owner's reject or discard of a draft in its detail view (the same
 * decisions as on the approvals page; nothing is deleted). Others see the
 * actions disabled with the reason, not missing buttons; so does everyone
 * while a live publication or Postiz draft holds the draft (the server
 * would refuse with DRAFT_HAS_PUBLICATION).
 */
export function DraftDecisionSection({
  content,
  canDecide,
  handedOn = false,
  de,
  onDone,
}: {
  content: Entity;
  canDecide: boolean;
  /** A publication or Postiz draft that is not canceled or failed holds it. */
  handedOn?: boolean;
  de: boolean;
  onDone: () => void;
}) {
  const { project } = useWorkspace();
  const [mode, setMode] = useState<"reject" | "discard" | null>(null);
  const [reason, setReason] = useState("");
  const mutation = useMutation(onDone);
  const decide = (decision: "reject" | "discard") =>
    mutation.run(() =>
      action(project.id, `${decision}-content`, {
        contentId: content.id,
        version: content.version,
        ...(decision === "reject" && reason.trim()
          ? { reason: reason.trim() }
          : {}),
      }),
    );
  return (
    <section
      className="draft-decision"
      aria-label={de ? "Entscheidung" : "Decision"}
    >
      {mutation.error && (
        <Alert kind="error">{decisionErrorText(mutation.error, de)}</Alert>
      )}
      {!canDecide && (
        <p className="panel-note" role="note">
          {de
            ? "Nur ein Owner kann diesen Entwurf ablehnen oder verwerfen."
            : "Only an owner can reject or discard this draft."}
        </p>
      )}
      {handedOn && (
        <p className="panel-note" role="note">
          {decisionErrorText("DRAFT_HAS_PUBLICATION", de)}
        </p>
      )}
      {mode === null && (
        <div className="form-actions approval-actions">
          <Button
            variant="outline"
            disabled={!canDecide || handedOn || mutation.pending}
            onClick={() => setMode("reject")}
          >
            {de ? "Ablehnen" : "Reject"}
          </Button>
          <Button
            variant="outline"
            disabled={!canDecide || handedOn || mutation.pending}
            onClick={() => setMode("discard")}
          >
            {de ? "Verwerfen" : "Discard"}
          </Button>
        </div>
      )}
      {mode === "reject" && (
        <div className="draft-decision-confirm">
          <p>
            {de
              ? "Der Entwurf wird nicht veröffentlicht und kann nicht erneut eingeplant werden."
              : "The draft will not be published and cannot be scheduled again."}
          </p>
          <label className="field-label" htmlFor="draft-reject-reason">
            {de ? "Grund (optional)" : "Reason (optional)"}
          </label>
          <Textarea
            id="draft-reject-reason"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="form-actions approval-actions">
            <Button variant="outline" onClick={() => setMode(null)}>
              {de ? "Abbrechen" : "Cancel"}
            </Button>
            <Button
              variant="destructive"
              disabled={mutation.pending}
              onClick={() => decide("reject")}
            >
              {de ? "Ablehnen" : "Reject"}
            </Button>
          </div>
        </div>
      )}
      {mode === "discard" && (
        <div className="draft-decision-confirm">
          <p>
            {de
              ? "Der Entwurf wird aus dem aktiven Ablauf entfernt und archiviert. Verlauf und Prüfprotokoll bleiben erhalten."
              : "The draft leaves the active workflow and is archived. History and audit records stay."}
          </p>
          <div className="form-actions approval-actions">
            <Button variant="outline" onClick={() => setMode(null)}>
              {de ? "Abbrechen" : "Cancel"}
            </Button>
            <Button
              disabled={mutation.pending}
              onClick={() => decide("discard")}
            >
              {de ? "Verwerfen" : "Discard"}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
/** Owner-confirmed handoff of a reviewed version to Postiz as a draft only. */
function PostizDraftSection({ content }: { content: Entity }) {
  const { project, locale, refresh } = useWorkspace();
  const connectors = useCollection("connectors");
  const drafts = useCollection("postiz_drafts");
  const [confirm, setConfirm] = useState(false),
    [withoutImage, setWithoutImage] = useState(false),
    [checked, setChecked] = useState(false);
  const mutation = useMutation(() => {
    refresh();
    drafts.refresh();
  });
  const resolve = (handoffId: string, resolution: "not_created" | "exists") =>
    mutation.run(() =>
      action(project.id, "postiz-draft-resolve", {
        handoffId,
        resolution,
        confirmCheckedInPostiz: true,
      }),
    );
  const postiz = connectors.data?.items.find(
    (c) => c.data.provider === "postiz",
  );
  const channel = (
    (postiz?.data.channels ?? []) as {
      id: string;
      name?: string;
      identifier?: string;
    }[]
  ).find((c) => c.id === content.data.channel);
  const history = (drafts.data?.items ?? []).filter(
    (d) => d.data.contentId === content.id,
  );
  const de = locale === "de";
  return (
    <section className="postiz-draft">
      <h3>{de ? "Als Entwurf an Postiz senden" : "Send to Postiz as draft"}</h3>
      <p className="panel-note">
        {de ? "Kanal: " : "Channel: "}
        <strong>
          {channel
            ? `${channel.name ?? channel.id} (${channel.identifier ?? "?"})`
            : String(content.data.channel)}
        </strong>
        {" · "}
        {de
          ? "Postiz erhält nur einen Entwurf. Nichts wird geplant oder veröffentlicht."
          : "Postiz receives a draft only. Nothing is scheduled or published."}
      </p>
      {history.map((d) => (
        <div key={d.id} className="panel-note">
          <Status value={d.data.status} /> v{String(d.data.contentVersion)}
          {d.data.remoteId ? ` · Postiz ${String(d.data.remoteId)}` : ""}
          {d.data.error ? ` · ${String(d.data.error)}` : ""}
          {d.data.failedStep ? ` · ${String(d.data.failedStep)}` : ""}
          {d.data.httpStatus ? ` · HTTP ${String(d.data.httpStatus)}` : ""}
          {d.data.providerMessage ? ` · ${String(d.data.providerMessage)}` : ""}
          {d.data.withoutImage
            ? de
              ? " · ohne Bild"
              : " · without image"
            : ""}
          {d.data.resolution ? ` · ${String(d.data.resolution)}` : ""}
          {d.data.status === "outcome_unknown" && (
            <div className="postiz-draft-resolve">
              <label className="review-confirm">
                <Input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) => setChecked(event.target.checked)}
                />
                <span>
                  {de ? "Ich habe in Postiz nachgesehen." : "I checked Postiz."}
                </span>
              </label>
              <Button
                variant="outline"
                disabled={mutation.pending || !checked}
                onClick={() => resolve(d.id, "not_created")}
              >
                {de ? "Kein Entwurf in Postiz" : "No draft in Postiz"}
              </Button>
              <Button
                variant="outline"
                disabled={mutation.pending || !checked}
                onClick={() => resolve(d.id, "exists")}
              >
                {de ? "Entwurf existiert in Postiz" : "Draft exists in Postiz"}
              </Button>
            </div>
          )}
        </div>
      ))}
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      <label className="review-confirm">
        <Input
          type="checkbox"
          checked={confirm}
          onChange={(event) => setConfirm(event.target.checked)}
        />
        <span>
          {de
            ? "Ich bestätige genau einen Entwurf in Postiz für diese Version, keine Veröffentlichung."
            : "I confirm exactly one Postiz draft for this version, no publication."}
        </span>
      </label>
      {Boolean(content.data.assetId) && (
        <label className="review-confirm">
          <Input
            type="checkbox"
            checked={withoutImage}
            onChange={(event) => setWithoutImage(event.target.checked)}
          />
          <span>{de ? "Ohne Bild senden" : "Send without image"}</span>
        </label>
      )}
      <Button
        variant="outline"
        disabled={mutation.pending || !confirm}
        onClick={async () => {
          const result = await mutation.run(() =>
            action(project.id, "postiz-draft-handoff", {
              contentId: content.id,
              version: content.version,
              confirmDraftOnly: true,
              ...(withoutImage ? { withoutImage: true } : {}),
            }),
          );
          if (result) setConfirm(false);
        }}
      >
        {de ? "Als Entwurf an Postiz senden" : "Send to Postiz as draft"}
      </Button>
    </section>
  );
}
// Posts a project pause stopped; the owner schedules them again in one step.
function PausedPublications() {
  const { locale, project, isOwner, refresh } = useWorkspace();
  const de = locale === "de";
  const publications = useCollection("publications"),
    content = useCollection("content");
  const mutation = useMutation(refresh);
  const [result, setResult] = useState<{
    resumed: number;
    blocked: { id: string; blockers: string[] }[];
  } | null>(null);
  const stopped = pausedPosts(publications.data?.items ?? []);
  if (!stopped.length && !result) return null;
  const title = (contentId: unknown) => {
    const row = (content.data?.items ?? []).find((c) => c.id === contentId);
    return row ? value(row, "title") : "";
  };
  const time = (id: string) =>
    when(
      stopped.find((p) => p.id === id)?.data.scheduledAt,
      locale,
      project.timezone,
    );
  return (
    <section className="panel approval-list">
      <div className="panel-head">
        <div>
          <h3>{de ? "Gestoppte Posts" : "Stopped posts"}</h3>
          <p>
            {project.paused
              ? de
                ? "Die Pause hat diese Posts gestoppt. Setze das Projekt unter Betrieb fort, um sie wieder einzuplanen."
                : "The pause stopped these posts. Resume the project under Operations to schedule them again."
              : de
                ? "Die Pause hat diese Posts gestoppt. Fortsetzen allein sendet nichts; plane sie hier wieder ein. Orbit prüft jeden Post vorher erneut."
                : "The pause stopped these posts. Resuming alone sends nothing; schedule them again here. Orbit checks every post again first."}
          </p>
        </div>
        {isOwner && !project.paused && stopped.length > 0 && (
          <Button
            disabled={mutation.pending}
            onClick={() =>
              mutation.run(async () =>
                setResult(
                  await action(project.id, "resume-paused-publications", {}),
                ),
              )
            }
          >
            {de
              ? `${stopped.length} wieder einplanen`
              : `Schedule ${stopped.length} again`}
          </Button>
        )}
      </div>
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      {result && (
        <Alert kind={result.blocked.length ? "warning" : "success"}>
          {de
            ? `${result.resumed} wieder eingeplant.`
            : `${result.resumed} scheduled again.`}
          {result.blocked.map((b) => (
            <span key={b.id}>
              {" "}
              {time(b.id)}: {b.blockers.join(", ")}
            </span>
          ))}
        </Alert>
      )}
      {stopped.map((p) => (
        <article key={p.id} className="approval-item">
          <p className="panel-note">
            {when(p.data.scheduledAt, locale, project.timezone)} ·{" "}
            {title(p.data.contentId)}
          </p>
        </article>
      ))}
    </section>
  );
}
function PublicationRecoveryList({
  publications,
  contents,
  onSelect,
}: {
  publications: Entity[];
  contents: Entity[];
  onSelect: (content: Entity) => void;
}) {
  const { project, locale, isOwner, refresh } = useWorkspace();
  const mutation = useMutation(refresh);
  if (!isOwner) return null;
  const de = locale === "de";
  const byId = new Map(contents.map((content) => [content.id, content]));
  const attempted = new Set<string>();
  const active = new Set(
    publications
      .filter(
        (p) =>
          !["blocked_dependency", "canceled", "failed"].includes(
            String(p.data.status),
          ),
      )
      .map((p) => String(p.data.contentId)),
  );
  const eligible = publications.filter((p) => {
    const d = p.data;
    const id = String(d.contentId);
    const content = byId.get(id);
    if (
      attempted.has(id) ||
      active.has(id) ||
      !content ||
      closedDraftStatus(content.data) ||
      !["blocked_dependency", "canceled"].includes(String(d.status)) ||
      ((d.remoteId || d.handoffCompletedAt) &&
        !(
          d.status === "canceled" &&
          d.publishingBackend === "social" &&
          d.remoteId
        )) ||
      d.reconciliationStatus === "required" ||
      d.recoveredContentId ||
      d.reason === "PROJECT_PAUSED"
    )
      return false;
    attempted.add(id);
    return true;
  });
  if (!eligible.length && !mutation.error) return null;
  return (
    <section className="panel approval-list">
      <h3>{de ? "Beiträge erneut prüfen" : "Review stopped posts again"}</h3>
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      {eligible.map((p) => {
        const content = byId.get(String(p.data.contentId))!;
        return (
          <article className="approval-item" id={`recovery-${p.id}`} key={p.id}>
            <p>
              {value(content, "title")} ·{" "}
              {when(p.data.scheduledAt, locale, project.timezone)}
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={mutation.pending}
              onClick={() =>
                void mutation.run(async () => {
                  const saved = await action<Entity>(
                    project.id,
                    "prepare-publication-recovery",
                    {
                      publicationId: p.id,
                      version: p.version,
                    },
                  );
                  if (saved) onSelect(saved);
                  return saved;
                })
              }
            >
              {de ? "Zur erneuten Prüfung öffnen" : "Open for fresh review"}
            </Button>
          </article>
        );
      })}
    </section>
  );
}

/** History rows the approvals page shows, newest first. */
const HISTORY_LIMIT = 50;
function ExceptionRowWords({ exception }: { exception: Entity }) {
  return (
    <ExceptionWords
      code={value(exception, "code", "")}
      storedTitle={value(exception, "title", "")}
      storedMessage={
        value(exception, "message", "") || value(exception, "reason", "")
      }
    />
  );
}
/**
 * The approvals page in lanes (WP3, 2026-11-10), derived at read time from
 * content, publications and Postiz drafts (approvalLanes): open actions
 * (drafts to release, one button per channel; content to review;
 * exceptions; stopped posts), reviewed but not scheduled, released and
 * scheduled (who released it, Stop while it can still be stopped, the
 * Social post), and the history. Nothing on this page writes a released
 * row; the badge counts the open actions only.
 */
export function ApprovalInbox() {
  const { t, locale, project, identity, isOwner, canEdit, refresh } =
    useWorkspace();
  const de = locale === "de";
  const words = marketingText(locale).approvals;
  const shell = useContext(ShellContext);
  const focus = useSearchParams()?.get("publication") ?? null;
  const content = useCollection("content"),
    exceptions = useCollection("exceptions"),
    publications = useCollection("publications"),
    postizDrafts = useCollection("postiz_drafts"),
    missions = useCollection("missions");
  const channels = useChannelDirectory();
  const agent = useAssignmentApprovals();
  const studio = shell?.features?.creativeStudio === true;
  const resolve = useMutation(refresh);
  const [selected, setSelected] = useState<Entity | null>(null);
  const items = approvalLanes(
    content.data?.items ?? [],
    publications.data?.items ?? [],
    postizDrafts.data?.items ?? [],
    {
      // The server's slot: the mission's planned slot, then the drafts list.
      slots: approvalSlots(
        content.data?.items ?? [],
        missions.data?.items ?? [],
        agent.drafts,
      ),
    },
  );
  // Assignment drafts have their own release list; their rows are not repeated.
  const drafted = new Set(agent.drafts.map((d) => d.id));
  const pending = agent.drafts.filter(
    (d) => (d.state ?? "pending") === "pending",
  );
  const expired = agent.drafts.filter((d) => d.state === "expired");
  const lane = (name: string) =>
    items.filter((i) => i.lane === name && !drafted.has(i.content.id));
  const open = lane("open");
  const reviewed = lane("reviewed");
  const released = items.filter((i) => i.lane === "released");
  // The upcoming post behind a released version (its Stop and veto note).
  const upcomingOf = (item: LaneItem) =>
    agent.posts.find((post) =>
      [...item.publications, ...item.postizDrafts].some(
        (h) => h.id === post.id,
      ),
    ) ?? null;
  const shown = new Set(
    released.flatMap((i) =>
      [...i.publications, ...i.postizDrafts].map((h) => h.id),
    ),
  );
  // Upcoming posts whose content is not listed keep their own list.
  const unlisted = agent.posts.filter((post) => !shown.has(post.id));
  const cleanup = lane("cleanup");
  const historyAll = items
    .filter((i) => i.lane === "history")
    .sort((a, b) =>
      String(b.content.updatedAt).localeCompare(String(a.content.updatedAt)),
    );
  const history = historyAll.slice(0, HISTORY_LIMIT);
  const exceptionRows = openExceptions(exceptions.data?.items ?? []);
  const paused = pausedPosts(publications.data?.items ?? []);
  const groups = (list: { content: Entity }[]) => groupByBase(list).length;
  const openCount =
    draftGroups(pending).length +
    groups(open) +
    exceptionRows.length +
    paused.length;
  const releasedCount = groups(released) + unlisted.length;
  const focusLane = focus
    ? items.find((i) => i.publications.some((p) => p.id === focus))?.lane
    : undefined;
  useEffect(() => {
    if (focus && focusLane)
      (
        document.getElementById(`recovery-${focus}`) ??
        document.getElementById(`publication-${focus}`)
      )?.scrollIntoView({ block: "center" });
  }, [focus, focusLane]);
  const socialOpen = Boolean(
    shell?.modules.some(
      (m) => m.id === "social" && m.enabled && m.access !== "none",
    ),
  );
  const socialLink = (item: LaneItem) => {
    const postId = liveHandoff(item).publication?.data.socialPostId;
    return socialOpen && shell && typeof postId === "string"
      ? {
          href: `${shell.hrefOf("social.posts")}?post=${encodeURIComponent(postId)}`,
          label: words.openInSocial,
        }
      : null;
  };
  const note = (item: LaneItem) =>
    releaseNote(item, {
      userId: identity.user.id,
      locale,
      timezone: project.timezone,
    });
  const channelText = (item: { channel: string; channelName: string | null }) =>
    item.channelName ?? channelInfo(item.channel, channels, locale).label;
  const channelName = (item: {
    channel: string;
    channelName: string | null;
  }) =>
    channels.has(item.channel) ? (
      <ChannelLabel info={channelInfo(item.channel, channels, locale)} />
    ) : (
      channelText(item)
    );
  const draftList = {
    projectId: project.id,
    thumbnails: studio,
    de,
    timezone: project.timezone,
    canRelease: isOwner,
    pending: agent.mutation.pending || agent.releaseMutation?.pending,
    releaseError: agent.releaseMutation?.error,
    clearReleaseError: agent.releaseMutation?.clear,
    channelText,
    channelName,
    onRelease: agent.release,
    onReject: (item: AwaitingOwnerDraft, reason: string) =>
      agent.decide(item, "reject", reason ? { reason } : {}),
    onDiscard: (item: AwaitingOwnerDraft) => agent.decide(item, "discard"),
    onArchive: (item: { id: string; version: number }) =>
      agent.decide(item, "archive"),
    onEdit: (items: AwaitingOwnerDraft[], body: string) =>
      agent.edit(items, body),
  };
  const list = (
    lanes: LaneItem[],
    extra: Partial<Parameters<typeof ContentLaneList>[0]> = {},
  ) => (
    <ContentLaneList
      items={lanes}
      channels={channels}
      locale={locale}
      timezone={project.timezone}
      onSelect={setSelected}
      {...extra}
    />
  );
  // Keep cleanup confirmation and undo mounted while this project's list reloads.
  const loading =
    content.loading &&
    !content.data &&
    !content.path?.startsWith(collectionPath(project.id, "content?"));
  return (
    <>
      <PageHead
        title={t("approvals")}
        description={
          de
            ? "Die Entscheidungen, die deine Aufmerksamkeit brauchen."
            : "The decisions that need your attention."
        }
      />
      <p className="panel-note">
        {de
          ? "Freigabeanfragen anderer Bereiche (z. B. Social, Support) findest du unter "
          : "Approval requests of other areas (e.g. Social, Support) are under "}
        <AppLink href="/decisions">
          {de ? "App-Freigaben" : "App approvals"}
        </AppLink>
        .
      </p>
      <ResourceError
        error={
          content.error ||
          exceptions.error ||
          publications.error ||
          postizDrafts.error
        }
        retry={() => {
          content.refresh();
          exceptions.refresh();
          publications.refresh();
          postizDrafts.refresh();
        }}
      />
      {agent.error && <Alert kind="error">{agent.error.message}</Alert>}
      {agent.mutation.error && (
        <Alert kind="error">
          {decisionErrorText(agent.mutation.error, de)}
        </Alert>
      )}
      {focus && !loading && !focusLane && <Alert>{words.focusMissing}</Alert>}
      {loading ? (
        <Loading />
      ) : (
        <div className="approval-lanes">
          <Lane
            id="approvals-open"
            title={words.open}
            count={openCount}
            intro={words.openIntro}
          >
            {resolve.error && <Alert kind="error">{resolve.error}</Alert>}
            {exceptionRows.map((e) => (
              <Alert key={e.id} kind="warning">
                <ExceptionRowWords exception={e} />
                <p className="approval-exception-meta">
                  <small>
                    {de ? "Zuletzt" : "Last seen"}{" "}
                    {when(e.data.lastSeenAt, locale, project.timezone)} ·{" "}
                    {Number(e.data.count ?? 1)}×
                  </small>
                </p>
                {isOwner && (
                  <div className="form-actions">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={resolve.pending}
                      onClick={() =>
                        resolve.run(() =>
                          action(project.id, "resolve-exception", {
                            exceptionId: e.id,
                          }),
                        )
                      }
                    >
                      {de ? "Erledigt" : "Resolved"}
                    </Button>
                  </div>
                )}
              </Alert>
            ))}
            <PausedPublications />
            <PublicationRecoveryList
              publications={publications.data?.items ?? []}
              contents={content.data?.items ?? []}
              onSelect={setSelected}
            />
            <AwaitingOwnerDraftList items={pending} {...draftList} />
            {open.length > 0 && (
              <section className="panel approval-list">
                <div className="panel-head">
                  <div>
                    <h3>{words.openContent}</h3>
                    <p>{words.openContentIntro}</p>
                  </div>
                </div>
                {list(open)}
              </section>
            )}
            {openCount === 0 && (
              <Empty
                icon={CircleCheck}
                title={words.openEmpty}
                description={t("approvalHint")}
              />
            )}
          </Lane>
          {(isOwner || expired.length > 0 || cleanup.length > 0) && (
            <section
              className="panel approval-list"
              aria-labelledby="approvals-cleanup-title"
            >
              <div className="panel-head">
                <div>
                  <h2 id="approvals-cleanup-title">{words.cleanup}</h2>
                </div>
              </div>
              <DraftCleanup key={project.id} />
              {!isOwner && <p className="panel-note">{words.cleanupHint}</p>}
              <AwaitingOwnerDraftList
                items={expired}
                {...draftList}
                heading={{ title: words.expired, text: words.expiredIntro }}
              />
              {cleanup.length > 0 && list(cleanup)}
            </section>
          )}
          <Lane
            id="approvals-reviewed"
            title={words.reviewed}
            count={groups(reviewed)}
            intro={words.reviewedIntro}
            collapsible
            open={focusLane === "reviewed"}
          >
            {list(reviewed)}
          </Lane>
          <Lane
            id="approvals-released"
            title={words.released}
            count={releasedCount}
            intro={words.releasedIntro}
          >
            {focus && focusLane === "released" && (
              <Alert>{words.focused}</Alert>
            )}
            {unlisted.length > 0 && (
              <UpcomingPostList
                items={unlisted}
                de={de}
                timezone={project.timezone}
                canStop={canEdit}
                pending={agent.mutation.pending}
                handedOver={agent.handedOver}
                onStop={agent.stop}
              />
            )}
            {released.length > 0 &&
              list(released, {
                note,
                link: socialLink,
                focus,
                controls: (item, channel) => {
                  // A Postiz draft hand-off has no Stop; its note says enough.
                  const upcoming = upcomingOf(item);
                  const advisory = item.publications.some(
                    (p) =>
                      p.data.status === "intent_created" &&
                      p.data.reviewAdvised,
                  );
                  const controls =
                    upcoming && upcoming.delivery !== "postiz_draft" ? (
                      <UpcomingPostControls
                        item={upcoming}
                        stopLabel={`Stop – ${channel}`}
                        de={de}
                        timezone={project.timezone}
                        canStop={canEdit}
                        pending={agent.mutation.pending}
                        handedOver={agent.handedOver}
                        onStop={agent.stop}
                        compact
                      />
                    ) : null;
                  return advisory ? (
                    <>
                      <p className="panel-note">
                        {de
                          ? "Prüfhinweis: Belege oder Marketingprofil wurden aktualisiert. Der Beitrag bleibt eingeplant."
                          : "Review suggested: evidence or the marketing profile changed. The post stays scheduled."}
                      </p>
                      {controls}
                    </>
                  ) : (
                    controls
                  );
                },
              })}
            {releasedCount === 0 && (
              <p className="panel-note">{words.releasedEmpty}</p>
            )}
          </Lane>
          <Lane
            id="approvals-history"
            title={words.history}
            count={groups(historyAll)}
            intro={words.historyIntro}
            collapsible
            open={focusLane === "history"}
          >
            {history.length > 0 && list(history, { focus })}
            {historyAll.length > HISTORY_LIMIT && (
              <p className="panel-note">{words.historyNewest(HISTORY_LIMIT)}</p>
            )}
            {(agent.history.length > 0 || agent.showArchived) && (
              <AwaitingOwnerDraftList
                items={[]}
                history={agent.history}
                showArchived={agent.showArchived}
                onShowArchived={agent.setShowArchived}
                {...draftList}
                heading={{ title: words.decisions, text: words.decisionsIntro }}
                historyAs="list"
              />
            )}
          </Lane>
        </div>
      )}
      {selected && (
        <ContentDetail entity={selected} onClose={() => setSelected(null)} />
      )}
    </>
  );
}
/**
 * The editorial plan (route key `calendar`, WP5 2026-11-10): content items
 * planned by month and the owner's blocked periods. It publishes nothing;
 * with the Social module on, it links to the Social calendar (by route key,
 * no import of that module).
 */
export function CalendarView() {
  const { t, locale, project } = useWorkspace();
  const words = marketingText(locale).calendar;
  const shell = useContext(ShellContext);
  const socialCalendar = shell?.modules.some(
    (m) => m.id === "social" && m.enabled && m.access !== "none",
  )
    ? shell.hrefOf("social.calendar")
    : null;
  const resource = useCollection("content");
  const blocks = useCollection("calendar_blocks");
  const handoffs = useCollection("postiz_drafts");
  const connectors = useCollection("connectors");
  const [selected, setSelected] = useState<Entity | null>(null),
    [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const inPostiz = new Map(
    (handoffs.data?.items || [])
      .filter((h) => h.data.status === "accepted")
      .map((h) => [String(h.data.contentId), h]),
  );
  const channelNames = new Map(
    (connectors.data?.items || []).flatMap((c) =>
      (Array.isArray(c.data.channels) ? c.data.channels : []).map(
        (ch: Record<string, unknown>) =>
          [
            String(ch.id),
            `${String(ch.name)} · ${String(ch.identifier)}`,
          ] as const,
      ),
    ),
  );
  // A post's planned slot, or the date it was handed to Postiz with.
  const plannedAt = (e: Entity) =>
    typeof e.data.scheduledAt === "string"
      ? e.data.scheduledAt
      : typeof inPostiz.get(e.id)?.data.remoteDate === "string"
        ? String(inPostiz.get(e.id)!.data.remoteDate)
        : null;
  const items = (resource.data?.items || []).filter((e) => {
    const at = plannedAt(e);
    return (
      at !== null &&
      new Intl.DateTimeFormat("en-CA", {
        year: "numeric",
        month: "2-digit",
        timeZone: project.timezone,
      })
        .format(new Date(at))
        .startsWith(month)
    );
  });
  return (
    <>
      <PageHead
        title={words.title}
        description={words.description(project.timezone)}
      >
        <Input
          aria-label={words.month}
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        />
      </PageHead>
      <Alert>
        <p>{words.scheduleHint}</p>
        {socialCalendar && (
          <p>
            <AppLink className="text-link" href={socialCalendar}>
              {words.socialLink}
            </AppLink>
          </p>
        )}
      </Alert>
      <ResourceError
        error={resource.error || blocks.error}
        retry={() => {
          resource.refresh();
          blocks.refresh();
        }}
      />
      <CalendarBlocks items={blocks.data?.items || []} />
      {resource.loading ? (
        <Loading />
      ) : (
        <section className="panel calendar-list" aria-label={words.items}>
          {items.length ? (
            items
              .sort((a, b) =>
                String(plannedAt(a)).localeCompare(String(plannedAt(b))),
              )
              .map((e) => (
                <button
                  key={e.id}
                  className="calendar-entry"
                  onClick={() => setSelected(e)}
                >
                  <span className="calendar-date">
                    {new Intl.DateTimeFormat(locale, {
                      day: "numeric",
                      month: "short",
                      timeZone: project.timezone,
                    }).format(new Date(String(plannedAt(e))))}
                  </span>
                  <div>
                    <strong>{value(e, "title")}</strong>
                    <p>
                      {when(plannedAt(e), locale, project.timezone)} ·{" "}
                      {channelNames.get(String(e.data.channel)) ??
                        value(e, "channel")}
                    </p>
                  </div>
                  {inPostiz.has(e.id) && <Badge tone="blue">In Postiz</Badge>}
                  {(blocks.data?.items || []).some((block) =>
                    calendarBlockConflicts(block, e),
                  ) ? (
                    <Badge tone="danger">{words.conflict}</Badge>
                  ) : (
                    <Status value={e.data.status} />
                  )}
                  <ArrowRight />
                </button>
              ))
          ) : (
            <Empty
              icon={CalendarDays}
              title={words.emptyTitle}
              description={words.emptyText}
            >
              <Button asChild variant="outline">
                <AppLink href="/content">{t("content")}</AppLink>
              </Button>
            </Empty>
          )}
        </section>
      )}
      {selected && (
        <ContentDetail entity={selected} onClose={() => setSelected(null)} />
      )}
    </>
  );
}
