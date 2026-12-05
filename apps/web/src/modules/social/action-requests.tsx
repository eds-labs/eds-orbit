"use client";
import { useEffect, useRef, type ComponentProps } from "react";
import type { ActionRequestRenderer } from "@/platform/assistant/extensions";
import { Badge, Button } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { AppLink } from "@/platform/ui/app-link";
import { socialPath, type MediaRef, type PostView, type SocialPlatform } from "./api";
import { channelCopy } from "./channel-text";
import { issueMessage, socialText } from "./labels";
import { keep, type Kept } from "./calendar/keep";
import styles from "./action-requests.module.css";

// A social post request in Decisions (ADR 0020, S4): the owner sees
// exactly what the approval covers, per account, and the time.

const CREATE_AND_PUBLISH = "social.mcp.social_create_and_publish";
type ReviewMedia = Omit<MediaRef, "mime"> & { mime?: string; rendition?: "original" | "jpeg" };
type Operation = {
  kind: "social_post";
  mode: "at" | "now";
  at: string | null;
  local: string | null;
  timeZone: string;
  fold?: "earlier" | "later" | null;
  title?: string | null;
  postId?: string;
  packageHash?: string;
  validation?: { valid: boolean; warnings?: string[]; mode?: "test" | "live" };
  variants: Array<{ accountId: string; platform: SocialPlatform; handle: string; body: string; media: ReviewMedia[]; options?: Record<string, unknown> }>;
};

const TEXT = {
  en: {
    at: "Schedule a social post",
    now: "Publish a social post now",
    immediately: "Immediately after approval",
    note: "Approval applies exactly this content and time once.",
    approve: "Approve",
    approveAt: "Approve & schedule",
    approveNow: "Approve & publish",
    validated: "Validation passed",
    invalid: "Validation failed",
    warnings: "Validation warnings",
    fold: { earlier: "first occurrence", later: "second occurrence" },
    packageHash: "Publication package hash",
    altText: "Alt text",
    replySettings: "Who can reply",
    replies: { everyone: "Everyone", following: "Accounts you follow", mentionedUsers: "Mentioned accounts" },
    disableLinkPreview: "Hide link preview",
    silent: "Send without notification",
    yes: "Yes",
    no: "No",
    openPost: "Open social post",
    loadingPost: "Loading publication status…",
    unavailablePost: "Publication status is unavailable.",
    retry: "Reload",
    queued: "Approved and queued for publishing",
    testMode: "Test mode",
    testComplete: "Test publishing completed",
    reject: "Reject",
    verifyTitle: (handle: string) => `Test posting on ${handle}`,
    verifyNote: "This posts publicly on the account. Approval applies exactly this text once; afterwards the account may post live.",
    draftTitle: (change: string, title: string) => `${change === "update" ? "Change a social draft" : "New social draft"}: ${title}`,
    images: (n: number) => `${n} ${n === 1 ? "image" : "images"}`,
    draftNote: "Approval saves exactly this draft. Nothing is published; publishing needs its own approval.",
    cancelTitle: (title: string) => `Take a planned social post back to a draft: ${title}`,
    plannedFor: (when: string) => `This post is planned for ${when}.`,
    approvedNow: "This post is approved for publication.",
    approvalEnds: "Approving this change ends that approval: the post becomes a draft and is not published until it is approved again.",
    cancelNote: "Its approval ends. A post that is being sent keeps what already went out.",
    untitled: "Untitled",
  },
  de: {
    at: "Social-Beitrag einplanen",
    now: "Social-Beitrag sofort veröffentlichen",
    immediately: "Sofort nach der Freigabe",
    note: "Die Freigabe gilt genau für diesen Inhalt und diese Zeit.",
    approve: "Freigeben",
    approveAt: "Freigeben & einplanen",
    approveNow: "Freigeben & veröffentlichen",
    validated: "Validierung bestanden",
    invalid: "Validierung fehlgeschlagen",
    warnings: "Validierungswarnungen",
    fold: { earlier: "erstes Auftreten", later: "zweites Auftreten" },
    packageHash: "Hash des Veröffentlichungspakets",
    altText: "Alt-Text",
    replySettings: "Wer antworten kann",
    replies: { everyone: "Alle", following: "Konten, denen du folgst", mentionedUsers: "Erwähnte Konten" },
    disableLinkPreview: "Linkvorschau ausblenden",
    silent: "Ohne Benachrichtigung senden",
    yes: "Ja",
    no: "Nein",
    openPost: "Social-Beitrag öffnen",
    loadingPost: "Veröffentlichungsstatus wird geladen…",
    unavailablePost: "Der Veröffentlichungsstatus ist gerade nicht verfügbar.",
    retry: "Erneut laden",
    queued: "Freigegeben und zur Veröffentlichung eingereiht",
    testMode: "Testmodus",
    testComplete: "Testveröffentlichung abgeschlossen",
    reject: "Ablehnen",
    verifyTitle: (handle: string) => `Testbeitrag auf ${handle}`,
    verifyNote: "Das wird öffentlich auf dem Konto gepostet. Die Freigabe gilt genau für diesen Text einmal; danach darf das Konto live posten.",
    draftTitle: (change: string, title: string) => `${change === "update" ? "Social-Entwurf ändern" : "Neuer Social-Entwurf"}: ${title}`,
    images: (n: number) => `${n} ${n === 1 ? "Bild" : "Bilder"}`,
    draftNote: "Die Freigabe speichert genau diesen Entwurf. Veröffentlicht wird nichts; dafür braucht es eine eigene Freigabe.",
    cancelTitle: (title: string) => `Geplanten Social-Beitrag zurück zum Entwurf: ${title}`,
    plannedFor: (when: string) => `Dieser Beitrag ist für ${when} eingeplant.`,
    approvedNow: "Dieser Beitrag ist zur Veröffentlichung freigegeben.",
    approvalEnds: "Die Freigabe dieser Änderung beendet diese Freigabe: Der Beitrag wird wieder ein Entwurf und erst nach einer neuen Freigabe veröffentlicht.",
    cancelNote: "Seine Freigabe endet. Ein Beitrag, der gerade gesendet wird, behält, was schon draußen ist.",
    untitled: "Ohne Titel",
  },
};

