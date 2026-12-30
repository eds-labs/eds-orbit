"use client";
import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { api, post, put, useMutation, useResource } from "@/lib/api";
import { PageHead } from "@/platform/ui/collection";
import { DataForm, str, type FormValues } from "@/platform/ui/form";

type Grant = { userId: string; role: "operator" | "supervisor" };
type Device = {
  id: string;
  label: string;
  appVersion: string | null;
  lastSeenAt: string | null;
  activatedAt: string | null;
  revokedAt: string | null;
};
type Station = {
  id: string;
  name: string;
  site: string;
  warehouseId: string;
  enabled: boolean;
  revision: number;
  printRoutes: Record<string, string>;
  grants: Grant[];
  devices: Device[];
  online: boolean;
  current: { orderId: string; status: string }[];
};
type PilotRoute = {
  warehouseId: string;
  methodId: string;
  enabled: boolean;
  revision: number;
};
type Directory = {
  stations: Station[];
  routes: PilotRoute[];
  held: { id: string; orderId: string; status: string }[];
};

export function PacktischAdministration() {
  const { project, locale } = useWorkspace();
  const de = locale === "de";
  const base = `/projects/${project.id}/erp/packtisch`;
  const directory = useResource<Directory>(`${base}/stations`);
  const [picked, setPicked] = useState<string>();
  const [invite, setInvite] = useState<{
    deviceId: string;
    code: string;
    expiresAt: string;
  }>();
  const [open, setOpen] = useState(false);
  const mutation = useMutation(directory.refresh);
  const station = directory.data?.stations.find((item) => item.id === picked);

  function save(values: FormValues) {
    const printRoutes = { ...station?.printRoutes };
    for (const kind of ["delivery", "label"]) {
      const route = str(values, kind);
      if (route) printRoutes[kind] = route;
      else delete printRoutes[kind];
    }
    const payload = {
      name: str(values, "name"),
      site: str(values, "site"),
      warehouseId: str(values, "warehouseId"),
      enabled: values.enabled === true,
      printRoutes,
      grants: station?.grants ?? [],
      ...(station && { expectedRevision: station.revision }),
    };
    return mutation.run(async () => {
      const result = await (station
        ? put<{ id: string }>(`${base}/stations/${station.id}`, payload)
        : post<{ id: string }>(`${base}/stations`, payload));
      setPicked(result.id);
      setOpen(false);
    });
  }

  return (
    <>
      <PageHead
        title={de ? "Packarbeitsplätze" : "Pack stations"}
        description=""
      >
        <Button
          onClick={() => {
            setPicked(undefined);
            setOpen(true);
            setInvite(undefined);
          }}
        >
          {de ? "Arbeitsplatz anlegen" : "Add station"}
        </Button>
      </PageHead>
      {directory.loading && (
        <Loading label={de ? "Lade Arbeitsplätze" : "Loading stations"} />
      )}
      {directory.error && <Alert kind="error">{directory.error.message}</Alert>}
      {!directory.loading && directory.data?.stations.length === 0 && (
        <Empty title={de ? "Keine Packarbeitsplätze" : "No pack stations"} />
      )}
      <ul>
        {directory.data?.stations.map((item) => (
          <li key={item.id}>
            <Button
              variant="ghost"
              onClick={() => {
                setPicked(item.id);
                setOpen(false);
                setInvite(undefined);
              }}
            >
              {item.name} · {item.site}
            </Button>
            <span>{item.online ? "Online" : "Offline"}</span>
            {item.current.map((work) => (
              <p key={work.orderId}>
                {work.orderId} · {work.status}
              </p>
            ))}
          </li>
        ))}
      </ul>
      {open && (
        <DataForm
          key={picked ?? "new-station"}
          fields={[
            {
              name: "name",
              label: de ? "Name" : "Name",
              value: station?.name,
              required: true,
            },
            {
              name: "site",
              label: de ? "Standort" : "Site",
              value: station?.site,
              required: true,
            },
            {
              name: "warehouseId",
              label: de ? "Lager-ID" : "Warehouse ID",
              value: station?.warehouseId,
              required: true,
            },
            {
              name: "label",
              label: de
                ? "Druckroute Versandetikett"
                : "Shipping label print route",
              value: station?.printRoutes.label,
            },
            {
              name: "delivery",
              label: de
                ? "Druckroute Lieferschein"
                : "Delivery note print route",
              value: station?.printRoutes.delivery,
            },
            {
              name: "enabled",
              type: "checkbox",
              label: de ? "Arbeitsplatz aktiv" : "Enable station",
              value: station?.enabled ?? false,
            },
          ]}
          pending={mutation.pending}
          error={mutation.error}
          onCancel={() => setOpen(false)}
          submitLabel={de ? "Speichern" : "Save"}
          onSubmit={async (values) => {
            await save(values);
          }}
        />
      )}
      {station && !open && (
        <section>
          <h2>{station.name}</h2>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            {de ? "Bearbeiten" : "Edit"}
          </Button>
          <h3>{de ? "Arbeitsplatzrechte" : "Station permissions"}</h3>
          <ul>
            {station.grants.map((grant) => (
              <li key={grant.userId}>
                {grant.userId} · {grant.role}
                <Button
                  variant="ghost"
                  disabled={mutation.pending}
                  onClick={() =>
                    void mutation.run(() =>
                      put(
                        `${base}/stations/${station.id}`,
                        stationUpdate(
                          station,
                          station.grants.filter(
                            (item) => item.userId !== grant.userId,
                          ),
                        ),
                      ),
                    )
                  }
                >
                  {de ? "Entfernen" : "Remove"}
                </Button>
              </li>
            ))}
          </ul>
          <DataForm
            key={station.id + "-grant"}
            fields={[
              {
                name: "userId",
                label: de ? "Benutzer-ID" : "User ID",
                required: true,
              },
              {
                name: "role",
                label: de ? "Rolle" : "Role",
                type: "select",
                value: "operator",
                options: [
                  { value: "operator", label: de ? "Packen" : "Operator" },
                  {
                    value: "supervisor",
                    label: de ? "Übernehmen und freigeben" : "Supervisor",
                  },
                ],
              },
            ]}
            pending={mutation.pending}
            error={mutation.error}
            submitLabel={de ? "Recht zuweisen" : "Assign permission"}
            onSubmit={async (values) => {
              const userId = str(values, "userId");
              const role =
                str(values, "role") === "supervisor"
                  ? "supervisor"
                  : "operator";
              await mutation.run(() =>
                put(
                  `${base}/stations/${station.id}`,
                  stationUpdate(station, [
                    ...station.grants.filter((item) => item.userId !== userId),
                    { userId, role },
                  ]),
                ),
              );
            }}
          />
          <h3>{de ? "Geräte" : "Devices"}</h3>
          <ul>
            {station.devices.map((device) => (
              <li key={device.id}>
                {device.label} · {device.appVersion ?? "–"} ·{" "}
                {device.lastSeenAt
                  ? new Date(device.lastSeenAt).toLocaleString(locale)
                  : "–"}
                {!device.revokedAt && (
                  <Button
                    variant="ghost"
                    disabled={mutation.pending}
                    onClick={() =>
                      void mutation.run(() =>
                        api(`${base}/devices/${device.id}`, {
                          method: "DELETE",
                        }),
                      )
                    }
                  >
                    {de ? "Widerrufen" : "Revoke"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {station.enabled && (
            <DataForm
              key={station.id + "-device"}
              fields={[
                {
                  name: "label",
                  label: de ? "Gerätename" : "Device name",
                  required: true,
                },
              ]}
              pending={mutation.pending}
              error={mutation.error}
              submitLabel={
                de ? "Kopplungscode erstellen" : "Create enrollment code"
              }
              onSubmit={async (values) => {
                const result = await mutation.run(() =>
                  post<NonNullable<typeof invite>>(
                    `${base}/stations/${station.id}/devices`,
                    { label: str(values, "label") },
                  ),
                );
                if (result) setInvite(result);
              }}
            />
          )}
          {invite && (
            <Alert kind="info">
              <p>
                {de ? "Geräte-ID" : "Device ID"} {invite.deviceId}
              </p>
              <p>
                {de ? "Kopplungscode" : "Enrollment code"} {invite.code}
              </p>
              <p>
                <label>
                  {de ? "Aktivierungscode als Ganzes kopieren" : "Copy the complete activation code"}{" "}
                  <input readOnly value={`ORBIT-PACK-1:${invite.deviceId}:${invite.code}`} onFocus={(event) => event.currentTarget.select()} />
                </label>
              </p>
              <p>
                {de ? "Gültig bis" : "Expires"}{" "}
                {new Date(invite.expiresAt).toLocaleTimeString(locale)}
              </p>
            </Alert>
          )}
        </section>
      )}
      <section>
        <h2>{de ? "Automatische Übergabe" : "Automatic routing"}</h2>
        <ul>
          {directory.data?.routes.map((route) => (
            <li key={route.warehouseId + route.methodId}>
              {route.warehouseId} · {route.methodId} ·{" "}
              {route.enabled
                ? de
                  ? "Aktiv"
                  : "Active"
                : de
                  ? "Inaktiv"
                  : "Inactive"}
            </li>
          ))}
        </ul>
        <DataForm
          fields={[
            {
              name: "warehouseId",
              label: de ? "Lager-ID" : "Warehouse ID",
              required: true,
            },
            {
              name: "methodId",
              label: de ? "Versandmethoden-ID" : "Shipping method ID",
              required: true,
            },
            {
              name: "enabled",
              label: de
                ? "Automatische Übergabe aktiv"
                : "Enable automatic routing",
              type: "checkbox",
            },
          ]}
          pending={mutation.pending}
          error={mutation.error}
          submitLabel={de ? "Zuordnung speichern" : "Save routing"}
          onSubmit={async (values) => {
            const warehouseId = str(values, "warehouseId"),
              methodId = str(values, "methodId");
            const previous = directory.data?.routes.find(
              (route) =>
                route.warehouseId === warehouseId &&
                route.methodId === methodId,
            );
            await mutation.run(() =>
              put(`${base}/routes`, {
                warehouseId,
                methodId,
                enabled: values.enabled === true,
                ...(previous && { expectedRevision: previous.revision }),
              }),
            );
          }}
        />
      </section>
      {!!directory.data?.held.length && (
        <section>
          <h2>{de ? "Geschützte Aufträge" : "Protected orders"}</h2>
          {directory.data.held.map((item) => (
            <DataForm
              key={item.id}
              fields={[
                {
                  name: "reason",
                  label: `${de ? "Geprüfte Freigabe für" : "Reviewed release for"} ${item.orderId}`,
                  required: true,
                },
              ]}
              pending={mutation.pending}
              error={mutation.error}
              submitLabel={
                de ? "Für Webversand freigeben" : "Release to web dispatch"
              }
              onSubmit={async (values) => {
                await mutation.run(() =>
                  post(`${base}/tasks/${item.id}/release`, {
                    reason: str(values, "reason"),
                  }),
                );
              }}
            />
          ))}
        </section>
      )}
    </>
  );
}

function stationUpdate(station: Station, grants: Grant[]) {
  return {
    expectedRevision: station.revision,
    name: station.name,
    site: station.site,
    warehouseId: station.warehouseId,
    enabled: station.enabled,
    printRoutes: station.printRoutes,
    grants,
  };
}
