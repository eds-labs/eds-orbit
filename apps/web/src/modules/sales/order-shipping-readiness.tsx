"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import { ApiError, api, onApiEvent, put } from "@/lib/api";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities";
import type {
  SalesShippingReadiness,
  SalesShippingReadinessPolicy,
} from "../../../../../packages/schemas/src/sales-shipping-readiness";
import { financePath } from "./api";
import {
  displaySalesQuantity,
  hasSalesQuantity,
} from "./sales-position-values";

const stateLabels = {
  ready: { de: "Versandbereit", en: "Ready to ship", tone: "success" },
  blocked: { de: "Versand gesperrt", en: "Shipping blocked", tone: "warning" },
  picking: {
    de: "In Kommissionierung",
    en: "Picking in progress",
    tone: "blue",
  },
  not_applicable: {
    de: "Nicht anwendbar",
    en: "Not applicable",
    tone: "neutral",
  },
} as const satisfies Record<
  SalesShippingReadiness["state"],
  {
    de: string;
    en: string;
    tone: "success" | "warning" | "blue" | "neutral";
  }
>;

export const shippingReadinessReasonLabels = {
  ORDER_NOT_RELEASED: ["Auftrag freigeben.", "Release the order."],
  ORDER_CLOSED: ["Der Auftrag ist geschlossen.", "The order is closed."],
  NOT_WAREHOUSE_SHIPMENT: [
    "Der Auftrag wird nicht aus dem Lager versandt.",
    "This order is not shipped from the warehouse.",
  ],
  NO_OPEN_PHYSICAL_LINES: [
    "Es gibt keine offenen Warenpositionen.",
    "No outstanding goods lines remain.",
  ],
  PICK_IN_PROGRESS: [
    "Die Kommissionierung für diesen Auftrag wurde bereits bestätigt.",
    "Picking has already been confirmed for this order.",
  ],
  NO_RESERVATIONS: [
    "Für offene Positionen ist noch kein Bestand reserviert.",
    "No stock is reserved for the outstanding lines yet.",
  ],
  PARTIAL_DELIVERY_DISABLED: [
    "Auf vollständige Reservierung warten oder Teillieferung erlauben.",
    "Wait for full reservation or allow partial delivery.",
  ],
  SHIPPING_ADDRESS_REQUIRED: [
    "Lieferadresse ergänzen.",
    "Enter a delivery address.",
  ],
  SHIPPING_ADDRESS_MISMATCH: [
    "Lieferadresse und Versandziel prüfen.",
    "Check the delivery address and shipping destination.",
  ],
  SHIPPING_METHOD_REQUIRED: [
    "Versandart auswählen.",
    "Select a shipping method.",
  ],
  SHIPPING_METHOD_UNAVAILABLE: [
    "Die gewählte Versandart ist nicht verfügbar.",
    "The selected shipping method is unavailable.",
  ],
  INVENTORY_UNAVAILABLE: [
    "Das Lager ist nicht verfügbar.",
    "Inventory is unavailable.",
  ],
  RESERVATION_UNAVAILABLE: [
    "Die Reservierung konnte nicht geprüft werden.",
    "The reservation could not be verified.",
  ],
  PAYMENT_REQUIRED: [
    "Die erforderliche Zahlung ist noch nicht gedeckt.",
    "The required payment is not fully covered yet.",
  ],
  PAYMENT_REVISION_CHANGED: [
    "Zahlungsdeckung für die aktuelle Auftragsrevision prüfen.",
    "Check payment coverage for the current order revision.",
  ],
  PAYMENT_CHECK_UNAVAILABLE: [
    "Die Zahlungsdeckung konnte nicht geprüft werden.",
    "Payment coverage could not be verified.",
  ],
  TRANSPORT_CONTEXT_REQUIRED: [
    "Transportdaten und Versandbedingungen vervollständigen.",
    "Complete transport details and shipping requirements.",
  ],
  PRODUCT_RESTRICTED: [
    "Eine Produktbeschränkung verhindert den Versand.",
    "A product restriction prevents shipping.",
  ],
  SHIPPING_TAX_REVIEW_REQUIRED: [
    "Steuerliche Behandlung der Lieferung prüfen.",
    "Review the tax treatment of the shipment.",
  ],
  SHIPMENT_REVIEW_REQUIRED: [
    "Die Lieferung muss geprüft werden.",
    "The shipment needs review.",
  ],
} as const satisfies Record<
  SalesShippingReadiness["reasons"][number],
  readonly [string, string]
>;

