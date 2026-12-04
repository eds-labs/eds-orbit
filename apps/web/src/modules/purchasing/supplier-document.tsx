"use client";

import { useState } from "react";
import { Alert, Button, Input, Loading } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type {
  SupplierContact,
  SupplierDocumentOptions,
  SupplierDocumentSnapshot,
  SupplierOrderingAddress,
} from "../../../../../packages/schemas/src/purchasing-supplier-document";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-workspace.module.css";

export function useSupplierDocumentOptions(path: string | null) {
  const [query, setQuery] = useState("");
  const q = query.trim();
  const result = useScopedResource<SupplierDocumentOptions>(
    path && (q ? path + "?" + new URLSearchParams({ q }) : path),
  );
  return { ...result, query, setQuery };
}

type Options = ReturnType<typeof useSupplierDocumentOptions>;

function contactRole(kind: SupplierContact["kind"], locale: Locale) {
  const L = label(locale);
  const roles = {
    sales: L("Vertrieb", "Sales"),
    inside_sales: L("Innendienst", "Inside sales"),
    accounting: L("Buchhaltung", "Accounting"),
    support: "Support",
  };
  return roles[kind];
}

function contactName(contact: SupplierContact) {
  return (
    contact.name ??
    ([contact.firstName, contact.lastName].filter(Boolean).join(" ") ||
      contact.email ||
      contact.phone ||
      contact.mobile)
  );
}

function contactLabel(contact: SupplierContact, locale: Locale) {
  return [contactRole(contact.kind, locale), contactName(contact)]
    .filter(Boolean)
    .join(" · ");
}

function addressLabel(address: SupplierOrderingAddress, locale: Locale) {
  const L = label(locale);
  const kinds = {
    ordering: L("Bestelladresse", "Ordering address"),
    main: L("Hauptadresse", "Main address"),
    business: L("Geschäftsadresse", "Business address"),
  };
  return [kinds[address.kind], address.label, address.street, address.city]
    .filter(Boolean)
    .join(" · ");
}

export function SupplierAddressBlock({
  address,
}: {
  address: Omit<SupplierOrderingAddress, "id" | "kind" | "label" | "isDefault">;
}) {
  return (
    <>
      {[address.street, address.houseNumber].filter(Boolean).join(" ")}
      {address.extra && (
        <>
          <br />
          {address.extra}
        </>
      )}
      <br />
      {[address.postalCode, address.city, address.region]
        .filter(Boolean)
        .join(" ")}
      <br />
      {address.countryCode}
    </>
  );
}

function ContactBlock({
  contact,
  locale,
}: {
  contact: SupplierContact;
  locale: Locale;
}) {
  return (
    <>
      {contactLabel(contact, locale)}
      {(contact.department || contact.jobTitle) && (
        <>
          <br />
          {[contact.department, contact.jobTitle].filter(Boolean).join(" · ")}
        </>
      )}
      {[contact.email, contact.phone, contact.mobile]
        .filter(Boolean)
        .map((value, index) => (
          <span key={index}>
            <br />
            {value}
          </span>
        ))}
    </>
  );
}

function Filter({ options, locale }: { options: Options; locale: Locale }) {
  const L = label(locale);
  return (
    <label className={styles.field}>
      {L("Kontakte und Adressen filtern", "Filter contacts and addresses")}
      <Input
        type="search"
        maxLength={120}
        value={options.query}
        onChange={(event) => options.setQuery(event.target.value)}
      />
    </label>
  );
}

