import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { DEFAULT_PROFILE } from "../engine/index.ts";
import type { DecayProfile } from "../engine/index.ts";
import { buildApp, createContext } from "../src/app.ts";
import type { Context } from "../src/context.ts";

export async function photo(color = "#3366aa", width = 600, height = 400): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } }).withExif({ IFD0: { Copyright: "secret-exif" } }).jpeg().toBuffer();
}

export async function harness(overrides: Partial<Context> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "flashbulb-"));
  const ctx = createContext(
    { production: false, host: "", port: 0, secret: "test-secret", dataDir, webDir: null, corsOrigins: ["tauri://localhost"] },
    overrides,
  );
  const app = await buildApp(ctx);

  async function signup(username: string, opts: { admin?: boolean; consent?: boolean } = {}) {
    const res = await app.inject({
      method: "POST", url: "/api/auth/signup",
      // A distinct address per person keeps the signup rate limit out of the way.
      remoteAddress: `10.0.0.${1 + Math.floor(Math.random() * 250)}`,
      payload: { username, displayName: username, password: "correct horse battery", client: "app" },
    });
    const { me, token } = res.json();
    if (opts.admin) ctx.db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(me.id);

    const call = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object) => {
      const r = await app.inject({ method, url: `/api${url}`, payload, headers: { authorization: `Bearer ${token}` } });
      return { status: r.statusCode, body: r.json() };
    };
    const post = async (fields: Record<string, string> = {}, image?: Buffer) => {
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      form.append("image", new Blob([new Uint8Array(image ?? (await photo()))], { type: "image/jpeg" }), "photo.jpg");
      const encoded = new Response(form);
      const r = await app.inject({
        method: "POST", url: "/api/posts", payload: Buffer.from(await encoded.arrayBuffer()),
        headers: { authorization: `Bearer ${token}`, "content-type": encoded.headers.get("content-type")! },
      });
      return { status: r.statusCode, body: r.json() };
    };
    if (opts.consent !== false) await call("POST", "/me/consent", { version: 1 });
    return { id: me.id as string, token: token as string, call, post };
  }

  const befriend = async (a: Awaited<ReturnType<typeof signup>>, b: Awaited<ReturnType<typeof signup>>) => {
    await a.call("PUT", `/friends/${b.id}`);
    await b.call("PUT", `/friends/${a.id}`);
  };
  const close = async () => {
    await app.close();
    ctx.db.close();
    rmSync(dataDir, { recursive: true, force: true });
  };
  return { app, ctx, dataDir, signup, befriend, close };
}

/** The default profile with every operation certain to fire. */
export function certain(patch: Partial<DecayProfile> = {}): DecayProfile {
  const base = structuredClone(DEFAULT_PROFILE);
  base.operations = base.operations.map((o) => ({ ...o, probability: 1, fromStep: 1 }));
  return { ...base, ...patch };
}
