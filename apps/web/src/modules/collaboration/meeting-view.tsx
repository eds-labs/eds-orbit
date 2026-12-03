"use client";
import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Button, Textarea } from "@/components/ui/primitives";
import { useResource, post, put, patch } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import { AppLink } from "@/platform/ui/app-link";
import {
  modulePath,
  type ModuleMember as Member,
} from "@/platform/ui/module-access";
import { useModuleAccess } from "@/platform/ui/module-access";
import { Form, Field, People, useWords } from "@/platform/ui/people-form";
type Event = {
  id?: string;
  title?: string;
  startsAt: string;
  endsAt: string;
  timeZone?: string;
};
type Point = {
  id: string;
  title: string;
  taskId: string | null;
  closed: boolean;
  sessionId: string;
  dueDate: string;
  assigneeUserId: string;
};
type Minutes = {
  series: {
    id: string;
    title: string;
    timeZone: string;
    organizerId: string;
    agenda: string;
    participantIds: string[];
    busyReaderIds: string[];
    conferenceUrl: string | null;
  };
  session: {
    id: string;
    startsAt: string;
    acceptedIds: string[];
    declinedIds: string[];
    minutes: string;
    published: boolean;
  };
  decisions: Point[];
  carried: Point[];
};
export function Meetings({
  members,
  initial,
}: {
  members: Member[];
  initial: string | null;
}) {
  const { project, locale, identity } = useWorkspace(),
    w = useWords(),
    access = useModuleAccess("collaboration"),
    workAccess = useModuleAccess("work");
  const base = modulePath(project.id, "collaboration");
  const [id, select] = useState(initial);
  const events = useResource<{ items: Event[] }>(base + "/calendar");
  const minutes = useResource<Minutes>(id ? base + "/sessions/" + id : null);
  const p = minutes.path === base + "/sessions/" + id ? minutes.data : null;
  const changed = () => {
    events.refresh();
    minutes.refresh();
  };
  return (
    <section className="panel work-stack">
      <h2>Jour fixe</h2>
      {access.write && (
        <details>
          <summary>
            {w("Wöchentliche Serie anlegen", "Create weekly series")}
          </summary>
          <Form
            label={w("Zwei Sitzungen einladen", "Invite to two sessions")}
            changed={events.refresh}
            submit={async (d) => {
              const result = await post<{ sessions: { id: string }[] }>(
                base + "/meeting-series",
                {
                  title: d.get("title"),
                  firstLocal: d.get("first"),
                  durationMinutes: Number(d.get("duration")),
                  timeZone: d.get("zone"),
                  agenda: d.get("agenda"),
                  ...(d.get("conferenceUrl")
                    ? { conferenceUrl: d.get("conferenceUrl") }
                    : {}),
                  participantIds: d.getAll("members"),
                  busyReaderIds: d.getAll("busy"),
                },
              );
              select(result.sessions[0]!.id);
            }}
          >
            <Field
              label={w("Titel", "Title")}
              name="title"
              defaultValue="Jour fixe"
            />
            <Field
              label={w("Erste Sitzung", "First session")}
              type="datetime-local"
              name="first"
            />
            <Field
              label={w("Zeitzone", "Time zone")}
              name="zone"
              defaultValue={project.timezone || "Europe/Berlin"}
            />
            <Field
              label={w("Dauer in Minuten", "Duration in minutes")}
              name="duration"
              type="number"
              min={1}
              max={1440}
              defaultValue={30}
            />
            <Field
              name="conferenceUrl"
              type="url"
              required={false}
              label={w("Konferenzlink", "Conference link")}
            />
            <label>
              Agenda
              <Textarea name="agenda" />
            </label>
            <People
              multiple
              members={members}
              label={w("Teilnehmende", "Participants")}
            />
            <People
              multiple
              name="busy"
              members={members}
              label={w("Nur Belegung teilen", "Share availability only")}
            />
          </Form>
        </details>
      )}
      <a className="text-link" href={"/api" + base + "/calendar.ics"}>
        {w("Kalender als ICS", "Export calendar as ICS")}
      </a>
      <ResourceError error={events.error} retry={events.refresh} />
      <ul className="support-rows">
        {events.data?.items.map((e, i) => (
          <li key={e.id ?? i}>
            {new Date(e.startsAt).toLocaleString(locale, {
              timeZone: e.timeZone ?? project.timezone,
            })}{" "}
            ·{" "}
            {e.id ? (
              <Button variant="ghost" onClick={() => select(e.id!)}>
                {e.title}
              </Button>
            ) : (
              w("Belegt", "Busy")
            )}
          </li>
        ))}
      </ul>
      <ResourceError error={minutes.error} retry={minutes.refresh} />
      {p && (
        <article className="work-stack" key={p.session.id}>
          <h3>
            {p.series.title} · {w("Protokoll", "Minutes")}
          </h3>
          {identity.user.id === p.series.organizerId && access.write && (
            <AppLink
              className="text-link"
              href={`/p/${project.id}/collaboration?session=${p.session.id}`}
            >
              {w("Direktlink zum Termin", "Direct link to this meeting")}
            </AppLink>
          )}
          <p>{p.series.agenda}</p>
          {p.series.conferenceUrl && (
            <a className="text-link" href={p.series.conferenceUrl}>
              {w("Konferenz öffnen", "Open conference")}
            </a>
          )}
          <div className="support-controls">
            {[true, false].map((accept) => (
              <Form
                key={String(accept)}
                label={
                  accept ? w("Zusagen", "Accept") : w("Absagen", "Decline")
                }
                submit={() =>
                  put(base + "/sessions/" + id + "/rsvp", { accept })
                }
                changed={changed}
              />
            ))}
          </div>
          <p>
            {w("Zusagen", "Accepted")}: {p.session.acceptedIds.length} ·{" "}
            {w("Absagen", "Declined")}: {p.session.declinedIds.length}
          </p>
          <p>
            {p.session.published
              ? w("Protokoll freigegeben", "Published minutes")
              : w("Protokollentwurf", "Draft minutes")}
          </p>
          <p>{p.session.minutes}</p>
          {access.write && identity.user.id === p.series.organizerId && (
            <details>
              <summary>{w("Sitzung bearbeiten", "Edit session")}</summary>
              <Form
                label={w("Speichern", "Save")}
                changed={changed}
                submit={(d) =>
                  patch(base + "/sessions/" + id, {
                    minutes: d.get("minutes"),
                    published: d.has("published"),
                    ...(d.get("move") ? { startsLocal: d.get("move") } : {}),
                  })
                }
              >
                <label>
                  {w("Protokolltext", "Minutes")}
                  <Textarea name="minutes" defaultValue={p.session.minutes} />
                </label>
                <label>
                  <input
                    type="checkbox"
                    name="published"
                    defaultChecked={p.session.published}
                  />{" "}
                  {w("Freigegeben", "Published")}
                </label>
                <Field
                  label={w(
                    "Einzeltermin verschieben",
                    "Reschedule this occurrence",
                  )}
                  type="datetime-local"
                  name="move"
                  required={false}
                />
              </Form>
              <Form
                label={w("Kalenderfreigaben speichern", "Save calendar access")}
                changed={changed}
                submit={(d) =>
                  put(base + "/meeting-series/" + p.series.id + "/access", {
                    participantIds: d.getAll("members"),
                    busyReaderIds: d.getAll("busy"),
                  })
                }
              >
                <People
                  multiple
                  members={members}
                  selected={p.series.participantIds}
                  label={w("Teilnehmende", "Participants")}
                />
                <People
                  multiple
                  name="busy"
                  members={members}
                  selected={p.series.busyReaderIds}
                  label={w("Nur Belegung teilen", "Share availability only")}
                />
              </Form>
            </details>
          )}
          {access.write && (
            <Form
              label={w("Beschluss festhalten", "Record decision")}
              changed={changed}
              submit={(d) =>
                post(base + "/sessions/" + id + "/decisions", {
                  title: d.get("title"),
                  assigneeUserId: d.get("assignee"),
                  dueDate: d.get("due"),
                })
              }
            >
              <Field
                label={w("Beschluss für Work", "Decision for Work")}
                name="title"
                maxLength={300}
              />
              <People
                name="assignee"
                members={members.filter((m) => m.role !== "viewer")}
                label={w("Verantwortlich", "Assignee")}
              />
              <Field
                label={w("Fällig am", "Due date")}
                type="date"
                name="due"
              />
            </Form>
          )}
          {[...p.decisions, ...p.carried].map((point) => (
            <div id={"decision-" + point.id} key={point.id}>
              <strong>{point.title}</strong> · {point.dueDate.slice(0, 10)} ·{" "}
              {members.find((m) => m.userId === point.assigneeUserId)?.name}
              {point.sessionId !== id && (
                <Button variant="ghost" onClick={() => select(point.sessionId)}>
                  {w("Vorheriges Protokoll", "Previous minutes")}
                </Button>
              )}
              {point.taskId ? (
                <AppLink
                  className="text-link"
                  href={"/p/" + project.id + "/work/tasks?task=" + point.taskId}
                >
                  {w("Work-Aufgabe öffnen", "Open Work task")}
                </AppLink>
              ) : (
                access.write &&
                workAccess.write &&
                p.session.published && (
                  <Form
                    label={w(
                      "Als Projektaufgabe bestätigen",
                      "Confirm as project task",
                    )}
                    submit={() =>
                      post(base + "/decisions/" + point.id, { confirmed: true })
                    }
                    changed={changed}
                  />
                )
              )}
              {access.write && (
                <Form
                  label={
                    point.closed
                      ? w("Wieder öffnen", "Reopen")
                      : w("Punkt abschließen", "Close item")
                  }
                  submit={() =>
                    post(base + "/decisions/" + point.id, {
                      closed: !point.closed,
                    })
                  }
                  changed={changed}
                />
              )}
            </div>
          ))}
        </article>
      )}
    </section>
  );
}
