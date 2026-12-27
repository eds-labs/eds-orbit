"use client";

import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type ReactNode,
} from "react";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import type { DeliveryShipmentProps } from "@/platform/shell/types";
import { ResourceError } from "@/platform/ui/collection";
import type { ShipmentWorkflowDelivery, ShipmentWorkflowParcel } from "../../../../../packages/schemas/src/logistics-shipment-workflow";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";
import { PrepareManagedShipment } from "./managed-shipping";
import { ShipmentWorkflowBatchPanel } from "./shipment-workflow-batch";
import { ShipmentWorkflowParcelCard } from "./shipment-workflow-parcel";

const batchLimit = 25;

type DispatchBatchParcel = { deliveryId: string; parcel: ShipmentWorkflowParcel };
type DispatchBatch = {
  selection: DispatchBatchParcel[];
  busy: boolean;
  revision: number;
  add: (deliveryId: string, parcels: ShipmentWorkflowParcel[]) => void;
  toggle: (deliveryId: string, parcel: ShipmentWorkflowParcel) => void;
  reconcile: (delivery: ShipmentWorkflowDelivery) => void;
};

const DispatchBatchContext = createContext<DispatchBatch | null>(null);

function selectableParcel(parcel: ShipmentWorkflowParcel) {
  return parcel.cancellationState === "active" &&
    (parcel.canBook || parcel.canHandover || Boolean(parcel.labelFileId));
}

export function DispatchShipmentBatches({ children, scope }: { children: ReactNode; scope: string }) {
  const { project, locale } = useWorkspace();
  const { write } = useFinanceAccess();
  const [selection, setSelection] = useState<DispatchBatchParcel[]>([]);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const reconcile = useCallback((delivery: ShipmentWorkflowDelivery) => {
    setSelection((selected) => {
      const current = new Map(delivery.items.filter(selectableParcel).map((parcel) => [parcel.id, parcel]));
      let changed = false;
      const next = selected.flatMap((entry) => {
        if (entry.deliveryId !== delivery.deliveryId) return [entry];
        const parcel = current.get(entry.parcel.id);
        if (!parcel) {
          changed = true;
          return [];
        }
        if (parcel.version === entry.parcel.version) return [entry];
        changed = true;
        return [{ ...entry, parcel }];
      });
      return changed ? next : selected;
    });
  }, []);

  function add(deliveryId: string, parcels: ShipmentWorkflowParcel[]) {
    setSelection((selected) => {
      const chosen = new Set(selected.map(({ parcel }) => parcel.id));
      return selected.concat(parcels
        .filter((parcel) => !chosen.has(parcel.id))
        .slice(0, batchLimit - selected.length)
        .map((parcel) => ({ deliveryId, parcel })));
    });
  }

  function toggle(deliveryId: string, parcel: ShipmentWorkflowParcel) {
    setSelection((selected) => {
      if (selected.some((entry) => entry.parcel.id === parcel.id))
        return selected.filter((entry) => entry.parcel.id !== parcel.id);
      if (selected.length >= batchLimit) return selected;
      return [...selected, { deliveryId, parcel }];
    });
  }

  return (
    <DispatchBatchContext.Provider value={{ selection, busy, revision, add, toggle, reconcile }}>
      {write && (
        <ShipmentWorkflowBatchPanel
          shippingBase={financePath(project.id) + "/shipping"}
          scopeKey={scope + ":dispatch"}
          selected={selection.map(({ parcel }) => parcel)}
          deselect={() => setSelection([])}
          onChanged={() => setRevision((value) => value + 1)}
          onBusy={setBusy}
          L={(de, en) => locale === "de" ? de : en}
        />
      )}
      {children}
    </DispatchBatchContext.Provider>
  );
}

export function DeliveryShipmentWorkflow(props: DeliveryShipmentProps) {
  const { identity, project } = useWorkspace();
  const { features, modules } = useShell();
  const logistics = modules.find((module) => module.id === "logistics");
  if (!features?.shipmentWorkflow || !logistics || !moduleUsable(logistics)) return null;

  const scope = [identity.user.id, project.workspaceId, project.id, props.deliveryId].join(":");
  return <DeliveryParcels key={scope + ":" + logistics.access} scope={scope} {...props} />;
}

