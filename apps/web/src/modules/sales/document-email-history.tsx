"use client";

import { Badge, Button } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import type { SalesOutputSend } from "../../../../../packages/schemas/src/sales-document-output";

const statusLabels = {
  planned: ["Geplant", "Planned", "blue"],
  sent: ["An Anbieter übergeben", "Handed to provider", "success"],
  failed: ["Fehlgeschlagen", "Failed", "danger"],
  unknown: ["E-Mail-Ausgang unklar", "Email outcome unknown", "warning"],
  test: ["Lokaler Testbeleg", "Local test receipt", "neutral"],
} as const;

const failureLabels: Record<string, [string, string]> = {
  EMAIL_BOUNCED: ["Die E-Mail wurde zurückgewiesen.", "The email bounced."],
  EMAIL_NOT_CONNECTED: [
    "Das Absenderpostfach ist nicht mehr verbunden.",
    "The sender mailbox is no longer connected.",
  ],
  EMAIL_REVIEWED_SENDER_CHANGED: [
    "Das geprüfte Absenderpostfach hat sich geändert.",
    "The reviewed sender mailbox changed.",
  ],
};

export function DispatchHistory({
  sends,
  onReconcile,
  pending,
}: {
  sends: SalesOutputSend[];
  onReconcile?: (sendId: string) => void;
  pending?: boolean;
}) {
  const { locale, project } = useWorkspace();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: project.timezone,
  });
  return sends.length ? (
    <ul className="work-stack m-0 list-none p-0">
      {sends.map((send) => {
        const [de, en, tone] = statusLabels[send.status];
        const failure = send.code && failureLabels[send.code];
        const facts = [
          [
            L("Versandreferenz", "Dispatch reference"),
            send.messageId ?? send.resultRef,
          ],
          [L("Absender", "Sender"), send.senderAddress],
          [L("Betreff", "Subject"), send.subject],
          [L("Ausgeführt durch", "Actor"), send.actorId],
          [
            L("Anlage", "Attachment"),
            [
              send.filename,
              send.revision != null
                ? L(`Fassung ${send.revision}`, `Revision ${send.revision}`)
                : undefined,
            ]
              .filter(Boolean)
              .join(" · "),
          ],
          ["SHA-256", send.documentSha256],
        ];
        return (
          <li
            key={send.id}
            data-testid={`sales-document-send-${send.status}`}
            className="min-w-0 rounded-ods-panel border p-ods-12"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-ods-8">
              <Badge tone={tone}>{locale === "de" ? de : en}</Badge>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {send.recipient}
              </span>
              <time dateTime={send.createdAt}>
                {date.format(new Date(send.createdAt))}
              </time>
            </div>
            <dl className="record-detail min-w-0">
              {facts.map(
                ([label, value]) =>
                  value && (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd className="[overflow-wrap:anywhere]">{value}</dd>
                    </div>
                  ),
              )}
              {send.reconciledAt && (
                <div>
                  <dt>{L("Zuletzt abgeglichen", "Last checked")}</dt>
                  <dd>
                    <time dateTime={send.reconciledAt}>
                      {date.format(new Date(send.reconciledAt))}
                    </time>
                  </dd>
                </div>
              )}
            </dl>
            {send.status === "failed" && failure && <p>{L(...failure)}</p>}
            {send.status === "unknown" && (
              <p>
                {locale === "de"
                  ? "Der Versand bleibt gesperrt, bis der Ausgang geklärt ist."
                  : "Email dispatch remains blocked until the outcome is known."}
              </p>
            )}
            {onReconcile &&
              (send.status === "unknown" ||
                send.status === "planned" ||
                send.status === "failed") && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
                  onClick={() => onReconcile(send.id)}
                >
                  {locale === "de"
                    ? "E-Mail-Versandstatus abgleichen"
                    : "Check email status"}
                </Button>
              )}
          </li>
        );
      })}
    </ul>
  ) : (
    <p>
      {locale === "de"
        ? "Für diesen Beleg gibt es noch keinen Versand."
        : "This document has no email dispatch history yet."}
    </p>
  );
}
