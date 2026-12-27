import { appearanceStorageKey } from "@orbit/design-system/appearance";

export {
  appearanceModes,
  appearanceMode,
  appearanceStorageKey,
  type AppearanceMode,
} from "@orbit/design-system/appearance";

// Static and independent of React. The browser applies a saved override before
// painting the page. Without an override, CSS follows the system preference.
export const appearanceBootstrap = `
  try {
    const mode = localStorage.getItem(${JSON.stringify(appearanceStorageKey)});
    if (mode === "light" || mode === "dark") {
      document.documentElement.dataset.appearance = mode;
    }
  } catch {
    // Storage can be unavailable. Keep the system appearance.
  }
`;
