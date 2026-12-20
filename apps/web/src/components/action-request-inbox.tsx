"use client";
import Image from "next/image";
import { Component, useContext, useState, type ReactNode } from "react";
import { z } from "zod";
import { collectionPath, useResource } from "@/lib/api";
import { Alert, Badge, Button } from "./ui/primitives";
import { useWorkspace } from "./workspace-context";
import { useDecideActionRequest } from "@/platform/assistant/decide";
import { ShellContext } from "@/platform/shell/shell-context";
import {
  ApprovalContext,
  ApprovalDiagnostics,
  approvalTitle,
  keywordAdoptionReviewUnavailable,
  keywordAdoptionUnavailableText,
  OperationFields,
  type Presentation,
} from "@/platform/shell/approval-presentation";

/**
 * Keeps one request whose module renderer fails from taking the whole
 * page down: that request shows a notice without decision buttons, the
 * others stay usable.
 */
export class RequestBoundary extends Component<
  { de: boolean; actionType: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <article className="action-request" role="alert">
        <strong>{this.props.actionType}</strong>
        <p className="panel-note">
          {this.props.de
            ? "Diese Anfrage kann hier nicht angezeigt werden. Sie bleibt offen; lade die Seite neu oder melde den Fehler."
            : "This request cannot be shown here. It stays open; reload the page or report the problem."}
        </p>
      </article>
    );
  }
}

const platforms: Record<string, string> = {
  x: "X",
  telegram: "Telegram",
  linkedin: "LinkedIn",
  instagram: "Instagram",
  facebook: "Facebook",
};
// The channel as the owner knows it; the ID only when it is no longer assigned.
export function channelLabel(summary: {
  channel?: string;
  channelName?: string | null;
  channelPlatform?: string | null;
}) {
  if (!summary.channelName) return summary.channel ?? "";
  const platform = summary.channelPlatform
    ? (platforms[summary.channelPlatform] ?? summary.channelPlatform)
    : null;
  return platform
    ? `${summary.channelName} (${platform})`
    : summary.channelName;
}

type Requester = { kind: string; userId: string; clientId?: string };

/** The host of an MCP client's id (a URL), else the id as written; null for other requesters. */
export function mcpClientHost(requestedBy: Requester) {
  if (requestedBy.kind !== "mcp" || !requestedBy.clientId) return null;
  try {
    return new URL(requestedBy.clientId).hostname || requestedBy.clientId;
  } catch {
    return requestedBy.clientId;
  }
}

/** Where an MCP proposal came from, as plain text, so the owner knows before deciding. */
export function RequestedViaMcp({
  requestedBy,
  de,
}: {
  requestedBy: Requester;
  de: boolean;
}) {
  const host = mcpClientHost(requestedBy);
  if (!host) return null;
  return (
    <p className="chat-package-note">
      {de ? "über MCP-Client" : "via MCP client"} {host}
    </p>
  );
}

type ActionRequestItem = {
  id: string;
  version: number;
  actionType: string;
  riskClass?: string;
  packageHash: string;
  costCeilingMicros: number;
  expiresAt: string;
  requestedBy: Requester;
  /** Module, effect and mandate eligibility (Approval UX v2); absent from older APIs. */
  presentation?: Presentation;
  requiresReason?: boolean;
  authorizationOnly?: boolean;
  summary: {
    task?: { description: string; mode: string; modules: string[] };
    operation?: Record<string, unknown>;
    prompt?: string;
    model?: string;
    maxCostMicros?: number;
    size?: string;
    quality?: string;
    channel?: string;
    channelName?: string | null;
    channelPlatform?: string | null;
    scheduledAt?: string;
    body?: string;
    executionMode?: "test" | "live";
    assetId?: string | null;
    packageGoal?: string | null;
    // `assignment.confirm`: the exact assignment the owner confirms.
    assignment?: Record<string, any>;
  };
};

/**
 * The text of a failed decision: a short sentence for codes an owner can act
 * on, otherwise the error's own message (the code in words).
 */