export function shippingReadinessReasonLabel(code: string, locale: "de" | "en") {
  return Object.hasOwn(shippingReadinessReasonLabels, code)
    ? shippingReadinessReasonLabels[code as keyof typeof shippingReadinessReasonLabels][locale === "de" ? 0 : 1]
    : undefined;
}

type Problem = "permission" | "conflict" | "unavailable" | "request";

function permissionError(error: unknown) {
  return error instanceof ApiError && [401, 403].includes(error.status);
}

export function OrderShippingReadiness({
  record,
  canWrite,
}: {
  record: SalesRecord;
  canWrite: boolean;
}) {
  const { project, locale } = useWorkspace();
  const titleId = useId();
  const orderPath = `${financePath(project.id)}/sales/orders/${encodeURIComponent(record.id)}`;
  const path = `${orderPath}/shipping-readiness`;
  const [snapshot, setSnapshot] = useState<SalesShippingReadiness>();
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadProblem, setLoadProblem] = useState<Problem>();
  const [saveProblem, setSaveProblem] = useState<Problem>();
  const L = (de: string, en: string) => (locale === "de" ? de : en);

  useEffect(() => {
    const controller = new AbortController();
    api<SalesShippingReadiness>(path, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setSnapshot(result);
        setLoadProblem(undefined);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setSnapshot(undefined);
        setLoadProblem(permissionError(error) ? "permission" : "request");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, refreshVersion]);

  const refresh = useCallback(() => {
    setLoading(true);
    setRefreshVersion((previous) => previous + 1);
  }, []);

  useEffect(() => {
    const projectPath = `/projects/${project.id}`;
    const unsubscribe = onApiEvent((event) => {
      if (event.type !== "write") return;
      const changedOrder =
        event.path.startsWith(`${orderPath}/`) &&
        event.path !== `${path}/policy` &&
        !event.path.endsWith("/preview");
      const receivedOrder =
        event.path.startsWith(`${projectPath}/purchasing/`) &&
        event.path.endsWith("/receipts");
      if (
        changedOrder ||
        receivedOrder ||
        event.path.startsWith(`${projectPath}/inventory/`) ||
        event.path.startsWith(`${projectPath}/finance/order-advances/`)
      ) refresh();
    });
    window.addEventListener("focus", refresh);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", refresh);
    };
  }, [orderPath, path, project.id, refresh]);

  async function savePolicy(partialDeliveryAllowed: boolean) {
    if (!snapshot || loading || saving) return;
    setSaving(true);
    setSaveProblem(undefined);
    try {
      const policy = await put<SalesShippingReadinessPolicy>(`${path}/policy`, {
        expectedPolicyVersion: snapshot.policyVersion,
        partialDeliveryAllowed,
      });
      setSnapshot((current) => current && { ...current, ...policy });
      refresh();
    } catch (error) {
      if (permissionError(error)) {
        setSaveProblem("permission");
      } else if (
        error instanceof ApiError &&
        error.code === "SHIPPING_READINESS_POLICY_CONFLICT"
      ) {
        setSaveProblem("conflict");
        refresh();
      } else if (
        error instanceof ApiError &&
        (error.status === 404 ||
          error.code === "SHIPPING_READINESS_POLICY_UNAVAILABLE" ||
          error.code === "ORDER_PICK_HEADER_LOCKED")
      ) {
        setSaveProblem("unavailable");
        refresh();
      } else {
        setSaveProblem("request");
      }
    } finally {
      setSaving(false);
    }
  }

  const state = snapshot && stateLabels[snapshot.state];
  const partiallyReady =
    snapshot?.state === "ready" &&
    snapshot.lines.some(
      ({ ready, outstanding }) =>
        compareSalesQuantities(ready, outstanding) < 0,
    );
  const readyLines =
    snapshot?.state === "ready"
      ? snapshot.lines.filter(({ ready }) => hasSalesQuantity(ready))
      : [];
  const policyLabel = L("Teillieferung erlaubt", "Partial delivery allowed");
  const showPolicy =
    snapshot && snapshot.state !== "not_applicable" && record.state === "open";
  const editPolicy =
    canWrite && snapshot?.state !== "picking" && saveProblem !== "permission";
  const saveMessages = {
    permission: L(
      "Keine Berechtigung, die Teillieferungseinstellung zu ändern.",
      "You do not have permission to change the partial delivery setting.",
    ),
    conflict: L(
      "Die Einstellung wurde zwischenzeitlich geändert. Prüfen Sie den aktuellen Wert und versuchen Sie es erneut.",
      "The setting changed in the meantime. Check the current value and try again.",
    ),
    unavailable: L(
      "Die Teillieferungseinstellung kann in diesem Auftragsstatus nicht geändert werden.",
      "The partial delivery setting cannot be changed in the current order state.",
    ),
    request: L(
      "Die Teillieferungseinstellung konnte nicht gespeichert werden.",
      "The partial delivery setting could not be saved.",
    ),
  };

  return (
    <section
      className="work-stack min-w-0 rounded-lg border border-border p-ods-12"
      aria-labelledby={titleId}
      data-testid="sales-order-shipping-readiness"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-ods-12">
        <h3 className="[font-weight:var(--ods-weight-semibold)]" id={titleId}>
          {L("Versandbereitschaft", "Shipping readiness")}
        </h3>
        {loadProblem !== "permission" && (
          <Button
            type="button"
            className="min-h-[var(--ods-mobile-touch-target)]"
            variant="ghost"
            size="sm"
            aria-disabled={loading || saving}
            onClick={() => {
              if (!loading && !saving) refresh();
            }}
          >
            {L(
              "Versandbereitschaft aktualisieren",
              "Refresh shipping readiness",
            )}
          </Button>
        )}
      </div>
      <div aria-live="polite">
        {loading || saving ? (
          <p className="field-hint">
            {saving
              ? L(
                  "Teillieferungseinstellung wird gespeichert …",
                  "Saving partial delivery setting…",
                )
              : L(
                  "Versandbereitschaft wird geprüft …",
                  "Checking shipping readiness…",
                )}
          </p>
        ) : (
          state && (
            <Badge tone={state.tone}>
              {partiallyReady
                ? L("Teilweise versandbereit", "Partially ready to ship")
                : state[locale]}
            </Badge>
          )
        )}
      </div>
      {loadProblem && !loading && (
        <Alert kind="error">
          {loadProblem === "permission"
            ? L(
                "Die Versandbereitschaft ist für diesen Auftrag nicht zugänglich.",
                "Shipping readiness is not accessible for this order.",
              )
            : L(
                "Die Versandbereitschaft konnte nicht geladen werden.",
                "Shipping readiness could not be loaded.",
              )}
        </Alert>
      )}
      {saveProblem && <Alert kind="error">{saveMessages[saveProblem]}</Alert>}
      {!loading && !saving && snapshot && snapshot.reasons.length > 0 && (
        <ul className="list-disc space-y-ods-4 ps-ods-20 text-ods-label">
          {snapshot.reasons.map((reason) => (
            <li key={reason}>
              {shippingReadinessReasonLabels[reason][locale === "de" ? 0 : 1]}
            </li>
          ))}
        </ul>
      )}
      {!loading && !saving && readyLines.length > 0 && (
        <div className="grid gap-ods-4">
          <h4 className="text-ods-label [font-weight:var(--ods-weight-medium)]">
            {L("Versandfähige Mengen", "Quantities ready to ship")}
          </h4>
          <ul
            className="grid gap-ods-4 text-ods-label"
            role="list"
            aria-label={L("Versandfähige Mengen", "Quantities ready to ship")}
          >
            {readyLines.map(({ lineId, ready, unit }) => {
              const index = record.lines.findIndex(
                (line) => line.id === lineId,
              );
              const line = record.lines[index];
              const position =
                line?.position ?? (index >= 0 ? index + 1 : undefined);
              const label =
                position === undefined
                  ? L("Position", "Line")
                  : L(`Pos. ${position}`, `Line ${position}`);
              return (
                <li
                  key={lineId}
                  className="flex flex-wrap justify-between gap-x-ods-12"
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {label}
                    {line?.description && ` · ${line.description}`}
                  </span>
                  <strong className="whitespace-nowrap tabular-nums">
                    {displaySalesQuantity(ready, locale)}
                    {unit && ` ${unit}`}
                  </strong>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {showPolicy &&
        (editPolicy ? (
          <label className="flex min-h-[var(--ods-mobile-touch-target)] w-fit items-center gap-ods-8 text-ods-label">
            <input
              type="checkbox"
              checked={snapshot.partialDeliveryAllowed}
              aria-disabled={loading || saving}
              onChange={(event) => void savePolicy(event.currentTarget.checked)}
            />
            {policyLabel}
          </label>
        ) : (
          <p className="text-ods-label">
            {policyLabel} ·{" "}
            {snapshot.partialDeliveryAllowed ? L("Ja", "Yes") : L("Nein", "No")}
          </p>
        ))}
    </section>
  );
}
