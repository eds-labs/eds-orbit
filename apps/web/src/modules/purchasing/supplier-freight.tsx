import { useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { api, ApiError, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  supplierFreightUpdate,
  type SupplierFreightView,
} from "../../../../../packages/schemas/src/purchasing-freight";
import { label, purchasingError } from "./requests";
import styles from "./supplier-workspace.module.css";

const formatNet = (net: string, locale: Locale) =>
  locale === "de" ? net.replace(".", ",") : net;

function FreightTerms({
  freight,
  locale,
}: {
  freight: SupplierFreightView["freight"];
  locale: Locale;
}) {
  const L = label(locale);
  if (!freight)
    return (
      <p>
        {L("Keine Frachtkosten hinterlegt", "No freight charge configured")}
      </p>
    );

  const { currency, net, freeFromNet } = freight;
  return (
    <dl className={styles.formGrid}>
      <div className={styles.priceRevisionDetails}>
        <dt>{L("Frachtkosten (netto)", "Freight charge (net)")}</dt>
        <dd>
          {formatNet(net, locale)} {currency}
        </dd>
      </div>
      <div className={styles.priceRevisionDetails}>
        <dt>{L("Frachtfrei ab (netto)", "Free freight from (net)")}</dt>
        <dd>
          {freeFromNet === null
            ? L("Keine Frachtfreigrenze", "No free-freight threshold")
            : `${formatNet(freeFromNet, locale)} ${currency}`}
        </dd>
      </div>
    </dl>
  );
}

export function SupplierFreight({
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
  data: SupplierFreightView | null;
  onSaved: () => void;
}) {
  const L = label(locale);
  const [editor, setEditor] = useState<SupplierFreightView | null>(null);
  return (
    <section className={styles.stack}>
      <h4>{L("Frachtkosten", "Freight charges")}</h4>
      {loading && (
        <Loading
          label={L("Frachtkosten werden geladen …", "Loading freight charges…")}
        />
      )}
      {error != null && (
        <Alert kind="error">{purchasingError(error, locale)}</Alert>
      )}
      {data && (
        <>
          <div aria-live="polite">
            <FreightTerms freight={data.freight} locale={locale} />
          </div>
          {(active || data.freight) && (
            <div className={styles.actions}>
              <Button
                type="button"
                variant="outline"
                disabled={loading}
                onClick={() => setEditor(data)}
              >
                {L("Frachtkosten bearbeiten", "Edit freight charges")}
              </Button>
            </div>
          )}
        </>
      )}
      {editor && (
        <FreightDialog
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

function FreightDialog({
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
  initial: SupplierFreightView;
  close: () => void;
  saved: () => void;
}) {
  const L = label(locale);
  const stored = initial.freight;
  const [enabled, setEnabled] = useState(stored !== null);
  const [waive, setWaive] = useState(stored?.freeFromNet != null);
  const [net, setNet] = useState(formatNet(stored?.net ?? "", locale));
  const [currency, setCurrency] = useState(stored?.currency ?? "");
  const [freeFromNet, setFreeFromNet] = useState(
    formatNet(stored?.freeFromNet ?? "", locale),
  );
  const [latest, setLatest] = useState<SupplierFreightView | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || conflict || (!active && enabled)) return;
    const parsed = supplierFreightUpdate.safeParse({
      version: (latest ?? initial).version,
      freight: enabled
        ? {
            currency,
            net: net.trim().replace(",", "."),
            freeFromNet: waive ? freeFromNet.trim().replace(",", ".") : null,
          }
        : null,
    });
    if (!parsed.success) {
      setError(
        L(
          "Gib Nettobeträge ab null mit bis zu sechs Nachkommastellen und einen gültigen Währungscode ein.",
          "Enter nonnegative net amounts with up to six decimal places and a valid currency code.",
        ),
      );
      return;
    }

    busy.current = true;
    setPending(true);
    setError(null);
    try {
      await put(path, parsed.data);
      saved();
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === "VERSION_CONFLICT") {
        setConflict(true);
        setError(
          L(
            "Das Lieferantenprofil wurde geändert. Lade die aktuellen Frachtkosten und prüfe sie vor dem Speichern.",
            "The supplier profile changed. Load and review the current freight charges before saving.",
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
    setError(null);
    try {
      setLatest(await api<SupplierFreightView>(path));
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
      title={L("Frachtkosten", "Freight charges")}
      onClose={() => {
        if (!pending) close();
      }}
    >
      <form className={styles.stack} onSubmit={submit}>
        <label>
          <input
            type="checkbox"
            checked={enabled}
            disabled={pending || (!active && !enabled)}
            onChange={(event) => setEnabled(event.target.checked)}
          />{" "}
          {L("Frachtkosten festlegen", "Set a freight charge")}
        </label>
        {enabled && (
          <>
            <div className={styles.formGrid}>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Frachtkosten (netto)", "Freight charge (net)")}
                </span>
                <Input
                  inputMode="decimal"
                  maxLength={19}
                  value={net}
                  required
                  disabled={pending || !active}
                  onChange={(event) => setNet(event.target.value)}
                />
              </label>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Währungscode", "Currency code")}
                </span>
                <Input
                  maxLength={4}
                  placeholder="EUR"
                  autoCapitalize="characters"
                  value={currency}
                  required
                  disabled={pending || !active}
                  onChange={(event) => setCurrency(event.target.value)}
                />
              </label>
            </div>
            <label>
              <input
                type="checkbox"
                checked={waive}
                disabled={pending || !active}
                onChange={(event) => setWaive(event.target.checked)}
              />{" "}
              {L(
                "Fracht ab einem Bestellwert erlassen",
                "Waive freight from a minimum order value",
              )}
            </label>
            {waive && (
              <label className={styles.field}>
                <span className="field-label">
                  {L("Frachtfrei ab (netto)", "Free freight from (net)")}
                </span>
                <Input
                  inputMode="decimal"
                  maxLength={19}
                  value={freeFromNet}
                  required
                  disabled={pending || !active}
                  onChange={(event) => setFreeFromNet(event.target.value)}
                />
              </label>
            )}
          </>
        )}
        {latest && (
          <section aria-live="polite">
            <h4>
              {L(
                "Aktuell hinterlegte Frachtkosten",
                "Currently saved freight charges",
              )}
            </h4>
            <FreightTerms freight={latest.freight} locale={locale} />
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
              {L("Aktuelle Frachtkosten laden", "Load current freight charges")}
            </Button>
          )}
          <Button
            type="submit"
            disabled={pending || conflict || (!active && enabled)}
          >
            {L("Frachtkosten speichern", "Save freight charges")}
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
