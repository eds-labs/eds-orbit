"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { paths } from "@orbit/api-client";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Skeleton } from "@/components/ui/primitives";
import { useResource, when } from "@/lib/api";
import { useDashboardWidget } from "@/platform/dashboard/widget-context";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import type { NavigationCount } from "@/platform/shell/nav-counts";
import { WidgetResource } from "@/platform/ui/widget-resource";
import { webmailPath, type MailboxesResponse } from "./api";
import styles from "./inbox-home.module.css";
import { mailboxUnreadLabel, unreadTotalLabel } from "./unread-labels";

type InboxSummary =
  paths["/api/projects/{projectId}/webmail/mailboxes/{mailboxId}/inbox-summary"]["get"]["responses"][200]["content"]["application/json"];

const inboxWords = (locale: Locale) =>
  locale === "de"
    ? {
        title: "E-Mail-Posteingang",
        mailbox: "Postfach",
        noMailbox: "Für dich ist kein aktives Postfach zum Lesen freigegeben.",
        refresh: "Aktualisieren",
        recheck: "Postfachzugriff prüfen",
        unavailable: "Der Posteingang konnte gerade nicht geladen werden.",
        noUnread: "Keine ungelesenen E-Mails",
        unread: (count: number) =>
          count === 1 ? "1 ungelesene E-Mail" : `${count} ungelesene E-Mails`,
        empty: "Der Posteingang ist leer.",
        recent: "Neueste E-Mails",
        unreadMark: "Ungelesen",
        unknownSender: "Unbekannter Absender",
        noSubject: "(Kein Betreff)",
      }
    : {
        title: "Email inbox",
        mailbox: "Mailbox",
        noMailbox: "No active mailbox is shared with you for reading.",
        refresh: "Refresh",
        recheck: "Check mailbox access",
        unavailable: "The inbox could not be loaded right now.",
        noUnread: "No unread emails",
        unread: (count: number) =>
          count === 1 ? "1 unread email" : `${count} unread emails`,
        empty: "The inbox is empty.",
        recent: "Latest emails",
        unreadMark: "Unread",
        unknownSender: "Unknown sender",
        noSubject: "(No subject)",
      };

