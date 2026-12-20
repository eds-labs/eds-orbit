"use client";

import { useId, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { ErpPageStar } from "@/platform/erp/workspace";
import { PageHead } from "@/platform/ui/collection";
import { useInventoryAccess } from "./access";
import { inventoryPath } from "./api";
import {
  articleMasterMessage,
  countryLabel,
  formatArticleDay,
  taxClassLabel,
  taxClassesPath,
  type TaxClass,
} from "./article-master-api";
import { CountryOptions } from "./article-master-fields";
import { InventoryRequestError } from "./inventory-request-error";
import { TaxClassDialog } from "./tax-class-dialog";
import {
  countryTaxRatesPath,
  createCountryTaxRate,
  type CountryTaxRate,
  type CountryTaxRates,
  type TaxRateCandidate,
} from "./tax-rates-api";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./tax-rates-workspace.module.css";

function rateLabel(basisPoints: number, locale: Locale) {
  return new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(basisPoints / 10_000);
}

function rateInput(basisPoints: number, locale: Locale) {
  return new Intl.NumberFormat(locale, {
    useGrouping: false,
    maximumFractionDigits: 2,
  }).format(basisPoints / 100);
}

function parseRate(input: string) {
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const basisPoints =
    Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return basisPoints <= 10_000 ? basisPoints : null;
}

function safeSourceUrl(source: string | null) {
  if (!source) return null;
  try {
    const url = new URL(source);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function Source({ url, locale }: { url: string | null; locale: Locale }) {
  const href = safeSourceUrl(url);
  return (
    href && (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {locale === "de" ? "Amtliche Quelle" : "Official source"}
      </a>
    )
  );
}

function activeOn(
  {
    effectiveFrom,
    validUntilExclusive,
  }: Pick<CountryTaxRate, "effectiveFrom" | "validUntilExclusive">,
  on: string,
) {
  return (
    effectiveFrom <= on && (!validUntilExclusive || on < validUntilExclusive)
  );
}

function versionHistory(catalog: CountryTaxRates, country: string) {
  return catalog.items
    .filter((rate) => rate.countryCode === country)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
}

export function TaxRatesWorkspace() {
  const { project, locale } = useWorkspace();
  const { settings } = useInventoryAccess();
  const initialClassId = useSearchParams().get("taxClass");
  return (
    <TaxRatesDirectory
      key={project.id + "/" + (initialClassId ?? "")}
      base={inventoryPath(project.id)}
      initialClassId={initialClassId}
      locale={locale}
      settings={settings}
    />
  );
}

function TaxRatesDirectory({
  base,
  initialClassId,
  locale,
  settings,
}: {
  base: string;
  initialClassId: string | null;
  locale: Locale;
  settings: boolean;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  const title = L("Steuersätze", "Tax rates");
  const [selectedId, setSelectedId] = useState(initialClassId);
  const [classDialog, setClassDialog] = useState<{
    record: TaxClass | null;
  } | null>(null);
  const [countryDialog, setCountryDialog] = useState<{
    initialCountry: string;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const classes = useInventoryQuery<{ items: TaxClass[] }>(
    taxClassesPath(base),
  );
  const items = (classes.data?.items ?? []).slice().sort((a, b) => {
    const priority = (item: TaxClass) =>
      item.managedKind === "standard"
        ? 0
        : item.managedKind === "reduced"
          ? 1
          : 2;
    return priority(a) - priority(b) || a.code.localeCompare(b.code);
  });
  const selected = items.find((item) => item.id === selectedId) ?? items[0];
  const rates = useInventoryQuery<CountryTaxRates>(
    selected ? countryTaxRatesPath(base, selected.id) : null,
    selected?.version,
  );
  const rateCatalog = rates.data;
  const canEdit = settings && !!classes.fresh;
  const canAddRate = canEdit && !!selected?.active && !!rates.fresh;

  function classSaved(item: TaxClass) {
    classes.refresh({
      items: [...items.filter((value) => value.id !== item.id), item],
    });
    setSelectedId(item.id);
    setClassDialog(null);
    setNotice(L("Steuerklasse gespeichert.", "Tax class saved."));
  }

  return (
    <>
      <PageHead title={title} description="">
        <ErpPageStar />
        {canEdit && (
          <Button
            type="button"
            onClick={() => setClassDialog({ record: null })}
          >
            <Plus aria-hidden="true" />
            {L("Steuerklasse anlegen", "Create tax class")}
          </Button>
        )}
      </PageHead>
      {notice && <Alert kind="success">{notice}</Alert>}
      <section className={`panel ${styles.section}`} aria-label={title}>
        {classes.loading && !classes.data && (
          <Loading
            label={L("Steuerklassen werden geladen …", "Loading tax classes…")}
          />
        )}
        {classes.error && (
          <InventoryRequestError
            error={classes.error}
            locale={locale}
            retry={classes.refresh}
          />
        )}
        {classes.data && !classes.error && !selected && (
          <Empty
            title={L("Keine Steuerklassen vorhanden", "No tax classes yet")}
          />
        )}
        {selected && !classes.error && (
          <>
            <div className={styles.toolbar}>
              <Field className={styles.selector}>
                <FieldLabel htmlFor={id}>
                  {L("Steuerklasse", "Tax class")}
                </FieldLabel>
                <select
                  id={id}
                  className="input"
                  value={selected.id}
                  onChange={(event) => {
                    setSelectedId(event.currentTarget.value);
                    setNotice("");
                  }}
                >
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {taxClassLabel(item, locale)}
                    </option>
                  ))}
                </select>
              </Field>
              {canEdit && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setClassDialog({ record: selected })}
                >
                  {L("Steuerklasse bearbeiten", "Edit tax class")}
                </Button>
              )}
              {canAddRate && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCountryDialog({ initialCountry: "" })}
                >
                  <Plus aria-hidden="true" />
                  {L("Ländersatz hinzufügen", "Add country rate")}
                </Button>
              )}
            </div>
            {rates.loading && !rateCatalog && (
              <Loading
                label={L(
                  "Ländersätze werden geladen …",
                  "Loading country rates…",
                )}
              />
            )}
            {rates.error && (
              <InventoryRequestError
                error={rates.error}
                locale={locale}
                retry={rates.refresh}
              />
            )}
            {rateCatalog && !rates.error && (
              <CountryRateTable
                catalog={rateCatalog}
                locale={locale}
                showCandidatePending={selected.managedKind === "reduced"}
                openCountry={(country) =>
                  setCountryDialog({ initialCountry: country })
                }
              />
            )}
            {countryDialog && rateCatalog && (
              <CountryRateDialog
                base={base}
                taxClass={selected}
                catalog={rateCatalog}
                initialCountry={countryDialog.initialCountry}
                locale={locale}
                canEdit={canAddRate}
                onClose={() => setCountryDialog(null)}
                onSaved={({ version, item }) => {
                  classes.refresh({
                    items: items.map((record) =>
                      record.id === selected.id
                        ? { ...record, version }
                        : record,
                    ),
                  });
                  rates.refresh({
                    ...rateCatalog,
                    items: [
                      ...rateCatalog.items.map((row) =>
                        row.countryCode === item.countryCode &&
                        row.effectiveFrom < item.effectiveFrom &&
                        (!row.validUntilExclusive ||
                          row.validUntilExclusive > item.effectiveFrom)
                          ? { ...row, validUntilExclusive: item.effectiveFrom }
                          : row,
                      ),
                      item,
                    ],
                  });
                  setCountryDialog(null);
                  setNotice(
                    L("Ländersatz gespeichert.", "Country rate saved."),
                  );
                }}
              />
            )}
          </>
        )}
      </section>
      {classDialog && (
        <TaxClassDialog
          base={base}
          locale={locale}
          record={classDialog.record}
          onClose={() => setClassDialog(null)}
          onSaved={classSaved}
        />
      )}
    </>
  );
}

