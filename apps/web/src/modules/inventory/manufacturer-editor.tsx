import { MediaPanel } from "./media-panel";
import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { Alert, Badge, Button, Modal } from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { inventoryHref } from "./article-navigation";
import {
  directoryError,
  recordPath,
  type DirectoryKind,
  type DirectoryRecord,
  type IdentityChoice,
} from "./manufacturer-api";
import type { DirectoryDraft } from "./manufacturer-draft";
import {
  AddressFields,
  ContactFields,
  PartnerPicker,
  ResponsibleMember,
  TextField,
} from "./manufacturer-fields";
import { LogoEditor, ManufacturerDocuments } from "./manufacturer-files";
import { DirectoryLinks, LinkedArticles } from "./manufacturer-relations";
import styles from "./manufacturer-workspace.module.css";

export type DirectorySection =
  | "general"
  | "addresses"
  | "contacts"
  | "brands"
  | "makers"
  | "articles"
  | "support"
  | "documents"
  | "media";
const sectionLabels = {
  general: { de: "Allgemein", en: "General" },
  addresses: { de: "Adressen", en: "Addresses" },
  contacts: { de: "Kontakte", en: "Contacts" },
  brands: { de: "Marken", en: "Brands" },
  makers: { de: "Hersteller", en: "Manufacturers" },
  articles: { de: "Artikel", en: "Items" },
  support: { de: "Support und Garantie", en: "Support and warranty" },
  media: { de: "Medien und Versionen", en: "Media and versions" },
  documents: { de: "Dokumente", en: "Documents" },
} satisfies Record<DirectorySection, Record<Locale, string>>;

export function directorySections(
  kind: DirectoryKind,
  full: boolean,
  locale: Locale,
) {
  const keys: DirectorySection[] =
    kind === "brands"
      ? ["general", "makers", "articles", "media"]
      : full
        ? [
            "general",
            "addresses",
            "contacts",
            "brands",
            "articles",
            "support",
            "documents",
            "media",
          ]
        : ["general", "contacts", "brands", "articles", "documents", "media"];
  return keys.map((id) => ({ id, label: sectionLabels[id][locale] }));
}

export function DirectoryBadge({
  active,
  locale,
}: {
  active: boolean;
  locale: Locale;
}) {
  return (
    <Badge tone={active ? "success" : "neutral"}>
      {active
        ? locale === "de"
          ? "Aktiv"
          : "Active"
        : locale === "de"
          ? "Inaktiv"
          : "Inactive"}
    </Badge>
  );
}

