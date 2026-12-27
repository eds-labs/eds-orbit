import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  server: { host: "127.0.0.1", port: 4324, strictPort: true },
  build: { target: ["chrome120", "safari17.5"] },
});
