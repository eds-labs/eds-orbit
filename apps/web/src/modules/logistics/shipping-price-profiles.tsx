"use client";

import { useState } from "react";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, patch, post, put, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import {
  ActionForm,
  formText,
  type ActionField,
} from "@/platform/ui/action-form";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import { shippingProfileStudioView } from "../../../../../packages/studio/src/logistics-settings";
import { walkStudioNodes } from "../../../../../packages/studio/src/layout";
import { EmbeddedErpStudioTable } from "@/platform/studio/embedded-erp-table";
import { shippingSettingsTables } from "../../../../../packages/studio/src/table-references";
import type { z } from "zod";
import type {
  ProfileRule,
  shippingProfileAssignment,
  shippingProfileRevision,
  shippingProfileView,
} from "../../../../../packages/schemas/src/logistics-shipping-profiles";
import { ConditionFields, readConditions } from "./tariff-settings";
import { shippingCurrencyOptions } from "./shipping-currencies";

type Profile = z.infer<typeof shippingProfileView>;
type Revision = z.infer<typeof shippingProfileRevision>;
type Assignment = z.infer<typeof shippingProfileAssignment>;
type Ref = { id: string; code: string; name: string };
type Localize = (de: string, en: string) => string;

const noSelection = (L: Localize) => ({
  value: "",
  label: L("Keine Auswahl", "No selection"),
});
const choices = (rows: readonly { id: string; name: string }[]) =>
  rows.map(({ id, name }) => ({ value: id, label: name }));

function showError(error: unknown, L: Localize): never {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "SHIPPING_PROFILE_VERSION_CONFLICT":
        throw new Error(
          L(
            "Das Profil hat sich geändert. Lade es erneut.",
            "The profile changed. Reload it.",
          ),
        );
      case "SHIPPING_PROFILE_RULE_CONFLICT":
        throw new Error(
          L(
            "Prüfe Regeln mit widersprüchlichen Bedingungen oder derselben Priorität.",
            "Check rules with conflicting conditions or the same priority.",
          ),
        );
      case "SHIPPING_PROFILE_PERIOD_INVALID":
        throw new Error(
          L("Prüfe den Gültigkeitszeitraum.", "Check the validity period."),
        );
    }
  }
  throw new Error(
    L(
      "Die Einstellungen konnten nicht gespeichert werden. Prüfe die Eingaben.",
      "Could not save the settings. Check the entries.",
    ),
  );
}

