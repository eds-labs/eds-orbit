"use client";
import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { post, useResource } from "@/lib/api";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import {
  ActionForm,
  formText as t,
  formNumber as n,
  type ActionField,
} from "@/platform/ui/action-form";
import styles from "@/platform/ui/operations.module.css";
import { financePath } from "./api";
import { useFinanceAccess } from "./access";
import { shippingText } from "@/platform/ui/customer-shipping-text";
type Management = {
  members: Array<{
    id: string;
    email: string;
    companyId: string;
    redeemedAt: string | null;
    revokedAt: string | null;
  }>;
  contacts: Array<{ id: string; name: string; email: string }>;
  grants: Array<{
    id: string;
    memberId: string;
    documentVersionId: string | null;
    offerId: string | null;
    shipmentId: string | null;
    returnCaseId: string | null;
    revokedAt: string | null;
  }>;
  targets: Array<{
    id: string;
    kind: string;
    companyId: string;
    title: string;
  }>;
};
export function CustomerAccessView() {
  const { project, locale, isOwner } = useWorkspace(),
    de = locale === "de",
    L = (a: string, b: string) => (de ? a : b),
    { owner } = useFinanceAccess();
  const base = financePath(project.id) + "/customer-access",
    data = useResource<Management>(isOwner && owner ? base : null),
    [invite, setInvite] = useState("");
  const act = async (path: string, body: unknown = {}) => {
    await post(base + path, body);
    data.refresh();
  };
  if (!isOwner || !owner)
    return (
      <Alert>
        {L(
          "Kundenfreigaben verwaltet der Projekteigentümer.",
          "Customer access is managed by the project owner.",
        )}
      </Alert>
    );
  if (data.loading) return <Loading />;
  if (data.error)
    return <ResourceError error={data.error} retry={data.refresh} />;
  if (!data.data) return null;
  const d = data.data;
  return (
    <div className={`support-page ${styles.root}`}>
      <PageHead
        title={L("Kundenfreigaben", "Customer access")}
        description={L(
          "Kontakte einladen und einzelne Vorgänge ausdrücklich freigeben.",
          "Invite contacts and explicitly release individual records.",
        )}
      />
      <a className="text-link" href={`/customer/${project.id}`}>
        {L("Kundenportal öffnen", "Open customer portal")}
      </a>
      <section className="panel work-stack">
        <h2>{L("Kontakt einladen", "Invite contact")}</h2>
        {d.contacts.length ? (
          <ActionForm
            title="customer-invite"
            submit={L("Einladung erstellen", "Create invitation")}
            fields={[
              {
                name: "contactId",
                label: L("Kontakt", "Contact"),
                options: d.contacts.map((c) => ({
                  value: c.id,
                  label: `${c.name} · ${c.email}`,
                })),
              },
            ]}
            onSubmit={async (f) => {
              const r = await post<{ href: string }>(base + "/invitations", {
                contactId: t(f, "contactId"),
                expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
              });
              setInvite(window.location.origin + r.href);
              data.refresh();
            }}
          />
        ) : (
          <Empty
            title={L(
              "Lege zuerst einen CRM-Kontakt an.",
              "Create a CRM contact first.",
            )}
          />
        )}
        {invite && (
          <div role="status">
            <p>
              {L(
                "Einladung erstellt. Übermittle diesen Link direkt an den gewählten Kontakt. Er ist sieben Tage gültig und einmalig einlösbar.",
                "Invitation created. Share this link directly with the selected contact. It expires in seven days and can be redeemed once.",
              )}
            </p>
            <p>{invite}</p>
            <Button variant="outline" onClick={() => setInvite("")}>
              {L("Link ausblenden", "Hide link")}
            </Button>
          </div>
        )}
      </section>
      {d.members.map((m) => (
        <article className="panel work-stack" key={m.id}>
          <h2>{m.email}</h2>
          <p>
            {m.revokedAt
              ? L("Widerrufen", "Revoked")
              : m.redeemedAt
                ? L("Aktiv", "Active")
                : L("Eingeladen", "Invited")}
          </p>
          {!m.revokedAt && (
            <>
              <ActionForm
                title={`revoke-${m.id}`}
                fields={[]}
                submit={L("Kundenzugang widerrufen", "Revoke customer access")}
                onSubmit={() => act(`/members/${m.id}/revoke`)}
              />
              {d.targets.some((o) => o.companyId === m.companyId) && (
                <ActionForm
                  title={`grant-${m.id}`}
                  submit={L("Vorgang freigeben", "Release record")}
                  fields={[
                    {
                      name: "target",
                      label: L("Vorgang", "Record"),
                      options: d.targets
                        .filter((o) => o.companyId === m.companyId)
                        .map((o) => ({
                          value: `${o.kind}:${o.id}`,
                          label: `${shippingText(o.kind, de)} · ${o.title}`,
                        })),
                    },
                    {
                      name: "canDecide",
                      label: L(
                        "Angebotsannahme erlauben (nur Angebote)",
                        "Allow acceptance (offers only)",
                      ),
                      type: "checkbox",
                      required: false,
                    },
                  ]}
                  onSubmit={(f) => {
                    const [kind, objectId] = t(f, "target").split(":");
                    return act("/grants", {
                      memberId: m.id,
                      kind,
                      objectId,
                      canDecide: f.get("canDecide") === "on",
                    });
                  }}
                />
              )}
            </>
          )}
          {d.grants
            .filter((g) => g.memberId === m.id)
            .map((g) => {
              const target = d.targets.find(
                (o) =>
                  o.id ===
                  (g.documentVersionId ??
                    g.offerId ??
                    g.shipmentId ??
                    g.returnCaseId),
              );
              return (
                <div key={g.id}>
                  <p>
                    {target?.title ??
                      L("Freigegebener Vorgang", "Released record")}{" "}
                    ·{" "}
                    {g.revokedAt
                      ? L("Widerrufen", "Revoked")
                      : L("Freigegeben", "Released")}
                  </p>
                  {!g.revokedAt && !m.revokedAt && (
                    <ActionForm
                      title={`withdraw-${g.id}`}
                      fields={[]}
                      submit={L("Freigabe widerrufen", "Withdraw release")}
                      onSubmit={() => act(`/grants/${g.id}/revoke`)}
                    />
                  )}
                </div>
              );
            })}
        </article>
      ))}
    </div>
  );
}
