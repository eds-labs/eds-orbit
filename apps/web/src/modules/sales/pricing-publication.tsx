"use client";

import { FormActions } from "@/platform/ui/layout-patterns";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Input, Modal } from "@/components/ui/primitives";
import { ApiError, post, useResource } from "@/lib/api";
import type { SalesPricingDraftRevision } from "../../../../../packages/schemas/src/sales-pricing-drafts";
import {
  salesPricingPublicationPreview,
  salesPricingPublicationPreviewInput,
  salesPricingPublicationReceipt,
  salesPricingPublicationState,
} from "../../../../../packages/schemas/src/sales-pricing-publications";
import type { z } from "zod";
import {
  pricingDraftAmount,
  pricingDraftError,
  pricingDraftLabel,
  type PricingLocalize,
} from "./pricing-draft-editor";
import { PricingField } from "./pricing-editors";

type Selected = { row: SalesPricingDraftRevision; active: boolean };

type Publication = z.output<typeof salesPricingPublicationState>;
type Review = z.output<typeof salesPricingPublicationPreview> & {
  requestId: string;
};

const selectionLimit = 50;

export function usePricingPublication(path: string, owner: boolean) {
  const resource = useResource<Publication>(path);
  const state =
    resource.path === path && !resource.error ? resource.data : null;
  const [selection, setSelection] = useState<Selected[]>([]);
  function remove(draftId: string) {
    setSelection((items) => items.filter(({ row }) => row.draftId !== draftId));
  }
  function select(row: SalesPricingDraftRevision, active: boolean) {
    if (!owner || !state) return;
    setSelection((items) => {
      const current = items.find((item) => item.row.draftId === row.draftId);
      if (current) {
        if (current.row.version === row.version && current.active === active)
          return items.filter((item) => item !== current);
        return items.map((item) => (item === current ? { row, active } : item));
      }
      return items.length < selectionLimit
        ? [...items, { row, active }]
        : items;
    });
  }
  return {
    path,
    state,
    owner,
    selection,
    limit: selectionLimit,
    failed: resource.errorPath === path && resource.error,
    refresh: resource.refresh,
    activeVersion(id: string) {
      return state?.entries.find(({ draftId }) => draftId === id)?.draftVersion;
    },
    remove,
    select,
    clear: () => setSelection([]),
  };
}

export type PricingPublication = ReturnType<typeof usePricingPublication>;

function selectionLabel(row: SalesPricingDraftRevision) {
  const { value, labels } = row;
  switch (value.kind) {
    case "derivation":
      return [
        labels?.list ?? value.listId,
        labels?.referenceList ?? value.referenceListId,
        pricingDraftAmount(value),
      ].join(" · ");
    case "customerDiscountGroup":
    case "articleDiscountGroup":
      return `${value.code} · ${value.name}`;
    case "customerDiscountMembership":
      return `${labels?.customer ?? value.customerId} · ${labels?.customerGroup ?? value.groupId}`;
    case "articleDiscountMembership":
      return `${labels?.article ?? value.articleId} · ${labels?.articleGroup ?? value.groupId}`;
    case "matrix":
      return [
        labels?.customerGroup ?? value.customerGroupId,
        labels?.articleGroup ?? value.articleGroupId,
        pricingDraftAmount(value),
      ].join(" · ");
  }
}