export function decisionErrorText(cause: unknown, de: boolean) {
  const code =
    typeof cause === "object" && cause !== null && "code" in cause
      ? (cause as { code: unknown }).code
      : undefined;
  if (code === "MCP_GRANT_ENDED")
    return de
      ? "Die App, die das vorgeschlagen hat, darf nicht mehr vorschlagen (Verbindung getrennt, Vorschläge gestoppt oder Zugriff geändert). Du kannst den Vorschlag nur noch ablehnen."
      : "The app that proposed this may no longer propose (it was disconnected, its proposals were stopped or its access changed). You can only reject it now.";
  if (code === "SEO_APPROVAL_SOURCE_CHANGED" || code === "SEO_KEYWORD_ESTIMATE_CHANGED")
    return de
      ? "Die SEO-Datenquelle oder die Kostenschätzung hat sich geändert. Erstelle eine neue Anfrage."
      : "The SEO data source or cost estimate changed. Create a new request.";
  if (code === "SEO_KEYWORD_RESEARCH_SELECTION_STALE")
    return keywordAdoptionUnavailableText(de);
  if (
    code === "SALES_DRAFT_PROPOSAL_CHANGED" ||
    code === "DELIVERY_PREVIEW_CHANGED"
  )
    return de
      ? "Die Vorschau ist veraltet. Lass zuerst einen neuen Verkaufsvorschlag erstellen."
      : "The preview is out of date. Request a new Sales proposal before approving.";
  if (code === "STOCK_HOLD_PREVIEW_CHANGED")
    return de
      ? "Die Bestandsvorschau ist veraltet. Lass zuerst einen neuen Sperrvorschlag erstellen."
      : "The stock preview is out of date. Request a new stock block before approving.";
  if (code === "ACTION_DECISION_REASON_REQUIRED")
    return de
      ? "Gib einen Entscheidungsgrund ein."
      : "Enter a decision reason.";
  return cause instanceof Error
    ? cause.message
    : de
      ? "Entscheidung fehlgeschlagen"
      : "Decision failed";
}

/**
 * Open action requests the member may decide: an owner's (for example an
 * editor's package image) and those editors decide (project management).
 */
