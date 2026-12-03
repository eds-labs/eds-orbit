import { useState } from "react";
import Link from "next/link";
import type { z } from "zod";
import { Alert, Button, Loading, Modal } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  safetyRoles,
  type safetyParties,
  type SafetyArticle,
  type SafetySettings,
} from "../../../../../packages/schemas/src/inventory-safety.ts";
import { directoryHref } from "./manufacturer-api";
import { InventoryRequestError } from "./inventory-request-error";
import { Choice, ContactDetails, safetyCopy, TextField } from "./safety-fields";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./safety-panel.module.css";

type PartySearch = z.infer<typeof safetyParties>;
type Assignment = NonNullable<SafetySettings["responsible"]>;
type Options = Pick<Assignment, "partnerId" | "addressId" | "contactId">;
type Party = PartySearch["items"][number];
const roleLabels = {
  manufacturer: ["Hersteller", "Manufacturer"],
  importer: ["Einführer", "Importer"],
  authorised_representative: [
    "Bevollmächtigte Stelle",
    "Authorised representative",
  ],
  fulfilment_provider: [
    "Fulfilment-Dienstleister",
    "Fulfilment service provider",
  ],
  other: ["Andere verantwortliche Rolle", "Other responsible role"],
} satisfies Record<Assignment["role"], [string, string]>;

export function IdentityAndManufacturer({
  view,
  settings,
  projectId,
  locale,
  write,
  onChange,
  onShowMaster,
  onShowMedia,
}: {
  view: SafetyArticle;
  settings: SafetySettings;
  projectId: string;
  locale: Locale;
  write: boolean;
  onChange: (patch: Partial<SafetySettings>) => void;
  onShowMaster: () => void;
  onShowMedia: () => void;
}) {
  const L = safetyCopy(locale);
  const identity = view.identity;
  return (
    <div className={styles.stack}>
      <dl className={styles.facts}>
        <div>
          <dt>{L("Artikel", "Article")}</dt>
          <dd>{identity.name}</dd>
        </div>
        <div>
          <dt>SKU</dt>
          <dd>{identity.sku || L("Fehlt", "Missing")}</dd>
        </div>
        <div>
          <dt>GTIN</dt>
          <dd>{identity.gtin || L("Fehlt", "Missing")}</dd>
        </div>
        <div>
          <dt>MPN</dt>
          <dd>{identity.mpn || L("Fehlt", "Missing")}</dd>
        </div>
        {identity.variant && (
          <div>
            <dt>{L("Konkrete Ausprägung", "Concrete variant options")}</dt>
            <dd>
              {identity.variant.options
                .map((option) => option.label)
                .join(" · ") || L("Fehlt", "Missing")}
            </dd>
          </div>
        )}
      </dl>
      <div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onShowMaster}
        >
          {L(
            "Artikelidentifikation in den Stammdaten öffnen",
            "Open product identification in master data",
          )}
        </Button>
      </div>
      <div className={styles.actions}>
        <Button type="button" size="sm" variant="outline" onClick={onShowMedia}>
          {L(
            "Produktbilder und Freigaben öffnen",
            "Open product images and releases",
          )}
        </Button>
        {identity.image && (
          <span className="field-hint">
            {identity.image.releaseId
              ? L(
                  "Produktbildversion freigegeben",
                  "Product image version released",
                )
              : L("Produktbild intern", "Internal product image")}
          </span>
        )}
      </div>
      {write ? (
        <TextField
          label={L("Typ oder Modell", "Type or model")}
          value={settings.model ?? ""}
          maxLength={160}
          onChange={(model) => onChange({ model: model || null })}
        />
      ) : (
        <dl className={styles.facts}>
          <div>
            <dt>{L("Typ oder Modell", "Type or model")}</dt>
            <dd>{settings.model || L("Fehlt", "Missing")}</dd>
          </div>
        </dl>
      )}
      <h4>{L("Herstellerkontakt", "Manufacturer contact")}</h4>
      {view.manufacturer ? (
        <>
          <ContactDetails contact={view.manufacturer.party} locale={locale} />
          <div>
            <Button asChild size="sm" variant="outline">
              <Link
                href={directoryHref(
                  projectId,
                  "manufacturers",
                  view.manufacturer.id,
                )}
              >
                {L("Herstellerstamm öffnen", "Open manufacturer record")}
              </Link>
            </Button>
          </div>
        </>
      ) : (
        <Alert kind="warning">
          {L(
            "Dem konkreten Artikel ist kein Hersteller zugeordnet.",
            "No manufacturer is assigned to this concrete article.",
          )}
        </Alert>
      )}
    </div>
  );
}

