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
import { financePath } from "./api";
type Contract = {
  id: string;
  title: string;
  version: number;
  activeRevisionId: string;
  responsibleId: string;
  revisions: Array<{
    id: string;
    number: number;
    deadlineAt: string;
    timeZone: string;
    reminderState: string;
    wording: string;
    documentNumber: number | null;
  }>;
};
type Subscription = {
  id: string;
  contractId: string;
  product: string;
  seatLimit: number;
  currency: string;
  unitNet: string;
};
type Overview = {
  contracts: Contract[];
  subscriptions: Subscription[];
  seats: Array<{
    id: string;
    subscriptionId: string;
    holderId: string;
    returnedAt: string | null;
  }>;
  drafts: Array<{
    id: string;
    period: string;
    snapshot: { net: string; quantity: number; currency: string };
  }>;
};
export function ContractsView() {
  const { project, locale, identity } = useWorkspace(),
    de = locale === "de",
    L = (a: string, b: string) => (de ? a : b);
  const base = financePath(project.id);
  const data = useResource<Overview>(base + "/contracts");
  const clients = useResource<{
    companies: Array<{ id: string; name: string }>;
    documents: Array<{
      id: string;
      title: string;
      versions: Array<{ number: number; released: boolean }>;
    }>;
    categories: Array<{ id: string; name: string; kind: string }>;
    settings: { currencies: string[] };
  }>(base + "/contracts/context");
  const act = async (path: string, body: unknown) => {
    await post(base + path, body);
    data.refresh();
    clients.refresh();
  };
  if (data.loading) return <Loading />;
  if (data.error)
    return <ResourceError error={data.error} retry={data.refresh} />;
  if (!data.data) return null;
  const v = data.data;
  return (
    <div className={`support-page ${styles.root}`}>
      <PageHead
        title={L(
          "Verträge und verwaltete Lizenzen",
          "Contracts and managed licenses",
        )}
        description={L(
          "Freigegebene Fassungen, Vertragsfristen, Lizenzplätze und Abrechnungsperioden.",
          "Released revisions, deadlines, seats and billing periods.",
        )}
      />
      <details className="panel">
        <summary>{L("Vertrag anlegen", "Create contract")}</summary>
        <ActionForm
          title="contract"
          submit={L("Vertrag speichern", "Save contract")}
          fields={[
            { name: "title", label: L("Titel", "Title") },
            {
              name: "companyId",
              label: L("Vertragspartei", "Contract party"),
              options:
                clients.data?.companies.map((c) => ({
                  value: c.id,
                  label: c.name,
                })) ?? [],
            },
            {
              name: "kind",
              label: L("Vertragsart", "Contract type"),
              options: [
                { value: "supplier", label: L("Lieferant", "Supplier") },
                { value: "customer", label: L("Kunde", "Customer") },
              ],
            },
          ]}
          onSubmit={(f) =>
            act("/contracts", {
              ...Object.fromEntries(f),
              responsibleId: identity.user.id,
              readerIds: [identity.user.id],
            })
          }
        />
      </details>
      {v.contracts.map((c) => (
        <section className="panel work-stack" key={c.id}>
          <h2>{c.title}</h2>
          {c.revisions.map((r) => (
            <article key={r.id}>
              <h3>
                {L("Fassung", "Revision")} {r.number} ·{" "}
                {r.id === c.activeRevisionId
                  ? L("Gültig", "Current")
                  : L("Ersetzt", "Superseded")}
              </h3>
              <p>
                {new Date(r.deadlineAt).toLocaleString(locale, {
                  timeZone: r.timeZone,
                })}{" "}
                · {r.timeZone} · {r.reminderState}
              </p>
              <p>{r.wording}</p>
            </article>
          ))}
          {c.responsibleId === identity.user.id && (
            <details>
              <summary>{L("Nachtrag freigeben", "Approve amendment")}</summary>
              <ActionForm
                title="amendment"
                submit={L(
                  "Fassung freigeben und frühere Erinnerung ersetzen",
                  "Approve revision and replace previous reminder",
                )}
                fields={[
                  {
                    name: "document",
                    required: false,
                    label: L(
                      "Freigegebene Dokumentfassung",
                      "Released document revision",
                    ),
                    options: [
                      {
                        value: "",
                        label: L(
                          "Ohne Dokumentanlage",
                          "No document attachment",
                        ),
                      },
                      ...(clients.data?.documents.flatMap((d) =>
                        d.versions
                          .filter((v) => v.released)
                          .map((v) => ({
                            value: d.id + ":" + v.number,
                            label: d.title + " · V" + v.number,
                          })),
                      ) ?? []),
                    ],
                  },
                  {
                    name: "wording",
                    label: L(
                      "Bestätigte Fristklausel",
                      "Confirmed deadline clause",
                    ),
                    type: "textarea",
                  },
                  {
                    name: "deadlineLocal",
                    label: L("Frist (Ortszeit)", "Deadline (local time)"),
                    type: "datetime-local",
                  },
                  {
                    name: "timeZone",
                    label: L("Zeitzone", "Time zone"),
                    value: Intl.DateTimeFormat().resolvedOptions().timeZone,
                  },
                  {
                    name: "confirmed",
                    type: "checkbox",
                    label: L(
                      "Vertragstext und Frist bestätigen; eine gewählte Anlage wird auf den Vertragsleserkreis begrenzt.",
                      "Confirm contract text and deadline; an attached document is restricted to the contract audience.",
                    ),
                  },
                ]}
                onSubmit={(f) => {
                  const [documentId, number] = t(f, "document").split(":");
                  return act(`/contracts/${c.id}/revisions`, {
                    version: c.version,
                    documentId: documentId || null,
                    documentNumber: documentId ? Number(number) : null,
                    wording: t(f, "wording"),
                    deadlineLocal: t(f, "deadlineLocal"),
                    timeZone: t(f, "timeZone"),
                    confirmed: true,
                  });
                }}
              />
            </details>
          )}
          {c.activeRevisionId && (
            <details>
              <summary>{L("Abo erfassen", "Add subscription")}</summary>
              <ActionForm
                title="subscription"
                submit={L("Abo speichern", "Save subscription")}
                fields={[
                  { name: "product", label: L("Produkt", "Product") },
                  {
                    name: "direction",
                    label: L("Richtung", "Direction"),
                    options: [
                      { value: "sale", label: L("Verkauf", "Sale") },
                      { value: "purchase", label: L("Einkauf", "Purchase") },
                    ],
                  },
                  {
                    name: "currency",
                    label: L("Währung", "Currency"),
                    value: "EUR",
                    options: (
                      clients.data?.settings.currencies ?? ["EUR", "USD"]
                    ).map((value) => ({ value, label: value })),
                  },
                  {
                    name: "unitNet",
                    label: L("Nettopreis pro Platz", "Net price per seat"),
                    value: "10.00",
                  },
                  {
                    name: "tax",
                    label: L("Steuer (%)", "Tax (%)"),
                    type: "number",
                    step: "0.01",
                    value: "19",
                  },
                  {
                    name: "seatLimit",
                    label: L("Platzlimit", "Seat limit"),
                    type: "number",
                    min: 1,
                    value: "10",
                  },
                  {
                    name: "intervalMonths",
                    label: L("Intervall in Monaten", "Interval in months"),
                    type: "number",
                    min: 1,
                    max: 12,
                    value: "1",
                  },
                  {
                    name: "startsOn",
                    label: L("Vertragsbeginn", "Start date"),
                    type: "date",
                  },
                  {
                    name: "categoryId",
                    required: false,
                    label: L("Finanzkategorie", "Finance category"),
                    options:
                      clients.data?.categories.map((x) => ({
                        value: x.id,
                        label: x.name,
                      })) ?? [],
                  },
                ]}
                onSubmit={(f) =>
                  act("/subscriptions", {
                    contractId: c.id,
                    revisionId: c.activeRevisionId,
                    product: t(f, "product"),
                    direction: t(f, "direction"),
                    currency: t(f, "currency"),
                    unitNet: t(f, "unitNet"),
                    taxBasisPoints: Math.round(n(f, "tax") * 100),
                    seatLimit: n(f, "seatLimit"),
                    intervalMonths: n(f, "intervalMonths"),
                    startsOn: t(f, "startsOn"),
                    categoryId: t(f, "categoryId") || null,
                  })
                }
              />
            </details>
          )}
        </section>
      ))}
      {v.subscriptions.map((s) => (
        <section className="panel work-stack" key={s.id}>
          <h2>{s.product}</h2>
          <p>
            {
              v.seats.filter((x) => x.subscriptionId === s.id && !x.returnedAt)
                .length
            }{" "}
            / {s.seatLimit} · {s.unitNet} {s.currency}
          </p>
          <ActionForm
            title="seat"
            submit={L("Lizenzplatz zuweisen", "Assign seat")}
            fields={[
              { name: "holderId", label: L("Lizenznutzer", "License holder") },
            ]}
            onSubmit={(f) =>
              act(`/subscriptions/${s.id}/seats`, Object.fromEntries(f))
            }
          />
          {v.seats
            .filter((x) => x.subscriptionId === s.id && !x.returnedAt)
            .map((x) => (
              <ActionForm
                key={x.id}
                title={x.holderId}
                submit={L("Lizenzplatz zurücknehmen", "Return seat")}
                fields={[]}
                onSubmit={() =>
                  act(`/subscriptions/${s.id}/return`, { seatId: x.id })
                }
              >
                <p>{x.holderId}</p>
              </ActionForm>
            ))}
          <ActionForm
            title="period"
            submit={L("Rechnungsentwurf für Periode", "Draft period invoice")}
            fields={[
              {
                name: "period",
                label: L("Abrechnungsmonat", "Billing month"),
                type: "month",
              },
            ]}
            onSubmit={(f) =>
              act(`/subscriptions/${s.id}/periods`, Object.fromEntries(f))
            }
          />
        </section>
      ))}
      <section className="panel">
        <h2>{L("Rechnungsentwürfe", "Invoice drafts")}</h2>
        {v.drafts.map((d) => (
          <p key={d.id}>
            {d.period} · {d.snapshot.quantity} × · {d.snapshot.net}{" "}
            {d.snapshot.currency}
          </p>
        ))}
      </section>
    </div>
  );
}