export function ActionRequestInbox({
  showEmpty = false,
  selectedRequestId,
}: { showEmpty?: boolean; selectedRequestId?: string | null } = {}) {
  const { locale, project, canEdit, isOwner } = useWorkspace();
  const de = locale === "de";
  const selected = z.uuid().safeParse(selectedRequestId).data;
  const path =
    collectionPath(project.id, "action-requests") +
    (selected ? `?${new URLSearchParams({ request: selected })}` : "");
  const requests = useResource<{ items: ActionRequestItem[] }>(
    canEdit ? path : null,
  );
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const decideRequest = useDecideActionRequest();
  // Views modules contribute for their action types (WP2.3).
  const renderers = useContext(ShellContext)?.actionRequests ?? {};
  async function decide(
    item: ActionRequestItem,
    decision: "approve" | "reject",
    imageRightsConsent?: boolean,
    reason?: string,
  ) {
    setPending(item.id);
    setError("");
    try {
      await decideRequest(item, decision, imageRightsConsent, reason);
      requests.refresh();
    } catch (cause) {
      setError(decisionErrorText(cause, de));
    } finally {
      setPending("");
    }
  }
  const items = requests.path === path ? (requests.data?.items ?? []) : [];
  if (!canEdit)
    return showEmpty ? (
      <Alert kind="info">
        {de
          ? "Freigaben können nur Inhaber und Bearbeiter bearbeiten."
          : "Only owners and editors can manage approvals."}
      </Alert>
    ) : null;
  if (showEmpty && requests.errorPath === path && requests.error)
    return (
      <Alert kind="error">
        {requests.error.message}
        <Button onClick={requests.refresh}>
          {de ? "Erneut laden" : "Reload"}
        </Button>
      </Alert>
    );
  if (showEmpty && (requests.path !== path || requests.loading))
    return (
      <p role="status">
        {de ? "Freigaben werden geladen…" : "Loading approvals…"}
      </p>
    );
  if (!items.length)
    return showEmpty ? (
      <p className="panel-note">
        {selected
          ? de
            ? "Diese Freigabe steht nicht mehr zur Entscheidung."
            : "This approval is no longer available for a decision."
          : de
            ? "Keine offenen App- oder Ticketfreigaben."
            : "No pending app or ticket approvals."}
      </p>
    ) : null;
  return (
    <section
      className="panel action-request-inbox"
      aria-label={de ? "Offene Freigaben" : "Open decisions"}
    >
      <h2>{de ? "Offene Freigaben" : "Open decisions"}</h2>
      {error && <Alert kind="error">{error}</Alert>}
      {items.map((item) => {
        const view = renderers[item.actionType];
        return view?.accepts(item) ? (
          <div key={item.id} className="action-request-frame">
            <ApprovalContext item={item} de={de} isOwner={isOwner} />
            <RequestedViaMcp requestedBy={item.requestedBy} de={de} />
            <RequestBoundary de={de} actionType={item.actionType}>
              <view.component
                item={item}
                de={de}
                pending={Boolean(pending)}
                decide={(decision, consent, reason) =>
                  void decide(item, decision, consent, reason)
                }
              />
            </RequestBoundary>
            <ApprovalDiagnostics item={item} de={de} />
          </div>
        ) : (
          <article key={item.id} className="action-request">
            <div className="chat-proposal-head">
              <strong>
                {approvalTitle(item.actionType, de, item.summary.operation)}
              </strong>
              {item.actionType === "content.schedule" && (
                <Badge
                  tone={
                    item.summary.executionMode === "live" ? "danger" : "warning"
                  }
                >
                  {item.summary.executionMode === "live"
                    ? de
                      ? "Öffentlicher Beitrag"
                      : "Public post"
                    : de
                      ? "Testmodus"
                      : "Test mode"}
                </Badge>
              )}
            </div>
            <ApprovalContext
              item={item}
              de={de}
              isOwner={isOwner}
              operation={item.summary.operation}
            />
            <RequestedViaMcp requestedBy={item.requestedBy} de={de} />
            {item.summary.task && (
              <div>
                <p>{item.summary.task.description}</p>
                <p>
                  {item.summary.task.modules.join(", ")} ·{" "}
                  {item.summary.task.mode}
                </p>
              </div>
            )}
            {item.summary.operation && (
              <>
                <h4>{de ? "Genaue Änderung" : "Exact change"}</h4>
                <OperationFields
                  operation={item.summary.operation}
                  actionType={item.actionType}
                  projectId={project.id}
                  de={de}
                />
              </>
            )}
            {item.summary.packageGoal && (
              <p>
                {de ? "Paket" : "Package"}: {item.summary.packageGoal}
              </p>
            )}
            {item.summary.scheduledAt && (
              <p>
                {channelLabel(item.summary)} ·{" "}
                <time dateTime={item.summary.scheduledAt}>
                  {new Date(item.summary.scheduledAt).toLocaleString(
                    de ? "de-DE" : "en-GB",
                  )}
                </time>
              </p>
            )}
            {item.summary.body && (
              <>
                <blockquote className="chat-package-draft">
                  {item.summary.body}
                </blockquote>
                {item.summary.assetId && (
                  <Image
                    unoptimized
                    src={`/api/projects/${project.id}/assets/${item.summary.assetId}/content`}
                    width={160}
                    height={160}
                    alt={de ? "Bild des Beitrags" : "Post image"}
                  />
                )}
                <p className="chat-package-note">
                  {de
                    ? "Mit der Freigabe bestätigst du genau diesen Text und Termin. Alle Prüfungen laufen direkt vor der Übergabe erneut."
                    : "Approving confirms exactly this text and slot. All checks run again right before the handoff."}
                </p>
              </>
            )}
            {item.summary.prompt && (
              <blockquote className="chat-package-draft">
                {item.summary.prompt}
              </blockquote>
            )}
            {(item.summary.model || item.summary.size || item.summary.quality) && (
              <p className="chat-package-note">
                {[item.summary.model, item.summary.size, item.summary.quality]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
            <ApprovalDiagnostics
              item={item}
              de={de}
              operation={item.summary.operation}
            />
            {item.requiresReason ? (
              <Alert kind="info">
                {de
                  ? "Für diese Entscheidung muss die zugehörige Fachansicht verfügbar sein."
                  : "The owning module's review is required for this decision."}
              </Alert>
            ) : (
              <div className="chat-links">
                <Button
                  onClick={() => decide(item, "approve")}
                  disabled={
                    Boolean(pending) ||
                    keywordAdoptionReviewUnavailable(
                      item.actionType,
                      item.summary.operation,
                    )
                  }
                >
                  {de ? "Freigeben" : "Approve"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => decide(item, "reject")}
                  disabled={Boolean(pending)}
                >
                  {de ? "Ablehnen" : "Reject"}
                </Button>
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
