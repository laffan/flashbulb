import { render } from "../prompts.ts";
import type { Connection, Host } from "../types.ts";
import { ProviderError } from "../types.ts";

const TIMEOUT_MS = 5 * 60_000;

type Json = Record<string, any>;

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64.replace(/\s/g, ""));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function dataUrl(mime: string, bytes: Uint8Array): string {
  return `data:${mime};base64,${toBase64(bytes)}`;
}

/** Identifies an image by its first bytes rather than trusting a declared type. */
export function sniffMime(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return "image/webp";
  return null;
}

export function imageResult(bytes: Uint8Array) {
  const mime = sniffMime(bytes);
  if (!mime) throw new ProviderError("Provider returned something that is not a JPEG, PNG or WebP image");
  return { bytes, mime };
}

export function merge(base: Json, extra: Json): Json {
  const out: Json = { ...base };
  for (const [k, v] of Object.entries(extra)) {
    const plain = (x: unknown) => typeof x === "object" && x !== null && !Array.isArray(x);
    out[k] = plain(v) && plain(out[k]) ? merge(out[k], v as Json) : v;
  }
  return out;
}

export function joinUrl(base: string, path: string): string {
  return path ? `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}` : base;
}

export function requireKey(c: Connection): string {
  if (!c.apiKey) throw new ProviderError(`Connection "${c.name}" has no API key`);
  return c.apiKey;
}

/** Keys must not reach logs or the admin page through an echoed error. */
function redact(text: string, c: Connection): string {
  return c.apiKey ? text.replaceAll(c.apiKey, "[key]") : text;
}

export async function postJson(host: Host, c: Connection, url: string, headers: Record<string, string>, body: unknown): Promise<Json> {
  const extra = Object.fromEntries(
    Object.entries(c.headers ?? {}).map(([k, v]) => [k, render(v, { api_key: c.apiKey ?? "" })]),
  );
  let res: Response;
  let text: string;
  try {
    res = await host.fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers, ...extra },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await res.text();
  } catch (e) {
    throw new ProviderError(redact(`Could not reach ${new URL(url).host}: ${e instanceof Error ? e.message : e}`, c));
  }
  let json: Json = {};
  try {
    json = JSON.parse(text);
  } catch {
    if (res.ok) throw new ProviderError("Provider returned a response that is not JSON", { status: res.status });
  }
  if (!res.ok) {
    const err = json.error ?? json;
    const message = typeof err === "string" ? err : (err?.message ?? json.detail ?? text.slice(0, 300));
    const code = `${err?.code ?? ""} ${err?.type ?? ""}`;
    throw new ProviderError(redact(`HTTP ${res.status}: ${typeof message === "string" ? message : JSON.stringify(message)}`, c).slice(0, 600), {
      status: res.status,
      refused: /moderation|content_policy|content_filter/i.test(code),
    });
  }
  return json;
}
