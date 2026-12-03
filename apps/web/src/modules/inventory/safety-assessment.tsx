import { useState } from "react";
import Link from "next/link";
import type { z } from "zod";
import {
  Alert,
  Badge,
  Button,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  safetyChannel,
  safetyProfileEdit,
  safetyRules,
  type productSafetyAssessment,
  type ProductSafetyAssessment,
  type safetyAssessmentIssue,
  type SafetyArticle,
  type safetyProfile,
} from "../../../../../packages/schemas/src/inventory-safety.ts";
import { articleHref } from "./article-navigation";
import { InventoryRequestError } from "./inventory-request-error";
import { safetyPath, type SafetyPane } from "./safety-draft";
import { Choice, ContactDetails, safetyCopy, TextField } from "./safety-fields";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./safety-panel.module.css";

type Channel = z.infer<typeof safetyChannel>;
type Issue = z.infer<typeof safetyAssessmentIssue>;
type Product = NonNullable<z.infer<typeof productSafetyAssessment>["product"]>;
type Profile = z.infer<typeof safetyProfile>;
type ProfileEdit = z.input<typeof safetyProfileEdit>;

const scopes = {
  internal: ["Interne Prüfung", "Internal assessment"],
  datasheet: ["Datenblatt", "Datasheet"],
  external: ["Externe Ausgabe", "External output"],
} satisfies Record<Channel, [string, string]>;
const ruleLabels = {
  identity: ["Produktidentifikation", "Product identification"],
  manufacturer: ["Herstellerkontakt", "Manufacturer contact"],
  responsible: ["Verantwortliche Stelle", "Responsible party"],
  warning: ["Sicherheits- und Warnhinweise", "Safety warnings"],
  ce: ["CE-Kennzeichnungsangaben", "CE marking information"],
  declaration: ["Konformitätserklärung", "Declaration of conformity"],
  released_image: ["Freigegebenes Produktbild", "Released product image"],
  released_declaration: [
    "Freigegebene Konformitätserklärung",
    "Released declaration of conformity",
  ],
  weee: ["WEEE-Registrierung", "WEEE registration"],
  battery: ["Batterieinformationen", "Battery information"],
  transport: ["Gefahrgutangaben", "Declared dangerous goods"],
  energy: ["Energiekennzeichnung", "Energy labelling"],
  country_restrictions: ["Länderregeln", "Country rules"],
  recalls: ["Rückrufe", "Recalls"],
} satisfies Record<z.infer<typeof safetyRules>, [string, string]>;

