import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Context } from "./context.ts";
import { newToken, sha256 } from "./crypto.ts";
import { getSettings } from "./settings.ts";

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  constructor(statusCode: number, message: string, code = "error") {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const notFound = (what = "Not found") => new HttpError(404, what, "not_found");

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data ?? {});
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  const field = issue.path.join(".");
  throw new HttpError(400, field ? `${field}: ${issue.message}` : issue.message, "invalid");
}

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  bio: string;
  avatar_key: string | null;
  password_hash: string;
  role: "user" | "admin";
  status: "active" | "disabled";
  decay_enabled: number;
  consent_version: number | null;
  consented_at: number | null;
  created_at: number;
}

export const COOKIE = "flashbulb_session";
const SESSION_MS = 90 * 86_400_000;

export function createSession(ctx: Context, userId: string, client: "web" | "app"): { token: string; expires: number } {
  const token = newToken();
  const now = Date.now();
  const expires = now + SESSION_MS;
  ctx.db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  ctx.db.prepare("INSERT INTO sessions (token_hash, user_id, client, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(sha256(token), userId, client, now, expires);
  return { token, expires };
}

export function setSessionCookie(ctx: Context, reply: FastifyReply, token: string, expires: number) {
  reply.setCookie(COOKIE, token, {
    path: "/", httpOnly: true, sameSite: "lax", secure: ctx.config.production, expires: new Date(expires),
  });
}

/** Apps send a bearer token; browsers send the cookie. Only the raw token is ever outside the database. */
export function requestToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  const cookie = req.cookies[COOKIE];
  if (!cookie) return null;
  // Browsers attach cookies to cross-site form posts but cannot add this header to them.
  if (req.method !== "GET" && req.method !== "HEAD" && !req.headers["x-flashbulb-client"]) {
    throw new HttpError(403, "Missing client header", "csrf");
  }
  return cookie;
}

export function currentUser(ctx: Context, req: FastifyRequest): UserRow {
  const token = requestToken(req);
  const user = token
    ? (ctx.db
        .prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?")
        .get(sha256(token), Date.now()) as UserRow | undefined)
    : undefined;
  if (!user) throw new HttpError(401, "Please log in", "unauthenticated");
  if (user.status !== "active") throw new HttpError(403, "This account has been disabled", "disabled");
  return user;
}

/** For anything that shows or creates shared content. */
export function participant(ctx: Context, req: FastifyRequest): UserRow {
  const user = currentUser(ctx, req);
  if (user.consent_version !== getSettings(ctx.db).consentVersion) {
    throw new HttpError(403, "Please read and accept the study information first", "consent_required");
  }
  return user;
}

export function admin(ctx: Context, req: FastifyRequest): UserRow {
  const user = currentUser(ctx, req);
  if (user.role !== "admin") throw new HttpError(403, "Admins only", "forbidden");
  return user;
}

/** Opaque "created_at.id" cursor, stable when two rows share a timestamp. */
export const pageQuery = z.object({ before: z.string().regex(/^\d+\.[\w-]+$/).optional() });
export function readCursor(before: string | undefined): [number, string] {
  if (!before) return [Number.MAX_SAFE_INTEGER, ""];
  const dot = before.indexOf(".");
  return [Number(before.slice(0, dot)), before.slice(dot + 1)];
}
export function page<R extends { id: string; created_at: number }, T>(rows: R[], size: number, map: (r: R) => T) {
  const items = rows.slice(0, size);
  const last = items.at(-1);
  return { items: items.map(map), next: rows.length > size && last ? `${last.created_at}.${last.id}` : null };
}
