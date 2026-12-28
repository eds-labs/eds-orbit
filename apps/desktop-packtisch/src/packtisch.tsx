import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@orbit/design-system";
import {
  appearanceMode,
  type AppearanceMode,
} from "@orbit/design-system/appearance";
import { ApiError } from "@orbit/api-client";
import {
  newDeviceRequestId,
  StationError,
  type HardwarePorts,
  type HardwareSnapshot,
  type ScanFixture,
  type StationPorts,
  type StationStatus,
} from "@orbit/desktop-core";
import {
  canComplete,
  demoScope,
  mockOrbit,
  newDraft,
  observe,
  packedCount,
  type Order,
} from "./mock-orbit";

import { HardwareSettings } from "./hardware-settings";
import {
  configuredDevice,
  describeHardware,
  deviceStatusText,
  printStates,
  useHardwareSnapshot,
  weightText,
  WedgeCapture,
} from "./hardware-ui";

type Props = {
  ports: StationPorts;
  hardware: HardwarePorts;
  appearance: AppearanceMode;
  onAppearance: (mode: AppearanceMode) => void;
};

const messages: Record<string, string> = {
  ARTICLE_UNKNOWN: "Dieser Artikel gehört nicht zum Auftrag.",
  QUANTITY_EXCEEDED: "Die erwartete Artikelmenge ist bereits erfasst.",
  ORDER_OCCUPIED: "Der Auftrag ist an einem anderen Arbeitsplatz geöffnet.",
  CORE_OFFLINE: "Die simulierte Verbindung ist unterbrochen.",
  DEVICE_UNAVAILABLE: "Das simulierte Gerät ist nicht verfügbar.",
  NATIVE_RESPONSE_INVALID:
    "Die native Geräteschnittstelle hat nicht wie erwartet geantwortet.",
};

function describe(error: unknown) {
  if (error instanceof ApiError || error instanceof StationError) {
    return (
      messages[error.code] ?? "Die Aktion konnte nicht abgeschlossen werden."
    );
  }
  return "Die Aktion konnte nicht abgeschlossen werden.";
}

const statusLabels = {
  core: "Orbit Core",
  scanner: "Scanner",
  scale: "Waage",
  printer: "Drucker",
  secureStore: "Sicherer Speicher",
} satisfies Record<keyof StationStatus, string>;

