import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Connection } from "../../engine/index.ts";
import { CONNECTION_KINDS, describeIssues, editImage, parseProfile, rewriteText } from "../../engine/index.ts";
import type {
  AdminConnection, AdminOverview, AdminPost, AdminPostDetail, AdminProfile, AdminReport, AdminRun, AdminUser, ProfileSummary,
} from "../api-types.ts";
import type { Context } from "../context.ts";
import { hashPassword } from "../crypto.ts";
import { engineHost, findConnection, SIMULATOR } from "../decay/connections.ts";
import type { ConnectionRow } from "../decay/connections.ts";
import { activeProfile, saveProfile } from "../decay/profiles.ts";
import { decayPost, restorePost } from "../decay/step.ts";
import { MAX_FAILURES, realCallsToday } from "../decay/worker.ts";
import { admin, HttpError, notFound, page, pageQuery, parse, readCursor } from "../http.ts";
import type { UserRow } from "../http.ts";
import { getSettings, saveSettings, settingsSchema } from "../settings.ts";
import { deletePost, deleteUser, person } from "../social.ts";
import type { PersonRow } from "../social.ts";
import { password } from "./account.ts";

const template = z.object({ body: z.unknown(), resultPath: z.string().min(1).max(200), path: z.string().max(500).optional() });
const connectionBody = z.object({
  kind: z.enum(["openai", "gemini", "anthropic", "http"]),
  baseUrl: z.union([z.literal(""), z.url({ protocol: /^https?$/ })]).default(""),
  /** Omitted: keep the stored key. Empty string: remove it. */
  apiKey: z.string().trim().max(1000).optional(),
  headers: z.record(z.string(), z.string()).default({}),
  imageTemplate: template.optional(),
  textTemplate: template.optional(),
});
const connectionName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "use lowercase letters, digits and hyphens");

type Id = { Params: { id: string } };
type Name = { Params: { name: string } };

