import { DEFAULT_PROFILE } from "@flashbulb/engine";
import type { DecayProfile, ImageBytes } from "@flashbulb/engine";
import assert from "node:assert/strict";
import { test } from "node:test";
import { runStep } from "../src/runner.ts";
import type { BenchHost, Memory } from "../src/runner.ts";

const image: ImageBytes = { bytes: Uint8Array.of(0xff, 0xd8, 1), mime: "image/jpeg", width: 10, height: 20 };
const memory: Memory = { image, caption: "a red boat", location: "Harbour", comments: [{ id: "1", body: "windy" }, { id: "2", body: "cold" }] };
const profile: DecayProfile = { ...DEFAULT_PROFILE, image: { ...DEFAULT_PROFILE.image, connection: "x", model: "m" }, text: { ...DEFAULT_PROFILE.text, connection: "x", model: "m" } };
const ids = (target: string) => profile.operations.filter((o) => o.target === target).slice(0, 1).map((o) => o.id);

/** An OpenAI-compatible service that answers with whatever `reply` returns. */
function host(reply: (body: any, url: string) => { status?: number; json: unknown }): BenchHost & { calls: number } {
  const self = {
    calls: 0,
    connection: (name: string) => (name === "x" ? { name, kind: "openai" as const, apiKey: "k", baseUrl: "https://x.test" } : undefined),
    fetch: (async (url: string, init: RequestInit) => {
      init.signal?.throwIfAborted();
      self.calls++;
      const { status = 200, json } = reply(JSON.parse(init.body as string), url);
      return Response.json(json, { status });
    }) as unknown as typeof fetch,
    simulateImage: async (i: ImageBytes) => i,
    normalise: async (bytes: Uint8Array, mime: string, width: number, height: number) => ({ bytes, mime, width, height }),
  };
  return self;
}
const words = (content: string) => ({ json: { choices: [{ message: { content }, finish_reason: "stop" }] } });
const picture = { json: { data: [{ b64_json: Buffer.from([0xff, 0xd8, 2]).toString("base64") }] } };

test("chosen operations run and only they change anything", async () => {
  const out = await runStep(profile, memory, memory, 1, host((_b, url) => (url.includes("images") ? picture : words("changed"))), { force: [...ids("image"), ...ids("caption")] });
  assert.ok(out.ok);
  assert.equal(out.moment.caption, "changed");
  assert.equal(out.moment.location, "Harbour");
  assert.deepEqual(out.moment.comments, memory.comments);
  assert.deepEqual([...out.moment.image.bytes], [0xff, 0xd8, 2]);
  assert.deepEqual([out.moment.image.width, out.moment.image.height], [10, 20]);
  assert.deepEqual(out.moment.calls.map((c) => [c.target, c.status]), [["caption", "ok"], ["image", "ok"]]);
  assert.equal(memory.caption, "a red boat");
});

test("a failed call discards the whole step", async () => {
  const out = await runStep(profile, memory, memory, 1, host((_b, url) => (url.includes("images") ? { status: 500, json: { error: { message: "boom" } } } : words("changed"))), { force: [...ids("image"), ...ids("caption")] });
  assert.ok(!out.ok);
  assert.match(out.error, /boom/);
  assert.deepEqual(out.calls.map((c) => c.status), ["ok", "error"]);
});

test("a refusal leaves one thing alone and the rest continues", async () => {
  const out = await runStep(profile, memory, memory, 1, host((_b, url) => (url.includes("images") ? { status: 400, json: { error: { message: "no", code: "moderation_blocked" } } } : words("changed"))), { force: [...ids("image"), ...ids("comment")] });
  assert.ok(out.ok);
  assert.equal(out.moment.image, image);
  assert.deepEqual(out.moment.comments.map((c) => c.body), ["changed", "changed"]);
  assert.equal(out.moment.calls.at(-1)!.status, "refused");
});

test("source: original always starts again from what was shared", async () => {
  const seen: string[] = [];
  const h = host((b) => (seen.push(JSON.stringify(b.messages)), words("later")));
  const current = { ...memory, caption: "already different" };
  await runStep({ ...profile, source: "original" }, memory, current, 2, h, { force: ids("caption") });
  await runStep({ ...profile, source: "previous" }, memory, current, 2, h, { force: ids("caption") });
  assert.match(seen[0]!, /a red boat/);
  assert.doesNotMatch(seen[0]!, /already different/);
  assert.match(seen[1]!, /already different/);
});

test("stopping ends the step and makes no further calls", async () => {
  const stop = new AbortController();
  const h = host(() => (stop.abort(), words("changed")));
  const out = await runStep(profile, memory, memory, 1, h, { force: [...ids("caption"), ...ids("comment")], signal: stop.signal });
  assert.ok(!out.ok);
  assert.equal(out.error, "Stopped");
  assert.equal(h.calls, 1);
});

test("a missing connection is reported by name", async () => {
  const out = await runStep({ ...profile, text: { ...profile.text, connection: "gone" } }, memory, memory, 1, host(() => words("")), { force: ids("caption") });
  assert.ok(!out.ok);
  assert.match(out.error, /gone/);
});
