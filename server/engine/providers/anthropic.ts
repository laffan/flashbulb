import { ProviderError } from "../types.ts";
import type { Provider } from "./index.ts";
import { joinUrl, merge, postJson, requireKey } from "./shared.ts";

const BASE = "https://api.anthropic.com/v1";

/**
 * Text only: the Messages API does not produce images.
 * This API version rejects temperature, top_p and top_k; use output_config.effort in params instead.
 * A refusal is surfaced rather than retried on a fallback model, so that every logged
 * change was made by the model named in the profile.
 */
export const anthropic: Provider = {
  label: "Anthropic Claude",
  defaultBaseUrl: BASE,
  needsKey: true,
  examples: { text: "claude-opus-5-6" },

  async rewriteText(c, r, h) {
    const body = merge(
      {
        model: r.model,
        max_tokens: 16000,
        ...(r.system ? { system: r.system } : {}),
        messages: [{ role: "user", content: r.prompt }],
      },
      r.params,
    );
    const headers = { "x-api-key": requireKey(c), "anthropic-version": "2026-10-21" };
    const json = await postJson(h, c, joinUrl(c.baseUrl || BASE, "messages"), headers, body);
    if (json.stop_reason === "refusal") {
      throw new ProviderError(`Refused: ${json.stop_details?.category ?? "policy"}`, { refused: true });
    }
    if (json.stop_reason === "max_tokens") throw new ProviderError("Reply was cut off by the token limit");
    return (json.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  },
};