export function adminRoutes(app: FastifyInstance, ctx: Context) {
  const { db, media } = ctx;
  app.addHook("onRequest", async (req) => void admin(ctx, req));

  const count = (sql: string, ...args: unknown[]) => (db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get(...args) as { n: number }).n;

  app.get("/overview", async (): Promise<AdminOverview> => {
    const s = getSettings(db);
    return {
      users: count("users"),
      posts: count("posts"),
      comments: count("comments"),
      due: count("posts WHERE next_decay_at <= ? AND decay_paused = 0 AND decay_failures < ?", Date.now(), MAX_FAILURES),
      stuck: count("posts WHERE decay_failures >= ?", MAX_FAILURES),
      finished: count("posts WHERE next_decay_at IS NULL"),
      calls24h: realCallsToday(ctx),
      dailyCallLimit: s.dailyCallLimit,
      decayEnabled: s.decayEnabled,
      openReports: count("reports WHERE resolved_at IS NULL"),
      recentFailures: runs("status != 'ok' ORDER BY id DESC LIMIT 8"),
    };
  });

  app.get("/settings", async () => getSettings(db));
  app.put("/settings", async (req) => {
    const next = parse(settingsSchema, req.body);
    if (next.registration === "code" && !next.registrationCode.trim()) throw new HttpError(400, "Set an invitation code first", "invalid");
    saveSettings(db, next);
    return next;
  });

  /* ---- connections ---- */

  const toConnection = (r: ConnectionRow): AdminConnection => ({
    name: r.name, kind: r.kind, baseUrl: r.base_url, keyHint: r.api_key_hint, builtIn: false, headers: {}, ...JSON.parse(r.options),
  });

  app.get("/connection-kinds", async () => CONNECTION_KINDS);
  app.get("/connections", async (): Promise<AdminConnection[]> => [
    { name: SIMULATOR.name, kind: "simulator", baseUrl: "", keyHint: null, headers: {}, builtIn: true },
    ...(db.prepare("SELECT * FROM connections ORDER BY name").all() as ConnectionRow[]).map(toConnection),
  ]);

  app.put<Name>("/connections/:name", async (req) => {
    const name = parse(connectionName, req.params.name);
    if (name === SIMULATOR.name) throw new HttpError(400, "The simulator is built in and cannot be changed");
    const body = parse(connectionBody, req.body);
    const existing = db.prepare("SELECT * FROM connections WHERE name = ?").get(name) as ConnectionRow | undefined;
    const key = body.apiKey === undefined
      ? { enc: existing?.api_key_enc ?? null, hint: existing?.api_key_hint ?? null }
      : body.apiKey === "" ? { enc: null, hint: null } : { enc: ctx.keys.encrypt(body.apiKey), hint: body.apiKey.slice(-4) };
    db.prepare(
      `INSERT INTO connections (name, kind, base_url, api_key_enc, api_key_hint, options, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET kind = excluded.kind, base_url = excluded.base_url, api_key_enc = excluded.api_key_enc,
         api_key_hint = excluded.api_key_hint, options = excluded.options, updated_at = excluded.updated_at`,
    ).run(name, body.kind, body.baseUrl, key.enc, key.hint,
      JSON.stringify({ headers: body.headers, imageTemplate: body.imageTemplate, textTemplate: body.textTemplate }), Date.now());
    return toConnection(db.prepare("SELECT * FROM connections WHERE name = ?").get(name) as ConnectionRow);
  });

  app.delete<Name>("/connections/:name", async (req) => {
    const { image, text } = activeProfile(db).config;
    if ([image.connection, text.connection].includes(req.params.name)) {
      throw new HttpError(409, "The active profile uses this connection. Point the profile elsewhere first.", "in_use");
    }
    db.prepare("DELETE FROM connections WHERE name = ?").run(req.params.name);
    return { ok: true };
  });

  /** One small real call, to check a key and model without touching anyone's post. */
  app.post<Name>("/connections/:name/test", async (req) => {
    const body = parse(z.object({ target: z.enum(["image", "text"]), model: z.string().max(200).default("") }), req.body);
    const connection: Connection | undefined = findConnection(ctx, req.params.name);
    if (!connection) throw notFound("No such connection");
    const host = engineHost(ctx);
    const started = Date.now();
    try {
      if (body.target === "text") {
        const text = "We ate lunch by the harbour and Sam dropped his sandwich.";
        const output = await rewriteText(connection, {
          model: body.model, system: "Reply with the rewritten sentence only.", prompt: `Rewrite this sentence, changing one small detail:\n${text}`,
          text, severity: 0.5, params: {},
        }, host);
        return { ok: true, ms: Date.now() - started, text: output };
      }
      const image = await testCard();
      const result = await editImage(connection, { model: body.model, prompt: "Remove the red circle from this image.", image, severity: 0.5, params: {} }, host);
      return { ok: true, ms: Date.now() - started, image: `data:${result.mime};base64,${Buffer.from(result.bytes).toString("base64")}` };
    } catch (e) {
      return { ok: false, ms: Date.now() - started, error: e instanceof Error ? e.message : String(e) };
    }
  });

  /* ---- decay profile ---- */

  type ProfileRow = { version: number; config: string; note: string; created_by: string | null; created_at: number; username: string | null };
  const profileSql = "SELECT p.*, u.username FROM profiles p LEFT JOIN users u ON u.id = p.created_by";
  const toProfile = (r: ProfileRow): AdminProfile => ({
    version: r.version, config: JSON.parse(r.config), note: r.note, createdAt: r.created_at, createdBy: r.username,
  });

  app.get("/profile", async () => toProfile(db.prepare(`${profileSql} ORDER BY version DESC LIMIT 1`).get() as ProfileRow));
  app.get("/profiles", async (): Promise<ProfileSummary[]> =>
    (db.prepare(`${profileSql} ORDER BY version DESC LIMIT 100`).all() as ProfileRow[]).map((r) => {
      const { config, ...rest } = toProfile(r);
      return { ...rest, name: config.name };
    }));
  app.get<{ Params: { version: string } }>("/profiles/:version", async (req) => {
    const row = db.prepare(`${profileSql} WHERE p.version = ?`).get(Number(req.params.version)) as ProfileRow | undefined;
    if (!row) throw notFound("No such version");
    return toProfile(row);
  });
  app.post("/profile", async (req) => {
    const { config, note } = parse(z.object({ config: z.unknown(), note: z.string().max(500).default("") }), req.body);
    let profile;
    try {
      profile = parseProfile(config);
    } catch (e) {
      throw new HttpError(400, describeIssues(e), "invalid");
    }
    for (const name of [profile.image.connection, profile.text.connection]) {
      if (!findConnection(ctx, name)) throw new HttpError(400, `There is no connection named "${name}" on this server. Add it first.`, "invalid");
    }
    return { version: saveProfile(db, profile, note, admin(ctx, req).id) };
  });

  /* ---- posts ---- */

  type PostRow = PersonRow & {
    post_id: string; image_key: string; caption: string; location: string; created_at: number; decay_step: number;
    next_decay_at: number | null; decay_paused: number; decay_failures: number; decay_enabled: number;
  };
  const postSql = `SELECT p.id AS post_id, p.image_key, p.caption, p.location, p.created_at, p.decay_step, p.next_decay_at, p.decay_paused,
      p.decay_failures, u.decay_enabled, u.id, u.username, u.display_name, u.avatar_key
    FROM posts p JOIN users u ON u.id = p.author_id`;
  const toPost = (r: PostRow): AdminPost => ({
    id: r.post_id, author: person(ctx, r), thumb: media.url(r.image_key, true), caption: r.caption, createdAt: r.created_at,
    step: r.decay_step, nextAt: r.next_decay_at, paused: Boolean(r.decay_paused), failures: r.decay_failures, authorIncluded: Boolean(r.decay_enabled),
  });

  app.get("/posts", async (req) => {
    const [at, id] = readCursor(parse(pageQuery, req.query).before);
    const rows = db.prepare(`${postSql} WHERE (p.created_at, p.id) < (?, ?) ORDER BY p.created_at DESC, p.id DESC LIMIT 41`).all(at, id) as PostRow[];
    return page(rows.map((r) => ({ ...r, id: r.post_id, person: r })), 40, (r) => toPost(r.person));
  });

  const detail = (postId: string): AdminPostDetail => {
    const row = db.prepare(`${postSql} WHERE p.id = ?`).get(postId) as PostRow | undefined;
    if (!row) throw notFound("No such post");
    const versions = db.prepare("SELECT * FROM versions WHERE post_id = ? ORDER BY id").all(postId) as
      { id: number; target: AdminRun["target"]; comment_id: string | null; step: number; value: string; run_id: number | null; created_at: number }[];
    const comments = db
      .prepare("SELECT c.id AS comment_id, c.body, c.created_at, u.id, u.username, u.display_name, u.avatar_key FROM comments c JOIN users u ON u.id = c.author_id WHERE c.post_id = ? ORDER BY c.created_at")
      .all(postId) as (PersonRow & { comment_id: string; body: string; created_at: number })[];
    return {
      ...toPost(row),
      image: media.url(row.image_key),
      location: row.location,
      versions: versions.map((v) => ({
        id: v.id, target: v.target, commentId: v.comment_id, step: v.step, runId: v.run_id, createdAt: v.created_at,
        value: v.target === "image" ? media.url(v.value) : v.value,
      })),
      runs: runs("post_id = ? ORDER BY id DESC LIMIT 200", postId),
      comments: comments.map((c) => ({ id: c.comment_id, author: person(ctx, c), body: c.body, createdAt: c.created_at })),
    };
  };

  function runs(where: string, ...args: unknown[]): AdminRun[] {
    return (db.prepare(`SELECT * FROM runs WHERE ${where}`).all(...args) as Record<string, any>[]).map((r) => ({
      id: r.id, postId: r.post_id, commentId: r.comment_id, step: r.step, target: r.target, trigger: r.trigger, status: r.status, error: r.error,
      operations: JSON.parse(r.operations), severity: r.severity, source: r.source, profileVersion: r.profile_version, connection: r.connection,
      model: r.model, system: r.system, prompt: r.prompt, durationMs: r.duration_ms, createdAt: r.created_at,
    }));
  }

  app.get<Id>("/posts/:id", async (req) => detail(req.params.id));

  app.post<Id>("/posts/:id/step", async (req) => {
    const result = await decayPost(ctx, req.params.id, "manual");
    if (!result.ok) throw new HttpError(502, result.error, "step_failed");
    return { result, post: detail(req.params.id) };
  });
  app.post<Id>("/posts/:id/restore", async (req) => {
    detail(req.params.id);
    restorePost(ctx, req.params.id);
    return detail(req.params.id);
  });
  app.post<Id>("/posts/:id/pause", async (req) => {
    const { paused } = parse(z.object({ paused: z.boolean() }), req.body);
    // Resuming also clears failures, so a stuck post gets a fresh set of attempts.
    db.prepare("UPDATE posts SET decay_paused = ?, decay_failures = 0 WHERE id = ?").run(paused ? 1 : 0, req.params.id);
    return detail(req.params.id);
  });
  app.delete<Id>("/posts/:id", async (req) => {
    await deletePost(ctx, req.params.id);
    return { ok: true };
  });
  app.delete<Id>("/comments/:id", async (req) => {
    db.prepare("DELETE FROM comments WHERE id = ?").run(req.params.id);
    return { ok: true };
  });

  /* ---- people ---- */

  const toUser = (r: UserRow & { posts: number }): AdminUser => ({
    ...person(ctx, r), role: r.role, status: r.status, decayEnabled: Boolean(r.decay_enabled),
    consentVersion: r.consent_version, consentedAt: r.consented_at, createdAt: r.created_at, posts: r.posts,
  });
  const userSql = "SELECT u.*, (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id) AS posts FROM users u";
  const target = (id: string) => {
    const row = db.prepare(`${userSql} WHERE u.id = ?`).get(id) as (UserRow & { posts: number }) | undefined;
    if (!row) throw notFound("No such person");
    return row;
  };

  app.get("/users", async () => (db.prepare(`${userSql} ORDER BY u.created_at DESC LIMIT 1000`).all() as (UserRow & { posts: number })[]).map(toUser));

  app.patch<Id>("/users/:id", async (req) => {
    const me = admin(ctx, req);
    const user = target(req.params.id);
    const body = parse(z.object({
      role: z.enum(["user", "admin"]).optional(), status: z.enum(["active", "disabled"]).optional(), decayEnabled: z.boolean().optional(),
    }), req.body);
    if (user.id === me.id && (body.role === "user" || body.status === "disabled")) {
      throw new HttpError(400, "You cannot remove your own access");
    }
    db.prepare("UPDATE users SET role = ?, status = ?, decay_enabled = ? WHERE id = ?")
      .run(body.role ?? user.role, body.status ?? user.status, Number(body.decayEnabled ?? user.decay_enabled), user.id);
    if (body.status === "disabled") db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    return toUser(target(user.id));
  });

  app.post<Id>("/users/:id/password", async (req) => {
    const user = target(req.params.id);
    const body = parse(z.object({ password }), req.body);
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(await hashPassword(body.password), user.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    return { ok: true };
  });

  app.delete<Id>("/users/:id", async (req) => {
    if (target(req.params.id).id === admin(ctx, req).id) throw new HttpError(400, "Delete your own account from the app instead");
    await deleteUser(ctx, req.params.id);
    return { ok: true };
  });

  app.get("/reports", async (): Promise<AdminReport[]> => {
    const rows = db
      .prepare(
        `SELECT r.id AS report_id, r.post_id, r.comment_id, r.reason, r.created_at, r.resolved_at, p.image_key, c.body,
                u.id, u.username, u.display_name, u.avatar_key
         FROM reports r JOIN users u ON u.id = r.reporter_id JOIN posts p ON p.id = r.post_id LEFT JOIN comments c ON c.id = r.comment_id
         ORDER BY r.resolved_at IS NOT NULL, r.id DESC LIMIT 200`,
      )
      .all() as (PersonRow & { report_id: number; post_id: string; comment_id: string | null; reason: string; created_at: number; resolved_at: number | null; image_key: string; body: string | null })[];
    return rows.map((r) => ({
      id: r.report_id, reporter: person(ctx, r), postId: r.post_id, thumb: media.url(r.image_key, true), comment: r.body,
      commentId: r.comment_id, reason: r.reason, createdAt: r.created_at, resolvedAt: r.resolved_at,
    }));
  });
  app.post<Id>("/reports/:id/resolve", async (req) => {
    db.prepare("UPDATE reports SET resolved_at = ? WHERE id = ?").run(Date.now(), Number(req.params.id));
    return { ok: true };
  });
}

/** A drawn picture with nobody in it, so testing a connection never sends a participant's photo. */
async function testCard() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
    <rect width="1024" height="640" fill="#9cc3e6"/><rect y="640" width="1024" height="384" fill="#5b8c5a"/>
    <rect x="600" y="420" width="260" height="260" fill="#d9c7a3"/><polygon points="570,420 730,290 890,420" fill="#7a4b3a"/>
    <circle cx="260" cy="620" r="110" fill="#d0312d"/></svg>`;
  const { default: sharp } = await import("sharp");
  return { bytes: await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer(), mime: "image/jpeg", width: 1024, height: 1024 };
}
