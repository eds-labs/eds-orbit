import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@orbit/design-system";
import {
  newDeviceRequestId,
  HardwareError,
  type DeviceClass,
  type DeviceProfile,
  type DeviceState,
  type DocumentType,
  type FrameOptions,
  type HardwarePorts,
  type HardwareSnapshot,
  type InstalledDevice,
  type PrintAttempt,
  type WeightReading,
} from "@orbit/desktop-core";

export const classLabels: Record<DeviceClass, string> = {
  scanner: "Barcodescanner",
  scale: "Paketwaagen",
  printer: "Drucker",
};

export const documentLabels: Record<DocumentType, string> = {
  shippingLabel: "Versandetikett",
  deliveryNote: "Lieferschein",
  invoice: "Rechnung",
  itemLabel: "Artikel-Etikett",
  binLabel: "Lagerplatz-Etikett",
  packingList: "Packliste",
  returnLabel: "Retourenetikett",
  otherA4: "Sonstiges A4-Dokument",
};

export const transportLabels: Record<DeviceProfile["transport"], string> = {
  keyboardWedge: "Keyboard-Wedge",
  serial: "RS232 oder USB-Seriell",
  osQueue: "Betriebssystemdrucker",
  simulated: "Simulation",
  rawHid: "Raw HID (vorbereitet)",
  tcp: "TCP (vorbereitet)",
};

const states: Record<DeviceState["connection"], string> = {
  notConfigured: "Nicht aktiviert",
  ready: "Bereit",
  connected: "Verbunden",
  disconnected: "Getrennt",
  busy: "Beschäftigt",
  error: "Fehler",
  unsupported: "Nicht unterstützt",
};

export const printStates: Record<PrintAttempt["state"], string> = {
  waiting: "Wartend",
  submitting: "Wird übergeben",
  submitted: "Übermittelt",
  accepted: "Vom Spooler angenommen",
  simulated: "Simuliert",
  failed: "Fehlgeschlagen",
  unknown: "Ergebnis unbekannt",
};

const errors: Record<HardwareError["code"], string> = {
  INVALID_INPUT: "Einstellungen oder Eingabe sind ungültig.",
  CONFLICT: "Die Daten wurden geändert. Bitte erneut prüfen.",
  NOT_FOUND: "Das Gerät oder der Auftrag wurde nicht gefunden.",
  TARGET_UNAVAILABLE:
    "Der ausgewählte Anschluss oder Drucker ist nicht verfügbar.",
  UNSUPPORTED: "Diese Funktion wird für das Gerät nicht unterstützt.",
  STORAGE_UNAVAILABLE:
    "Die lokale Gerätekonfiguration oder das Druckjournal ist nicht verfügbar.",
  INVALID_FRAME: "Die Eingabe passt nicht zum Scan- oder Geräteprofil.",
  FRAME_TIMEOUT: "Die Eingabe wurde nicht rechtzeitig abgeschlossen.",
  FRAME_OVERFLOW: "Die Eingabe war zu lang.",
  CONNECTION_LOST: "Die Geräteverbindung wurde unterbrochen.",
  DEVICE_BUSY: "Das Gerät ist beschäftigt. Bitte kurz warten.",
  INVALID_WEIGHT: "Die Waage hat keinen gültigen Messwert geliefert.",
  UNSUPPORTED_MEDIA:
    "Die Warteschlange unterstützt das gewählte Druckformat oder die Druckoptionen nicht.",
  SPOOL_REJECTED: "Der Druckauftrag wurde vor der Übergabe abgelehnt.",
  SPOOL_UNKNOWN:
    "Das Druckergebnis ist unklar. Prüfe die Warteschlange und die Ausgabe.",
  RECONCILIATION_REQUIRED:
    "Kläre den vorherigen Druckversuch vor dem Nachdruck.",
  NATIVE_RESPONSE_INVALID:
    "Die native Geräteschnittstelle hat nicht wie erwartet geantwortet.",
};

export function describeHardware(error: unknown) {
  return error instanceof HardwareError
    ? errors[error.code]
    : "Die Geräteaktion konnte nicht abgeschlossen werden.";
}

