import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import type { DecayProfile } from "../engine/index.ts";
import { Keys } from "../src/crypto.ts";
import { decayPost } from "../src/decay/step.ts";
import { runDuePosts } from "../src/decay/worker.ts";
import { DEFAULT_SETTINGS, saveSettings } from "../src/settings.ts";
import { certain, harness, photo } from "./helpers.ts";

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
afterEach(() => h.close());

const HOUR = 3_600_000;
const age = (post: string, hours: number) => {
  h.ctx.db.prepare("UPDATE posts SET created_at = created_at - @ms, next_decay_at = next_decay_at - @ms WHERE id = @post").run({ ms: hours * HOUR, post });
  h.ctx.db.prepare("UPDATE comments SET created_at = created_at - ? WHERE post_id = ?").run(hours * HOUR, post);
};
const enable = (patch = {}) => saveSettings(h.ctx.db, { ...DEFAULT_SETTINGS, decayEnabled: true, ...patch });
const row = (id: string) => h.ctx.db.prepare("SELECT * FROM posts WHERE id = ?").get(id) as Record<string, any>;

/** A fake OpenAI-style service. `reply` may throw or return a status to simulate trouble. */
async function withProvider(reply?: (kind: "image" | "text", n: number) => { status: number; json: unknown } | void | Promise<void>) {
  const calls: { kind: "image" | "text"; body: any }[] = [];
  const edited = (await photo("#aa3322", 1536, 1024)).toString("base64");
  h = await harness({
    fetch: (async (url: string, init: RequestInit) => {
      const kind = url.endsWith("/images/edits") ? "image" as const : "text" as const;
      calls.push({ kind, body: JSON.parse(init.body as string) });
      const custom = await reply?.(kind, calls.length);
      if (custom) return new Response(JSON.stringify(custom.json), { status: custom.status });
      return Response.json(kind === "image" ? { data: [{ b64_json: edited }] } : { choices: [{ message: { content: `rewritten ${calls.length}` } }] });
    }) as unknown as typeof fetch,
  });
  const admin = await h.signup("root1", { admin: true });
  await admin.call("PUT", "/admin/connections/main", { kind: "openai", apiKey: "sk-live-abcd" });
  const profile = (patch: Partial<DecayProfile> = {}) => {
    const p = certain(patch);
    p.image = { ...p.image, connection: "main", model: "img-1" };
    p.text = { ...p.text, connection: "main", model: "txt-1" };
    return p;
  };
  const saved = await admin.call("POST", "/admin/profile", { config: profile(), note: "test" });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return { admin, calls, profile };
}

test("a due post degrades; the original and a full record survive", async () => {
  const { admin, calls } = await withProvider();
  const a = await h.signup("alice");
  const { body: post } = await a.post({ caption: "Lunch with Ana", location: "Santa Cruz" });
  await a.call("POST", `/posts/${post.id}/comments`, { body: "so good" });
  enable();

  assert.equal(await runDuePosts(h.ctx), 0, "nothing is due yet");
  age(post.id, 48);
  assert.equal(await runDuePosts(h.ctx), 1);
  assert.deepEqual(calls.map((c) => c.kind), ["text", "text", "text", "image"]);

  const now = (await a.call("GET", `/posts/${post.id}`)).body;
  assert.match(now.caption, /^rewritten/);
  assert.notEqual(now.image, post.image);
  assert.deepEqual([now.width, now.height], [post.width, post.height], "size is unchanged whatever the model returns");
  assert.equal("step" in now || "decayStep" in now, false, "participants are not told");
  assert.match((await a.call("GET", `/posts/${post.id}/comments`)).body[0].body, /^rewritten/);

  const { body: detail } = await admin.call("GET", `/admin/posts/${post.id}`);
  assert.equal(detail.step, 1);
  assert.deepEqual(detail.versions.filter((v: any) => v.target === "caption").map((v: any) => v.value), ["Lunch with Ana", now.caption]);
  assert.equal(detail.runs.length, 4);
  const imageRun = detail.runs.find((r: any) => r.target === "image");
  assert.equal(imageRun.model, "img-1");
  assert.equal(imageRun.profileVersion, 2);
  assert.match(imageRun.prompt, /Remove one or two secondary objects/);
  assert.ok(row(post.id).next_decay_at > Date.now());
  const original = detail.versions[0].value;
  assert.equal((await h.app.inject(original)).statusCode, 200, "original photo is still on disk");
});

test("a failed call changes nothing visible, is logged, backs off, and stops after five tries", async () => {
  const { admin } = await withProvider((kind) => (kind === "image" ? { status: 500, json: { error: { message: "overloaded" } } } : undefined));
  const a = await h.signup("alice");
  const { body: post } = await a.post({ caption: "Lunch with Ana" });
  enable();
  for (let i = 1; i <= 7; i++) {
    h.ctx.db.prepare("UPDATE posts SET next_decay_at = 0").run();
    await runDuePosts(h.ctx);
    assert.equal(row(post.id).decay_failures, Math.min(i, 5));
  }
  assert.equal(row(post.id).caption, "Lunch with Ana");
  assert.equal(row(post.id).decay_step, 0);
  const { body: overview } = await admin.call("GET", "/admin/overview");
  assert.equal(overview.stuck, 1);
  assert.match(overview.recentFailures[0].error, /HTTP 500: overloaded/);
  assert.equal((await admin.call("POST", `/admin/posts/${post.id}/pause`, { paused: false })).body.failures, 0, "resuming clears failures");
});

