"use client";

import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, post, remove, useResource, when } from "@/lib/api";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { ResourceError } from "@/platform/ui/collection";
import {
  supportPartnerTicketLinkInput,
  type SupportPartnerHistory,
  type SupportPartnerTicketLink,
} from "../../../../../packages/schemas/src/support-partner-history";

type Cursor = NonNullable<SupportPartnerHistory["next"]>;
type Ticket = SupportPartnerHistory["items"][number];
type Action = { ticketNumber: number } | { linkId: string };

const text = {
  de: {
    title: "Supporttickets",
    unavailable:
      "Supporttickets sind für dich in diesem Projekt nicht verfügbar.",
    empty: "Keine verknüpften Supporttickets vorhanden.",
    refresh: "Supporttickets aktualisieren",
    ticketNumber: "Ticketnummer",
    attach: "Ticket verknüpfen",
    linked: "Ticket verknüpft.",
    unlink: "Verknüpfung entfernen",
    unlinked: "Verknüpfung entfernt.",
    unlinkTitle: "Ticketverknüpfung entfernen",
    unlinkDescription:
      "Das Ticket und sein Verlauf bleiben im Support erhalten.",
    cancel: "Abbrechen",
    invalid: "Gib eine gültige Ticketnummer ein.",
    conflict: "Dieses Ticket ist bereits mit einem anderen Partner verknüpft.",
    ticketUnavailable: "Dieses Ticket ist nicht verfügbar.",
    merged:
      "Dieses Ticket wurde zusammengeführt. Verwende die Nummer des aktuellen Tickets.",
    actionError: "Die Ticketverknüpfung konnte nicht geändert werden.",
    statuses: {
      new: "Neu",
      open: "Offen",
      pending_customer: "Wartet auf Kunden",
      pending_internal: "Interne Rückmeldung ausstehend",
      resolved: "Gelöst",
      closed: "Geschlossen",
    },
    created: "Angelegt am",
    updated: "Aktualisiert am",
    open: "Ticket öffnen",
    previous: "Vorherige Seite",
    next: "Nächste Seite",
    page: "Seite",
  },
  en: {
    title: "Support tickets",
    unavailable: "Support tickets are unavailable to you in this project.",
    empty: "There are no linked support tickets.",
    refresh: "Refresh support tickets",
    ticketNumber: "Ticket number",
    attach: "Link ticket",
    linked: "Ticket linked.",
    unlink: "Remove link",
    unlinked: "Link removed.",
    unlinkTitle: "Remove ticket link",
    cancel: "Cancel",
    invalid: "Enter a valid ticket number.",
    conflict: "This ticket is already linked to another partner.",
    ticketUnavailable: "This ticket is unavailable.",
    merged: "This ticket was merged. Use the current ticket number.",
    actionError: "The ticket link could not be changed.",
    statuses: {
      new: "New",
      open: "Open",
      pending_customer: "Waiting for customer",
      pending_internal: "Waiting internally",
      resolved: "Resolved",
      closed: "Closed",
    },
    created: "Created on",
    updated: "Updated on",
    open: "Open ticket",
    previous: "Previous page",
    next: "Next page",
    page: "Page",
  },
};

export function PartnerSupportHistory({
  partnerId,
  collapsible = false,
}: {
  partnerId: string;
  collapsible?: boolean;
}) {
  const { canEdit, locale, project } = useWorkspace();
  const { modules } = useShell();
  const crm = modules.find(({ id }) => id === "crm");
  const support = modules.find(({ id }) => id === "support");
  const allowed =
    crm &&
    moduleUsable(crm) &&
    accessReaches(crm.access, "editor") &&
    support &&
    moduleUsable(support);
  const [expanded, setExpanded] = useState(false);
  const labels = text[locale];
  const content = allowed ? (
    <SupportHistory
      key={`${project.id}:${partnerId}:${crm.access}:${support.access}`}
      partnerId={partnerId}
      canWrite={
        (crm.access === undefined
          ? canEdit
          : accessReaches(crm.access, "editor")) &&
        (support.access === undefined
          ? canEdit
          : accessReaches(support.access, "editor"))
      }
    />
  ) : (
    <Alert>{labels.unavailable}</Alert>
  );

  return collapsible ? (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer px-5 py-3">
        {labels.title}
      </summary>
      {expanded && <div className="px-5 pb-5">{content}</div>}
    </details>
  ) : (
    <section aria-label={labels.title}>{content}</section>
  );
}

