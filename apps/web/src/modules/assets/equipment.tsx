"use client";
import styles from "@/platform/ui/operations.module.css";
import { useState } from "react";
import { useModuleAccess } from "@/platform/ui/module-access";
import { useWorkspace } from "@/components/workspace-context";
import { Loading, Button } from "@/components/ui/primitives";
import { post, useResource } from "@/lib/api";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { ActionForm, formText as t } from "@/platform/ui/action-form";
type Equipment = {
  id: string;
  inventoryNumber: string;
  serialNumber: string;
  assetType: string;
  location: string;
  holderId: string | null;
  status: string;
  version: number;
};
export function EquipmentView() {
  const { write: canEdit } = useModuleAccess("assets");
  const { project, locale } = useWorkspace(),
    de = locale === "de",
    L = (a: string, b: string) => (de ? a : b);
  const base = `/projects/${project.id}/assets/equipment`;
  const data = useResource<{ items: Equipment[] }>(base),
    members = useResource<{ items: Array<{ userId: string; name: string }> }>(
      `/projects/${project.id}/assets/equipment/members`,
    );
  const [selected, setSelected] = useState<string | null>(null);
  const act = async (path: string, body: unknown) => {
    await post(base + path, body);
    data.refresh();
  };
  if (data.loading) return <Loading />;
  if (data.error)
    return <ResourceError error={data.error} retry={data.refresh} />;
  return (
    <div className={`support-page ${styles.root}`}>
      <PageHead
        title={L("Betriebsmittel", "Equipment")}
        description={L(
          "Ausgabe, Halterwechsel, Rückgabe und Stichtagsinventur.",
          "Issue, transfer, return and historical inventory.",
        )}
      />
      {canEdit && (
        <details className="panel">
          <summary>{L("Gerät registrieren", "Register device")}</summary>
          <ActionForm
            title="device"
            submit={L("Gerät speichern", "Save device")}
            fields={[
              {
                name: "inventoryNumber",
                label: L("Inventarnummer", "Inventory number"),
              },
              {
                name: "serialNumber",
                label: L("Seriennummer", "Serial number"),
              },
              { name: "assetType", label: L("Gerätetyp", "Equipment type") },
              { name: "location", label: L("Standort", "Location") },
              {
                name: "maintenanceAt",
                label: L("Nächste Wartung", "Next maintenance"),
                type: "datetime-local",
                required: false,
              },
            ]}
            onSubmit={(f, requestKey, requestedAt) =>
              act("", {
                inventoryNumber: t(f, "inventoryNumber"),
                serialNumber: t(f, "serialNumber"),
                assetType: t(f, "assetType"),
                location: t(f, "location"),
                ...(t(f, "maintenanceAt")
                  ? {
                      maintenanceAt: new Date(
                        t(f, "maintenanceAt"),
                      ).toISOString(),
                    }
                  : {}),
              })
            }
          />
        </details>
      )}
      {data.data?.items.map((e) => (
        <section className="panel work-stack" key={e.id}>
          <h2>
            {e.inventoryNumber} · {e.assetType}
          </h2>
          <p>
            {e.location} ·{" "}
            {e.holderId
              ? (members.data?.items.find((m) => m.userId === e.holderId)
                  ?.name ?? L("Zugeordnet", "Assigned"))
              : L("Ohne Halter", "No holder")}{" "}
            · {e.status}
          </p>
          <Button variant="outline" onClick={() => setSelected(e.id)}>
            {L("Historie und Stichtag", "History and cutoff")}
          </Button>
          {canEdit && e.status !== "retired" && (
            <ActionForm
              title={e.inventoryNumber}
              submit={L("Ereignis speichern", "Save event")}
              fields={[
                {
                  name: "kind",
                  label: L("Aktion", "Action"),
                  options: (e.holderId
                    ? [
                        {
                          value: "transfer",
                          label: L("Halterwechsel", "Transfer"),
                        },
                        { value: "return", label: L("Rückgabe", "Return") },
                      ]
                    : [
                        { value: "issue", label: L("Ausgabe", "Issue") },
                        { value: "retire", label: L("Aussondern", "Retire") },
                      ]
                  ).concat({
                    value: "move",
                    label: L("Standortwechsel", "Move"),
                  }),
                },
                {
                  name: "holderId",
                  label: L(
                    "Halter (bei Rückgabe leer)",
                    "Holder (empty on return)",
                  ),
                  required: false,
                  options: [
                    { value: "", label: "—" },
                    ...(members.data?.items.map((m) => ({
                      value: m.userId,
                      label: m.name,
                    })) ?? []),
                  ],
                },
                {
                  name: "location",
                  label: L("Standort", "Location"),
                  value: e.location,
                },
              ]}
              onSubmit={(f, requestKey, requestedAt) =>
                act(`/${e.id}/events`, {
                  externalKey: requestKey,
                  expectedVersion: e.version,
                  kind: t(f, "kind"),
                  holderId: t(f, "holderId") || null,
                  location: t(f, "location"),
                  at: requestedAt,
                })
              }
            />
          )}
        </section>
      ))}
      {selected && (
        <EquipmentHistory key={selected} base={base} id={selected} />
      )}
    </div>
  );
}
function EquipmentHistory({ base, id }: { base: string; id: string }) {
  const [at, setAt] = useState("");
  const d = useResource<{
    asOf: { holderId: string | null; location: string } | null;
    events: Array<{ id: string; kind: string; at: string; location: string }>;
  }>(
    base +
      "/" +
      id +
      (at ? "?at=" + encodeURIComponent(new Date(at).toISOString()) : ""),
  );
  return (
    <section className="panel work-stack">
      <h2>Historie / History</h2>
      <label>
        Stichtag / Cutoff
        <input
          className="input"
          type="datetime-local"
          value={at}
          onChange={(e) => setAt(e.target.value)}
        />
      </label>
      <p>{d.data?.asOf?.location}</p>
      {d.data?.events.map((e) => (
        <p key={e.id}>
          {e.at} · {e.kind} · {e.location}
        </p>
      ))}
      <ResourceError error={d.error} retry={d.refresh} />
    </section>
  );
}
