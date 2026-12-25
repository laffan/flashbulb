import type { Connection, ConnectionKind, Host } from "../../engine/index.ts";
import type { Context } from "../context.ts";
import { HttpError } from "../http.ts";
import { simulateImage } from "../media.ts";

export interface ConnectionRow {
  name: string;
  kind: ConnectionKind;
  base_url: string;
  api_key_enc: string | null;
  api_key_hint: string | null;
  options: string;
  updated_at: number;
}

export const SIMULATOR: Connection = { name: "simulator", kind: "simulator" };

export function findConnection(ctx: Context, name: string): Connection | undefined {
  if (name === SIMULATOR.name) return SIMULATOR;
  const row = ctx.db.prepare("SELECT * FROM connections WHERE name = ?").get(name) as ConnectionRow | undefined;
  if (!row) return undefined;
  return {
    name: row.name,
    kind: row.kind,
    baseUrl: row.base_url || undefined,
    apiKey: row.api_key_enc ? readKey(ctx, row) : undefined,
    ...JSON.parse(row.options),
  };
}

function readKey(ctx: Context, row: ConnectionRow): string {
  try {
    return ctx.keys.decrypt(row.api_key_enc!);
  } catch {
    throw new HttpError(409, `The API key for "${row.name}" cannot be read, because APP_SECRET has changed since it was saved. Enter the key again.`, "unreadable_key");
  }
}

/** Works even when the connection's key cannot be read, so that the failure can be logged. */
export function connectionKind(ctx: Context, name: string): string {
  if (name === SIMULATOR.name) return "simulator";
  const row = ctx.db.prepare("SELECT kind FROM connections WHERE name = ?").get(name) as { kind: string } | undefined;
  return row?.kind ?? "missing";
}

export function engineHost(ctx: Context): Host {
  return { connection: (name) => findConnection(ctx, name), fetch: ctx.fetch, simulateImage };
}