const messages: Record<string, [string, string]> = {
  SAFETY_CONTEXT_REQUIRED: [
    "Ergänze die benötigten Kontextangaben.",
    "Complete the required context.",
  ],
  PROFILE_NOT_FOUND: [
    "Das gewählte Prüfprofil ist nicht mehr verfügbar.",
    "The selected assessment profile is no longer available.",
  ],
  PROFILE_CONTEXT_MISMATCH: [
    "Prüfprofil, Zielmarkt, Ausgabesprache und Ausgabeart müssen zusammenpassen.",
    "The assessment profile, target market, language and output channel must match.",
  ],
  PROFILE_REQUIRED: [
    "Für diesen Kontext liegt kein passendes Prüfprofil vor.",
    "There is no matching profile for this context.",
  ],
  GTIN_INVALID: [
    "Die erfasste GTIN entspricht nicht dem erforderlichen Kennungsformat.",
    "The recorded GTIN does not match the required identifier format.",
  ],
  GTIN_MISSING: [
    "Die für dieses Profil erforderliche GTIN fehlt.",
    "The GTIN required for this profile is missing.",
  ],
  MODEL_MISSING: [
    "Eine Typ- oder Modellangabe fehlt.",
    "A type or model is missing.",
  ],
  IDENTITY_INCOMPLETE: [
    "Für das Profil fehlen Angaben zur konkreten Produktidentifikation.",
    "The profile requires more information to identify this product.",
  ],
  MANUFACTURER_CONTACT_INCOMPLETE: [
    "Der Herstellerkontakt ist für dieses Profil unvollständig.",
    "The manufacturer contact is incomplete for this profile.",
  ],
  RESPONSIBLE_DESIGNATION_MISSING: [
    "Eine produktbezogene Zuordnung zur verantwortlichen Stelle fehlt.",
    "The product has no responsible party assignment.",
  ],
  RESPONSIBLE_CONTACT_INCOMPLETE: [
    "Eine gültig zugeordnete verantwortliche Stelle mit vollständigem Geschäftskontakt fehlt.",
    "An assigned responsible party with valid dates and complete business contact is missing.",
  ],
  WARNING_LANGUAGE_NOT_CONFIGURED: [
    "Die Pflicht-Warnsprache fehlt in den Projektsprachen.",
    "The required warning language is missing from the project languages.",
  ],
  WARNING_LANGUAGE_MISSING: [
    "Eine verwendbare Warnrevision in der erforderlichen Sprache fehlt.",
    "A usable warning revision in the required language is missing.",
  ],
  WARNING_APPLICABILITY_UNKNOWN: [
    "Die Erforderlichkeit von Warnhinweisen ist ungeklärt.",
    "Warning applicability is unassessed.",
  ],
  CE_APPLICABILITY_UNKNOWN: [
    "Die CE-Anwendbarkeit ist ungeklärt.",
    "CE applicability is unassessed.",
  ],
  CE_MARKING_MISSING: [
    "Erfasste CE-Kennzeichnungsangaben fehlen.",
    "Recorded CE marking information is missing.",
  ],
  DECLARATION_MISSING: [
    "Ein gültiger Nachweis mit ausdrücklicher Artikelabdeckung fehlt.",
    "Evidence with valid, explicit article coverage is missing.",
  ],
  DECLARATION_RELEASE_MISSING: [
    "Die benötigte Dateiversion der Erklärung hat keine nutzbare externe Freigabe.",
    "The required declaration version lacks a usable external release.",
  ],
  IMAGE_RELEASE_MISSING: [
    "Ein für diesen Ausgabeweg freigegebenes Produktbild fehlt.",
    "A product image released for this output is missing.",
  ],
  LANGUAGE_NOT_CONFIGURED: [
    "Die erforderliche Sprache fehlt in den Projektsprachen.",
    "The required language is missing from the project languages.",
  ],
  SET_VERSION_MISSING: [
    "Der für die Prüfung benötigte Stücklistenstand fehlt.",
    "The bill of materials required by the assessment is missing.",
  ],
  REGULATORY_APPLICABILITY_UNKNOWN: [
    "Die Anwendbarkeit ist für diesen Bereich ungeklärt.",
    "Applicability for this area needs assessment.",
  ],
  WEEE_MARKET_COVERAGE_REQUIRED: [
    "Für den Zielmarkt fehlt eine ausdrücklich zugeordnete WEEE-Registrierung.",
    "An explicit WEEE registration for the target market is missing.",
  ],
  WEEE_DESIGNATION_MISMATCH: [
    "WEEE-Zuordnung und Geltungsbereich der Registrierung stimmen nicht überein.",
    "The WEEE designation conflicts with the registration scope.",
  ],
  WEEE_OUTSIDE_VALIDITY: [
    "Die zugeordnete WEEE-Registrierung liegt außerhalb ihrer Gültigkeit.",
    "The linked WEEE registration is outside its validity period.",
  ],
  WEEE_EVIDENCE_UNAVAILABLE: [
    "Der WEEE-Nachweis steht für die gewählte Ausgabe nicht zur Verfügung.",
    "The WEEE evidence is unavailable for the selected output.",
  ],
  BATTERY_CONFIGURATION_REQUIRED: [
    "Ergänze die geprüfte Batteriekonfiguration und ihren Nachweis.",
    "Complete the reviewed battery configuration and its evidence.",
  ],
  TRANSPORT_DECLARATION_REQUIRED: [
    "Ergänze die Transportdeklaration und ihren Nachweis.",
    "Complete the transport declaration and its evidence.",
  ],
  ENERGY_SCHEME_OR_PROOF_REQUIRED: [
    "Ergänze die Energieklassifikation samt Label und Produktdatenblatt.",
    "Complete the energy classification with its label and product information sheet.",
  ],
  PRODUCT_COUNTRY_RULE_NOT_CONFIGURED: [
    "Für den Artikel fehlt eine ausdrückliche Länderregel im Prüfkontext.",
    "The article lacks an explicit country rule for this assessment.",
  ],
  PRODUCT_COUNTRY_RESTRICTED: [
    "Eine wirksame Länderregel beschränkt den Zielmarkt.",
    "An effective country rule restricts the target market.",
  ],
  PRODUCT_DESTINATION_REQUIRED: [
    "Das erforderliche Bestimmungsland fehlt.",
    "The required destination country is missing.",
  ],
  PRODUCT_RECALL_HOLD: [
    "Ein Rückruf sperrt den Ausgang des betroffenen Artikels.",
    "A recall places an outbound hold on the affected article.",
  ],
};

