"use client";
import styles from "@/platform/ui/operations.module.css";
import { useWorkspace } from "@/components/workspace-context";
import { Loading } from "@/components/ui/primitives";
import { post, useResource } from "@/lib/api";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import {
  ActionForm,
  formText as t,
  formNumber as n,
} from "@/platform/ui/action-form";
const iso = (value: string) => new Date(value).toISOString();
const local = (value: string) => {
  const d = new Date(value);
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};
type Attendance = {
  id: string;
  userId: string;
  startsAt: string;
  endsAt: string;
  minutes: number;
  scheduledMinutes: number;
  overtimeMinutes: number;
  version: number;
  breaks: Array<{ startsAt: string; endsAt: string }>;
};
type Correction = {
  id: string;
  userId: string;
  managerId: string;
  reason: string;
  state: string;
  before: { minutes: number };
  after: { minutes: number };
  decidedBy: string | null;
};
type Personnel = {
  admin: boolean;
  employees: Array<{
    id: string;
    userId: string;
    scheduledMinutes: number;
    personnel: { displayName: string };
  }>;
  attendance: Attendance[];
  corrections: Correction[];
  absences: Array<{
    id: string;
    userId: string;
    reason: string;
    state: string;
  }>;
};
export function PersonnelView() {
  const { project, locale, identity, isOwner } = useWorkspace(),
    de = locale === "de",
    L = (a: string, b: string) => (de ? a : b);
  const base = `/projects/${project.id}/hr`;
  const data = useResource<Personnel>(base),
    members = useResource<{ items: Array<{ userId: string; name: string }> }>(
      `/projects/${project.id}/hr/members`,
    );
  const opts =
    members.data?.items.map((m) => ({ value: m.userId, label: m.name })) ?? [];
  const act = async (path: string, body: unknown) => {
    await post(base + path, body);
    data.refresh();
  };
  if (data.loading) return <Loading />;
  if (data.error)
    return <ResourceError error={data.error} retry={data.refresh} />;
  if (!data.data) return null;
  const v = data.data;
  const shiftFields = [
    { name: "startsAt", label: L("Beginn", "Start"), type: "datetime-local" },
    { name: "endsAt", label: L("Ende", "End"), type: "datetime-local" },
    {
      name: "breakStart",
      label: L("Pause ab", "Break start"),
      type: "datetime-local",
      required: false,
    },
    {
      name: "breakEnd",
      label: L("Pause bis", "Break end"),
      type: "datetime-local",
      required: false,
    },
  ];
  const shift = (f: FormData) => ({
    startsAt: iso(t(f, "startsAt")),
    endsAt: iso(t(f, "endsAt")),
    breaks: t(f, "breakStart")
      ? [{ startsAt: iso(t(f, "breakStart")), endsAt: iso(t(f, "breakEnd")) }]
      : [],
  });
  return (
    <div className={`support-page ${styles.root}`}>
      <PageHead
        title={L("Personalzeit", "Attendance")}
        description={L(
          "Anwesenheit und genehmigte Korrekturen. Projektzeiten ordnen diese Arbeitszeit einzelnen Aufgaben zu.",
          "Attendance and approved corrections. Project time allocates this working time to individual tasks.",
        )}
      />
      <p>
        {L(
          "Eingaben in der Browser-Zeitzone",
          "Inputs use the browser time zone",
        )}
        : {Intl.DateTimeFormat().resolvedOptions().timeZone}
      </p>
      {isOwner && (
        <details className="panel">
          <summary>
            {L("HR-Verantwortung zuweisen", "Assign HR authority")}
          </summary>
          <p>
            {L(
              "Nur Organisations-Owner können eine HR-Verantwortung ausdrücklich vergeben. Projektrollen erteilen keinen Personalzugriff.",
              "Only organization owners can explicitly appoint an HR custodian. Project roles do not grant personnel access.",
            )}
          </p>
          <ActionForm
            title="hr-access"
            submit={L("HR-Zugriff speichern", "Save HR access")}
            fields={[
              { name: "userId", label: L("Mitglied", "Member"), options: opts },
              {
                name: "active",
                label: L("Zugriff", "Access"),
                options: [
                  { value: "true", label: L("Gewähren", "Grant") },
                  { value: "false", label: L("Entziehen", "Revoke") },
                ],
              },
              {
                name: "confirmed",
                type: "checkbox",
                label: L("HR-Verantwortung bestätigen", "Confirm HR authority"),
              },
            ]}
            onSubmit={(f) =>
              act("/access", {
                userId: t(f, "userId"),
                active: t(f, "active") === "true",
                confirmed: true,
              })
            }
          />
        </details>
      )}
      {v.admin && (
        <details className="panel">
          <summary>
            {L("Personalakte anlegen", "Create employee record")}
          </summary>
          <ActionForm
            title="employee"
            submit={L("Personalakte speichern", "Save employee record")}
            fields={[
              {
                name: "userId",
                label: L("Mitarbeitende Person", "Employee"),
                options: opts,
              },
              {
                name: "managerId",
                label: L("Genehmigende Person", "Approver"),
                options: opts,
              },
              { name: "name", label: L("Anzeigename", "Display name") },
              {
                name: "timeZone",
                label: L("Standort-Zeitzone", "Location time zone"),
                value: Intl.DateTimeFormat().resolvedOptions().timeZone,
              },
              {
                name: "scheduledMinutes",
                label: L("Sollzeit in Minuten", "Scheduled minutes"),
                type: "number",
                value: "480",
                min: 1,
              },
            ]}
            onSubmit={(f) =>
              act("/employees", {
                userId: t(f, "userId"),
                managerId: t(f, "managerId"),
                timeZone: t(f, "timeZone"),
                scheduledMinutes: n(f, "scheduledMinutes"),
                personnel: { displayName: t(f, "name"), notes: "" },
              })
            }
          />
        </details>
      )}
      {v.employees.some((e) => e.userId === identity.user.id) && (
        <details className="panel">
          <summary>{L("Anwesenheit erfassen", "Record attendance")}</summary>
          <ActionForm
            title="attendance"
            submit={L(
              "Abgeschlossene Schicht speichern",
              "Save completed shift",
            )}
            fields={shiftFields}
            onSubmit={(f) => act("/attendance", shift(f))}
          />
        </details>
      )}
      {v.attendance.map((a) => (
        <section className="panel work-stack" key={a.id}>
          <h2>{new Date(a.startsAt).toLocaleString(locale)}</h2>
          <p>
            {L("Soll / Ist / Saldo", "Scheduled / actual / balance")}:{" "}
            {a.scheduledMinutes} / {a.minutes} / {a.overtimeMinutes} min
          </p>
          {a.userId === identity.user.id && (
            <details>
              <summary>
                {L("Korrektur beantragen", "Request correction")}
              </summary>
              <ActionForm
                title="correction"
                submit={L("Zur Genehmigung einreichen", "Submit for approval")}
                fields={[
                  ...shiftFields.map((f) => ({
                    ...f,
                    value:
                      f.name === "startsAt"
                        ? local(a.startsAt)
                        : f.name === "endsAt"
                          ? local(a.endsAt)
                          : f.name === "breakStart" && a.breaks[0]
                            ? local(a.breaks[0].startsAt)
                            : f.name === "breakEnd" && a.breaks[0]
                              ? local(a.breaks[0].endsAt)
                              : "",
                  })),
                  { name: "reason", label: L("Begründung", "Reason") },
                ]}
                onSubmit={(f) =>
                  act(`/attendance/${a.id}/corrections`, {
                    expectedVersion: a.version,
                    shift: shift(f),
                    reason: t(f, "reason"),
                  })
                }
              />
            </details>
          )}
        </section>
      ))}
      {v.corrections.map((c) => (
        <section className="panel work-stack" key={c.id}>
          <h2>{L("Zeitkorrektur", "Time correction")}</h2>
          <p>
            {c.before.minutes} → {c.after.minutes} min · {c.state}
          </p>
          <p>{c.reason}</p>
          {c.state === "pending" &&
            c.userId !== identity.user.id &&
            (v.admin || c.managerId === identity.user.id) && (
              <ActionForm
                title="approve"
                submit={L("Entscheidung speichern", "Save decision")}
                fields={[
                  {
                    name: "approve",
                    label: L("Entscheidung", "Decision"),
                    options: [
                      { value: "true", label: L("Genehmigen", "Approve") },
                      { value: "false", label: L("Ablehnen", "Reject") },
                    ],
                  },
                ]}
                onSubmit={(f) =>
                  act(`/corrections/${c.id}/decide`, {
                    approve: t(f, "approve") === "true",
                  })
                }
              />
            )}
        </section>
      ))}
    </div>
  );
}
