import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const PORT = 5174;

export default defineConfig(({ command, mode }) => {
  // Set by `tauri ios dev` and `tauri android dev` when a real phone has to reach this computer.
  const host = process.env.TAURI_DEV_HOST;
  const api = loadEnv(mode, import.meta.dirname).VITE_API_BASE?.replace(/\/+$/, "");

  // Only the Tauri CLI sets TAURI_ENV_PLATFORM. A plain `vite build` may leave the address out.
  if (command === "build" && process.env.TAURI_ENV_PLATFORM && !api?.startsWith("https://")) {
    throw new Error("Set VITE_API_BASE to the server's https:// address in app/.env before building the app.");
  }

  return {
    plugins: [react()],
    clearScreen: false,
    define: {
      // In development, calls go to this dev server by its full address and are passed on to the API.
      // A relative address would go through Tauri's own proxy, which loses POST bodies on Android.
      "import.meta.env.VITE_API_BASE": JSON.stringify(command === "serve" ? `http://${host || "localhost"}:${PORT}` : (api ?? "")),
    },
    server: {
      port: PORT,
      strictPort: true,
      host: host || false,
      hmr: host ? { protocol: "ws", host, port: PORT + 100 } : undefined,
      watch: { ignored: ["**/src-tauri/**"] },
      // Leave CORS to the API, so its rules for the app's origin are exercised in development too.
      cors: false,
      proxy: { "/api": "http://localhost:4100", "/media": "http://localhost:4100" },
    },
  };
});
