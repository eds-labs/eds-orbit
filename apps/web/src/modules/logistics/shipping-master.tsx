"use client";

import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import { EmbeddedErpStudioTable } from "@/platform/studio/embedded-erp-table";
import { shippingSettingsTables } from "../../../../../packages/studio/src/table-references";
import {
  Alert,
  Button,
  Input,
  Loading,
  Select,
} from "@/components/ui/primitives";
import { api, ApiError, patch, post, useResource } from "@/lib/api";
import {
  ActionForm,
  formText,
  type ActionField,
} from "@/platform/ui/action-form";
import { shippingCurrencyOptions, useShippingCurrencies } from "./shipping-currencies";
import type { Packaging } from "../../../../../packages/schemas/src/logistics-packaging";

import type { shippingAccountConnectionOptions } from "../../../../../packages/schemas/src/logistics-shipping-master";
import type { z } from "zod";

type ConnectionOptions = z.infer<typeof shippingAccountConnectionOptions>;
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
  carrierId?: string | null;
  customerNumber?: string | null;
  contractReference?: string | null;
  connectionId?: string | null;
  environment?: keyof typeof environmentText;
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
  dispatchMode?: keyof typeof dispatchText | null;
  warehouseId?: string | null;
  customerInformation?: string | null;
  accountId?: string | null;
  senderProfileId?: string;
  productCode?: string | null;
  baseAmount?: string | null;
  baseCurrency?: string | null;
  taxClassId?: string | null;
  transitDays?: number | null;
  insuranceText?: string | null;
  trackingRequired?: boolean;
  weightRequired?: boolean;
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
const dispatchText = {
  manual: ["Manuell / eigene Auslieferung", "Manual / own delivery"],
  external: ["Extern abgewickelt", "Handled externally"],
  api: ["Carrier-API", "Carrier API"],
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
  const { project, locale } = useWorkspace();
  const studio = useShell().features?.studioTables === true;
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(initiallyOpen);
  const [kind, setKind] = useState<Kind>(initialKind);
  const [editing, setEditing] = useState<MasterRecord | "new" | null>(null);
  const [methodAccount, setMethodAccount] = useState("");
  const [methodType, setMethodType] = useState("standard");
  const [dispatch, setDispatch] = useState<keyof typeof dispatchText>("manual");
  const [accountCarrier, setAccountCarrier] = useState("");
  const [accountEnvironment, setAccountEnvironment] =
    useState<keyof typeof environmentText>("manual");
  const [accountConnection, setAccountConnection] = useState("");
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
  const warehouses = useResource<{ warehouses: BaseRecord[] }>(
    open && kind === "methods" && owner
      ? base.replace(/\/finance\/shipping$/u, "/inventory/warehouses")
      : null,
  );
  const currencies = useShippingCurrencies(open && kind === "methods" && owner ? base : null);
  const lists = { carriers, accounts, senders, methods };
  const rows = lists[kind];
  const manage = owner && rows.data?.canManage === true;
  const selected = editing && editing !== "new" ? editing : undefined;
  const connectionPath =
    open &&
    kind === "accounts" &&
    editing &&
    manage &&
    accountCarrier &&
    accountEnvironment !== "manual"
      ? `${path}/accounts/connection-options?${new URLSearchParams({
          carrierId: accountCarrier,
          environment: accountEnvironment,
        })}`
      : null;
  const connections = useResource<ConnectionOptions>(connectionPath);
  const connectionItems =
    connections.path === connectionPath ? (connections.data?.items ?? []) : [];
  const connectionError =
    connectionPath && connections.errorPath === connectionPath;
  const unavailableConnection =
    accountConnection &&
    !connectionItems.some(({ id }) => id === accountConnection);

  function editRecord(record?: MasterRecord) {
    setMethodAccount(record?.accountId ?? "");
    setMethodType(record?.type ?? "standard");
    const account = accounts.data?.items.find(
      ({ id }) => id === record?.accountId,
    );
    setDispatch(
      record?.dispatchMode && record.type !== "pickup"
        ? record.dispatchMode
        : account?.environment && account.environment !== "manual"
          ? "api"
          : account
            ? "external"
            : "manual",
    );
    setAccountCarrier(record?.carrierId ?? "");
    setAccountEnvironment(record?.environment ?? "manual");
    setAccountConnection(record?.connectionId ?? "");
    setEditing(record ?? "new");
  }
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
      ...(selected?.logoFileId
        ? [
            {
              name: "removeLogo",
              label: L("Logo entfernen", "Remove logo"),
              type: "checkbox",
              required: false,
            },
          ]
        : []),
      value(
        "trackingUrlTemplate",
        L(
          "Tracking-URL-Vorlage mit {trackingNumber}",
          "Tracking URL template with {trackingNumber}",
        ),
      ),
    ],
    accounts: [
      {
        ...select(
          "carrierId",
          L("Versanddienstleister", "Shipping carrier"),
          references(carriers.data?.items, selected?.carrierId),
          accountCarrier,
        ),
        onValueChange: (carrierId) => {
          setAccountCarrier(carrierId);
          setAccountConnection("");
        },
      },
      {
        ...select(
          "environment",
          L("Umgebung", "Environment"),
          options(environmentText),
          accountEnvironment,
        ),
        onValueChange: (environment) => {
          setAccountEnvironment(environment as keyof typeof environmentText);
          setAccountConnection("");
        },
      },
      value("customerNumber", L("Kundennummer", "Customer number")),
      value("contractReference", L("Vertragsreferenz", "Contract reference")),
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
        "warehouseId",
        L("Versandlager", "Dispatch warehouse"),
        references(warehouses.data?.warehouses, selected?.warehouseId),
        selected?.warehouseId ?? "",
        false,
      ),
      value(
        "customerInformation",
        L("Versandhinweis für Kunden", "Customer shipping information"),
      ),
      select(
        "senderProfileId",
        L("Absenderprofil", "Sender profile"),
        references(senders.data?.items, selected?.senderProfileId),
        selected?.senderProfileId,
      ),
      ...(methodType !== "pickup" && selectedAccount?.productCodes?.length
        ? [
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
          ]
        : []),
      value("baseAmount", L("Grundpreis", "Base amount")),
      select("baseCurrency", L("Währung", "Currency"), shippingCurrencyOptions(currencies.data?.currencies, selected?.baseCurrency, L), selected?.baseCurrency ?? "", false),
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
        "weightRequired",
        L("Versandgewicht erforderlich", "Shipping weight required"),
        selected?.weightRequired ?? true,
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
    "Wähle für eine Carrier-API ein technisches Konto und das zugehörige Produkt.",
    "For carrier API shipping, choose a technical account and its product.",
  );

  function payload(data: FormData) {
    const read = (key: string) => formText(data, key).trim();
    const optional = (key: string) => read(key) || null;
    const enabled = (key: string) => read(key) === "true";
    const details = {
      carriers: () => ({
        logoFileId: data.has("removeLogo")
          ? null
          : (selected?.logoFileId ?? null),
        trackingUrlTemplate: optional("trackingUrlTemplate"),
      }),
      accounts: () => ({
        carrierId: read("carrierId"),
        environment: read("environment"),
        customerNumber: optional("customerNumber"),
        contractReference: optional("contractReference"),
        connectionId:
          accountEnvironment === "manual" ? null : accountConnection || null,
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
        type: methodType,
        dispatchMode: methodType === "pickup" ? "pickup" : dispatch,
        accountId: methodType === "pickup" ? null : methodAccount || null,
        carrierId:
          methodType === "pickup" || methodAccount
            ? null
            : optional("carrierId"),
        warehouseId: optional("warehouseId"),
        customerInformation: optional("customerInformation"),
        senderProfileId: read("senderProfileId"),
        productCode: methodType === "pickup" ? null : optional("productCode"),
        baseAmount: optional("baseAmount")?.replace(",", ".") ?? null,
        baseCurrency: optional("baseCurrency")?.toUpperCase() ?? null,
        taxClassId: optional("taxClassId"),
        transitDays:
          optional("transitDays") === null ? null : Number(read("transitDays")),
        insuranceText:
          methodType === "pickup" ? null : optional("insuranceText"),
        trackingRequired:
          methodType !== "pickup" && enabled("trackingRequired"),
        weightRequired: methodType === "pickup" || enabled("weightRequired"),
        mailEnabled: enabled("mailEnabled"),
        labelFormat: methodType === "pickup" ? null : optional("labelFormat"),
        defaultPackagingId: optional("defaultPackagingId"),
      }),
    };
    return { name: read("name"), ...details[kind]() };
  }

  const visible = rows.data?.items.filter(({ code, name }) =>
    `${code} ${name}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) ?? [];
  const recordActions = (record: MasterRecord) => <>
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
              <Button type="button" onClick={() => editRecord(record)}>
                {L("Bearbeiten", "Edit")} {record.name}
              </Button>
            )}
  </>;
  const fallback = (
      <ul className="work-stack">
        {visible.map((record) => (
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
            {recordActions(record)}
          </li>
        ))}
      </ul>
  );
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
              setSearch("");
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
      <label>{L("Stammdaten suchen", "Find shipping records")}
        <Input type="search" value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
      </label>
      {studio ? (
        <EmbeddedErpStudioTable projectId={project.id} table={shippingSettingsTables[kind]} locale={locale}
          returnTo={`/p/${project.id}/logistics?view=${kind}`}
          rows={visible} rowId={({ id }) => id}
          value={(record, key) => {
            if (key === "code" || key === "name") return record[key];
            const labels = record.environment
              ? environmentText[record.environment as keyof typeof environmentText]
              : record.type ? typeText[record.type as keyof typeof typeText] : undefined;
            if (labels) return L(labels[0], labels[1]);
            return record.address?.city ?? null;
          }}
          actions={recordActions}
          fallback={fallback}
        />
      ) : fallback}
      {manage && (
        <Button type="button" onClick={() => editRecord()}>
          {L("Eintrag anlegen", "Create record")}
        </Button>
      )}
      {manage && editing && kind === "methods" && (
        <div className="work-stack">
          <label>
            {L("Versandtyp", "Method type")}
            <Select
              value={methodType}
              onChange={(event) => setMethodType(event.currentTarget.value)}
            >
              {options(typeText)?.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
          {methodType !== "pickup" && (
            <>
              <label>
                {L("Abwicklung", "Fulfilment")}
                <Select
                  value={dispatch}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (
                      value === "manual" ||
                      value === "external" ||
                      value === "api"
                    ) {
                      setDispatch(value);
                      setMethodAccount("");
                    }
                  }}
                >
                  {options(dispatchText)?.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                {L("Versandkonto", "Shipping account")}
                <Select
                  value={methodAccount}
                  onChange={(event) =>
                    setMethodAccount(event.currentTarget.value)
                  }
                >
                  {references(
                    accounts.data?.items.filter(({ environment }) =>
                      dispatch === "api"
                        ? environment !== "manual"
                        : environment === "manual",
                    ),
                    selected?.accountId,
                  ).map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </label>
            </>
          )}
        </div>
      )}
      {manage && editing && (
        <ActionForm
          key={`${kind}:${selected?.id ?? "new"}`}
          title={
            kind === "accounts"
              ? L("Versandkonto bearbeiten", "Edit shipping account")
              : kind === "carriers"
                ? L("Versanddienstleister bearbeiten", "Edit shipping carrier")
                : L("Versandstammdaten bearbeiten", "Edit shipping settings")
          }
          submit={L("Stammdaten speichern", "Save shipping settings")}
          fields={[
            ...(selected ? [] : [{ name: "code", label: L("Code", "Code") }]),
            value("name", L("Name", "Name"), true),
            ...(kind === "methods" && methodType !== "pickup" && !methodAccount
              ? [
                  select(
                    "carrierId",
                    L("Versanddienstleister", "Shipping carrier"),
                    references(carriers.data?.items, selected?.carrierId),
                    selected?.carrierId ?? "",
                    false,
                  ),
                ]
              : []),
            ...forms[kind],
            ...(selected
              ? [bool("active", L("Aktiv", "Active"), selected.active)]
              : []),
          ]}
          onSubmit={async (data) => {
            if (
              kind === "methods" &&
              methodType !== "pickup" &&
              dispatch === "api" &&
              !methodAccount
            ) {
              throw new Error(methodAccountHelp);
            }
            if (
              kind === "accounts" &&
              accountEnvironment !== "manual" &&
              !formText(data, "productCodes").trim()
            ) {
              throw new Error(
                L(
                  "Gib mindestens einen Produktcode ein.",
                  "Enter at least one product code.",
                ),
              );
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
              if (
                error instanceof ApiError &&
                error.code === "SHIPPING_ACCOUNT_PRODUCT_IN_USE"
              ) {
                throw new Error(
                  L(
                    "Eine aktive Versandart verwendet einen entfernten Produktcode.",
                    "An active shipping method uses a product code you removed.",
                  ),
                );
              }
              if (error instanceof ApiError && error.code === "SHIPPING_WEIGHT_OPTIONAL_UNSUPPORTED") {
                throw new Error(L(
                  "Optionales Gewicht ist bei manuellem PDF-Versand ohne Standardverpackung und ohne hinterlegten Versicherungsschutz verfügbar.",
                  "Optional weight is available for manual PDF shipping without default packaging or configured insurance.",
                ));
              }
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
          {kind === "accounts" && (
            <details
              className="work-stack"
              open={
                accountEnvironment !== "manual" ||
                Boolean(selected?.productCodes?.length)
              }
            >
              <summary>
                {L("Technische Konfiguration", "Technical configuration")}
              </summary>
              {accountEnvironment !== "manual" && (
                <>
                  <label>
                    {L("Versandverbindung", "Shipping connection")}
                    <Select
                      value={accountConnection}
                      onChange={(event) =>
                        setAccountConnection(event.currentTarget.value)
                      }
                      aria-describedby="shipping-account-connection-help"
                    >
                      <option value="">
                        {L("Keine Verbindung", "No connection")}
                      </option>
                      {unavailableConnection && (
                        <option value={accountConnection} disabled>
                          {L(
                            "Gespeicherte Verbindung nicht verfügbar",
                            "Saved connection unavailable",
                          )}
                        </option>
                      )}
                      {connectionItems.map(({ id, label }) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <p id="shipping-account-connection-help" role="status">
                    {!accountCarrier
                      ? L(
                          "Wähle zuerst einen Versanddienstleister.",
                          "Choose a shipping carrier first.",
                        )
                      : connectionError
                        ? L(
                            "Verbindungen konnten nicht geladen werden.",
                            "Could not load connections.",
                          )
                        : connections.path !== connectionPath ||
                            connections.loading
                          ? L(
                              "Verbindungen werden geladen …",
                              "Loading connections …",
                            )
                          : connectionItems.length === 0
                            ? L(
                                "Für diesen Dienstleister und diese Umgebung ist keine Projektverbindung verfügbar.",
                                "No project connection is available for this carrier and environment.",
                              )
                            : L(
                                "Es werden freigegebene Verbindungen für die gewählte Umgebung angezeigt.",
                                "Shows authorized connections for the selected environment.",
                              )}
                  </p>
                </>
              )}
              <label>
                {L(
                  "Produktcodes, durch Kommas getrennt",
                  "Product codes, comma separated",
                )}
                <Input
                  name="productCodes"
                  defaultValue={selected?.productCodes?.join(", ")}
                />
              </label>
            </details>
          )}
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
