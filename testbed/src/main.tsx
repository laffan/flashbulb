import { platform, tokenStore } from "@flashbulb/frontend/platform.ts";
import "@flashbulb/frontend/styles.css";
import "@flashbulb/frontend/admin/admin.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { nativeFetch } from "./native.ts";
import { Testbed } from "./Testbed.tsx";
import "./testbed.css";

// The shared API client, as a bearer-token client whose login lasts until the window closes.
let token: string | null = null;
platform.client = "app";
platform.fetch = nativeFetch;
tokenStore.get = () => token;
tokenStore.set = (next) => void (token = next);

createRoot(document.getElementById("root")!).render(<StrictMode><Testbed /></StrictMode>);
