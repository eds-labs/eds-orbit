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
import { shippingText } from "./shipping-text";
type Shipment = {
  id: string;
  externalKey: string;
  originShipmentId: string | null;
  bookingState: string;
  status: string;
  trackingNumber: string | null;
  labelFileId: string | null;
  carrierReady: boolean;
  costMinor: number | null;
  currency: string | null;
};
type Shipping = {
  carriers: Array<{ id: string; name: string }>;
  shipments: Shipment[];
  returns: Array<{
    id: string;
    externalKey: string;
    originShipmentId: string;
    shipmentId: string;
    state: string;
  }>;
  deliveries: Array<{
    id: string;
    externalKey: string;
    lines: Array<{ lineId: string; quantity: number }>;
  }>;
};
export function ShippingView() {
  const { project, locale } = useWorkspace(),
    { write } = useFinanceAccess(),
    de = locale === "de",
    L = (a: string, b: string) => (de ? a : b);
  const base = financePath(project.id),
    data = useResource<Shipping>(base + "/shipping");
  const act = async (path: string, body: unknown = {}) => {
    await post(base + path, body);
    data.refresh();
  };
  if (data.loading) return <Loading />;
  if (data.error)
    return <ResourceError error={data.error} retry={data.refresh} />;
  if (!data.data) return null;
  const d = data.data;
  const addressFields = (prefix: string, label: string): ActionField[] => [
    { name: prefix + "name", label: label + " · " + L("Name", "Name") },
    { name: prefix + "street", label: label + " · " + L("Straße", "Street") },
    {
      name: prefix + "postalCode",
      label: label + " · " + L("Postleitzahl", "Postal code"),
    },
    { name: prefix + "city", label: label + " · " + L("Ort", "City") },
    {
      name: prefix + "country",
      label: label + " · " + L("Ländercode", "Country code"),
    },
  ];
  const address = (f: FormData, prefix: string) =>
    Object.fromEntries(
      ["name", "street", "postalCode", "city", "country"].map((k) => [
        k,
        t(f, prefix + k),
      ]),
    );
  return (
    <div className={`support-page ${styles.root}`}>
      <PageHead
        title={L("Versand und Retouren", "Shipping and returns")}
        description={L(
          "Pakete, Etiketten und Sendungsverlauf je Lieferung.",
          "Parcels, labels and tracking for each delivery.",
        )}
      />
      {!d.carriers.length && (
        <Alert>
          {L(
            "Es ist noch kein Versanddienstleister eingerichtet. Vor der ersten Buchung ist ein geprüfter Anbieterzugang erforderlich.",
            "No shipping carrier is configured. A verified provider connection is required before the first booking.",
          )}
        </Alert>
      )}
      {write && d.carriers.length > 0 && d.deliveries.length > 0 && (
        <details className="panel">
          <summary>{L("Paket vorbereiten", "Prepare parcel")}</summary>
          <ActionForm
            title="shipment"
            submit={L("Paket speichern", "Save parcel")}
            fields={[
              {
                name: "deliveryId",
                label: L("Lieferung", "Delivery"),
                options: d.deliveries.map((o) => ({
                  value: o.id,
                  label: o.externalKey,
                })),
              },
              {
                name: "carrier",
                label: L("Versanddienstleister", "Carrier"),
                options: d.carriers.map((o) => ({
                  value: o.id,
                  label: o.name,
                })),
              },
              {
                name: "service",
                label: L("Versandprodukt", "Shipping service"),
              },
              ...addressFields("sender", L("Absender", "Sender")),
              ...addressFields("recipient", L("Empfänger", "Recipient")),
              {
                name: "weightGrams",
                label: L("Gewicht (g)", "Weight (g)"),
                type: "number",
                min: 1,
                max: 70000,
              },
              ...["lengthMm", "widthMm", "heightMm"].map((name, i) => ({
                name,
                label: [
                  L("Länge (mm)", "Length (mm)"),
                  L("Breite (mm)", "Width (mm)"),
                  L("Höhe (mm)", "Height (mm)"),
                ][i]!,
                type: "number",
                min: 1,
                max: 3000,
              })),
            ]}
            onSubmit={(f, key) => {
              const delivery = d.deliveries.find(
                (o) => o.id === t(f, "deliveryId"),
              )!;
              return act("/shipping", {
                externalKey: key,
                deliveryId: delivery.id,
                carrier: t(f, "carrier"),
                service: t(f, "service"),
                lines: delivery.lines,
                parcel: {
                  sender: address(f, "sender"),
                  recipient: address(f, "recipient"),
                  weightGrams: n(f, "weightGrams"),
                  lengthMm: n(f, "lengthMm"),
                  widthMm: n(f, "widthMm"),
                  heightMm: n(f, "heightMm"),
                },
              });
            }}
          >
            <p className="muted">
              {L(
                "Dieses Paket enthält alle Positionen der ausgewählten Lieferung.",
                "This parcel contains all positions of the selected delivery.",
              )}
            </p>
          </ActionForm>
        </details>
      )}
      {!d.shipments.length && (
        <Empty title={L("Noch keine Pakete.", "No parcels yet.")} />
      )}
      {d.shipments.map((p) => (
        <article className="panel work-stack" key={p.id}>
          <h2>{p.externalKey}</h2>
          <p>
            {shippingText(p.bookingState, de)} · {shippingText(p.status, de)}
          </p>
          {p.originShipmentId && (
            <p>
              {L("Retoure zu", "Return for")}:{" "}
              {d.shipments.find((o) => o.id === p.originShipmentId)
                ?.externalKey ?? p.originShipmentId}
            </p>
          )}
          {p.trackingNumber && (
            <p>
              {L("Sendungsnummer", "Tracking number")}: {p.trackingNumber}
            </p>
          )}
          {p.costMinor !== null && (
            <p>
              {L("Versandkosten", "Shipping cost")}:{" "}
              {(p.costMinor / 100).toFixed(2)} {p.currency}
            </p>
          )}
          {p.labelFileId && (
            <a className="text-link" href={`/api${base}/shipping/${p.id}/label`}>
              {L("Etikett herunterladen", "Download label")}
            </a>
          )}
          {write && p.carrierReady && p.bookingState !== "booked" && (
            <ActionForm
              title={`book-${p.externalKey}`}
              fields={[]}
              submit={L(
                "Buchung prüfen und fortsetzen",
                "Check and resume booking",
              )}
              onSubmit={() => act(`/shipping/${p.id}/book`)}
            />
          )}
          {write && p.carrierReady && p.bookingState === "booked" && (
            <ActionForm
              title={`track-${p.externalKey}`}
              fields={[]}
              submit={L("Tracking aktualisieren", "Refresh tracking")}
              onSubmit={() => act(`/shipping/${p.id}/tracking`)}
            />
          )}
          {write &&
            p.bookingState === "booked" &&
            !p.originShipmentId &&
            !d.returns.some((r) => r.originShipmentId === p.id) && (
              <details>
                <summary>{L("Retoure anlegen", "Create return")}</summary>
                <ActionForm
                  title={`return-${p.externalKey}`}
                  submit={L("Retoure speichern", "Save return")}
                  fields={[
                    {
                      name: "reason",
                      label: L(
                        "Interner Retourengrund",
                        "Internal return reason",
                      ),
                    },
                    {
                      name: "customerMessage",
                      label: L("Nachricht für den Kunden", "Customer message"),
                    },
                  ]}
                  onSubmit={(f, key) =>
                    act(`/shipping/${p.id}/returns`, {
                      externalKey: key,
                      reason: t(f, "reason"),
                      customerMessage: t(f, "customerMessage"),
                    })
                  }
                />
              </details>
            )}
        </article>
      ))}
      {d.returns.map((r) => (
        <article className="panel work-stack" key={r.id}>
          <h2>
            {L("Retoure", "Return")}: {r.externalKey}
          </h2>
          <p>{shippingText(r.state, de)}</p>
          {write && r.state !== "received" && (
            <ActionForm
              title={`receive-${r.externalKey}`}
              submit={L("Wareneingang buchen", "Record receipt")}
              fields={[
                {
                  name: "confirmed",
                  label: L(
                    "Die Ware ist tatsächlich eingegangen.",
                    "The goods have physically arrived.",
                  ),
                  type: "checkbox",
                },
              ]}
              onSubmit={() => act(`/returns/${r.id}/receive`)}
            />
          )}
        </article>
      ))}
    </div>
  );
}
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
