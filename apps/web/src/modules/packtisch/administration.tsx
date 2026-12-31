"use client";
import { useEffect, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Select,
} from "@/components/ui/primitives";
import { api, post, put, useMutation, useResource } from "@/lib/api";
import { PageHead } from "@/platform/ui/collection";
import { DataForm, str, type FormValues } from "@/platform/ui/form";
import styles from "./administration.module.css";

type Grant = { userId: string; role: "operator" | "supervisor" };
type Device = {
  id: string;
  label: string;
  appVersion: string | null;
  lastSeenAt: string | null;
  enrollmentEnds: string | null;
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
  members: { userId: string; name: string; role: string }[];
  warehouses: {
    id: string;
    code: string;
    name: string;
    siteLabel: string | null;
    active: boolean;
  }[];
  methods: {
    id: string;
    code: string;
    name: string;
    active: boolean;
    labelFormat: string | null;
  }[];
  routes: PilotRoute[];
  held: { id: string; orderId: string; status: string }[];
};

export function PacktischAdministration({
  inSettings = false,
}: { inSettings?: boolean } = {}) {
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
  const [memberSearch, setMemberSearch] = useState("");
  const [copied, setCopied] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  useEffect(() => {
    if (!invite) return;
    const timeout = window.setTimeout(
      () => setInvite(undefined),
      Math.max(0, Date.parse(invite.expiresAt) - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [invite]);
  const mutation = useMutation(directory.refresh);
  const station = directory.data?.stations.find((item) => item.id === picked);

  const warehouses = directory.data?.warehouses ?? [];
  const methods = directory.data?.methods ?? [];
  const members = directory.data?.members ?? [];
  const memberName = (id: string) =>
    members.find((member) => member.userId === id)?.name ??
    (de ? "Mitglied nicht mehr verfügbar" : "Member no longer available");
  const warehouseOptions = warehouses
    .filter((item) => item.active)
    .map((item) => ({
      value: item.id,
      label: [item.name, item.code, item.siteLabel].filter(Boolean).join(" · "),
    }));
  const methodOptions = methods
    .filter((item) => item.active && item.labelFormat === "pdf")
    .map((item) => ({
      value: item.id,
      label: `${item.name} · ${item.code}`,
    }));
  const roles = [
    { value: "operator", label: de ? "Packen" : "Operator" },
    {
      value: "supervisor",
      label: de ? "Übernehmen und freigeben" : "Supervisor",
    },
  ];
  const inviteDevice = station?.devices.find(
    (device) => device.id === invite?.deviceId,
  );
  const canShowInvite =
    invite &&
    inviteDevice &&
    !inviteDevice.activatedAt &&
    !inviteDevice.revokedAt;
  function showInvite(value: NonNullable<typeof invite>) {
    setCopied(false);
    setInviteOpen(true);
    setInvite(value);
  }

  function save(values: FormValues) {
    const printRoutes = { ...station?.printRoutes };
    for (const kind of ["delivery", "label"]) {
      const route = str(values, kind);
      if (route) printRoutes[kind] = route;
      else delete printRoutes[kind];
    }
    const payload = {
      name: str(values, "name"),
      site:
        warehouses.find(({ id }) => id === str(values, "warehouseId"))
          ?.siteLabel ?? str(values, "site").trim(),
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
    <div className={styles.layout}>
      <PageHead
        title={
          inSettings
            ? de
              ? "Arbeitsplätze"
              : "Workstations"
            : de
              ? "Packarbeitsplätze"
              : "Pack stations"
        }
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
        <div className={styles.form}>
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
                label: de
                  ? "Standort (falls nicht im Lager hinterlegt)"
                  : "Site (if not set on the warehouse)",
                value: station?.site,
              },
              {
                name: "warehouseId",
                label: de ? "Lager" : "Warehouse",
                type: "select",
                options: warehouseOptions,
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
            canSubmit={(values) =>
              !!(
                warehouses.find(({ id }) => id === str(values, "warehouseId"))
                  ?.siteLabel || str(values, "site").trim()
              )
            }
            onCancel={() => setOpen(false)}
            submitLabel={de ? "Speichern" : "Save"}
            onSubmit={async (values) => {
              await save(values);
            }}
          />
        </div>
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
              <li key={grant.userId} className={styles.row}>
                <span>{memberName(grant.userId)}</span>
                {members.some(({ userId }) => userId === grant.userId) ? (
                  <Select
                    aria-label={`${de ? "Rolle für" : "Role for"} ${memberName(grant.userId)}`}
                    value={grant.role}
                    disabled={mutation.pending}
                    onChange={(event) => {
                      const role =
                        event.target.value === "supervisor"
                          ? "supervisor"
                          : "operator";
                      void mutation.run(() =>
                        put(
                          `${base}/stations/${station.id}`,
                          stationUpdate(
                            station,
                            station.grants.map((item) =>
                              item.userId === grant.userId
                                ? { ...item, role }
                                : item,
                            ),
                          ),
                        ),
                      );
                    }}
                  >
                    {roles.map(({ value, label }) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <span>
                    {roles.find(({ value }) => value === grant.role)?.label}
                  </span>
                )}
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
          <div className={styles.form}>
            <label>
              {de ? "Benutzer suchen" : "Search users"}
              <Input
                value={memberSearch}
                onChange={(event) => setMemberSearch(event.target.value)}
              />
            </label>
            <DataForm
              key={station.id + "-grant"}
              fields={[
                {
                  name: "userId",
                  label: de ? "Benutzer" : "User",
                  type: "select",
                  options: members
                    .filter(
                      (member) =>
                        member.name
                          .toLocaleLowerCase(locale)
                          .includes(
                            memberSearch.trim().toLocaleLowerCase(locale),
                          ) &&
                        !station.grants.some(
                          (grant) => grant.userId === member.userId,
                        ),
                    )
                    .map((member) => ({
                      value: member.userId,
                      label: member.name,
                    })),
                  required: true,
                },
                {
                  name: "role",
                  label: de ? "Rolle" : "Role",
                  type: "select",
                  value: "operator",
                  options: roles,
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
                      ...station.grants.filter(
                        (item) => item.userId !== userId,
                      ),
                      { userId, role },
                    ]),
                  ),
                );
              }}
            />
          </div>
          <h3>{de ? "Geräte" : "Devices"}</h3>
          <ul>
            {station.devices.map((device) => (
              <li key={device.id}>
                {device.label} · {device.appVersion ?? "–"} ·{" "}
                {device.lastSeenAt
                  ? new Date(device.lastSeenAt).toLocaleString(locale)
                  : "–"}
                {!device.revokedAt && !device.activatedAt && (
                  <p>
                    {de ? "Kopplung ausstehend" : "Pairing pending"}
                    {device.enrollmentEnds && (
                      <>
                        {" · "}
                        {de ? "Code gültig bis" : "Code expires at"}{" "}
                        {new Date(device.enrollmentEnds).toLocaleString(locale)}
                      </>
                    )}
                  </p>
                )}
                {!device.revokedAt &&
                  !device.activatedAt &&
                  station.enabled && (
                    <Button
                      variant="secondary"
                      disabled={mutation.pending}
                      onClick={() =>
                        void mutation.run(async () => {
                          showInvite(
                            await post<NonNullable<typeof invite>>(
                              `${base}/devices/${device.id}/invitation`,
                              {},
                            ),
                          );
                        })
                      }
                    >
                      {de
                        ? "Neuen Kopplungscode erstellen"
                        : "Create new pairing code"}
                    </Button>
                  )}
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
            <div className={styles.form}>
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
                  if (result) showInvite(result);
                }}
              />
            </div>
          )}
          {canShowInvite && (
            <Alert kind="info">
              <p>
                {inviteDevice.label} · {station.name} ·{" "}
                {de ? "Gültig bis" : "Expires"}{" "}
                {new Date(invite.expiresAt).toLocaleTimeString(locale)}
              </p>
              <details
                open={inviteOpen}
                onToggle={(event) => setInviteOpen(event.currentTarget.open)}
              >
                <summary>
                  {de
                    ? "Vollständigen Kopplungscode anzeigen"
                    : "Show complete pairing code"}
                </summary>
                <div className={styles.form}>
                  <label>
                    {de
                      ? "Diesen Code in der Packtisch-App unter „Aktivierungscode“ einfügen"
                      : "Paste this code into the activation field in Packtisch"}
                    <Input
                      readOnly
                      autoComplete="off"
                      spellCheck={false}
                      value={`ORBIT-PACK-1:${invite.deviceId}:${invite.code}`}
                      onFocus={(event) => event.currentTarget.select()}
                    />
                  </label>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(
                          `ORBIT-PACK-1:${invite.deviceId}:${invite.code}`,
                        )
                        .then(
                          () => setCopied(true),
                          () => setCopied(false),
                        );
                    }}
                  >
                    {copied
                      ? de
                        ? "Kopiert"
                        : "Copied"
                      : de
                        ? "Code kopieren"
                        : "Copy code"}
                  </Button>
                </div>
              </details>
            </Alert>
          )}
        </section>
      )}
      <section>
        <h2>{de ? "Automatische Übergabe" : "Automatic routing"}</h2>
        <ul>
          {directory.data?.routes.map((route) => (
            <li key={route.warehouseId + route.methodId}>
              {warehouses.find(({ id }) => id === route.warehouseId)?.name ??
                (de ? "Lager nicht verfügbar" : "Warehouse unavailable")}{" "}
              ·{" "}
              {methods.find(({ id }) => id === route.methodId)?.name ??
                (de
                  ? "Versandart nicht verfügbar"
                  : "Shipping method unavailable")}{" "}
              ·{" "}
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
        <div className={styles.form}>
          <DataForm
            fields={[
              {
                name: "warehouseId",
                label: de ? "Lager" : "Warehouse",
                type: "select",
                options: warehouseOptions,
                required: true,
              },
              {
                name: "methodId",
                label: de ? "Versandart" : "Shipping method",
                type: "select",
                options: methodOptions,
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
        </div>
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
    </div>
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
