"use client";

import { useState } from "react";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { api, ApiError, patch, post, useResource } from "@/lib/api";
import {
  ActionForm,
  formText,
  type ActionField,
} from "@/platform/ui/action-form";
import type { Packaging } from "../../../../../packages/schemas/src/logistics-packaging";

type Localize = (de: string, en: string) => string;
type Kind = "carriers" | "accounts" | "senders" | "methods";
type BaseRecord = {
  id: string;
  code: string;
  name: string;
  active: boolean;
  version: number;
};
type MasterRecord = BaseRecord & {
  logoFileId?: string | null;
  trackingUrlTemplate?: string | null;
  carrierId?: string;
  customerNumber?: string | null;
  contractReference?: string | null;
  connectionId?: string | null;
  environment?: string;
  productCodes?: string[];
  capabilities?: { tracking: boolean; pdfLabel: boolean; insurance: boolean };
  address?: {
    name: string;
    street: string;
    postalCode: string;
    city: string;
    country: string;
  };
  type?: string;
  accountId?: string | null;
  senderProfileId?: string;
  productCode?: string | null;
  baseAmount?: string | null;
  baseCurrency?: string | null;
  taxClassId?: string | null;
  transitDays?: number | null;
  insuranceText?: string | null;
  trackingRequired?: boolean;
  mailEnabled?: boolean;
  labelFormat?: string | null;
  defaultPackagingId?: string | null;
};
type MasterList<T = MasterRecord> = { items: T[]; canManage: boolean };

const addressKeys = [
  "name",
  "street",
  "postalCode",
  "city",
  "country",
] as const;
const typeText = {
  standard: ["Standard", "Standard"],
  express: ["Express", "Express"],
  freight: ["Spedition", "Freight"],
  pickup: ["Abholung", "Pickup"],
} as const;
const environmentText = {
  manual: ["Manuell / extern", "Manual / external"],
  test: ["Test", "Test"],
  live: ["Produktion", "Live"],
} as const;
const sectionText = {
  carriers: ["Versanddienstleister", "Shipping carriers"],
  accounts: ["Versandkonten", "Shipping accounts"],
  senders: ["Absenderprofile", "Sender profiles"],
  methods: ["Versandarten", "Shipping methods"],
} as const;

