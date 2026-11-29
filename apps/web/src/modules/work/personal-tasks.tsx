"use client";
import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Input,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { useMutation } from "@/lib/api";
import {
  send,
  workPath,
  type Member,
  type Task,
  type WorkSettings,
} from "./api";

export function PersonalTaskForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { project, locale } = useWorkspace();
  const de = locale === "de";
  const mutation = useMutation();
  return (
    <Modal title={de ? "Private Aufgabe" : "Private task"} onClose={onClose}>
      <form
        className="support-form work-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          void mutation.run(async () => {
            const task = await send<Task>(
              workPath(project.id, "/personal-tasks"),
              "POST",
              {
                title: data.get("title"),
                description: data.get("description"),
                dueDate: data.get("dueDate") || null,
              },
            );
            onCreated(task.id);
          });
        }}
      >
        <label>
          {de ? "Titel" : "Title"}
          <Input name="title" required maxLength={300} />
        </label>
        <label>
          {de ? "Private Notiz" : "Private note"}
          <Textarea name="description" maxLength={50000} />
        </label>
        <label>
          {de ? "Fällig am" : "Due date"}
          <Input type="date" name="dueDate" />
        </label>
        <Button type="submit" disabled={mutation.pending}>
          {de ? "Privat speichern" : "Save privately"}
        </Button>
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      </form>
    </Modal>
  );
}

export function RestrictedTask({
  task,
  teams,
  members,
  statuses,
  canWrite,
  onBack,
  onChanged,
}: {
  statuses: WorkSettings["workflow"]["statuses"];
  canWrite: boolean;
  task: Task;
  teams: WorkSettings["teams"];
  members: Member[];
  onBack: () => void;
  onChanged: () => void;
}) {
  const { project, locale } = useWorkspace();
  const de = locale === "de";
  const [teamKey, setTeam] = useState("");
  const [recipient, setRecipient] = useState("");
  const mutation = useMutation(onChanged);
  const team = teams.find((t) => t.key === teamKey);
  return (
    <article className="support-ticket work-task">
      <Button variant="ghost" onClick={onBack}>
        {de ? "Zurück" : "Back"}
      </Button>
      <h2>{task.title}</h2>
      <p>{task.description}</p>
      <p>
        {task.visibility === "personal"
          ? de
            ? "Nur für dich sichtbar"
            : "Only visible to you"
          : [
              teams.find((t) => t.key === task.teamKey)?.name,
              members.find((m) => m.userId === task.assigneeUserId)?.name,
            ]
              .filter(Boolean)
              .join(" · ")}
      </p>
      <label>
        Status
        <select
          value={task.status}
          disabled={!canWrite || mutation.pending}
          onChange={(e) => {
            const status = e.target.value;
            void mutation.run(() =>
              send(workPath(project.id, "/tasks/" + task.id), "PATCH", {
                expectedVersion: task.version,
                status,
              }),
            );
          }}
        >
          {statuses.map((s) => (
            <option value={s.key} key={s.key}>
              {s.label[locale]}
            </option>
          ))}
        </select>
      </label>
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      {task.handedOffTaskId && (
        <p>{de ? "An das Team übergeben" : "Handed off to the team"}</p>
      )}
      {task.visibility === "personal" && !task.handedOffTaskId && (
        <form
          className="support-form work-stack"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            void mutation.run(() =>
              send(
                workPath(project.id, `/personal-tasks/${task.id}/handoff`),
                "POST",
                {
                  title: data.get("title"),
                  description: data.get("description"),
                  teamKey,
                  assigneeUserId: recipient,
                  confirmed: true,
                },
              ),
            );
          }}
        >
          <h3>{de ? "Übergabe an ein Team" : "Hand off to a team"}</h3>
          <p>{project.name}</p>
          <label>
            Team
            <select
              required
              value={teamKey}
              onChange={(e) => {
                setTeam(e.target.value);
                setRecipient("");
              }}
            >
              <option value="">—</option>
              {teams.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {de ? "Verantwortlich" : "Assignee"}
            <select
              required
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
            >
              <option value="">—</option>
              {members
                .filter(
                  (m) =>
                    m.role !== "viewer" &&
                    team?.memberUserIds.includes(m.userId),
                )
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {de ? "Titel für das Team" : "Title to share"}
            <Input required name="title" maxLength={300} />
          </label>
          <label>
            {de ? "Text für das Team" : "Text to share"}
            <Textarea name="description" maxLength={50000} />
          </label>
          <Button type="submit" disabled={mutation.pending || !recipient}>
            {de
              ? "Diese Inhalte an das Team übergeben"
              : "Confirm handoff of these fields"}
          </Button>
        </form>
      )}
    </article>
  );
}
