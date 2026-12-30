import { Button } from "@orbit/design-system";
import { useRef, useState } from "react";
import { quantityText, quantityUnits } from "./pack-feedback";

type Position = { lineId: string; itemId: string };
type Trace = {
  traceId: string;
  quantity: string;
  confirmedExpiryDate?: string;
};
type Content = Position & { quantity: string; traces?: Trace[] };
type Piece = { id: string; number?: number; positions: Content[] };
type MoveContents =
  | { kind: "quantity"; quantity: string }
  | { kind: "trace"; traces: Pick<Trace, "traceId" | "quantity">[] };
type Selection = { position: Content; traceId?: string };

export function packPieceNumber(piece: Pick<Piece, "number">, index: number) {
  return piece.number ?? index + 1;
}

export function PackPieceContents({
  piece,
  pieces,
  canMove,
  disabled,
  positionLabel,
  traceLabel,
  onMove,
}: {
  piece: Piece;
  pieces: Piece[];
  canMove: boolean;
  disabled: boolean;
  positionLabel: (position: Position) => string;
  traceLabel: (traceId: string) => string;
  onMove: (
    targetPieceId: string,
    position: Position,
    contents: MoveContents,
    onSuccess: () => void,
  ) => void;
}) {
  const [selection, setSelection] = useState<Selection>();
  const [target, setTarget] = useState("");
  const [amount, setAmount] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const source =
    selection &&
    piece.positions.find(
      (entry) =>
        entry.lineId === selection.position.lineId &&
        entry.itemId === selection.position.itemId,
    );
  const trace = source?.traces?.find(
    (entry) => entry.traceId === selection?.traceId,
  );
  const available = selection?.traceId ? trace?.quantity : source?.quantity;
  const normalized = amount.trim().replace(",", ".");
  const valid =
    !!available &&
    /^\d{1,9}(?:\.\d{1,6})?$/.test(normalized) &&
    quantityUnits(normalized) > 0n &&
    quantityUnits(normalized) <= quantityUnits(available) &&
    (!trace || quantityUnits(normalized) % quantityUnits("1") === 0n);
  const targetExists =
    target !== piece.id && pieces.some(({ id }) => id === target);
  const activeNumber = packPieceNumber(
    piece,
    pieces.findIndex(({ id }) => id === piece.id),
  );
  const allowAction = canMove && pieces.length > 1;

  function selectMove(
    position: Content,
    button: HTMLButtonElement,
    entry?: Trace,
  ) {
    trigger.current = button;
    setSelection({ position, traceId: entry?.traceId });
    setTarget("");
    setAmount(
      quantityText(quantityUnits(entry?.quantity ?? position.quantity)),
    );
  }

  return (
    <section
      className="pack-piece-contents"
      aria-labelledby="pack-piece-contents-title"
    >
      <h3 id="pack-piece-contents-title" ref={heading} tabIndex={-1}>
        Inhalt · Packstück {activeNumber}
      </h3>
      {!piece.positions.length && (
        <p className="pack-quiet">Noch keine Artikel erfasst.</p>
      )}
      {!!piece.positions.length && (
        <ul className="pack-piece-list">
          {piece.positions.map((position) => (
            <li key={`${position.lineId}:${position.itemId}`}>
              <div className="pack-piece-position">
                <strong>
                  {positionLabel(position)} ·{" "}
                  {quantityText(quantityUnits(position.quantity))}
                </strong>
                {position.traces?.map((entry) => (
                  <div className="pack-piece-trace" key={entry.traceId}>
                    <span>
                      {traceLabel(entry.traceId)} ·{" "}
                      {quantityText(quantityUnits(entry.quantity))}
                      {entry.confirmedExpiryDate &&
                        ` · MHD ${entry.confirmedExpiryDate}`}
                    </span>
                    {allowAction && (
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`${traceLabel(entry.traceId)} verschieben`}
                        disabled={disabled}
                        onClick={(event) =>
                          selectMove(position, event.currentTarget, entry)
                        }
                      >
                        Verschieben
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              {allowAction && !position.traces && (
                <Button
                  type="button"
                  variant="outline"
                  aria-label={`${positionLabel(position)} verschieben`}
                  disabled={disabled}
                  onClick={(event) => selectMove(position, event.currentTarget)}
                >
                  Verschieben
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {selection && allowAction && (
        <form
          className="station-actions pack-move-form"
          aria-label="Inhalt verschieben"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || !targetExists || disabled) return;
            const { lineId, itemId } = selection.position;
            onMove(
              target,
              { lineId, itemId },
              trace
                ? {
                    kind: "trace",
                    traces: [{ traceId: trace.traceId, quantity: normalized }],
                  }
                : { kind: "quantity", quantity: normalized },
              () => {
                setSelection(undefined);
                heading.current?.focus();
              },
            );
          }}
        >
          <label>
            Zielpackstück
            <select
              autoFocus
              value={target}
              onChange={(event) => setTarget(event.currentTarget.value)}
            >
              <option value="">Auswählen</option>
              {pieces.map(
                (entry, index) =>
                  entry.id !== piece.id && (
                    <option key={entry.id} value={entry.id}>
                      Packstück {packPieceNumber(entry, index)}
                    </option>
                  ),
              )}
            </select>
          </label>
          <label>
            Menge verschieben
            <input
              inputMode={trace ? "numeric" : "decimal"}
              value={amount}
              maxLength={16}
              aria-invalid={amount !== "" && !valid}
              onChange={(event) => setAmount(event.currentTarget.value)}
            />
          </label>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setSelection(undefined);
              trigger.current?.focus();
            }}
          >
            Abbrechen
          </Button>
          <Button type="submit" disabled={disabled || !valid || !targetExists}>
            Verschieben bestätigen
          </Button>
        </form>
      )}
    </section>
  );
}
