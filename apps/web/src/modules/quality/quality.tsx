"use client";
import styles from "@/platform/ui/operations.module.css";
import { useModuleAccess } from "@/platform/ui/module-access";
import { useWorkspace } from "@/components/workspace-context";
import { Loading } from "@/components/ui/primitives";
import { post, useResource } from "@/lib/api";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { ActionForm, formText as t } from "@/platform/ui/action-form";
type Revision = {
  id: string;
  instructionKey: string;
  number: number;
  title: string;
  text: string;
  steps: Array<{ key: string; label: string }>;
  documentNumber: number;
  fileSha256: string;
};
type Measure = {
  id: string;
  taskId: string | null;
  title: string;
  cause: string;
  completedAt: string | null;
  completedBy: string | null;
  effectivenessAt: string | null;
  effectivenessEvidence: string | null;
};
type Check = {
  id: string;
  inspectorId: string;
  revision: Revision;
  completedAt: string | null;
  version: number;
  measures: Measure[];
  results: Array<{ stepKey: string; passed: boolean; evidence: string }>;
};
export function QualityView() {
  const { owner: isOwner, write } = useModuleAccess("quality");
  const { project, locale, identity } = useWorkspace(),
    de = locale === "de",
    L = (a: string, b: string) => (de ? a : b);
  const base = `/projects/${project.id}/quality`;
  const data = useResource<{ instructions: Revision[]; checks: Check[] }>(base),
    members = useResource<{ items: Array<{ userId: string; name: string }> }>(
      `/projects/${project.id}/quality/members`,
    ),
    docs = useResource<{
      documents: Array<{
        id: string;
        title: string;
        versions: Array<{ number: number; released: boolean }>;
      }>;
    }>(isOwner ? `/projects/${project.id}/crm/clients` : null);
  const act = async (path: string, body: unknown = {}) => {
    await post(base + path, body);
    data.refresh();
  };
  if (data.loading) return <Loading />;
  if (data.error)
    return <ResourceError error={data.error} retry={data.refresh} />;
  const instructions = data.data?.instructions ?? [],
    unique = [
      ...new Map(instructions.map((r) => [r.instructionKey, r])).values(),
    ];
  return (
    <div className={`support-page ${styles.root}`}>
      <PageHead
        title={L("Qualität", "Quality")}
        description={L(
          "Freigegebene Anweisung, Prüfergebnis, Korrekturmaßnahme und separate Wirksamkeitsprüfung.",
          "Released instruction, inspection result, corrective action and separate effectiveness review.",
        )}
      />
      {isOwner && (
        <details className="panel">
          <summary>
            {L("Anweisungsrevision freigeben", "Release instruction revision")}
          </summary>
          <ActionForm
            title="instruction"
            submit={L(
              "Qualitätsanweisung freigeben",
              "Release quality instruction",
            )}
            fields={[
              {
                name: "instructionKey",
                label: L("Anweisungskennung", "Instruction key"),
              },
              { name: "title", label: L("Titel", "Title") },
              {
                name: "text",
                label: L("Freizugebender Wortlaut", "Text to release"),
                type: "textarea",
              },
              {
                name: "document",
                label: L("Dokumentfassung", "Document revision"),
                options:
                  docs.data?.documents.flatMap((d) =>
                    d.versions
                      .filter((v) => v.released)
                      .map((v) => ({
                        value: d.id + ":" + v.number,
                        label: d.title + " · V" + v.number,
                      })),
                  ) ?? [],
              },
              { name: "step", label: L("Prüfschritt", "Inspection step") },
              {
                name: "validFrom",
                label: L("Gültig ab", "Valid from"),
                type: "datetime-local",
              },
              {
                name: "confirmed",
                type: "checkbox",
                label: L(
                  "Wortlaut und Prüfschritte für die Qualitätsprüfung freigeben.",
                  "Release text and steps for quality inspections.",
                ),
              },
            ]}
            onSubmit={(f) => {
              const [documentId, number] = t(f, "document").split(":");
              return act("/instructions", {
                instructionKey: t(f, "instructionKey"),
                title: t(f, "title"),
                text: t(f, "text"),
                documentId,
                documentNumber: Number(number),
                steps: [{ key: "inspection", label: t(f, "step") }],
                validFrom: new Date(t(f, "validFrom")).toISOString(),
                confirmed: true,
              });
            }}
          />
        </details>
      )}
      {write && (
        <section className="panel">
          <ActionForm
            title="start-check"
            submit={L("Prüfung starten", "Start inspection")}
            fields={[
              {
                name: "instructionKey",
                label: L("Anweisung", "Instruction"),
                options: unique.map((r) => ({
                  value: r.instructionKey,
                  label: r.title,
                })),
              },
            ]}
            onSubmit={(f) => act("/checks", Object.fromEntries(f))}
          />
        </section>
      )}
      {data.data?.checks.map((c) => (
        <section className="panel work-stack" key={c.id}>
          <h2>
            {c.revision.title} · V{c.revision.number}
          </h2>
          <p>{c.revision.text}</p>
          <a className="text-link" href={`/api${base}/checks/${c.id}/export`}>
            {L("Auditexport herunterladen", "Download audit export")}
          </a>
          <p>
            {L("Gebundene Dokumentfassung", "Pinned document revision")}: V
            {c.revision.documentNumber}
          </p>
          {write && !c.completedAt && c.inspectorId === identity.user.id && (
            <ActionForm
              title="check"
              submit={L("Prüfung abschließen", "Complete inspection")}
              fields={[
                ...c.revision.steps.flatMap((s) => [
                  {
                    name: s.key + "_pass",
                    label: s.label,
                    options: [
                      { value: "true", label: L("Bestanden", "Passed") },
                      { value: "false", label: L("Abweichung", "Failed") },
                    ],
                  },
                  {
                    name: s.key + "_evidence",
                    label: L("Nachweis", "Evidence"),
                  },
                  {
                    name: s.key + "_cause",
                    label: L("Ursache bei Abweichung", "Cause when failed"),
                    required: false,
                  },
                  {
                    name: s.key + "_action",
                    label: L("Maßnahme bei Abweichung", "Action when failed"),
                    required: false,
                  },
                ]),
                {
                  name: "assignee",
                  label: L("Verantwortlich für Maßnahmen", "Action assignee"),
                  options:
                    members.data?.items.map((m) => ({
                      value: m.userId,
                      label: m.name,
                    })) ?? [],
                },
                {
                  name: "due",
                  label: L("Maßnahmenfrist", "Action due date"),
                  type: "date",
                },
                {
                  name: "confirmed",
                  type: "checkbox",
                  label: L(
                    "Ergebnisse und freizugebenden Maßnahmentext geprüft.",
                    "Results and action text to share have been reviewed.",
                  ),
                },
              ]}
              onSubmit={(f) =>
                act(`/checks/${c.id}/complete`, {
                  expectedVersion: c.version,
                  confirmed: true,
                  results: c.revision.steps.map((s) => ({
                    stepKey: s.key,
                    passed: t(f, s.key + "_pass") === "true",
                    evidence: t(f, s.key + "_evidence"),
                    cause: t(f, s.key + "_cause"),
                    actionTitle: t(f, s.key + "_action"),
                    assigneeUserId: t(f, "assignee"),
                    dueDate: t(f, "due"),
                  })),
                })
              }
            />
          )}{" "}
          {c.results.map((r) => (
            <p key={r.stepKey}>
              {r.passed ? L("Bestanden", "Passed") : L("Abweichung", "Failed")}{" "}
              · {r.evidence}
            </p>
          ))}
          {c.measures.map((m) => (
            <article className="panel work-stack" key={m.id}>
              <strong>{m.title}</strong>
              <p>{m.cause}</p>
              {m.taskId && (
                <a
                  className="text-link"
                  href={`/p/${project.id}/work/tasks?task=${m.taskId}`}
                >
                  {L("Work-Maßnahme öffnen", "Open Work action")}
                </a>
              )}
              {!m.completedAt ? (
                write && (
                  <ActionForm
                    title="completed"
                    fields={[]}
                    submit={L(
                      m.taskId
                        ? "Umsetzung nach Work-Abschluss bestätigen"
                        : "Umsetzung bestätigen",
                      m.taskId
                        ? "Confirm implementation after Work completion"
                        : "Confirm implementation",
                    )}
                    onSubmit={() => act(`/measures/${m.id}/complete`)}
                  />
                )
              ) : (
                <p>{L("Umsetzung bestätigt", "Implementation confirmed")}</p>
              )}
              {write &&
                m.completedAt &&
                !m.effectivenessAt &&
                m.completedBy !== identity.user.id && (
                  <ActionForm
                    title="effectiveness"
                    submit={L(
                      "Wirksamkeit separat bestätigen",
                      "Confirm effectiveness separately",
                    )}
                    fields={[
                      {
                        name: "evidence",
                        label: L(
                          "Nachweis der Wirksamkeitsprüfung",
                          "Effectiveness review evidence",
                        ),
                        type: "textarea",
                      },
                      {
                        name: "confirmed",
                        type: "checkbox",
                        label: L(
                          "Unabhängige Nachprüfung durchgeführt.",
                          "Independent follow-up inspection performed.",
                        ),
                      },
                    ]}
                    onSubmit={(f) =>
                      act(`/measures/${m.id}/effectiveness`, {
                        evidence: t(f, "evidence"),
                        confirmed: true,
                      })
                    }
                  />
                )}{" "}
              {m.effectivenessAt && (
                <p>
                  {L("Wirksamkeit bestätigt", "Effectiveness confirmed")}:{" "}
                  {m.effectivenessEvidence}
                </p>
              )}
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}
