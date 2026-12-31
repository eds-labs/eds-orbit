"use client";

import { Plus } from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useWorkspace } from "@/components/workspace-context";
import { Button } from "@/components/ui/primitives";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import type { OfferContext } from "../../../../../packages/schemas/src/sales-offer-context";
import { useFinanceAccess } from "./access";
import { CustomerCreateDialog } from "./customer-create-dialog";

type CustomerChoice = OfferContext["customers"][number];

export function ContextualCustomerCreate({
  onSelected,
  selectionRef,
  initialName,
  disabled,
}: {
  onSelected: (customer: CustomerChoice) => void;
  selectionRef: RefObject<HTMLElement | null>;
  initialName?: string;
  disabled?: boolean;
}) {
  const { project, locale } = useWorkspace();
  const { modules } = useShell();
  const { write } = useFinanceAccess();
  const crm = modules.find((module) => module.id === "crm");
  const sales = modules.find((module) => module.id === "sales");
  const allowed =
    Boolean(sales && moduleUsable(sales) && write) &&
    Boolean(
      crm?.access && moduleUsable(crm) && accessReaches(crm.access, "editor"),
    );
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const L = (de: string, en: string) => (locale === "de" ? de : en);

  function close() {
    setOpen(false);
    requestAnimationFrame(() =>
      (selectionRef.current ?? trigger.current)?.focus(),
    );
  }

  return (
    <>
      {allowed && (
        <Button
          ref={trigger}
          type="button"
          variant="outline"
          size="sm"
          className="min-h-[var(--ods-mobile-touch-target)] self-end"
          data-testid="sales-create-customer"
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          <Plus aria-hidden="true" size={16} />
          {L("Kunde anlegen", "Create customer")}
        </Button>
      )}
      {open &&
        // The owning form is separate from the Sales draft, including events.
        createPortal(
          <div
            onChange={(event) => event.stopPropagation()}
            onSubmit={(event) => event.stopPropagation()}
          >
            <CustomerCreateDialog
              base={`/projects/${encodeURIComponent(project.id)}/sales`}
              preselectedPartner={null}
              contextual
              initialName={initialName}
              onClose={close}
              onOpen={(customerId, created, existing) => {
                const details = created ?? existing?.profile;
                const name = created?.name ?? existing?.name;
                if (!details || !name) return;
                onSelected({
                  customerId,
                  companyId: null,
                  name,
                  number: details.number,
                  formattedNumber: details.formattedNumber ?? null,
                });
                close();
              }}
              L={L}
            />
          </div>,
          document.body,
        )}
    </>
  );
}
