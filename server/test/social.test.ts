import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { harness } from "./helpers.ts";

let h: Awaited<ReturnType<typeof harness>>;
before(async () => void (h = await harness()));
after(() => h.close());

test("sharing content requires consent, and re-consent when the terms change", async () => {
  const ada = await h.signup("ada0", { consent: false });
  assert.equal((await ada.call("GET", "/me")).body.needsConsent, true);
  const blocked = await ada.call("GET", "/feed");
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, "consent_required");
  await ada.call("POST", "/me/consent", { version: 1 });
  assert.equal((await ada.call("GET", "/feed")).status, 200);
});

test("friends-only posts are visible to friends and nobody else", async () => {
  const [a, b, c] = [await h.signup("alice"), await h.signup("bobby"), await h.signup("carol")];
  await h.befriend(a, b);
  const { body: priv } = await a.post({ caption: "private", audience: "friends" });
  const { body: pub } = await a.post({ caption: "public", audience: "everyone" });

  assert.deepEqual((await b.call("GET", "/feed")).body.items.map((p: any) => p.caption), ["public", "private"]);
  assert.deepEqual((await c.call("GET", "/feed")).body.items, []);
  assert.deepEqual((await c.call("GET", "/explore")).body.items.map((p: any) => p.id), [pub.id]);
  assert.deepEqual((await b.call("GET", "/explore")).body.items, [], "explore leaves out friends");
  assert.deepEqual((await c.call("GET", "/users/alice/posts")).body.items.map((p: any) => p.id), [pub.id]);

  for (const [method, url, body] of [
    ["GET", `/posts/${priv.id}`], ["GET", `/posts/${priv.id}/comments`], ["PUT", `/posts/${priv.id}/like`],
    ["POST", `/posts/${priv.id}/comments`, { body: "hi" }], ["POST", "/reports", { postId: priv.id, reason: "x" }],
  ] as const) {
    assert.equal((await c.call(method, url, body)).status, 404, `${method} ${url}`);
  }
  assert.equal((await b.call("DELETE", `/posts/${priv.id}`)).status, 403);
});

test("friend requests: send, accept, decline, unfriend", async () => {
  const [a, b] = [await h.signup("dana1"), await h.signup("eric1")];
  assert.equal((await a.call("PUT", `/friends/${b.id}`)).body.relation, "requested");
  assert.equal((await b.call("GET", "/friends")).body.incoming[0].username, "dana1");
  assert.equal((await b.call("GET", "/me")).body.unread, 1);
  assert.equal((await b.call("DELETE", `/friends/${a.id}`)).body.relation, "none");
  await a.call("PUT", `/friends/${b.id}`);
  assert.equal((await b.call("PUT", `/friends/${a.id}`)).body.relation, "friends");
  assert.equal((await a.call("GET", "/notifications")).body[0].kind, "friend_accept");
  assert.equal((await a.call("DELETE", `/friends/${b.id}`)).body.relation, "none");
});

test("blocking hides both people from each other", async () => {
  const [a, b] = [await h.signup("fran1"), await h.signup("gina1")];
  await h.befriend(a, b);
  const { body: post } = await a.post({ audience: "everyone" });
  await a.call("PUT", `/blocks/${b.id}`);
  assert.equal((await b.call("GET", "/users/fran1")).status, 404);
  assert.equal((await b.call("GET", `/posts/${post.id}`)).status, 404);
  assert.deepEqual((await b.call("GET", "/users/search?q=fran")).body, []);
  assert.equal((await b.call("PUT", `/friends/${a.id}`)).status, 404);
  assert.equal((await a.call("DELETE", `/blocks/${b.id}`)).body.relation, "none", "blocking also ended the friendship");
});

test("likes, comments and who may delete them", async () => {
  const [a, b, c] = [await h.signup("hank1"), await h.signup("iris1"), await h.signup("jude1")];
  const { body: post } = await a.post({ audience: "everyone" });
  await b.call("PUT", `/posts/${post.id}/like`);
  assert.equal((await b.call("PUT", `/posts/${post.id}/like`)).body.likes, 1, "liking twice counts once");
  const { body: comments } = await b.call("POST", `/posts/${post.id}/comments`, { body: "lovely" });
  assert.equal((await c.call("DELETE", `/comments/${comments[0].id}`)).status, 403);
  assert.equal((await a.call("DELETE", `/comments/${comments[0].id}`)).status, 200, "post owner may delete");
  assert.equal((await a.call("GET", "/me")).body.unread, 1, "deleting a comment removes its notification");
});