function RuleEditor({
  rule,
  currencies,
  zones,
  groups,
  classes,
  customers,
  L,
  save,
  close,
}: {
  rule?: ProfileRule;
  currencies: string[];
  zones: Ref[];
  groups: Ref[];
  classes: Ref[];
  customers: Ref[];
  L: Localize;
  save: (rule: ProfileRule) => Promise<void>;
  close: () => void;
}) {
  const effects = [
    { value: "base", label: L("Grundpreis", "Base charge") },
    { value: "free", label: L("Kostenlos", "Free shipping") },
    { value: "per_article", label: L("Je Artikel", "Per item") },
    { value: "per_unit", label: L("Je Einheit", "Per unit") },
    { value: "per_package", label: L("Je Paket", "Per parcel") },
    {
      value: "free_threshold",
      label: L("Versandkostenfreigrenze", "Free shipping threshold"),
    },
    { value: "surcharge", label: L("Zuschlag", "Surcharge") },
    { value: "discount", label: L("Fester Rabatt", "Fixed discount") },
    {
      value: "discount_percent",
      label: L("Prozentualer Rabatt", "Percentage discount"),
    },
    { value: "exclude", label: L("Versand ausschließen", "Exclude shipping") },
  ];
  const [kind, setKind] = useState<ProfileRule["effect"]["kind"]>(
    rule?.effect.kind ?? "base",
  );
  const grouped =
    kind === "surcharge" || kind === "discount" || kind === "discount_percent";
  const fixed = ![
    "free",
    "free_threshold",
    "discount_percent",
    "exclude",
  ].includes(kind);
  const fields: ActionField[] = [
    { name: "code", label: L("Kennung", "Code"), value: rule?.code },
    { name: "name", label: L("Name", "Name"), value: rule?.name },
    {
      name: "zone",
      label: L("Versandzone", "Shipping zone"),
      required: false,
      value: rule?.zoneId ?? "",
      options: [
        { value: "", label: L("Alle Zonen", "All zones") },
        ...choices(zones),
      ],
    },
    {
      name: "priority",
      label: L("Priorität", "Priority"),
      type: "number",
      value: String(rule?.priority ?? 0),
    },
    {
      name: "enabled",
      label: L("Status", "Status"),
      value: String(rule?.enabled ?? true),
      options: [
        { value: "true", label: L("Aktiv", "Active") },
        { value: "false", label: L("Inaktiv", "Inactive") },
      ],
    },
    {
      name: "kind",
      label: L("Wirkung", "Effect"),
      value: kind,
      options: effects,
      onValueChange: (value) => setKind(value as ProfileRule["effect"]["kind"]),
    },
    ...(fixed
      ? [
          {
            name: "amount",
            label: L("Betrag", "Amount"),
            value: rule && "amount" in rule.effect ? rule.effect.amount : "",
          },
        ]
      : []),
    ...(kind !== "exclude"
      ? [
          {
            name: "currency",
            label: L("Währung", "Currency"),
            value:
              rule && "currency" in rule.effect ? rule.effect.currency : "",
            options: shippingCurrencyOptions(currencies, undefined, L),
          },
        ]
      : []),
    ...(grouped
      ? [
          {
            name: "group",
            label: L("Wirkungsgruppe", "Effect group"),
            required: false,
            value: rule && "group" in rule.effect ? rule.effect.group : "",
          },
        ]
      : []),
    ...(kind === "per_unit"
      ? [
          {
            name: "unit",
            label: L("Mengeneinheit", "Unit"),
            value: rule?.effect.kind === "per_unit" ? rule.effect.unitCode : "",
          },
        ]
      : []),
    ...(kind === "discount_percent"
      ? [
          {
            name: "percent",
            label: L("Rabatt (%)", "Discount (%)"),
            value:
              rule?.effect.kind === "discount_percent"
                ? String(rule.effect.basisPoints / 100)
                : "",
          },
        ]
      : []),
    {
      name: "customer",
      label: L("Kunde", "Customer"),
      required: false,
      value: rule?.conditions.customerId ?? "",
      options: [noSelection(L), ...choices(customers)],
    },
    {
      name: "packageMin",
      label: L("Mindestanzahl Pakete", "Minimum parcels"),
      type: "number",
      min: 1,
      required: false,
      value: rule?.conditions.packageCount?.min?.toString(),
    },
    {
      name: "packageMax",
      label: L("Höchstens so viele Pakete", "Maximum parcels"),
      type: "number",
      min: 1,
      required: false,
      value: rule?.conditions.packageCount?.max?.toString(),
    },
  ];
  return (
    <ActionForm
      title={
        rule
          ? L("Regel bearbeiten", "Edit rule")
          : L("Regel anlegen", "Create rule")
      }
      fields={fields}
      submit={L("Regel speichern", "Save rule")}
      onSubmit={async (form) => {
        const field = (name: string) => formText(form, name).trim();
        const currency = field("currency");
        const amount = field("amount").replace(",", ".");
        const group = field("group").toUpperCase() || undefined;
        const percent = field("percent").replace(",", ".");
        if (
          kind === "discount_percent" &&
          !/^\d{1,3}(?:\.\d{1,2})?$/u.test(percent)
        )
          throw new Error(
            L(
              "Gib einen Prozentsatz mit bis zu zwei Nachkommastellen ein.",
              "Enter a percentage with up to two decimals.",
            ),
          );
        let effect: ProfileRule["effect"];
        switch (kind) {
          case "exclude":
            effect = { kind };
            break;
          case "free":
          case "free_threshold":
            effect = { kind, currency };
            break;
          case "per_unit":
            effect = { kind, unitCode: field("unit"), amount, currency };
            break;
          case "discount_percent":
            effect = {
              kind,
              currency,
              group,
              basisPoints: Math.round(Number(percent) * 100),
            };
            break;
          case "discount":
          case "surcharge":
            effect = { kind, currency, group, amount };
            break;
          default:
            effect = { kind, currency, amount };
        }
        const min = field("packageMin"),
          max = field("packageMax");
        await save({
          code: field("code").toUpperCase(),
          name: field("name"),
          zoneId: field("zone") || null,
          priority: Number(field("priority")),
          enabled: field("enabled") === "true",
          conditions: {
            ...rule?.conditions,
            ...readConditions(form),
            customerId: field("customer") || undefined,
            packageCount:
              min || max
                ? {
                    min: min ? Number(min) : undefined,
                    max: max ? Number(max) : undefined,
                  }
                : undefined,
          },
          effect,
        });
      }}
    >
      <ConditionFields
        condition={rule?.conditions}
        currencies={currencies}
        groups={groups}
        classes={classes}
        groupsUnavailable={false}
        L={L}
      />
      <Button type="button" variant="outline" onClick={close}>
        {L("Schließen", "Close")}
      </Button>
    </ActionForm>
  );
}

