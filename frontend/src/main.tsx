import { lazy, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App.tsx";
import "./styles.css";

const Admin = lazy(() => import("./admin/Admin.tsx"));

createRoot(document.getElementById("root")!).render(
  <StrictMode><BrowserRouter><App adminPage={<Admin />} /></BrowserRouter></StrictMode>,
);
