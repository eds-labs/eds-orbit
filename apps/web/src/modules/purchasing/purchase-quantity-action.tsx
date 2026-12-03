"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Input } from "@/components/ui/primitives";
import { ApiError, api, post } from "@/lib/api";
import { label, purchasingError } from "./requests";
import styles from "./supplier-workspace.module.css";

export const formText = (body: FormData, name: string) =>
  String(body.get(name) ?? "").trim();

export const formQuantity = (body: FormData) =>
  formText(body, "quantity").replace(",", ".");

export function purchaseQuantityText(value: string, locale: string) {
  const concise = value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return locale === "de" ? concise.replace(".", ",") : concise;
}

export function QuantityInput({
  label,
  unit,
}: {
  label: string;
  unit: string;
}) {
  return (
    <label className={styles.field}>
      {label} ({unit})
      <Input
        name="quantity"
        type="text"
        inputMode="decimal"
        pattern="[0-9]{1,12}([.,][0-9]{1,6})?"
        maxLength={19}
        required
      />
    </label>
  );
}

function rememberedRequest(key: string) {
  try {
    const id = sessionStorage.getItem(key);
    return id && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
      ? id
      : null;
  } catch {
    return null;
  }
}

function rememberRequest(key: string, id: string | null) {
  try {
    if (id) sessionStorage.setItem(key, id);
    else sessionStorage.removeItem(key);
  } catch {
    // The mounted form retains its exact request for retry.
  }
}

export function PurchaseQuantityAction<Body extends object>({
  path,
  entry,
  action,
  unavailable,
  disabled,
  onPending,
  onCommitted,
  recoveryPath,
  makeBody,
  children,
}: {
  path: string;
  entry: string;
  action: string;
  unavailable: boolean;
  disabled: boolean;
  onPending: (pending: boolean) => void;
  onCommitted: () => void;
  recoveryPath: (requestId: string) => string;
  makeBody: (body: FormData) => Body;
  children: ReactNode;
}) {
  const { identity, locale } = useWorkspace();
  const L = label(locale);
  const key = `orbit.purchase-action:${identity.user.id}:${path}:${entry}`;
  const [requestId, setRequestId] = useState(() => rememberedRequest(key));
  const [checkRequired, setCheckRequired] = useState(Boolean(requestId));
  const [attempt, setAttempt] = useState<(Body & { requestId: string }) | null>(
    null,
  );
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  function clearRequest() {
    rememberRequest(key, null);
    setRequestId(null);
    setCheckRequired(false);
    setAttempt(null);
  }

  function confirmed() {
    clearRequest();
    setSaved(true);
    onCommitted();
  }

  async function check() {
    if (disabled || !requestId) return;
    onPending(true);
    setError("");
    try {
      await api(recoveryPath(requestId));
      confirmed();
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 404) {
        setCheckRequired(false);
        if (unavailable) clearRequest();
      } else setError(purchasingError(problem, locale));
    } finally {
      onPending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || checkRequired || (unavailable && !attempt)) return;
    const form = event.currentTarget;
    const body = attempt ?? {
      ...makeBody(new FormData(form)),
      requestId: requestId ?? crypto.randomUUID(),
    };
    onPending(true);
    setError("");
    setSaved(false);
    rememberRequest(key, body.requestId);
    try {
      await post(path, body);
      form.reset();
      confirmed();
    } catch (problem) {
      const conflict =
        problem instanceof ApiError && problem.code === "RETRY_CONFLICT";
      const uncertain =
        !(problem instanceof ApiError) ||
        !problem.status ||
        problem.status >= 500 ||
        (requestId != null && [401, 403, 429].includes(problem.status));
      if (conflict || uncertain) {
        setRequestId(body.requestId);
        setCheckRequired(conflict);
        setAttempt(conflict ? null : body);
      } else clearRequest();
      setError(
        uncertain
          ? L(
              "Die Bestätigung steht aus. Wiederhole dieselbe Anfrage.",
              "Confirmation is pending. Retry the same request.",
            )
          : purchasingError(problem, locale),
      );
    } finally {
      onPending(false);
    }
  }

  if (checkRequired)
    return (
      <div className={styles.stack}>
        <Alert kind="warning">
          {L(
            "Eine Anfrage wartet auf Bestätigung.",
            "A request is awaiting confirmation.",
          )}
        </Alert>
        {error && <Alert kind="error">{error}</Alert>}
        <div>
          <Button type="button" disabled={disabled} onClick={check}>
            {L("Anfragestatus prüfen", "Check request status")}
          </Button>
        </div>
      </div>
    );

  return (
    <div className={styles.stack}>
      {saved && <Alert kind="success">{L("Gespeichert.", "Saved.")}</Alert>}
      {error && <Alert kind="error">{error}</Alert>}
      {(!unavailable || attempt) && (
        <form className={styles.stack} onSubmit={submit}>
          <fieldset
            className={styles.formGrid}
            disabled={disabled || Boolean(attempt)}
          >
            {children}
          </fieldset>
          <div>
            <Button type="submit" disabled={disabled}>
              {attempt ? L("Anfrage erneut senden", "Retry request") : action}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
