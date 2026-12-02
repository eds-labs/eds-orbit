import { useId, useState } from "react";
import {
  Alert,
  Button,
  FieldLabel,
  Input,
  Loading,
  Textarea,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type {
  PartnerAddress,
  PartnerContact,
  AddressKind,
  ContactKind,
  MemberChoice,
  IdentityChoice,
} from "./manufacturer-api";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./manufacturer-workspace.module.css";

export function TextField({
  label,
  value,
  onChange,
  limit,
  required,
  type = "text",
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  limit: number;
  required?: boolean;
  type?: "text" | "email" | "tel" | "url" | "search";
  multiline?: boolean;
}) {
  const id = useId();
  return (
    <div className={styles.field}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {multiline ? (
        <Textarea
          id={id}
          value={value}
          maxLength={limit}
          required={required}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      ) : (
        <Input
          id={id}
          type={type}
          value={value}
          maxLength={limit}
          required={required}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      )}
    </div>
  );
}

export function PartnerPicker({
  base,
  locale,
  value,
  label,
  name,
  onChange,
  required = false,
}: {
  base: string;
  locale: Locale;
  value: string | null;
  label: string;
  name?: string | null;
  onChange: (partner: IdentityChoice | null) => void;
  required?: boolean;
}) {
  const de = locale === "de";
  const id = useId();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<IdentityChoice | null>(null);
  const partner = useInventoryQuery<{ items: IdentityChoice[] }>(
    `${base}/manufacturer-partners?${new URLSearchParams({ q: query.trim() })}`,
  );
  const items = partner.data?.items ?? [];
  const fallback =
    chosen?.id === value ? chosen : value && name ? { id: value, name } : null;
  const options =
    fallback && !items.some(({ id: itemId }) => itemId === value)
      ? [fallback, ...items]
      : items;
  return (
    <div className={styles.field}>
      <TextField
        label={de ? "Geschäftspartner suchen" : "Search business partners"}
        value={query}
        onChange={setQuery}
        limit={160}
        type="search"
      />
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <select
        className="input"
        id={id}
        value={value ?? ""}
        required={required}
        onChange={(event) => {
          const selected =
            options.find(
              ({ id: itemId }) => itemId === event.currentTarget.value,
            ) ?? null;
          setChosen(selected);
          onChange(selected);
        }}
      >
        <option value="">
          {required
            ? de
              ? "Geschäftspartner wählen"
              : "Choose a business partner"
            : de
              ? "Nicht zugeordnet"
              : "Unassigned"}
        </option>
        {options.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      {partner.error && (
        <InventoryRequestError
          error={partner.error}
          retry={partner.refresh}
          locale={locale}
        />
      )}
      {partner.loading && (
        <span role="status">
          {de
            ? "Geschäftspartner werden gesucht …"
            : "Searching business partners…"}
        </span>
      )}
    </div>
  );
}

export function ResponsibleMember({
  base,
  locale,
  value,
  onChange,
  write,
}: {
  base: string;
  locale: Locale;
  value: string | null;
  onChange: (memberId: string | null) => void;
  write: boolean;
}) {
  const de = locale === "de";
  const id = useId();
  const query = useInventoryQuery<{ items: MemberChoice[] }>(
    write || value ? `${base}/manufacturer-members` : null,
  );
  const members = query.data?.items ?? [];
  const label = de ? "Intern verantwortlich" : "Internal owner";
  const visible = members.find(({ userId }) => userId === value)?.name;
  if (!write)
    return (
      <div>
        <strong>{label}</strong>
        <p>{visible ?? "—"}</p>
      </div>
    );
  return (
    <div className={styles.field}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <select
        className="input"
        id={id}
        value={value ?? ""}
        onChange={(event) => onChange(event.currentTarget.value || null)}
      >
        <option value="">{de ? "Nicht zugeordnet" : "Unassigned"}</option>
        {value && !visible && (
          <option value={value} disabled>
            {de ? "Aktuelle Zuordnung" : "Current assignment"}
          </option>
        )}
        {members.map(({ userId, name }) => (
          <option value={userId} key={userId}>
            {name}
          </option>
        ))}
      </select>
      {query.error && (
        <InventoryRequestError
          error={query.error}
          retry={query.refresh}
          locale={locale}
        />
      )}
    </div>
  );
}

const addressTypes = {
  business: { de: "Geschäftsadresse", en: "Business" },
  registered: { de: "Firmensitz", en: "Registered office" },
  postal: { de: "Postanschrift", en: "Postal" },
  shipping: { de: "Lieferanschrift", en: "Shipping" },
} satisfies Record<AddressKind, Record<Locale, string>>;
const contactTypes = {
  general: { de: "Allgemein", en: "General" },
  contact: { de: "Ansprechpartner", en: "Contact person" },
  support: { de: "Support", en: "Support" },
} satisfies Record<ContactKind, Record<Locale, string>>;

function TypeField<T extends string>({
  label,
  value,
  options,
  locale,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<T, Record<Locale, string>>;
  locale: Locale;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className={styles.field}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <select
        className="input"
        id={id}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value as T)}
      >
        {(Object.keys(options) as T[]).map((key) => (
          <option key={key} value={key}>
            {options[key][locale]}
          </option>
        ))}
      </select>
    </div>
  );
}

