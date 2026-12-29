import { invoke } from "@tauri-apps/api/core";
import { Button } from "@orbit/design-system";
import type { HardwareSnapshot } from "@orbit/desktop-core";
import {
  configuredDevice,
  useHardwareSnapshot,
  WedgeCapture,
} from "./hardware-ui";
import { hardwarePorts } from "./native";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { z } from "zod";

const id = z.uuid();
const context = z.object({
  stationName: z.string(),
  warehouseId: id,
  projectId: id,
  stationId: id,
  role: z.enum(["operator", "supervisor"]),
  current: z.object({ id, taskId: id }).nullable(),
});
const order = z.object({
  id,
  orderReference: z.string(),
  promisedDeliveryOn: z.string().nullable(),
});
const recoveries = z.object({
  items: z.array(
    z.object({
      id,
      taskId: id,
      reference: z.string(),
      generation: z.number(),
      revision: z.number(),
      status: z.enum(["paused", "booked"]),
    }),
  ),
});
type Recovery = z.infer<typeof recoveries>["items"][number];
const queue = z.object({
  items: z.array(order),
  cursor: z.string().nullable(),
});
const session = z.object({
  id,
  taskId: id,
  status: z.string(),
  generation: z.number(),
  revision: z.number(),
  deliveryId: id.nullable(),
  observation: z
    .object({
      requestId: id,
      outcome: z.enum(["accepted", "rejected"]),
      reason: z.string().optional(),
    })
    .optional(),
  draft: z.object({
    activePiece: id,
    pieces: z.array(
      z.object({
        id,
        packagingId: id.nullable(),
        dimensionsMm: z.tuple([z.number(), z.number(), z.number()]).nullable(),
        weightG: z.number().nullable(),
        positions: z.array(
          z.object({ lineId: id, itemId: id, quantity: z.string() }),
        ),
      }),
    ),
  }),
});
const detail = z.object({
  groups: z.array(
    z.object({
      positions: z.array(
        z.object({
          lineId: id,
          itemId: id,
          articleId: id,
          itemTitle: z.string(),
          sku: z.string(),
          quantity: z.string(),
        }),
      ),
    }),
  ),
});
const shipping = z.object({
  shipments: z.array(
    z.object({
      shipmentId: id,
      status: z.string(),
      labelFileId: id.nullable(),
      dispatchedAt: z.string().nullable(),
    }),
  ),
});
const packagingOptions = z.object({
  items: z.array(
    z.object({
      id,
      code: z.string(),
      name: z.string(),
      outerLengthMm: z.number(),
      outerWidthMm: z.number(),
      outerHeightMm: z.number(),
    }),
  ),
});
const printJob = z.object({ id, state: z.string() });
const printJobs = z.object({ jobs: z.array(printJob) });
type Session = z.infer<typeof session>;
type PendingScan = {
  id: string;
  input: {
    type: "scan";
    requestId: string;
    generation: number;
    revision: number;
    pieceId: string;
    code: string;
  };
};

function native<T extends z.ZodType>(
  type: string,
  schema: T,
  fields: Record<string, unknown> = {},
): Promise<z.output<T>> {
  return invoke("orbit_request", { request: { type, ...fields } }).then(
    (result) => schema.parse(result),
  );
}

const freshRequest = () => crypto.randomUUID();

function section(heading: string, children: ReactNode) {
  return (
    <section className="station-panel">
      <h2>{heading}</h2>
      {children}
    </section>
  );
}

