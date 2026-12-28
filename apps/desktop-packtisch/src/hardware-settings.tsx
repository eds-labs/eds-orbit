import { useEffect, useRef, useState } from "react";
import { Button } from "@orbit/design-system";
import {
  HardwareError,
  portableSettings,
  newDeviceRequestId,
  deviceClasses,
  documentTypes,
  printDefaults,
  type ConfigChange,
  type DeviceCandidate,
  type DeviceClass,
  type DeviceProfile,
  type DocumentType,
  type HardwarePorts,
  type HardwareSnapshot,
  type InstalledDevice,
  type PrintAttempt,
  type PrintParameters,
  type StationConfig,
} from "@orbit/desktop-core";
import {
  classLabels,
  describeHardware,
  deviceStatusText,
  documentLabels,
  downloadJson,
  printStates,
  transportLabels,
  weightText,
  WedgeCapture,
} from "./hardware-ui";
import { ProfileEditor } from "./profile-editor";

const tabs = [
  "Arbeitsplatz",
  "Barcodescanner",
  "Paketwaagen",
  "Drucker",
  "Dokumentzuordnungen",
  "Geräteprofile",
  "Diagnose",
] as const;
type Tab = (typeof tabs)[number];

export function HardwareSettings({
  ports,
  snapshot,
  error,
  onBack,
  sound,
  onSound,
}: {
  ports: HardwarePorts;
  snapshot: HardwareSnapshot | undefined;
  error?: string;
  onBack: () => void;
  sound: boolean;
  onSound: (enabled: boolean) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const importFile = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<Tab>("Arbeitsplatz");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [candidates, setCandidates] = useState<DeviceCandidate[]>([]);
  const [saved, setSaved] = useState<StationConfig>();
  const live = snapshot?.config;
  const config = saved && (live?.revision ?? 0) < saved.revision ? saved : live;

  useEffect(() => {
    title.current?.focus();
  }, []);

  function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setMessage("");
    void task()
      .catch((error: unknown) => {
        setFailed(true);
        setMessage(describeHardware(error));
      })
      .finally(() => setBusy(false));
  }

  async function save(change: ConfigChange) {
    if (!config) return;
    const updated = await ports.configure(config.revision, change);
    setSaved(updated);
    setMessage("Einstellungen gespeichert.");
  }

  const kind = deviceClasses.find((item) => classLabels[item] === tab);
  return (
    <section
      className="station-panel hardware-settings"
      aria-labelledby="hardware-title"
    >
      <div className="pack-heading">
        <h1 id="hardware-title" tabIndex={-1} ref={title}>
          Geräteeinstellungen
        </h1>
        <Button type="button" variant="outline" onClick={onBack}>
          Zurück zum Packtisch
        </Button>
      </div>
      <nav
        className="station-actions hardware-nav"
        aria-label="Geräteeinstellungen"
      >
        {tabs.map((item) => (
          <Button
            key={item}
            type="button"
            variant={tab === item ? "primary" : "outline"}
            aria-current={tab === item ? "page" : undefined}
            onClick={() => {
              setTab(item);
              setMessage("");
            }}
          >
            {item}
          </Button>
        ))}
      </nav>
      <p
        className="station-feedback"
        data-error={failed || !!error}
        role="status"
      >
        {message || error}
      </p>
      {!config ? (
        <p>
          {error
            ? "Die Geräteverwaltung kann momentan nicht geöffnet werden."
            : "Geräte werden geladen."}
        </p>
      ) : (
        <>
          <h2>{tab}</h2>
          {kind && snapshot && (
            <DevicePanel
              key={kind}
              {...{
                kind,
                config,
                snapshot,
                ports,
                candidates,
                save,
                run,
                busy,
              }}
              onDiscover={() =>
                run(async () => {
                  const found = await ports.discover();
                  setCandidates(found);
                  setMessage(
                    found.length
                      ? "Verfügbare Anschlüsse aktualisiert."
                      : "Keine nativen Anschlüsse gefunden.",
                  );
                })
              }
            />
          )}
          {tab === "Arbeitsplatz" && (
            <div className="hardware-stack">
              <dl className="hardware-info">
                <dt>Lokaler Arbeitsplatz</dt>
                <dd>
                  <code>{config.stationId}</code>
                </dd>
                <dt>Konfiguration</dt>
                <dd>
                  Version {config.schemaVersion} · Stand {config.revision}
                </dd>
              </dl>
              {snapshot?.recoveredConfig && (
                <p>
                  Die vorige Konfiguration wurde aus der Sicherung
                  wiederhergestellt. Prüfe freizugebende Geräte erneut.
                </p>
              )}
              <label className="hardware-check">
                <input
                  type="checkbox"
                  checked={sound}
                  onChange={(event) => onSound(event.target.checked)}
                />{" "}
                Scan-Tonsignal
              </label>
              <div className="station-actions">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => run(() => save({ type: "restore" }))}
                >
                  Vorige Konfiguration wiederherstellen
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    downloadJson("orbit-packtisch-einstellungen.json", {
                      schemaVersion: 1,
                      profiles: config.profiles,
                      documents: config.routes.map(
                        ({ documentType, parameters }) => ({
                          documentType,
                          parameters,
                        }),
                      ),
                    });
                  }}
                >
                  Einstellungen exportieren
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => importFile.current?.click()}
                >
                  Einstellungen importieren
                </Button>
                <input
                  ref={importFile}
                  hidden
                  type="file"
                  accept=".json,application/json"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (!file) return;
                    run(async () => {
                      if (file.size > 60 * 1024)
                        throw new HardwareError("INVALID_INPUT");
                      const result = portableSettings.safeParse(
                        JSON.parse(await file.text()),
                      );
                      if (!result.success)
                        throw new HardwareError("INVALID_INPUT");
                      await save({
                        type: "importSettings",
                        settings: result.data,
                      });
                    });
                  }}
                />

                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => run(() => save({ type: "reset" }))}
                >
                  Geräteeinstellungen zurücksetzen
                </Button>
              </div>
            </div>
          )}
          {tab === "Dokumentzuordnungen" && (
            <PrintRouting config={config} run={run} save={save} />
          )}
          {tab === "Geräteprofile" && (
            <ProfileEditor profiles={config.profiles} run={run} save={save} />
          )}
          {tab === "Diagnose" && snapshot && (
            <DiagnosticPanel ports={ports} snapshot={snapshot} run={run} />
          )}
        </>
      )}
    </section>
  );
}

