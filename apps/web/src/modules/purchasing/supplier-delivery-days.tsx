import { useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { api, ApiError, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  isoWeekdays,
  supplierDeliveryDaysUpdate,
  type IsoWeekday,
  type SupplierDeliveryDaysView,
} from "../../../../../packages/schemas/src/purchasing-delivery-days";
import {
  deliveryWeekdayLabel,
  deliveryWeekdayList,
} from "./delivery-weekday-labels";
import { label, purchasingError } from "./requests";
import styles from "./supplier-workspace.module.css";

function description(days: readonly IsoWeekday[] | null, locale: Locale) {
  return days
    ? deliveryWeekdayList(days, locale)
    : label(locale)(
        "Keine Liefertage hinterlegt",
        "No delivery days configured",
      );
}

export function SupplierDeliveryDays({
  path,
  active,
  locale,
  loading,
  error,
  data,
  onSaved,
}: {
  path: string;
  active: boolean;
  locale: Locale;
  loading: boolean;
  error: unknown;
  data: SupplierDeliveryDaysView | null;
  onSaved: () => void;
}) {
  const L = label(locale);
  const [editor, setEditor] = useState<SupplierDeliveryDaysView | null>(null);

  return (
    <section className={styles.stack}>
      <h4>{L("Liefertage", "Delivery days")}</h4>
      {loading && (
        <Loading
          label={L("Liefertage werden geladen …", "Loading delivery days…")}
        />
      )}
      {error != null && (
        <Alert kind="error">{purchasingError(error, locale)}</Alert>
      )}
      {data && (
        <>
          <p aria-live="polite">{description(data.deliveryWeekdays, locale)}</p>
          {(active || data.deliveryWeekdays) && (
            <div className={styles.actions}>
              <Button
                type="button"
                variant="outline"
                disabled={loading}
                onClick={() => setEditor(data)}
              >
                {L("Liefertage bearbeiten", "Edit delivery days")}
              </Button>
            </div>
          )}
        </>
      )}
      {editor && (
        <DeliveryDaysDialog
          path={path}
          active={active}
          locale={locale}
          initial={editor}
          close={() => setEditor(null)}
          saved={() => {
            setEditor(null);
            onSaved();
          }}
        />
      )}
    </section>
  );
}

function DeliveryDaysDialog({
  path,
  active,
  locale,
  initial,
  close,
  saved,
}: {
  path: string;
  active: boolean;
  locale: Locale;
  initial: SupplierDeliveryDaysView;
  close: () => void;
  saved: () => void;
}) {
  const L = label(locale);
  const [configured, setConfigured] = useState(
    initial.deliveryWeekdays !== null,
  );
  const [weekdays, setWeekdays] = useState(initial.deliveryWeekdays ?? []);
  const [latest, setLatest] = useState<SupplierDeliveryDaysView | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || conflict || (!active && configured)) return;
    const parsed = supplierDeliveryDaysUpdate.safeParse({
      version: (latest ?? initial).version,
      deliveryWeekdays: configured ? weekdays : null,
    });
    if (!parsed.success) {
      setError(
        L(
          "Wähle mindestens einen Liefertag aus.",
          "Select at least one delivery day.",
        ),
      );
      return;
    }

    busy.current = true;
    setPending(true);
    setError("");
    try {
      await put(path, parsed.data);
      saved();
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "VERSION_CONFLICT") {
        setConflict(true);
        setError(
          L(
            "Das Lieferantenprofil wurde geändert. Lade die aktuellen Liefertage und prüfe sie vor dem Speichern.",
            "The supplier profile changed. Load and review the current delivery days before saving.",
          ),
        );
      } else {
        setError(purchasingError(reason, locale));
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function refreshVersion() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      setLatest(await api<SupplierDeliveryDaysView>(path));
      setConflict(false);
    } catch (reason) {
      setError(purchasingError(reason, locale));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Liefertage", "Delivery days")}
      onClose={() => {
        if (!pending) close();
      }}
    >
      <form className={styles.stack} onSubmit={submit}>
        <label className="flex min-h-[var(--ods-mobile-touch-target)] items-center gap-[var(--ods-space-8)]">
          <Checkbox
            checked={configured}
            disabled={pending || (!active && !configured)}
            onChange={(event) => setConfigured(event.target.checked)}
          />
          {L("Liefertage festlegen", "Set delivery days")}
        </label>
        {configured && (
          <fieldset
            className="grid min-w-0 grid-cols-2 gap-x-[var(--ods-space-12)]"
            disabled={pending || !active}
          >
            <legend>
              {L("Regelmäßige Liefertage", "Regular delivery days")}
            </legend>
            {isoWeekdays.map((day) => (
              <label className="flex min-h-[var(--ods-mobile-touch-target)] items-center gap-[var(--ods-space-8)]" key={day}>
                <Checkbox
                  checked={weekdays.includes(day)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setWeekdays((current) =>
                      checked
                        ? [...current, day]
                        : current.filter((value) => value !== day),
                    );
                  }}
                />
                {deliveryWeekdayLabel(day, locale)}
              </label>
            ))}
          </fieldset>
        )}
        {latest && (
          <section aria-live="polite">
            <h4>
              {L(
                "Aktuell hinterlegte Liefertage",
                "Currently saved delivery days",
              )}
            </h4>
            <p>{description(latest.deliveryWeekdays, locale)}</p>
          </section>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          {conflict && (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={refreshVersion}
            >
              {L("Aktuelle Liefertage laden", "Load current delivery days")}
            </Button>
          )}
          <Button
            type="submit"
            disabled={pending || conflict || (!active && configured)}
          >
            {L("Liefertage speichern", "Save delivery days")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={close}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
