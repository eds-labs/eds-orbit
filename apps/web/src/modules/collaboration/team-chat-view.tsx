"use client";
import { useEffect, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Textarea } from "@/components/ui/primitives";
import { api, ApiError, post, useResource } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import { useModuleAccess } from "@/platform/ui/module-access";
import { Form, Field, People, useWords } from "@/platform/ui/people-form";
import {
  modulePath,
  type ModuleMember as Member,
} from "@/platform/ui/module-access";
type Room = { id: string; title: string; kind: string; memberIds: string[] };
type Message = {
  id: string;
  sequence: number;
  body: string;
  authorId: string;
  taskId: string | null;
};
export function TeamChat({
  members,
  initial,
}: {
  members: Member[];
  initial: string | null;
}) {
  const { project, identity } = useWorkspace(),
    access = useModuleAccess("collaboration"),
    workAccess = useModuleAccess("work"),
    w = useWords();
  const base = modulePath(project.id, "collaboration"),
    rooms = useResource<{ items: Room[] }>(base + "/rooms");
  const [id, select] = useState(initial);
  const [messages, show] = useState<Message[]>([]),
    [connected, setConnected] = useState(false),
    [thread, setThread] = useState<Message | null>(null);
  const room = rooms.data?.items.find((r) => r.id === id),
    roomId = room?.id;
  const { refresh } = rooms;
  useEffect(() => {
    show([]);
    setConnected(false);
    setThread(null);
    if (!roomId) return;
    const events = new EventSource(
      "/api" + base + "/rooms/" + roomId + "/events",
    );
    events.onopen = () => setConnected(true);
    events.onmessage = (e) => {
      const item = JSON.parse(e.data) as Message;
      show((old) => (old.some((m) => m.id === item.id) ? old : [...old, item]));
    };
    let closed = false;
    events.onerror = () => {
      setConnected(false);
      void api(base + "/rooms/" + roomId + "/messages?after=2147483647").catch(
        (e) => {
          if (
            !closed &&
            e instanceof ApiError &&
            [401, 403, 404].includes(e.status)
          ) {
            events.close();
            show([]);
            refresh();
          }
        },
      );
    };
    return () => {
      closed = true;
      events.close();
    };
  }, [base, roomId, refresh]);
  const allowed = members.filter((m) => room?.memberIds.includes(m.userId));
  return (
    <section className="panel work-stack">
      <h2>Team-Chat</h2>
      {access.write && (
        <details>
          <summary>{w("Gespräch anlegen", "Start conversation")}</summary>
          <Form
            label={w("Gespräch erstellen", "Create conversation")}
            changed={refresh}
            submit={async (d) => {
              const result = await post<Room>(base + "/rooms", {
                title: d.get("title"),
                kind: d.get("kind"),
                memberIds: d.getAll("members"),
              });
              select(result.id);
            }}
          >
            <Field label={w("Name", "Name")} name="title" />
            <label>
              {w("Gesprächstyp", "Conversation type")}
              <select name="kind">
                <option value="channel">{w("Kanal", "Channel")}</option>
                <option value="direct">
                  {w("Direktnachricht", "Direct message")}
                </option>
              </select>
            </label>
            <People
              multiple
              members={members.filter((m) => m.userId !== identity.user.id)}
              label={w("Mitglieder", "Members")}
            />
          </Form>
        </details>
      )}
      <ResourceError error={rooms.error} retry={refresh} />
      <label>
        {w("Gespräch öffnen", "Open conversation")}
        <select value={id ?? ""} onChange={(e) => select(e.target.value)}>
          <option value="">—</option>
          {rooms.data?.items.map((r) => (
            <option key={r.id} value={r.id}>
              {r.title} · {r.kind}
            </option>
          ))}
        </select>
      </label>
      {room && (
        <>
          <h3>{room.title}</h3>
          {!connected && (
            <p>{w("Verbindung wird hergestellt", "Connecting")}</p>
          )}
          {connected &&
            messages.map((m) => (
              <article className="work-stack" id={"message-" + m.id} key={m.id}>
                <strong>
                  {members.find((p) => p.userId === m.authorId)?.name}
                </strong>
                <p>{m.body}</p>
                {access.write && (
                  <details>
                    <summary>
                      {w("Nachricht übergeben", "Hand off message")}
                    </summary>
                    {workAccess.write && (
                      <Form
                        label={w(
                          "In Work als Projektaufgabe bestätigen",
                          "Confirm as project task in Work",
                        )}
                        submit={async (d) => {
                          const task = await post<{ taskId: string }>(
                            base + "/messages/" + m.id + "/task",
                            { confirmed: true, title: d.get("title") },
                          );
                          show((old) =>
                            old.map((row) =>
                              row.id === m.id
                                ? { ...row, taskId: task.taskId }
                                : row,
                            ),
                          );
                        }}
                      >
                        <Field
                          label={w(
                            "Freigegebener Aufgabentitel",
                            "Task title to share",
                          )}
                          name="title"
                          maxLength={300}
                          defaultValue={m.body.slice(0, 300)}
                        />
                      </Form>
                    )}
                    {room.kind !== "thread" && (
                      <Button onClick={() => setThread(m)}>
                        Thread {w("eröffnen", "from message")}
                      </Button>
                    )}
                  </details>
                )}
                {m.taskId && (
                  <a
                    className="text-link"
                    href={"/p/" + project.id + "/work/tasks?task=" + m.taskId}
                  >
                    {w("Aufgabe öffnen", "Open task")}
                  </a>
                )}
              </article>
            ))}
          {thread && (
            <Form
              label={w("Thread anlegen", "Create thread")}
              changed={refresh}
              submit={async (d) => {
                const r = await post<Room>(base + "/rooms", {
                  kind: "thread",
                  title: d.get("title"),
                  memberIds: d.getAll("members"),
                  parentMessageId: thread.id,
                });
                select(r.id);
              }}
            >
              <Field name="title" label="Thread" />
              <People
                name="members"
                multiple
                members={allowed}
                label={w("Beteiligte", "Participants")}
              />
            </Form>
          )}
          {access.write && (
            <Form
              label={w("Nachricht senden", "Send message")}
              submit={(d) =>
                post(base + "/rooms/" + room.id + "/messages", {
                  body: d.get("body"),
                  mentionIds: d.getAll("members"),
                })
              }
            >
              <label>
                {w("Nachricht", "Message")}
                <Textarea name="body" required maxLength={8000} />
              </label>
              <People
                multiple
                members={allowed}
                label={w("Erwähnen", "Mention")}
              />
            </Form>
          )}
          <Form
            label={w("Gespräch verlassen", "Leave conversation")}
            changed={refresh}
            submit={async () => {
              await post(base + "/rooms/" + room.id + "/leave", {});
              select(null);
            }}
          />
        </>
      )}
      {!room && id && !rooms.loading && (
        <Alert>
          {w("Gespräch nicht verfügbar", "Conversation unavailable")}
        </Alert>
      )}
    </section>
  );
}
