"use client";

import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Button, Modal } from "@/components/ui/primitives";

export function OrderTechnicalDetails({
  id,
  reference,
}: {
  id: string;
  reference: string;
}) {
  const { locale } = useWorkspace();
  const [open, setOpen] = useState(false);
  const title = locale === "de" ? "Technische Details" : "Technical details";
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {title}
      </Button>
      {open && (
        <Modal title={title} onClose={() => setOpen(false)}>
          <dl className="record-detail min-w-0">
            <div>
              <dt>{locale === "de" ? "Technische ID" : "Technical ID"}</dt>
              <dd>
                <code className="select-all [overflow-wrap:anywhere]">
                  {id}
                </code>
              </dd>
            </div>
            <div>
              <dt>
                {locale === "de"
                  ? "Bisherige Entwurfsreferenz"
                  : "Legacy draft reference"}
              </dt>
              <dd>
                <code className="select-all [overflow-wrap:anywhere]">
                  {reference}
                </code>
              </dd>
            </div>
          </dl>
        </Modal>
      )}
    </>
  );
}
