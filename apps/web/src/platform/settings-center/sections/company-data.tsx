"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, put, useMutation, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  emptyCompanyAddress,
  emptyCompanyProfile,
  MAX_COMPANY_BANK_ACCOUNTS,
  type ProjectCompanyData,
  type ProjectCompanyProfile,
} from "../../../../../../packages/schemas/src/project-company-data";
import styles from "./company-data.module.css";

const words = {
  en: {
    company: "Company",
    legalName: "Legal company name",
    legalForm: "Legal form",
    address: "Business address",
    billingAddress: "Separate billing address",
    street: "Street and number",
    addressLine2: "Address line 2",
    postalCode: "Postal code",
    city: "City",
    region: "State or region",
    country: "Country code (e.g. DE)",
    tax: "Tax and register",
    taxNumber: "Tax number",
    ein: "Tax number (e.g. EIN)",
    vatId: "VAT ID",
    registerName: "Register or authority",
    registerNumber: "Registration number",
    accounts: "Bank accounts",
    account: "Bank account",
    holder: "Account holder",
    bank: "Bank",
    kind: "Account format",
    local: "Local account number",
    routingCode: "Bank or routing code",
    currency: "Currency code (e.g. EUR)",
    add: "Add bank account",
    remove: "Remove bank account",
    defaultAccount: "Default account",
    noDefault: "No default account",
    noAccounts: "No bank accounts saved.",
    empty: "No company data has been saved for this project.",
    edit: "Edit company data",
    create: "Enter company data",
    save: "Save company data",
    cancel: "Cancel",
    retry: "Try again",
    saved: "Company data saved.",
    loadError: "Could not load the company data.",
    saveError: "Could not save the company data.",
    badIban: "Check the IBANs and try again.",
    invalid:
      "Check the field formats, especially country, BIC and currency codes.",
    conflict:
      "The company data changed elsewhere. Copy any edits you need, then reopen the form to load the latest version.",
  },
  de: {
    company: "Unternehmen",
    legalName: "Rechtlicher Firmenname",
    legalForm: "Rechtsform",
    address: "Geschäftsanschrift",
    billingAddress: "Abweichende Rechnungsanschrift",
    street: "Straße und Hausnummer",
    addressLine2: "Adresszusatz",
    postalCode: "Postleitzahl",
    city: "Ort",
    region: "Bundesland oder Region",
    country: "Ländercode (z. B. DE)",
    tax: "Steuern und Register",
    taxNumber: "Steuernummer",
    ein: "Steuernummer (z. B. EIN)",
    vatId: "USt-IdNr. / VAT-ID",
    registerName: "Register oder Behörde",
    registerNumber: "Registernummer",
    accounts: "Bankverbindungen",
    account: "Bankverbindung",
    holder: "Kontoinhaber",
    bank: "Bank",
    kind: "Kontonummernformat",
    local: "Lokale Kontonummer",
    routingCode: "Bankleitzahl oder Routing-Code",
    currency: "Währungscode (z. B. EUR)",
    add: "Bankverbindung hinzufügen",
    remove: "Bankverbindung entfernen",
    defaultAccount: "Standardkonto",
    noDefault: "Kein Standardkonto",
    noAccounts: "Keine Bankverbindungen hinterlegt.",
    empty: "Für dieses Projekt sind noch keine Firmendaten hinterlegt.",
    edit: "Firmendaten bearbeiten",
    create: "Firmendaten hinterlegen",
    save: "Firmendaten speichern",
    cancel: "Abbrechen",
    retry: "Erneut versuchen",
    saved: "Firmendaten gespeichert.",
    loadError: "Die Firmendaten konnten nicht geladen werden.",
    saveError: "Die Firmendaten konnten nicht gespeichert werden.",
    badIban: "Prüfe die eingegebenen IBANs und versuche es erneut.",
    invalid:
      "Prüfe die Eingabeformate, insbesondere Länder-, BIC- und Währungscodes.",
    conflict:
      "Die Firmendaten wurden inzwischen geändert. Sichere deine Eingaben bei Bedarf und öffne das Formular erneut, um den aktuellen Stand zu laden.",
  },
} satisfies Record<Locale, Record<string, string>>;

