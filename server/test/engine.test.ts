import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanText, DEFAULT_PROFILE, editImage, nextDecayAt, parseProfile, planStep, ProviderError, rewriteText, severityAt, timeline, unknownVariables,
  IMAGE_VARIABLES, TEXT_VARIABLES,
} from "../engine/index.ts";
import type { Artifact, Connection, Host, ImageBytes } from "../engine/index.ts";
import { certain, photo } from "./helpers.ts";

const artifact: Artifact = {
  ageHours: 72,
  caption: { original: "Lunch with Ana, 3 June", current: "Lunch with Anna" },
  location: { original: "Santa Cruz", current: "Santa Cruz" },
  comments: [{ id: "c1", original: "so good", current: "so good" }, { id: "c2", original: "miss you", current: "miss you" }],
};

test("the default profile is valid and its templates have no typos", () => {
  const p = parseProfile(DEFAULT_PROFILE);
  assert.deepEqual(unknownVariables(p.image.prompt, IMAGE_VARIABLES), []);
  assert.deepEqual(unknownVariables(p.text.prompt + p.text.system, TEXT_VARIABLES), []);
});

test("waits grow geometrically and stop at the last step", () => {
  const schedule = { firstStepHours: 10, growth: 2, jitter: 0, maxSteps: 3 };
  assert.deepEqual(timeline({ schedule, severity: { start: 0, end: 1 } }).map((t) => t.hours), [10, 30, 70]);
  assert.equal(nextDecayAt(schedule, 0, 0), 10 * 3_600_000);
  assert.equal(nextDecayAt(schedule, 2, 0), 40 * 3_600_000);
  assert.equal(nextDecayAt(schedule, 3, 0), null);
  const jittered = { ...schedule, jitter: 0.5 };
  assert.equal(nextDecayAt(jittered, 0, 0, () => 0), 5 * 3_600_000);
  assert.equal(nextDecayAt(jittered, 0, 0, () => 1), 15 * 3_600_000);
});

test("severity ramps from start to end", () => {
  const p = { schedule: { ...DEFAULT_PROFILE.schedule, maxSteps: 5 }, severity: { start: 0.2, end: 1 } };
  assert.equal(severityAt(p, 1), 0.2);
  assert.ok(Math.abs(severityAt(p, 3) - 0.6) < 1e-9);
  assert.equal(severityAt(p, 5), 1);
  assert.equal(severityAt(p, 50), 1);
});

test("a step makes one image call, last, and one call per piece of text", () => {
  const tasks = planStep(certain(), 1, artifact);
  assert.deepEqual(tasks.map((t) => t.target).sort(), ["caption", "comment", "comment", "image", "location"]);
  assert.equal(tasks.at(-1)!.target, "image");
  assert.equal(tasks.at(-1)!.operations.length, 5);
  assert.match(tasks[0]!.prompt, /Lunch with Anna/);
  assert.ok(tasks.every((t) => !t.prompt.includes("{{")), "all placeholders are filled");
});

test("source: original feeds the untouched text back in", () => {
  const [caption] = planStep(certain({ source: "original" }), 1, artifact);
  assert.match(caption!.prompt, /Lunch with Ana, 3 June/);
});

test("fromStep, probability, comment cap and forced operations are respected", () => {
  const p = certain({ maxCommentsPerStep: 1 });
  p.operations = p.operations.map((o) => (o.target === "image" ? { ...o, fromStep: 3 } : o));
  assert.equal(planStep(p, 2, artifact).filter((t) => t.target === "image").length, 0);
  assert.equal(planStep(p, 3, artifact).filter((t) => t.target === "image").length, 1);
  assert.equal(planStep(p, 3, artifact).filter((t) => t.target === "comment").length, 1);
  assert.deepEqual(planStep(p, 1, artifact, { random: () => 1 }), []);
  assert.deepEqual(planStep(p, 1, artifact, { force: ["face_drift"] }).map((t) => t.operations), [["face_drift"]]);
});

test("duplicate operation ids are rejected", () => {
  const p = structuredClone(DEFAULT_PROFILE);
  p.operations.push(p.operations[0]!);
  assert.throws(() => parseProfile(p), /duplicate id/);
});

test("quotes added by a model are removed, quotes in the original are kept", () => {
  assert.equal(cleanText('"hello there"', "hello"), "hello there");
  assert.equal(cleanText('"hello there"', '"hello"'), '"hello there"');
});

/* ---- wire formats ---- */

interface Sent { url: string; headers: Record<string, string>; body: any }
function stub(reply: (sent: Sent) => { status?: number; json?: unknown; bytes?: Uint8Array }) {
  const sent: Sent[] = [];
  const host: Host = {
    connection: () => undefined,
    simulateImage: async (i) => i,
    fetch: (async (url: string, init?: RequestInit) => {
      const s = { url, headers: Object.fromEntries(new Headers(init?.headers)), body: init?.body ? JSON.parse(init.body as string) : null };
      sent.push(s);
      const r = reply(s);
      return new Response(r.bytes ? (r.bytes as Uint8Array<ArrayBuffer>) : JSON.stringify(r.json), { status: r.status ?? 200 });
    }) as typeof fetch,
  };
  return { host, sent };
}
const jpeg = await photo();
const b64 = jpeg.toString("base64");
const image: ImageBytes = { bytes: jpeg, mime: "image/jpeg", width: 600, height: 400 };
const imageReq = { model: "m", prompt: "p", image, severity: 0.5, params: {} };
const textReq = { model: "m", system: "s", prompt: "p", text: "t", severity: 0.5, params: {} };

