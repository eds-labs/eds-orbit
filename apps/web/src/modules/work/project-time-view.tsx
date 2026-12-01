"use client";
import { useWorkspace } from "@/components/workspace-context";
import { post, useResource } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import { useWorkAccess } from "./shared";
import { workPath } from "./api";
import { Form, Field, useWords } from "@/platform/ui/people-form";
type Entry = {
  id: string;
  startsAt: string;
  minutes: number | null;
  version: number;
  approvedAt: string | null;
  userId: string;
};
export function ProjectTime({ taskId }: { taskId: string }) {
  const { project, locale, identity } = useWorkspace(),
    access = useWorkAccess(),
    w = useWords();
  const base = workPath(project.id, ""),
    task = base + "/tasks/" + taskId;
  const entries = useResource<{ items: Entry[] }>(task + "/time");
  const rows = entries.data?.items ?? [];
  return (
    <section className="panel work-stack">
      <h2>{w("Projektzeit", "Project time")}</h2>
      <p>
        {w(
          "Projektzeiten sind Arbeitszeit-Zuordnungen. Anwesenheit und Personalkorrekturen werden ausschließlich in Personal geführt.",
          "Project time allocates working time. Attendance and personnel corrections are recorded only in Personnel.",
        )}
      </p>
      <ResourceError error={entries.error} retry={entries.refresh} />
      {access.write && (
        <>
          <Form
            label={w("Timer starten", "Start timer")}
            submit={() => post(task + "/timer", {})}
            changed={entries.refresh}
          />
          <details>
            <summary>{w("Zeit manuell erfassen", "Add time manually")}</summary>
            <Form
              label={w("Zeit speichern", "Save time")}
              changed={entries.refresh}
              submit={(d) =>
                post(task + "/time", {
                  minutes: Number(d.get("minutes")),
                  startsAt: new Date(String(d.get("start"))).toISOString(),
                  billable: d.has("billable"),
                })
              }
            >
              <Field
                type="datetime-local"
                name="start"
                label={w("Beginn (Ortszeit)", "Start (local time)")}
              />
              <Field
                type="number"
                min={0}
                max={1440}
                name="minutes"
                label={w("Minuten", "Minutes")}
              />
              <label>
                <input type="checkbox" name="billable" defaultChecked />{" "}
                {w("Abrechenbar", "Billable")}
              </label>
            </Form>
          </details>
        </>
      )}
      {rows.map((e) => (
        <article className="work-stack" key={e.id}>
          <p>
            {new Date(e.startsAt).toLocaleString(locale)} ·{" "}
            {e.minutes === null
              ? w("Timer läuft", "Timer running")
              : e.minutes + " min"}{" "}
            · {e.approvedAt ? w("Freigegeben", "Approved") : w("Offen", "Open")}
          </p>
          {rows.some(
            (other) =>
              e.id !== other.id &&
              other.userId === e.userId &&
              +new Date(other.startsAt) <
                +new Date(e.startsAt) +
                  (e.minutes ?? (Date.now() - Date.parse(e.startsAt)) / 60000) *
                    60000 &&
              +new Date(e.startsAt) <
                (other.minutes === null
                  ? Date.now()
                  : Date.parse(other.startsAt) + other.minutes * 60000),
          ) && <p>{w("Überlappende Buchung", "Overlapping entry")}</p>}
          {e.userId === identity.user.id &&
            access.write &&
            (e.minutes === null ? (
              <Form
                label={w("Timer stoppen", "Stop timer")}
                changed={entries.refresh}
                submit={() =>
                  post(base + "/time/" + e.id + "/stop", {
                    expectedVersion: e.version,
                  })
                }
              />
            ) : (
              <details>
                <summary>{w("Korrigieren", "Correct")}</summary>
                <Form
                  label={w("Korrektur speichern", "Save correction")}
                  changed={entries.refresh}
                  submit={(d) =>
                    post(base + "/time/" + e.id + "/correct", {
                      expectedVersion: e.version,
                      minutes: Number(d.get("minutes")),
                      reason: d.get("reason"),
                    })
                  }
                >
                  <Field
                    label={w("Minuten", "Minutes")}
                    type="number"
                    min={0}
                    max={1440}
                    defaultValue={e.minutes}
                    name="minutes"
                  />
                  <Field label={w("Begründung", "Reason")} name="reason" />
                </Form>
              </details>
            ))}
          {access.owner && e.minutes !== null && !e.approvedAt && (
            <Form
              label={w("Minuten freigeben", "Approve minutes")}
              changed={entries.refresh}
              submit={() =>
                post(base + "/time/" + e.id + "/approve", {
                  expectedVersion: e.version,
                })
              }
            />
          )}
        </article>
      ))}
      <a href={"/api" + base + "/time.csv"} className="text-link">
        {w(
          "Freigegebene Projektminuten als CSV",
          "Export approved project minutes",
        )}
      </a>
    </section>
  );
}