function SupportHistory({
  partnerId,
  canWrite,
}: {
  partnerId: string;
  canWrite: boolean;
}) {
  const { locale, project, revision: workspaceRevision } = useWorkspace();
  const copy = text[locale];
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const [refresh, setRefresh] = useState(0);
  const [visible, setVisible] = useState(true);
  const [ticketNumber, setTicketNumber] = useState("");
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<Ticket | null>(null);
  const [outcome, setOutcome] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);
  const results = useRef<HTMLDivElement>(null);
  const locked = useRef(false);
  const cursor = cursors.at(-1);
  const query = new URLSearchParams({ limit: "10" });
  if (cursor) {
    query.set("afterCreatedAt", cursor.createdAt);
    query.set("afterId", cursor.id);
  }
  const base = `/projects/${encodeURIComponent(project.id)}/support/partners/${encodeURIComponent(partnerId)}`;
  const path = `${base}/history?${query}`;

  useEffect(() => {
    const visibilityChanged = () =>
      setVisible(document.visibilityState === "visible");
    visibilityChanged();
    document.addEventListener("visibilitychange", visibilityChanged);
    return () =>
      document.removeEventListener("visibilitychange", visibilityChanged);
  }, []);

  function reload() {
    setCursors([null]);
    setRefresh((value) => value + 1);
  }

  async function mutate(action: Action) {
    if (locked.current || !canWrite) return;
    locked.current = true;
    setPending(true);
    setOutcome(null);
    const removing = "linkId" in action;
    try {
      if (removing) {
        await remove(`${base}/tickets/${action.linkId}`);
      } else {
        await post<SupportPartnerTicketLink>(`${base}/tickets`, action);
        setTicketNumber("");
      }
      setConfirm(null);
      setOutcome({
        kind: "success",
        message: removing ? copy.unlinked : copy.linked,
      });
      results.current?.focus();
      reload();
    } catch (reason) {
      setConfirm(null);
      const code = reason instanceof ApiError ? reason.code : "";
      const message =
        code === "SUPPORT_TICKET_PARTNER_CONFLICT"
          ? copy.conflict
          : code === "TICKET_MERGED"
            ? copy.merged
            : code === "TICKET_NOT_FOUND"
              ? copy.ticketUnavailable
              : copy.actionError;
      setOutcome({ kind: "error", message });
      if (reason instanceof ApiError && [401, 403, 404].includes(reason.status))
        reload();
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  const attachForm = canWrite ? (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = supportPartnerTicketLinkInput.safeParse({
          ticketNumber: /^\d+$/.test(ticketNumber) ? Number(ticketNumber) : NaN,
        });
        if (!parsed.success) {
          setOutcome({ kind: "error", message: copy.invalid });
          return;
        }
        void mutate(parsed.data);
      }}
    >
      <label className="grid gap-1">
        {copy.ticketNumber}
        <Input
          type="text"
          inputMode="numeric"
          pattern="[0-9]+"
          maxLength={10}
          required
          value={ticketNumber}
          disabled={pending}
          onChange={(event) => setTicketNumber(event.target.value)}
        />
      </label>
      <Button type="submit" disabled={pending}>
        {copy.attach}
      </Button>
    </form>
  ) : null;

  return (
    <div className="work-stack">
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => {
            setOutcome(null);
            reload();
          }}
        >
          {copy.refresh}
        </Button>
      </div>
      {outcome && <Alert kind={outcome.kind}>{outcome.message}</Alert>}
      <div ref={results} tabIndex={-1} className="work-stack">
        {visible && (
          <SupportHistoryPage
            key={`${path}:${workspaceRevision}:${refresh}`}
            path={path}
            page={cursors.length}
            attachForm={attachForm}
            onUnlink={canWrite ? setConfirm : null}
            pending={pending}
            onPrevious={() => {
              results.current?.focus();
              setCursors((pages) => pages.slice(0, -1));
            }}
            onNext={(next) => {
              results.current?.focus();
              setCursors((pages) => [...pages, next]);
            }}
          />
        )}
      </div>
      {canWrite && confirm && (
        <Modal
          title={`${copy.unlinkTitle} #${confirm.number}`}
          onClose={() => {
            if (!pending) setConfirm(null);
          }}
        >
          <div className="button-row">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setConfirm(null)}
            >
              {copy.cancel}
            </Button>
            <Button
              type="button"
              disabled={pending}
              onClick={() => void mutate({ linkId: confirm.linkId })}
            >
              {copy.unlink}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function SupportHistoryPage({
  path,
  page,
  attachForm,
  onUnlink,
  pending,
  onNext,
  onPrevious,
}: {
  path: string;
  page: number;
  attachForm: React.ReactNode;
  onUnlink: ((ticket: Ticket) => void) | null;
  pending: boolean;
  onNext: (cursor: Cursor) => void;
  onPrevious: () => void;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const copy = text[locale];
  const resource = useResource<SupportPartnerHistory>(path);
  const { error, data: history } = resource;
  if (error)
    return [401, 403, 404].includes(error.status) ? (
      <Alert>{copy.unavailable}</Alert>
    ) : (
      <ResourceError error={error} retry={resource.refresh} />
    );
  if (!history || resource.loading) return <Loading />;

  const { next } = history;
  const timestamp = (value: string) => (
    <time dateTime={value}>{when(value, locale, project.timezone)}</time>
  );
  return (
    <>
      {attachForm}
      {history.items.length ? (
        <ul className="work-stack" aria-label={copy.title}>
          {history.items.map((row) => (
            <li
              key={row.id}
              className="min-w-0 space-y-2 rounded border border-border p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="break-all">
                  #{row.number} {row.subject}
                </strong>
                <Badge>{copy.statuses[row.status]}</Badge>
              </div>
              <dl className="flex flex-wrap gap-x-6 gap-y-2">
                <div>
                  <dt>{copy.created}</dt>
                  <dd>{timestamp(row.createdAt)}</dd>
                </div>
                {row.updatedAt !== row.createdAt && (
                  <div>
                    <dt>{copy.updated}</dt>
                    <dd>{timestamp(row.updatedAt)}</dd>
                  </div>
                )}
              </dl>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <AppLink
                  className="text-link inline-flex min-h-11 items-center"
                  aria-label={`${copy.open} #${row.number}`}
                  href={`${hrefOf("support-tickets")}?${new URLSearchParams({ ticket: row.id })}`}
                >
                  {copy.open}
                </AppLink>
                {onUnlink && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    aria-label={`${copy.unlink} #${row.number}`}
                    onClick={() => onUnlink(row)}
                  >
                    {copy.unlink}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={copy.empty} />
      )}
      {(page > 1 || next) && (
        <div className="button-row">
          <Button
            type="button"
            variant="outline"
            disabled={page === 1 || pending}
            onClick={onPrevious}
          >
            {copy.previous}
          </Button>
          <span aria-live="polite">
            {copy.page} {page}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={!next || pending}
            onClick={() => next && onNext(next)}
          >
            {copy.next}
          </Button>
        </div>
      )}
    </>
  );
}
