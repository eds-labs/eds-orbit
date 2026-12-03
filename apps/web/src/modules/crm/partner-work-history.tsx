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
  workPartnerTaskLinkInput,
  type WorkPartnerHistory,
  type WorkPartnerTaskLink,
} from "../../../../../packages/schemas/src/work-partner-history";

type Cursor = NonNullable<WorkPartnerHistory["next"]>;
type Task = WorkPartnerHistory["items"][number];
type Action = { taskNumber: number } | { linkId: string };

const text = {
  de: {
    title: "Aufgaben",
    unavailable: "Aufgaben sind für dich in diesem Projekt nicht verfügbar.",
    empty: "Keine verknüpften Projektaufgaben vorhanden.",
    refresh: "Aufgaben aktualisieren",
    taskNumber: "Aufgabennummer",
    attach: "Aufgabe verknüpfen",
    linked: "Aufgabe verknüpft.",
    unlink: "Verknüpfung entfernen",
    unlinked: "Verknüpfung entfernt.",
    unlinkTitle: "Aufgabenverknüpfung entfernen",
    cancel: "Abbrechen",
    invalid: "Gib eine gültige Aufgabennummer ein.",
    taskUnavailable: "Diese Projektaufgabe ist nicht verfügbar.",
    actionError: "Die Aufgabenverknüpfung konnte nicht geändert werden.",
    statuses: {
      backlog: "Backlog",
      todo: "Offen",
      in_progress: "In Bearbeitung",
      blocked: "Blockiert",
      in_review: "In Prüfung",
      done: "Erledigt",
      canceled: "Abgebrochen",
    },
    archived: "Archiviert",
    updated: "Aktualisiert am",
    open: "Aufgabe öffnen",
    previous: "Vorherige Seite",
    next: "Nächste Seite",
    page: "Seite",
  },
  en: {
    title: "Tasks",
    unavailable: "Tasks are unavailable to you in this project.",
    empty: "There are no linked project tasks.",
    refresh: "Refresh tasks",
    taskNumber: "Task number",
    attach: "Link task",
    linked: "Task linked.",
    unlink: "Remove link",
    unlinked: "Link removed.",
    unlinkTitle: "Remove task link",
    cancel: "Cancel",
    invalid: "Enter a valid task number.",
    taskUnavailable: "This project task is unavailable.",
    actionError: "The task link could not be changed.",
    statuses: {
      backlog: "Backlog",
      todo: "To do",
      in_progress: "In progress",
      blocked: "Blocked",
      in_review: "In review",
      done: "Done",
      canceled: "Canceled",
    },
    archived: "Archived",
    updated: "Updated on",
    open: "Open task",
    previous: "Previous page",
    next: "Next page",
    page: "Page",
  },
};

export function PartnerWorkHistory({
  partnerId,
  collapsible = false,
}: {
  partnerId: string;
  collapsible?: boolean;
}) {
  const { canEdit, locale, project, revision } = useWorkspace();
  const { modules } = useShell();
  const crm = modules.find(({ id }) => id === "crm");
  const work = modules.find(({ id }) => id === "work");
  const [expanded, setExpanded] = useState(false);
  const title = text[locale].title;
  const content =
    crm &&
    moduleUsable(crm) &&
    (crm.access === undefined
      ? canEdit
      : accessReaches(crm.access, "editor")) &&
    work &&
    moduleUsable(work) ? (
      <TaskHistory
        key={`${project.id}:${partnerId}:${revision}:${crm.access}:${work.access}`}
        partnerId={partnerId}
        canWrite={
          work.access === undefined
            ? canEdit
            : accessReaches(work.access, "editor")
        }
      />
    ) : (
      <Alert>{text[locale].unavailable}</Alert>
    );

  return collapsible ? (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer px-5 py-3">{title}</summary>
      {expanded && <div className="px-5 pb-5">{content}</div>}
    </details>
  ) : (
    <section aria-label={title}>{content}</section>
  );
}

