import { useRef, useState } from "react";
import { Button } from "@orbit/design-system";
import {
  newDeviceRequestId,
  deviceProfiles,
  HardwareError,
  type ConfigChange,
  type DeviceProfile,
} from "@orbit/desktop-core";
import { downloadJson, transportLabels } from "./hardware-ui";

export function ProfileEditor({
  profiles,
  save,
  run,
}: {
  profiles: DeviceProfile[];
  save: (change: ConfigChange) => Promise<void>;
  run: (task: () => Promise<void>) => void;
}) {
  const [chosen, setChosen] = useState("");
  const [draft, setDraft] = useState<DeviceProfile>();
  const input = useRef<HTMLInputElement>(null);
  const profile =
    profiles.find((entry) => entry.id + "/" + entry.version === chosen) ??
    profiles[0];
  const preview = draft ?? profile;
  const builtIn =
    profile?.id.startsWith("builtin-") || profile?.id.startsWith("sim-");

  function edit() {
    if (!profile) return;
    setDraft({
      ...profile,
      id: builtIn ? newDeviceRequestId() : profile.id,
      version: builtIn
        ? 1
        : Math.max(
            ...profiles
              .filter((entry) => entry.id === profile.id)
              .map((entry) => entry.version),
          ) + 1,
      name: builtIn
        ? (profile.name + " (eigenes Profil)").slice(0, 96)
        : profile.name,
    });
  }

  return (
    <div className="hardware-stack">
      <label>
        Vorhandenes Geräteprofil
        <select
          value={profile ? profile.id + "/" + profile.version : ""}
          onChange={(event) => {
            setChosen(event.target.value);
            setDraft(undefined);
          }}
        >
          {profiles.map((entry) => (
            <option
              key={entry.id + "/" + entry.version}
              value={entry.id + "/" + entry.version}
            >
              {entry.name} · v{entry.version}
            </option>
          ))}
        </select>
      </label>
      {preview && (
        <p>
          {transportLabels[preview.transport]} · Profilversion {preview.version}
        </p>
      )}
      <div className="station-actions">
        <Button
          type="button"
          variant="outline"
          onClick={edit}
          disabled={!profile || !!draft}
        >
          {builtIn
            ? "Eigenes Profil erstellen"
            : "Neue Profilversion bearbeiten"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            downloadJson("orbit-geraeteprofile.json", {
              schemaVersion: 1,
              profiles,
            })
          }
        >
          Profile exportieren
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => input.current?.click()}
        >
          Profile importieren
        </Button>
        <input
          ref={input}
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
              const data: unknown = JSON.parse(await file.text());
              if (
                !data ||
                typeof data !== "object" ||
                !("schemaVersion" in data) ||
                data.schemaVersion !== 1 ||
                !("profiles" in data)
              ) {
                throw new HardwareError("INVALID_INPUT");
              }
              const result = deviceProfiles.safeParse(data.profiles);
              if (!result.success) throw new HardwareError("INVALID_INPUT");
              await save({ type: "import", profiles: result.data });
            });
          }}
        />
      </div>
      {draft && (
        <form
          className="hardware-stack"
          onSubmit={(event) => {
            event.preventDefault();
            run(async () => {
              await save({ type: "profile", profile: draft });
              setChosen(draft.id + "/" + draft.version);
              setDraft(undefined);
            });
          }}
        >
          <div className="hardware-fields">
            <label>
              Profilname
              <input
                value={draft.name}
                required
                maxLength={96}
                onChange={(event) =>
                  setDraft({ ...draft, name: event.target.value })
                }
              />
            </label>
            <label>
              Hersteller
              <input
                value={draft.manufacturer ?? ""}
                maxLength={96}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    manufacturer: event.target.value || null,
                  })
                }
              />
            </label>
            <label>
              Modell
              <input
                value={draft.model ?? ""}
                maxLength={96}
                onChange={(event) =>
                  setDraft({ ...draft, model: event.target.value || null })
                }
              />
            </label>
          </div>
          <details className="hardware-expert">
            <summary>Experteneinstellungen</summary>
            {draft.frame && (
              <fieldset className="hardware-fields">
                <legend>Datenrahmen</legend>
                <label>
                  Präfix
                  <input
                    value={draft.frame.prefix}
                    maxLength={32}
                    onChange={(event) =>
                      draft.frame &&
                      setDraft({
                        ...draft,
                        frame: { ...draft.frame, prefix: event.target.value },
                      })
                    }
                  />
                </label>
                <label>
                  Abschlusszeichen
                  <select
                    value={draft.frame.terminator}
                    onChange={(event) =>
                      draft.frame &&
                      setDraft({
                        ...draft,
                        frame: {
                          ...draft.frame,
                          terminator: event.target.value as NonNullable<
                            DeviceProfile["frame"]
                          >["terminator"],
                        },
                      })
                    }
                  >
                    <option value="enter">Enter (CR)</option>
                    <option value="tab">Tab</option>
                    {draft.transport !== "keyboardWedge" && (
                      <>
                        <option value="crLf">CR/LF</option>
                        <option value="lf">LF</option>
                      </>
                    )}
                  </select>
                </label>
                <label>
                  Kodierung
                  <select
                    value={draft.frame.encoding}
                    onChange={(event) =>
                      draft.frame &&
                      setDraft({
                        ...draft,
                        frame: {
                          ...draft.frame,
                          encoding:
                            event.target.value === "utf8" ? "utf8" : "ascii",
                        },
                      })
                    }
                  >
                    <option value="ascii">ASCII</option>
                    <option value="utf8">UTF-8</option>
                  </select>
                </label>
                <label>
                  Maximale Länge (Bytes)
                  <input
                    type="number"
                    min={1}
                    max={1024}
                    required
                    value={draft.frame.maxBytes}
                    onChange={(event) =>
                      draft.frame &&
                      setDraft({
                        ...draft,
                        frame: {
                          ...draft.frame,
                          maxBytes: event.target.valueAsNumber,
                        },
                      })
                    }
                  />
                </label>
                <label>
                  Zeitlimit (ms)
                  <input
                    type="number"
                    min={50}
                    max={5000}
                    required
                    value={draft.frame.timeoutMs}
                    onChange={(event) =>
                      draft.frame &&
                      setDraft({
                        ...draft,
                        frame: {
                          ...draft.frame,
                          timeoutMs: event.target.valueAsNumber,
                        },
                      })
                    }
                  />
                </label>
                <label>
                  GS1-Ersatzsequenz
                  <input
                    value={draft.frame.gs1Escape ?? ""}
                    maxLength={12}
                    onChange={(event) =>
                      draft.frame &&
                      setDraft({
                        ...draft,
                        frame: {
                          ...draft.frame,
                          gs1Escape: event.target.value || null,
                        },
                      })
                    }
                  />
                </label>
              </fieldset>
            )}
            {draft.serial && (
              <fieldset className="hardware-fields">
                <legend>Serieller Anschluss</legend>
                {(["baudRate", "dataBits", "stopBits"] as const).map(
                  (field) => (
                    <label key={field}>
                      {
                        {
                          baudRate: "Baudrate",
                          dataBits: "Datenbits",
                          stopBits: "Stoppbits",
                        }[field]
                      }
                      <input
                        type="number"
                        min={
                          field === "baudRate"
                            ? 300
                            : field === "dataBits"
                              ? 5
                              : 1
                        }
                        max={
                          field === "baudRate"
                            ? 1000000
                            : field === "dataBits"
                              ? 8
                              : 2
                        }
                        required
                        value={draft.serial?.[field]}
                        onChange={(event) =>
                          draft.serial &&
                          setDraft({
                            ...draft,
                            serial: {
                              ...draft.serial,
                              [field]: event.target.valueAsNumber,
                            },
                          })
                        }
                      />
                    </label>
                  ),
                )}
                <label>
                  Parität
                  <select
                    value={draft.serial.parity}
                    onChange={(event) =>
                      draft.serial &&
                      setDraft({
                        ...draft,
                        serial: {
                          ...draft.serial,
                          parity: event.target.value as NonNullable<
                            DeviceProfile["serial"]
                          >["parity"],
                        },
                      })
                    }
                  >
                    <option value="none">Keine</option>
                    <option value="even">Gerade</option>
                    <option value="odd">Ungerade</option>
                  </select>
                </label>
                <label>
                  Handshake
                  <select
                    value={draft.serial.handshake}
                    onChange={(event) =>
                      draft.serial &&
                      setDraft({
                        ...draft,
                        serial: {
                          ...draft.serial,
                          handshake: event.target.value as NonNullable<
                            DeviceProfile["serial"]
                          >["handshake"],
                        },
                      })
                    }
                  >
                    <option value="none">Keiner</option>
                    <option value="hardware">Hardware</option>
                    <option value="software">Software</option>
                  </select>
                </label>
              </fieldset>
            )}
            {draft.scale && (
              <fieldset className="hardware-fields">
                <legend>Gewichtsverarbeitung</legend>
                <label>
                  Einheit ohne Protokollangabe
                  <select
                    value={draft.scale.defaultUnit}
                    onChange={(event) =>
                      draft.scale &&
                      setDraft({
                        ...draft,
                        scale: {
                          ...draft.scale,
                          defaultUnit: event.target.value === "g" ? "g" : "kg",
                        },
                      })
                    }
                  >
                    <option value="kg">kg</option>
                    <option value="g">g</option>
                  </select>
                </label>
                {(
                  [
                    ["stabilitySamples", "Mindestanzahl Messwerte", 2, 30],
                    [
                      "stabilityWindowMs",
                      "Stabilitätsfenster (ms)",
                      100,
                      10000,
                    ],
                    ["stabilityDeltaMg", "Maximale Streuung (mg)", 0, 100000],
                    ["staleAfterMs", "Messwert veraltet nach (ms)", 250, 30000],
                    ["pollIntervalMs", "Abfrageintervall (ms)", 100, 10000],
                  ] as const
                ).map(([field, label, min, max]) => (
                  <label key={field}>
                    {label}
                    <input
                      type="number"
                      min={min}
                      max={max}
                      required
                      value={draft.scale?.[field]}
                      onChange={(event) =>
                        draft.scale &&
                        setDraft({
                          ...draft,
                          scale: {
                            ...draft.scale,
                            [field]: event.target.valueAsNumber,
                          },
                        })
                      }
                    />
                  </label>
                ))}
              </fieldset>
            )}
          </details>
          <div className="station-actions">
            <Button type="submit">Profilversion speichern</Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setDraft(undefined)}
            >
              Abbrechen
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
