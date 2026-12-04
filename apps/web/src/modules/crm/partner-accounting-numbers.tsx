"use client";

import { useId, useState, type FormEvent } from "react";
import { Alert, Button, Input, Loading } from "@/components/ui/primitives";
import { ApiError, post, useResource } from "@/lib/api";
import type {
  FinancePartyNumberKind,
  FinancePartyNumbers,
} from "../../../../../packages/schemas/src/finance-party-number";

export function PartnerAccountingNumbers({
  base,
  german,
  canAssign,
}: {
  base: string;
  german: boolean;
  canAssign: boolean;
}) {
  const title = german ? "Debitor und Kreditor" : "Debtor and creditor";
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className="rounded border border-border p-3"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="cursor-pointer">{title}</summary>
      {expanded && (
        <Numbers
          path={base + "/accounting-numbers"}
          german={german}
          canAssign={canAssign}
        />
      )}
    </details>
  );
}

function Numbers({
  path,
  german,
  canAssign,
}: {
  path: string;
  german: boolean;
  canAssign: boolean;
}) {
  const label = (de: string, en: string) => (german ? de : en);
  const {
    data,
    loading,
    error: loadError,
    refresh,
  } = useResource<FinancePartyNumbers>(path);
  const [saved, setSaved] = useState<FinancePartyNumbers>();
  const [pending, setPending] = useState<FinancePartyNumberKind>();
  const [error, setError] = useState("");
  const numbers = saved ?? data;
  const heading = useId();

  async function assign(
    event: FormEvent<HTMLFormElement>,
    kind: FinancePartyNumberKind,
  ) {
    event.preventDefault();
    if (pending) return;
    const entry = String(
      new FormData(event.currentTarget).get("code") ?? "",
    ).trim();
    setPending(kind);
    setError("");
    try {
      setSaved(
        await post<FinancePartyNumbers>(path, {
          kind,
          ...(entry && { code: entry }),
        }),
      );
    } catch (reason) {
      const code = reason instanceof ApiError ? reason.code : "";
      setError(
        code === "FINANCE_PARTY_NUMBER_CONFLICT"
          ? label(
              "Diese Nummer ist bereits vergeben.",
              "This number is already assigned.",
            )
          : code === "FINANCE_PARTY_NUMBER_ALREADY_ASSIGNED"
            ? label(
                "Für diesen Partner wurde bereits eine Nummer vergeben.",
                "This partner already has a number.",
              )
            : label(
                "Die Nummer konnte nicht vergeben werden.",
                "Could not assign the number.",
              ),
      );
      refresh();
    } finally {
      setPending(undefined);
    }
  }

  return (
    <div className="grid gap-3 pt-3" aria-labelledby={heading}>
      <span className="sr-only" id={heading}>
        {label("Buchhaltungsnummern", "Accounting numbers")}
      </span>
      {error && <Alert kind="error">{error}</Alert>}
      {loadError && (
        <Alert kind="error">
          {label(
            "Buchhaltungsnummern sind nicht verfügbar.",
            "Accounting numbers are unavailable.",
          )}
        </Alert>
      )}
      {loading && !numbers && <Loading />}
      {numbers &&
        !loadError &&
        (["debtor", "creditor"] as const).map((kind) => {
          const name =
            kind === "debtor"
              ? label("Debitorennummer", "Debtor number")
              : label("Kreditorennummer", "Creditor number");
          return (
            <section aria-label={name} key={kind} className="grid gap-2">
              {numbers[kind] ? (
                <dl>
                  <dt>{name}</dt>
                  <dd className="wrap-anywhere">{numbers[kind]}</dd>
                </dl>
              ) : canAssign ? (
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(event) => void assign(event, kind)}
                >
                  <label className="grid min-w-0 flex-1 gap-1">
                    {name}
                    <Input
                      name="code"
                      maxLength={40}
                      disabled={!!pending}
                      placeholder={label(
                        "Leer für automatische Vergabe",
                        "Blank to assign automatically",
                      )}
                    />
                  </label>
                  <Button type="submit" disabled={!!pending}>
                    {label("Nummer vergeben", "Assign number")}
                  </Button>
                </form>
              ) : (
                <dl>
                  <dt>{name}</dt>
                  <dd>{label("Nicht vergeben", "Unassigned")}</dd>
                </dl>
              )}
            </section>
          );
        })}
    </div>
  );
}