function ReviewMediaList({ media, projectId, platform, title }: {
  media: ReviewMedia[];
  projectId: string;
  platform: string;
  title: string;
}) {
  if (!media.length) return null;
  return (
    <ul className={styles.mediaList} role="list">
      {media.map((m) => {
        const video = m.mime === "video/mp4";
        const query = m.rendition === "jpeg" ? "?rendition=jpeg" : "";
        const src = `/api${socialPath(projectId, `/media/${encodeURIComponent(m.mediaId)}/content${query}`)}`;
        const format = m.mime?.split("/")[1]?.toUpperCase();
        return (
          <li key={m.mediaId}>
            <figure className={styles.media}>
              {video ? (
                <video width={160} controls preload="none" aria-label={m.altText || platform} src={src} />
              ) : (
                <img src={src} alt={m.altText ?? ""} width={160} loading="lazy" />
              )}
              <figcaption className="field-hint">
                {format && `${format} · `}{m.width} × {m.height}
                {m.altText && <div>{title}: {m.altText}</div>}
              </figcaption>
            </figure>
          </li>
        );
      })}
    </ul>
  );
}

function ReviewOptions({ options, de }: { options: Record<string, unknown>; de: boolean }) {
  const t = TEXT[de ? "de" : "en"];
  const channel = channelCopy(de ? "de" : "en");
  const entries = Object.entries(options);
  if (!entries.length) return null;
  const labels: Record<string, string> = {
    title: channel.videoTitle, privacy: channel.visibility, madeForKids: channel.audience,
    replySettings: t.replySettings, disableLinkPreview: t.disableLinkPreview, silent: t.silent,
  };
  const display = (key: string, value: unknown) => {
    if (key === "madeForKids") return value === true ? channel.madeForKids : channel.generalAudience;
    if (key === "privacy" && (value === "public" || value === "private" || value === "unlisted")) return channel[value];
    if (key === "replySettings" && (value === "everyone" || value === "following" || value === "mentionedUsers")) return t.replies[value];
    if (typeof value === "boolean") return value ? t.yes : t.no;
    return typeof value === "string" ? value : JSON.stringify(value);
  };
  return (
    <dl className="approval-fields">
      {entries.map(([key, value]) => (
        <div key={key}><dt>{labels[key] ?? key}</dt><dd>{display(key, value)}</dd></div>
      ))}
    </dl>
  );
}

