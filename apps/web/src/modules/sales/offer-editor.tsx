"use client";

import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/primitives";
import { ActionForm, formText as t } from "@/platform/ui/action-form";
import { languageName } from "@/platform/project-settings/catalog";
import type { Localize, SuggestedSelection } from "./offer-suggestions";
import { OfferPosition } from "./offer-line-editor";
import { DestinationFields, destinationFromForm } from "./operation-fields";
import {
  catalogChoices,
  manual,
  MAX_OFFER_LINES,
  operationKey,
  restoreLine,
  snapshotLine,
  type DraftLine,
  type Offer,
  type OfferCatalog,
  type OfferContext,
} from "./offer-draft";
import styles from "./offer-editor.module.css";

export type {
  LineText,
  Offer,
  OfferCatalog,
  OfferContext,
} from "./offer-draft";

export function OfferEditor({
  base,
  sales,
  context,
  offer,
  save,
}: {
  base: string;
  sales: OfferCatalog;
  context: OfferContext | null;
  offer?: Offer;
  save: (body: unknown) => Promise<void>;
}) {
  const { locale } = useWorkspace();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const defaultLanguage =
    offer?.snapshot.contentLanguage ??
    sales.contentLanguages?.defaultLanguage ??
    "";
  const [language, setLanguage] = useState(defaultLanguage);
  const [lines, setLines] = useState<DraftLine[]>(() =>
    offer
      ? offer.snapshot.lines.map((line, index) =>
          restoreLine(line, index, defaultLanguage),
        )
      : [{ ...manual("line-0"), quantity: "1", unitNet: "100.00" }],
  );
  const [replacement, setReplacement] = useState<{
    lineKey: string;
    line: DraftLine;
  } | null>(null);
  const start = offer?.snapshot;
  const [currency, setCurrency] = useState(start?.currency ?? "EUR");
  const ctx = {
    base,
    language,
    currency,
    decimals: context?.settings.currencyDecimals[currency],
    L,
    choices: catalogChoices(sales, L),
    categories:
      context?.categories.filter(({ kind }) => kind === "income") ?? [],
  };
  const currencies = Array.from(
    new Set([...(context?.settings.currencies ?? ["EUR", "USD"]), currency]),
  );
  const companies = context?.companies ?? [];
  const select = (selection: SuggestedSelection, key: string) => ({
    ...manual(key),
    source: selection.source,
    location: selection.location,
    suggestion: selection,
  });
  return (
    <ActionForm
      title={
        offer ? L("Angebotsentwurf bearbeiten", "Edit offer draft") : "offer"
      }
      submit={
        offer
          ? L("Neue Angebotsfassung speichern", "Save new offer revision")
          : L("Angebot speichern", "Save offer")
      }
      fields={
        offer
          ? []
          : [
              {
                name: "companyId",
                label: L("CRM-Kunde", "CRM customer"),
                options: companies.map(({ id, name }) => ({
                  value: id,
                  label: name,
                })),
              },
              {
                name: "name",
                label: L("Empfängername", "Recipient name"),
              },
              {
                name: "address",
                label: L("Rechnungsanschrift", "Billing address"),
              },
              {
                name: "country",
                label: L("Ländercode", "Country code"),
              },
              {
                name: "businessType",
                label: L("Geschäftstyp", "Business type"),
                options: ["B2B", "B2C"].map((value) => ({
                  value,
                  label: value,
                })),
              },
            ]
      }
      onSubmit={(form, requestKey) => {
        if (replacement)
          throw new Error(
            L(
              "Bestätige oder verwirf zuerst die Ersetzung.",
              "Confirm or cancel the replacement first.",
            ),
          );
        const destination = destinationFromForm(form);
        return save({
          companyId: offer?.companyId ?? t(form, "companyId"),
          externalKey: offer?.externalKey ?? requestKey,
          revision: offer ? offer.revision + 1 : 1,
          snapshot: {
            businessType: start?.businessType ?? t(form, "businessType"),
            currency,
            ...(destination ? { destination } : {}),
            ...(language ? { contentLanguage: language } : {}),
            recipient: start?.recipient ?? {
              name: t(form, "name"),
              address: t(form, "address"),
              country: t(form, "country").toUpperCase(),
            },
            lines: lines.map((line) => snapshotLine(form, line, ctx)),
          },
        });
      }}
    >
      {!offer && (
        <label>
          {L("Währung", "Currency")}
          <select
            className="input"
            value={currency}
            onChange={(event) => setCurrency(event.currentTarget.value)}
          >
            {currencies.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
      )}
      {sales.contentLanguages && (
        <label>
          {L("Belegsprache", "Document language")}
          <select
            className="input"
            value={language}
            onChange={(event) => setLanguage(event.currentTarget.value)}
          >
            {sales.contentLanguages.languages.map((value) => (
              <option key={value} value={value}>
                {languageName(value, locale)}
              </option>
            ))}
          </select>
        </label>
      )}
      <DestinationFields L={L} initial={start?.destination} />
      <div className={styles.lines}>
        {lines.map((line, index) => (
          <OfferPosition
            key={line.key}
            line={line}
            ctx={ctx}
            ordinal={index + 1}
            edit={(next) =>
              setLines((current) =>
                current.map((row) => (row.key === line.key ? next : row)),
              )
            }
            remove={
              lines.length > 1
                ? () => {
                    if (replacement?.lineKey === line.key) setReplacement(null);
                    setLines((current) =>
                      current.filter((row) => row.key !== line.key),
                    );
                  }
                : undefined
            }
            replacement={
              replacement?.lineKey === line.key ? replacement.line : undefined
            }
            replacementOpen={Boolean(replacement)}
            maxLines={lines.length >= MAX_OFFER_LINES}
            updateReplacement={(value) =>
              setReplacement(value ? { lineKey: line.key, line: value } : null)
            }
            added={(selection) =>
              lines.some(
                (row) => row.operation === operationKey(line.key, selection),
              )
            }
            add={(selection) => {
              const operation = operationKey(line.key, selection);
              const next = {
                ...select(selection, crypto.randomUUID()),
                operation,
              };
              setLines((current) =>
                current.length >= MAX_OFFER_LINES ||
                current.some((row) => row.operation === operation)
                  ? current
                  : [...current, next],
              );
            }}
            propose={(selection) =>
              setReplacement({
                lineKey: line.key,
                line: select(selection, `replacement-${line.key}`),
              })
            }
          />
        ))}
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={lines.length >= MAX_OFFER_LINES}
            onClick={() => {
              const next = manual(crypto.randomUUID());
              setLines((current) =>
                current.length < MAX_OFFER_LINES ? [...current, next] : current,
              );
            }}
          >
            {L("Weitere Position", "Add another line")}
          </Button>
        </div>
      </div>
    </ActionForm>
  );
}

export function OfferRevisionPanel(props: Parameters<typeof OfferEditor>[0]) {
  const { locale } = useWorkspace();
  const [opened, setOpened] = useState(false);
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>
        {locale === "de" ? "Angebotsentwurf bearbeiten" : "Edit offer draft"}
      </summary>
      {opened && <OfferEditor {...props} />}
    </details>
  );
}
