"use client";

import { shippingCurrencyOptions, useShippingCurrencies } from "./shipping-currencies";
import { useState } from "react";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { patch, post, useResource } from "@/lib/api";
import {
  ActionForm,
  formText,
  type ActionField,
} from "@/platform/ui/action-form";

import type {
  ShippingRule,
  ShippingZone,
} from "../../../../../packages/schemas/src/logistics-tariffs";

type Localize = (de: string, en: string) => string;
type Ref = { id: string; code: string; name: string };
type Bounds<T> = { min?: T; max?: T };
type Condition = ShippingRule["conditions"];

const measureFields = [
  ["weightGrams", "Gewicht (g)", "Weight (g)"],
  ["lengthMm", "Länge (mm)", "Length (mm)"],
  ["widthMm", "Breite (mm)", "Width (mm)"],
  ["heightMm", "Höhe (mm)", "Height (mm)"],
  ["volumeMm3", "Volumen (mm³)", "Volume (mm³)"],
] as const;
const csv = (text: string) =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
const textField = (
  name: string,
  label: string,
  value?: string | number,
  required = false,
): ActionField => ({
  name,
  label,
  value: value === undefined ? "" : String(value),
  required,
});
const namedOptions = (items: Ref[]) =>
  items.map(({ id, code, name }) => ({
    value: id,
    label: `${code} · ${name}`,
  }));
const bools = (L: Localize) => [
  { value: "true", label: L("Ja", "Yes") },
  { value: "false", label: L("Nein", "No") },
];

export function readConditions(data: FormData): Condition {
  const value = (key: string) => formText(data, key).trim();
  const bounds = (key: string) => {
    const min = value(key + "Min");
    const max = value(key + "Max");
    return min || max
      ? { min: min || undefined, max: max || undefined }
      : undefined;
  };
  const measure = (key: string) => {
    const result = bounds(key);
    return (
      result && {
        min: result.min === undefined ? undefined : Number(result.min),
        max: result.max === undefined ? undefined : Number(result.max),
      }
    );
  };
  const countries = csv(value("countries").toUpperCase());
  const customerGroupIds = data.getAll("customerGroupIds").map(String);
  const shippingClassIds = data.getAll("shippingClassIds").map(String);
  const orderValue = bounds("orderValue");
  const quantity = measure("quantity");
  return {
    countries: countries.length ? countries : undefined,
    postal:
      value("postalValue") || value("postalCountry")
        ? {
            country: value("postalCountry").toUpperCase(),
            mode: value("postalMode") === "prefix" ? "prefix" : "exact",
            value: value("postalValue"),
          }
        : undefined,
    ...Object.fromEntries(measureFields.map(([key]) => [key, measure(key)])),
    dimensionalDivisor: value("dimensionalDivisor")
      ? Number(value("dimensionalDivisor"))
      : undefined,
    orderValue: orderValue
      ? {
          ...orderValue,
          basis: value("orderBasis") === "gross" ? "gross" : "net",
          currency: value("orderCurrency").toUpperCase(),
        }
      : undefined,
    quantity: quantity
      ? { ...quantity, unitCode: value("quantityUnit") }
      : undefined,
    customerGroupIds: customerGroupIds.length ? customerGroupIds : undefined,
    shippingClassIds: shippingClassIds.length ? shippingClassIds : undefined,
    hazardous: value("hazardous") ? value("hazardous") === "true" : undefined,
  };
}