export function AddressFields({
  addresses,
  write,
  locale,
  onChange,
}: {
  addresses: PartnerAddress[];
  write: boolean;
  locale: Locale;
  onChange: (rows: PartnerAddress[]) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  function set(index: number, patch: Partial<PartnerAddress>) {
    onChange(
      addresses.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  }
  return (
    <div className={styles.stack}>
      {addresses.length === 0 && (
        <p>{L("Keine Adressen hinterlegt.", "No addresses.")}</p>
      )}
      {addresses.map((row, index) =>
        !write ? (
          <address className={styles.address} key={row.id ?? index}>
            <strong>{addressTypes[row.kind][locale]}</strong>
            <div>
              {row.street}
              {row.houseNumber && ` ${row.houseNumber}`}
            </div>
            {row.extra && <div>{row.extra}</div>}
            <div>
              {row.postalCode} {row.city}
            </div>
            <div>
              {[row.region, row.countryCode].filter(Boolean).join(" · ")}
            </div>
          </address>
        ) : (
          <fieldset className={styles.subsection} key={row.id ?? index}>
            <legend>{L(`Adresse ${index + 1}`, `Address ${index + 1}`)}</legend>
            <div className={styles.formGrid}>
              <TypeField
                label={L("Adresstyp", "Address type")}
                value={row.kind}
                options={addressTypes}
                locale={locale}
                onChange={(kind) => set(index, { kind })}
              />
              <TextField
                label={L("Straße", "Street")}
                value={row.street}
                limit={160}
                required
                onChange={(street) => set(index, { street })}
              />
              <TextField
                label={L("Hausnummer", "House number")}
                value={row.houseNumber ?? ""}
                limit={24}
                onChange={(houseNumber) => set(index, { houseNumber })}
              />
              <TextField
                label={L("Adresszusatz", "Address line 2")}
                value={row.extra ?? ""}
                limit={160}
                onChange={(extra) => set(index, { extra })}
              />
              <TextField
                label={L("Postleitzahl", "Postal code")}
                value={row.postalCode}
                limit={24}
                required
                onChange={(postalCode) => set(index, { postalCode })}
              />
              <TextField
                label={L("Ort", "City")}
                value={row.city}
                limit={100}
                required
                onChange={(city) => set(index, { city })}
              />
              <TextField
                label={L("Region", "Region")}
                value={row.region ?? ""}
                limit={100}
                onChange={(region) => set(index, { region })}
              />
              <TextField
                label={L(
                  "Ländercode (ISO, 2 Zeichen)",
                  "Country code (ISO, two letters)",
                )}
                value={row.countryCode}
                limit={2}
                required
                onChange={(countryCode) => set(index, { countryCode })}
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => onChange(addresses.filter((_, i) => i !== index))}
            >
              {L("Adresse entfernen", "Remove address")}
            </Button>
          </fieldset>
        ),
      )}
      {write && addresses.length < 30 && (
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              onChange([
                ...addresses,
                {
                  kind: "business",
                  street: "",
                  houseNumber: null,
                  extra: null,
                  postalCode: "",
                  city: "",
                  region: null,
                  countryCode: "",
                },
              ])
            }
          >
            {L("Adresse hinzufügen", "Add address")}
          </Button>
        </div>
      )}
    </div>
  );
}

