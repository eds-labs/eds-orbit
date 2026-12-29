"use client";

import { useState } from "react";
import { Alert, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { ShipmentCommerceEligibility } from "../../../../../packages/schemas/src/logistics-commerce-read";
import { workflowIssue, type LocalizeShipment } from "./shipment-workflow-text";

export function ShipmentCommerceDecision({
  path,
  L,
}: {
  path: string;
  L: LocalizeShipment;
}) {
  const [open, setOpen] = useState(false);
  const assessment = useResource<ShipmentCommerceEligibility>(
    open ? path : null,
  );
  const channel = assessment.data?.channel;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {L("Verkaufskanal und Versandregel", "Sales channel and shipping rule")}
      </summary>
      {open && assessment.loading && <Loading />}
      {open && assessment.error && (
        <Alert kind="error">
          {L(
            "Kanalentscheidung konnte nicht geladen werden.",
            "Could not load the channel decision.",
          )}
        </Alert>
      )}
      {open && channel?.status === "blocked" && (
        <Alert kind="error">
          {workflowIssue(channel.reasonCode, L) ??
            L(
              "Die Kanalentscheidung erfordert eine Prüfung.",
              "The channel decision needs review.",
            )}
        </Alert>
      )}
      {open && channel?.status === "mapped" && (
        <p>
          {channel.reasonCode === "RATE_UNAVAILABLE" ||
          channel.reasonCode === "CURRENCY_MISMATCH"
            ? L(
                "Die Versandart ist freigegeben. Ein passender Tarif ist nicht verfügbar.",
                "The shipping method is approved. No applicable rate is available.",
              )
            : channel.ruleScope === "channel"
              ? L(
                  "Freigegebene Versandart mit Kanalregel.",
                  "Approved shipping method with a channel rule.",
                )
              : channel.ruleScope === "project"
                ? L(
                    "Freigegebene Versandart mit projektweiter Regel.",
                    "Approved shipping method with a project-wide rule.",
                  )
                : L(
                    "Freigegebene Versandart mit Basistarif.",
                    "Approved shipping method with the base tariff.",
                  )}
        </p>
      )}
      {open && channel?.status === "internal" && (
        <p>
          {L(
            "Interner Auftrag mit projektweiten Regeln.",
            "Internal order with project-wide rules.",
          )}
        </p>
      )}
      {open && channel?.status === "unsupported" && (
        <p>
          {L(
            "Keine Kanalentscheidung verfügbar.",
            "No channel decision available.",
          )}
        </p>
      )}
    </details>
  );
}