function lookupProfile(config: StationConfig, device?: InstalledDevice) {
  return config.profiles.find(
    (profile) =>
      profile.id === device?.profileId &&
      profile.version === device.profileVersion,
  );
}

function DevicePanel({
  kind,
  config,
  snapshot,
  ports,
  candidates,
  save,
  run,
  busy,
  onDiscover,
}: {
  kind: DeviceClass;
  config: StationConfig;
  snapshot: HardwareSnapshot;
  ports: HardwarePorts;
  candidates: DeviceCandidate[];
  save: (change: ConfigChange) => Promise<void>;
  run: (task: () => Promise<void>) => void;
  busy: boolean;
  onDiscover: () => void;
}) {
  const [edit, setEdit] = useState<InstalledDevice | null>(null);
  const [selected, setSelected] = useState("");
  const profiles = config.profiles.filter(
    (profile) =>
      profile.class === kind &&
      profile.transport !== "rawHid" &&
      profile.transport !== "tcp",
  );
  const devices = config.devices.filter(
    (device) => lookupProfile(config, device)?.class === kind,
  );
  const focus = devices.find((device) => device.id === selected);
  const profile = lookupProfile(config, edit ?? undefined);
  const targets = candidates.filter(
    (candidate) => candidate.transport === profile?.transport,
  );
  const needsTarget =
    profile?.transport === "serial" || profile?.transport === "osQueue";

  return (
    <div className="hardware-stack">
      <div className="station-actions">
        <Button
          variant="outline"
          type="button"
          disabled={busy}
          onClick={onDiscover}
        >
          Anschlüsse suchen
        </Button>
        <Button
          type="button"
          disabled={!profiles[0]}
          onClick={() => {
            const first = profiles[0];
            if (!first) return;
            setEdit({
              id: newDeviceRequestId(),
              name: "",
              profileId: first.id,
              profileVersion: first.version,
              targetId: null,
              enabled: true,
            });
          }}
        >
          Gerät hinzufügen
        </Button>
      </div>
      {devices.length === 0 && <p>Keine Geräte eingerichtet.</p>}
      <ul className="hardware-list">
        {devices.map((device) => {
          const profile = lookupProfile(config, device);
          const state = snapshot.states.find(
            (item) => item.deviceId === device.id,
          );
          return (
            <li key={device.id}>
              <div className="order-summary">
                <strong>{device.name}</strong>
                <span>
                  {profile?.name} ·{" "}
                  {profile && transportLabels[profile.transport]}
                </span>
                <span>
                  {deviceStatusText(state)}
                  {config.defaults[kind] === device.id
                    ? " · Standardgerät"
                    : ""}
                </span>
              </div>
              <div className="station-actions">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEdit(device)}
                >
                  Bearbeiten
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!device.enabled}
                  onClick={() => setSelected(device.id)}
                >
                  Testen
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={
                    busy ||
                    !device.enabled ||
                    config.defaults[kind] === device.id
                  }
                  onClick={() =>
                    run(() =>
                      save({ type: "default", class: kind, id: device.id }),
                    )
                  }
                >
                  Als Standard
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {edit && (
        <form
          className="hardware-stack"
          onSubmit={(event) => {
            event.preventDefault();
            run(async () => {
              await save({ type: "device", device: edit });
              setEdit(null);
            });
          }}
        >
          <h3>Gerät konfigurieren</h3>
          <div className="hardware-fields">
            <label>
              Gerätename
              <input
                required
                maxLength={96}
                value={edit.name}
                onChange={(event) =>
                  setEdit({ ...edit, name: event.target.value })
                }
              />
            </label>
            <label>
              Geräteprofil
              <select
                value={edit.profileId + "/" + edit.profileVersion}
                onChange={(event) => {
                  const picked = profiles.find(
                    (item) =>
                      item.id + "/" + item.version === event.target.value,
                  );
                  if (picked)
                    setEdit({
                      ...edit,
                      profileId: picked.id,
                      profileVersion: picked.version,
                      targetId: null,
                    });
                }}
              >
                {profiles.map((item) => (
                  <option
                    key={item.id + "/" + item.version}
                    value={item.id + "/" + item.version}
                  >
                    {item.name} · v{item.version}
                  </option>
                ))}
              </select>
            </label>
            {needsTarget && (
              <label>
                Erkannter Anschluss
                <select
                  required
                  value={edit.targetId ?? ""}
                  onChange={(event) =>
                    setEdit({ ...edit, targetId: event.target.value || null })
                  }
                >
                  <option value="">Anschluss auswählen</option>
                  {edit.targetId &&
                    !targets.some((item) => item.id === edit.targetId) && (
                      <option value={edit.targetId}>
                        Gespeicherter Anschluss
                      </option>
                    )}
                  {targets.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="hardware-check">
              <input
                type="checkbox"
                checked={edit.enabled}
                onChange={(event) =>
                  setEdit({ ...edit, enabled: event.target.checked })
                }
              />{" "}
              Gerät aktiviert
            </label>
          </div>
          <div className="station-actions">
            <Button
              type="submit"
              disabled={busy || (needsTarget && !edit.targetId)}
            >
              Gerät speichern
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEdit(null)}>
              Abbrechen
            </Button>
          </div>
        </form>
      )}
      {focus && (
        <DeviceTest
          key={focus.id}
          device={focus}
          profile={lookupProfile(config, focus)}
          {...{ snapshot, ports, run }}
        />
      )}
    </div>
  );
}

function DeviceTest({
  device,
  profile,
  snapshot,
  ports,
  run,
}: {
  device: InstalledDevice;
  profile: DeviceProfile | undefined;
  snapshot: HardwareSnapshot;
  ports: HardwarePorts;
  run: (task: () => Promise<void>) => void;
}) {
  const [input, setInput] = useState(
    profile?.class === "scale" ? "ST,0.840 kg" : "0007421",
  );
  const [preview, setPreview] = useState("");
  const [acceptedWeight, setAcceptedWeight] = useState<string>();
  const state = snapshot.states.find((item) => item.deviceId === device.id);
  if (!profile) return null;
  const simulation = profile.transport === "simulated";
  async function showSample() {
    const sample = await ports.sample(device.id);
    setPreview(
      sample
        ? sample.raw +
            (sample.framing
              ? " · Abschluss " + sample.framing.terminator.toUpperCase()
              : "")
        : "Noch keine Daten empfangen.",
    );
  }
  return (
    <div className="hardware-test hardware-stack">
      <h3>{device.name} testen</h3>
      <p>{deviceStatusText(state)}</p>
      {profile.class === "scale" && (
        <div className="hardware-stack">
          <p>{weightText(snapshot.weights[device.id])}</p>
          <div className="station-actions">
            <Button
              type="button"
              variant="outline"
              disabled={snapshot.weights[device.id]?.status !== "stable"}
              onClick={() =>
                setAcceptedWeight(weightText(snapshot.weights[device.id]))
              }
            >
              Messwert im Test übernehmen
            </Button>
          </div>
          {acceptedWeight && <output>Testübernahme · {acceptedWeight}</output>}
        </div>
      )}
      {profile.class !== "printer" && simulation && (
        <label>
          Synthetische Gerätedaten
          <input
            value={input}
            maxLength={256}
            onChange={(event) => setInput(event.target.value)}
          />
        </label>
      )}
      <div className="station-actions">
        {profile.transport === "keyboardWedge" && profile.frame && (
          <WedgeCapture
            device={device}
            framing={profile.frame}
            ports={ports}
            onScan={(code) => setPreview(JSON.stringify(code))}
            onError={setPreview}
          />
        )}
        {profile.class !== "printer" && simulation && (
          <Button
            type="button"
            onClick={() =>
              run(async () => {
                await ports.simulate(device.id, input, false);
                await showSample();
              })
            }
          >
            Testdaten senden
          </Button>
        )}
        {profile.class === "printer" && (
          <>
            {profile.protocol === "pdf" && (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  run(async () => {
                    await ports.testPrint(
                      newDeviceRequestId(),
                      "otherA4",
                      device.id,
                    );
                  })
                }
              >
                A4-Testseite drucken
              </Button>
            )}
            <Button
              type="button"
              onClick={() =>
                run(async () => {
                  await ports.testPrint(
                    newDeviceRequestId(),
                    "shippingLabel",
                    device.id,
                  );
                })
              }
            >
              {profile.protocol === "zpl"
                ? "ZPL-Testetikett simulieren"
                : "PDF-Testetikett drucken"}
            </Button>
          </>
        )}
        {simulation && profile.class === "printer" && (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                run(async () => {
                  await ports.testPrint(
                    newDeviceRequestId(),
                    "shippingLabel",
                    device.id,
                    "rejected",
                  );
                })
              }
            >
              Druckablehnung simulieren
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                run(async () => {
                  await ports.testPrint(
                    newDeviceRequestId(),
                    "shippingLabel",
                    device.id,
                    "unknown",
                  );
                })
              }
            >
              Unklaren Druckausgang simulieren
            </Button>
          </>
        )}
        {simulation && profile.class !== "printer" && (
          <Button
            type="button"
            variant="outline"
            onClick={() => run(() => ports.simulate(device.id, null, true))}
          >
            Verbindungsfehler simulieren
          </Button>
        )}
        {(simulation || profile.transport === "serial") && (
          <Button
            type="button"
            variant="outline"
            onClick={() => run(() => ports.reconnect(device.id))}
          >
            Verbindung erneut testen
          </Button>
        )}
        {profile.class !== "printer" && (
          <Button type="button" variant="ghost" onClick={() => run(showSample)}>
            Letzte Rohdaten anzeigen
          </Button>
        )}
      </div>
      {preview && <output className="hardware-sample">{preview}</output>}
      {profile.class === "printer" && (
        <PrintHistory
          attempts={snapshot.attempts.filter(
            (attempt) => attempt.deviceId === device.id,
          )}
          {...{ ports, run }}
        />
      )}
    </div>
  );
}

function PrintRouting({
  config,
  run,
  save,
}: {
  config: StationConfig;
  run: (task: () => Promise<void>) => void;
  save: (change: ConfigChange) => Promise<void>;
}) {
  const [kind, setKind] = useState<DocumentType>("shippingLabel");
  const route = config.routes.find((item) => item.documentType === kind);
  const printers = config.devices.filter(
    (device) =>
      device.enabled && lookupProfile(config, device)?.class === "printer",
  );
  const [deviceId, setDeviceId] = useState(
    route?.deviceId ?? config.defaults.printer ?? "",
  );
  const [options, setOptions] = useState<PrintParameters>(
    route?.parameters ?? printDefaults(kind),
  );

  function changeDocument(documentType: DocumentType) {
    const existing = config.routes.find(
      (item) => item.documentType === documentType,
    );
    setKind(documentType);
    setDeviceId(existing?.deviceId ?? config.defaults.printer ?? "");
    setOptions(existing?.parameters ?? printDefaults(documentType));
  }

  return (
    <form
      className="hardware-stack"
      onSubmit={(event) => {
        event.preventDefault();
        run(() =>
          save({
            type: "route",
            route: { documentType: kind, deviceId, parameters: options },
          }),
        );
      }}
    >
      <div className="hardware-fields">
        <label>
          Dokumenttyp
          <select
            value={kind}
            onChange={(event) =>
              changeDocument(event.target.value as DocumentType)
            }
          >
            {documentTypes.map((item) => (
              <option value={item} key={item}>
                {documentLabels[item]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Standarddrucker
          <select
            required
            value={deviceId}
            onChange={(event) => {
              const id = event.target.value;
              setDeviceId(id);
              const profile = lookupProfile(
                config,
                printers.find((printer) => printer.id === id),
              );
              setOptions({
                ...options,
                format: profile?.protocol === "zpl" ? "zpl" : "pdf",
              });
            }}
          >
            <option value="">Drucker auswählen</option>
            {printers.map((item) => (
              <option value={item.id} key={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Ausgabeformat
          <input readOnly value={options.format.toUpperCase()} />
        </label>
        <label>
          Breite (mm)
          <input
            type="number"
            min={20}
            max={500}
            required
            value={options.widthMm}
            onChange={(event) =>
              setOptions({ ...options, widthMm: event.target.valueAsNumber })
            }
          />
        </label>
        <label>
          Höhe (mm)
          <input
            type="number"
            min={20}
            max={500}
            required
            value={options.heightMm}
            onChange={(event) =>
              setOptions({ ...options, heightMm: event.target.valueAsNumber })
            }
          />
        </label>
        <label>
          Exemplare
          <input
            type="number"
            min={1}
            max={5}
            required
            value={options.copies}
            onChange={(event) =>
              setOptions({ ...options, copies: event.target.valueAsNumber })
            }
          />
        </label>
        <label>
          Ausrichtung
          <select
            value={options.landscape ? "landscape" : "portrait"}
            onChange={(event) =>
              setOptions({
                ...options,
                landscape: event.target.value === "landscape",
              })
            }
          >
            <option value="portrait">Hochformat</option>
            <option value="landscape">Querformat</option>
          </select>
        </label>
        <label>
          Skalierung
          <select
            value={options.scaling}
            onChange={(event) =>
              setOptions({
                ...options,
                scaling: event.target.value === "fit" ? "fit" : "actualSize",
              })
            }
          >
            <option value="actualSize">Originalgröße</option>
            {![
              "shippingLabel",
              "itemLabel",
              "binLabel",
              "returnLabel",
            ].includes(kind) && (
              <option value="fit">In bedruckbare Fläche einpassen</option>
            )}
          </select>
        </label>
        <label>
          Auflösung
          <select
            value={options.dpi ?? ""}
            onChange={(event) =>
              setOptions({
                ...options,
                dpi: event.target.value ? Number(event.target.value) : null,
              })
            }
          >
            <option value="">Druckerstandard</option>
            {[203, 300, 600].map((value) => (
              <option key={value} value={value}>
                {value} dpi
              </option>
            ))}
          </select>
        </label>
      </div>
      <Button type="submit" disabled={!deviceId}>
        Zuordnung speichern
      </Button>
    </form>
  );
}

function DiagnosticPanel({
  ports,
  snapshot,
  run,
}: {
  ports: HardwarePorts;
  snapshot: HardwareSnapshot;
  run: (task: () => Promise<void>) => void;
}) {
  const [selected, setSelected] = useState("");
  const device = snapshot.config.devices.find((entry) => entry.id === selected);
  return (
    <div className="hardware-stack">
      <div className="station-actions">
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            run(async () => {
              downloadJson(
                "orbit-packtisch-diagnose.json",
                await ports.report(),
              );
            })
          }
        >
          Bereinigte Diagnose exportieren
        </Button>
      </div>
      <label>
        Gerät für Diagnosetest
        <select
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
        >
          <option value="">Gerät auswählen</option>
          {snapshot.config.devices
            .filter((entry) => entry.enabled)
            .map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
        </select>
      </label>
      {device && (
        <DeviceTest
          device={device}
          key={device.id}
          profile={lookupProfile(snapshot.config, device)}
          {...{ ports, snapshot, run }}
        />
      )}
      <PrintHistory attempts={snapshot.attempts} {...{ ports, run }} />
    </div>
  );
}

export function PrintHistory({
  attempts,
  ports,
  run,
}: {
  attempts: PrintAttempt[];
  ports: HardwarePorts;
  run: (task: () => Promise<void>) => void;
}) {
  const [selected, setSelected] = useState<PrintAttempt>();
  const [reason, setReason] = useState("");
  const [action, setAction] = useState<"resolve" | "reprint">("reprint");
  if (attempts.length === 0) return <p>Keine Druckversuche.</p>;
  return (
    <div className="hardware-stack">
      <h3>Druckversuche</h3>
      <ul className="hardware-list">
        {attempts.map((attempt) => {
          const missing = attempt.state === "unknown" && !attempt.resolution;
          const latest =
            attempts.find((entry) => entry.jobId === attempt.jobId)?.id ===
            attempt.id;
          return (
            <li key={attempt.id}>
              <div className="order-summary">
                <strong>
                  {documentLabels[attempt.documentType]} ·{" "}
                  {printStates[attempt.state]}
                </strong>
                <span>
                  {new Date(attempt.createdMs).toLocaleString("de-DE")} ·
                  Versuch {attempt.id.slice(0, 8)}
                  {attempt.spoolId
                    ? " · Warteschlangen-ID " + attempt.spoolId
                    : ""}
                </span>
                {attempt.reason && (
                  <span>Nachdruckgrund · {attempt.reason}</span>
                )}
                {attempt.resolution && (
                  <span>Klärung · {attempt.resolution}</span>
                )}
                {attempt.error && (
                  <span>
                    {describeHardware(new HardwareError(attempt.error))}
                  </span>
                )}
              </div>
              {missing && attempt.spoolId && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    run(async () => {
                      await ports.reconcile(attempt.id);
                    })
                  }
                >
                  Warteschlange abgleichen
                </Button>
              )}
              {latest &&
                !["waiting", "submitting", "submitted"].includes(
                  attempt.state,
                ) && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setSelected(attempt);
                      setReason("");
                      setAction(missing ? "resolve" : "reprint");
                    }}
                  >
                    {missing ? "Ausgang klären" : "Nachdruck vorbereiten"}
                  </Button>
                )}
            </li>
          );
        })}
      </ul>
      {selected && (
        <form
          className="hardware-stack"
          onSubmit={(event) => {
            event.preventDefault();
            run(async () => {
              if (action === "resolve")
                await ports.resolve(selected.id, reason.trim());
              else
                await ports.reprint(
                  selected.id,
                  newDeviceRequestId(),
                  reason.trim(),
                );
              setSelected(undefined);
            });
          }}
        >
          <label>
            {action === "resolve"
              ? "Beobachtetes Ergebnis nach Prüfung"
              : "Nachdruckgrund"}
            <input
              required
              maxLength={160}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <div className="station-actions">
            <Button type="submit" disabled={!reason.trim()}>
              {action === "resolve"
                ? "Klärung speichern"
                : "Nachdruck bestätigen"}
            </Button>
            <Button
              variant="ghost"
              type="button"
              onClick={() => setSelected(undefined)}
            >
              Abbrechen
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
