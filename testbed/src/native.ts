import { toBase64 } from "@flashbulb/engine";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";

/**
 * Everything the testbed needs from the Mac. In a plain browser (`npm run dev`), which is only for
 * working on the interface, keys last until the page closes and requests are subject to CORS.
 */
export const native = isTauri();

const session = new Map<string, string>();

export const secrets = {
  get: (name: string): Promise<string | null> => (native ? invoke("secret_get", { name }) : Promise.resolve(session.get(name) ?? null)),
  set: (name: string, value: string): Promise<void> => (native ? invoke("secret_set", { name, value }) : Promise.resolve(void session.set(name, value))),
  delete: (name: string): Promise<void> => (native ? invoke("secret_delete", { name }) : Promise.resolve(void session.delete(name))),
};

/** Sent from Rust, so there is no CORS. The empty Origin removes the header, as when the server makes the call. */
export const nativeFetch: typeof fetch = (input, init) => {
  if (!native) return fetch(input, init);
  const headers = new Headers(init?.headers);
  headers.set("Origin", "");
  return tauriFetch(input, { ...init, headers });
};

export interface NamedFile {
  name: string;
  bytes: Uint8Array;
}

/** Asks where to save. Returns the path, or null if cancelled. */
export async function saveFile(file: NamedFile): Promise<string | null> {
  if (native) return invoke("save_file", { file: encode(file) });
  download(file);
  return file.name;
}

/** Asks for a folder and creates `name` inside it. */
export async function saveFolder(name: string, files: NamedFile[]): Promise<string | null> {
  if (native) return invoke("save_folder", { name, files: files.map(encode) });
  for (const f of files) download({ ...f, name: `${name}-${f.name}` });
  return name;
}

const encode = (f: NamedFile) => ({ name: f.name, base64: toBase64(f.bytes) });

function download(f: NamedFile) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([f.bytes as BlobPart]));
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