export function ConditionFields({
  condition,
  currencies,
  groups,
  classes,
  groupsUnavailable,
  L,
}: {
  condition?: Condition;
  currencies?: string[];
  groups: Ref[];
  classes: Ref[];
  groupsUnavailable: boolean;
  L: Localize;
}) {
  const input = (name: string, label: string, value?: string | number) => (
    <label key={name}>
      {label}
      <input className="input" name={name} defaultValue={value} />
    </label>
  );
  const bounds = (
    name: string,
    label: string,
    range?: Bounds<string | number>,
  ) => [
    input(name + "Min", `${label} · ${L("Minimum", "Minimum")}`, range?.min),
    input(name + "Max", `${label} · ${L("Maximum", "Maximum")}`, range?.max),
  ];
  const pick = (
    name: string,
    label: string,
    selected: string[] = [],
    items: Ref[],
  ) => {
    const choices = [
      ...namedOptions(items),
      ...selected
        .filter((id) => !items.some((item) => item.id === id))
        .map((id) => ({ value: id, label: id })),
    ];
    return (
      <label>
        {label}
        <select
          className="input"
          name={name}
          defaultValue={selected}
          multiple
          size={Math.min(5, Math.max(2, choices.length))}
        >
          {choices.map(({ label: title, value }) => (
            <option key={value} value={value}>
              {title}
            </option>
          ))}
        </select>
      </label>
    );
  };
  return (
    <details
      className="work-stack"
      open={Boolean(condition && Object.keys(condition).length)}
    >
      <summary>
        {L("Optionale Regelbedingungen", "Optional rule conditions")}
      </summary>
      {input(
        "countries",
        L(
          "Ländercodes, durch Komma getrennt",
          "Country codes, comma separated",
        ),
        condition?.countries?.join(", "),
      )}
      {input(
        "postalCountry",
        L("Land der Postleitzahl", "Postal code country"),
        condition?.postal?.country,
      )}
      <label>
        {L("PLZ-Abgleich", "Postal code match")}
        <select
          className="input"
          name="postalMode"
          defaultValue={condition?.postal?.mode ?? "exact"}
        >
          <option value="exact">{L("Genau", "Exact")}</option>
          <option value="prefix">{L("Präfix", "Prefix")}</option>
        </select>
      </label>
      {input(
        "postalValue",
        L("Postleitzahl oder Präfix", "Postal code or prefix"),
        condition?.postal?.value,
      )}
      {measureFields.flatMap(([key, de, en]) =>
        bounds(key, L(de, en), condition?.[key]),
      )}
      {input(
        "dimensionalDivisor",
        L(
          "Divisor für Volumengewicht (cm³/kg)",
          "Dimensional weight divisor (cm³/kg)",
        ),
        condition?.dimensionalDivisor,
      )}
      {bounds(
        "orderValue",
        L("Bestellwert", "Order value"),
        condition?.orderValue,
      )}
      <label>
        {L("Wertbasis", "Value basis")}
        <select
          className="input"
          name="orderBasis"
          defaultValue={condition?.orderValue?.basis ?? "net"}
        >
          <option value="net">{L("Netto", "Net")}</option>
          <option value="gross">{L("Brutto", "Gross")}</option>
        </select>
      </label>
      <label>
        {L("Währung des Bestellwerts", "Order value currency")}
        <select className="input" name="orderCurrency" defaultValue={condition?.orderValue?.currency ?? ""}>
          {shippingCurrencyOptions(currencies, condition?.orderValue?.currency, L)
            .map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {bounds(
        "quantity",
        L("Physische Menge", "Physical quantity"),
        condition?.quantity,
      )}
      {input(
        "quantityUnit",
        L("Mengeneinheit", "Quantity unit"),
        condition?.quantity?.unitCode,
      )}
      {pick(
        "customerGroupIds",
        L("Kundengruppen", "Customer groups"),
        condition?.customerGroupIds,
        groups,
      )}
      {groupsUnavailable && (
        <p>
          {L(
            "Kundengruppen konnten mit diesen Rechten nicht geladen werden.",
            "Customer groups are unavailable to this role.",
          )}
        </p>
      )}
      {pick(
        "shippingClassIds",
        L("Versandklassen", "Shipping classes"),
        condition?.shippingClassIds,
        classes,
      )}
      <label>
        {L("Gefahrgutbedingung", "Dangerous goods condition")}
        <select
          className="input"
          name="hazardous"
          defaultValue={condition?.hazardous?.toString() ?? ""}
        >
          <option value="">{L("Beliebig", "Any")}</option>
          {bools(L).map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </details>
  );
}

export function TariffSettings({
  base,
  owner,
  L,
  initiallyOpen = false,
  initialTab = "zones",
}: {
  base: string;
  owner: boolean;
  initiallyOpen?: boolean;
  initialTab?: "zones" | "rules";
  L: Localize;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [tab, setTab] = useState<"zones" | "rules">(initialTab);
  const [editing, setEditing] = useState<
    ShippingZone | ShippingRule | "new" | null
  >(null);
  const path = base + "/tariffs";
  const currencies = useShippingCurrencies(open && owner ? base : null);
  const zones = useResource<{ items: ShippingZone[] }>(
    open ? path + "/zones" : null,
  );
  const rules = useResource<{ items: ShippingRule[] }>(
    open ? path + "/rules" : null,
  );
  const channels = useResource<{ items: { id: string; name: string }[] }>(
    open && owner && tab === "rules" ? path + "/rules/channels" : null,
  );
  const channelOptions = channels.data?.items ?? [];
  const methods = useResource<{ items: Ref[] }>(
    open ? base + "/master/methods" : null,
  );
  const groups = useResource<{ items: Ref[] }>(
    open && owner
      ? base.replace(
          /\/finance\/shipping$/,
          "/sales/customer-groups?pageSize=100",
        )
      : null,
  );
  const classes = useResource<{ items: Ref[] }>(
    open && owner ? base + "/classes" : null,
  );
  if (!owner) return null;
  const zone =
    editing && editing !== "new" && "countries" in editing
      ? editing
      : undefined;
  const rule =
    editing && editing !== "new" && "conditions" in editing
      ? editing
      : undefined;
  const isZone = tab === "zones";
  const active = isZone ? zone?.active : rule?.enabled;
  const fields: ActionField[] = [
    ...(editing === "new"
      ? [textField("code", L("Code", "Code"), undefined, true)]
      : []),
    textField("name", L("Name", "Name"), (zone || rule)?.name, true),
    {
      name: "active",
      label: L("Aktiv", "Active"),
      options: bools(L),
      value: String(active ?? true),
    },
    ...(isZone
      ? [
          textField(
            "countries",
            L(
              "Ländercodes, durch Komma getrennt",
              "Country codes, comma separated",
            ),
            zone?.countries.join(", "),
            true,
          ),
        ]
      : [
          {
            name: "methodId",
            label: L("Versandart", "Shipping method"),
            value: rule?.methodId,
            options: namedOptions(methods.data?.items ?? []),
          },
          ...(channelOptions.length || rule?.channelId ? [{
            name: "channelId",
            label: L("Verkaufskanal", "Sales channel"),
            required: false,
            value: rule?.channelId ?? "",
            options: [
              { value: "", label: L("Projektweiter Standard", "Project default") },
              ...channelOptions.map(({ id, name }) => ({ value: id, label: name })),
              ...(rule?.channelId && !channelOptions.some(({ id }) => id === rule.channelId)
                ? [{ value: rule.channelId, label: L("Kanal nicht verfügbar", "Channel unavailable") }]
                : []),
            ],
          }] : []),
          {
            name: "zoneId",
            label: L("Versandzone", "Shipping zone"),
            required: false,
            value: rule?.zoneId ?? "",
            options: [
              { value: "", label: L("Alle Zonen", "All zones") },
              ...namedOptions(zones.data?.items ?? []),
            ],
          },
          {
            ...textField(
              "priority",
              L("Priorität", "Priority"),
              rule?.priority ?? 0,
              true,
            ),
            type: "number",
          },
          textField(
            "validFrom",
            L("Gültig ab (ISO-Zeit)", "Valid from (ISO time)"),
            rule?.validFrom ?? new Date().toISOString(),
            true,
          ),
          textField(
            "validUntil",
            L("Gültig bis (ISO-Zeit)", "Valid until (ISO time)"),
            rule?.validUntil ?? undefined,
          ),
          {
            name: "eligibility",
            label: L("Zulässigkeit", "Eligibility"),
            value: rule?.effect.eligibility ?? "allow",
            options: [
              { value: "allow", label: L("Erlauben", "Allow") },
              { value: "exclude", label: L("Ausschließen", "Exclude") },
            ],
          },
          {
            name: "priceKind",
            label: L("Tarif", "Rate"),
            value: rule?.effect.price.kind ?? "base",
            options: [
              { value: "base", label: L("Grundpreis", "Base price") },
              { value: "fixed", label: L("Festpreis", "Fixed price") },
              { value: "free", label: L("Versandkostenfrei", "Free shipping") },
            ],
          },
          textField(
            "priceAmount",
            L("Festpreis", "Fixed price amount"),
            rule?.effect.price.kind === "fixed"
              ? rule.effect.price.amount
              : undefined,
          ),
          {
            name: "priceCurrency",
            label: L("Tarifwährung", "Rate currency"),
            value: rule?.effect.price.kind === "fixed" ? rule.effect.price.currency : "",
            options: shippingCurrencyOptions(currencies.data?.currencies,
              rule?.effect.price.kind === "fixed" ? rule.effect.price.currency : null, L),
            required: false,
          },
        ]),
  ];
  return (
    <details
      className="panel work-stack"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {L("Versandzonen und Tarifregeln", "Shipping zones and tariff rules")}
      </summary>
      {open && (
        <>
          <div className="work-actions">
            <Button
              aria-pressed={isZone}
              onClick={() => {
                setTab("zones");
                setEditing(null);
              }}
            >
              {L("Versandzonen", "Shipping zones")}
            </Button>
            <Button
              aria-pressed={!isZone}
              onClick={() => {
                setTab("rules");
                setEditing(null);
              }}
            >
              {L("Tarifregeln", "Tariff rules")}
            </Button>
            <Button onClick={() => setEditing("new")}>
              {isZone
                ? L("Zone erstellen", "Create zone")
                : L("Regel erstellen", "Create rule")}
            </Button>
          </div>
          {(zones.loading || rules.loading || methods.loading || channels.loading) && <Loading />}
          {(zones.error || rules.error || methods.error || channels.error) && (
            <Alert kind="error">
              {L(
                "Versandeinstellungen konnten nicht geladen werden.",
                "Could not load tariff settings.",
              )}
            </Alert>
          )}
          <ul>
            {(isZone ? zones.data?.items : rules.data?.items)?.map((item) => (
              <li key={item.id}>
                <Button onClick={() => setEditing(item)}>
                  {item.code} · {item.name} · v{item.version}
                  {"channelId" in item && item.channelId &&
                    ` · ${channelOptions.find(({ id }) => id === item.channelId)?.name ??
                      L("Kanal nicht verfügbar", "Channel unavailable")}`}
                </Button>
              </li>
            ))}
          </ul>
          {editing && (
            <ActionForm
              key={
                editing === "new"
                  ? `new-${tab}`
                  : `${editing.id}:${editing.version}`
              }
              title={
                isZone
                  ? L("Versandzone bearbeiten", "Edit shipping zone")
                  : L("Tarifregel bearbeiten", "Edit tariff rule")
              }
              fields={fields}
              submit={
                isZone
                  ? L("Zone speichern", "Save zone")
                  : L("Regel speichern", "Save rule")
              }
              onSubmit={async (data) => {
                const read = (key: string) => formText(data, key).trim();
                const priceKind = read("priceKind");
                const payload = {
                  ...(editing === "new"
                    ? { code: read("code") }
                    : { version: editing.version }),
                  name: read("name"),
                  ...(isZone
                    ? {
                        active: read("active") === "true",
                        countries: csv(read("countries").toUpperCase()),
                      }
                    : {
                        enabled: read("active") === "true",
                        methodId: read("methodId"),
                        zoneId: read("zoneId") || null,
                        ...(data.has("channelId") && { channelId: read("channelId") || null }),
                        priority: Number(read("priority")),
                        validFrom: read("validFrom"),
                        validUntil: read("validUntil") || null,
                        conditions: readConditions(data),
                        effect: {
                          eligibility: read("eligibility"),
                          price:
                            priceKind === "fixed"
                              ? {
                                  kind: "fixed",
                                  amount: read("priceAmount"),
                                  currency: read("priceCurrency").toUpperCase(),
                                }
                              : { kind: priceKind },
                        },
                      }),
                };
                if (editing === "new") await post(path + "/" + tab, payload);
                else await patch(path + "/" + tab + "/" + editing.id, payload);
                setEditing(null);
                (isZone ? zones : rules).refresh();
              }}
            >
              {!isZone && (
                <ConditionFields
                  condition={rule?.conditions}
                  currencies={currencies.data?.currencies ?? []}
                  groups={groups.data?.items ?? []}
                  classes={classes.data?.items ?? []}
                  groupsUnavailable={Boolean(groups.error)}
                  L={L}
                />
              )}
            </ActionForm>
          )}
        </>
      )}
    </details>
  );
}