export function ShippingMaster({
  base,
  owner,
  L,
  initiallyOpen = false,
  initialKind = "carriers",
}: {
  base: string;
  owner: boolean;
  initiallyOpen?: boolean;
  initialKind?: Kind;
  L: Localize;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [kind, setKind] = useState<Kind>(initialKind);
  const [editing, setEditing] = useState<MasterRecord | "new" | null>(null);
  const [methodAccount, setMethodAccount] = useState("");
  const [logoError, setLogoError] = useState("");
  const [logoBusy, setLogoBusy] = useState(false);
  const path = base + "/master";
  const carriers = useResource<MasterList>(open ? path + "/carriers" : null);
  const accounts = useResource<MasterList>(
    open && ["accounts", "methods"].includes(kind) ? path + "/accounts" : null,
  );
  const senders = useResource<MasterList>(
    open && ["senders", "methods"].includes(kind) ? path + "/senders" : null,
  );
  const methods = useResource<MasterList>(
    open && kind === "methods" ? path + "/methods" : null,
  );
  const packages = useResource<MasterList<Packaging>>(
    open && kind === "methods" && owner ? base + "/packaging" : null,
  );
  const lists = { carriers, accounts, senders, methods };
  const rows = lists[kind];
  const manage = owner && rows.data?.canManage === true;
  const selected = editing && editing !== "new" ? editing : undefined;
  const selectedAccount = accounts.data?.items.find(
    ({ id }) => id === methodAccount,
  );

  const references = (
    entries: BaseRecord[] = [],
    current: string | null = null,
  ) => [
    { value: "", label: L("Keine Auswahl", "No selection") },
    ...entries
      .filter((entry) => entry.active || entry.id === current)
      .map((entry) => ({
        value: entry.id,
        label: `${entry.code} · ${entry.name}${entry.active ? "" : L(" · Inaktiv", " · Inactive")}`,
      })),
  ];
  const select = (
    name: string,
    label: string,
    options: ActionField["options"],
    value = "",
    required = true,
  ): ActionField => ({ name, label, options, value, required });
  const bool = (name: string, label: string, value: boolean | undefined) =>
    select(
      name,
      label,
      [
        { value: "false", label: L("Nein", "No") },
        { value: "true", label: L("Ja", "Yes") },
      ],
      String(value ?? false),
    );
  const value = (
    name: keyof MasterRecord,
    label: string,
    required = false,
  ): ActionField => ({
    name,
    label,
    required,
    value: selected?.[name] == null ? "" : String(selected?.[name]),
  });
  const addressLabels = [
    L("Name des Absenders", "Sender name"),
    L("Straße", "Street"),
    L("Postleitzahl", "Postal code"),
    L("Ort", "City"),
    L("Ländercode", "Country code"),
  ];
  const options = (entries: Record<string, readonly [string, string]>) =>
    Object.entries(entries).map(([v, titles]) => ({
      value: v,
      label: L(titles[0], titles[1]),
    }));

  const forms: Record<Kind, ActionField[]> = {
    carriers: [
      value("logoFileId", L("Logo-Dateireferenz", "Logo file reference")),
      value(
        "trackingUrlTemplate",
        L(
          "Tracking-URL-Vorlage mit {trackingNumber}",
          "Tracking URL template with {trackingNumber}",
        ),
      ),
    ],
    accounts: [
      select(
        "carrierId",
        L("Versanddienstleister", "Shipping carrier"),
        references(carriers.data?.items, selected?.carrierId),
        selected?.carrierId,
      ),
      select(
        "environment",
        L("Umgebung", "Environment"),
        options(environmentText),
        selected?.environment ?? "manual",
      ),
      value("customerNumber", L("Kundennummer", "Customer number")),
      value("contractReference", L("Vertragsreferenz", "Contract reference")),
      value("connectionId", L("Verbindungsreferenz", "Connection reference")),
      {
        name: "productCodes",
        label: L(
          "Produktcodes, durch Kommas getrennt",
          "Product codes, comma separated",
        ),
        value: selected?.productCodes?.join(", "),
        required: false,
      },
      bool(
        "tracking",
        L("Tracking verfügbar", "Tracking available"),
        selected?.capabilities?.tracking,
      ),
      bool(
        "pdfLabel",
        L("PDF-Etiketten verfügbar", "PDF labels available"),
        selected?.capabilities?.pdfLabel,
      ),
      bool(
        "insurance",
        L("Versicherungsnachweis verfügbar", "Insurance evidence available"),
        selected?.capabilities?.insurance,
      ),
    ],
    senders: addressKeys.map((key, index) => ({
      name: `address.${key}`,
      label: addressLabels[index]!,
      value: selected?.address?.[key],
    })),
    methods: [
      select(
        "type",
        L("Versandtyp", "Method type"),
        options(typeText),
        selected?.type ?? "standard",
      ),
      select(
        "senderProfileId",
        L("Absenderprofil", "Sender profile"),
        references(senders.data?.items, selected?.senderProfileId),
        selected?.senderProfileId,
      ),
      select(
        "productCode",
        L("Produktcode des Kontos", "Account product code"),
        [
          { value: "", label: L("Kein Produktcode", "No product code") },
          ...(selectedAccount?.productCodes ?? []).map((code) => ({
            value: code,
            label: code,
          })),
        ],
        selected?.accountId === methodAccount
          ? (selected?.productCode ?? "")
          : "",
        false,
      ),
      value("baseAmount", L("Grundpreis", "Base amount")),
      value("baseCurrency", L("Währung", "Currency")),
      value("taxClassId", L("Steuerklassenreferenz", "Tax class reference")),
      {
        ...value(
          "transitDays",
          L("Voraussichtliche Laufzeit (Tage)", "Estimated transit (days)"),
        ),
        type: "number",
        min: 0,
      },
      value(
        "insuranceText",
        L("Dokumentierter Versicherungsschutz", "Documented insurance cover"),
      ),
      bool(
        "trackingRequired",
        L("Tracking erforderlich", "Tracking required"),
        selected?.trackingRequired,
      ),
      bool(
        "mailEnabled",
        L("Versandmail vormerken", "Allow shipment email when available"),
        selected?.mailEnabled,
      ),
      select(
        "labelFormat",
        L("Etikettenformat", "Label format"),
        [
          { value: "", label: L("Kein Etikett", "No label") },
          { value: "pdf", label: "PDF" },
        ],
        selected?.labelFormat ?? "",
        false,
      ),
      select(
        "defaultPackagingId",
        L("Standardverpackung", "Default packaging"),
        references(packages.data?.items, selected?.defaultPackagingId),
        selected?.defaultPackagingId ?? "",
        false,
      ),
    ],
  };

  const methodAccountHelp = L(
    "Für Standard, Express und Spedition sind ein Versandkonto und ein Produktcode aus diesem Konto erforderlich. Für extern abgewickelten Versand kannst du ein Konto vom Typ „Manuell / extern“ verwenden.",
    "Standard, express and freight require a shipping account and one of its product codes. For shipments handled externally, you can use a Manual / external account.",
  );

  function payload(data: FormData) {
    const read = (key: string) => formText(data, key).trim();
    const optional = (key: string) => read(key) || null;
    const enabled = (key: string) => read(key) === "true";
    const details = {
      carriers: () => ({
        logoFileId: optional("logoFileId"),
        trackingUrlTemplate: optional("trackingUrlTemplate"),
      }),
      accounts: () => ({
        carrierId: read("carrierId"),
        environment: read("environment"),
        customerNumber: optional("customerNumber"),
        contractReference: optional("contractReference"),
        connectionId: optional("connectionId"),
        productCodes: read("productCodes")
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean),
        capabilities: {
          tracking: enabled("tracking"),
          pdfLabel: enabled("pdfLabel"),
          insurance: enabled("insurance"),
        },
      }),
      senders: () => ({
        address: Object.fromEntries(
          addressKeys.map((key) => [
            key,
            key === "country"
              ? read(`address.${key}`).toUpperCase()
              : read(`address.${key}`),
          ]),
        ),
      }),
      methods: () => ({
        type: read("type"),
        accountId: methodAccount || null,
        senderProfileId: read("senderProfileId"),
        productCode: optional("productCode"),
        baseAmount: optional("baseAmount")?.replace(",", ".") ?? null,
        baseCurrency: optional("baseCurrency")?.toUpperCase() ?? null,
        taxClassId: optional("taxClassId"),
        transitDays:
          optional("transitDays") === null ? null : Number(read("transitDays")),
        insuranceText: optional("insuranceText"),
        trackingRequired: enabled("trackingRequired"),
        mailEnabled: enabled("mailEnabled"),
        labelFormat: optional("labelFormat"),
        defaultPackagingId: optional("defaultPackagingId"),
      }),
    };
    return { name: read("name"), ...details[kind]() };
  }

  return (
    <details
      className="panel work-stack"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{L("Versandstammdaten", "Shipping settings")}</summary>
      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label={L("Stammdatenbereiche", "Settings sections")}
      >
        {(Object.keys(sectionText) as Kind[]).map((key) => (
          <Button
            key={key}
            type="button"
            aria-pressed={kind === key}
            onClick={() => {
              setKind(key);
              setEditing(null);
            }}
          >
            {L(sectionText[key][0], sectionText[key][1])}
          </Button>
        ))}
      </div>
      {open && rows.loading && <Loading />}
      {logoError && <Alert kind="error">{logoError}</Alert>}
      {rows.error && (
        <Alert kind="error">
          {L(
            "Stammdaten konnten nicht geladen werden.",
            "Could not load shipping settings.",
          )}
        </Alert>
      )}
      {rows.data?.items.length === 0 && (
        <p>{L("Keine Einträge vorhanden.", "No records yet.")}</p>
      )}
      <ul className="work-stack">
        {rows.data?.items.map((record) => (
          <li key={record.id}>
            <p>
              {record.code} · {record.name}
              {record.environment &&
                ` · ${L(environmentText[record.environment as keyof typeof environmentText][0], environmentText[record.environment as keyof typeof environmentText][1])}`}
              {record.type &&
                ` · ${L(typeText[record.type as keyof typeof typeText][0], typeText[record.type as keyof typeof typeText][1])}`}
              {!record.active && L(" · Inaktiv", " · Inactive")}
            </p>
            {record.address && (
              <p>
                {record.address.street} · {record.address.postalCode}{" "}
                {record.address.city} · {record.address.country}
              </p>
            )}
            {record.carrierId && (
              <p>
                {
                  carriers.data?.items.find(({ id }) => record.carrierId === id)
                    ?.name
                }
              </p>
            )}
            {manage && record.customerNumber && (
              <p>
                {L("Kundennummer", "Customer number")} {record.customerNumber}
              </p>
            )}
            {kind === "carriers" && record.logoFileId && (
              <img
                src={`/api${path}/carriers/${record.id}/logo`}
                loading="lazy"
                width={48}
                height={48}
                className="object-contain"
                alt={L(`Logo von ${record.name}`, `${record.name} logo`)}
              />
            )}
            {kind === "carriers" && manage && (
              <label>
                {L("Logo hochladen", "Upload logo")}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={logoBusy}
                  onChange={async (event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (!file) return;
                    setLogoError("");
                    setLogoBusy(true);
                    try {
                      await api(
                        `${path}/carriers/${record.id}/logo?version=${record.version}`,
                        {
                          method: "PUT",
                          body: file,
                          headers: {
                            "Content-Type": "application/octet-stream",
                            "x-file-type": file.type,
                            "x-file-name": encodeURIComponent(file.name),
                          },
                        },
                      );
                      rows.refresh();
                      setEditing(null);
                    } catch {
                      setLogoError(
                        L(
                          "Das Logo konnte nicht hochgeladen werden.",
                          "Could not upload the carrier logo.",
                        ),
                      );
                    } finally {
                      setLogoBusy(false);
                    }
                  }}
                />
              </label>
            )}
            {manage && (
              <Button
                type="button"
                onClick={() => {
                  setMethodAccount(record.accountId ?? "");
                  setEditing(record);
                }}
              >
                {L("Bearbeiten", "Edit")} {record.name}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {manage && (
        <Button
          type="button"
          onClick={() => {
            setMethodAccount("");
            setEditing("new");
          }}
        >
          {L("Eintrag anlegen", "Create record")}
        </Button>
      )}
      {manage && editing && kind === "methods" && (
        <div>
          <p id="shipping-method-account-help">{methodAccountHelp}</p>
          <label>
            {L("Versandkonto", "Shipping account")}
            <select
              className="input"
              aria-describedby="shipping-method-account-help"
              value={methodAccount}
              onChange={(event) => setMethodAccount(event.currentTarget.value)}
            >
              {references(accounts.data?.items, selected?.accountId).map(
                (option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ),
              )}
            </select>
          </label>
        </div>
      )}
      {manage && editing && (
        <ActionForm
          key={`${kind}:${selected?.id ?? "new"}`}
          title={L("Versandstammdaten bearbeiten", "Edit shipping settings")}
          submit={L("Stammdaten speichern", "Save shipping settings")}
          fields={[
            ...(selected ? [] : [{ name: "code", label: L("Code", "Code") }]),
            value("name", L("Name", "Name"), true),
            ...forms[kind],
            ...(selected
              ? [bool("active", L("Aktiv", "Active"), selected.active)]
              : []),
          ]}
          onSubmit={async (data) => {
            if (
              kind === "methods" &&
              formText(data, "type") !== "pickup" &&
              (!methodAccount || !formText(data, "productCode"))
            ) {
              throw new Error(methodAccountHelp);
            }
            try {
              if (selected) {
                await patch(`${path}/${kind}/${selected.id}`, {
                  ...payload(data),
                  version: selected.version,
                  active: formText(data, "active") === "true",
                });
              } else {
                await post(`${path}/${kind}`, {
                  ...payload(data),
                  code: formText(data, "code"),
                });
              }
              rows.refresh();
              setEditing(null);
            } catch (error) {
              if (error instanceof ApiError && error.status === 409) {
                throw new Error(
                  L(
                    "Konflikt mit vorhandenen Daten oder einer Versandregel. Prüfe den Eintrag.",
                    "A shipping rule or existing record conflicts with this change. Review the entry.",
                  ),
                );
              }
              throw error;
            }
          }}
        >
          <Button
            type="button"
            variant="outline"
            onClick={() => setEditing(null)}
          >
            {L("Schließen", "Close")}
          </Button>
        </ActionForm>
      )}
    </details>
  );
}
