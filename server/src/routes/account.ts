import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Me, StudyInfo } from "../api-types.ts";
import type { Context } from "../context.ts";
import { hashPassword, newId, sha256, verifyPassword } from "../crypto.ts";
import { COOKIE, createSession, currentUser, HttpError, parse, participant, requestToken, setSessionCookie } from "../http.ts";
import type { UserRow } from "../http.ts";
import { getSettings } from "../settings.ts";
import { deleteUser, person } from "../social.ts";
import { readUpload } from "../upload.ts";

const username = z.string().trim().toLowerCase().regex(/^[a-z0-9._]{3,30}$/, "use 3-30 letters, numbers, dots or underscores");
export const password = z.string().min(10, "use at least 10 characters").max(200);
const client = z.enum(["web", "app"]).default("web");

const signup = z.object({
  username,
  password,
  displayName: z.string().trim().min(1).max(60),
  code: z.string().max(100).default(""),
  client,
});
const login = z.object({ username: z.string().trim(), password: z.string().max(200), client });
const profile = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  bio: z.string().trim().max(200).optional(),
});

/** Slows password guessing; everything else uses the global limit. */
const strict = { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } };

export function toMe(ctx: Context, user: UserRow): Me {
  const { n } = ctx.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL").get(user.id) as { n: number };
  return {
    ...person(ctx, user),
    bio: user.bio,
    role: user.role,
    needsConsent: user.consent_version !== getSettings(ctx.db).consentVersion,
    unread: n,
  };
}

export function accountRoutes(app: FastifyInstance, ctx: Context) {
  const { db } = ctx;
  const reload = (id: string) => db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow;
  // Compared against when the username is unknown, so response time does not reveal who has an account.
  const decoy = hashPassword("decoy");

  app.get("/study", async (): Promise<StudyInfo> => {
    const s = getSettings(db);
    return { registration: s.registration, contact: s.contact, consentTitle: s.consentTitle, consentText: s.consentText, consentVersion: s.consentVersion };
  });

  app.post("/auth/signup", strict, async (req, reply) => {
    const body = parse(signup, req.body);
    const settings = getSettings(db);
    if (settings.registration === "closed") throw new HttpError(403, "Sign-ups are closed", "closed");
    if (settings.registration === "code" && body.code.trim() !== settings.registrationCode) {
      throw new HttpError(403, "That invitation code is not valid", "bad_code");
    }
    if (db.prepare("SELECT 1 FROM users WHERE username = ?").get(body.username)) {
      throw new HttpError(409, "That username is taken", "taken");
    }
    const id = newId();
    db.prepare("INSERT INTO users (id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, body.username, body.displayName, await hashPassword(body.password), Date.now());
    return start(id, body.client, reply);
  });

  app.post("/auth/login", strict, async (req, reply) => {
    const body = parse(login, req.body);
    const user = db.prepare("SELECT * FROM users WHERE username = ?").get(body.username) as UserRow | undefined;
    const valid = await verifyPassword(body.password, user?.password_hash ?? (await decoy));
    if (!user || !valid) throw new HttpError(401, "Wrong username or password", "bad_login");
    if (user.status !== "active") throw new HttpError(403, "This account has been disabled", "disabled");
    return start(user.id, body.client, reply);
  });

  function start(userId: string, kind: "web" | "app", reply: Parameters<typeof setSessionCookie>[1]) {
    const { token, expires } = createSession(ctx, userId, kind);
    const me = toMe(ctx, reload(userId));
    if (kind === "app") return { me, token };
    setSessionCookie(ctx, reply, token, expires);
    return { me };
  }

  app.post("/auth/logout", async (req, reply) => {
    const token = requestToken(req);
    if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/me", async (req) => toMe(ctx, currentUser(ctx, req)));

  app.post("/me/consent", async (req) => {
    const user = currentUser(ctx, req);
    const { version } = parse(z.object({ version: z.number().int() }), req.body);
    if (version !== getSettings(db).consentVersion) {
      throw new HttpError(409, "The study information has changed. Please read the new version.", "consent_changed");
    }
    db.prepare("UPDATE users SET consent_version = ?, consented_at = ? WHERE id = ?").run(version, Date.now(), user.id);
    return toMe(ctx, reload(user.id));
  });

  app.patch("/me", async (req) => {
    const user = participant(ctx, req);
    const body = parse(profile, req.body);
    db.prepare("UPDATE users SET display_name = ?, bio = ? WHERE id = ?")
      .run(body.displayName ?? user.display_name, body.bio ?? user.bio, user.id);
    return toMe(ctx, reload(user.id));
  });

  app.post("/me/avatar", async (req) => {
    const user = participant(ctx, req);
    const { image } = await readUpload(req);
    const { key } = await ctx.media.save(image, { width: 512, height: 512 });
    db.prepare("UPDATE users SET avatar_key = ? WHERE id = ?").run(key, user.id);
    if (user.avatar_key) await ctx.media.remove([user.avatar_key]);
    return toMe(ctx, reload(user.id));
  });

  app.post("/me/password", strict, async (req) => {
    const user = currentUser(ctx, req);
    const body = parse(z.object({ current: z.string().max(200), next: password }), req.body);
    await confirm(user, body.current);
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(await hashPassword(body.next), user.id);
    signOutElsewhere(req, user.id);
    return { ok: true };
  });

  // Not behind the consent gate: someone who declines new terms must still be able to leave.
  app.post("/me/delete", strict, async (req, reply) => {
    const user = currentUser(ctx, req);
    await confirm(user, parse(z.object({ password: z.string().max(200) }), req.body).password);
    await deleteUser(ctx, user.id);
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });

  async function confirm(user: UserRow, attempt: string) {
    if (!(await verifyPassword(attempt, user.password_hash))) throw new HttpError(403, "Wrong password", "bad_password");
  }
  function signOutElsewhere(req: FastifyRequest, userId: string) {
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").run(userId, sha256(requestToken(req)!));
  }
}