function PartyPicker({
  base,
  locale,
  choose,
  onClose,
}: {
  base: string;
  locale: Locale;
  choose: (ids: Options, party: Party) => void;
  onClose: () => void;
}) {
  const L = safetyCopy(locale);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [candidate, setCandidate] = useState<Options>({
    partnerId: "",
    addressId: "",
    contactId: "",
  });
  const result = useInventoryQuery<PartySearch>(
    `${base}/safety-parties?${new URLSearchParams({ q: query })}`,
  );
  const party = result.data?.items.find(({ id }) => id === candidate.partnerId);
  const waiting = !result.fresh || result.loading;
  return (
    <Modal
      title={L("Geschäftspartner auswählen", "Choose a business partner")}
      onClose={onClose}
    >
      <div className={styles.stack}>
        <form
          className={styles.stack}
          onSubmit={(event) => {
            event.preventDefault();
            const q = input.trim();
            if (q === query) result.refresh();
            else {
              setCandidate({ partnerId: "", addressId: "", contactId: "" });
              setQuery(q);
            }
          }}
        >
          <TextField
            label={L("Geschäftspartner suchen", "Find business partners")}
            value={input}
            onChange={setInput}
            type="search"
            maxLength={160}
          />
          <div>
            <Button type="submit" size="sm" variant="outline">
              {L("Suchen", "Search")}
            </Button>
          </div>
        </form>
        {result.loading && (
          <Loading
            label={L(
              "Geschäftspartner werden geladen …",
              "Loading business partners…",
            )}
          />
        )}
        {result.error && (
          <InventoryRequestError
            error={result.error}
            retry={result.refresh}
            locale={locale}
          />
        )}
        {!waiting && result.data?.items.length === 0 && (
          <p>
            {L(
              "Keine passenden Geschäftspartner gefunden.",
              "No matching business partners.",
            )}
          </p>
        )}
        {!waiting && !!result.data?.items.length && (
          <Choice
            label={L("Geschäftspartner", "Business partner")}
            value={candidate.partnerId}
            empty={L("Auswählen", "Choose")}
            onChange={(partnerId) =>
              setCandidate({ partnerId, addressId: "", contactId: "" })
            }
          >
            {result.data.items.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </Choice>
        )}
        {party && (
          <>
            <Choice
              label={L("Geschäftsanschrift", "Business address")}
              value={candidate.addressId}
              empty={L("Auswählen", "Choose")}
              onChange={(addressId) =>
                setCandidate({ ...candidate, addressId })
              }
            >
              {party.addresses.map((row) => (
                <option key={row.id} value={row.id}>
                  {[
                    row.street,
                    row.houseNumber,
                    row.postalCode,
                    row.city,
                    row.countryCode,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                </option>
              ))}
            </Choice>
            <Choice
              label={L("Geschäftskontakt", "Business contact")}
              value={candidate.contactId}
              empty={L("Auswählen", "Choose")}
              onChange={(contactId) =>
                setCandidate({ ...candidate, contactId })
              }
            >
              {party.contacts.map((row) => (
                <option key={row.id} value={row.id}>
                  {[row.name, row.email].filter(Boolean).join(" · ") ||
                    row.kind}
                </option>
              ))}
            </Choice>
            {(!party.addresses.length || !party.contacts.length) && (
              <Alert kind="warning">
                {L(
                  "Ergänze die Geschäftsanschrift und den Geschäftskontakt im Geschäftspartnerstamm.",
                  "Add the business address and contact to the business partner record.",
                )}
              </Alert>
            )}
          </>
        )}
        <div className={styles.actions}>
          <Button
            type="button"
            disabled={
              waiting || !party || !candidate.addressId || !candidate.contactId
            }
            onClick={() => party && choose(candidate, party)}
          >
            {L("Zuordnung übernehmen", "Use this assignment")}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            {L("Schließen", "Close")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function ResponsibleEditor({
  view,
  value,
  base,
  locale,
  write,
  onChange,
  draftParty,
  onSelect,
}: {
  view: SafetyArticle;
  value: SafetySettings["responsible"];
  base: string;
  locale: Locale;
  write: boolean;
  onChange: (value: SafetySettings["responsible"]) => void;
  draftParty?: SafetyArticle["resolvedResponsible"];
  onSelect: (ids: Options, party: Party) => void;
}) {
  const L = safetyCopy(locale);
  const [open, setOpen] = useState(false);
  const contact = draftParty ?? view.resolvedResponsible;
  const labels = (role: Assignment["role"]) =>
    roleLabels[role][locale === "de" ? 0 : 1];
  return (
    <div className={styles.stack}>
      <p>
        {L(
          "Ordne eine zuständige Organisation mit einer Geschäftsanschrift in der EU und einem Geschäftskontakt zu.",
          "Assign a responsible organisation with a business address in the EU and a business contact.",
        )}
      </p>
      {value && contact ? (
        <ContactDetails contact={contact} locale={locale} />
      ) : (
        <Alert kind="warning">
          {L(
            "Für diesen Artikel ist keine verantwortliche Stelle mit Geschäftskontakt verfügbar.",
            "No responsible party with a business contact is available for this article.",
          )}
        </Alert>
      )}
      {value &&
        (write ? (
          <>
            <div className={styles.fields}>
              <Choice
                label={L("Rolle der Stelle", "Responsible party role")}
                value={value.role}
                onChange={(role) => role && onChange({ ...value, role })}
              >
                {safetyRoles.options.map((role) => (
                  <option key={role} value={role}>
                    {labels(role)}
                  </option>
                ))}
              </Choice>
              <TextField
                label={L("Gültig ab", "Valid from")}
                type="date"
                value={value.validFrom ?? ""}
                onChange={(validFrom) =>
                  onChange({ ...value, validFrom: validFrom || null })
                }
              />
              <TextField
                label={L("Gültig bis", "Valid until")}
                type="date"
                value={value.validUntil ?? ""}
                onChange={(validUntil) =>
                  onChange({ ...value, validUntil: validUntil || null })
                }
              />
            </div>
            <TextField
              label={L(
                "Quelle oder Begründung der Zuordnung",
                "Source or reason for assignment",
              )}
              multiline
              value={value.reason}
              maxLength={800}
              onChange={(reason) => onChange({ ...value, reason })}
            />
          </>
        ) : (
          <dl className={styles.facts}>
            <div>
              <dt>{L("Rolle", "Role")}</dt>
              <dd>{labels(value.role)}</dd>
            </div>
            <div>
              <dt>{L("Begründung", "Reason")}</dt>
              <dd>{value.reason}</dd>
            </div>
            <div>
              <dt>{L("Gültigkeit", "Validity")}</dt>
              <dd>
                {[value.validFrom, value.validUntil]
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </dd>
            </div>
          </dl>
        ))}
      {write && (
        <div className={styles.actions}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setOpen(true)}
          >
            {value
              ? L("Zuordnung ändern", "Change assignment")
              : L(
                  "Verantwortliche Stelle zuordnen",
                  "Assign responsible party",
                )}
          </Button>
          {value && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange(null)}
            >
              {L("Zuordnung entfernen", "Remove assignment")}
            </Button>
          )}
        </div>
      )}
      {open && (
        <PartyPicker
          base={base}
          locale={locale}
          onClose={() => setOpen(false)}
          choose={(ids, selected) => {
            onSelect(ids, selected);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}