function InboxMessages({
  mailboxId,
  onDenied,
  onVerified,
}: {
  mailboxId: string;
  onDenied: (mailboxId: string) => void;
  onVerified?: (mailboxId: string) => void;
}) {
  const { project, locale } = useWorkspace();
  const active = useDashboardWidget()?.visible ?? true;
  const { refreshNavCounts } = useShell();
  const manualRefresh = useRef(false);
  const reportedDenial = useRef(false);
  const t = inboxWords(locale);
  const path = webmailPath(
    project.id,
    `/mailboxes/${encodeURIComponent(mailboxId)}/inbox-summary`,
  );
  const { data, error, errorPath, loading, refresh } =
    useResource<InboxSummary>(active ? path : null);
  const denied =
    errorPath === path && [401, 403, 404].includes(error?.status ?? 0);
  useLayoutEffect(() => {
    if (!denied || reportedDenial.current) return;
    reportedDenial.current = true;
    onDenied(mailboxId);
  }, [denied, mailboxId, onDenied]);
  useEffect(() => {
    if (active && !denied && data) onVerified?.(mailboxId);
  }, [active, data, denied, mailboxId, onVerified]);
  useEffect(() => {
    if (!active || denied) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [active, denied, refresh]);
  useEffect(() => {
    if (denied || !manualRefresh.current || (!data && !error)) return;
    manualRefresh.current = false;
    refreshNavCounts?.();
  }, [data, denied, error, refreshNavCounts]);

  if (!active || denied) return null;
  return (
    <>
      <div className={styles.status}>
        {data && (
          <strong role="status">
            {data.unread ? t.unread(data.unread) : t.noUnread}
          </strong>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            manualRefresh.current = true;
            refresh();
          }}
          disabled={loading}
        >
          {t.refresh}
        </Button>
      </div>
      {error ? (
        <Alert kind="error">{t.unavailable}</Alert>
      ) : !data ? (
        <Skeleton />
      ) : data.messages.length ? (
        <ul className={styles.messages} aria-label={t.recent}>
          {data.messages.map(({ uid, sender, subject, receivedAt, unread }) => (
            <li key={uid}>
              <div className={styles.messageHead}>
                <strong dir="auto">{sender ?? t.unknownSender}</strong>
                {receivedAt && (
                  <time dateTime={receivedAt}>
                    {when(receivedAt, locale, project.timezone)}
                  </time>
                )}
              </div>
              <div className={styles.subject}>
                <span dir="auto">{subject ?? t.noSubject}</span>
                {unread && (
                  <span className={styles.unread}>{t.unreadMark}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t.empty}</p>
      )}
    </>
  );
}

export function inboxMailboxProjection(
  mailboxes: MailboxesResponse["mailboxes"],
  unread: NavigationCount | undefined,
  withdrawn: ReadonlySet<string>,
  rechecked: boolean,
) {
  const readable = mailboxes.filter(
    ({ id, capabilities, status }) =>
      capabilities.read &&
      status !== "disabled" &&
      (rechecked || !withdrawn.has(id)),
  );
  const authorized = new Set(readable.map(({ id }) => id));
  const countIds = Object.keys(unread?.counts ?? {});
  return {
    readable,
    visibleUnread:
      countIds.length === readable.length &&
      countIds.every((id) => authorized.has(id) && !withdrawn.has(id))
        ? unread
        : undefined,
  };
}

export function WebmailInboxHome() {
  const { project, locale } = useWorkspace();
  const shell = useShell();
  const unread = shell.navCounts?.webmail;
  const t = inboxWords(locale);
  const [selectedId, setSelectedId] = useState<string>();
  const [withdrawn, setWithdrawn] = useState<ReadonlySet<string>>(new Set());
  const [checkedAfter, setCheckedAfter] = useState<symbol>();
  return (
    <WidgetResource<MailboxesResponse>
      id="home-card-webmail-inbox"
      title={t.title}
      href={shell.hrefOf("webmail")}
      path={webmailPath(project.id, "/mailboxes")}
    >
      {({ mailboxes }, { refresh, snapshot }) => {
        // A background reload after a denial cannot reopen the same mailbox.
        // Another attempt needs an explicit access check and a fresh list.
        const rechecked =
          checkedAfter !== undefined && checkedAfter !== snapshot;
        const { readable, visibleUnread } = inboxMailboxProjection(
          mailboxes,
          unread,
          withdrawn,
          rechecked,
        );
        function withdraw(id: string) {
          setWithdrawn((previous) => new Set([...previous, id]));
          setCheckedAfter(undefined);
          refresh();
          shell.refreshNavCounts?.();
        }
        function verify(id: string) {
          setWithdrawn((previous) => {
            const next = new Set(previous);
            next.delete(id);
            return next;
          });
          shell.refreshNavCounts?.();
        }
        const selected =
          readable.find(({ id }) => id === selectedId) ??
          readable.find(({ status }) => status === "ok") ??
          readable[0];
        const checkAccess = withdrawn.size > 0 &&
          !readable.some(({ id }) => withdrawn.has(id)) && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={checkedAfter === snapshot}
              onClick={() => {
                setCheckedAfter(snapshot);
                refresh();
                shell.refreshNavCounts?.();
              }}
            >
              {t.recheck}
            </Button>
          );
        if (!selected)
          return (
            <>
              <p>{t.noMailbox}</p>
              {checkAccess}
            </>
          );
        return (
          <>
            {visibleUnread && (
              <strong>
                {unreadTotalLabel(
                  visibleUnread.total,
                  visibleUnread.complete,
                  locale,
                )}
              </strong>
            )}
            {readable.length > 1 ? (
              <label className={styles.mailbox}>
                <span>{t.mailbox}</span>
                <select
                  className="input"
                  value={selected.id}
                  onChange={(event) => setSelectedId(event.target.value)}
                >
                  {readable.map(({ id, address, displayName }) => {
                    const name = displayName
                      ? `${displayName} (${address})`
                      : address;
                    const count = mailboxUnreadLabel(
                      withdrawn.has(id) ? undefined : unread?.counts[id],
                      locale,
                    );
                    return (
                      <option key={id} value={id}>
                        {count ? `${name} · ${count}` : name}
                      </option>
                    );
                  })}
                </select>
              </label>
            ) : (
              <p className={styles.singleMailbox}>
                {selected.displayName ?? selected.address}
              </p>
            )}
            {selected.status === "ok" ? (
              <InboxMessages
                key={selected.id}
                mailboxId={selected.id}
                onDenied={withdraw}
                onVerified={
                  rechecked && withdrawn.has(selected.id) ? verify : undefined
                }
              />
            ) : (
              <Alert kind="error">{t.unavailable}</Alert>
            )}
            {checkAccess}
          </>
        );
      }}
    </WidgetResource>
  );
}