test("openai", async () => {
  const c: Connection = { name: "x", kind: "openai", apiKey: "sk-1" };
  const img = stub(() => ({ json: { data: [{ b64_json: b64 }] } }));
  const out = await editImage(c, { ...imageReq, params: { quality: "low" } }, img.host);
  assert.equal(out.mime, "image/jpeg");
  assert.equal(img.sent[0]!.url, "https://api.openai.com/v1/images/edits");
  assert.equal(img.sent[0]!.headers.authorization, "Bearer sk-1");
  assert.equal(img.sent[0]!.body.size, "1536x1024");
  assert.equal(img.sent[0]!.body.quality, "low");
  assert.equal(img.sent[0]!.body.images[0].image_url, `data:image/jpeg;base64,${b64}`);

  const txt = stub(() => ({ json: { choices: [{ message: { content: "ok" }, finish_reason: "stop" }] } }));
  assert.equal(await rewriteText({ ...c, baseUrl: "http://localhost:11434/v1/", apiKey: undefined }, textReq, txt.host), "ok");
  assert.equal(txt.sent[0]!.url, "http://localhost:11434/v1/chat/completions");
  assert.equal(txt.sent[0]!.headers.authorization, undefined);
  assert.deepEqual(txt.sent[0]!.body.messages.map((m: any) => m.role), ["system", "user"]);

  await assert.rejects(rewriteText({ ...c, apiKey: undefined }, textReq, txt.host), /no API key/);
});

test("gemini", async () => {
  const c: Connection = { name: "g", kind: "gemini", apiKey: "k" };
  const img = stub(() => ({ json: { candidates: [{ content: { parts: [{ thought: true, text: "hm" }, { inlineData: { mimeType: "image/png", data: b64 } }] } }] } }));
  await editImage(c, { ...imageReq, params: { generationConfig: { imageConfig: { imageSize: "1K" } } } }, img.host);
  assert.equal(img.sent[0]!.url, "https://generativelanguage.googleapis.com/v1beta/models/m:generateContent");
  assert.equal(img.sent[0]!.headers["x-goog-api-key"], "k");
  assert.deepEqual(img.sent[0]!.body.generationConfig, { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "3:2", imageSize: "1K" } });

  const blocked = stub(() => ({ json: { candidates: [{ finishReason: "IMAGE_SAFETY" }] } }));
  await assert.rejects(editImage(c, imageReq, blocked.host), (e: ProviderError) => e.refused);
});

test("anthropic", async () => {
  const c: Connection = { name: "a", kind: "anthropic", apiKey: "k" };
  const ok = stub(() => ({ json: { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "ok" }] } }));
  assert.equal(await rewriteText(c, textReq, ok.host), "ok");
  assert.equal(ok.sent[0]!.url, "https://api.anthropic.com/v1/messages");
  assert.equal(ok.sent[0]!.headers["anthropic-version"], "2026-10-21");
  assert.deepEqual(Object.keys(ok.sent[0]!.body).sort(), ["max_tokens", "messages", "model", "system"]);
  const refused = stub(() => ({ json: { stop_reason: "refusal", stop_details: { category: "x" }, content: [] } }));
  await assert.rejects(rewriteText(c, textReq, refused.host), (e: ProviderError) => e.refused);
  await assert.rejects(editImage(c, imageReq, ok.host), /cannot edit images/);
});

test("custom http: templates, number placeholders, key in header, result download", async () => {
  const c: Connection = {
    name: "r", kind: "http", baseUrl: "https://svc.test/v1", apiKey: "tok", headers: { Authorization: "Bearer {{api_key}}", Prefer: "wait" },
    imageTemplate: {
      path: "models/{{model}}/predictions", resultPath: "output.0",
      body: { input: { prompt: 'say "{{prompt}}"', image: "{{image_data_url}}", strength: "{{severity}}" } },
    },
  };
  const s = stub((r) => (r.url.endsWith(".jpg") ? { bytes: jpeg } : { json: { output: ["https://cdn.test/out.jpg"] } }));
  const out = await editImage(c, { ...imageReq, prompt: 'a "quoted"\nprompt' }, s.host);
  assert.equal(out.bytes.length, jpeg.length);
  assert.equal(s.sent[0]!.url, "https://svc.test/v1/models/m/predictions");
  assert.equal(s.sent[0]!.headers.authorization, "Bearer tok");
  assert.equal(s.sent[0]!.body.input.strength, 0.5);
  assert.equal(s.sent[0]!.body.input.prompt, 'say "a "quoted"\nprompt"');
  assert.equal(s.sent[1]!.headers.authorization, undefined, "the key is not sent to the download host");
});

test("errors carry the provider's message without leaking the key", async () => {
  const c: Connection = { name: "x", kind: "openai", apiKey: "sk-secret" };
  const s = stub(() => ({ status: 401, json: { error: { message: "Incorrect API key: sk-secret", code: "invalid_api_key" } } }));
  await assert.rejects(rewriteText(c, textReq, s.host), (e: ProviderError) => e.message.includes("[key]") && !e.message.includes("sk-secret") && !e.refused);
  const m = stub(() => ({ status: 400, json: { error: { message: "no", code: "moderation_blocked" } } }));
  await assert.rejects(editImage(c, imageReq, m.host), (e: ProviderError) => e.refused);
});
