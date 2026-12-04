"use client";

import { useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { ApiError, post, useResource, when } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import type {
  CrmPartnerNote,
  CrmPartnerNoteKind,
  CrmPartnerNotes,
} from "../../../../../packages/schemas/src/crm-partner-notes";

const kindLabels = {
  conversation: ["Gesprächsnotizen", "Conversation notes"],
  customer_internal: ["Interne Kundenhinweise", "Internal customer notes"],
  supplier_internal: ["Interne Lieferantennotizen", "Internal supplier notes"],
} as const;

type Cursor = NonNullable<CrmPartnerNotes["next"]>;

export function PartnerNotes({
  partnerId,
  kind,
  blocked,
}: {
  partnerId: string;
  kind: CrmPartnerNoteKind;
  blocked: boolean;
}) {
  const { project, locale } = useWorkspace();
  const german = locale === "de";
  const L = (de: string, en: string) => (german ? de : en);
  const [body, setBody] = useState("");
  const [occurredOn, setOccurredOn] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [redacting, setRedacting] = useState<CrmPartnerNote | null>(null);
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const locking = useRef(false);

  const cursor = cursors.at(-1);
  const params = new URLSearchParams({ kind });
  if (cursor) {
    params.set("afterCreatedAt", cursor.createdAt);
    params.set("afterId", cursor.id);
  }
  const base = `/projects/${project.id}/crm/partners/${partnerId}/notes`;
  const path = `${base}?${params}`;
  const resource = useResource<CrmPartnerNotes>(path);
  const page =
    resource.path === path && !resource.loading ? resource.data : null;
  const readError = resource.errorPath === path ? resource.error : null;

  async function mutate(action: () => Promise<void>) {
    if (locking.current) return;
    locking.current = true;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(
        reason instanceof ApiError && reason.status === 403
          ? L(
              "Die Berechtigung für diese Aktion fehlt.",
              "You lack permission for this action.",
            )
          : L(
              "Die Notiz konnte nicht gespeichert werden. Versuche es erneut.",
              "The note could not be saved. Try again.",
            ),
      );
    } finally {
      locking.current = false;
      setPending(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || !body.trim()) return;
    const input =
      kind === "conversation" ? { kind, body, occurredOn } : { kind, body };
    const key = JSON.stringify(input);
    if (attempt.current?.key !== key)
      attempt.current = { key, id: crypto.randomUUID() };
    const requestId = attempt.current.id;
    void mutate(async () => {
      await post<CrmPartnerNote>(base, { ...input, requestId });
      attempt.current = null;
      setBody("");
      setOccurredOn("");
      setCursors([null]);
      resource.refresh();
    });
  }

  function redact(noteId: string) {
    void mutate(async () => {
      await post<CrmPartnerNote>(`${base}/${noteId}/redact`, {});
      setRedacting(null);
      resource.refresh();
    });
  }

  if (readError) {
    return [401, 403, 404].includes(readError.status) ? (
      <Alert>
        {L("Notizen sind nicht verfügbar.", "Notes are unavailable.")}
      </Alert>
    ) : (
      <ResourceError error={readError} retry={resource.refresh} />
    );
  }

  return (
    <section
      aria-label={kindLabels[kind][german ? 0 : 1]}
      className="work-stack"
    >
      {blocked ? (
        <Alert>
          {L(
            "Für gesperrte Geschäftspartner können keine neuen Notizen erfasst werden.",
            "New notes are unavailable for blocked business partners.",
          )}
        </Alert>
      ) : (
        <form className="work-stack" onSubmit={save}>
          {kind === "conversation" && (
            <label className="grid gap-1">
              {L("Gesprächsdatum", "Conversation date")}
              <Input
                type="date"
                required
                min="0001-01-01"
                max="9999-12-31"
                value={occurredOn}
                disabled={pending}
                onChange={(event) => setOccurredOn(event.target.value)}
              />
            </label>
          )}
          <label className="grid gap-1">
            {L("Notiz", "Note")}
            <Textarea
              rows={3}
              maxLength={4000}
              required
              disabled={pending}
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />
          </label>
          <div className="button-row">
            <Button
              type="submit"
              disabled={
                pending ||
                !page ||
                !body.trim() ||
                (kind === "conversation" && !occurredOn)
              }
            >
              {L("Notiz speichern", "Save note")}
            </Button>
          </div>
        </form>
      )}
      {error && !redacting && <Alert kind="error">{error}</Alert>}
      {!page ? (
        <Loading />
      ) : page.items.length ? (
        <ul className="work-stack">
          {page.items.map((note) => (
            <li
              key={note.id}
              className="grid min-w-0 gap-2 rounded border border-border p-3"
            >
              {note.occurredOn && (
                <time dateTime={note.occurredOn}>
                  {new Intl.DateTimeFormat(locale, {
                    dateStyle: "medium",
                    timeZone: "UTC",
                  }).format(new Date(`${note.occurredOn}T00:00:00Z`))}
                </time>
              )}
              <p className="whitespace-pre-wrap break-words">
                {note.body ?? L("Inhalt entfernt", "Content removed")}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <time dateTime={note.createdAt}>
                  {when(note.createdAt, locale, project.timezone)}
                </time>
                {note.canRedact && (
                  <Button
                    variant="outline"
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      setError("");
                      setRedacting(note);
                    }}
                  >
                    {L("Notizinhalt entfernen", "Remove note content")}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={L("Keine Notizen erfasst.", "No recorded notes.")} />
      )}
      {page && (cursors.length > 1 || page.next) && (
        <div className="button-row">
          <Button
            type="button"
            variant="outline"
            disabled={pending || cursors.length === 1}
            onClick={() => setCursors((pages) => pages.slice(0, -1))}
          >
            {L("Vorherige Seite", "Previous page")}
          </Button>
          <span role="status">
            {L("Seite", "Page")} {cursors.length}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={pending || !page.next}
            onClick={() =>
              page.next && setCursors((pages) => [...pages, page.next])
            }
          >
            {L("Nächste Seite", "Next page")}
          </Button>
        </div>
      )}
      {redacting && (
        <Modal
          title={L("Notizinhalt entfernen?", "Remove note content?")}
          onClose={() => {
            if (!pending) {
              setRedacting(null);
              setError("");
            }
          }}
        >
          {error && <Alert kind="error">{error}</Alert>}
          <p>
            {L(
              "Der Inhalt wird aus der Geschäftspartnerakte entfernt. Der Zeitpunkt der Erfassung bleibt sichtbar.",
              "This removes the content from the business partner record and retains the creation date.",
            )}
          </p>
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={() => redact(redacting.id)}
          >
            {L("Inhalt entfernen", "Remove content")}
          </Button>
        </Modal>
      )}
    </section>
  );
}