function GeneralFields({
  base,
  projectId,
  record,
  draft,
  kind,
  write,
  locale,
  reload,
}: {
  base: string;
  projectId: string;
  record: DirectoryRecord;
  draft: DirectoryDraft;
  kind: DirectoryKind;
  write: boolean;
  locale: Locale;
  reload: () => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const [archive, setArchive] = useState(false);
  const original = record;
  const detail = draft.detail ?? record;
  const statusId = useId();
  const linkedArticles = `${inventoryHref(projectId)}?${kind === "manufacturers" ? "manufacturerId" : "brandId"}=${encodeURIComponent(record.id)}`;
  const formatDate = (value: string) =>
    new Date(value).toLocaleDateString(locale);

  return (
    <div className={styles.stack}>
      {"partnerId" in detail ? (
        <div>
          <strong>{L("Geschäftspartner", "Business partner")}</strong>
          <p>{detail.partnerName}</p>
        </div>
      ) : null}
      {write ? (
        <div className={styles.formGrid}>
          {"partnerId" in detail ? (
            <TextField
              label={L("Anzeigename", "Display name")}
              value={detail.displayName ?? ""}
              limit={160}
              onChange={(value) => draft.set("displayName", value || null)}
            />
          ) : (
            <TextField
              label={L("Markenname", "Brand name")}
              value={detail.name}
              limit={160}
              required
              onChange={(value) => draft.set("name", value)}
            />
          )}
          <TextField
            label={L("Website", "Website")}
            value={detail.website ?? ""}
            limit={500}
            type="url"
            onChange={(value) => draft.set("website", value || null)}
          />
          <div className={styles.field}>
            <label htmlFor={statusId} className="field-label">
              {L("Status", "Status")}
            </label>
            <select
              className="input"
              id={statusId}
              value={String(detail.active)}
              onChange={(event) => {
                if (event.currentTarget.value === "false" && original.active)
                  setArchive(true);
                else draft.set("active", event.currentTarget.value === "true");
              }}
            >
              <option value="true">{L("Aktiv", "Active")}</option>
              <option value="false">{L("Inaktiv", "Inactive")}</option>
            </select>
          </div>
          {"partnerId" in detail ? (
            <ResponsibleMember
              base={base}
              locale={locale}
              write={write}
              value={detail.responsibleUserId}
              onChange={(id) => draft.set("responsibleUserId", id)}
            />
          ) : (
            <PartnerPicker
              base={base}
              locale={locale}
              label={L("Markeninhaber", "Brand owner")}
              name={
                "ownerName" in original &&
                original.ownerPartnerId === detail.ownerPartnerId
                  ? original.ownerName
                  : draft.ownerLabel
              }
              value={detail.ownerPartnerId}
              onChange={(partner) =>
                draft.set("ownerPartnerId", partner?.id ?? null, partner?.name)
              }
            />
          )}
        </div>
      ) : (
        <dl className={styles.facts}>
          <div>
            <dt>{L("Website", "Website")}</dt>
            <dd>{detail.website ?? "—"}</dd>
          </div>
          <div>
            <dt>{L("Status", "Status")}</dt>
            <dd>
              <DirectoryBadge active={detail.active} locale={locale} />
            </dd>
          </div>
          {"ownerName" in detail && (
            <div>
              <dt>{L("Markeninhaber", "Brand owner")}</dt>
              <dd>{detail.ownerName ?? "—"}</dd>
            </div>
          )}
          {"responsibleUserId" in detail && (
            <ResponsibleMember
              base={base}
              locale={locale}
              write={false}
              value={detail.responsibleUserId}
              onChange={() => {}}
            />
          )}
        </dl>
      )}
      {write ? (
        <TextField
          label={L("Beschreibung", "Description")}
          value={detail.description ?? ""}
          limit={4000}
          multiline
          onChange={(value) => draft.set("description", value || null)}
        />
      ) : (
        detail.description && (
          <p className={styles.description}>{detail.description}</p>
        )
      )}
      <dl className={styles.facts}>
        <div>
          <dt>{L("Erstellt", "Created")}</dt>
          <dd>{formatDate(record.createdAt)}</dd>
        </div>
        <div>
          <dt>{L("Geändert", "Updated")}</dt>
          <dd>{formatDate(record.updatedAt)}</dd>
        </div>
      </dl>
      <LogoEditor
        record={record}
        path={recordPath(base, kind, record.id)}
        write={write}
        disabled={draft.dirty || draft.saving}
        locale={locale}
        onChanged={reload}
      />
      {write && draft.dirty && (
        <p className={styles.muted}>
          {L(
            "Speichere deine Änderungen vor dem Hochladen eines Logos.",
            "Save your edits before uploading a logo.",
          )}
        </p>
      )}
      {archive && (
        <Modal
          title={
            kind === "manufacturers"
              ? L("Hersteller deaktivieren?", "Deactivate manufacturer?")
              : L("Marke deaktivieren?", "Deactivate brand?")
          }
          onClose={() => setArchive(false)}
        >
          <div className={styles.stack}>
            <p>
              {L(
                `${original.articleCount} zugeordnete Artikel behalten den Verweis. Für neue Zuordnungen steht der Eintrag erst nach einer Reaktivierung wieder zur Verfügung.`,
                `${original.articleCount} linked items keep their reference. Reactivate this record to use it for new assignments.`,
              )}
            </p>
            {kind === "manufacturers" && (
              <p>
                {L(
                  "Die übrigen Rollen des Geschäftspartners bleiben aktiv.",
                  "Other roles of the business partner stay available.",
                )}
              </p>
            )}
            {original.articleCount > 0 && (
              <Link href={linkedArticles}>
                {L("Betroffene Artikel anzeigen", "Show affected items")}
              </Link>
            )}
            <div className={styles.actions}>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  draft.set("active", false);
                  setArchive(false);
                }}
              >
                {L("Deaktivierung vormerken", "Mark inactive")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setArchive(false)}
              >
                {L("Abbrechen", "Cancel")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function DirectoryEditor({
  base,
  projectId,
  kind,
  locale,
  record,
  draft,
  section,
  write,
  reload,
}: {
  base: string;
  projectId: string;
  kind: DirectoryKind;
  locale: Locale;
  record: DirectoryRecord;
  draft: DirectoryDraft;
  section: DirectorySection;
  write: boolean;
  reload: () => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const detail = draft.detail ?? record;
  const isManufacturer = "partnerId" in detail && "partnerId" in record;
  const ownerPath = recordPath(base, kind, record.id);
  return (
    <div className={styles.stack}>
      {draft.error && (
        <Alert kind="error">
          <p>{draft.error}</p>
          {draft.conflicted && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                draft.discard();
                reload();
              }}
            >
              {L(
                "Entwurf verwerfen und aktuellen Stand laden",
                "Discard draft and reload current record",
              )}
            </Button>
          )}
        </Alert>
      )}
      <fieldset className={styles.editorFields} disabled={draft.saving}>
        {section === "general" && (
          <GeneralFields
            {...{ base, projectId, record, draft, kind, write, locale, reload }}
          />
        )}
        {section === "addresses" && isManufacturer && (
          <AddressFields
            addresses={detail.addresses}
            write={write}
            locale={locale}
            onChange={(rows) => draft.set("addresses", rows)}
          />
        )}
        {section === "contacts" && isManufacturer && (
          <ContactFields
            contacts={detail.contacts}
            write={write}
            locale={locale}
            onChange={(rows) => draft.set("contacts", rows)}
          />
        )}
        {section === "brands" && isManufacturer && (
          <DirectoryLinks
            base={base}
            projectId={projectId}
            recordId={record.id}
            target="brands"
            ids={detail.brandIds}
            persisted={record.brandIds}
            locale={locale}
            write={write}
            onChange={(ids) => draft.set("brandIds", ids)}
          />
        )}
        {section === "makers" &&
          "manufacturerIds" in detail &&
          "manufacturerIds" in record && (
            <DirectoryLinks
              base={base}
              projectId={projectId}
              recordId={record.id}
              target="manufacturers"
              ids={detail.manufacturerIds}
              persisted={record.manufacturerIds}
              locale={locale}
              write={write}
              onChange={(ids) => draft.set("manufacturerIds", ids)}
            />
          )}
        {section === "articles" && (
          <LinkedArticles
            {...{ base, projectId, kind, locale }}
            id={record.id}
          />
        )}
        {section === "support" && isManufacturer && (
          <>
            <section
              className={styles.stack}
              aria-label={L("Supportkontakte", "Support contacts")}
            >
              <h3>{L("Supportkontakte", "Support contacts")}</h3>
              <ContactFields
                contacts={detail.contacts}
                write={write}
                locale={locale}
                support
                onChange={(rows) => draft.set("contacts", rows)}
              />
            </section>
            <ManufacturerDocuments
              ownerPath={ownerPath}
              version={record.version}
              write={write}
              disabled={draft.dirty}
              locale={locale}
              onChanged={reload}
              warranty
            />
          </>
        )}
        {section === "media" && (
          <MediaPanel base={base} owner={kind} id={record.id} locale={locale} view="all" write={write} onChanged={reload} />
        )}
        {section === "documents" && isManufacturer && (
          <ManufacturerDocuments
            ownerPath={ownerPath}
            version={record.version}
            write={write}
            disabled={draft.dirty}
            locale={locale}
            onChanged={reload}
          />
        )}
      </fieldset>
      {write && draft.dirty && (
        <div className={styles.actions}>
          <Button
            type="button"
            disabled={draft.saving || draft.conflicted}
            onClick={() => void draft.save()}
          >
            {draft.saving
              ? L("Wird gespeichert …", "Saving…")
              : L("Änderungen speichern", "Save changes")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={draft.saving}
            onClick={draft.discard}
          >
            {L("Verwerfen", "Discard")}
          </Button>
        </div>
      )}
    </div>
  );
}

export function CreateDirectoryDialog({
  base,
  kind,
  locale,
  onClose,
  onCreated,
}: {
  base: string;
  kind: DirectoryKind;
  locale: Locale;
  onClose: () => void;
  onCreated: (record: DirectoryRecord) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [partner, setPartner] = useState<IdentityChoice | null>(null);
  const [name, setName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const manufacturer = kind === "manufacturers";
  const canSave =
    manufacturer && mode === "existing"
      ? Boolean(partner)
      : Boolean(name.trim());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canSave) return;
    setError(null);
    setBusy(true);
    try {
      const body = manufacturer
        ? {
            ...(mode === "existing" && partner
              ? { partnerId: partner.id }
              : {
                  partnerName: name.trim(),
                  ...(confirm && { confirmDistinctPartner: true }),
                }),
            ...(displayName.trim() && { displayName: displayName.trim() }),
          }
        : { name: name.trim(), ...(partner && { ownerPartnerId: partner.id }) };
      onCreated(await post<DirectoryRecord>(`${base}/${kind}`, body));
    } catch (reason) {
      setError(directoryError(reason, locale));
      setConflict(
        reason instanceof ApiError && reason.code === "PARTNER_NAME_CONFLICT",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={
        manufacturer
          ? L("Hersteller anlegen", "Create manufacturer")
          : L("Marke anlegen", "Create brand")
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form className={styles.stack} onSubmit={(event) => void submit(event)}>
        <fieldset className={styles.editorFields} disabled={busy}>
          {manufacturer ? (
            <>
              <div className={styles.field}>
                <label className="field-label" htmlFor={id}>
                  {L("Partneridentität", "Business partner identity")}
                </label>
                <select
                  id={id}
                  className="input"
                  value={mode}
                  onChange={(event) => {
                    setMode(event.currentTarget.value as typeof mode);
                    setConfirm(false);
                    setError(null);
                  }}
                >
                  <option value="existing">
                    {L(
                      "Vorhandenen Geschäftspartner verwenden",
                      "Use an existing business partner",
                    )}
                  </option>
                  <option value="new">
                    {L(
                      "Neuen Geschäftspartner anlegen",
                      "Create a new business partner",
                    )}
                  </option>
                </select>
              </div>
              {mode === "existing" ? (
                <PartnerPicker
                  base={base}
                  locale={locale}
                  value={partner?.id ?? null}
                  name={partner?.name}
                  onChange={setPartner}
                  required
                  label={L("Geschäftspartner", "Business partner")}
                />
              ) : (
                <>
                  <TextField
                    label={L("Firmenname", "Company name")}
                    value={name}
                    onChange={(value) => {
                      setName(value);
                      setConfirm(false);
                      setConflict(false);
                    }}
                    limit={160}
                    required
                  />
                  {conflict && (
                    <label className={styles.check}>
                      <input
                        type="checkbox"
                        checked={confirm}
                        onChange={(event) =>
                          setConfirm(event.currentTarget.checked)
                        }
                      />
                      {L(
                        "Dies ist ein eigenständiges Unternehmen.",
                        "This is a distinct company.",
                      )}
                    </label>
                  )}
                </>
              )}
              <TextField
                label={L("Anzeigename", "Display name")}
                value={displayName}
                limit={160}
                onChange={setDisplayName}
              />
            </>
          ) : (
            <>
              <TextField
                label={L("Markenname", "Brand name")}
                value={name}
                onChange={setName}
                limit={160}
                required
              />
              <PartnerPicker
                base={base}
                locale={locale}
                value={partner?.id ?? null}
                name={partner?.name}
                onChange={setPartner}
                label={L("Markeninhaber", "Brand owner")}
              />
            </>
          )}
        </fieldset>
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={!canSave || busy}>
            {L("Anlegen", "Create")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={onClose}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
