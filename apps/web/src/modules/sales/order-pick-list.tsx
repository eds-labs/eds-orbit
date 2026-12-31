"use client";

import { useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Alert, Button, Input, Modal } from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  SalesPickListPreview,
  SalesPickListConfirmation,
} from "../../../../../packages/schemas/src/sales-pick-list";
import type { SalesOrderReservationLine } from "../../../../../packages/schemas/src/sales-order-reservation";
import {
  compareSalesQuantities,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities";
import {
  displaySalesQuantity,
  parsePositionQuantity,
} from "./sales-position-values";
import styles from "./order-pick-list.module.css";

type PickRequest = { lines?: { lineId: string; quantity: SalesQuantity }[] };
type Labels = (de: string, en: string) => string;

function PickSheet({
  plan,
  reference,
  locale,
  L,
}: {
  plan: SalesPickListPreview;
  reference: string;
  locale: Locale;
  L: Labels;
}) {
  return (
    <div className="work-stack min-w-0">
      <p className="[font-weight:var(--ods-weight-semibold)] [overflow-wrap:anywhere]">
        {L("Auftrag", "Order")} {reference}
      </p>
      {plan.groups.map((group) => (
        <section
          className="work-stack min-w-0 rounded-ods-control border p-ods-12"
          key={`${group.warehouseId}:${group.binId}`}
        >
          <h3 className="[font-weight:var(--ods-weight-semibold)] [overflow-wrap:anywhere]">
            {[group.warehouseCode, group.warehouseName, group.binCode]
              .filter(Boolean)
              .join(" · ") || L("Lagerplatz", "Stock location")}
          </h3>
          <ul className="work-stack min-w-0">
            {group.positions.map((position) => (
              <li
                className="border-t pt-ods-8 [overflow-wrap:anywhere]"
                key={`${position.lineId}:${position.itemId}:${position.traceId}`}
              >
                <div>
                  <strong>{position.sku}</strong> · {position.itemTitle}
                </div>
                <div>
                  {L("Pos.", "Line")} {position.lineNo} ·{" "}
                  {displaySalesQuantity(position.quantity, locale)}{" "}
                  {position.unitCode}
                </div>
                {(position.lotNumber ||
                  position.serialNumber ||
                  position.expiryDate) && (
                  <div>
                    {[
                      position.lotNumber &&
                        `${L("Charge", "Lot")} ${position.lotNumber}`,
                      position.serialNumber &&
                        `${L("Serie", "Serial")} ${position.serialNumber}`,
                      position.expiryDate &&
                        `${L("MHD", "Expiry")} ${position.expiryDate}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function OrderPickList({
  path,
  reference,
  lines,
  locale,
}: {
  path: string;
  reference: string;
  lines: SalesOrderReservationLine[];
  locale: Locale;
}) {
  const L: Labels = (de, en) => (locale === "de" ? de : en);
  const title = L("Pickliste", "Pick list");
  const [open, setOpen] = useState(false);
  const [partial, setPartial] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{
    plan: SalesPickListPreview;
    request: PickRequest;
    requestId: string;
  }>();
  const [receipt, setReceipt] = useState<SalesPickListConfirmation>();
  const [checked, setChecked] = useState(false);
  const [issue, setIssue] = useState<string>();
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const busy = useRef(false);

  function resetPreview() {
    setPreview(undefined);
    setChecked(false);
    setIssue(undefined);
  }

  function close() {
    if (busy.current) return;
    if (!uncertain) {
      resetPreview();
      setReceipt(undefined);
    }
    setOpen(false);
  }

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const requested: NonNullable<PickRequest["lines"]> = [];
    if (partial) {
      for (const line of lines) {
        const input = quantities[line.lineId]?.trim();
        if (!input || /^(?:0+)(?:[.,]0+)?$/u.test(input)) continue;
        const quantity = parsePositionQuantity(input);
        if (
          quantity === undefined ||
          compareSalesQuantities(quantity, line.bound) > 0
        ) {
          setIssue(
            L(
              "Prüfe die Teilmenge je Position.",
              "Check the partial quantity for each line.",
            ),
          );
          return;
        }
        requested.push({ lineId: line.lineId, quantity });
      }
      if (!requested.length) {
        setIssue(
          L(
            "Gib mindestens eine Teilmenge ein.",
            "Enter at least one partial quantity.",
          ),
        );
        return;
      }
    }
    const request = partial ? { lines: requested } : {};
    busy.current = true;
    setIssue(undefined);
    setPending(true);
    try {
      const plan = await post<SalesPickListPreview>(`${path}/preview`, request);
      setPreview({ plan, request, requestId: crypto.randomUUID() });
    } catch (error) {
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        setIssue(
          L(
            "Die Pickliste ist hier nicht verfügbar.",
            "The pick list is unavailable here.",
          ),
        );
      } else if (
        error instanceof ApiError &&
        error.code === "PICK_LIST_EMPTY"
      ) {
        setIssue(
          L(
            "Für diesen Auftrag sind keine reservierten Positionen zum Picken offen.",
            "This order has no reserved positions left to pick.",
          ),
        );
      } else {
        setIssue(
          L(
            "Die Pickliste konnte nicht erstellt werden. Aktualisiere die Reservierungen und prüfe die Mengen.",
            "Could not create the pick list. Refresh reservations and check the quantities.",
          ),
        );
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function confirm() {
    if (!preview || !checked || busy.current) return;
    busy.current = true;
    setIssue(undefined);
    setPending(true);
    try {
      const result = await post<SalesPickListConfirmation>(`${path}/confirm`, {
        ...preview.request,
        requestId: preview.requestId,
        previewToken: preview.plan.previewToken,
      });
      setReceipt(result);
      setUncertain(false);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        resetPreview();
        setUncertain(false);
        setIssue(
          error.code === "PICK_LIST_ALREADY_CONFIRMED"
            ? L(
                "Für diese Reservierung wurde bereits ein Pick bestätigt. Eine weitere Pickliste ist nach Fortschritt am Auftrag verfügbar.",
                "A pick was already confirmed for this reservation. Another pick list is available once the order progresses.",
              )
            : L(
                "Die Reservierungen haben sich geändert. Erstelle eine neue Pickliste.",
                "The reservations have changed. Create a new pick list.",
              ),
        );
      } else if (error instanceof ApiError && error.status < 500) {
        setIssue(
          L(
            "Die Bestätigung ist hier nicht verfügbar.",
            "Confirmation is unavailable here.",
          ),
        );
      } else {
        setUncertain(true);
        setIssue(
          L(
            "Die Bestätigung konnte nicht geprüft werden. Sende dieselbe Bestätigung erneut.",
            "Could not verify the confirmation. Retry the same confirmation.",
          ),
        );
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <div>
        <Button type="button" variant="outline" onClick={() => setOpen(true)}>
          {title}
        </Button>
      </div>
      {open && (
        <Modal
          title={title}
          onClose={close}
          closeLabel={L("Dialog schließen", "Close dialog")}
          wide
        >
          <div className="work-stack min-w-0" aria-busy={pending}>
            {issue && <Alert kind="error">{issue}</Alert>}
            {receipt && (
              <Alert kind="success">
                {L("Kommissionierung bestätigt.", "Picking confirmed.")}
              </Alert>
            )}
            {preview ? (
              <>
                <PickSheet
                  plan={preview.plan}
                  reference={reference}
                  locale={locale}
                  L={L}
                />
                {createPortal(
                  <section
                    className={styles.printOnly}
                    data-testid="sales-pick-print"
                  >
                    <h1>{title}</h1>
                    <PickSheet
                      plan={preview.plan}
                      reference={reference}
                      locale={locale}
                      L={L}
                    />
                  </section>,
                  document.body,
                )}
                <p className="field-hint">
                  {L(
                    "Der physische Bestand wird bei der Lieferung gebucht.",
                    "Posting the delivery updates physical stock.",
                  )}
                </p>
                {!receipt && (
                  <label className="flex items-start gap-ods-8">
                    <input
                      type="checkbox"
                      className="mt-ods-4"
                      checked={checked}
                      disabled={pending || uncertain}
                      onChange={(event) =>
                        setChecked(event.currentTarget.checked)
                      }
                    />
                    {L(
                      "Alle aufgeführten Positionen sind gepickt.",
                      "All listed positions have been picked.",
                    )}
                  </label>
                )}
                <div className="flex flex-wrap gap-ods-8">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => window.print()}
                    disabled={pending}
                  >
                    {L("Pickliste drucken", "Print pick list")}
                  </Button>
                  {!receipt && !uncertain && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={resetPreview}
                      disabled={pending}
                    >
                      {L("Mengen ändern", "Change quantities")}
                    </Button>
                  )}
                  {!receipt && (
                    <Button
                      type="button"
                      onClick={() => void confirm()}
                      disabled={!checked || pending}
                    >
                      {uncertain
                        ? L("Bestätigung erneut senden", "Retry confirmation")
                        : L("Pick bestätigen", "Confirm pick")}
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <form
                className="work-stack min-w-0"
                onSubmit={(event) => void prepare(event)}
              >
                <fieldset className="work-stack min-w-0" disabled={pending}>
                  <label className="flex items-start gap-ods-8">
                    <input
                      type="checkbox"
                      className="mt-ods-4"
                      checked={partial}
                      onChange={(event) =>
                        setPartial(event.currentTarget.checked)
                      }
                    />
                    {L("Teilmenge kommissionieren", "Pick a partial quantity")}
                  </label>
                  {partial &&
                    lines.map((line) => (
                      <label
                        className="field-label [overflow-wrap:anywhere]"
                        key={line.lineId}
                      >
                        {line.description} · {L("Reserviert", "Reserved")}{" "}
                        {displaySalesQuantity(line.bound, locale)} {line.unit}
                        <Input
                          inputMode="decimal"
                          maxLength={14}
                          value={quantities[line.lineId] ?? ""}
                          onChange={(event) => {
                            const value = event.currentTarget.value;
                            setQuantities((current) => ({
                              ...current,
                              [line.lineId]: value,
                            }));
                          }}
                        />
                      </label>
                    ))}
                </fieldset>
                <div>
                  <Button type="submit" disabled={pending}>
                    {L("Pickliste erstellen", "Generate pick list")}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
