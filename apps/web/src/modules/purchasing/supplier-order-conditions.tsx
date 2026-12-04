"use client";

import { useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, ApiError, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  supplierOrderMinimumUpdate,
  type SupplierOrderMinimumView,
} from "../../../../../packages/schemas/src/purchasing-order-minimum";
import type { SupplierDeliveryDaysView } from "../../../../../packages/schemas/src/purchasing-delivery-days";
import type { SupplierFreightView } from "../../../../../packages/schemas/src/purchasing-freight";
import { label, purchasingError, useScopedResource } from "./requests";
import { SupplierAgreement } from "./supplier-agreement";
import { SupplierDeliveryDays } from "./supplier-delivery-days";
import { SupplierFreight } from "./supplier-freight";
import { SupplierDeliveryTerms } from "./delivery-terms";
import styles from "./supplier-workspace.module.css";

const formatNet = (net: string, locale: Locale) =>
  locale === "de" ? net.replace(".", ",") : net;

function Conditions({
  minimumOrder,
  locale,
}: {
  minimumOrder: SupplierOrderMinimumView["minimumOrder"];
  locale: Locale;
}) {
  const L = label(locale);
  if (!minimumOrder)
    return (
      <p>
        {L(
          "Kein Mindestbestellwert hinterlegt",
          "No minimum order value configured",
        )}
      </p>
    );
  const { currency, minimumNet, surchargeNet } = minimumOrder;
  return (
    <dl className={styles.formGrid}>
      <div className={styles.priceRevisionDetails}>
        <dt>{L("Mindestbestellwert (netto)", "Minimum order value (net)")}</dt>
        <dd>
          {formatNet(minimumNet, locale)} {currency}
        </dd>
      </div>
      <div className={styles.priceRevisionDetails}>
        <dt>
          {L("Mindermengenzuschlag (netto)", "Small-order surcharge (net)")}
        </dt>
        <dd>
          {surchargeNet === null
            ? L(
                "Bestellungen unter dem Mindestwert gesperrt",
                "Orders below the minimum are blocked",
              )
            : `${formatNet(surchargeNet, locale)} ${currency}`}
        </dd>
      </div>
    </dl>
  );
}

