import { render } from "../prompts.ts";
import type { Connection, Host, HttpTemplate } from "../types.ts";
import { ProviderError } from "../types.ts";
import type { Provider } from "./index.ts";
import { dataUrl, fromBase64, imageResult, joinUrl, postJson, toBase64 } from "./shared.ts";

/**
 * Any JSON-over-HTTP service: Replicate, fal, a university inference server, a ComfyUI wrapper.
 * The connection supplies a body template and says where in the response the result is.
 * The service must answer synchronously; polling is not supported.
 */
export const http: Provider = {
  label: "Custom HTTP",
  defaultBaseUrl: "",
  needsKey: false,
  examples: {},

  async editImage(c, r, h) {
    const { mime, bytes, width, height } = r.image;
    const result = await call(c, c.imageTemplate, h, {
      model: r.model, prompt: r.prompt, severity: r.severity, width, height,
      image_base64: toBase64(bytes),
      image_data_url: dataUrl(mime, bytes),
    });
    if (result.startsWith("data:")) return imageResult(fromBase64(result.slice(result.indexOf(",") + 1)));
    if (/^https?:\/\//.test(result)) {
      const res = await h.fetch(result, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new ProviderError(`Could not download the result image: HTTP ${res.status}`, { status: res.status });
      return imageResult(new Uint8Array(await res.arrayBuffer()));
    }
    return imageResult(fromBase64(result));
  },

  async rewriteText(c, r, h) {
    return call(c, c.textTemplate, h, {
      model: r.model, prompt: r.prompt, system: r.system, text: r.text, severity: r.severity,
    });
  },
};

async function call(c: Connection, template: HttpTemplate | undefined, h: Host, vars: Record<string, string | number>): Promise<string> {
  if (!c.baseUrl) throw new ProviderError(`Connection "${c.name}" has no base URL`);
  if (!template) throw new ProviderError(`Connection "${c.name}" has no request template for this kind of task`);
  const url = joinUrl(c.baseUrl, render(template.path ?? "", vars));
  const json = await postJson(h, c, url, {}, fill(template.body, vars));
  const result = template.resultPath.split(".").reduce<any>((v, key) => v?.[key], json);
  if (typeof result !== "string") throw new ProviderError(`Nothing usable at "${template.resultPath}" in the response`);
  return result;
}

/** Fills placeholders inside parsed JSON, so values never need escaping. A lone "{{severity}}" stays a number. */
export function fill(node: unknown, vars: Record<string, string | number>): unknown {
  if (typeof node === "string") {
    const lone = /^\{\{\s*([a-z_0-9]+)\s*\}\}$/.exec(node);
    if (lone && lone[1]! in vars) return vars[lone[1]!];
    return render(node, vars);
  }
  if (Array.isArray(node)) return node.map((n) => fill(n, vars));
  if (typeof node === "object" && node !== null) {
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fill(v, vars)]));
  }
  return node;
}
