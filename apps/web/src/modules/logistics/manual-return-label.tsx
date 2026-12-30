"use client";

import { useFinanceAccess } from "./access";

import { useState } from "react";
import { Alert } from "@/components/ui/primitives";
import { api, post } from "@/lib/api";
import { ActionForm, formText } from "@/platform/ui/action-form";
import {
  actualCostFields,
  actualCostFromForm,
} from "./shipment-operational-facts";

type Localize = (de: string, en: string) => string;

export function ManualReturnLabel({
  path,
  hasLabel,
  labelHref,
  L,
  onChanged,
}: {
  path: string;
  hasLabel: boolean;
  labelHref: string;
  L: Localize;
  onChanged: () => void;
}) {
  const { owner } = useFinanceAccess();
  const [uploaded, setUploaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <details className="work-stack">
      <summary>{L("Externes Retourenlabel", "External return label")}</summary>
      {(hasLabel || uploaded) && (
        <p role="status">{L("PDF-Etikett gespeichert.", "PDF label saved.")}</p>
      )}
      <label>
        {L("Retourenlabel als PDF hochladen", "Upload PDF return label")}
        <input
          type="file"
          accept="application/pdf,.pdf"
          disabled={busy}
          onChange={async (event) => {
            const field = event.currentTarget;
            const file = field.files?.[0];
            field.value = "";
            if (!file) return;
            setError("");
            setBusy(true);
            try {
              await api(path + "/label-file", {
                method: "PUT",
                body: file,
                headers: { "Content-Type": "application/octet-stream" },
              });
              setUploaded(true);
            } catch {
              setError(
                L(
                  "Das Retourenlabel konnte nicht hochgeladen werden.",
                  "Could not upload the return label.",
                ),
              );
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {uploaded && !hasLabel && (
        <a className="text-link" href={labelHref}>
          {L("Etikett herunterladen", "Download label")}
        </a>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      <ActionForm
        title={L("Rücktransport bestätigen", "Confirm return transport")}
        submit={L("Rücktransport bestätigen", "Confirm return transport")}
        submitDisabled={busy}
        fields={[
          {
            name: "trackingNumber",
            label: L("Retouren-Sendungsnummer", "Return tracking number"),
            required: false,
          },
          ...(owner ? actualCostFields(L).filter(({ name }) => name !== "actualCostBasis") : []),
          {
            name: "confirmed",
            label: L(
              "Der Rücktransport wurde extern beauftragt.",
              "The return transport was arranged externally.",
            ),
            type: "checkbox",
          },
        ]}
        onSubmit={async (form, key) => {
          await post(path + "/external-dispatch", {
            externalKey: key,
            confirmed: form.has("confirmed"),
            trackingNumber: formText(form, "trackingNumber") || undefined,
            actualCost: owner ? actualCostFromForm(form, L).actualCost : undefined,
          });
          onChanged();
        }}
      />
    </details>
  );
}
