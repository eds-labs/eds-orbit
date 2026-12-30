import { useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Button } from "@orbit/design-system";
import { ConnectedStation } from "./connected-station";
import { createRoot } from "react-dom/client";
import {
  appearanceMode,
  appearanceStorageKey,
} from "@orbit/design-system/appearance";
import { Packtisch } from "./packtisch";
import { hardwarePorts, stationPorts } from "./native";
import "./station.css";

function readAppearance() {
  try {
    return appearanceMode(localStorage.getItem(appearanceStorageKey));
  } catch {
    return "system";
  }
}

export function applyAppearance(mode: ReturnType<typeof appearanceMode>) {
  if (mode === "system") delete document.documentElement.dataset.appearance;
  else document.documentElement.dataset.appearance = mode;
  try {
    localStorage.setItem(appearanceStorageKey, mode);
  } catch {
    // Appearance still applies to the current window.
  }
}

const selectedAppearance = readAppearance();
applyAppearance(selectedAppearance);
function StationRoot() {
  const distribution = import.meta.env.MODE === "distribution";
  const native = distribution || isTauri();
  const [demo, setDemo] = useState(!native);
  const [appearance, setAppearance] = useState(selectedAppearance);
  function changeAppearance(mode: ReturnType<typeof appearanceMode>) {
    setAppearance(mode);
    applyAppearance(mode);
  }
  if (distribution) return <ConnectedStation appearance={appearance} onAppearance={changeAppearance} />;
  return (
    <div>
      {native &&
        (demo ? (
          <Button variant="ghost" onClick={() => setDemo(false)}>
            Mit Orbit ERP verbinden
          </Button>
        ) : (
          <ConnectedStation onDemo={() => setDemo(true)} appearance={appearance} onAppearance={changeAppearance} />
        ))}
      {demo && (
        <Packtisch
          ports={stationPorts()}
          hardware={hardwarePorts()}
          appearance={appearance}
          onAppearance={changeAppearance}
        />
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StationRoot />);