const fieldLabels: Record<string, [string, string]> = {
  identity: [
    "Ergänze die benötigte Produktidentifikation.",
    "Complete the required product identification.",
  ],
  manufacturer: [
    "Ergänze den benötigten Herstellerkontakt.",
    "Complete the required manufacturer contact.",
  ],
  responsible: [
    "Prüfe Zuordnung, Kontakt und Gültigkeit der verantwortlichen Stelle.",
    "Review the responsible party assignment, contact and validity.",
  ],
  warnings: [
    "Prüfe Erforderlichkeit, Sprache und Bearbeitungsstand der Warnung.",
    "Review applicability, language and status of the warning.",
  ],
  ce: [
    "Ergänze die benötigten Angaben zur CE-Anwendbarkeit und Kennzeichnung.",
    "Complete the required CE applicability and marking information.",
  ],
  declarations: [
    "Prüfe die nötige Dateiversion, Abdeckung und Freigabe.",
    "Review the required file version, coverage and release.",
  ],
  profile: [
    "Wähle ein Prüfprofil passend zum Kontext.",
    "Choose an assessment profile that matches the context.",
  ],
  market: [
    "Gib den Zielmarkt für die Prüfung an.",
    "Enter the target market for the assessment.",
  ],
  language: [
    "Prüfe die benötigten Sprachen.",
    "Review the required languages.",
  ],
  context: [
    "Ergänze Zielmarkt und Ausgabesprache.",
    "Enter the target market and output language.",
  ],
  set: [
    "Prüfe den für diesen Kontext benötigten Stücklistenstand.",
    "Review the bill of materials required for this context.",
  ],
};

export function safetyIssueLabel(issue: Issue, locale: Locale) {
  const languageIndex = locale === "de" ? 0 : 1;
  const message =
    (messages[issue.code] ?? fieldLabels[issue.field])?.[languageIndex] ??
    safetyCopy(locale)(
      "Eine Angabe im Prüfkontext muss ergänzt oder geprüft werden.",
      "A required value in this assessment context needs review.",
    );
  return issue.language ? `${message} (${issue.language})` : message;
}

const findingPanes: Record<string, SafetyPane> = {
  identity: "identity",
  manufacturer: "identity",
  responsible: "responsible",
  warnings: "warnings",
  ce: "declarations",
  declarations: "declarations",
  weee: "registrations",
  battery: "batteries",
  transport: "transport",
  energy: "energy",
  country_restrictions: "restrictions",
  recalls: "recalls",
};

function ScopeOptions({ locale }: { locale: Locale }) {
  return safetyChannel.options.map((channel) => (
    <option key={channel} value={channel}>
      {scopes[channel][locale === "de" ? 0 : 1]}
    </option>
  ));
}