type Words = (typeof words)[Locale];
type Address = ProjectCompanyProfile["address"];
type Account = ProjectCompanyProfile["bankAccounts"][number];
type Field = { label: string; value: string };

function ProfilePanel({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="panel" aria-label={title}>
      <div className="panel-head">
        <h3>{title}</h3>
      </div>
      <div className={`panel-body ${styles.stack}`}>{children}</div>
    </section>
  );
}

function Fields({ fields }: { fields: Field[] }) {
  const populated = fields.filter(({ value }) => value);
  if (!populated.length) return <p>—</p>;
  return (
    <dl className="detail-grid">
      {populated.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const addressLabels = (text: Words) => ({
  street: text.street,
  addressLine2: text.addressLine2,
  postalCode: text.postalCode,
  city: text.city,
  region: text.region,
  country: text.country,
});
const companyLabels = (text: Words) => ({
  legalName: text.legalName,
  legalForm: text.legalForm,
});
const taxLabels = (text: Words, country: string) => ({
  taxNumber: country.toUpperCase() === "US" ? text.ein : text.taxNumber,
  vatId: text.vatId,
  registerName: text.registerName,
  registerNumber: text.registerNumber,
});

function namedFields<K extends string>(
  labels: Record<K, string>,
  values: Record<NoInfer<K>, string>,
) {
  return (Object.keys(labels) as K[]).map((key) => ({
    label: labels[key],
    value: values[key],
  }));
}

function ProfileOverview({
  profile,
  text,
}: {
  profile: ProjectCompanyProfile;
  text: Words;
}) {
  return (
    <>
      <ProfilePanel title={text.company}>
        <Fields fields={namedFields(companyLabels(text), profile)} />
        <h4>{text.address}</h4>
        <Fields fields={namedFields(addressLabels(text), profile.address)} />
        {profile.billingAddress && (
          <>
            <h4>{text.billingAddress}</h4>
            <Fields
              fields={namedFields(addressLabels(text), profile.billingAddress)}
            />
          </>
        )}
      </ProfilePanel>
      <ProfilePanel title={text.tax}>
        <Fields
          fields={namedFields(
            taxLabels(text, profile.address.country),
            profile,
          )}
        />
      </ProfilePanel>
      <ProfilePanel title={text.accounts}>
        {!profile.bankAccounts.length && <p>{text.noAccounts}</p>}
        {profile.bankAccounts.map((account) => (
          <div className={styles.account} key={account.id}>
            <h4>{account.bank || account.holder}</h4>
            {account.id === profile.defaultBankAccountId && (
              <Badge tone="blue">{text.defaultAccount}</Badge>
            )}
            <Fields
              fields={[
                { label: text.holder, value: account.holder },
                {
                  label: account.kind === "iban" ? "IBAN" : text.local,
                  value: account.accountNumber,
                },
                { label: text.routingCode, value: account.routingCode },
                { label: "BIC", value: account.bic },
                { label: text.currency, value: account.currency },
              ]}
            />
          </div>
        ))}
      </ProfilePanel>
    </>
  );
}

function TextField({
  label,
  onValue,
  ...props
}: ComponentProps<typeof Input> & {
  label: string;
  onValue: (value: string) => void;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <Input {...props} onChange={(event) => onValue(event.target.value)} />
    </label>
  );
}

function AddressFields({
  value,
  onChange,
  text,
}: {
  value: Address;
  onChange: (address: Address) => void;
  text: Words;
}) {
  const labels = addressLabels(text);
  const limits: Record<keyof Address, number> = {
    street: 160,
    addressLine2: 160,
    postalCode: 24,
    city: 100,
    region: 100,
    country: 2,
  };
  return (
    <div className={styles.grid}>
      {(Object.keys(labels) as Array<keyof Address>).map((field) => (
        <TextField
          key={field}
          label={labels[field]}
          maxLength={limits[field]}
          pattern={field === "country" ? "[A-Za-z]{2}" : undefined}
          value={value[field]}
          onValue={(next) => onChange({ ...value, [field]: next })}
        />
      ))}
    </div>
  );
}

function AccountFields({
  account,
  onChange,
  text,
}: {
  account: Account;
  onChange: (account: Account) => void;
  text: Words;
}) {
  const field = (
    key:
      "holder" | "bank" | "accountNumber" | "routingCode" | "bic" | "currency",
    label: string,
    maxLength: number,
    required = false,
  ) => (
    <TextField
      label={label}
      value={account[key]}
      maxLength={maxLength}
      required={required}
      onValue={(value) => onChange({ ...account, [key]: value })}
    />
  );
  return (
    <div className={styles.grid}>
      {field("holder", text.holder, 160, true)}
      {field("bank", text.bank, 160)}
      <label className="field">
        <span className="field-label">{text.kind}</span>
        <select
          className="input"
          value={account.kind}
          onChange={(event) => {
            const kind = event.target.value === "local" ? "local" : "iban";
            onChange({ ...account, kind, accountNumber: "", routingCode: "" });
          }}
        >
          <option value="iban">IBAN</option>
          <option value="local">{text.local}</option>
        </select>
      </label>
      {field(
        "accountNumber",
        account.kind === "iban" ? "IBAN" : text.local,
        80,
        true,
      )}
      {account.kind === "local" && field("routingCode", text.routingCode, 40)}
      {field("bic", "BIC", 11)}
      {field("currency", text.currency, 3)}
    </div>
  );
}

function ProfileForm({
  profile,
  onChange,
  text,
}: {
  profile: ProjectCompanyProfile;
  onChange: (profile: ProjectCompanyProfile) => void;
  text: Words;
}) {
  const field = (
    key:
      | "legalName"
      | "legalForm"
      | "taxNumber"
      | "vatId"
      | "registerName"
      | "registerNumber",
    label: string,
    length: number,
  ) => (
    <TextField
      label={label}
      maxLength={length}
      autoFocus={key === "legalName"}
      value={profile[key]}
      onValue={(value) => onChange({ ...profile, [key]: value })}
    />
  );
  const { billingAddress, bankAccounts } = profile;
  const company = companyLabels(text);
  const tax = taxLabels(text, profile.address.country);
  return (
    <>
      <ProfilePanel title={text.company}>
        <div className={styles.grid}>
          {field("legalName", company.legalName, 160)}
          {field("legalForm", company.legalForm, 80)}
        </div>
        <fieldset className={styles.account}>
          <legend>{text.address}</legend>
          <AddressFields
            value={profile.address}
            onChange={(address) => onChange({ ...profile, address })}
            text={text}
          />
        </fieldset>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={Boolean(billingAddress)}
            onChange={(event) =>
              onChange({
                ...profile,
                billingAddress: event.target.checked
                  ? emptyCompanyAddress
                  : null,
              })
            }
          />
          {text.billingAddress}
        </label>
        {billingAddress && (
          <fieldset className={styles.account} aria-label={text.billingAddress}>
            <AddressFields
              value={billingAddress}
              onChange={(address) =>
                onChange({ ...profile, billingAddress: address })
              }
              text={text}
            />
          </fieldset>
        )}
      </ProfilePanel>
      <ProfilePanel title={text.tax}>
        <div className={styles.grid}>
          {field("taxNumber", tax.taxNumber, 64)}
          {field("vatId", tax.vatId, 64)}
          {field("registerName", tax.registerName, 160)}
          {field("registerNumber", tax.registerNumber, 64)}
        </div>
      </ProfilePanel>
      <ProfilePanel title={text.accounts}>
        {bankAccounts.map((account, index) => (
          <fieldset className={styles.account} key={account.id}>
            <legend>
              {text.account} {index + 1}
            </legend>
            <AccountFields
              account={account}
              text={text}
              onChange={(next) =>
                onChange({
                  ...profile,
                  bankAccounts: bankAccounts.map((row) =>
                    row.id === next.id ? next : row,
                  ),
                })
              }
            />
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                onChange({
                  ...profile,
                  bankAccounts: bankAccounts.filter(
                    (row) => row.id !== account.id,
                  ),
                  defaultBankAccountId:
                    profile.defaultBankAccountId === account.id
                      ? null
                      : profile.defaultBankAccountId,
                })
              }
            >
              {text.remove}
            </Button>
          </fieldset>
        ))}
        {bankAccounts.length > 0 && (
          <label className="field">
            <span className="field-label">{text.defaultAccount}</span>
            <select
              className="input"
              value={profile.defaultBankAccountId ?? ""}
              onChange={(event) =>
                onChange({
                  ...profile,
                  defaultBankAccountId: event.target.value || null,
                })
              }
            >
              <option value="">{text.noDefault}</option>
              {bankAccounts.map((account, index) => (
                <option key={account.id} value={account.id}>
                  {text.account} {index + 1}
                  {account.bank || account.holder
                    ? ` · ${account.bank || account.holder}`
                    : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={bankAccounts.length >= MAX_COMPANY_BANK_ACCOUNTS}
          onClick={() =>
            onChange({
              ...profile,
              bankAccounts: [
                ...bankAccounts,
                {
                  id: crypto.randomUUID(),
                  holder: "",
                  bank: "",
                  kind: "iban",
                  accountNumber: "",
                  routingCode: "",
                  bic: "",
                  currency: "",
                },
              ],
            })
          }
        >
          {text.add}
        </Button>
      </ProfilePanel>
    </>
  );
}

function CompanyData({
  projectId,
  locale,
}: {
  projectId: string;
  locale: Locale;
}) {
  const text = words[locale];
  const path = `/management/projects/${encodeURIComponent(projectId)}/company-data`;
  const overview = useResource<ProjectCompanyData>(path);
  const edit = useMutation();
  const save = useMutation();
  const [draft, setDraft] = useState<{
    version: number;
    profile: ProjectCompanyProfile;
  } | null>(null);
  const saveErrors: Record<string, string> = {
    "COMPANY DATA CONFLICT": text.conflict,
    "COMPANY DATA INVALID IBAN": text.badIban,
    "COMPANY DATA INVALID": text.invalid,
    "COMPANY DATA INVALID ACCOUNTS": text.invalid,
  };

  if (overview.error)
    return (
      <Alert kind="error">
        {text.loadError}{" "}
        <Button variant="outline" onClick={overview.refresh}>
          {text.retry}
        </Button>
      </Alert>
    );
  if (!draft && (overview.loading || !overview.data)) return <Loading />;
  if (draft)
    return (
      <form
        className={styles.stack}
        autoComplete="off"
        onSubmit={async (event) => {
          event.preventDefault();
          const saved = await save.run(() =>
            put<ProjectCompanyData>(path, draft),
          );
          if (saved) {
            setDraft(null);
            overview.refresh();
          }
        }}
      >
        <fieldset disabled={save.pending} className={styles.stack}>
          <ProfileForm
            profile={draft.profile}
            text={text}
            onChange={(profile) => setDraft({ ...draft, profile })}
          />
          {save.error && (
            <Alert kind="error">
              {saveErrors[save.error] ?? text.saveError}
            </Alert>
          )}
          <div className="form-actions">
            <Button type="submit">{text.save}</Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDraft(null);
                save.clear();
                overview.refresh();
              }}
            >
              {text.cancel}
            </Button>
          </div>
        </fieldset>
      </form>
    );
  const profile = overview.data?.profile;
  return (
    <div className={styles.stack}>
      {save.success && <Alert kind="success">{text.saved}</Alert>}
      {edit.error && <Alert kind="error">{text.loadError}</Alert>}
      <div className="form-actions">
        <Button
          disabled={edit.pending}
          onClick={async () => {
            save.clear();
            const data = await edit.run(() =>
              api<ProjectCompanyData>(`${path}?view=edit`),
            );
            if (data)
              setDraft({
                version: data.version,
                profile: data.profile ?? emptyCompanyProfile,
              });
          }}
        >
          {profile ? text.edit : text.create}
        </Button>
      </div>
      {profile ? (
        <ProfileOverview profile={profile} text={text} />
      ) : (
        <p>{text.empty}</p>
      )}
    </div>
  );
}

export function CompanyDataSection() {
  const { project, locale } = useWorkspace();
  return (
    <CompanyData key={project.id} projectId={project.id} locale={locale} />
  );
}
