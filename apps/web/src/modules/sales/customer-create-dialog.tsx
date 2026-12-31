"use client";

import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
  Checkbox,
  Select,
} from "@/components/ui/primitives";
import { ApiError, post, useResource } from "@/lib/api";
import type { z } from "zod";
import type { Customer } from "./customer-profile";
import type {
  PartnerProfileChoice,
  partnerIdentityKind,
} from "../../../../../packages/schemas/src/partner-profile-picker";

type Label = (german: string, english: string) => string;
type PartnerKind = z.infer<typeof partnerIdentityKind>;

export function CustomerCreateDialog({
  base,
  preselectedPartner,
  onClose,
  onOpen,
  L,
  contextual = false,
  initialName = "",
}: {
  base: string;
  preselectedPartner: string | null;
  onClose: () => void;
  onOpen: (
    customerId: string,
    created?: Customer,
    existing?: PartnerProfileChoice,
  ) => void;
  L: Label;
  contextual?: boolean;
  initialName?: string;
}) {
  const [name, setName] = useState(() => initialName.slice(0, 160));
  const nameInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<PartnerKind>("business");
  const [distinct, setDistinct] = useState(false);
  const [failure, setFailure] = useState<ApiError | Error | null>(null);
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const normalized = name.trim();
  useEffect(() => {
    const frame = requestAnimationFrame(() => nameInput.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(normalized), 250);
    return () => window.clearTimeout(timer);
  }, [normalized]);

  const lookup = new URLSearchParams();
  if (preselectedPartner) lookup.set("partnerId", preselectedPartner);
  else if (query && query === normalized) lookup.set("q", query);
  const path = lookup.size ? `${base}/customer-partners?${lookup}` : null;
  const suggestion = useResource<{ items: PartnerProfileChoice[] }>(path);
  const lookupError =
    path && suggestion.errorPath === path ? suggestion.error : null;
  const matches =
    path && suggestion.path === path && !lookupError
      ? suggestion.data?.items
      : undefined;
  const searching = Boolean(
    (preselectedPartner || normalized) &&
    !lookupError &&
    (suggestion.loading || !matches),
  );
  const conflict =
    failure instanceof ApiError && failure.code === "PARTNER_NAME_CONFLICT";
  const needsConfirmation =
    conflict || Boolean(matches?.some((row) => row.exactMatch));
  const canCreateNew = Boolean(
    !preselectedPartner &&
    normalized &&
    matches &&
    !searching &&
    (!needsConfirmation || distinct),
  );

  async function create(
    payload:
      | { partnerId: string }
      | {
          partnerName: string;
          partnerKind: PartnerKind;
          confirmDistinct: boolean;
        },
  ) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setFailure(null);
    try {
      const created = await post<Customer>(
        `${base}/customers${contextual ? "/contextual" : ""}`,
        payload,
      );
      onOpen(created.id, created);
    } catch (reason) {
      if (
        reason instanceof ApiError &&
        ["PARTNER_NAME_CONFLICT", "CUSTOMER_PROFILE_EXISTS"].includes(
          reason.code,
        )
      )
        suggestion.refresh();
      setFailure(reason instanceof Error ? reason : new Error());
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  function failureMessage() {
    const code = failure instanceof ApiError ? failure.code : "";
    if (conflict)
      return L(
        "Dieser Name ist bereits vergeben. Wähle den vorhandenen Partner oder bestätige eine eigenständige Identität.",
        "This name already exists. Choose the existing partner or confirm that this is a separate identity.",
      );
    if (code === "CUSTOMER_PROFILE_EXISTS")
      return contextual
        ? L(
            "Das Kundenprofil wurde bereits angelegt. Wähle es in den Vorschlägen aus.",
            "This customer profile already exists. Select it from the suggestions.",
          )
        : L(
            "Das Kundenprofil wurde bereits angelegt. Öffne es in den Vorschlägen.",
            "This customer profile already exists. Open it from the suggestions.",
          );
    if (failure instanceof ApiError && failure.status === 403)
      return L(
        "Du darfst in diesem Projekt keine Kunden anlegen.",
        "You do not have permission to create customers in this project.",
      );
    return L(
      "Kunde konnte nicht angelegt werden. Prüfe die Eingaben und versuche es erneut.",
      "Could not create the customer. Check the fields and try again.",
    );
  }

  return (
    <Modal
      title={L("Kunde anlegen", "Create customer")}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <form
        className="space-y-[var(--ods-space-16)]"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (canCreateNew) {
            void create({
              partnerName: normalized,
              partnerKind: kind,
              confirmDistinct: distinct,
            });
          }
        }}
      >
        {!preselectedPartner && (
          <label className="grid gap-ods-4">
            {L("Name", "Name")}
            <Input
              ref={nameInput}
              required
              maxLength={160}
              value={name}
              disabled={pending}
              onChange={(event) => {
                setName(event.currentTarget.value);
                setDistinct(false);
                setFailure(null);
              }}
            />
          </label>
        )}
        {failure && <Alert kind="error">{failureMessage()}</Alert>}
        <section
          className="space-y-[var(--ods-space-8)]"
          aria-label={L(
            "Vorhandene Geschäftspartner",
            "Existing business partners",
          )}
        >
          {searching && <Loading />}
          {lookupError && (
            <Alert kind="error">
              <p>
                {lookupError.status === 403
                  ? L(
                      "Du hast keinen Zugriff auf die Partnersuche.",
                      "You do not have access to partner search.",
                    )
                  : L(
                      "Geschäftspartner konnten nicht geladen werden.",
                      "Could not load business partners.",
                    )}
              </p>
              {lookupError.status !== 403 && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={suggestion.refresh}
                >
                  {L("Erneut versuchen", "Try again")}
                </Button>
              )}
            </Alert>
          )}
          {matches?.length ? (
            <ul className="divide-y divide-border rounded-ods-control border border-border">
              {matches.map((row) => {
                const action = row.profile
                  ? contextual
                    ? L("Kunden auswählen", "Select customer")
                    : L("Kunde öffnen", "Open customer")
                  : L("Als Kunden übernehmen", "Use as customer");
                const unavailable =
                  contextual && (row.blocked || row.profile?.active === false);
                const duplicate = matches.some(
                  (candidate) =>
                    candidate.id !== row.id &&
                    ((candidate.exactMatch && row.exactMatch) ||
                      candidate.name.trim().toLowerCase() ===
                        row.name.trim().toLowerCase()),
                );
                const reference = duplicate
                  ? `${L("Ref.", "Ref.")} ${row.id.slice(0, 8)}`
                  : "";
                const identityType =
                  row.kind === "business"
                    ? L("Firma", "Company")
                    : row.kind === "person"
                      ? L("Person", "Person")
                      : L("Typ offen", "No type specified");
                return (
                  <li
                    key={row.id}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-ods-8 p-[var(--ods-space-12)]"
                  >
                    <div className="min-w-0">
                      <strong className="wrap-anywhere">{row.name}</strong>
                      <p className="muted">
                        {identityType}
                        {reference && ` · ${reference}`}
                        {row.blocked &&
                          ` · ${L("Geschäftspartner gesperrt", "Business partner blocked")}`}
                      </p>
                      {row.profile && (
                        <p className="muted">
                          {row.profile.active
                            ? L("Kunde aktiv", "Customer active")
                            : L("Kunde archiviert", "Customer archived")}{" "}
                          · {row.profile.formattedNumber ?? row.profile.number}
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={`${action}: ${row.name}${reference ? ` (${reference})` : ""}`}
                      disabled={pending || unavailable}
                      onClick={() => {
                        if (row.profile) onOpen(row.profile.id, undefined, row);
                        else void create({ partnerId: row.id });
                      }}
                    >
                      {action}
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : (
            matches && (
              <p role="status" className="muted">
                {preselectedPartner
                  ? L(
                      "Dieser Geschäftspartner ist nicht verfügbar.",
                      "This business partner is unavailable.",
                    )
                  : L(
                      "Keine passenden Geschäftspartner gefunden.",
                      "No matching business partners.",
                    )}
              </p>
            )
          )}
        </section>
        {!preselectedPartner && (
          <>
            <label className="grid gap-ods-4">
              {L("Typ für neue Identität", "New identity type")}
              <Select
                density="compact"
                value={kind}
                disabled={pending}
                onChange={(event) =>
                  setKind(
                    event.currentTarget.value === "person"
                      ? "person"
                      : "business",
                  )
                }
              >
                <option value="business">{L("Firma", "Company")}</option>
                <option value="person">{L("Person", "Person")}</option>
              </Select>
            </label>
            {needsConfirmation && (
              <label className="flex min-h-[var(--ods-mobile-touch-target)] items-center gap-ods-8">
                <Checkbox
                  density="compact"
                  checked={distinct}
                  disabled={pending}
                  onChange={(event) => setDistinct(event.currentTarget.checked)}
                />
                {L(
                  "Eigenständige Identität trotz Namensgleichheit anlegen",
                  "Create a separate identity with the same name",
                )}
              </label>
            )}
            <div className="settings-actions">
              <Button type="submit" disabled={pending || !canCreateNew}>
                {L("Kunde anlegen", "Create customer")}
              </Button>
              {contextual && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={onClose}
                >
                  {L("Abbrechen", "Cancel")}
                </Button>
              )}
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}
