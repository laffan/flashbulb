import type { Connection, ConnectionKind, Host, ImageRequest, TextRequest } from "../types.ts";
import { ProviderError } from "../types.ts";
import { anthropic } from "./anthropic.ts";
import { gemini } from "./gemini.ts";
import { http } from "./http.ts";
import { openai } from "./openai.ts";
import { simulator } from "./simulator.ts";

export interface EditedImage {
  bytes: Uint8Array;
  mime: string;
}

export interface Provider {
  label: string;
  /** Shown as a hint in the connection editor. */
  defaultBaseUrl: string;
  needsKey: boolean;
  /** Example model ids, for placeholders only. Any id the provider accepts can be typed in. */
  examples: { image?: string; text?: string };
  editImage?: (c: Connection, r: ImageRequest, h: Host) => Promise<EditedImage>;
  rewriteText?: (c: Connection, r: TextRequest, h: Host) => Promise<string>;
}

/** To support another API natively, write an adapter and add it here. */
const PROVIDERS: Record<ConnectionKind, Provider> = { simulator, openai, gemini, anthropic, http };

export const CONNECTION_KINDS = Object.entries(PROVIDERS).map(([kind, p]) => ({
  kind: kind as ConnectionKind,
  label: p.label,
  defaultBaseUrl: p.defaultBaseUrl,
  needsKey: p.needsKey,
  examples: p.examples,
  images: Boolean(p.editImage),
  text: Boolean(p.rewriteText),
}));

export async function editImage(c: Connection, r: ImageRequest, h: Host): Promise<EditedImage> {
  const run = PROVIDERS[c.kind].editImage;
  if (!run) throw new ProviderError(`${PROVIDERS[c.kind].label} connections cannot edit images`);
  return run(c, r, h);
}

export async function rewriteText(c: Connection, r: TextRequest, h: Host): Promise<string> {
  const run = PROVIDERS[c.kind].rewriteText;
  if (!run) throw new ProviderError(`${PROVIDERS[c.kind].label} connections cannot rewrite text`);
  return run(c, r, h);
}