export function ConnectedStation({ onDemo }: { onDemo: () => void }) {
  const [hardware] = useState(hardwarePorts);
  const [server, setServer] = useState("");
  const [projectId, setProjectId] = useState("");
  const [signedIn, setSignedIn] = useState(false);
  const [station, setStation] = useState<z.infer<typeof context>>();
  const [orders, setOrders] = useState<z.infer<typeof queue>>({
    items: [],
    cursor: null,
  });
  const [recoverable, setRecoverable] = useState<Recovery[]>([]);
  const [positions, setPositions] = useState<z.infer<typeof detail>["groups"]>(
    [],
  );
  const [pack, setPack] = useState<Session>();
  const [shipments, setShipments] = useState<
    z.infer<typeof shipping>["shipments"]
  >([]);
  const [deviceId, setDeviceId] = useState("");
  const [code, setCode] = useState("");
  const [scan, setScan] = useState("");
  const [reason, setReason] = useState("");
  const [tracking, setTracking] = useState<Record<string, string>>({});
  const [pieceSize, setPieceSize] = useState(["", "", ""]);
  const [weight, setWeight] = useState("");
  const [packaging, setPackaging] = useState("");
  const [packageTypes, setPackageTypes] = useState<
    z.infer<typeof packagingOptions>["items"]
  >([]);
  const [image, setImage] = useState<{ data: string; caption: string }>();
  const [positionKey, setPositionKey] = useState("");
  const [manualQuantity, setManualQuantity] = useState("");
  const items = positions.flatMap((group) => group.positions);
  const piece = pack?.draft.pieces.find(
    (entry) => entry.id === pack.draft.activePiece,
  );

  useEffect(() => {
    setPackaging(piece?.packagingId ?? "");
    setPieceSize(piece?.dimensionsMm?.map(String) ?? ["", "", ""]);
    setWeight(piece?.weightG ? String(piece.weightG) : "");
  }, [pack?.id, piece?.id]);

  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(true);
  const [message, setMessage] = useState("");
  const [lastPrint, setLastPrint] = useState<z.infer<typeof printJob>>();
  const [reprintReason, setReprintReason] = useState("");
  const working = useRef(false);
  const pendingScan = useRef<PendingScan | undefined>(undefined);
  const attempts = useRef(new Map<string, string>());
  const scanStartedAt = useRef(Date.now());
  const { snapshot } = useHardwareSnapshot(hardware, observeHardware);
  const scanner = configuredDevice(snapshot, "scanner");
  const scannerState = snapshot?.states.find(
    (state) => state.deviceId === scanner?.device.id,
  );
  const scale = configuredDevice(snapshot, "scale");
  const scaleState = snapshot?.states.find(
    (state) => state.deviceId === scale?.device.id,
  );
  const reading =
    scale && !scaleState?.simulated
      ? snapshot?.weights[scale.device.id]
      : undefined;

  useEffect(() => {
    scanStartedAt.current = Date.now();
  }, [pack?.id, online, pack?.status]);

  function observeHardware(next: HardwareSnapshot) {
    if (!pack || pack.status !== "active" || !online) return;
    const source = configuredDevice(next, "scanner");
    if (source?.profile.transport !== "serial") return;
    const state = next.states.find(
      (item) => item.deviceId === source.device.id,
    );
    if (!state || state.simulated) return;
    if (next.gap)
      setMessage("Scannereingaben prüfen. Geräteereignisse fehlen.");
    for (const event of next.events) {
      if (
        event.atMs < scanStartedAt.current ||
        event.deviceId !== source.device.id ||
        event.generation !== state.generation ||
        event.observation.type !== "scan"
      )
        continue;
      void captureScan(event.observation.data.code);
    }
  }

  async function run(work: () => Promise<void>, quiet = false) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    if (!quiet) setMessage("");
    try {
      await work();
    } catch (error) {
      const code =
        typeof error === "string" ? error : "PACKTISCH_RESPONSE_INVALID";
      if (code === "PACKTISCH_CONNECTION_LOST") setOnline(false);
      setMessage(code);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function loadQueue(cursor?: string) {
    const page = await native("orders", queue, { cursor });
    setOrders((previous) =>
      cursor ? { ...page, items: [...previous.items, ...page.items] } : page,
    );
  }

  async function refreshLists() {
    await loadQueue();
    setRecoverable((await native("recoveries", recoveries)).items);
  }

  async function openRecovered(entry: Recovery) {
    const next =
      entry.status === "booked"
        ? await native("session", session, { id: entry.id })
        : await native("resolve", session, {
            id: entry.id,
            input: {
              requestId: freshRequest(),
              revision: entry.revision,
              generation: entry.generation,
              action: "takeover",
              reason,
            },
          });
    setPack(next);
    setPositions((await native("order", detail, { id: entry.taskId })).groups);
    if (next.deliveryId)
      setShipments(
        (await native("shipments", shipping, { id: next.id })).shipments,
      );
    setReason("");
  }

  async function loadContext() {
    const current = await native("context", context);
    setStation(current);
    setOnline(true);
    setPackageTypes((await native("packaging", packagingOptions)).items);
    if (!pack && current.current) {
      const restored = await native("session", session, {
        id: current.current.id,
      });
      const orderDetails = await native("order", detail, {
        id: current.current.taskId,
      });
      setPack(restored);
      setPositions(orderDetails.groups);
    } else await refreshLists();
  }

  async function authenticate(type: "signIn" | "resume") {
    await native(type, z.object({ signedIn: z.boolean() }), {
      profile: { server, projectId },
    });
    setSignedIn(true);
    await loadContext();
  }

  useEffect(() => {
    if (!station || busy || !online) return;
    const timer = setInterval(() => {
      void run(async () => {
        await native("heartbeat", z.object({ serverTime: z.string() }));
        if (pack && (pack.status === "active" || pack.status === "checked"))
          await action({ type: "renew" });
      }, true);
    }, 20_000);
    return () => clearInterval(timer);
  }, [station, busy, online, pack]);

  async function claim(taskId: string) {
    const claimed = await native("claim", session, { taskId });
    const info = await native("order", detail, { id: taskId });
    setPack(claimed);
    setPositions(info.groups);
  }

  async function action(input: Record<string, unknown>) {
    if (!pack || !online) return;
    const current = await native("action", session, {
      id: pack.id,
      input: {
        ...input,
        requestId: freshRequest(),
        revision: pack.revision,
        generation: pack.generation,
      },
    });
    setPack(current);
    if (current.deliveryId)
      setShipments(
        (await native("shipments", shipping, { id: current.id })).shipments,
      );
  }

  async function submitScan(event: FormEvent) {
    event.preventDefault();
    if (working.current) return;
    const submitted = scan;
    setScan("");
    await captureScan(submitted);
  }

  async function captureScan(value: string) {
    if (!pack || pack.status !== "active" || !online || !value) return;
    if (working.current) {
      setMessage("Scan offen. Bitte diesen Artikel erneut erfassen.");
      return;
    }
    const payload: PendingScan = {
      id: pack.id,
      input: {
        type: "scan",
        requestId: freshRequest(),
        pieceId: pack.draft.activePiece,
        revision: pack.revision,
        generation: pack.generation,
        code: value,
      },
    };
    pendingScan.current = payload;
    await run(async () => {
      try {
        const updated = await native("action", session, payload);
        setPack(updated);
        if (updated.observation?.outcome === "rejected")
          setMessage(updated.observation.reason ?? "PACKTISCH_SCAN_REJECTED");
      } catch (error) {
        if (error !== "PACKTISCH_CONNECTION_LOST")
          pendingScan.current = undefined;
        throw error;
      }
      pendingScan.current = undefined;
    });
  }

  async function reconnect() {
    const prior = pendingScan.current;
    if (pack) {
      const current = await native("session", session, { id: pack.id });
      setPack(current);
      if (prior) {
        try {
          const outcome = await native("action", session, prior);
          if (outcome.revision >= current.revision) setPack(outcome);
          if (outcome.observation?.outcome === "rejected")
            setMessage(outcome.observation.reason ?? "PACKTISCH_SCAN_REJECTED");
        } catch (error) {
          if (
            error !== "PACKTISCH_REVISION_CHANGED" &&
            error !== "PACKTISCH_LEASE_EXPIRED"
          )
            throw error;
          setMessage(
            "Letzten Scan mit dem gespeicherten Packstand abgleichen.",
          );
        }
      }
      if (current.deliveryId)
        setShipments(
          (await native("shipments", shipping, { id: current.id })).shipments,
        );
      pendingScan.current = undefined;
    }
    await loadContext();
  }

  async function output(sourceId: string, kind: "label" | "delivery") {
    const requestId = attempts.current.get(sourceId) ?? freshRequest();
    attempts.current.set(sourceId, requestId);
    const out = await native("queuePrint", printJobs, {
      input: { requestId, sourceId, kind },
    });
    for (const job of out.jobs) await finishPrint(job, requestId);
  }

  async function finishPrint(job: z.infer<typeof printJob>, requestId: string) {
    const receipt =
      job.state === "claimed" || job.state === "queued"
        ? await native("print", printJob, { id: job.id, requestId })
        : job;
    setLastPrint(receipt);
    if (receipt.state === "accepted" || receipt.state === "printed")
      setMessage("Druckauftrag vom Spooler angenommen.");
    else if (receipt.state === "unknown")
      setMessage("Druckergebnis im ERP prüfen und klären.");
    else setMessage(receipt.state);
  }

  async function reprint() {
    if (!lastPrint || reprintReason.trim().length < 3) return;
    const requestId = attempts.current.get(lastPrint.id) ?? freshRequest();
    attempts.current.set(lastPrint.id, requestId);
    const job = await native("reprint", printJob, {
      id: lastPrint.id,
      input: { requestId, reason: reprintReason },
    });
    await finishPrint(job, requestId);
    setReprintReason("");
  }

  return (
    <main className="station-panel">
      <header className="station-header">
        <strong>Orbit Packtisch</strong>
        <span>{station?.stationName ?? "ERP-Verbindung"}</span>
        <Button variant="ghost" onClick={onDemo}>
          Geräteeinstellungen und Testmodus
        </Button>
        {signedIn && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await native("signOut", z.object({ signedIn: z.boolean() }));
                setSignedIn(false);
                setStation(undefined);
                setPack(undefined);
              })
            }
          >
            Abmelden
          </Button>
        )}
      </header>
      {message && <p role="status">{message}</p>}
      {!online && (
        <p role="status">
          Die Verbindung ist unterbrochen. Neue Scans sind pausiert.{" "}
          <Button disabled={busy} onClick={() => void run(reconnect)}>
            Verbindung wiederherstellen
          </Button>
        </p>
      )}
      {!signedIn &&
        section(
          "Orbit-Server",
          <>
            <label>
              Serveradresse{" "}
              <input
                type="url"
                value={server}
                onChange={(e) => setServer(e.target.value)}
              />
            </label>
            <label>
              Projekt-ID{" "}
              <input
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              />
            </label>
            <Button
              disabled={busy || !server || !projectId}
              onClick={() => void run(() => authenticate("signIn"))}
            >
              Im Browser anmelden
            </Button>
            <Button
              variant="ghost"
              disabled={busy || !server || !projectId}
              onClick={() => void run(() => authenticate("resume"))}
            >
              Gespeicherte Anmeldung verwenden
            </Button>
          </>,
        )}
      {signedIn &&
        !station &&
        section(
          "Gerät koppeln",
          <>
            <label>
              Geräte-ID{" "}
              <input
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
              />
            </label>
            <label>
              Kopplungscode{" "}
              <input
                type="password"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <Button
              disabled={busy || !deviceId || !code}
              onClick={() =>
                void run(async () => {
                  await native("enroll", z.object({ stationId: id }), {
                    deviceId,
                    code,
                  });
                  setCode("");
                  await loadContext();
                })
              }
            >
              Koppeln
            </Button>
            <Button
              variant="ghost"
              onClick={() => void run(loadContext)}
              disabled={busy}
            >
              Arbeitsplatz laden
            </Button>
          </>,
        )}
      {station &&
        !pack &&
        section(
          "Versandbereite Aufträge",
          <>
            {orders.items.length === 0 && (
              <p>Für diesen Arbeitsplatz sind keine Aufträge bereit.</p>
            )}
            <ul>
              {orders.items.map((row) => (
                <li key={row.id}>
                  <Button
                    disabled={busy || !online}
                    onClick={() => void run(() => claim(row.id))}
                  >
                    {row.orderReference} übernehmen
                    {row.promisedDeliveryOn
                      ? ` · ${row.promisedDeliveryOn}`
                      : ""}
                  </Button>
                </li>
              ))}
            </ul>
            {orders.cursor && (
              <Button
                disabled={busy || !online}
                onClick={() =>
                  void run(() => loadQueue(orders.cursor ?? undefined))
                }
              >
                Weitere Aufträge
              </Button>
            )}
            <Button
              variant="ghost"
              disabled={busy || !online}
              onClick={() => void run(refreshLists)}
            >
              Aktualisieren
            </Button>
          </>,
        )}
      {station &&
        !pack &&
        recoverable.length > 0 &&
        section(
          "Packvorgänge zur Weiterbearbeitung",
          <>
            {recoverable.some((entry) => entry.status === "paused") && (
              <label>
                Grund der geprüften Übernahme{" "}
                <input
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
            )}
            <ul>
              {recoverable.map((entry) => (
                <li key={entry.id}>
                  <Button
                    disabled={
                      busy ||
                      !online ||
                      (entry.status === "paused" && reason.trim().length < 3)
                    }
                    onClick={() => void run(() => openRecovered(entry))}
                  >
                    {entry.reference}{" "}
                    {entry.status === "paused"
                      ? "geprüft übernehmen"
                      : "Versand und Druck öffnen"}
                  </Button>
                </li>
              ))}
            </ul>
          </>,
        )}
      {pack &&
        section(
          "Packvorgang",
          <>
            <p>Status {pack.status}</p>
            <ul>
              {positions
                .flatMap((group) => group.positions)
                .map((position, index) => (
                  <li key={`${position.itemId}:${index}`}>
                    {position.itemTitle} · {position.sku} · Soll{" "}
                    {position.quantity}
                  </li>
                ))}
            </ul>
            {pack.status === "active" && (
              <>
                {image && (
                  <figure>
                    <img
                      width={160}
                      height={160}
                      src={`data:image/jpeg;base64,${image.data}`}
                      alt={image.caption}
                    />
                  </figure>
                )}
                <label>
                  Artikelposition{" "}
                  <select
                    value={positionKey}
                    onChange={(event) => setPositionKey(event.target.value)}
                    disabled={busy || !online}
                  >
                    <option value="">Auswählen</option>
                    {items.map((item, index) => (
                      <option key={index} value={String(index)}>
                        {item.itemTitle} · {item.sku}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  variant="ghost"
                  disabled={!positionKey || !online || busy}
                  onClick={() =>
                    void run(async () => {
                      const item = items[Number(positionKey)];
                      if (!item) return;
                      const result = await native(
                        "image",
                        z.object({
                          mime: z.literal("image/jpeg"),
                          data: z.base64(),
                        }),
                        {
                          taskId: pack.taskId,
                          articleId: item.articleId,
                        },
                      );
                      setImage({ data: result.data, caption: item.itemTitle });
                    })
                  }
                >
                  Artikelbild anzeigen
                </Button>
                <label>
                  Erfasste Menge im Packstück{" "}
                  <input
                    inputMode="decimal"
                    value={manualQuantity}
                    onChange={(event) => setManualQuantity(event.target.value)}
                    disabled={!online || busy}
                  />
                </label>
                <Button
                  disabled={!positionKey || !manualQuantity || !online || busy}
                  onClick={() =>
                    void run(async () => {
                      const item = items[Number(positionKey)];
                      if (!item) return;
                      await action({
                        type: "quantity",
                        pieceId: pack.draft.activePiece,
                        position: { lineId: item.lineId, itemId: item.itemId },
                        quantity: manualQuantity.replace(",", "."),
                      });
                    })
                  }
                >
                  Menge speichern
                </Button>

                {online &&
                  scanner?.profile.transport === "keyboardWedge" &&
                  scanner.profile.frame &&
                  scannerState &&
                  !scannerState.simulated && (
                    <WedgeCapture
                      key={scanner.device.id + scanner.profile.version}
                      device={scanner.device}
                      framing={scanner.profile.frame}
                      ports={hardware}
                      onScan={(value) => void captureScan(value)}
                      onError={setMessage}
                    />
                  )}
                <form onSubmit={(event) => void submitScan(event)}>
                  <label>
                    Barcode{" "}
                    <input
                      value={scan}
                      onChange={(event) => setScan(event.target.value)}
                      disabled={!online || busy}
                    />
                  </label>
                  <Button type="submit" disabled={!scan || !online || busy}>
                    Erfassen
                  </Button>
                </form>
                <label>
                  Packstück{" "}
                  <select
                    value={pack.draft.activePiece}
                    disabled={busy || !online}
                    onChange={(event) =>
                      void run(() =>
                        action({
                          type: "active-piece",
                          pieceId: event.target.value,
                        }),
                      )
                    }
                  >
                    {pack.draft.pieces.map((piece, index) => (
                      <option value={piece.id} key={piece.id}>
                        {index + 1}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  disabled={busy || !online}
                  onClick={() =>
                    void run(() =>
                      action({
                        type: "piece",
                        pieceId: freshRequest(),
                        packagingId: null,
                        dimensionsMm: null,
                        weightG: null,
                      }),
                    )
                  }
                >
                  Packstück hinzufügen
                </Button>
                {pack.draft.pieces.length > 1 &&
                  piece?.positions.length === 0 && (
                    <Button
                      variant="ghost"
                      disabled={busy || !online}
                      onClick={() =>
                        void run(() =>
                          action({ type: "remove-piece", pieceId: piece.id }),
                        )
                      }
                    >
                      Leeres Packstück entfernen
                    </Button>
                  )}
                <p>
                  Erfasst{" "}
                  {pack.draft.pieces[
                    pack.draft.pieces.findIndex(
                      (piece) => piece.id === pack.draft.activePiece,
                    )
                  ]?.positions
                    .map((entry) => entry.quantity)
                    .join(", ") || "–"}
                </p>
                <label>
                  Verpackung
                  <select
                    value={packaging}
                    onChange={(event) => {
                      const selected = packageTypes.find(
                        (item) => item.id === event.target.value,
                      );
                      setPackaging(event.target.value);
                      if (selected)
                        setPieceSize(
                          [
                            selected.outerLengthMm,
                            selected.outerWidthMm,
                            selected.outerHeightMm,
                          ].map(String),
                        );
                    }}
                  >
                    <option value="">Freie Maße</option>
                    {packageTypes.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.code} · {option.name}
                      </option>
                    ))}
                  </select>
                </label>
                {pieceSize.map((value, index) => (
                  <label key={index}>
                    {["Länge", "Breite", "Höhe"][index]} in mm
                    <input
                      type="number"
                      min={1}
                      value={value}
                      onChange={(event) =>
                        setPieceSize((previous) =>
                          previous.map((entry, pos) =>
                            pos === index ? event.target.value : entry,
                          ),
                        )
                      }
                    />
                  </label>
                ))}
                {reading?.status === "stable" &&
                  reading.milligrams !== null &&
                  reading.milligrams > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={!online || busy}
                      onClick={() => {
                        if (
                          Date.now() - reading.atMs > 3000 ||
                          reading.milligrams === null
                        ) {
                          setMessage(
                            "Bitte ein aktuelles stabiles Gewicht erfassen.",
                          );
                          return;
                        }
                        setWeight(
                          String(
                            Math.max(1, Math.round(reading.milligrams / 1000)),
                          ),
                        );
                      }}
                    >
                      Stabiles Waagengewicht übernehmen
                    </Button>
                  )}
                <label>
                  Gewicht in g{" "}
                  <input
                    type="number"
                    min={1}
                    value={weight}
                    onChange={(event) => setWeight(event.target.value)}
                  />
                </label>
                <Button
                  disabled={busy || !online}
                  onClick={() =>
                    void run(() =>
                      action({
                        type: "piece",
                        pieceId: pack.draft.activePiece,
                        packagingId: packaging || null,
                        dimensionsMm: pieceSize.every(Boolean)
                          ? pieceSize.map(Number)
                          : null,
                        weightG: weight ? Number(weight) : null,
                      }),
                    )
                  }
                >
                  Packstück speichern
                </Button>
                <Button
                  disabled={busy || !online}
                  onClick={() => void run(() => action({ type: "check" }))}
                >
                  Packabschluss prüfen
                </Button>
              </>
            )}
            {["active", "checked"].includes(pack.status) && (
              <Button
                variant="ghost"
                disabled={busy || !online}
                onClick={() => void run(() => action({ type: "pause" }))}
              >
                Pausieren
              </Button>
            )}
            {pack.status === "checked" && (
              <Button
                disabled={busy || !online}
                onClick={() => void run(() => action({ type: "book" }))}
              >
                Lieferung buchen
              </Button>
            )}
            {pack.status === "paused" && (
              <>
                <label>
                  Grund der Wiederaufnahme oder Freigabe{" "}
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <Button
                  disabled={busy || !online || reason.trim().length < 3}
                  onClick={() =>
                    void run(async () => {
                      setPack(
                        await native("resolve", session, {
                          id: pack.id,
                          input: {
                            requestId: freshRequest(),
                            revision: pack.revision,
                            generation: pack.generation,
                            action: "resume",
                            reason,
                          },
                        }),
                      );
                    })
                  }
                >
                  Fortsetzen
                </Button>
                {station?.role === "supervisor" && (
                  <Button
                    disabled={busy || !online || reason.trim().length < 3}
                    onClick={() =>
                      void run(async () => {
                        setPack(
                          await native("resolve", session, {
                            id: pack.id,
                            input: {
                              requestId: freshRequest(),
                              revision: pack.revision,
                              generation: pack.generation,
                              action: "release",
                              reason,
                            },
                          }),
                        );
                      })
                    }
                  >
                    Für Webversand freigeben
                  </Button>
                )}
              </>
            )}
            {pack.deliveryId && (
              <>
                <p>Lieferbeleg {pack.deliveryId}</p>
                {station?.role === "supervisor" &&
                  lastPrint &&
                  ["printed", "failed"].includes(lastPrint.state) && (
                    <div className="station-actions">
                      <label>
                        Grund für Nachdruck{" "}
                        <input
                          value={reprintReason}
                          onChange={(event) =>
                            setReprintReason(event.target.value)
                          }
                        />
                      </label>
                      <Button
                        disabled={
                          busy || !online || reprintReason.trim().length < 3
                        }
                        onClick={() => void run(reprint)}
                      >
                        Nachdruck auslösen
                      </Button>
                    </div>
                  )}
                <Button
                  disabled={busy || !online}
                  onClick={() =>
                    void run(() => output(pack.deliveryId!, "delivery"))
                  }
                >
                  Lieferschein drucken
                </Button>
                {pack.draft.pieces.map((piece, index) => (
                  <Button
                    key={piece.id}
                    disabled={busy || !online}
                    onClick={() =>
                      void run(async () => {
                        await native(
                          "prepareShipment",
                          z.object({ shipmentId: id }),
                          {
                            id: pack.id,
                            pieceId: piece.id,
                            packagingReviewed: true,
                          },
                        );
                        setShipments(
                          (await native("shipments", shipping, { id: pack.id }))
                            .shipments,
                        );
                      })
                    }
                  >
                    Geprüftes Packstück {index + 1} für Versand vorbereiten
                  </Button>
                ))}
                <Button
                  variant="ghost"
                  disabled={busy || !online}
                  onClick={() =>
                    void run(async () => {
                      setShipments(
                        (await native("shipments", shipping, { id: pack.id }))
                          .shipments,
                      );
                    })
                  }
                >
                  Sendungen und PDF-Status aktualisieren
                </Button>
                {shipments.map((shipment) => (
                  <div key={shipment.shipmentId}>
                    <p>Sendung {shipment.status}</p>
                    {shipment.labelFileId && (
                      <Button
                        disabled={busy || !online}
                        onClick={() =>
                          void run(() => output(shipment.shipmentId, "label"))
                        }
                      >
                        Etikett drucken
                      </Button>
                    )}
                    {!shipment.dispatchedAt && (
                      <>
                        <label>
                          Sendungsnummer{" "}
                          <input
                            value={tracking[shipment.shipmentId] ?? ""}
                            onChange={(event) => {
                              const value = event.target.value;
                              setTracking((current) => ({
                                ...current,
                                [shipment.shipmentId]: value,
                              }));
                            }}
                          />
                        </label>
                        <Button
                          disabled={busy || !online || !shipment.labelFileId}
                          onClick={() =>
                            void run(async () => {
                              await native(
                                "handover",
                                z.object({ shipmentId: id }),
                                {
                                  id: pack.id,
                                  input: {
                                    shipmentId: shipment.shipmentId,
                                    requestId: shipment.shipmentId,
                                    confirmed: true,
                                    labelFileId: shipment.labelFileId,
                                    ...(tracking[shipment.shipmentId]
                                      ? {
                                          trackingNumber:
                                            tracking[shipment.shipmentId],
                                        }
                                      : {}),
                                  },
                                },
                              );
                              setShipments(
                                (
                                  await native("shipments", shipping, {
                                    id: pack.id,
                                  })
                                ).shipments,
                              );
                            })
                          }
                        >
                          Übergabe bestätigen
                        </Button>
                      </>
                    )}
                  </div>
                ))}
              </>
            )}
            <Button
              variant="ghost"
              disabled={busy || !online}
              onClick={() =>
                void run(async () => {
                  setPack(undefined);
                  setShipments([]);
                  setLastPrint(undefined);
                  setReprintReason("");
                  await refreshLists();
                })
              }
            >
              Zur Auftragsliste
            </Button>
          </>,
        )}
    </main>
  );
}
