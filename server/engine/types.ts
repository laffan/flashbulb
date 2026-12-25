/** Shared vocabulary. Nothing in the engine may import Node or DOM modules. */

export type Target = "image" | "caption" | "location" | "comment";
export type TextTarget = Exclude<Target, "image">;

export interface ImageBytes {
  bytes: Uint8Array;
  mime: string;
  width: number;
  height: number;
}

export type ConnectionKind = "simulator" | "openai" | "gemini" | "anthropic" | "http";

/** Request/response mapping for the generic `http` kind. */
export interface HttpTemplate {
  /** JSON document. String values may contain {{placeholders}}. */
  body: unknown;
  /** Dot path to the result in the JSON response, e.g. `output.0` or `images.0.url`. */
  resultPath: string;
  /** Appended to the connection's base URL. */
  path?: string;
}

export interface Connection {
  /** Profiles refer to connections by name, so names should match between testbed and server. */
  name: string;
  kind: ConnectionKind;
  baseUrl?: string;
  apiKey?: string;
  /** Extra headers. Values may contain {{api_key}}. Never put a raw key here: headers are not encrypted. */
  headers?: Record<string, string>;
  imageTemplate?: HttpTemplate;
  textTemplate?: HttpTemplate;
}

/** Whatever runs the engine (server, testbed) supplies these. */
export interface Host {
  connection: (name: string) => Connection | undefined;
  fetch: typeof fetch;
  /** Local, model-free stand-in used by the `simulator` connection. */
  simulateImage: (image: ImageBytes, severity: number) => Promise<ImageBytes>;
}

export interface ImageRequest {
  model: string;
  prompt: string;
  image: ImageBytes;
  severity: number;
  params: Record<string, unknown>;
}

export interface TextRequest {
  model: string;
  system: string;
  prompt: string;
  /** The raw text being rewritten; also embedded in `prompt`. */
  text: string;
  severity: number;
  params: Record<string, unknown>;
}

export class ProviderError extends Error {
  readonly status: number | null;
  /** The provider declined on policy grounds. Retrying the same request will not help. */
  readonly refused: boolean;
  constructor(message: string, opts: { status?: number | null; refused?: boolean } = {}) {
    super(message);
    this.name = "ProviderError";
    this.status = opts.status ?? null;
    this.refused = opts.refused ?? false;
  }
}
