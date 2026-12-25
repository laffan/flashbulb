import { ProviderError } from "../types.ts";
import type { Provider } from "./index.ts";
import { dataUrl, fromBase64, imageResult, joinUrl, merge, postJson, requireKey } from "./shared.ts";

const BASE = "https://api.openai.com/v1";

/**
 * Images: POST /images/edits with a JSON body.
 * Text: POST /chat/completions, chosen over newer endpoints because OpenAI-compatible
 * servers (Ollama, vLLM, LM Studio, OpenRouter) implement it.
 */
export const openai: Provider = {
  label: "OpenAI or compatible",
  defaultBaseUrl: BASE,
  needsKey: false,
  examples: { image: "gpt-image-2.6-sunburst", text: "gpt-5.5" },

  async editImage(c, r, h) {
    const { width, height } = r.image;
    const size = width === height ? "1024x1024" : width > height ? "1536x1024" : "1024x1536";
    const body = merge(
      { model: r.model, prompt: r.prompt, size, images: [{ image_url: dataUrl(r.image.mime, r.image.bytes) }] },
      r.params,
    );
    const json = await postJson(h, c, joinUrl(c.baseUrl || BASE, "images/edits"), auth(c), body);
    const b64 = json.data?.[0]?.b64_json;
    if (!b64) throw new ProviderError("Response contained no image");
    return imageResult(fromBase64(b64));
  },

  async rewriteText(c, r, h) {
    const messages = [
      ...(r.system ? [{ role: "system", content: r.system }] : []),
      { role: "user", content: r.prompt },
    ];
    const json = await postJson(h, c, joinUrl(c.baseUrl || BASE, "chat/completions"), auth(c), merge({ model: r.model, messages }, r.params));
    const choice = json.choices?.[0];
    if (choice?.message?.refusal || choice?.finish_reason === "content_filter") {
      throw new ProviderError(`Refused: ${choice.message?.refusal ?? "content filter"}`, { refused: true });
    }
    if (choice?.finish_reason === "length") throw new ProviderError("Reply was cut off by the token limit");
    return choice?.message?.content ?? "";
  },
};

/** Local compatible servers often need no key; the real OpenAI API does. */
function auth(c: Parameters<typeof requireKey>[0]): Record<string, string> {
  if (!c.baseUrl) requireKey(c);
  return c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {};
}
