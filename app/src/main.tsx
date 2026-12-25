import { App } from "@flashbulb/frontend/App.tsx";
import { platform } from "@flashbulb/frontend/platform.ts";
import "@flashbulb/frontend/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router";
import "./app.css";

platform.client = "app";
platform.apiBase = import.meta.env.VITE_API_BASE;

// The files are inside the app, so there is no server to answer a path like /p/123 after a reload.
createRoot(document.getElementById("root")!).render(
  <StrictMode><HashRouter><App /></HashRouter></StrictMode>,
);