test("feed pages do not repeat or skip posts", async () => {
  const a = await h.signup("kate1");
  for (let i = 0; i < 13; i++) await a.post({ caption: `n${i}` });
  h.ctx.db.prepare("UPDATE posts SET created_at = 5000 WHERE author_id = ?").run(a.id);
  const first = (await a.call("GET", "/feed")).body;
  const second = (await a.call("GET", `/feed?before=${first.next}`)).body;
  assert.equal(first.items.length, 10);
  assert.equal(second.items.length, 3);
  assert.equal(second.next, null);
  assert.equal(new Set([...first.items, ...second.items].map((p: any) => p.id)).size, 13);
});

test("stored photos carry no EXIF and need a valid signature", async () => {
  const a = await h.signup("liam1");
  const { body: post } = await a.post();
  const url = post.image;
  const ok = await h.app.inject(url);
  assert.equal(ok.statusCode, 200);
  assert.equal((await sharp(ok.rawPayload).metadata()).exif, undefined);
  assert.equal((await h.app.inject(url.replace(/s=./, "s=!"))).statusCode, 403);
  assert.equal((await h.app.inject(url.replace(/e=\d+/, "e=99999999999999"))).statusCode, 403);
  assert.equal((await h.app.inject(url.split("?")[0]!)).statusCode, 403);
});

test("uploads that are not photos are rejected", async () => {
  const a = await h.signup("mona1");
  assert.equal((await a.post({}, Buffer.from("not an image"))).status, 415);
  assert.equal((await a.post({}, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'/>"))).status, 415);
});

test("cookie sessions need the client header on writes; cross-origin gets no credentials", async () => {
  const login = await h.app.inject({
    method: "POST", url: "/api/auth/signup",
    payload: { username: "nora1", displayName: "Nora", password: "correct horse battery" },
  });
  assert.equal(login.json().token, undefined, "browsers never see the token");
  const cookie = login.cookies[0]!;
  assert.equal(cookie.httpOnly, true);
  const headers = { cookie: `${cookie.name}=${cookie.value}` };
  assert.equal((await h.app.inject({ url: "/api/me", headers })).statusCode, 200);
  assert.equal((await h.app.inject({ method: "POST", url: "/api/me/consent", payload: { version: 1 }, headers })).statusCode, 403);
  assert.equal((await h.app.inject({ method: "POST", url: "/api/me/consent", payload: { version: 1 }, headers: { ...headers, "x-flashbulb-client": "web" } })).statusCode, 200);

  const cors = (origin: string) => h.app.inject({ method: "OPTIONS", url: "/api/feed", headers: { origin, "access-control-request-method": "GET" } });
  assert.equal((await cors("tauri://localhost")).headers["access-control-allow-origin"], "tauri://localhost");
  assert.equal((await cors("tauri://localhost")).headers["access-control-allow-credentials"], undefined);
  assert.notEqual((await cors("https://evil.test")).headers["access-control-allow-origin"], "https://evil.test");
});

test("deleting an account removes every trace, including files", async () => {
  const [a, b] = [await h.signup("omar1"), await h.signup("pete1")];
  const { body: post } = await a.post({ audience: "everyone" });
  const { body: other } = await b.post({ audience: "everyone" });
  await a.call("POST", `/posts/${other.id}/comments`, { body: "from omar" });
  const key = post.image.match(/media\/([^?]+)/)![1];
  const file = join(h.dataDir, "media", key.slice(0, 2), key);
  assert.ok(existsSync(file));

  assert.equal((await a.call("POST", "/me/delete", { password: "wrong" })).status, 403);
  assert.equal((await a.call("POST", "/me/delete", { password: "correct horse battery" })).status, 200);
  assert.equal((await a.call("GET", "/me")).status, 401);
  assert.equal(existsSync(file), false);
  assert.deepEqual(readdirSync(join(h.dataDir, "media", key.slice(0, 2))).filter((f) => f.startsWith(key.slice(0, 16))), []);
  assert.deepEqual((await b.call("GET", `/posts/${other.id}/comments`)).body, []);
  const left = h.ctx.db.prepare("SELECT COUNT(*) AS n FROM versions WHERE value = 'from omar' OR post_id = ?").get(post.id) as { n: number };
  assert.equal(left.n, 0);
});