function TaskHistory({
  partnerId,
  canWrite,
}: {
  partnerId: string;
  canWrite: boolean;
}) {
  const { locale, project } = useWorkspace();
  const copy = text[locale];
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const [refresh, setRefresh] = useState(0);
  const [visible, setVisible] = useState(true);
  const [number, setNumber] = useState("");
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<Task | null>(null);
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
  const base = `/projects/${encodeURIComponent(project.id)}/work/partners/${encodeURIComponent(partnerId)}`;
  const path = `${base}/history?${query}`;

  useEffect(() => {
    const visibilityChanged = () => {
      const foreground = document.visibilityState === "visible";
      setVisible(foreground);
      if (!foreground) setConfirm(null);
    };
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
        await remove(`${base}/tasks/${action.linkId}`);
      } else {
        await post<WorkPartnerTaskLink>(`${base}/tasks`, action);
        setNumber("");
      }
      setOutcome({
        kind: "success",
        message: removing ? copy.unlinked : copy.linked,
      });
      results.current?.focus();
      reload();
    } catch (reason) {
      const notAvailable =
        reason instanceof ApiError && [401, 403, 404].includes(reason.status);
      setOutcome({
        kind: "error",
        message:
          reason instanceof ApiError && reason.status === 404
            ? copy.taskUnavailable
            : copy.actionError,
      });
      if (notAvailable) reload();
    } finally {
      setConfirm(null);
      locked.current = false;
      setPending(false);
    }
  }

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
          <TaskHistoryPage
            key={`${path}:${refresh}`}
            path={path}
            pending={pending}
            page={cursors.length}
            retry={reload}
            onUnlink={canWrite ? setConfirm : null}
            onPrevious={() => {
              results.current?.focus();
              setCursors((pages) => pages.slice(0, -1));
            }}
            onNext={(next) => {
              results.current?.focus();
              setCursors((pages) => [...pages, next]);
            }}
          >
            {canWrite && (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const parsed = workPartnerTaskLinkInput.safeParse({
                    taskNumber: /^#?\d+$/.test(number)
                      ? Number(number.replace(/^#/, ""))
                      : NaN,
                  });
                  if (!parsed.success) {
                    setOutcome({ kind: "error", message: copy.invalid });
                    return;
                  }
                  void mutate(parsed.data);
                }}
              >
                <label className="grid gap-1">
                  {copy.taskNumber}
                  <Input
                    inputMode="numeric"
                    maxLength={11}
                    required
                    value={number}
                    disabled={pending}
                    onChange={(event) => setNumber(event.target.value)}
                  />
                </label>
                <Button type="submit" disabled={pending}>
                  {copy.attach}
                </Button>
              </form>
            )}
          </TaskHistoryPage>
        )}
      </div>
      {canWrite && visible && confirm && (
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

function TaskHistoryPage({
  path,
  pending,
  page,
  retry,
  onUnlink,
  onPrevious,
  onNext,
  children,
}: {
  path: string;
  pending: boolean;
  page: number;
  retry: () => void;
  onUnlink: ((task: Task) => void) | null;
  onPrevious: () => void;
  onNext: (cursor: Cursor) => void;
  children: React.ReactNode;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const copy = text[locale];
  const {
    data: history,
    error,
    loading,
  } = useResource<WorkPartnerHistory>(path);
  if (error)
    return [401, 403, 404].includes(error.status) ? (
      <Alert>{copy.unavailable}</Alert>
    ) : (
      <ResourceError error={error} retry={retry} />
    );
  if (!history || loading) return <Loading />;

  const { next } = history;
  return (
    <>
      {children}
      {history.items.length ? (
        <ul className="work-stack" aria-label={copy.title}>
          {history.items.map((row) => (
            <li
              key={row.id}
              className="min-w-0 space-y-2 rounded border border-border p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <AppLink
                  className="text-link inline-flex min-h-11 items-center [overflow-wrap:anywhere]"
                  aria-label={`${copy.open} #${row.number} ${row.title}`}
                  href={`${hrefOf("work-tasks")}?task=${encodeURIComponent(row.id)}`}
                >
                  #{row.number} {row.title}
                </AppLink>
                <Badge>{copy.statuses[row.statusCategory]}</Badge>
                {row.archivedAt && <Badge>{copy.archived}</Badge>}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {copy.updated}{" "}
                  <time dateTime={row.updatedAt}>
                    {when(row.updatedAt, locale, project.timezone)}
                  </time>
                </span>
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
      {(next || page > 1) && (
        <div className="button-row">
          <Button
            type="button"
            variant="outline"
            disabled={pending || page === 1}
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
            disabled={pending || !next}
            onClick={() => next && onNext(next)}
          >
            {copy.next}
          </Button>
        </div>
      )}
    </>
  );
}