export function SupplierDocumentDirectory({
  path,
  locale,
}: {
  path: string | null;
  locale: Locale;
}) {
  const L = label(locale);
  const options = useSupplierDocumentOptions(path);
  return (
    <section className={styles.stack}>
      <h3>
        {L("Bestellkontakte und Adressen", "Order contacts and addresses")}
      </h3>
      <Filter options={options} locale={locale} />
      {options.loading && <Loading label={L("Lädt …", "Loading…")} />}
      {options.error && (
        <Alert kind="error">{purchasingError(options.error, locale)}</Alert>
      )}
      {options.data && (
        <>
          <dl className={styles.priceRevisionDetails}>
            {options.data.contacts.map((contact) => (
              <div key={contact.id}>
                <dt>{contactRole(contact.kind, locale)}</dt>
                <dd>
                  <ContactBlock contact={contact} locale={locale} />
                </dd>
              </div>
            ))}
            {options.data.addresses.map((address) => (
              <div key={address.id}>
                <dt>{addressLabel(address, locale)}</dt>
                <dd>
                  <SupplierAddressBlock address={address} />
                </dd>
              </div>
            ))}
          </dl>
          {!options.data.addresses.length && !options.data.contacts.length && (
            <p>
              {L(
                "Keine passenden Kontakte oder Adressen.",
                "No matching contacts or addresses.",
              )}
            </p>
          )}
          {options.data.hasMore && (
            <p>
              {L(
                "Grenze die Auswahl mit dem Filter ein.",
                "Use the filter to narrow the results.",
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function SupplierDocumentPicker({
  options,
  selection,
  onChange,
  locale,
}: {
  options: Options;
  selection: SupplierDocumentSnapshot | null;
  onChange: (selection: SupplierDocumentSnapshot | null) => void;
  locale: Locale;
}) {
  const L = label(locale);
  const { data } = options;
  const valid = !selection || selection.partnerVersion === data?.partnerVersion;
  const address = selection?.address;
  const contact = selection?.contact;
  const addresses = data?.addresses ?? [];
  const contacts = data?.contacts ?? [];
  const displayedAddresses =
    address && !addresses.some(({ id }) => id === address.id)
      ? [address, ...addresses]
      : addresses;
  const displayedContacts =
    contact && !contacts.some(({ id }) => id === contact.id)
      ? [contact, ...contacts]
      : contacts;

  return (
    <div className={styles.stack}>
      <Filter options={options} locale={locale} />
      {options.loading && <Loading label={L("Lädt …", "Loading…")} />}
      {options.error && (
        <Alert kind="error">{purchasingError(options.error, locale)}</Alert>
      )}
      <div className={styles.formGrid}>
        <label className={styles.field}>
          {L("Adresse des Lieferanten", "Supplier ordering address")}
          <select
            className="input"
            value={address?.id ?? ""}
            disabled={!data || !valid}
            onChange={(event) => {
              if (!data) return;
              const selected = displayedAddresses.find(
                ({ id }) => id === event.target.value,
              );
              onChange(
                selected || contact
                  ? {
                      partnerVersion: data.partnerVersion,
                      address: selected,
                      contact,
                    }
                  : null,
              );
            }}
          >
            <option value="">
              {L("Keine Adresse auswählen", "No address selected")}
            </option>
            {displayedAddresses.map((row) => (
              <option key={row.id} value={row.id}>
                {addressLabel(row, locale)}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          {L("Kontakt des Lieferanten", "Supplier order contact")}
          <select
            className="input"
            value={contact?.id ?? ""}
            disabled={!data || !valid}
            onChange={(event) => {
              if (!data) return;
              const selected = displayedContacts.find(
                ({ id }) => id === event.target.value,
              );
              onChange(
                address || selected
                  ? {
                      partnerVersion: data.partnerVersion,
                      address,
                      contact: selected,
                    }
                  : null,
              );
            }}
          >
            <option value="">
              {L("Keinen Kontakt auswählen", "No contact selected")}
            </option>
            {displayedContacts.map((row) => (
              <option key={row.id} value={row.id}>
                {contactLabel(row, locale)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {selection && (
        <div>
          <Button type="button" variant="ghost" onClick={() => onChange(null)}>
            {L(
              "Kontaktauswahl zurücksetzen",
              "Clear contact and address selection",
            )}
          </Button>
        </div>
      )}
      {!valid && data && (
        <Alert kind="error">
          {L(
            "Die Partnerdaten haben sich geändert. Setze die Auswahl zurück und prüfe sie erneut.",
            "The partner details have changed. Clear the selection and select again.",
          )}
        </Alert>
      )}
    </div>
  );
}

export function SupplierDocumentSnapshotFields({
  snapshot,
  locale,
}: {
  snapshot: SupplierDocumentSnapshot;
  locale: Locale;
}) {
  const L = label(locale);
  return (
    <>
      {snapshot.address && (
        <div>
          <dt>
            {L(
              "Gespeicherte Lieferantenadresse",
              "Saved supplier ordering address",
            )}
          </dt>
          <dd>
            <SupplierAddressBlock address={snapshot.address} />
          </dd>
        </div>
      )}
      {snapshot.contact && (
        <div>
          <dt>
            {L(
              "Gespeicherter Lieferantenkontakt",
              "Saved supplier order contact",
            )}
          </dt>
          <dd>
            <ContactBlock contact={snapshot.contact} locale={locale} />
          </dd>
        </div>
      )}
    </>
  );
}
