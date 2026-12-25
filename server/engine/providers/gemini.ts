import type { Connection } from "../types.ts";
import { ProviderError } from "../types.ts";
import type { Provider } from "./index.ts";
import { fromBase64, imageResult, joinUrl, merge, postJson, requireKey, toBase64 } from "./shared.ts";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const BLOCKED = /SAFETY|PROHIBITED|BLOCKLIST|RECITATION|SPII/;

const url = (c: Connection, model: string) =>
  joinUrl(c.baseUrl || BASE, `models/${encodeURIComponent(model)}:generateContent`);

function parts(json: Record<string, any>): Record<string, any>[] {
  const blocked = json.promptFeedback?.blockReason;
  if (blocked) throw new ProviderError(`Refused: ${blocked}`, { refused: true });
  const candidate = json.candidates?.[0];
  const reason: string = candidate?.finishReason ?? "";
  if (BLOCKED.test(reason)) throw new ProviderError(`Refused: ${reason}`, { refused: true });
  if (reason === "MAX_TOKENS") throw new ProviderError("Reply was cut off by the token limit");
  return (candidate?.content?.parts ?? []).filter((p: Record<string, any>) => !p.thought);
}

/** Uses generateContent for both images and text. */
export const gemini: Provider = {
  label: "Google Gemini",
  defaultBaseUrl: BASE,
  needsKey: true,
  examples: { image: "gemini-nano-banana-3", text: "gemini-3.8-flash" },

  async editImage(c, r, h) {
    const { width, height, mime, bytes } = r.image;
    const aspectRatio = width === height ? "1:1" : width > height ? "3:2" : "2:3";
    const body = merge(
      {
        contents: [{ role: "user", parts: [{ text: r.prompt }, { inlineData: { mimeType: mime, data: toBase64(bytes) } }] }],
        generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio } },
      },
      r.params,
    );
    const json = await postJson(h, c, url(c, r.model), { "x-goog-api-key": requireKey(c) }, body);
    const data = parts(json).find((p) => p.inlineData?.data)?.inlineData.data;
    if (!data) throw new ProviderError("Response contained no image");
    return imageResult(fromBase64(data));
  },

  async rewriteText(c, r, h) {
    const body = merge(
      {
        ...(r.system ? { systemInstruction: { parts: [{ text: r.system }] } } : {}),
        contents: [{ role: "user", parts: [{ text: r.prompt }] }],
      },
      r.params,
    );
    const json = await postJson(h, c, url(c, r.model), { "x-goog-api-key": requireKey(c) }, body);
    return parts(json).map((p) => p.text ?? "").join("");
  },
};