test("a refusal leaves that item alone but the step completes", async () => {
  const { admin } = await withProvider((kind) => (kind === "image" ? { status: 400, json: { error: { message: "no", code: "moderation_blocked" } } } : undefined));
  const a = await h.signup("alice");
  const { body: post } = await a.post({ caption: "Lunch" });
  const { body } = await admin.call("POST", `/admin/posts/${post.id}/step`);
  assert.deepEqual(body.result, { ok: true, step: 1, changed: 1, refused: 1 });
  assert.match(row(post.id).caption, /^rewritten/);
  assert.equal(body.post.runs.find((r: any) => r.target === "image").status, "refused");
});

test("off switch, daily limit, excluded people and paused posts all hold", async () => {
  const { admin, calls } = await withProvider();
  const a = await h.signup("alice");
  const { body: post } = await a.post({ caption: "Lunch" });
  h.ctx.db.prepare("UPDATE posts SET next_decay_at = 0").run();

  assert.equal(await runDuePosts(h.ctx), 0, "off by default");
  enable({ dailyCallLimit: 0 });
  assert.equal(await runDuePosts(h.ctx), 0);
  enable();
  await admin.call("PATCH", `/admin/users/${a.id}`, { decayEnabled: false });
  assert.equal(await runDuePosts(h.ctx), 0);
  await admin.call("PATCH", `/admin/users/${a.id}`, { decayEnabled: true });
  await admin.call("POST", `/admin/posts/${post.id}/pause`, { paused: true });
  assert.equal(await runDuePosts(h.ctx), 0);
  assert.equal(calls.length, 0);
  await admin.call("POST", `/admin/posts/${post.id}/pause`, { paused: false });
  assert.equal(await runDuePosts(h.ctx), 1);
});

test("fresh comments and excluded people's comments are left alone", async () => {
  await withProvider();
  const [a, b] = [await h.signup("alice"), await h.signup("bobby")];
  const { body: post } = await a.post({ audience: "everyone" });
  await b.call("POST", `/posts/${post.id}/comments`, { body: "excluded person" });
  h.ctx.db.prepare("UPDATE users SET decay_enabled = 0 WHERE id = ?").run(b.id);
  age(post.id, 48);
  await a.call("POST", `/posts/${post.id}/comments`, { body: "just now" });
  await decayPost(h.ctx, post.id, "manual");
  assert.deepEqual((await a.call("GET", `/posts/${post.id}/comments`)).body.map((c: any) => c.body), ["excluded person", "just now"]);
});

test("compounding uses the last version; source: original uses the first", async () => {
  const { admin, calls, profile } = await withProvider();
  const a = await h.signup("alice");
  const { body: post } = await a.post({ caption: "Lunch with Ana" });
  const last = () => calls.filter((c) => c.kind === "text").at(-1)!.body.messages.at(-1).content as string;
  await decayPost(h.ctx, post.id, "manual");
  await decayPost(h.ctx, post.id, "manual");
  assert.match(last(), /<text>\nrewritten/);
  await admin.call("POST", "/admin/profile", { config: profile({ source: "original" }) });
  await decayPost(h.ctx, post.id, "manual");
  assert.match(last(), /<text>\nLunch with Ana\n/);
});

test("deleting a post mid-step leaves no files or rows behind", async () => {
  let post: any;
  await withProvider(async (kind) => {
    if (kind === "image") h.ctx.db.prepare("DELETE FROM posts WHERE id = ?").run(post.id);
  });
  const a = await h.signup("alice");
  post = (await a.post({ caption: "Lunch" })).body;
  const saved: string[] = [];
  const save = h.ctx.media.save.bind(h.ctx.media);
  h.ctx.media.save = async (...args) => {
    const r = await save(...args);
    saved.push(r.key);
    return r;
  };
  const result = await decayPost(h.ctx, post.id, "manual");
  assert.equal(result.ok, false);
  assert.equal(saved.length, 1);
  assert.equal(existsSync(join(h.dataDir, "media", saved[0]!.slice(0, 2), saved[0]!)), false);
});

test("one step at a time per post", async () => {
  await withProvider();
  const a = await h.signup("alice");
  const { body: post } = await a.post({ caption: "Lunch" });
  const results = await Promise.all([decayPost(h.ctx, post.id, "manual"), decayPost(h.ctx, post.id, "manual")]);
  assert.deepEqual(results.map((r) => r.ok).sort(), [false, true]);
  assert.equal(row(post.id).decay_step, 1);
});

