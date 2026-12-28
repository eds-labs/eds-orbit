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
createRoot(document.getElementById("root")!).render(
  <Packtisch
    ports={stationPorts()}
    hardware={hardwarePorts()}
    appearance={selectedAppearance}
    onAppearance={applyAppearance}
  />,
);
