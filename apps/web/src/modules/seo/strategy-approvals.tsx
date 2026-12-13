"use client";

import { Button } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import type { ActionRequestRenderer } from "@/platform/assistant/extensions";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { siteStrategyPath } from "./strategy-api";
import { contentText, type CmsTargets } from "./strategy-content-data";
import { strategyText } from "./strategy-labels";
import { StrategyDefinitionList } from "./strategy-ui";

type HandoffReview = {
  briefId: string;
  websiteId?: string;
  topic: string;
  locale: string;
  input?: HandoffTarget;
  target?: HandoffTarget;
  seoTitle?: string;
  metaDescription?: string;
};
type HandoffTarget = {
  mode: "draft" | "revision" | "metadata";
  siteId: string;
  version: number;
  agentId?: string;
  entryId?: string;
  translationOf?: string;
  scheduledAt?: string;
};

function cmsReview(item: Record<string, unknown>) {
  const summary = item.summary as
    (HandoffReview & { operation?: HandoffReview }) | undefined;
  const review = summary?.operation ?? summary;
  const target = review?.input ?? review?.target;
  if (
    !review ||
    !target ||
    typeof review.topic !== "string" ||
    !["draft", "revision", "metadata"].includes(target.mode) ||
    typeof target.version !== "number" ||
    typeof target.siteId !== "string"
  )
    return null;
  return { review, target };
}

type ApprovalButtons = Pick<
  React.ComponentProps<ActionRequestRenderer["component"]>,
  "decide" | "pending" | "de"
>;
function Buttons({ decide, pending, de }: ApprovalButtons) {
  return (
    <div className="form-actions">
      <Button disabled={pending} onClick={() => decide("approve")}>
        {de ? "Freigeben" : "Approve"}
      </Button>
      <Button
        variant="outline"
        disabled={pending}
        onClick={() => decide("reject")}
      >
        {de ? "Ablehnen" : "Reject"}
      </Button>
    </div>
  );
}

const cmsRenderer: ActionRequestRenderer = {
  accepts: (item) => Boolean(cmsReview(item)),
  component: function CmsHandoffApproval({ item, de, pending, decide }) {
    const { project, locale } = useWorkspace();
    const { hrefOf } = useShell();
    const c = contentText(locale);
    const review = cmsReview(item);
    const websiteId = review?.review.websiteId;
    const path = websiteId
      ? siteStrategyPath(project.id, websiteId, "/content/cms/targets")
      : null;
    const preview = useResource<CmsTargets>(path);
    if (!review) return null;
    const { review: data, target } = review;
    const targets =
      preview.path === path && !preview.error ? preview.data : null;
    const site = targets?.sites.find(({ id }) => id === target.siteId);
    const entryTitle = (id: string) =>
      site?.entries.find((entry) => entry.id === id)?.title || id;
    return (
      <article className="action-request">
        <h3>
          {c("handoff")} · {data.topic}
        </h3>
        <StrategyDefinitionList
          entries={[
            [c("version"), target.version],
            [c("locale"), data.locale],
            [
              c("mode"),
              c(target.mode === "revision" ? "reviseDraft" : target.mode),
            ],
            [c("site"), site?.name || target.siteId],
            [c("entry"), target.entryId ? entryTitle(target.entryId) : null],
            ...(target.translationOf
              ? [
                  [c("translationOf"), entryTitle(target.translationOf)] as [
                    string,
                    string,
                  ],
                ]
              : []),
            [
              c("agent"),
              targets?.agents.find(({ id }) => id === target.agentId)?.name ??
                target.agentId,
            ],
            [
              c("scheduledAt"),
              target.scheduledAt &&
                new Date(target.scheduledAt).toLocaleString(locale),
            ],
            [c("seoTitle"), data.seoTitle],
            [c("metaDescription"), data.metaDescription],
          ]}
        />
        {websiteId && data.briefId && (
          <AppLink
            href={`${hrefOf("seo-content-strategy")}?${new URLSearchParams({ website: websiteId, brief: data.briefId })}`}
          >
            {c("open")}
          </AppLink>
        )}
        <p className="panel-note">
          {de
            ? "Für die Veröffentlichung gilt die separate CMS-Freigabe."
            : "Publication requires its own CMS approval."}
        </p>
        <Buttons decide={decide} pending={pending} de={de} />
      </article>
    );
  },
};

const measureTaskRenderer: ActionRequestRenderer = {
  accepts: (item) => typeof item.summary?.measureId === "string",
  component: function MeasureTaskApproval({ item, de, pending, decide }) {
    const { hrefOf } = useShell();
    const t = strategyText(de ? "de" : "en");
    const { measureId, operation } = item.summary as {
      measureId: string;
      operation?: { websiteId?: string; title?: string; description?: string };
    };
    return (
      <article className="action-request">
        <h3>{de ? "Aufgabe für SEO-Maßnahme" : "Task for SEO measure"}</h3>
        <p>{operation?.title ?? measureId}</p>
        {operation?.description && <p>{operation.description}</p>}
        {operation?.websiteId && (
          <AppLink
            href={`${hrefOf("seo-measures")}?${new URLSearchParams({ website: operation.websiteId, measure: measureId })}`}
          >
            {t("recordMeasure")}
          </AppLink>
        )}
        <Buttons decide={decide} pending={pending} de={de} />
      </article>
    );
  },
};

export const seoStrategyActionRequests = {
  "seo.content.cms_handoff": cmsRenderer,
  "seo.mcp.seo_content_cms_handoff_propose": cmsRenderer,
  "seo.mcp.seo_strategy_task_propose": measureTaskRenderer,
};