export function SupplierOrderConditions({
  base,
  supplierId,
  active,
  visible,
  onSaved,
}: {
  base: string;
  supplierId: string;
  active: boolean;
  visible: boolean;
  onSaved: () => void;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const path = `${base}/suppliers/${supplierId}/order-minimum`;
  const terms = useScopedResource<SupplierOrderMinimumView>(
    visible ? path : null,
  );
  const freightPath = `${base}/suppliers/${supplierId}/freight`;
  const freight = useScopedResource<SupplierFreightView>(
    visible ? freightPath : null,
  );
  const deliveryDaysPath = `${base}/suppliers/${supplierId}/delivery-days`;
  const deliveryDays = useScopedResource<SupplierDeliveryDaysView>(
    visible ? deliveryDaysPath : null,
  );
  const [editor, setEditor] = useState<SupplierOrderMinimumView | null>(null);

  function refreshConditions() {
    terms.refresh();
    freight.refresh();
    deliveryDays.refresh();
    onSaved();
  }

  return (
    <section className={styles.stack}>
      <h3>{L("Bestellkonditionen", "Order conditions")}</h3>
      {terms.loading && (
        <Loading
          label={L(
            "Bestellkonditionen werden geladen …",
            "Loading order conditions…",
          )}
        />
      )}
      {terms.error && (
        <Alert kind="error">{purchasingError(terms.error, locale)}</Alert>
      )}
      {terms.data && (
        <>
          <div aria-live="polite">
            <Conditions
              minimumOrder={terms.data.minimumOrder}
              locale={locale}
            />
          </div>
          {(active || terms.data.minimumOrder) && (
            <div className={styles.actions}>
              <Button
                type="button"
                variant="outline"
                disabled={terms.loading}
                onClick={() => setEditor(terms.data)}
              >
                {L("Bestellkonditionen bearbeiten", "Edit order conditions")}
              </Button>
            </div>
          )}
        </>
      )}
      <SupplierFreight
        path={freightPath}
        active={active}
        locale={locale}
        data={freight.data}
        loading={freight.loading}
        error={freight.error}
        onSaved={refreshConditions}
      />
      <SupplierDeliveryDays
        path={deliveryDaysPath}
        active={active}
        locale={locale}
        data={deliveryDays.data}
        loading={deliveryDays.loading}
        error={deliveryDays.error}
        onSaved={refreshConditions}
      />
      <SupplierDeliveryTerms
        base={base}
        supplierId={supplierId}
        visible={visible}
        active={active}
        locale={locale}
        onSaved={refreshConditions}
      />
      <SupplierAgreement
        key={supplierId}
        path={visible ? `${base}/suppliers/${supplierId}/agreement` : null}
        active={active}
        locale={locale}
        onSaved={refreshConditions}
      />
      {editor && (
        <OrderConditionsDialog
          path={path}
          initial={editor}
          active={active}
          locale={locale}
          close={() => setEditor(null)}
          saved={() => {
            setEditor(null);
            refreshConditions();
          }}
        />
      )}
    </section>
  );
}

function OrderConditionsDialog({
  path,
  initial,
  active,
  locale,
  close,
  saved,
}: {
  path: string;
  initial: SupplierOrderMinimumView;
  active: boolean;
  locale: Locale;
  close: () => void;
  saved: () => void;
}) {
  const L = label(locale);
  const [enabled, setEnabled] = useState(initial.minimumOrder !== null);
  const [allowBelow, setAllowBelow] = useState(
    initial.minimumOrder?.surchargeNet != null,
  );
  const [minimum, setMinimum] = useState(
    formatNet(initial.minimumOrder?.minimumNet ?? "", locale),
  );
  const [currency, setCurrency] = useState(
    initial.minimumOrder?.currency ?? "",
  );
  const [surcharge, setSurcharge] = useState(
    formatNet(initial.minimumOrder?.surchargeNet ?? "", locale),
  );
  const [latest, setLatest] = useState<SupplierOrderMinimumView | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || conflict || (!active && enabled)) return;
    const parsed = supplierOrderMinimumUpdate.safeParse({
      version: (latest ?? initial).version,
      minimumOrder: enabled
        ? {
            minimumNet: minimum.trim().replace(",", "."),
            currency,
            surchargeNet: allowBelow
              ? surcharge.trim().replace(",", ".")
              : null,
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

    saving.current = true;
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
            "Das Lieferantenprofil wurde geändert. Lade die aktuellen Konditionen und prüfe sie vor dem Speichern.",
            "The supplier profile changed. Load and review the current conditions before saving.",
          ),
        );
      } else {
        setError(purchasingError(reason, locale));
      }
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  async function refreshVersion() {
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setError(null);
    try {
      setLatest(await api<SupplierOrderMinimumView>(path));
      setConflict(false);
    } catch (reason) {
      setError(purchasingError(reason, locale));
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Bestellkonditionen", "Order conditions")}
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
          {L("Mindestbestellwert festlegen", "Set a minimum order value")}
        </label>
        {enabled && (
          <>
            <div className={styles.formGrid}>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Mindestbestellwert (netto)", "Minimum order value (net)")}
                </span>
                <Input
                  inputMode="decimal"
                  maxLength={19}
                  value={minimum}
                  required
                  disabled={pending || !active}
                  onChange={(event) => setMinimum(event.target.value)}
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
                checked={allowBelow}
                disabled={pending || !active}
                onChange={(event) => setAllowBelow(event.target.checked)}
              />{" "}
              {L(
                "Bestellungen unter dem Mindestwert mit festem Zuschlag zulassen",
                "Allow orders below the minimum with a fixed surcharge",
              )}
            </label>
            {allowBelow && (
              <label className={styles.field}>
                <span className="field-label">
                  {L(
                    "Mindermengenzuschlag (netto)",
                    "Small-order surcharge (net)",
                  )}
                </span>
                <Input
                  inputMode="decimal"
                  maxLength={19}
                  value={surcharge}
                  required
                  disabled={pending || !active}
                  onChange={(event) => setSurcharge(event.target.value)}
                />
              </label>
            )}
          </>
        )}
        {latest && (
          <section aria-live="polite">
            <h4>
              {L(
                "Aktuell hinterlegte Konditionen",
                "Currently saved conditions",
              )}
            </h4>
            <Conditions minimumOrder={latest.minimumOrder} locale={locale} />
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
              {L("Aktuelle Konditionen laden", "Load current conditions")}
            </Button>
          )}
          <Button
            type="submit"
            disabled={pending || conflict || (!active && enabled)}
          >
            {L("Bestellkonditionen speichern", "Save order conditions")}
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