test("restore brings back the originals and keeps the history", async () => {
  const { admin } = await withProvider();
  const a = await h.signup("alice");
  const { body: post } = await a.post({ caption: "Lunch with Ana" });
  await decayPost(h.ctx, post.id, "manual");
  const { body } = await admin.call("POST", `/admin/posts/${post.id}/restore`);
  assert.equal(body.caption, "Lunch with Ana");
  assert.equal(body.step, 0);
  assert.equal(body.versions.filter((v: any) => v.target === "caption").length, 3);
  assert.equal((await a.call("GET", `/posts/${post.id}`)).body.image, post.image);
});

test("a new schedule moves waiting posts; other edits do not", async () => {
  const { admin, profile } = await withProvider();
  const a = await h.signup("alice");
  const { body: post } = await a.post();
  const before = row(post.id).next_decay_at;
  await admin.call("POST", "/admin/profile", { config: { ...profile(), name: "renamed" } });
  assert.equal(row(post.id).next_decay_at, before);
  await admin.call("POST", "/admin/profile", { config: profile({ schedule: { firstStepHours: 1, growth: 1, jitter: 0, maxSteps: 2 } }) });
  assert.equal(row(post.id).next_decay_at, row(post.id).created_at + HOUR);
});

test("a finished memory stops", async () => {
  const { admin, profile } = await withProvider();
  await admin.call("POST", "/admin/profile", { config: profile({ schedule: { firstStepHours: 1, growth: 1, jitter: 0, maxSteps: 1 } }) });
  const a = await h.signup("alice");
  const { body: post } = await a.post();
  await decayPost(h.ctx, post.id, "manual");
  assert.equal(row(post.id).next_decay_at, null);
});

test("admin: keys are never returned, stored encrypted, and kept when omitted", async () => {
  const { admin } = await withProvider();
  const list = await admin.call("GET", "/admin/connections");
  assert.equal(JSON.stringify(list.body).includes("sk-live"), false);
  assert.equal(list.body[1].keyHint, "abcd");
  const stored = h.ctx.db.prepare("SELECT * FROM connections WHERE name = 'main'").get() as Record<string, any>;
  assert.equal(JSON.stringify(stored).includes("sk-live"), false);
  await admin.call("PUT", "/admin/connections/main", { kind: "openai", baseUrl: "https://proxy.test/v1" });
  assert.equal((await admin.call("GET", "/admin/connections")).body[1].keyHint, "abcd");
  assert.equal((await admin.call("DELETE", "/admin/connections/main")).status, 409, "in use by the active profile");
  const check = await admin.call("POST", "/admin/connections/main/test", { target: "image", model: "img-1" });
  assert.equal(check.body.ok, true);
});

test("a changed APP_SECRET is reported and logged, and entering the key again fixes it", async () => {
  const { admin, calls } = await withProvider();
  const { body: post } = await admin.post({ caption: "Lunch" });
  h.ctx.db.prepare("UPDATE connections SET api_key_enc = ?").run(new Keys("the old secret").encrypt("sk-live-abcd"));

  const step = await admin.call("POST", `/admin/posts/${post.id}/step`);
  assert.match(JSON.stringify(step.body), /APP_SECRET has changed/);
  assert.equal(calls.length, 0);
  const run = h.ctx.db.prepare("SELECT status, kind, error FROM runs").get() as Record<string, string>;
  assert.equal(run.status, "error");
  assert.equal(run.kind, "openai");
  assert.match(run.error!, /APP_SECRET/);
  assert.equal((await admin.call("GET", "/admin/connections")).status, 200, "the page to fix it on still opens");
  assert.equal((await admin.call("POST", "/admin/connections/main/test", { target: "text", model: "m" })).status, 409);

  await admin.call("PUT", "/admin/connections/main", { kind: "openai", apiKey: "sk-live-abcd" });
  assert.equal((await admin.call("POST", "/admin/connections/main/test", { target: "text", model: "m" })).body.ok, true);
});

test("admin: invalid profiles are refused with a reason; ordinary users are kept out", async () => {
  const { admin, profile } = await withProvider();
  const bad = await admin.call("POST", "/admin/profile", { config: { ...profile(), schedule: { firstStepHours: -1, growth: 1, jitter: 0, maxSteps: 1 } } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /schedule\.firstStepHours/);
  const missing = profile();
  missing.image.connection = "nope";
  assert.match((await admin.call("POST", "/admin/profile", { config: missing })).body.error, /no connection named "nope"/);
  const a = await h.signup("alice");
  for (const url of ["/admin/overview", "/admin/connections", "/admin/users", "/admin/settings"]) {
    assert.equal((await a.call("GET", url)).status, 403, url);
  }
});

test("the built-in simulator runs the whole pipeline without any network", async () => {
  h = await harness({ fetch: (() => assert.fail("network used")) as unknown as typeof fetch });
  const a = await h.signup("alice");
  const { body: post } = await a.post({ caption: "Lunch with Ana by the harbour wall" });
  for (let i = 0; i < 8; i++) assert.equal((await decayPost(h.ctx, post.id, "manual")).ok, true);
  assert.notEqual(row(post.id).image_key, post.image.match(/media\/([^?]+)/)[1]);
});
