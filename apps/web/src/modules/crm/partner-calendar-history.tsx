"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Field,
  FieldLabel,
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
  calendarPartnerLinkInput,
  type CalendarPartnerHistory,
  type CalendarPartnerLink,
} from "../../../../../packages/schemas/src/calendar-partner-history";

type Cursor = NonNullable<CalendarPartnerHistory["next"]>;

const text = {
  de: {
    title: "Termine",
    unavailable: "Termine sind für dich in diesem Projekt nicht verfügbar.",
    empty: "Keine sichtbaren Termine verknüpft.",
    refresh: "Termine aktualisieren",
    input: "Terminlink oder Termin-ID",
    attach: "Termin verknüpfen",
    detach: "Verknüpfung entfernen",
    invalid:
      "Gib einen Link zu einem Termin in diesem Projekt oder die Termin-ID ein.",
    failed: "Die Terminverknüpfung konnte nicht geändert werden.",
    linked: "Termin verknüpft.",
    removed: "Verknüpfung entfernt.",
    confirm: "Der Termin bleibt im Kalender erhalten.",
    cancel: "Abbrechen",
    open: "Termin öffnen",
    previous: "Vorherige Seite",
    next: "Nächste Seite",
    page: "Seite",
  },
  en: {
    title: "Appointments",
    unavailable: "Meetings are unavailable to you in this project.",
    empty: "There are no visible linked meetings.",
    refresh: "Refresh meetings",
    input: "Meeting link or session ID",
    attach: "Link meeting",
    detach: "Remove link",
    invalid: "Enter a meeting link from this project or the session ID.",
    failed: "The meeting link could not be changed.",
    linked: "Meeting linked.",
    removed: "Link removed.",
    confirm: "The meeting stays in the calendar.",
    cancel: "Cancel",
    open: "Open meeting",
    previous: "Previous page",
    next: "Next page",
    page: "Page",
  },
};

export function PartnerCalendarHistory({
  partnerId,
  collapsible = false,
}: {
  partnerId: string;
  collapsible?: boolean;
}) {
  const { locale, project } = useWorkspace();
  const { modules } = useShell();
  const crm = modules.find(({ id }) => id === "crm");
  const calendar = modules.find(({ id }) => id === "collaboration");
  const available =
    crm &&
    moduleUsable(crm) &&
    accessReaches(crm.access, "editor") &&
    calendar &&
    moduleUsable(calendar);
  const [expanded, setExpanded] = useState(false);
  const copy = text[locale];

  const content = available ? (
    <CalendarHistory
      key={`${project.id}:${partnerId}:${calendar.access}:${crm.access}`}
      partnerId={partnerId}
    />
  ) : (
    <Alert>{copy.unavailable}</Alert>
  );

  return collapsible ? (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer px-5 py-3">
        {copy.title}
      </summary>
      {expanded && <div className="px-5 pb-5">{content}</div>}
    </details>
  ) : (
    <section aria-label={copy.title}>{content}</section>
  );
}