export function PricingPublicationPanel({
  publication,
  L,
}: {
  publication: PricingPublication;
  L: PricingLocalize;
}) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<number>();
  const restoreFocus = useRef<Publication | "published" | null>(null);
  const review = useRef<HTMLButtonElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = restoreFocus.current;
    if (open || !previous) return;
    if (
      previous !== "published" &&
      (publication.state === previous ||
        (!publication.state && !publication.failed))
    )
      return;
    const frame = requestAnimationFrame(() => {
      const trigger = review.current;
      const target = trigger?.disabled
        ? retry.current
        : (trigger ?? status.current);
      if (!target) return;
      target.focus();
      if (document.activeElement === target) restoreFocus.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [open, publication.state, publication.failed]);

  if (!publication.owner) return null;
  return (
    <>
      {notice !== undefined && (
        <div ref={status} tabIndex={-1}>
          <Alert kind="success">
            {L(
              `Preisfreigabe ${notice} gespeichert.`,
              `Pricing release ${notice} saved.`,
            )}
          </Alert>
        </div>
      )}
      {publication.failed && (
        <div className="my-[var(--ods-space-12)] flex flex-wrap items-center gap-ods-8">
          <Alert kind="error">
            {L(
              "Die Preisfreigabe konnte nicht geladen werden.",
              "The pricing release could not be loaded.",
            )}
          </Alert>
          <Button
            ref={retry}
            type="button"
            variant="outline"
            onClick={publication.refresh}
          >
            {L("Preisfreigabe erneut laden", "Reload pricing release")}
          </Button>
        </div>
      )}
      {publication.selection.length > 0 && (
        <section
          className="my-[var(--ods-space-12)] grid gap-ods-8 rounded-ods-control border border-border p-[var(--ods-space-12)]"
          aria-label={L(
            "Auswahl für Preisfreigabe",
            "Pricing release selection",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-ods-8">
            <p className="text-ods-label" role="status">
              {L(
                `${publication.selection.length} Änderungen zur Freigabe ausgewählt.`,
                `${publication.selection.length} changes selected for release.`,
              )}
            </p>
            <div className="flex flex-wrap gap-ods-8">
              <Button type="button" variant="ghost" onClick={publication.clear}>
                {L("Auswahl leeren", "Clear selection")}
              </Button>
              <Button
                type="button"
                ref={review}
                disabled={!publication.state}
                onClick={() => setOpen(true)}
              >
                {L("Preisfreigabe prüfen", "Review pricing release")}
              </Button>
            </div>
          </div>
          {publication.selection.length === publication.limit && (
            <p className="text-ods-label text-ods-muted-text">
              {L(
                "Eine Freigabe kann bis zu 50 Änderungen enthalten.",
                "A release can include up to 50 changes.",
              )}
            </p>
          )}
        </section>
      )}
      {open && publication.state && (
        <PublicationDialog
          publication={publication}
          expectedVersion={publication.state.version}
          L={L}
          onClose={() => {
            restoreFocus.current = publication.state;
            setOpen(false);
            publication.refresh();
          }}
          onPublish={(version) => {
            restoreFocus.current = "published";
            setNotice(version);
            setOpen(false);
            publication.clear();
            publication.refresh();
          }}
        />
      )}
    </>
  );
}

function PublicationDialog({
  publication,
  expectedVersion,
  L,
  onClose,
  onPublish,
}: {
  publication: PricingPublication;
  expectedVersion: number | null;
  L: PricingLocalize;
  onClose: () => void;
  onPublish: (version: number) => void;
}) {
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const reasonField = useRef<HTMLInputElement>(null);
  const publishButton = useRef<HTMLButtonElement>(null);
  const publishAttempted = useRef(false);

  useEffect(() => {
    if (review) publishButton.current?.focus();
  }, [review]);

  function changeReview() {
    setReview(undefined);
    setError("");
  }
  function close() {
    if (!lock.current) onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !publication.selection.length) return;
    const explanation = reason.trim();
    if (!explanation) {
      reasonField.current?.focus();
      return;
    }
    const input = {
      expectedVersion,
      reason: explanation,
      entries: publication.selection.map(({ row, active }) => ({
        draftId: row.draftId,
        expectedDraftVersion: row.version,
        active,
      })),
    };
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (review) {
        publishAttempted.current = true;
        const result = salesPricingPublicationReceipt.parse(
          await post<unknown>(publication.path, review),
        );
        onPublish(result.version);
      } else {
        const prepared = salesPricingPublicationPreview.parse(
          await post<unknown>(
            `${publication.path}/preview`,
            salesPricingPublicationPreviewInput.parse(input),
          ),
        );
        setReview({ ...prepared, requestId: crypto.randomUUID() });
      }
    } catch (problem) {
      if (problem instanceof ApiError) {
        if (problem.code === "SALES_PRICING_PUBLICATION_DEPENDENCY_REQUIRED") {
          setError(
            L(
              "Wähle auch die zugehörigen Gruppen oder die abhängigen Regeln aus.",
              "Select the related groups or dependent rules as well.",
            ),
          );
          return;
        }
        if (
          problem.code === "VERSION_CONFLICT" ||
          problem.code.endsWith("STALE_PREVIEW")
        ) {
          setError(
            L(
              "Die Freigabe oder eine ausgewählte Version hat sich geändert. Schließe die Prüfung, lade die aktuelle Freigabe und wähle die Versionen erneut aus.",
              "The release or a selected revision changed. Close this review, reload the current release and select the revisions again.",
            ),
          );
          return;
        }
      }
      setError(pricingDraftError(problem, L));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal title={L("Preisfreigabe", "Pricing release")} onClose={close} wide>
      <form
        className="grid min-w-0 gap-ods-16"
        onSubmit={(event) => void submit(event)}
      >
        <ul className="grid min-w-0 gap-ods-8">
          {publication.selection.map(({ row, active }) => (
            <li
              key={row.draftId}
              className="flex flex-wrap items-start justify-between gap-ods-8 rounded-ods-control border border-border p-[var(--ods-space-12)]"
            >
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <p className="[font-weight:var(--ods-weight-medium)]">{selectionLabel(row)}</p>
                <p className="text-ods-label text-ods-muted-text">
                  {pricingDraftLabel(row.value.kind, L)} ·{" "}
                  {L("Version", "Revision")} {row.version} ·{" "}
                  {active
                    ? L("Aktivieren", "Activate")
                    : L("Deaktivieren", "Deactivate")}
                </p>
              </div>
              {!review && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    publication.remove(row.draftId);
                    changeReview();
                  }}
                >
                  {L("Entfernen", "Remove")}
                </Button>
              )}
            </li>
          ))}
        </ul>
        <PricingField name={L("Begründung zur Freigabe", "Release reason")}>
          <Input
            ref={reasonField}
            required
            disabled={busy || Boolean(review)}
            maxLength={300}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              changeReview();
            }}
          />
        </PricingField>
        {review && !error && (
          <Alert kind="success">
            {L(
              "Die ausgewählten Versionen sind geprüft. Die Freigabe gilt für neue Preisentscheidungen.",
              "The selected revisions passed validation. The release applies to new price decisions.",
            )}
          </Alert>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <FormActions>
          {review && !publishAttempted.current && (
            <Button type="button" variant="outline" onClick={changeReview}>
              {L(
                "Begründung oder Auswahl ändern",
                "Change reason or selection",
              )}
            </Button>
          )}
          <Button type="button" variant="ghost" disabled={busy} onClick={close}>
            {L("Schließen", "Close")}
          </Button>
          <Button
            ref={publishButton}
            type="submit"
            disabled={busy || !reason.trim() || !publication.selection.length}
          >
            {review
              ? L("Geprüfte Versionen freigeben", "Publish reviewed revisions")
              : L("Auswahl prüfen", "Validate selection")}
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}