function CountryRateTable({
  catalog,
  locale,
  showCandidatePending,
  openCountry,
}: {
  catalog: CountryTaxRates;
  locale: Locale;
  showCandidatePending: boolean;
  openCountry: (country: string) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const today = new Date().toISOString().slice(0, 10);
  const codes = new Set([
    ...catalog.references.map(({ countryCode }) => countryCode),
    ...catalog.items.map(({ countryCode }) => countryCode),
  ]);
  const countries = [...codes]
    .map((code) => ({
      code,
      name: countryLabel(code, locale),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));

  if (!countries.length)
    return (
      <Empty title={L("Keine Ländersätze vorhanden", "No country rates yet")} />
    );

  const tableLabel = L("Ländersätze", "Country rates");
  return (
    <div
      className="table-wrap"
      role="region"
      aria-label={tableLabel}
      tabIndex={0}
    >
      <table className={`table-plain-head ${styles.ratesTable}`}>
        <thead>
          <tr>
            <th scope="col">{L("Land", "Country")}</th>
            <th scope="col">{L("Aktueller Satz", "Current rate")}</th>
            <th scope="col">{L("Gültig seit", "Effective since")}</th>
          </tr>
        </thead>
        <tbody>
          {countries.map(({ code, name }) => {
            const history = versionHistory(catalog, code);
            const current = history.find((rate) => rate.effectiveFrom <= today);
            const applied =
              current &&
              current.sourceRecognized !== false &&
              activeOn(current, today)
                ? current
                : null;
            const candidates =
              catalog.references.find(({ countryCode }) => countryCode === code)
                ?.candidates ?? [];
            const pending =
              showCandidatePending &&
              new Set(
                candidates
                  .filter(
                    (candidate) =>
                      candidate.category === "reduced" &&
                      activeOn(candidate, today),
                  )
                  .map(({ basisPoints }) => basisPoints),
              ).size > 1;
            return (
              <tr key={code}>
                <th scope="row">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => openCountry(code)}
                  >
                    {name}
                  </Button>
                </th>
                <td>
                  {applied ? (
                    rateLabel(applied.basisPoints, locale)
                  ) : current?.sourceRecognized === false ? (
                    <Badge tone="warning">
                      {L("Quelle prüfen", "Review source")}
                    </Badge>
                  ) : pending ? (
                    <Badge tone="warning">
                      {L("Auswahl offen", "Selection pending")}
                    </Badge>
                  ) : (
                    L("Kein Satz", "No rate")
                  )}
                </td>
                <td>
                  {applied ? (
                    <time dateTime={applied.effectiveFrom}>
                      {formatArticleDay(applied.effectiveFrom, locale)}
                    </time>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CountryRateDialog({
  base,
  taxClass,
  catalog,
  initialCountry,
  locale,
  canEdit,
  onClose,
  onSaved,
}: {
  base: string;
  taxClass: TaxClass;
  catalog: CountryTaxRates;
  initialCountry: string;
  locale: Locale;
  canEdit: boolean;
  onClose: () => void;
  onSaved: (result: { version: number; item: CountryTaxRate }) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  const [country, setCountry] = useState(initialCountry);
  const [option, setOption] = useState("");
  const [date, setDate] = useState("");
  const [rate, setRate] = useState("");
  const mutation = useMutation();
  const history = versionHistory(catalog, country);
  const references =
    catalog.references.find(({ countryCode }) => countryCode === country)
      ?.candidates ?? [];
  const available = taxClass.managedKind
    ? references.filter(({ category }) => category === taxClass.managedKind)
    : references;
  const chosen = option === "" ? undefined : available[Number(option)];
  const basisPoints = chosen?.basisPoints ?? parseRate(rate);
  const invalidRate = rate !== "" && basisPoints === null;
  const duplicateDate = history.some(
    ({ effectiveFrom }) => effectiveFrom === date,
  );
  const outsideSource = !!chosen && !!date && !activeOn(chosen, date);

  function changeCountry(next: string) {
    setCountry(next);
    setOption("");
    setDate("");
    setRate("");
  }

  function selectCandidate(value: string) {
    setOption(value);
    const candidate = value === "" ? undefined : available[Number(value)];
    if (candidate) setDate(candidate.effectiveFrom);
  }

  function candidateLabel(candidate: TaxRateCandidate) {
    return `${rateLabel(candidate.basisPoints, locale)} · ${candidate.description[locale]}`;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !canEdit ||
      !country ||
      !date ||
      basisPoints === null ||
      duplicateDate ||
      outsideSource
    )
      return;
    const saved = await mutation.run(async () => {
      try {
        return await createCountryTaxRate(base, taxClass.id, {
          version: taxClass.version,
          countryCode: country,
          basisPoints,
          effectiveFrom: date,
          ...(chosen && { sourceUrl: chosen.sourceUrl }),
        });
      } catch (error) {
        if (error instanceof ApiError) {
          const message = {
            ERP_TAX_CLASS_RATE_DATE_CONFLICT: L(
              "Für dieses Datum gibt es bereits einen Satz.",
              "A rate already exists for this date.",
            ),
            ERP_TAX_CLASS_RATE_ARCHIVED: L(
              "Die Steuerklasse wurde archiviert.",
              "The tax class was archived.",
            ),
          }[error.code];
          throw new Error(message ?? articleMasterMessage(error.code, locale));
        }
        throw error;
      }
    });
    if (saved) onSaved(saved);
  }

  return (
    <Modal
      title={
        initialCountry
          ? countryLabel(initialCountry, locale)
          : L("Ländersatz hinzufügen", "Add country rate")
      }
      description={taxClassLabel(taxClass, locale)}
      onClose={() => {
        if (!mutation.pending) onClose();
      }}
    >
      <form className={styles.editor} onSubmit={(event) => void save(event)}>
        {!initialCountry && (
          <Field>
            <FieldLabel htmlFor={id + "-country"}>
              {L("Land", "Country")}
            </FieldLabel>
            <select
              className="input"
              id={id + "-country"}
              value={country}
              onChange={(event) => changeCountry(event.currentTarget.value)}
              disabled={mutation.pending}
              required
            >
              <option value="">{L("Land wählen", "Select country")}</option>
              <CountryOptions locale={locale} />
            </select>
          </Field>
        )}
        {country && (
          <section aria-labelledby={id + "-history"}>
            <h3 id={id + "-history"}>
              {L("Gültigkeitsverlauf", "Rate history")}
            </h3>
            {history.length ? (
              <ul className={styles.details}>
                {history.map((item) => (
                  <li key={item.id}>
                    <strong>{rateLabel(item.basisPoints, locale)}</strong>
                    <span>
                      {L("Im Projekt gültig ab", "Applied in project from")}{" "}
                      {formatArticleDay(item.effectiveFrom, locale)}
                    </span>
                    {item.validUntilExclusive && (
                      <span>
                        {L("Endet am (exklusiv)", "Ends on (exclusive)")}{" "}
                        {formatArticleDay(item.validUntilExclusive, locale)}
                      </span>
                    )}
                    {item.sourceUrl && (
                      <span>
                        {L("Gesetzlich gültig ab", "Statutory start")}{" "}
                        {item.statutoryEffectiveFrom
                          ? formatArticleDay(
                              item.statutoryEffectiveFrom,
                              locale,
                            )
                          : L("nicht belegt", "unverified")}
                      </span>
                    )}
                    <span>
                      {L("Erfasst am", "Recorded on")}{" "}
                      {formatArticleDay(item.recordedAt.slice(0, 10), locale)}
                    </span>
                    {item.sourceCheckedOn && (
                      <span>
                        {L("Quelle geprüft am", "Source checked on")}{" "}
                        {formatArticleDay(item.sourceCheckedOn, locale)}
                      </span>
                    )}
                    {item.sourceRecognized === false && (
                      <Badge tone="warning">
                        {L("Quelle prüfen", "Review source")}
                      </Badge>
                    )}
                    <Source url={item.sourceUrl} locale={locale} />
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {L(
                  "Für dieses Land ist kein Satz hinterlegt.",
                  "No rate is configured for this country.",
                )}
              </p>
            )}
          </section>
        )}
        {references.length > 0 && (
          <section aria-labelledby={id + "-references"}>
            <h3 id={id + "-references"}>
              {L("Amtliche Referenzsätze", "Official reference rates")}
            </h3>
            <ul className={styles.details}>
              {references.map((candidate, index) => (
                <li key={index}>
                  <strong>{candidateLabel(candidate)}</strong>
                  <span>
                    {L("Gesetzlich gültig ab", "Statutory start")}{" "}
                    {candidate.statutoryEffectiveFrom
                      ? formatArticleDay(
                          candidate.statutoryEffectiveFrom,
                          locale,
                        )
                      : L("nicht belegt", "unverified")}
                  </span>
                  {!candidate.statutoryEffectiveFrom && (
                    <span>
                      {L("Belegt ab", "Evidence from")}{" "}
                      {formatArticleDay(candidate.effectiveFrom, locale)}
                    </span>
                  )}
                  {candidate.validUntilExclusive && (
                    <span>
                      {L("Endet am (exklusiv)", "Ends on (exclusive)")}{" "}
                      {formatArticleDay(candidate.validUntilExclusive, locale)}
                    </span>
                  )}
                  <span>
                    {L("Geprüft am", "Checked on")}{" "}
                    {formatArticleDay(candidate.checkedOn, locale)}
                  </span>
                  <Source url={candidate.sourceUrl} locale={locale} />
                </li>
              ))}
            </ul>
          </section>
        )}
        {canEdit && country && (
          <>
            {available.length > 0 && (
              <Field>
                <FieldLabel htmlFor={id + "-candidate"}>
                  {L("Amtlichen Satz übernehmen", "Use an official rate")}
                </FieldLabel>
                <select
                  className="input"
                  id={id + "-candidate"}
                  value={option}
                  onChange={(event) =>
                    selectCandidate(event.currentTarget.value)
                  }
                  disabled={mutation.pending}
                >
                  <option value="">
                    {L("Eigenen Prozentsatz eingeben", "Enter a custom rate")}
                  </option>
                  {available.map((candidate, index) => (
                    <option key={index} value={index}>
                      {candidateLabel(candidate)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <div className={styles.rateInputs}>
              <Field>
                <FieldLabel htmlFor={id + "-rate"}>
                  {L("Steuersatz (%)", "Tax rate (%)")}
                </FieldLabel>
                <Input
                  id={id + "-rate"}
                  value={chosen ? rateInput(chosen.basisPoints, locale) : rate}
                  onChange={(event) => setRate(event.currentTarget.value)}
                  readOnly={!!chosen}
                  disabled={mutation.pending}
                  aria-invalid={invalidRate || undefined}
                  required
                  inputMode="decimal"
                  maxLength={6}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={id + "-date"}>
                  {L("Gültig ab", "Effective from")}
                </FieldLabel>
                <Input
                  id={id + "-date"}
                  type="date"
                  value={date}
                  min={chosen?.effectiveFrom}
                  onChange={(event) => setDate(event.currentTarget.value)}
                  disabled={mutation.pending}
                  aria-invalid={duplicateDate || outsideSource || undefined}
                  required
                />
              </Field>
            </div>
            {invalidRate && (
              <Alert kind="error">
                {L(
                  "Gib einen Wert von 0 bis 100 % mit höchstens zwei Nachkommastellen ein.",
                  "Enter 0 to 100% with up to two decimal places.",
                )}
              </Alert>
            )}
            {outsideSource && (
              <Alert kind="error">
                {L(
                  "Das Datum liegt außerhalb des belegten Zeitraums der Quelle.",
                  "The date is outside the period supported by this source.",
                )}
              </Alert>
            )}
            {duplicateDate && (
              <Alert kind="error">
                {L(
                  "Für dieses Datum gibt es bereits einen Satz.",
                  "A rate already exists for this date.",
                )}
              </Alert>
            )}
          </>
        )}
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className={styles.modalActions}>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={mutation.pending}
          >
            {canEdit ? L("Abbrechen", "Cancel") : L("Schließen", "Close")}
          </Button>
          {canEdit && (
            <Button
              type="submit"
              disabled={
                mutation.pending ||
                !country ||
                !date ||
                basisPoints === null ||
                duplicateDate ||
                outsideSource
              }
            >
              {mutation.pending
                ? L("Wird gespeichert …", "Saving…")
                : L("Ländersatz speichern", "Save country rate")}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}
