import { DEFAULT_PROFILE, parseProfile } from "@flashbulb/engine";
import type { Connection, DecayProfile } from "@flashbulb/engine";
import type { AdminConnection, ConnectionInput } from "@flashbulb/frontend/api.ts";
import { nativeFetch, secrets } from "./native.ts";
import { normalise, simulateImage } from "./image.ts";
import type { BenchHost } from "./runner.ts";

/** Kept between sessions: the profile being worked on and connection settings. Never photos, words or keys. */

const PROFILE = "testbed.profile";
const CONNECTIONS = "testbed.connections";
const SIMULATOR: AdminConnection = { name: "simulator", kind: "simulator", baseUrl: "", keyHint: null, headers: {}, builtIn: true };

export function loadProfile(): DecayProfile {
  try {
    return parseProfile(JSON.parse(localStorage.getItem(PROFILE)!));
  } catch {
    return DEFAULT_PROFILE;
  }
}
export const storeProfile = (p: DecayProfile) => localStorage.setItem(PROFILE, JSON.stringify(p));

export function loadConnections(): AdminConnection[] {
  const own = JSON.parse(localStorage.getItem(CONNECTIONS) ?? "[]") as AdminConnection[];
  return [SIMULATOR, ...own];
}
const store = (list: AdminConnection[]) => localStorage.setItem(CONNECTIONS, JSON.stringify(list.filter((c) => !c.builtIn)));

export async function saveConnection(list: AdminConnection[], name: string, input: ConnectionInput): Promise<AdminConnection[]> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || name === SIMULATOR.name) throw new Error("Choose another name");
  const { apiKey, kind, ...rest } = input;
  if (apiKey) await secrets.set(name, apiKey);
  const old = list.find((c) => c.name === name);
  const next: AdminConnection = { ...rest, name, kind: kind as AdminConnection["kind"], keyHint: apiKey ? apiKey.slice(-4) : (old?.keyHint ?? null), builtIn: false };
  const updated = old ? list.map((c) => (c === old ? next : c)) : [...list, next];
  store(updated);
  return updated;
}

export async function removeConnection(list: AdminConnection[], name: string): Promise<AdminConnection[]> {
  await secrets.delete(name);
  const updated = list.filter((c) => c.name !== name);
  store(updated);
  return updated;
}

/** Reads the keys of just the connections named, since the engine looks connections up synchronously. */
export async function benchHost(list: AdminConnection[], names: string[]): Promise<BenchHost> {
  const ready = new Map<string, Connection>();
  for (const c of list) {
    if (!names.includes(c.name)) continue;
    const { keyHint, builtIn, ...settings } = c;
    ready.set(c.name, { ...settings, apiKey: keyHint ? ((await secrets.get(c.name)) ?? undefined) : undefined });
  }
  return { connection: (name) => ready.get(name), fetch: nativeFetch, simulateImage, normalise };
}