function ProfileEditor({
  profile,
  base,
  locale,
  languages,
  onClose,
  onSaved,
}: {
  profile: Profile | undefined;
  base: string;
  locale: Locale;
  languages: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const L = safetyCopy(locale);
  const [values, setValues] = useState<ProfileEdit>(() =>
    profile
      ? {
          key: profile.key,
          label: profile.label,
          baseVersion: profile.version,
          market: profile.market,
          language: profile.language,
          channel: profile.channel,
          rules: profile.rules,
          warningLanguages: profile.warningLanguages,
          requireGtin: profile.requireGtin,
          requireModel: profile.requireModel,
          includeComponents: profile.includeComponents,
        }
      : {
          key: "",
          label: "",
          baseVersion: null,
          market: "",
          language: "",
          channel: "internal",
          rules: [],
          warningLanguages: [],
          requireGtin: false,
          requireModel: false,
          includeComponents: false,
        },
  );
  const [warningLanguages, setWarningLanguages] = useState(
    values.warningLanguages.join(", "),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  function set<K extends keyof ProfileEdit>(key: K, value: ProfileEdit[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }
  async function save() {
    if (saving) return;
    const parsed = safetyProfileEdit.safeParse({
      ...values,
      warningLanguages: warningLanguages
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    });
    if (!parsed.success) {
      setError(
        L(
          "Prüfe Profilkennung, Zielmarkt, Sprache und gewählte Regeln.",
          "Check the profile key, market, language and selected rules.",
        ),
      );
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await post<Profile>(`${base}/safety-profiles`, parsed.data);
      onSaved();
    } catch (reason) {
      setError(
        reason instanceof ApiError && [409, 412].includes(reason.status)
          ? L(
              "Das Profil hat inzwischen eine neuere Version. Deine Eingaben sind erhalten.",
              "The profile has a newer version. Your edits are still here.",
            )
          : L(
              "Das Prüfprofil konnte nicht gespeichert werden.",
              "The assessment profile could not be saved.",
            ),
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      title={
        profile
          ? L("Neue Prüfprofilversion", "New assessment profile version")
          : L("Prüfprofil anlegen", "Create assessment profile")
      }
      onClose={() => {
        if (!saving) onClose();
      }}
      wide
    >
      <form
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <fieldset
          disabled={saving}
          className={`${styles.fieldset} ${styles.stack}`}
        >
          {profile ? (
            <p>
              {profile.key} · {L("Basisversion", "Base version")}{" "}
              {profile.version}
            </p>
          ) : (
            <TextField
              label={L("Profilkennung", "Profile key")}
              value={values.key}
              maxLength={48}
              onChange={(value) => set("key", value)}
            />
          )}
          <TextField
            label={L("Profilname", "Profile name")}
            value={values.label}
            maxLength={100}
            onChange={(value) => set("label", value)}
          />
          <div className={styles.fields}>
            <TextField
              label={L(
                "Zielmarkt als zweistelliger Ländercode",
                "Target market as a two-letter country code",
              )}
              value={values.market}
              maxLength={2}
              onChange={(value) => set("market", value.toUpperCase())}
            />
            <Choice
              label={L("Ausgabesprache", "Output language")}
              value={values.language}
              empty={L("Auswählen", "Choose")}
              onChange={(language) => set("language", language)}
            >
              {[
                ...new Set([...languages, values.language].filter(Boolean)),
              ].map((language) => (
                <option key={language} value={language}>
                  {language}
                </option>
              ))}
            </Choice>
            <Choice
              label={L("Ausgabeart", "Output channel")}
              value={values.channel}
              onChange={(channel) => channel && set("channel", channel)}
            >
              <ScopeOptions locale={locale} />
            </Choice>
          </div>
          <fieldset className={styles.fieldset}>
            <legend>
              {L("Erforderliche Angaben", "Required information")}
            </legend>
            <div className={styles.fields}>
              {safetyRules.options.map((rule) => (
                <label key={rule}>
                  <input
                    type="checkbox"
                    checked={values.rules.includes(rule)}
                    onChange={(event) =>
                      set(
                        "rules",
                        event.currentTarget.checked
                          ? [...values.rules, rule]
                          : values.rules.filter((value) => value !== rule),
                      )
                    }
                  />{" "}
                  {ruleLabels[rule][locale === "de" ? 0 : 1]}
                </label>
              ))}
            </div>
          </fieldset>
          <TextField
            label={L(
              "Zusätzliche Pflicht-Warnsprachen, durch Komma getrennt",
              "Additional required warning languages, comma-separated",
            )}
            value={warningLanguages}
            maxLength={160}
            onChange={setWarningLanguages}
          />
          <div className={styles.fields}>
            <label>
              <input
                type="checkbox"
                checked={values.requireGtin}
                onChange={(event) =>
                  set("requireGtin", event.currentTarget.checked)
                }
              />{" "}
              {L("GTIN voraussetzen", "Require GTIN")}
            </label>
            <label>
              <input
                type="checkbox"
                checked={values.requireModel}
                onChange={(event) =>
                  set("requireModel", event.currentTarget.checked)
                }
              />{" "}
              {L("Typ oder Modell voraussetzen", "Require type or model")}
            </label>
            <label>
              <input
                type="checkbox"
                checked={values.includeComponents}
                onChange={(event) =>
                  set("includeComponents", event.currentTarget.checked)
                }
              />{" "}
              {L(
                "Setkomponenten einzeln prüfen",
                "Assess set components separately",
              )}
            </label>
          </div>
        </fieldset>
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={saving}>
            {L("Profilversion speichern", "Save profile version")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={saving}
            onClick={onClose}
          >
            {L("Schließen", "Close")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ProductSources({
  product,
  locale,
}: {
  product: Product;
  locale: Locale;
}) {
  const L = safetyCopy(locale);
  return (
    <div className={styles.stack}>
      <strong>
        {product.identity.name} · {product.identity.sku}
      </strong>
      <p>
        {L("CE-Anwendbarkeit", "CE applicability")}{" "}
        {product.ce.state === "applicable"
          ? L("Zutreffend", "Applicable")
          : product.ce.state === "not_applicable"
            ? L(
                "Begründet nicht zutreffend",
                "Not applicable with justification",
              )
            : L("Ungeklärt", "Unassessed")}
      </p>
      {product.manufacturer && (
        <details>
          <summary>
            {L("Verwendeter Herstellerkontakt", "Manufacturer contact used")}
          </summary>
          <ContactDetails contact={product.manufacturer} locale={locale} />
        </details>
      )}
      {product.responsible && (
        <details>
          <summary>
            {L(
              "Verwendeter Kontakt der verantwortlichen Stelle",
              "Responsible party contact used",
            )}
          </summary>
          <ContactDetails contact={product.responsible} locale={locale} />
        </details>
      )}
      {product.warnings.length > 0 && (
        <ul>
          {product.warnings.map((row) => (
            <li key={row.revisionId}>
              {row.language} · {row.text} · {L("Revision", "Revision")}{" "}
              <code>{row.revisionId}</code>
            </li>
          ))}
        </ul>
      )}
      {product.regulatory && (
        <dl className={styles.facts}>
          {(["weee", "battery", "transport", "energy"] as const).map(
            (field) => {
              const values = product.regulatory?.[field];
              if (!values?.length) return null;
              return (
                <div key={field}>
                  <dt>{ruleLabels[field][locale === "de" ? 0 : 1]}</dt>
                  <dd>
                    <ul className={styles.references}>
                      {values.map((text, index) => (
                        <li key={index}>{text}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              );
            },
          )}
        </dl>
      )}
      {product.declarations.length > 0 && (
        <ul>
          {product.declarations.map((row) => (
            <li key={row.id}>
              {row.title || row.reference} · {L("Dateiversion", "File version")}{" "}
              <code>{row.fileVersionId}</code>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AssessmentPanel({
  base,
  view,
  projectId,
  locale,
  profileWrite,
  orderLineId,
  dirty,
  readPending,
  onProfilesChanged,
  onOpen,
}: {
  base: string;
  view: SafetyArticle;
  projectId: string;
  locale: Locale;
  profileWrite: boolean;
  orderLineId: string | null;
  dirty: boolean;
  readPending: boolean;
  onProfilesChanged: () => void;
  onOpen: (pane: SafetyPane) => void;
}) {
  const L = safetyCopy(locale);
  const [profileId, setProfileId] = useState("");
  const profile = view.profiles.find((item) => item.id === profileId);
  const [market, setMarket] = useState("");
  const [language, setLanguage] = useState("");
  const [channel, setChannel] = useState<Channel>("internal");
  const [submitted, setSubmitted] = useState<{
    path: string;
    version: number;
  } | null>(null);
  const [editing, setEditing] = useState<"new" | "existing" | null>(null);
  const result = useInventoryQuery<ProductSafetyAssessment>(
    submitted?.path ?? null,
  );
  const assessment =
    !dirty &&
    submitted?.version === view.version &&
    !result.loading &&
    !result.error
      ? result.data
      : null;
  const labels = (status: ProductSafetyAssessment["status"]) =>
    status === "complete"
      ? L(
          "Angaben nach Prüfprofil vollständig",
          "Information complete for this assessment profile",
        )
      : status === "incomplete"
        ? L("Angaben unvollständig", "Information incomplete")
        : L("Nicht geprüft", "Not assessed");
  function runCheck() {
    if (
      dirty ||
      readPending ||
      result.loading ||
      (market && !/^[A-Z]{2}$/.test(market))
    )
      return;
    const params = new URLSearchParams({ channel });
    if (market) params.set("market", market);
    if (language) params.set("language", language);
    if (profileId) params.set("profileId", profileId);
    if (orderLineId) params.set("orderLineId", orderLineId);
    const path = `${safetyPath(base, view.articleId)}/check?${params}`;
    if (submitted?.path === path) result.refresh();
    setSubmitted({ path, version: view.version });
  }
  return (
    <div className={styles.stack}>
      {orderLineId && (
        <Alert kind="info">
          {L(
            "Diese aktuelle Prüfung verwendet die im Beleg gespeicherten Komponentenidentitäten. Der Zeitpunkt bezieht sich auf die heutige Prüfung.",
            "This current assessment uses the component identities stored with the order line. The timestamp is for this assessment.",
          )}
        </Alert>
      )}
      <form
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          runCheck();
        }}
      >
        <Choice
          label={L("Prüfprofil", "Assessment profile")}
          value={profileId}
          empty={L("Prüfprofil wählen", "Choose assessment profile")}
          onChange={(id) => {
            setProfileId(id);
            setSubmitted(null);
            const chosen = view.profiles.find((item) => item.id === id);
            if (chosen) {
              setMarket(chosen.market);
              setLanguage(chosen.language);
              setChannel(chosen.channel);
            }
          }}
        >
          {view.profiles.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label} · {L("Version", "Version")} {item.version} ·{" "}
              {item.market} · {item.language}
            </option>
          ))}
        </Choice>
        <div className={styles.fields}>
          <TextField
            label={L("Zielmarkt", "Target market")}
            value={market}
            maxLength={2}
            onChange={(value) => {
              setMarket(value.toUpperCase());
              setSubmitted(null);
            }}
          />
          <Choice
            label={L("Ausgabesprache", "Output language")}
            value={language}
            empty={L("Auswählen", "Choose")}
            onChange={(value) => {
              setLanguage(value);
              setSubmitted(null);
            }}
          >
            {[...new Set([...view.languages, language].filter(Boolean))].map(
              (value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ),
            )}
          </Choice>
          <Choice
            label={L("Ausgabeart", "Output channel")}
            value={channel}
            onChange={(value) => {
              if (value) setChannel(value);
              setSubmitted(null);
            }}
          >
            <ScopeOptions locale={locale} />
          </Choice>
        </div>
        <div className={styles.actions}>
          <Button
            type="submit"
            disabled={
              dirty ||
              readPending ||
              result.loading ||
              (!!market && !/^[A-Z]{2}$/.test(market))
            }
          >
            {L("Aktuellen Stand prüfen", "Assess current data")}
          </Button>
          {profileWrite && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditing("new")}
              >
                {L("Prüfprofil anlegen", "Create assessment profile")}
              </Button>
              {profile && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setEditing("existing")}
                >
                  {L("Prüfprofil versionieren", "Version assessment profile")}
                </Button>
              )}
            </>
          )}
        </div>
      </form>
      {dirty && (
        <Alert kind="info">
          {L(
            "Speichere zuerst die vorgemerkten Änderungen, um den neuen Stand zu prüfen.",
            "Save the staged changes before assessing the new data.",
          )}
        </Alert>
      )}
      {result.loading && <Loading label={L("Prüfung läuft …", "Assessing…")} />}
      {result.error && (
        <InventoryRequestError
          error={result.error}
          retry={result.refresh}
          locale={locale}
        />
      )}
      {!dirty && !result.loading && !result.error && !assessment && (
        <p role="status">{labels("not_checked")}</p>
      )}
      {assessment && (
        <div className={styles.stack}>
          <Alert
            kind={
              assessment.status === "complete"
                ? "success"
                : assessment.status === "incomplete"
                  ? "warning"
                  : "info"
            }
          >
            <strong>{labels(assessment.status)}</strong>
            <p>
              {[
                assessment.profile?.label,
                assessment.profile &&
                  `${L("Version", "Version")} ${assessment.profile.version}`,
                assessment.market,
                assessment.language,
                new Date(assessment.evaluatedAt).toLocaleString(locale),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </Alert>
          {assessment.set && (
            <p>
              {L("Stücklistenversion", "Bill of materials version")}{" "}
              {assessment.set.version} · {assessment.set.componentIds.length}{" "}
              {L("Komponenten", "components")}
            </p>
          )}
          {assessment.issues.length > 0 && (
            <ul className={styles.records}>
              {assessment.issues.map((issue, index) => {
                const pane = findingPanes[issue.field];
                return (
                  <li
                    key={`${issue.code}:${issue.articleId}:${issue.language ?? ""}:${index}`}
                    className={styles.stack}
                  >
                    <p>{safetyIssueLabel(issue, locale)}</p>
                    {issue.articleId !== view.articleId ? (
                      <Link href={articleHref(projectId, issue.articleId)}>
                        {assessment.items.find(
                          ({ identity }) =>
                            identity.articleId === issue.articleId,
                        )?.identity.name ??
                          L(
                            "Betroffenen Artikel öffnen",
                            "Open affected article",
                          )}
                      </Link>
                    ) : (
                      pane && (
                        <div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => onOpen(pane)}
                          >
                            {L("Angabe öffnen", "Open information")}
                          </Button>
                        </div>
                      )
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {assessment.product && (
            <details>
              <summary>
                {L(
                  "Verwendete Angaben und Revisionen",
                  "Source data and revisions",
                )}
              </summary>
              <p className="field-hint">
                <code>{assessment.revision}</code>
              </p>
              <ul>
                {assessment.sourceRevisions.map((source) => {
                  const product =
                    source.articleId === assessment.articleId
                      ? assessment.product
                      : assessment.items.find(
                          ({ identity }) =>
                            identity.articleId === source.articleId,
                        );
                  return (
                    <li key={source.articleId}>
                      {product?.identity.name ?? source.articleId} ·{" "}
                      {L("Artikelversion", "Article version")}{" "}
                      {source.articleVersion}
                      {source.manufacturer && (
                        <>
                          {" "}
                          · {L(
                            "Herstellerversion",
                            "Manufacturer version",
                          )}{" "}
                          {source.manufacturer.manufacturerVersion}
                        </>
                      )}
                      {source.responsible && (
                        <>
                          {" "}
                          ·{" "}
                          {L(
                            "Geschäftspartnerversion der verantwortlichen Stelle",
                            "Responsible party record version",
                          )}{" "}
                          {source.responsible.partnerVersion}
                        </>
                      )}
                      {source.settingsRecordedAt && (
                        <>
                          {" "}
                          · {L("Erfasst", "Recorded")}{" "}
                          <time dateTime={source.settingsRecordedAt}>
                            {new Date(source.settingsRecordedAt).toLocaleString(
                              locale,
                            )}
                          </time>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
              <ProductSources product={assessment.product} locale={locale} />
            </details>
          )}
          {assessment.items.length > 0 && (
            <details>
              <summary>
                {L(
                  "Einzeln geprüfte Setkomponenten",
                  "Set components assessed separately",
                )}
              </summary>
              <ul className={styles.records}>
                {assessment.items.map((row) => (
                  <li key={row.identity.articleId}>
                    <ProductSources product={row} locale={locale} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {editing && (
        <ProfileEditor
          profile={editing === "existing" ? profile : undefined}
          languages={view.languages}
          base={base}
          locale={locale}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setSubmitted(null);
            setProfileId("");
            onProfilesChanged();
          }}
        />
      )}
    </div>
  );
}