function PublicationOutcome({ item, de }: ComponentProps<NonNullable<ActionRequestRenderer["approvedResult"]>>) {
  const { project } = useWorkspace();
  const op = item.summary.operation as Operation;
  const postId = op.postId;
  const path = postId ? socialPath(project.id, `/posts/${encodeURIComponent(postId)}`) : null;
  const detail = useResource<PostView>(path);
  const kept = useRef<Kept<PostView>>({ path: null, data: null });
  kept.current = keep(kept.current, path, detail.data, detail.path);
  const post = detail.error ? null : kept.current.data;
  const running = op.mode === "now" && (post?.status === "approved" || post?.status === "publishing");
  const { refresh, loading } = detail;
  useEffect(() => {
    if (!running || loading) return;
    const timer = window.setTimeout(refresh, 5000);
    return () => window.clearTimeout(timer);
  }, [running, loading, refresh]);
  if (!postId) return null;
  const t = TEXT[de ? "de" : "en"];
  const text = socialText(de ? "de" : "en");
  const publications = post?.publications ?? [];
  const completedTest = post?.status === "published" && publications.length > 0 && publications.every((publication) => publication.test);
  const postStatus = post?.status === "approved" && op.mode === "now" ? t.queued : post && text.posts.status[post.status];
  return (
    <article className={`action-request ${styles.review}`}>
      <h3>{op.title ?? t.untitled}</h3>
      <p role="status">
        {post ? (
          <Badge tone={post.status === "published" ? "success" : "neutral"}>
            {completedTest ? t.testComplete : postStatus}
          </Badge>
        ) : detail.error ? t.unavailablePost : t.loadingPost}
      </p>
      {detail.error && <Button variant="outline" onClick={refresh}>{t.retry}</Button>}
      <AppLink href={`/p/${encodeURIComponent(project.id)}/social/posts?post=${encodeURIComponent(postId)}`}>{t.openPost}</AppLink>
      {post && publications.length > 0 && (
        <ul aria-label={text.publications.title}>
          {publications.map((publication) => (
            <li key={publication.id}>
              {post.variants.find((variant) => variant.accountId === publication.accountId)?.handle ?? text.platform[publication.platform]}
              {" · "}{text.publications.status[publication.status] ?? publication.status}
              {publication.test && <>{" "}<Badge>{text.publications.test}</Badge></>}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

const renderer: ActionRequestRenderer = {
  accepts: (item) => item.summary?.operation?.kind === "social_post",
  component: ({ item, de, pending, decide }) => {
    const { project } = useWorkspace();
    const op = item.summary.operation as Operation;
    const single = item.actionType === CREATE_AND_PUBLISH;
    const t = TEXT[de ? "de" : "en"];
    const platforms = socialText(de ? "de" : "en").platform;
    const channel = channelCopy(de ? "de" : "en");
    return (
      <article className={single ? `action-request ${styles.review}` : "action-request"}>
        <h3>{single ? op.title ?? t.untitled : op.mode === "at" ? t.at : t.now}</h3>
        {single && <p>{op.mode === "at" ? t.at : t.now}</p>}
        <p>
          {op.mode === "at" && op.local ? (
            <time dateTime={op.at ?? undefined}>
              {`${op.local.replace("T", " ")} (${op.timeZone}${op.fold ? `, ${t.fold[op.fold]}` : ""})`}
            </time>
          ) : single ? <><span>{t.immediately}</span> · {op.timeZone}</> : t.immediately}
        </p>
        {op.variants.map((v) => (
          <section key={v.accountId}>
            <h4>
              {v.handle} <span className="field-hint">{platforms[v.platform]}</span>
            </h4>
            <blockquote className={single ? "approval-item-body" : undefined} style={single ? undefined : { whiteSpace: "pre-wrap" }}>{v.body}</blockquote>
            {single && v.options && <ReviewOptions options={v.options} de={de} />}
            {!single && v.platform === "youtube" && v.options && (
              <dl>
                <dt>{channel.videoTitle}</dt><dd>{String(v.options.title ?? "")}</dd>
                <dt>{channel.visibility}</dt>
                <dd>{v.options.privacy === "private" ? channel.private : v.options.privacy === "unlisted" ? channel.unlisted : channel.public}</dd>
                <dt>{channel.audience}</dt><dd>{v.options.madeForKids === true ? channel.madeForKids : channel.generalAudience}</dd>
              </dl>
            )}
            {single ? <ReviewMediaList media={v.media} projectId={project.id} platform={platforms[v.platform]} title={t.altText} /> : v.media.map((m) => m.mime === "video/mp4" ? (
              <video key={m.mediaId} width={120} controls preload="none" aria-label={platforms[v.platform]}
                src={`/api${socialPath(project.id, `/media/${m.mediaId}/content`)}`} />
            ) : (
              <img
                key={m.mediaId}
                src={`/api${socialPath(project.id, `/media/${m.mediaId}/content?rendition=jpeg`)}`}
                alt={m.altText ?? ""}
                width={120}
                loading="lazy"
              />
            ))}
          </section>
        ))}
        {single && op.validation && (
          <section aria-label={op.validation.warnings?.length ? t.warnings : undefined}>
            <div className="approval-item-meta">
              <Badge tone={op.validation.valid ? "success" : "warning"}>{op.validation.valid ? t.validated : t.invalid}</Badge>
              {op.validation.mode === "test" && <Badge>{t.testMode}</Badge>}
            </div>
            {!!op.validation.warnings?.length && (
              <ul>
                {op.validation.warnings.map((code) => <li key={code}>{issueMessage(code, de ? "de" : "en")}</li>)}
              </ul>
            )}
          </section>
        )}
        {single && op.packageHash && (
          <details className="approval-diagnostics">
            <summary>{t.packageHash}</summary>
            <code>{op.packageHash}</code>
          </details>
        )}
        <p className="panel-note">{t.note}</p>
        <div className={single ? "form-actions approval-actions" : "form-actions"}>
          <Button disabled={pending || (single && op.validation?.valid !== true)} onClick={() => decide("approve")}>
            {single ? op.mode === "at" ? t.approveAt : t.approveNow : t.approve}
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => decide("reject")}>
            {t.reject}
          </Button>
        </div>
      </article>
    );
  },
};

/** The owner's approval of one real test post on an account (S5). */
const verifyRenderer: ActionRequestRenderer = {
  accepts: (item) => item.summary?.operation?.kind === "social_verify_write",
  component: ({ item, de, pending, decide }) => {
    const { project } = useWorkspace();
    const op = item.summary.operation as { platform: SocialPlatform; handle: string; text: string; mediaId?: string | null };
    const t = TEXT[de ? "de" : "en"];
    const platforms = socialText(de ? "de" : "en").platform;
    const channel = channelCopy(de ? "de" : "en");
    return (
      <article className="action-request">
        <h3>{t.verifyTitle(op.handle)}</h3>
        <p className="field-hint">{platforms[op.platform]}</p>
        <blockquote style={{ whiteSpace: "pre-wrap" }}>{op.text}</blockquote>
        {op.mediaId && (op.platform === "youtube" ? (
          <video controls width={120} preload="none" aria-label={channel.verifyVideo}
            src={`/api${socialPath(project.id, `/media/${op.mediaId}/content`)}`} />
        ) : (
          <img src={`/api${socialPath(project.id, `/media/${op.mediaId}/content?rendition=jpeg`)}`} alt="" width={120} loading="lazy" />
        ))}
        <p className="panel-note">{op.platform === "youtube" ? channel.verifyPrivate : t.verifyNote}</p>
        <div className="form-actions">
          <Button disabled={pending} onClick={() => decide("approve")}>
            {t.approve}
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => decide("reject")}>
            {t.reject}
          </Button>
        </div>
      </article>
    );
  },
};

function Decide({ t, pending, decide }: { t: (typeof TEXT)["en"]; pending: boolean; decide: (d: "approve" | "reject") => void }) {
  return (
    <div className="form-actions">
      <Button disabled={pending} onClick={() => decide("approve")}>
        {t.approve}
      </Button>
      <Button variant="outline" disabled={pending} onClick={() => decide("reject")}>
        {t.reject}
      </Button>
    </div>
  );
}

/** A draft an outside client or the assistant proposed (S7): the texts per account. */
const draftRenderer: ActionRequestRenderer = {
  accepts: (item) => item.summary?.operation?.kind === "social_draft",
  component: ({ item, de, pending, decide }) => {
    const op = item.summary.operation as {
      change: "create" | "update";
      title: string | null;
      variants: Array<{ accountId: string; platform: SocialPlatform; handle: string; body: string; images: number }>;
      current?: { status: string; local: string | null; timeZone: string; approvalEnds: boolean };
    };
    const t = TEXT[de ? "de" : "en"];
    const platforms = socialText(de ? "de" : "en").platform;
    const current = op.current;
    return (
      <article className="action-request">
        <h3>{t.draftTitle(op.change, op.title ?? t.untitled)}</h3>
        {current?.approvalEnds && (
          <p role="alert">
            {current.local ? t.plannedFor(`${current.local.replace("T", " ")} (${current.timeZone})`) : t.approvedNow} {t.approvalEnds}
          </p>
        )}
        {op.variants.map((v) => (
          <section key={v.accountId}>
            <h4>
              {v.handle} <span className="field-hint">{platforms[v.platform]}</span>
            </h4>
            <blockquote style={{ whiteSpace: "pre-wrap" }}>{v.body}</blockquote>
            {v.images > 0 && <p className="field-hint">{t.images(v.images)}</p>}
          </section>
        ))}
        <p className="panel-note">{t.draftNote}</p>
        <Decide t={t} pending={pending} decide={decide} />
      </article>
    );
  },
};

/** A proposed return of a planned post to a draft (S7). */
const cancelRenderer: ActionRequestRenderer = {
  accepts: (item) => item.summary?.operation?.kind === "social_cancel",
  component: ({ item, de, pending, decide }) => {
    const op = item.summary.operation as { title: string | null; local: string | null; timeZone: string };
    const t = TEXT[de ? "de" : "en"];
    return (
      <article className="action-request">
        <h3>{t.cancelTitle(op.title ?? t.untitled)}</h3>
        {op.local && <p>{`${op.local.replace("T", " ")} (${op.timeZone})`}</p>}
        <p className="panel-note">{t.cancelNote}</p>
        <Decide t={t} pending={pending} decide={decide} />
      </article>
    );
  },
};

/** Renderers of the social action types (manifest `actionRequests`). */
export const socialActionRequests: Record<string, ActionRequestRenderer> = {
  "social.post.schedule": renderer,
  "social.post.publish_now": renderer,
  "social.account.verify_write": verifyRenderer,
  // Proposals of outside clients and the assistant (S7).
  "social.mcp.social_schedule": renderer,
  "social.mcp.social_publish_now": renderer,
  [CREATE_AND_PUBLISH]: { ...renderer, approvedResult: PublicationOutcome },
  "social.mcp.social_draft_create": draftRenderer,
  "social.mcp.social_draft_update": draftRenderer,
  "social.mcp.social_cancel": cancelRenderer,
};