function DeliveryParcels({
  scope,
  deliveryId,
  reference,
  onChanged,
}: DeliveryShipmentProps & { scope: string }) {
  const { project, locale } = useWorkspace();
  const { write, owner } = useFinanceAccess();
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const heading = useId();
  const shippingBase = financePath(project.id) + "/shipping";
  const path = `${shippingBase}/workflow/deliveries/${deliveryId}`;
  const resource = useResource<ShipmentWorkflowDelivery>(path);
  const [lastDelivery, setLastDelivery] = useState<ShipmentWorkflowDelivery>();
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [localBusy, setLocalBusy] = useState(false);
  const batch = useContext(DispatchBatchContext);
  const reconcile = batch?.reconcile;
  const revision = batch?.revision;
  const seenRevision = useRef(revision);
  const batchBusy = batch?.busy ?? localBusy;

  const incoming = resource.path === path && resource.data?.deliveryId === deliveryId
    ? resource.data : null;
  useEffect(() => {
    if (!incoming) return;
    setLastDelivery(incoming);
    reconcile?.(incoming);
  }, [incoming, reconcile]);
  useEffect(() => {
    if (seenRevision.current === revision) return;
    seenRevision.current = revision;
    resource.refresh();
    onChanged?.();
  }, [revision, resource.refresh, onChanged]);
  const delivery = incoming ?? lastDelivery;
  const error = resource.errorPath === path ? resource.error : null;
  const selectable = delivery?.items.filter(selectableParcel) ?? [];
  const selected = batch ? batch.selection.map(({ parcel }) => parcel)
    : selectable.filter(({ id }) => selectedIds.has(id));
  const checkedIds = new Set(selected.map(({ id }) => id));
  const canWrite = write && !error && !batchBusy;
  const assignable = delivery?.parcelLines.some((line) => line.remainingQuantity > 0 && !line.separateSetConflict);
  const replacedIds = new Set(delivery?.items.flatMap((parcel) =>
    parcel.replacesShipmentId && parcel.cancellationState !== "cancelled" ? [parcel.replacesShipmentId] : [],
  ));

  function toggle(parcel: ShipmentWorkflowParcel) {
    if (batch) {
      batch.toggle(deliveryId, parcel);
      return;
    }
    const { id } = parcel;
    setSelectedIds((previous) => {
      const current = new Set(selectable.filter((parcel) => previous.has(parcel.id)).map((parcel) => parcel.id));
      if (current.has(id)) current.delete(id);
      else if (current.size < batchLimit) current.add(id);
      return current;
    });
  }

  function changed() {
    resource.refresh();
    onChanged?.();
  }

  return (
    <section className="work-stack min-w-0" aria-labelledby={heading} data-testid="delivery-shipment-workflow">
      <div className="flex flex-wrap items-center justify-between gap-ods-8">
        <h3 id={heading} className="[font-weight:var(--ods-weight-semibold)]">{L("Sendungen und Pakete", "Shipments and parcels")}</h3>
        {delivery && (
          <Button size="sm" type="button" variant="ghost" disabled={resource.loading || batchBusy} onClick={changed}>
            {L("Versandstatus aktualisieren", "Refresh shipping status")}
          </Button>
        )}
      </div>
      {(error?.status === 401 || error?.status === 403) ? (
        <Alert>{L("Die Versanddaten sind für deine Rolle nicht verfügbar.", "Shipping details are unavailable to your role.")}</Alert>
      ) : (
        <>
          {error && <ResourceError error={error} retry={resource.refresh} />}
          {!delivery && !error && <Loading label={L("Pakete werden geladen …", "Loading parcels…")} />}
          {delivery && (
            <>
              <p className="text-ods-body">{L("Warenausgang mit Lieferschein gebucht", "Goods issue booked with delivery note")} · {reference}</p>
              {canWrite && assignable && (
                <PrepareManagedShipment
                  base={shippingBase}
                  deliveries={[{ id: deliveryId, externalKey: reference, lines: [] }]}
                  initialDeliveryId={deliveryId}
                  defaults={delivery.defaults}
                  onChanged={changed}
                  L={L}
                />
              )}
              {canWrite && delivery.items.length === 0 && !assignable && (
                <Empty title={L("Keine versendbaren Paketpositionen", "No parcel positions available to ship")} />
              )}
              {write && (
                <>
                  {selectable.length > 1 && (
                    <Button
                      size="sm"
                      type="button"
                      variant="outline"
                      disabled={!canWrite || selected.length >= batchLimit || selectable.every(({ id }) => checkedIds.has(id))}
                      onClick={() => {
                        if (batch) batch.add(deliveryId, selectable);
                        else setSelectedIds(new Set(selectable.slice(0, batchLimit).map(({ id }) => id)));
                      }}
                    >
                      {selectable.length > batchLimit
                        ? L("Erste 25 Pakete auswählen", "Select the first 25 parcels")
                        : L("Alle Pakete für Stapel auswählen", "Select all parcels for batch")}
                    </Button>
                  )}
                  {!batch && (
                    <ShipmentWorkflowBatchPanel
                      shippingBase={shippingBase}
                      scopeKey={scope}
                      selected={selected}
                      deselect={() => setSelectedIds(new Set())}
                      onChanged={changed}
                      onBusy={setLocalBusy}
                      L={L}
                    />
                  )}
                </>
              )}
              {delivery.items.map((parcel) => (
                <ShipmentWorkflowParcelCard
                  key={parcel.id}
                  shippingBase={shippingBase}
                  delivery={delivery}
                  reference={reference}
                  parcel={parcel}
                  eligibleForReplacement={Boolean(assignable && parcel.cancellationState === "cancelled" && !replacedIds.has(parcel.id))}
                  write={canWrite}
                  owner={owner}
                  selection={write && selectable.some(({ id }) => id === parcel.id) ? {
                    checked: checkedIds.has(parcel.id),
                    disabled: !canWrite || (!checkedIds.has(parcel.id) && selected.length >= batchLimit),
                    toggle: () => toggle(parcel),
                  } : undefined}
                  onChanged={changed}
                  L={L}
                />
              ))}
              {!canWrite && !delivery.items.length && <Empty title={L("Noch keine Pakete vorhanden", "No parcels yet")} />}
            </>
          )}
        </>
      )}
    </section>
  );
}