export function ContactFields({
  contacts,
  write,
  support = false,
  locale,
  onChange,
}: {
  contacts: PartnerContact[];
  write: boolean;
  support?: boolean;
  locale: Locale;
  onChange: (rows: PartnerContact[]) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const visible = contacts
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => !support || row.kind === "support");
  function set(index: number, patch: Partial<PartnerContact>) {
    onChange(
      contacts.map((row, i) =>
        i === index
          ? { ...row, ...patch }
          : patch.preferred
            ? { ...row, preferred: false }
            : row,
      ),
    );
  }

  return (
    <div className={styles.stack}>
      {visible.length === 0 && (
        <p>
          {support
            ? L("Keine Supportkontakte hinterlegt.", "No support contacts.")
            : L("Keine Kontakte hinterlegt.", "No contacts.")}
        </p>
      )}
      {visible.map(({ row, index }, position) =>
        !write ? (
          <address className={styles.address} key={row.id ?? index}>
            <strong>{row.name || contactTypes[row.kind][locale]}</strong>
            {row.name && <div>{contactTypes[row.kind][locale]}</div>}
            {(row.department || row.jobTitle) && (
              <div>
                {[row.department, row.jobTitle].filter(Boolean).join(" · ")}
              </div>
            )}
            {row.email && <div>{row.email}</div>}
            {row.phone && <div>{row.phone}</div>}
            {row.preferred && (
              <div>{L("Bevorzugter Kontakt", "Preferred contact")}</div>
            )}
          </address>
        ) : (
          <fieldset className={styles.subsection} key={row.id ?? index}>
            <legend>
              {support
                ? L(
                    `Supportkontakt ${position + 1}`,
                    `Support contact ${position + 1}`,
                  )
                : L(`Kontakt ${position + 1}`, `Contact ${position + 1}`)}
            </legend>
            <div className={styles.formGrid}>
              {!support && (
                <TypeField
                  label={L("Kontakttyp", "Contact type")}
                  value={row.kind}
                  options={contactTypes}
                  locale={locale}
                  onChange={(kind) => set(index, { kind })}
                />
              )}
              <TextField
                label={L("Name", "Name")}
                value={row.name ?? ""}
                limit={160}
                onChange={(name) => set(index, { name })}
              />
              <TextField
                label={L("Abteilung", "Department")}
                value={row.department ?? ""}
                limit={100}
                onChange={(department) => set(index, { department })}
              />
              <TextField
                label={L("Funktion", "Job title")}
                value={row.jobTitle ?? ""}
                limit={100}
                onChange={(jobTitle) => set(index, { jobTitle })}
              />
              <TextField
                label={L("E-Mail", "Email")}
                value={row.email ?? ""}
                limit={254}
                type="email"
                onChange={(email) => set(index, { email })}
              />
              <TextField
                label={L("Telefon", "Phone")}
                value={row.phone ?? ""}
                limit={64}
                type="tel"
                onChange={(phone) => set(index, { phone })}
              />
            </div>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={row.preferred}
                onChange={(event) =>
                  set(index, { preferred: event.currentTarget.checked })
                }
              />
              {L("Bevorzugter Kontakt", "Preferred contact")}
            </label>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => onChange(contacts.filter((_, i) => i !== index))}
            >
              {L("Kontakt entfernen", "Remove contact")}
            </Button>
          </fieldset>
        ),
      )}
      {write && contacts.length < 50 && (
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              onChange([
                ...contacts,
                {
                  kind: support ? "support" : "contact",
                  name: null,
                  department: null,
                  jobTitle: null,
                  email: null,
                  phone: null,
                  preferred: false,
                },
              ])
            }
          >
            {support
              ? L("Supportkontakt hinzufügen", "Add support contact")
              : L("Kontakt hinzufügen", "Add contact")}
          </Button>
        </div>
      )}
    </div>
  );
}