export function ShippingPriceProfiles({
  base,
  L,
}: {
  base: string;
  L: Localize;
}) {
  const { project, locale } = useWorkspace();
  const studio = useShell().features?.studioTables === true;
  const returnTo = `/p/${project.id}/logistics?view=prices`;
  const studioForm = useErpStudioLayout(
    project.id,
    studio,
    shippingProfileStudioView,
    locale,
    () => shippingProfileStudioView.standardLayout,
  );

  const path = base + "/tariffs";
  const profiles = useResource<{
    items: Profile[];
    bindings: Assignment[];
    currencies: string[];
  }>(path + "/profiles");
  const [selected, setSelected] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [assignmentError, setAssignmentError] = useState("");
  const [editingRule, setEditingRule] = useState<ProfileRule | "new">();
  const detail = useResource<{ item: Profile; revisions: Revision[] }>(
    selected ? `${path}/profiles/${selected}` : null,
  );
  const zones = useResource<{ items: Ref[] }>(
    selected ? path + "/zones" : null,
  );
  const methods = useResource<{ items: Ref[] }>(
    selected ? base + "/master/methods" : null,
  );
  const groups = useResource<{ items: Ref[] }>(
    selected
      ? base.replace(
          /\/finance\/shipping$/u,
          "/sales/customer-groups?pageSize=100",
        )
      : null,
  );
  const customers = useResource<{ items: { id: string; name: string }[] }>(
    selected
      ? base.replace(/\/finance\/shipping$/u, "/sales/customers?pageSize=100")
      : null,
  );
  const classes = useResource<{ items: Ref[] }>(
    selected ? base + "/classes" : null,
  );
  const channels = useResource<{ items: { id: string; name: string }[] }>(
    selected ? path + "/rules/channels" : null,
  );
  const data = profiles.data;
  const profile = detail.data?.item;
  const formFields: ActionField[] = [
    { name: "name", label: L("Name", "Name"), value: profile?.draft.name },
    {
      name: "basis",
      label: L("Preisbasis", "Price basis"),
      value: profile?.draft.basis,
      options: [
        { value: "net", label: L("Netto", "Net") },
        { value: "gross", label: L("Brutto", "Gross") },
      ],
    },
  ];
  const formOrder = new Map(
    [
      ...walkStudioNodes(
        studioForm.layout?.nodes ??
          shippingProfileStudioView.standardLayout.nodes,
      ),
    ].flatMap(({ node }, index) =>
      node.kind === "field" ? [[node.fieldId, index] as const] : [],
    ),
  );
  const orderOf = (name: string) =>
    formOrder.get(`erp.logistics.shipping_profile.${name}`) ??
    Number.MAX_SAFE_INTEGER;
  formFields.sort((left, right) => orderOf(left.name) - orderOf(right.name));

  const money = data?.currencies ?? [];
  const matches =
    data?.items.filter(({ draft, code }) =>
      `${draft.name} ${code}`
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()),
    ) ?? [];
  const label = (item: Profile) =>
    item.purpose === "customer"
      ? L("Kundenversand", "Customer shipping")
      : L("Interner Transport", "Internal transport");
  const basis = (value: string) =>
    value === "net" ? L("Netto", "Net") : L("Brutto", "Gross");
  const quickEdit = (item: Profile) => (
    <Button
      type="button"
      variant="outline"
      aria-pressed={selected === item.id}
      onClick={() => {
        setSelected(item.id);
        setEditingRule(undefined);
      }}
    >
      {L("Profil bearbeiten", "Edit profile")} · {item.draft.name}
    </Button>
  );
  const fallback = (
    <div className="table-wrap">
      <table className="table-plain-head">
        <thead>
          <tr>
            <th scope="col">{L("Profil", "Profile")}</th>
            <th scope="col">{L("Kostenart", "Cost category")}</th>
          </tr>
        </thead>
        <tbody>
          {matches.map((item) => (
            <tr key={item.id}>
              <td>{quickEdit(item)}</td>
              <td>{label(item)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  const save = async (item: Profile, draft: Profile["draft"]) => {
    try {
      await patch(`${path}/profiles/${item.id}`, {
        version: item.version,
        draft,
      });
      detail.refresh();
      profiles.refresh();
    } catch (error) {
      detail.refresh();
      showError(error, L);
    }
  };

  return (
    <section
      className="work-stack"
      aria-label={L("Versandkostenprofile", "Shipping cost profiles")}
    >
      <label>
        {L("Profile suchen", "Find profiles")}
        <input
          className="input"
          type="search"
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
      </label>
      <Button
        type="button"
        onClick={() => setCreating(!creating)}
        aria-expanded={creating}
      >
        {L("Profil anlegen", "Create profile")}
      </Button>
      {profiles.loading && <Loading />}
      {profiles.error && (
        <Alert kind="error">
          {L(
            "Die Versandkostenprofile konnten nicht geladen werden.",
            "Could not load shipping cost profiles.",
          )}
        </Alert>
      )}
      {!profiles.loading &&
        !profiles.error &&
        (matches.length ? (
          studio ? (
            <EmbeddedErpStudioTable
              projectId={project.id}
              table={shippingSettingsTables.prices}
              locale={locale}
              returnTo={returnTo}
              rows={matches}
              rowId={({ id }) => id}
              value={(item, key) =>
                key === "purpose"
                  ? label(item)
                  : key === "basis"
                    ? basis(item.draft.basis)
                    : key === "name"
                      ? item.draft.name
                      : item.code
              }
              actions={quickEdit}
              fallback={fallback}
            />
          ) : (
            fallback
          )
        ) : (
          <Empty
            title={L(
              "Keine Versandkostenprofile gefunden.",
              "No shipping cost profiles found.",
            )}
          />
        ))}
      {creating && (
        <ActionForm
          title={L(
            "Versandkostenprofil anlegen",
            "Create shipping cost profile",
          )}
          submit={L("Profil speichern", "Save profile")}
          fields={[
            { name: "code", label: L("Kennung", "Code") },
            { name: "name", label: L("Name", "Name") },
            {
              name: "purpose",
              label: L("Kostenart", "Cost category"),
              options: [
                {
                  value: "customer",
                  label: L("Kundenversand", "Customer shipping"),
                },
                {
                  value: "internal",
                  label: L("Interner Transport", "Internal transport"),
                },
              ],
            },
          ]}
          onSubmit={async (form) => {
            try {
              const created = await post<Profile>(path + "/profiles", {
                code: formText(form, "code").trim().toUpperCase(),
                purpose: formText(form, "purpose"),
                draft: {
                  name: formText(form, "name").trim(),
                  basis: "net",
                  rules: [],
                },
              });
              setSelected(created.id);
              setCreating(false);
              profiles.refresh();
            } catch (error) {
              showError(error, L);
            }
          }}
        />
      )}
      {detail.loading && selected && <Loading />}
      {detail.error && (
        <Alert kind="error">
          {L(
            "Das Profil konnte nicht geladen werden.",
            "Could not load the profile.",
          )}
        </Alert>
      )}
      {profile && (
        <section
          className="work-stack"
          key={profile.id}
          aria-label={profile.draft.name}
        >
          {studioForm.active && (
            <ErpStudioLayoutTools
              projectId={project.id}
              viewKey={shippingProfileStudioView.key}
              locale={locale}
              returnTo={returnTo}
              active={studioForm.active}
            />
          )}

          <ActionForm
            key={profile.version}
            title={L("Profil und Preisbasis", "Profile and price basis")}
            fields={formFields}
            submit={L("Profil speichern", "Save profile")}
            onSubmit={async (form) =>
              save(profile, {
                ...profile.draft,
                name: formText(form, "name").trim(),
                basis: formText(form, "basis") === "gross" ? "gross" : "net",
              })
            }
          />
          <h2>{L("Regeln im Entwurf", "Draft rules")}</h2>
          <ul>
            {profile.draft.rules.map((rule) => (
              <li key={rule.code}>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditingRule(rule)}
                >
                  {rule.name}
                </Button>
              </li>
            ))}
          </ul>
          <Button type="button" onClick={() => setEditingRule("new")}>
            {L("Regel anlegen", "Create rule")}
          </Button>
          {editingRule && (
            <RuleEditor
              key={editingRule === "new" ? "new" : editingRule.code}
              rule={editingRule === "new" ? undefined : editingRule}
              currencies={money}
              zones={zones.data?.items ?? []}
              groups={groups.data?.items ?? []}
              customers={(customers.data?.items ?? []).map((item) => ({
                ...item,
                code: "",
              }))}
              classes={classes.data?.items ?? []}
              L={L}
              close={() => setEditingRule(undefined)}
              save={async (rule) => {
                const rules =
                  editingRule === "new"
                    ? [...profile.draft.rules, rule]
                    : profile.draft.rules.map((previous) =>
                        previous.code === editingRule.code ? rule : previous,
                      );
                await save(profile, { ...profile.draft, rules });
                setEditingRule(undefined);
              }}
            />
          )}
          <ActionForm
            title={L("Profil veröffentlichen", "Publish profile")}
            submit={L("Veröffentlichen", "Publish")}
            fields={[
              {
                name: "from",
                label: L("Gültig ab (Ortszeit)", "Valid from (local time)"),
                type: "datetime-local",
                required: false,
              },
              {
                name: "until",
                label: L("Gültig bis (Ortszeit)", "Valid until (local time)"),
                type: "datetime-local",
                required: false,
              },
              {
                name: "enabled",
                label: L("Profil aktiv", "Profile enabled"),
                value: "true",
                options: [
                  { value: "true", label: L("Ja", "Yes") },
                  { value: "false", label: L("Nein", "No") },
                ],
              },
            ]}
            onSubmit={async (form) => {
              const from = formText(form, "from"),
                until = formText(form, "until");
              try {
                await post(`${path}/profiles/${profile.id}/publish`, {
                  version: profile.version,
                  ...(from && { validFrom: new Date(from).toISOString() }),
                  validUntil: until ? new Date(until).toISOString() : null,
                  enabled: formText(form, "enabled") !== "false",
                });
                detail.refresh();
                profiles.refresh();
              } catch (error) {
                showError(error, L);
              }
            }}
          />
          {!!detail.data?.revisions.length && (
            <>
              <h2>{L("Veröffentlichungen", "Published revisions")}</h2>
              <ul>
                {detail.data.revisions.map(
                  ({ id, version, validFrom, validUntil, enabled }) => (
                    <li key={id}>
                      {L("Version", "Revision")} {version} ·{" "}
                      <time dateTime={validFrom}>
                        {new Date(validFrom).toLocaleString(locale)}
                      </time>
                      {validUntil && (
                        <>
                          {" "}
                          –{" "}
                          <time dateTime={validUntil}>
                            {new Date(validUntil).toLocaleString(locale)}
                          </time>
                        </>
                      )}
                      {" · "}
                      {enabled
                        ? L("Veröffentlicht", "Published")
                        : L("Deaktiviert", "Disabled")}
                    </li>
                  ),
                )}
              </ul>
            </>
          )}
          <ActionForm
            title={L("Versandart zuordnen", "Assign shipping method")}
            submit={L("Zuordnung speichern", "Save assignment")}
            fields={[
              {
                name: "method",
                label: L("Versandart", "Shipping method"),
                options: [
                  noSelection(L),
                  ...choices(methods.data?.items ?? []),
                ],
              },
              {
                name: "channel",
                label: L("Verkaufskanal", "Sales channel"),
                required: false,
                options: [
                  {
                    value: "",
                    label: L("Projektweiter Standard", "Project default"),
                  },
                  ...choices(channels.data?.items ?? []),
                ],
              },
            ]}
            onSubmit={async (form) => {
              try {
                await put(path + "/profile-bindings", {
                  profileId: profile.id,
                  purpose: profile.purpose,
                  methodId: formText(form, "method"),
                  channelId: formText(form, "channel") || null,
                });
                profiles.refresh();
              } catch (error) {
                showError(error, L);
              }
            }}
          />
          <ul>
            {data?.bindings
              .filter(({ profileId }) => profileId === profile.id)
              .map((binding) => {
                const method = methods.data?.items.find(
                  ({ id }) => id === binding.methodId,
                );
                const channel = channels.data?.items.find(
                  ({ id }) => id === binding.channelId,
                );
                if (!method) return null;
                return (
                  <li key={`${binding.methodId}:${binding.channelId ?? ""}`}>
                    {method.name} ·{" "}
                    {channel?.name ??
                      L("Projektweiter Standard", "Project default")}
                    <Button
                      type="button"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await put(path + "/profile-bindings", {
                            ...binding,
                            profileId: null,
                          });
                          profiles.refresh();
                        } catch (error) {
                          setAssignmentError(
                            error instanceof Error
                              ? error.message
                              : L(
                                  "Zuordnung konnte nicht entfernt werden.",
                                  "Could not remove the assignment.",
                                ),
                          );
                        }
                      }}
                    >
                      {L("Zuordnung entfernen", "Remove assignment")}
                    </Button>
                  </li>
                );
              })}
          </ul>
          {assignmentError && <Alert kind="error">{assignmentError}</Alert>}
        </section>
      )}
    </section>
  );
}
