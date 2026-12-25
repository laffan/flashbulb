import { editImage, rewriteText } from "./providers/index.ts";
import type { EditedImage } from "./providers/index.ts";
import type { Connection, Host, ImageBytes } from "./types.ts";

const TEXT = "We ate lunch by the harbour and Sam dropped his sandwich.";

/** 1024 x 1024, for the host to turn into a bitmap. */
export const DRAWING_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
  <rect width="1024" height="640" fill="#9cc3e6"/><rect y="640" width="1024" height="384" fill="#5b8c5a"/>
  <rect x="600" y="420" width="260" height="260" fill="#d9c7a3"/><polygon points="570,420 730,290 890,420" fill="#7a4b3a"/>
  <circle cx="260" cy="620" r="110" fill="#d0312d"/></svg>`;

export interface CheckResult {
  ok: boolean;
  ms: number;
  text?: string;
  image?: EditedImage;
  error?: string;
}

/** One small real call, to check a key and model without touching anyone's photo. `drawing` is DRAWING_SVG as a bitmap. */
export async function checkConnection(c: Connection, what: { target: "image" | "text"; model: string }, drawing: ImageBytes, host: Host): Promise<CheckResult> {
  const started = Date.now();
  const common = { model: what.model, severity: 0.5, params: {} };
  try {
    const result = what.target === "text"
      ? { text: await rewriteText(c, { ...common, system: "Reply with the rewritten sentence only.", prompt: `Rewrite this sentence, changing one small detail:\n${TEXT}`, text: TEXT }, host) }
      : { image: await editImage(c, { ...common, prompt: "Remove the red circle from this image.", image: drawing }, host) };
    return { ok: true, ms: Date.now() - started, ...result };
  } catch (e) {
    return { ok: false, ms: Date.now() - started, error: e instanceof Error ? e.message : String(e) };
  }
}
