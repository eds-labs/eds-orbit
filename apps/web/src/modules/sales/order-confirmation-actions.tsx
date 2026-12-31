"use client";

import { FormActions } from "@/platform/ui/layout-patterns";

import { useRouter } from "next/navigation";
import { taxDocumentMessage } from "./document-tax-fields";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Loading, Modal, Select } from "@/components/ui/primitives";
import { ApiError, post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import type {
  SalesOrderConfirmation,
  SalesOrderConfirmationIssuers,
} from "../../../../../packages/schemas/src/sales-order-confirmation";
import type { SalesOrderReleasePreview } from "../../../../../packages/schemas/src/sales-order-release";
import { EarlyPaymentDiscountFields } from "@/platform/ui/early-payment-discount";
import { DeliveryDetailsReadout } from "./delivery-details";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities";
import { financePath } from "./api";
import {
  DiscountApprovalControls,
  DiscountApprovalStatus,
} from "./discount-approval";
import { orderRecordReference } from "./order-reference";
import { OrderProcessStatus } from "./order-process-profile";
import { useSalesWork } from "./work-tabs";
import { saleStockReferenceErrors } from "./offer-draft";

type Action = "release" | "confirm";
type DestinationKind = "" | "delivery" | "pickup" | "service";
type Localize = (de: string, en: string) => string;

const destinationLabels = {
  delivery: ["Lieferung", "Delivery"],
  pickup: ["Abholung", "Pickup"],
  service: ["Dienstleistung", "Service"],
} as const;
const notDirtyOnServer = () => false;

const labels = {
  draftChanged: [
    "Der Entwurf wurde geändert. Lade die aktuelle Fassung und prüfe sie vor der Freigabe.",
    "The draft changed. Reload and review the current revision before releasing it.",
  ],
  orderChanged: [
    "Der Auftrag wurde geändert. Lade die aktuelle Fassung erneut.",
    "The order changed. Reload its current revision.",
  ],
  unavailable: [
    "Du hast keinen Zugriff mehr auf diese Aktion.",
    "You no longer have permission for this action.",
  ],
  customer: [
    "Der ausgewählte Kunde ist für neue Aufträge nicht zugelassen.",
    "The selected customer is not eligible for new orders.",
  ],
  address: [
    "Prüfe die Auftragsadresse und die gewählte Erfüllungsart.",
    "Review the order address and the selected fulfillment method.",
  ],
  issuer: [
    "Die gewählte Ausstellerfassung ist nicht verfügbar.",
    "The selected issuer release is unavailable.",
  ],
  approvalChanged: [
    "Die Freigabedaten haben sich geändert. Prüfe die aktualisierte Vorschau und bestätige erneut.",
    "The release details changed. Review the refreshed preview and confirm again.",
  ],
  unsupportedOrderText: [
    "Der Auftrag enthält Zeichen, die im PDF nicht dargestellt werden können. Passe die Belegtexte vor der Freigabe an.",
    "Some order text cannot be rendered in the PDF. Edit the document text before releasing the order.",
  ],
  unsupportedConfirmationText: [
    "Die Bestätigung enthält Zeichen, die im PDF nicht dargestellt werden können. Prüfe die freigegebene Ausstellerfassung und die Belegtexte.",
    "Some confirmation text cannot be rendered in the PDF. Review the issuer release and the order text.",
  ],
  archived: [
    "Für diese Auftragsrevision wurde bereits eine Bestätigung ausgestellt.",
    "This order revision already has an issued confirmation.",
  ],
} as const;

const knownErrors: Record<string, readonly [string, string]> = {
  ...saleStockReferenceErrors,
  FORBIDDEN: labels.unavailable,
  MODULE_DISABLED: labels.unavailable,
  SALES_ORDER_DRAFT_CONFLICT: labels.draftChanged,
  ORDER_VERSION_CONFLICT: labels.orderChanged,
  SALES_ORDER_CONFIRMATION_REVISION_CONFLICT: labels.orderChanged,
  CUSTOMER_PROFILE_ARCHIVED: labels.customer,
  CUSTOMER_NOT_ELIGIBLE: labels.customer,
  ORDER_CUSTOMER_CHANGED: labels.customer,
  SALES_ORDER_RELEASE_ADDRESS_INVALID: labels.address,
  SALES_ORDER_RELEASE_DESTINATION_INVALID: labels.address,
  ORDER_PHYSICAL_DESTINATION_REQUIRED: labels.address,
  ISSUER_RELEASE_NOT_FOUND: labels.issuer,
  ISSUER_INCOMPLETE: labels.issuer,
  SALES_ORDER_CONFIRMATION_ALREADY_ISSUED: labels.archived,
  RETRY_CONFLICT: labels.archived,
  ORDER_RELEASE_RETRY_CONFLICT: labels.orderChanged,
  ORDER_ALREADY_RELEASED: labels.orderChanged,
  ORDER_RELEASE_APPROVAL_CHANGED: labels.approvalChanged,
  ORDER_TEXT_PDF_UNSUPPORTED: labels.unsupportedOrderText,
  ORDER_CONFIRMATION_PDF_CHARACTER_UNSUPPORTED:
    labels.unsupportedConfirmationText,
};

export function OrderConfirmationActions({
  record,
  confirmationHref,
  canWrite,
  onChange,
}: {
  record: SalesRecord;
  confirmationHref: (id: string, navigation?: boolean) => string;
  canWrite: boolean;
  onChange: () => void;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const router = useRouter();
  const work = useSalesWork();
  const key = `order:${record.id}`;
  const dirty = useSyncExternalStore(
    work.subscribe,
    () =>
      work.tabs().some((tab) => tab.key === key && (tab.dirty || tab.saving)),
    notDirtyOnServer,
  );
  const [dialog, setDialog] = useState<Action | null>(null);
  const [confirmationRevision, setConfirmationRevision] = useState<number>();
  const [reloadRequired, setReloadRequired] = useState(false);
  const [destinationKind, setDestinationKind] = useState<DestinationKind>("");
  const [outdatedHash, setOutdatedHash] = useState<string>();
  const [requestPending, setRequestPending] = useState(false);
  const pending = useRef(false);
  const approvalRequested = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const release = record.release;
  const [completedConfirmation, setCompletedConfirmation] = useState<{
    id: string;
    orderRevision: number;
  }>();
  const archived =
    release?.confirmationId ??
    (completedConfirmation?.orderRevision === release?.revision
      ? completedConfirmation?.id
      : undefined);
  const confirmationOutdated =
    reloadRequired || confirmationRevision !== release?.revision;
  const canIssue = record.lines.some(
    ({ quantity, canceled }) =>
      compareSalesQuantities(quantity, canceled ?? 0) > 0,
  );
  const de = locale === "de";
  const L = (german: string, english: string) => (de ? german : english);
  const isDraft = record.state === "draft" && record.revision !== undefined;
  const standardProfile = !record.processProfile || record.processProfile.kind === "b2b";
  const standardRelease = standardProfile &&
    (!record.discountApproval || record.discountApproval.status === "approved");
  const base = `${financePath(project.id)}/sales`;
  useEffect(() => {
    if (!release) return;
    const tab = work.tabs().find((item) => item.key === key);
    if (tab && !tab.dirty && !tab.saving)
      work.remember({ ...tab, title: record.reference });
  }, [key, record.reference, release, work]);
  const issuerPath =
    dialog === "confirm" && canWrite ? `${base}/confirmation-issuers` : null;
  const issuers = useResource<SalesOrderConfirmationIssuers>(issuerPath);
  const issuerChoices =
    issuerPath && issuers.path === issuerPath
      ? (issuers.data?.items ?? [])
      : [];
  const issuerError =
    issuerPath && issuers.errorPath === issuerPath ? issuers.error : null;

  const query = destinationKind
    ? `?${new URLSearchParams({ destinationKind })}`
    : "";
  const previewPath =
    dialog === "release" && canWrite && !dirty
      ? `${base}/orders/${record.id}/release-preview${query}`
      : null;
  const previewResource = useResource<SalesOrderReleasePreview>(previewPath);
  const preview =
    previewPath &&
    previewResource.path === previewPath &&
    !previewResource.loading
      ? previewResource.data
      : null;
  const previewError =
    previewPath && previewResource.errorPath === previewPath
      ? previewResource.error
      : null;
  const previewTaxError = previewError && taxDocumentMessage(previewError.code, L);
  const previewMessage = knownErrors[previewError?.code ?? ""] ?? [
    "Die Freigabevorschau konnte nicht geladen werden.",
    "Could not load the release preview.",
  ];
  const isStale = Boolean(
    preview && preview.expectedVersion !== record.revision,
  );
  const needsReview = Boolean(preview && preview.approvalHash === outdatedHash);
  const approval =
    preview && isDraft && !isStale && !previewError && !needsReview
      ? preview
      : null;
  const discountApproval = approval?.discountApproval;
  const discountBlocksRelease = Boolean(
    discountApproval && discountApproval.status !== "approved",
  );
  function open(action: Action) {
    setError(null);
    setDestinationKind("");
    setOutdatedHash(undefined);
    setConfirmationRevision(
      action === "confirm" ? release?.revision : undefined,
    );
    setReloadRequired(false);
    setDialog(action);
  }
  function close() {
    if (pending.current) return;
    setDialog(null);
    if (approvalRequested.current) {
      approvalRequested.current = false;
      onChange();
    }
  }

  async function saveAndReleaseDraft(expectedVersion: number, destination: DestinationKind = "") {
    const attempt = work.read<{
      expectedVersion: number; destination: DestinationKind; requestId: string;
    } | null>(key, "savedReleaseAttempt", null);
    const requestId = attempt?.expectedVersion === expectedVersion && attempt.destination === destination
      ? attempt.requestId
      : crypto.randomUUID();
    work.write(key, "savedReleaseAttempt", { expectedVersion, destination, requestId }, null);
    await post(`${base}/order-drafts/save-and-release`, {
      requestId,
      draftId: record.id,
      patch: { expectedVersion },
      ...(destination && { destinationKind: destination }),
    });
    const tab = work.tabs().find((item) => item.key === key);
    if (!tab?.dirty && !tab?.saving) work.reset(key);
  }

  async function releaseSavedDraft() {
    const expectedVersion = record.revision;
    if (!canWrite || !isDraft || expectedVersion === undefined || dirty || pending.current)
      return;
    pending.current = true;
    setRequestPending(true);
    setError(null);
    try {
      await saveAndReleaseDraft(expectedVersion);
      onChange();
    } catch (issue) {
      const known = issue instanceof ApiError && knownErrors[issue.code];
      const taxError = issue instanceof ApiError && taxDocumentMessage(issue.code, L);
      setError(taxError || (known
        ? L(known[0], known[1])
        : issue instanceof ApiError && issue.code.startsWith("SALES_DISCOUNT_")
          ? L(
              "Öffne den Entwurf und prüfe den aktuellen Rabattfreigabestatus.",
              "Open the draft and check the current discount approval status.",
            )
          : L(
              "Die Freigabe ist fehlgeschlagen. Prüfe den Auftrag und versuche es erneut.",
              "The order could not be released. Review it and try again.",
            )));
    } finally {
      pending.current = false;
      setRequestPending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !canWrite ||
      !dialog ||
      pending.current ||
      (dialog === "release" && (dirty || !approval || discountBlocksRelease)) ||
      (dialog === "confirm" && confirmationOutdated)
    )
      return;
    const values = new FormData(event.currentTarget);
    pending.current = true;
    setRequestPending(true);
    setError(null);
    try {
      if (dialog === "release" && approval && standardProfile) {
        await saveAndReleaseDraft(approval.expectedVersion, destinationKind);
      } else if (dialog === "release" && approval) {
        const released = await post<{ id: string; externalKey: string }>(
          `${base}/orders/${record.id}/release`,
          {
            expectedVersion: approval.expectedVersion,
            approvalHash: approval.approvalHash,
            confirmed: true,
            ...(destinationKind && { destinationKind }),
          },
        );
        const tab = work.tabs().find((item) => item.key === key);
        if (tab && !tab.dirty && !tab.saving) {
          work.reset(key);
          work.remember({
            key,
            href: `${hrefOf("sales-record")}?${new URLSearchParams({ kind: "order", id: released.id })}`,
            title: released.externalKey || record.reference,
            dirty: false,
            saving: false,
          });
        }
      } else if (dialog === "confirm" && confirmationRevision !== undefined) {
        const document = await post<SalesOrderConfirmation>(
          `${base}/orders/${record.id}/confirmations`,
          {
            expectedRevision: confirmationRevision,
            issuerReleaseId: values.get("issuerReleaseId"),
            confirmed: true,
          },
        );
        setCompletedConfirmation({
          id: document.id,
          orderRevision: document.orderRevision,
        });
        setDialog(null);
        router.push(confirmationHref(document.id, true));
        return;
      }
      setDialog(null);
      onChange();
    } catch (issue) {
      if (
        dialog === "confirm" &&
        issue instanceof ApiError &&
        ["ORDER_VERSION_CONFLICT", "SALES_ORDER_CONFIRMATION_REVISION_CONFLICT", "SALES_ORDER_CONFIRMATION_ALREADY_ISSUED", "RETRY_CONFLICT"].includes(issue.code)
      ) setReloadRequired(true);
      if (
        issue instanceof ApiError &&
        issue.code === "ORDER_RELEASE_APPROVAL_CHANGED"
      ) {
        setOutdatedHash(approval?.approvalHash);
        previewResource.refresh();
      }
      if (
        issue instanceof ApiError &&
        issue.code.startsWith("SALES_DISCOUNT_")
      ) {
        approvalRequested.current = true;
        previewResource.refresh();
        setError(
          L(
            "Prüfe den aktuellen Rabattfreigabestatus.",
            "Check the current discount approval status.",
          ),
        );
        return;
      }
      const known = issue instanceof ApiError && knownErrors[issue.code];
      const taxError = issue instanceof ApiError && taxDocumentMessage(issue.code, L);
      setError(
        taxError || (known
          ? L(known[0], known[1])
          : L(
              "Die Aktion konnte nicht abgeschlossen werden. Prüfe den Auftrag und versuche es erneut.",
              "Could not complete the action. Review the order and try again.",
            )),
      );
    } finally {
      pending.current = false;
      setRequestPending(false);
    }
  }

  const releaseLabel = L("Auftrag freigeben", "Release order");
  const issueLabel = L(
    "Auftragsbestätigung ausstellen",
    "Issue order confirmation",
  );
  return (
    <>
      {canWrite && isDraft && (
        <div className="work-stack min-w-0">
          <Button
            size="sm"
            type="button"
            disabled={dirty || requestPending}
            onClick={() => standardRelease ? void releaseSavedDraft() : open("release")}
            className="min-h-[var(--ods-mobile-touch-target)] orbit-shell-desktop:min-h-[var(--ods-button-height-small)]"
          >
            {releaseLabel}
          </Button>
          {!dialog && error && <Alert kind="error">{error}</Alert>}
          {dirty && (
            <p className="text-ods-label text-muted-foreground" role="status">
              {L(
                "Speichere oder verwirf deine Änderungen vor der Freigabe.",
                "Save or discard your changes before release.",
              )}
            </p>
          )}
        </div>
      )}
      {canWrite && canIssue && release && !archived && (
        <Button
          size="sm"
          type="button"
          onClick={() => open("confirm")}
          className="min-h-[var(--ods-mobile-touch-target)] orbit-shell-desktop:min-h-[var(--ods-button-height-small)]"
        >
          {issueLabel}
        </Button>
      )}
      {archived && (
        <Button
          asChild
          size="sm"
          variant="outline"
          className="min-h-[var(--ods-mobile-touch-target)] orbit-shell-desktop:min-h-[var(--ods-button-height-small)]"
        >
          <AppLink
            href={confirmationHref(archived)}
            onNavigate={(event) => {
              event.preventDefault();
              router.push(confirmationHref(archived, true));
            }}
          >
            {L("Auftragsbestätigung öffnen", "Open order confirmation")}
          </AppLink>
        </Button>
      )}
      {canWrite && dialog && (
        <Modal
          title={dialog === "release" ? releaseLabel : issueLabel}
          onClose={close}
        >
          <form onSubmit={submit} className="work-stack">
            <p className="min-w-0 [overflow-wrap:anywhere]">
              {orderRecordReference(record)} · {L("Revision", "Revision")}{" "}
              {dialog === "release" ? record.revision : confirmationRevision}
            </p>
            {dialog === "release" ? (
              <>
                <label>
                  {L("Erfüllungsart", "Fulfillment")}
                  <Select
                    density="compact"
                    name="destinationKind"
                    value={destinationKind}
                    disabled={requestPending}
                    onChange={(event) => {
                      setDestinationKind(
                        event.currentTarget.value as DestinationKind,
                      );
                      setOutdatedHash(undefined);
                      setError(null);
                    }}
                  >
                    <option value="">{L("Automatisch", "Automatic")}</option>
                    {Object.entries(destinationLabels).map(
                      ([kind, [german, english]]) => (
                        <option key={kind} value={kind}>
                          {L(german, english)}
                        </option>
                      ),
                    )}
                  </Select>
                </label>
                {isStale ? (
                  <Alert kind="error">
                    <p>{L(labels.draftChanged[0], labels.draftChanged[1])}</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDialog(null);
                        onChange();
                      }}
                    >
                      {L("Auftrag neu laden", "Reload order")}
                    </Button>
                  </Alert>
                ) : previewError || needsReview ? (
                  <Alert kind="error">
                    <p>
                      {needsReview
                        ? L(
                            "Prüfe die aktuellen Freigabedaten erneut.",
                            "Review the current release details again.",
                          )
                        : (previewTaxError || L(previewMessage[0], previewMessage[1]))}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setOutdatedHash(undefined);
                        previewResource.refresh();
                      }}
                    >
                      {L("Erneut versuchen", "Try again")}
                    </Button>
                  </Alert>
                ) : approval ? (
                  <>
                    <ReleasePreview preview={approval} L={L} locale={locale} />
                    {discountApproval && (
                      <DiscountApprovalControls
                        approval={discountApproval}
                        disabled={requestPending || dirty}
                        onRequested={() => {
                          approvalRequested.current = true;
                          previewResource.refresh();
                        }}
                        onRefresh={previewResource.refresh}
                      />
                    )}
                  </>
                ) : (
                  <Loading
                    label={L(
                      "Freigabevorschau wird geladen …",
                      "Loading release preview…",
                    )}
                  />
                )}
              </>
            ) : issuerError ? (
              <Alert kind="error">
                <p>
                  {L(
                    "Aussteller konnten nicht geladen werden.",
                    "Could not load issuers.",
                  )}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={issuers.refresh}
                >
                  {L("Erneut versuchen", "Try again")}
                </Button>
              </Alert>
            ) : issuers.loading || issuers.path !== issuerPath ? (
              <Loading
                label={L("Aussteller werden geladen …", "Loading issuers…")}
              />
            ) : issuerChoices.length === 0 ? (
              <Alert>
                {L(
                  "Für dieses Projekt ist kein freigegebener Aussteller verfügbar.",
                  "No released issuer is available in this project.",
                )}
              </Alert>
            ) : (
              <label>
                {L("Freigegebener Aussteller", "Released issuer")}
                <Select
                  density="compact"
                  name="issuerReleaseId"
                  defaultValue=""
                  required
                  disabled={requestPending}
                >
                  <option value="">
                    {L("Aussteller wählen", "Select issuer")}
                  </option>
                  {issuerChoices.map((issuer) => (
                    <option key={issuer.id} value={issuer.id}>
                      {issuer.legalName} ·{" "}
                      {new Intl.DateTimeFormat(locale, {
                        dateStyle: "medium",
                        timeStyle: "short",
                        timeZone: project.timezone ?? "UTC",
                      }).format(new Date(issuer.releasedAt))}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {error && !(dialog === "confirm" && confirmationOutdated) && (
              <Alert kind="error">{error}</Alert>
            )}
            {dialog === "confirm" && confirmationOutdated && (
                <Alert kind="error">
                  <p>{error ?? L(labels.orderChanged[0], labels.orderChanged[1])}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setDialog(null);
                      onChange();
                    }}
                  >
                    {L("Auftrag neu laden", "Reload order")}
                  </Button>
                </Alert>
              )}
            <FormActions>
              <Button
                type="button"
                variant="outline"
                disabled={requestPending}
                onClick={close}
              >
                {L("Abbrechen", "Cancel")}
              </Button>
              <Button
                type="submit"
                disabled={
                  requestPending ||
                  (dialog === "release"
                    ? dirty || !approval || discountBlocksRelease
                    : !issuerChoices.length || confirmationOutdated)
                }
              >
                {dialog === "release"
                  ? L("Freigabe bestätigen", "Confirm release")
                  : L("Bestätigung ausstellen", "Issue confirmation")}
              </Button>
            </FormActions>
          </form>
        </Modal>
      )}
    </>
  );
}

function ReleasePreview({
  preview,
  L,
  locale,
}: {
  preview: SalesOrderReleasePreview;
  L: Localize;
  locale: "de" | "en";
}) {
  const {
    recipient,
    destination,
    paymentConditions,
    amounts,
    currency,
    businessType,
    promisedDeliveryOn,
  } = preview;
  const [german, english] = destinationLabels[destination.kind];
  const method = paymentConditions?.method;
  const term = paymentConditions?.term;
  const percent = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  });
  const afterDays = (days: number) =>
    days === 0
      ? L("Sofort", "Immediately")
      : days === 1
        ? L("Nach einem Tag", "After one day")
        : L(`Nach ${days} Tagen`, `After ${days} days`);
  return (
    <section
      className="work-stack min-w-0"
      aria-label={L("Freigabevorschau", "Release preview")}
      data-testid="sales-order-release-preview"
    >
      {preview.processProfile && (
        <OrderProcessStatus profile={preview.processProfile} locale={locale} />
      )}
      {preview.discountApproval && (
        <DiscountApprovalStatus
          approval={preview.discountApproval}
          locale={locale}
        />
      )}
      <dl className="record-detail grid min-w-0 gap-ods-16 orbit-shell-desktop:grid-cols-2">
        <div>
          <dt>{L("Empfänger", "Recipient")}</dt>
          <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
            {recipient.name}
            {"\n"}
            {recipient.address}
            {"\n"}
            {recipient.country}
          </dd>
        </div>
        <div>
          <dt>{L("Bestätigte Erfüllungsart", "Resolved fulfillment")}</dt>
          <dd>
            {L(german, english)} · {destination.country}
          </dd>
        </div>
        <div>
          <dt>{L("Geschäftsart", "Business type")}</dt>
          <dd>{businessType}</dd>
        </div>
        {promisedDeliveryOn && (
          <div>
            <dt>{L("Zugesagter Liefertermin", "Promised delivery date")}</dt>
            <dd>
              <time dateTime={promisedDeliveryOn}>{promisedDeliveryOn}</time>
            </dd>
          </div>
        )}
        {method && (
          <div>
            <dt>{L("Zahlungsmethode", "Payment method")}</dt>
            <dd>{method.name}</dd>
          </div>
        )}
        {term && (
          <div>
            <dt>{L("Zahlungsziel", "Payment term")}</dt>
            <dd>
              {term.name} · {afterDays(term.dueDays)}
            </dd>
          </div>
        )}
        {term?.installments && (
          <div>
            <dt>{L("Raten", "Installments")}</dt>
            <dd>
              <ul>
                {term.installments.map(({ days, basisPoints }) => (
                  <li key={days}>
                    {percent.format(basisPoints / 10_000)} · {afterDays(days)}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        )}
        {term?.discount && (
          <EarlyPaymentDiscountFields
            discount={term.discount}
            locale={locale}
          />
        )}
        {amounts.shipping && (
          <div>
            <dt>{L("Versand netto", "Shipping net")}</dt>
            <dd>{amounts.shipping.net} {currency}</dd>
          </div>
        )}
        <div>
          <dt>{L("Netto", "Net")}</dt>
          <dd>
            {amounts.totals.net} {currency}
          </dd>
        </div>
        <div>
          <dt>{L("Brutto", "Gross")}</dt>
          <dd className="[font-weight:var(--ods-weight-semibold)]">
            {amounts.totals.gross} {currency}
          </dd>
        </div>
      </dl>
      <DeliveryDetailsReadout details={preview.deliveryDetails} L={L} />
    </section>
  );
}
