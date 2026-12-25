import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Same origin as the API in development, as in production, so cookies behave the same.
    proxy: { "/api": "http://localhost:4100", "/media": "http://localhost:4100" },
  },
});