function CalendarHistory({ partnerId }: { partnerId: string }) {
  const { locale, project, revision } = useWorkspace();
  const copy = text[locale];
  const [visible, setVisible] = useState(true);
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const [refresh, setRefresh] = useState(0);
  const [status, setStatus] = useState("");
  const focus = useRef<HTMLDivElement>(null);
  const cursor = cursors.at(-1);
  const base = `/projects/${project.id}/collaboration/partners/${partnerId}`;
  const query = new URLSearchParams({ limit: "10" });
  if (cursor) {
    query.set("afterStartsAt", cursor.startsAt);
    query.set("afterId", cursor.id);
  }

  useEffect(() => {
    const changed = () => setVisible(document.visibilityState === "visible");
    changed();
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);

  function reload(message = "") {
    setStatus(message);
    setCursors([null]);
    setRefresh((value) => value + 1);
  }

  return (
    <div className="work-stack">
      <div>
        <Button type="button" variant="outline" onClick={() => reload()}>
          {copy.refresh}
        </Button>
      </div>
      {status && <p role="status">{status}</p>}
      <div ref={focus} tabIndex={-1} className="work-stack">
        {visible && (
          <CalendarHistoryPage
            key={`${query}:${revision}:${refresh}`}
            base={base}
            query={query.toString()}
            page={cursors.length}
            move={(next) => {
              focus.current?.focus();
              setCursors((pages) =>
                next ? [...pages, next] : pages.slice(0, -1),
              );
            }}
            changed={(message) => {
              focus.current?.focus();
              reload(message);
            }}
          />
        )}
      </div>
    </div>
  );
}

function CalendarHistoryPage({
  base,
  query,
  page,
  move,
  changed,
}: {
  base: string;
  query: string;
  page: number;
  move: (next?: Cursor) => void;
  changed: (message: string) => void;
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const copy = text[locale];
  const resource = useResource<CalendarPartnerHistory>(
    `${base}/history?${query}`,
  );
  const data = resource.data;
  const inputId = useId();
  const [entry, setEntry] = useState("");
  const [confirm, setConfirm] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const nativePath = hrefOf("collaboration");

  async function mutate(action: () => Promise<unknown>, message: string) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      await action();
      changed(message);
    } catch (reason) {
      setError(copy.failed);
      setConfirm(undefined);
      if (reason instanceof ApiError && [401, 403, 404].includes(reason.status))
        resource.refresh();
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  function attach(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    let sessionId: string | null = entry.trim();
    if (sessionId.includes("/")) {
      try {
        const url = new URL(sessionId, window.location.origin);
        sessionId =
          url.origin === window.location.origin && url.pathname === nativePath
            ? url.searchParams.get("session")
            : null;
      } catch {
        sessionId = null;
      }
    }
    const input = calendarPartnerLinkInput.safeParse({ sessionId });
    if (!input.success) {
      setError(copy.invalid);
      return;
    }
    void mutate(
      () => post<CalendarPartnerLink>(`${base}/sessions`, input.data),
      copy.linked,
    );
  }

  if (resource.error) {
    return [401, 403, 404].includes(resource.error.status) ? (
      <Alert>{copy.unavailable}</Alert>
    ) : (
      <ResourceError error={resource.error} retry={resource.refresh} />
    );
  }
  if (resource.loading || !data) return <Loading />;
  return (
    <>
      {data.canLink && (
        <form className="work-stack" onSubmit={attach}>
          <div className="flex flex-wrap items-end gap-2">
            <Field>
              <FieldLabel htmlFor={inputId}>{copy.input}</FieldLabel>
              <Input
                id={inputId}
                type="text"
                maxLength={1024}
                required
                disabled={pending}
                value={entry}
                onChange={(event) => setEntry(event.target.value)}
              />
            </Field>
            <Button type="submit" disabled={pending}>
              {copy.attach}
            </Button>
          </div>
        </form>
      )}
      {error && <Alert>{error}</Alert>}
      {data.items.length ? (
        <ul className="work-stack" aria-label={copy.title}>
          {data.items.map((row) => (
            <li
              key={row.id}
              className="min-w-0 space-y-2 rounded border border-border p-3"
            >
              <strong className="break-words">{row.title}</strong>
              <div>
                <time dateTime={row.startsAt}>
                  {when(row.startsAt, locale, row.timeZone)}
                </time>
                {" – "}
                <time dateTime={row.endsAt}>
                  {when(row.endsAt, locale, row.timeZone)}
                </time>
              </div>
              <div className="button-row">
                <AppLink
                  className="text-link"
                  href={`${nativePath}?session=${row.id}`}
                >
                  {copy.open}
                </AppLink>
                {row.canUnlink && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setConfirm(row.linkId)}
                    disabled={pending}
                  >
                    {copy.detach}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={copy.empty} />
      )}
      {(page > 1 || data.next) && (
        <div className="button-row">
          <Button
            type="button"
            variant="outline"
            disabled={page === 1 || pending}
            onClick={() => move()}
          >
            {copy.previous}
          </Button>
          <span aria-live="polite">
            {copy.page} {page}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={!data.next || pending}
            onClick={() => data.next && move(data.next)}
          >
            {copy.next}
          </Button>
        </div>
      )}
      {confirm && (
        <Modal
          title={copy.detach}
          onClose={() => !pending && setConfirm(undefined)}
        >
          <div className="work-stack">
            <p>{copy.confirm}</p>
            <div className="button-row">
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setConfirm(undefined)}
              >
                {copy.cancel}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={pending}
                onClick={() =>
                  void mutate(
                    () => remove(`${base}/sessions/${confirm}`),
                    copy.removed,
                  )
                }
              >
                {copy.detach}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
