import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface Config {
  production: boolean;
  host: string;
  port: number;
  secret: string;
  dataDir: string;
  webDir: string | null;
  corsOrigins: string[];
}

/** What the Tauri webview reports as its origin: iOS/macOS, then Android. */
const APP_ORIGINS = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"];

/** server/, whether running from src/ or dist/src/. */
export function serverRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, "package.json"))) dir = dirname(dir);
  return dir;
}

export function loadConfig(): Config {
  const root = serverRoot();
  const envFile = join(root, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const env = process.env;

  const production = env.NODE_ENV === "production";
  const dataDir = resolve(root, env.DATA_DIR || "data");
  mkdirSync(dataDir, { recursive: true });
  const webDir = resolve(root, env.WEB_DIR || "../frontend/dist");
  const port = Number(env.PORT || 4100);

  return {
    production,
    host: env.HOST || "127.0.0.1",
    port,
    secret: env.APP_SECRET || devSecret(production, dataDir),
    dataDir,
    webDir: existsSync(join(webDir, "index.html")) ? webDir : null,
    corsOrigins: [
      ...APP_ORIGINS,
      ...(production ? [] : ["http://localhost:5173", "http://localhost:5174", "http://localhost:5175"]),
      ...(env.CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
    ],
  };
}

function devSecret(production: boolean, dataDir: string): string {
  if (production) throw new Error("APP_SECRET must be set in production. Generate one with: openssl rand -hex 32");
  const file = join(dataDir, "dev-secret");
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
  return readFileSync(file, "utf8").trim();
}