export function deviceStatusText(state?: DeviceState) {
  if (!state) return "Nicht konfiguriert";
  return [
    state.simulated ? "Simuliert" : null,
    states[state.connection],
    state.error ? errors[state.error] : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function weightText(reading: WeightReading | undefined) {
  if (!reading) return "Kein Messwert";
  const statuses: Record<WeightReading["status"], string> = {
    stable: "Stabil",
    unstable: "Instabil",
    negative: "Negativ",
    invalid: "Ungültig",
    overload: "Überlast",
    stale: "Veraltet",
  };
  if (reading.milligrams === null) return statuses[reading.status];
  const value = new Intl.NumberFormat("de-DE", {
    maximumFractionDigits: 3,
  }).format(reading.milligrams / 1_000_000);
  return value + " kg · " + statuses[reading.status];
}

export function configuredDevice(
  snapshot: HardwareSnapshot | undefined,
  kind: DeviceClass,
) {
  const id = snapshot?.config.defaults[kind];
  const device = snapshot?.config.devices.find(
    (entry) => entry.id === id && entry.enabled,
  );
  const profile = snapshot?.config.profiles.find(
    (entry) =>
      entry.id === device?.profileId && entry.version === device.profileVersion,
  );
  return device && profile ? { device, profile } : undefined;
}

export function useHardwareSnapshot(
  ports: HardwarePorts,
  onUpdate: (snapshot: HardwareSnapshot) => void,
  enabled = true,
) {
  const receive = useEffectEvent(onUpdate);
  const [snapshot, setSnapshot] = useState<HardwareSnapshot>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let cursor: number | undefined;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const next = await ports.snapshot(cursor);
        if (!stopped) {
          receive(next);
          cursor = next.cursor;
          setSnapshot(next);
          setError(undefined);
        }
      } catch (error) {
        if (!stopped) setError(describeHardware(error));
      } finally {
        if (!stopped) timer = setTimeout(() => void read(), 350);
      }
    }
    void read();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [enabled, ports]);
  return enabled ? { snapshot, error } : {};
}

export function WedgeCapture({
  device,
  framing,
  ports,
  onScan,
  onError,
  autoStart = false,
}: {
  device: InstalledDevice;
  framing: FrameOptions;
  ports: HardwarePorts;
  onScan: (code: string, id: string) => void;
  onError: (message: string) => void;
  autoStart?: boolean;
}) {
  const [active, setActive] = useState(autoStart);
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const activateRef = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expired = useRef(false);
  const session = useRef(0);
  const pipeline = useRef(Promise.resolve());
  const pending = useRef(0);

  useEffect(() => {
    if (active) inputRef.current?.focus();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [active]);
  useEffect(
    () => () => {
      session.current++;
      if (autoStart && pending.current > 0) {
        onError(`${pending.current} noch nicht zugeordnete Scans bitte erneut erfassen.`);
      }
    },
    [],
  );

  function stop() {
    if (!autoStart) session.current++;
    setActive(false);
    setInput("");
    expired.current = false;
    if (timer.current) clearTimeout(timer.current);
  }

  if (!active) {
    return (
      <Button
        ref={activateRef}
        variant="outline"
        type="button"
        onClick={() => {
          setActive(true);
        }}
      >
        Scanmodus starten
      </Button>
    );
  }
  return (
    <label className="hardware-capture">
      Scanner-Eingabe aktiv · {framing.terminator === "tab" ? "Tab" : "Enter"}{" "}
      beendet den Scan
      <input
        ref={inputRef}
        autoComplete="off"
        spellCheck={false}
        maxLength={1025}
        value={input}
        onBlur={() => {
          if (!autoStart) stop();
          else if (input) {
            setInput("");
            expired.current = false;
            if (timer.current) clearTimeout(timer.current);
            onError("Unvollständige Scannereingabe bitte erneut erfassen.");
          }
        }}
        onChange={(event) => {
          const value = event.currentTarget.value;
          if (!input && value) {
            expired.current = false;
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => {
              expired.current = true;
              onError(
                "Unvollständiger Scan. Mit dem Abschlusszeichen zurücksetzen.",
              );
            }, framing.timeoutMs);
          }
          setInput(value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            stop();
            requestAnimationFrame(() => activateRef.current?.focus());
            return;
          }
          if (
            event.key !== (framing.terminator === "tab" ? "Tab" : "Enter") ||
            event.shiftKey
          )
            return;
          if (event.key === "Tab" && !input) return;
          event.preventDefault();
          event.stopPropagation();
          if (timer.current) clearTimeout(timer.current);
          const invalid = expired.current;
          expired.current = false;
          setInput("");
          if (!input || invalid) return;
          if (pending.current >= 32) {
            onError("Zu viele offene Scans. Prüfe die letzten Ergebnisse.");
            return;
          }
          const generation = session.current;
          const id = newDeviceRequestId();
          pending.current++;
          pipeline.current = pipeline.current.then(async () => {
            try {
              if (generation !== session.current) return;
              const scan = await ports.wedge(device.id, input, id);
              if (generation === session.current) {
                onScan(scan.code, scan.id);
              }
            } catch (error) {
              if (generation === session.current)
                onError(describeHardware(error));
            } finally {
              pending.current--;
            }
          });
        }}
      />
    </label>
  );
}

export function downloadJson(fileName: string, contents: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(contents, null, 2) + "\n"], {
      type: "application/json",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