export function Packtisch({
  ports,
  hardware,
  appearance,
  onAppearance,
}: Props) {
  const [settings, setSettings] = useState(false);
  const [sound, setSound] = useState(false);
  const scanAudio = useRef<AudioContext | null>(null);
  const [disconnected, setDisconnected] = useState(false);
  const [station, setStation] = useState<StationStatus>();
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, setSelected] = useState<Order>();
  const [draft, setDraft] = useState(newDraft);
  const currentDraft = useRef(draft);
  const seenScans = useRef(new Set<string>());
  const openedAt = useRef(0);
  const automatic = useRef<{
    device: string;
    piece: number;
    after: number;
  } | null>(null);
  const [autoArmed, setAutoArmed] = useState(false);
  const [pieceId, setPieceId] = useState(1);
  const [code, setCode] = useState("");
  const [filter, setFilter] = useState("");
  const [theme, setTheme] = useState(appearance);
  const [feedback, setFeedback] = useState({ text: "", error: false });
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [printJob, setPrintJob] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const articleInput = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const { snapshot, error: hardwareProblem } = useHardwareSnapshot(
    hardware,
    handleHardware,
  );
  const scanner = configuredDevice(snapshot, "scanner");
  const scale = configuredDevice(snapshot, "scale");
  const latestWeight = scale ? snapshot?.weights[scale.device.id] : undefined;
  const printAttempt = snapshot?.attempts.find(
    (attempt) => attempt.id === printJob,
  );

  useEffect(
    () => () => {
      if (scanAudio.current)
        void scanAudio.current.close().catch(() => undefined);
    },
    [],
  );

  function toggleSound(enabled: boolean) {
    setSound(enabled);
    if (enabled && typeof AudioContext !== "undefined") {
      scanAudio.current ??= new AudioContext();
      void scanAudio.current.resume().catch(() => undefined);
    }
  }

  function playScanTone() {
    const context = scanAudio.current;
    if (!sound || context?.state !== "running") return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    gain.gain.value = 0.045;
    oscillator.frequency.value = 880;
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.075);
  }

  function cancelAutomatic() {
    automatic.current = null;
    setAutoArmed(false);
  }

  function updateDraft(next: ReturnType<typeof newDraft>) {
    currentDraft.current = next;
    setDraft(next);
  }

  function handleHardware(next: HardwareSnapshot) {
    if (!selected || settings || disconnected || review || completed) return;
    if (next.gap) {
      setFeedback({
        text: "Geräteereignisse konnten nicht vollständig gelesen werden. Prüfe die letzte Erfassung.",
        error: true,
      });
    }
    const source = configuredDevice(next, "scanner");
    if (source?.profile.transport === "serial") {
      const current = next.states.find(
        (state) => state.deviceId === source.device.id,
      );
      for (const event of next.events) {
        if (
          event.atMs < openedAt.current ||
          event.deviceId !== source.device.id ||
          event.generation !== current?.generation ||
          event.observation.type !== "scan"
        )
          continue;
        handleScan(event.observation.data.code, event.observation.data.id);
      }
    }
    const armed = automatic.current;
    const sourceScale = configuredDevice(next, "scale");
    const reading = sourceScale
      ? next.weights[sourceScale.device.id]
      : undefined;
    if (
      armed &&
      (armed.device !== sourceScale?.device.id || armed.piece !== pieceId)
    )
      cancelAutomatic();
    else if (
      armed &&
      reading?.status === "stable" &&
      reading.atMs > armed.after &&
      reading.milligrams !== null
    ) {
      const grams = Math.round(reading.milligrams / 1000);
      if (grams >= 1 && grams <= 30000) {
        setWeight(armed.piece, grams);
        announce("Stabiles Gewicht übernommen.");
      }
    }
  }

  useEffect(() => {
    let current = true;
    setStation(undefined);
    ports.status(disconnected).then(
      (value) => {
        if (current) setStation(value);
      },
      (error: unknown) => {
        if (current) fail(error);
      },
    );
    if (!disconnected) {
      mockOrbit(demoScope, false)
        .listOrders()
        .then(
          (value) => {
            if (current) setOrders(value);
          },
          (error: unknown) => {
            if (current) fail(error);
          },
        );
    }
    return () => {
      current = false;
    };
  }, [disconnected, ports]);

  useEffect(() => {
    heading.current?.focus();
  }, [selected]);
  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);

  function announce(text: string) {
    setFeedback({ text, error: false });
  }

  function fail(error: unknown) {
    setFeedback({ text: describe(error), error: true });
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  function openOrder(id: string) {
    void run(async () => {
      const order = await mockOrbit(demoScope, disconnected).claimOrder(id);
      setSelected(order);
      openedAt.current = Date.now();
      seenScans.current.clear();
      cancelAutomatic();
      updateDraft(newDraft());
      setPieceId(1);
      setCode("");
      setReview(false);
      setCompleted(false);
      setPrintJob(undefined);
      announce("");
    });
  }

  function recordArticle(rawCode: string, focusManual = true) {
    if (!selected || disconnected || review || completed) return;
    if (!rawCode) return;
    const updated = observe(selected, currentDraft.current, {
      code: rawCode,
      pieceId,
    });
    updateDraft(updated);
    announce(`Artikel erfasst · Packstück ${pieceId}`);
    setCode("");
    if (focusManual) articleInput.current?.focus();
  }

  function handleScan(code: string, id: string) {
    if (seenScans.current.has(id)) return;
    seenScans.current.add(id);
    try {
      recordArticle(code, false);
      playScanTone();
    } catch (error) {
      fail(error);
    }
  }

  function manualArticle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      recordArticle(code.trim());
    } catch (error) {
      fail(error);
      articleInput.current?.select();
    }
  }

  function mockScan(fixture: ScanFixture) {
    void run(async () => {
      const reading = await ports.scan(fixture, disconnected);
      recordArticle(reading.code);
    });
  }

  function addPiece() {
    const id = Math.max(...draft.pieces.map((piece) => piece.id)) + 1;
    cancelAutomatic();
    updateDraft({
      ...currentDraft.current,
      pieces: [...currentDraft.current.pieces, { id, grams: null }],
    });
    setPieceId(id);
    announce(`Packstück ${id} angelegt.`);
  }

  function setWeight(id: number, grams: number | null) {
    cancelAutomatic();
    updateDraft({
      ...currentDraft.current,
      pieces: currentDraft.current.pieces.map((piece) =>
        piece.id === id ? { ...piece, grams } : piece,
      ),
    });
  }

  const editable = !disconnected && !busy && !review && !completed;
  const piece = draft.pieces.find((item) => item.id === pieceId);
  const visibleOrders = orders.filter((row) =>
    `${row.id} ${row.recipient}`
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );

  return (
    <div className="station-shell" data-density="touch">
      <header className="station-header">
        <div>
          <strong>Orbit Packtisch</strong>
          <span className="station-context">
            Demo · {demoScope.warehouse} · {demoScope.station}
          </span>
        </div>
        <div className="station-actions">
          <Button
            ref={settingsButton}
            type="button"
            variant="outline"
            aria-expanded={settings}
            onClick={() => {
              cancelAutomatic();
              setSettings(!settings);
            }}
          >
            Geräteeinstellungen
          </Button>
          <label>
            Darstellung
            <select
              value={theme}
              onChange={(event) => {
                const mode = appearanceMode(event.target.value);
                setTheme(mode);
                onAppearance(mode);
              }}
            >
              <option value="system">System</option>
              <option value="light">Hell</option>
              <option value="dark">Dunkel</option>
            </select>
          </label>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              cancelAutomatic();
              setDisconnected(!disconnected);
              setReview(false);
              announce(
                disconnected
                  ? "Demo-Verbindung wiederhergestellt."
                  : "Demo-Verbindung unterbrochen.",
              );
            }}
          >
            {disconnected ? "Verbindung herstellen" : "Verbindung trennen"}
          </Button>
        </div>
      </header>

      <main>
        <ul className="station-status" aria-label="Gerätestatus">
          {Object.entries(statusLabels).map(([key, label]) => {
            const status = station?.[key as keyof StationStatus];
            if (key !== "core" && key !== "secureStore") {
              const id =
                snapshot?.config.defaults[
                  key as "scanner" | "scale" | "printer"
                ];
              const device = snapshot?.states.find(
                (item) => item.deviceId === id,
              );
              return (
                <li
                  key={key}
                  data-ready={
                    device?.connection === "connected" ||
                    device?.connection === "ready"
                  }
                >
                  {label} · {deviceStatusText(device)}
                </li>
              );
            }
            return (
              <li key={key} data-ready={status === "ready"}>
                {label} ·{" "}
                {status === undefined
                  ? "Wird geprüft"
                  : status === "ready"
                    ? "Bereit"
                    : "Getrennt"}
              </li>
            );
          })}
        </ul>
        <p
          className="station-feedback"
          role="status"
          data-error={feedback.error}
        >
          {feedback.text}
        </p>

        {settings ? (
          <HardwareSettings
            ports={hardware}
            snapshot={snapshot}
            error={hardwareProblem}
            sound={sound}
            onSound={toggleSound}
            onBack={() => {
              setSettings(false);
              requestAnimationFrame(() => settingsButton.current?.focus());
            }}
          />
        ) : !selected ? (
          <section aria-labelledby="queue-title" className="station-panel">
            <h1 id="queue-title" tabIndex={-1} ref={heading}>
              Versandbereite Aufträge
            </h1>
            <div className="queue-controls">
              <label>
                Auftrag filtern
                <input
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                />
              </label>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  openOrder(code.trim().toUpperCase());
                }}
              >
                <label>
                  Auftragsbarcode
                  <input
                    value={code}
                    maxLength={32}
                    onChange={(event) => setCode(event.target.value)}
                  />
                </label>
                <Button
                  type="submit"
                  variant="outline"
                  disabled={!code.trim() || disconnected || busy}
                >
                  Auftrag öffnen
                </Button>
              </form>
            </div>
            {visibleOrders.length ? (
              <ul className="order-list">
                {visibleOrders.map((order) => (
                  <li key={order.id}>
                    <div className="order-summary">
                      <strong>{order.id}</strong>
                      <span>{order.recipient}</span>
                    </div>
                    <span>
                      {order.state === "occupied"
                        ? "Arbeitsplatz belegt"
                        : "Versandbereit"}
                    </span>
                    <Button
                      disabled={disconnected || busy}
                      onClick={() => openOrder(order.id)}
                    >
                      {order.id} öffnen
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {disconnected
                  ? "Demo-Verbindung getrennt."
                  : "Keine passenden Aufträge."}
              </p>
            )}
          </section>
        ) : (
          <section aria-labelledby="pack-title">
            <div className="pack-heading">
              <div>
                <h1 id="pack-title" tabIndex={-1} ref={heading}>
                  Auftrag {selected.id} packen
                </h1>
                <p>{selected.recipient}</p>
              </div>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setSelected(undefined);
                  setCode("");
                  announce("");
                }}
              >
                Zur Auftragsliste
              </Button>
            </div>
            <div className="packing-grid">
              <section
                aria-labelledby="article-title"
                className="station-panel"
              >
                <h2 id="article-title">Artikelerfassung</h2>
                <form className="scan-form" onSubmit={manualArticle}>
                  <label>
                    Artikelcode
                    <input
                      ref={articleInput}
                      maxLength={1024}
                      value={code}
                      disabled={!editable}
                      onChange={(event) => setCode(event.target.value)}
                    />
                  </label>
                  <Button type="submit" disabled={!editable || !code.trim()}>
                    Erfassen
                  </Button>
                </form>
                {editable &&
                  scanner?.profile.transport === "keyboardWedge" &&
                  scanner.profile.frame && (
                    <WedgeCapture
                      key={scanner.device.id + scanner.profile.version}
                      device={scanner.device}
                      framing={scanner.profile.frame}
                      ports={hardware}
                      onScan={handleScan}
                      onError={(text) => setFeedback({ text, error: true })}
                    />
                  )}
                <div className="station-actions">
                  {selected.lines.map((line) => (
                    <Button
                      key={line.code}
                      variant="outline"
                      disabled={!editable}
                      onClick={() => mockScan(line.fixture)}
                    >
                      {line.name} testscannen
                    </Button>
                  ))}
                  <Button
                    variant="ghost"
                    disabled={!editable}
                    onClick={() => mockScan("unknown")}
                  >
                    Ungültigen Scan simulieren
                  </Button>
                </div>
                <ul className="article-list">
                  {selected.lines.map((line) => (
                    <li key={line.code}>
                      <div className="order-summary">
                        <strong>{line.name}</strong>
                        <code>{line.code}</code>
                      </div>
                      <span>
                        {packedCount(draft, line.code)} von {line.quantity}{" "}
                        gepackt
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
              <section aria-labelledby="piece-title" className="station-panel">
                <h2 id="piece-title">Packstücke und Versand</h2>
                <label>
                  Aktives Packstück
                  <select
                    value={pieceId}
                    disabled={!editable}
                    onChange={(event) => {
                      cancelAutomatic();
                      setPieceId(Number(event.target.value));
                    }}
                  >
                    {draft.pieces.map((item) => (
                      <option key={item.id} value={item.id}>
                        Packstück {item.id} ·{" "}
                        {
                          draft.observations.filter(
                            (observation) => observation.pieceId === item.id,
                          ).length
                        }{" "}
                        Artikel
                      </option>
                    ))}
                  </select>
                </label>
                <div className="station-actions">
                  <Button
                    variant="outline"
                    disabled={!editable || draft.pieces.length >= 12}
                    onClick={addPiece}
                  >
                    Packstück hinzufügen
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={
                      !editable ||
                      draft.pieces.length <= 1 ||
                      draft.observations.some(
                        (item) => item.pieceId === pieceId,
                      )
                    }
                    onClick={() => {
                      const pieces = draft.pieces.filter(
                        (item) => item.id !== pieceId,
                      );
                      cancelAutomatic();
                      updateDraft({ ...currentDraft.current, pieces });
                      setPieceId(pieces[0].id);
                    }}
                  >
                    Leeres Packstück entfernen
                  </Button>
                </div>
                <div className="scan-form">
                  <label>
                    Gewicht (kg)
                    <input
                      type="number"
                      min={0.001}
                      max={30}
                      step={0.001}
                      value={piece?.grams == null ? "" : piece.grams / 1000}
                      disabled={!editable}
                      onChange={(event) => {
                        const grams = Math.round(
                          event.target.valueAsNumber * 1000,
                        );
                        setWeight(
                          pieceId,
                          Number.isInteger(grams) &&
                            grams >= 1 &&
                            grams <= 30000
                            ? grams
                            : null,
                        );
                      }}
                    />
                  </label>
                  <Button
                    variant="outline"
                    disabled={!editable}
                    onClick={() =>
                      void run(async () => {
                        const reading = await ports.weigh(disconnected);
                        setWeight(pieceId, reading.grams);
                        announce(`Simulierte Wägung · ${reading.grams} g`);
                      })
                    }
                  >
                    Demo-Waage lesen
                  </Button>
                </div>
                {scale?.profile.transport === "serial" && (
                  <div className="hardware-stack">
                    <p>{weightText(latestWeight)}</p>
                    <div className="station-actions">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={
                          !editable ||
                          latestWeight?.status !== "stable" ||
                          !latestWeight.milligrams ||
                          latestWeight.milligrams > 30_000_000
                        }
                        onClick={() => {
                          if (latestWeight?.milligrams)
                            setWeight(
                              pieceId,
                              Math.round(latestWeight.milligrams / 1000),
                            );
                        }}
                      >
                        Stabiles Gewicht übernehmen
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!editable}
                        aria-pressed={autoArmed}
                        onClick={() => {
                          if (autoArmed) cancelAutomatic();
                          else {
                            automatic.current = {
                              device: scale.device.id,
                              piece: pieceId,
                              after: Date.now(),
                            };
                            setAutoArmed(true);
                          }
                        }}
                      >
                        {autoArmed
                          ? "Automatik ausschalten"
                          : "Nächste stabile Messung übernehmen"}
                      </Button>
                    </div>
                  </div>
                )}
                <p>Versandart · Standard mit manuellem PDF-Label</p>
                {!review && !completed && (
                  <Button
                    disabled={!editable || !canComplete(selected, draft)}
                    onClick={() => {
                      cancelAutomatic();
                      setReview(true);
                    }}
                  >
                    Demo-Versand prüfen
                  </Button>
                )}
                {review && (
                  <div className="shipping-review">
                    <h3 ref={reviewHeading} tabIndex={-1}>
                      Demo-Versand bestätigen
                    </h3>
                    <ul>
                      {draft.pieces.map((item) => (
                        <li key={item.id}>
                          Packstück {item.id} · {item.grams} g
                        </li>
                      ))}
                    </ul>
                    <div className="station-actions">
                      <Button
                        disabled={disconnected || !canComplete(selected, draft)}
                        onClick={() => {
                          setReview(false);
                          setCompleted(true);
                          announce("Demo-Versand bestätigt.");
                        }}
                      >
                        Simulation bestätigen
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setReview(false);
                          articleInput.current?.focus();
                        }}
                      >
                        Weiter packen
                      </Button>
                    </div>
                  </div>
                )}
                {completed && (
                  <div className="shipping-review">
                    <strong>Demo-Versand bestätigt</strong>
                    <Button
                      disabled={busy || disconnected || Boolean(printJob)}
                      onClick={() =>
                        void run(async () => {
                          const receipt = await hardware.testPrint(
                            newDeviceRequestId(),
                            "shippingLabel",
                          );
                          setPrintJob(receipt.id);
                          announce("Testetikett wurde beauftragt.");
                        })
                      }
                    >
                      Testetikett ausgeben
                    </Button>
                    {printJob && (
                      <p>
                        Druckstatus ·{" "}
                        {printAttempt
                          ? printStates[printAttempt.state]
                          : "Wartend"}
                      </p>
                    )}
                  </div>
                )}
              </section>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
