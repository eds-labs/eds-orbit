"use client";

import { useState, type FormEvent } from "react";
import { Alert, Button, Loading, Modal } from "@/components/ui/primitives";
import { api, ApiError, post, useMutation, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";

type AccountingStatus = NonNullable<SalesRecord["accountingStatus"]>;

export function invoiceAccountingStatusLabel(
  status: AccountingStatus,
  locale: Locale,
) {
  const de = locale === "de";
  switch (status) {
    case "pending":
      return de ? "Finance-Übergabe ausstehend" : "Accounting handoff pending";
    case "posted":
      return de ? "In Finance gebucht" : "Posted to Finance";
    case "not_required":
      return de
        ? "Keine Finance-Übergabe erforderlich"
        : "Accounting handoff not required";
  }
}

export function InvoiceFinanceHandoff({
  base,
  invoiceId,
  reference,
  categoryNeeds,
  invoiceLines,
  locale,
  onPosted,
}: {
  base: string;
  invoiceId: string;
  reference: string;
  categoryNeeds: NonNullable<SalesRecord["invoiceFinanceCategoryNeeds"]>;
  invoiceLines: readonly Pick<
    SalesRecord["lines"][number],
    "id" | "position"
  >[];
  locale: Locale;
  onPosted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [retrySame, setRetrySame] = useState(false);
  const handoff = useMutation(onPosted);
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = L("An Finance übergeben", "Hand off to Finance");
  const needsOptions = open && categoryNeeds.length > 0;
  const categoryPath = needsOptions ? `${base}/categories` : null;
  const accountPath = needsOptions ? `${base}/accounts` : null;
  const categoryResource = useResource<{
    items: { id: string; name: string; kind: string; accountId: string }[];
  }>(categoryPath);
  const accountResource = useResource<{ items: { id: string }[] }>(accountPath);
  const optionsError =
    (categoryResource.errorPath === categoryPath && categoryResource.error) ||
    (accountResource.errorPath === accountPath && accountResource.error);
  const loadingOptions =
    needsOptions &&
    (categoryResource.loading ||
      categoryResource.path !== categoryPath ||
      accountResource.loading ||
      accountResource.path !== accountPath);
  const liveAccounts = new Set(accountResource.data?.items.map(({ id }) => id));
  const options =
    categoryResource.data?.items.filter(
      ({ kind, accountId }) => kind === "income" && liveAccounts.has(accountId),
    ) ?? [];
  const ready =
    retrySame ||
    (!loadingOptions &&
      !optionsError &&
      categoryNeeds.every(({ id }) =>
        options.some((option) => option.id === selections[id]),
      ));

  function categoryLabel(id: string, description: string, index: number) {
    const label = L(
      `Ertragskategorie für ${description}`,
      `Income category for ${description}`,
    );
    const repeated = categoryNeeds.some(
      (need) => need.id !== id && need.description === description,
    );
    if (!repeated) return label;
    const position =
      invoiceLines.find((line) => line.id === id)?.position ?? index + 1;
    return L(`${label} (Position ${position})`, `${label} (line ${position})`);
  }

  function refreshOptions() {
    categoryResource.refresh();
    accountResource.refresh();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    void handoff.run(async () => {
      const categories = Object.fromEntries(
        categoryNeeds.map(({ id }) => [id, selections[id]]),
      );
      try {
        await post(`${base}/sales/invoices/${invoiceId}/accounting`, {
          categories,
        });
      } catch (error) {
        const uncertain = !(error instanceof ApiError) || error.status >= 500;
        if (uncertain || error.status === 409) {
          const latest = await api<Pick<SalesRecord, "accountingStatus">>(
            `${base}/sales/records/invoice/${invoiceId}`,
          ).catch(() => undefined);
          if (latest?.accountingStatus === "posted") return;
        }
        setRetrySame(uncertain);
        if (uncertain) {
          throw new Error(
            L(
              "Die Übergabe konnte nicht bestätigt werden. Du kannst dieselbe Übergabe erneut versuchen.",
              "The handoff could not be confirmed. You can retry the same handoff.",
            ),
          );
        }
        if ([401, 403, 404].includes(error.status)) {
          throw new Error(
            L(
              "Die Finance-Übergabe ist für dich derzeit nicht verfügbar.",
              "The Finance handoff is currently unavailable to you.",
            ),
          );
        }
        if (error.status === 422 && needsOptions) refreshOptions();
        throw new Error(
          L(
            "Finance konnte diese Rechnung nicht buchen. Prüfe die Angaben zur Übergabe.",
            "Finance could not post this invoice. Check the handoff details.",
          ),
        );
      }
    });
  }

  const close = () => {
    if (!handoff.pending) setOpen(false);
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
        onClick={() => setOpen(true)}
      >
        {title}
      </Button>
      {open && (
        <Modal title={title} onClose={close}>
          <form onSubmit={submit} className="work-stack">
            <p className="min-w-0 [overflow-wrap:anywhere]">
              {L(
                `Die Rechnung ${reference} wird als Forderung in Finance gebucht.`,
                `Invoice ${reference} will be posted as a receivable in Finance.`,
              )}
            </p>
            {handoff.error && <Alert kind="error">{handoff.error}</Alert>}
            {needsOptions && optionsError ? (
              <Alert kind="error">
                <p>
                  {L(
                    "Die Ertragskategorien konnten nicht geladen werden.",
                    "Income categories could not be loaded.",
                  )}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={refreshOptions}
                >
                  {L("Kategorien erneut laden", "Reload categories")}
                </Button>
              </Alert>
            ) : loadingOptions ? (
              <Loading
                label={L(
                  "Ertragskategorien werden geladen …",
                  "Loading income categories…",
                )}
              />
            ) : needsOptions && options.length === 0 ? (
              <Alert>
                {L(
                  "Für dieses Projekt ist keine buchbare Ertragskategorie verfügbar.",
                  "No postable income category is available for this project.",
                )}
              </Alert>
            ) : (
              categoryNeeds.map(({ id, description }, index) => (
                <label key={id} className="min-w-0 [overflow-wrap:anywhere]">
                  {categoryLabel(id, description, index)}
                  <select
                    className="input"
                    name={id}
                    value={selections[id] ?? ""}
                    onChange={(selection) => {
                      setSelections({
                        ...selections,
                        [id]: selection.currentTarget.value,
                      });
                    }}
                    required
                    disabled={handoff.pending || retrySame}
                  >
                    <option value="">
                      {L(
                        "Ertragskategorie wählen",
                        "Select an income category",
                      )}
                    </option>
                    {options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))
            )}
            <div className="flex flex-wrap justify-end gap-ods-8">
              <Button
                type="button"
                variant="outline"
                disabled={handoff.pending}
                onClick={close}
              >
                {L("Abbrechen", "Cancel")}
              </Button>
              <Button type="submit" disabled={!ready || handoff.pending}>
                {handoff.pending
                  ? L("Übergabe läuft …", "Handing off…")
                  : retrySame
                    ? L("Übergabe erneut versuchen", "Retry handoff")
                    : L(
                        "Finance-Übergabe bestätigen",
                        "Confirm Finance handoff",
                      )}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
