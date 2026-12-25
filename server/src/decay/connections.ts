import type { Connection, ConnectionKind, Host } from "../../engine/index.ts";
import type { Context } from "../context.ts";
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
    apiKey: row.api_key_enc ? ctx.keys.decrypt(row.api_key_enc) : undefined,
    ...JSON.parse(row.options),
  };
}

export function engineHost(ctx: Context): Host {
  return { connection: (name) => findConnection(ctx, name), fetch: ctx.fetch, simulateImage };
}
