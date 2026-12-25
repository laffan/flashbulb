import type { Comment, Person, PersonWithRelation, Post, Relation } from "./api-types.ts";
import type { Context } from "./context.ts";

/** Queries about who is connected to whom and who may see what. */

export interface PersonRow {
  id: string;
  username: string;
  display_name: string;
  avatar_key: string | null;
}

export function person(ctx: Context, row: PersonRow): Person {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatar: row.avatar_key ? ctx.media.url(row.avatar_key, true) : null,
  };
}

export const pair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);

export function blockedEitherWay(ctx: Context, a: string, b: string): boolean {
  return ctx.db
    .prepare("SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)")
    .get(a, b, b, a) !== undefined;
}

export function relation(ctx: Context, me: string, other: string): Relation {
  if (me === other) return "self";
  if (ctx.db.prepare("SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?").get(me, other)) return "blocked";
  const row = ctx.db.prepare("SELECT status, requested_by FROM friendships WHERE user_a = ? AND user_b = ?").get(...pair(me, other)) as
    { status: string; requested_by: string } | undefined;
  if (!row) return "none";
  if (row.status === "accepted") return "friends";
  return row.requested_by === me ? "requested" : "incoming";
}

export function withRelation(ctx: Context, me: string, row: PersonRow): PersonWithRelation {
  return { ...person(ctx, row), relation: relation(ctx, me, row.id) };
}

/** SQL: @me and the author p.author_id are friends. */
export const IS_FRIEND = `EXISTS (
  SELECT 1 FROM friendships f WHERE f.status = 'accepted'
    AND ((f.user_a = @me AND f.user_b = p.author_id) OR (f.user_b = @me AND f.user_a = p.author_id)))`;

/** SQL: neither @me nor the author has blocked the other. */
export const NOT_BLOCKED = `NOT EXISTS (
  SELECT 1 FROM blocks b WHERE (b.blocker_id = @me AND b.blocked_id = p.author_id)
    OR (b.blocked_id = @me AND b.blocker_id = p.author_id))`;

/** SQL: @me may see post p by user u. Every query that returns posts must include this. */
export const VISIBLE = `(p.author_id = @me OR (u.status = 'active' AND ${NOT_BLOCKED}
  AND (p.audience = 'everyone' OR ${IS_FRIEND})))`;

interface PostRow extends PersonRow {
  post_id: string;
  author_id: string;
  audience: "friends" | "everyone";
  image_key: string;
  width: number;
  height: number;
  caption: string;
  location: string;
  created_at: number;
  likes: number;
  liked: number;
  comments: number;
}

const POST_SELECT = `
  SELECT p.id AS post_id, p.author_id, p.audience, p.image_key, p.width, p.height, p.caption, p.location, p.created_at,
         u.id, u.username, u.display_name, u.avatar_key,
         (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes,
         EXISTS (SELECT 1 FROM likes l WHERE l.post_id = p.id AND l.user_id = @me) AS liked,
         (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments
  FROM posts p JOIN users u ON u.id = p.author_id`;

/** Deliberately says nothing about degradation: participants are not told when or whether a post has changed. */
function toPost(ctx: Context, me: string, r: PostRow): Post {
  return {
    id: r.post_id,
    author: person(ctx, r),
    image: ctx.media.url(r.image_key),
    thumb: ctx.media.url(r.image_key, true),
    width: r.width,
    height: r.height,
    caption: r.caption,
    location: r.location,
    audience: r.audience,
    createdAt: r.created_at,
    likes: r.likes,
    liked: Boolean(r.liked),
    comments: r.comments,
    mine: r.author_id === me,
  };
}

export function listPosts(ctx: Context, me: string, where: string, cursor: [number, string], size: number, extra: Record<string, unknown> = {}) {
  const rows = ctx.db
    .prepare(
      `${POST_SELECT} WHERE ${VISIBLE} AND (${where}) AND (p.created_at, p.id) < (@at, @id)
       ORDER BY p.created_at DESC, p.id DESC LIMIT @limit`,
    )
    .all({ me, at: cursor[0], id: cursor[1], limit: size + 1, ...extra }) as PostRow[];
  const items = rows.slice(0, size);
  const last = items.at(-1);
  return {
    items: items.map((r) => toPost(ctx, me, r)),
    next: rows.length > size && last ? `${last.created_at}.${last.post_id}` : null,
  };
}

/** The post, or null when it does not exist or `me` may not see it: callers must not distinguish the two. */
export function visiblePost(ctx: Context, me: string, postId: string): Post | null {
  const row = ctx.db.prepare(`${POST_SELECT} WHERE ${VISIBLE} AND p.id = @postId`).get({ me, postId }) as PostRow | undefined;
  return row ? toPost(ctx, me, row) : null;
}

export function listComments(ctx: Context, me: string, postId: string): Comment[] {
  const rows = ctx.db
    .prepare(
      `SELECT c.id AS comment_id, c.body, c.created_at, c.author_id, p.author_id AS post_author, u.id, u.username, u.display_name, u.avatar_key
       FROM comments c JOIN users u ON u.id = c.author_id JOIN posts p ON p.id = c.post_id
       WHERE c.post_id = @postId AND u.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = @me AND b.blocked_id = c.author_id)
                                                   OR (b.blocked_id = @me AND b.blocker_id = c.author_id))
       ORDER BY c.created_at, c.id`,
    )
    .all({ me, postId }) as (PersonRow & { comment_id: string; body: string; created_at: number; author_id: string; post_author: string })[];
  return rows.map((r) => ({
    id: r.comment_id,
    author: person(ctx, r),
    body: r.body,
    createdAt: r.created_at,
    canDelete: r.author_id === me || r.post_author === me,
  }));
}

export function notify(
  ctx: Context, userId: string, actorId: string,
  kind: "friend_request" | "friend_accept" | "like" | "comment", postId: string | null = null, commentId: string | null = null,
) {
  if (userId === actorId) return;
  ctx.db.prepare("INSERT INTO notifications (user_id, actor_id, kind, post_id, comment_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(userId, actorId, kind, postId, commentId, Date.now());
}

/** Media files behind a set of posts, including every past version. Collect before deleting the rows. */
export function mediaKeys(ctx: Context, where: string, ...args: unknown[]): string[] {
  const rows = ctx.db
    .prepare(`SELECT DISTINCT v.value FROM versions v JOIN posts p ON p.id = v.post_id WHERE v.target = 'image' AND ${where}`)
    .all(...args) as { value: string }[];
  return rows.map((r) => r.value);
}

export async function deletePost(ctx: Context, postId: string) {
  const keys = mediaKeys(ctx, "p.id = ?", postId);
  ctx.db.prepare("DELETE FROM posts WHERE id = ?").run(postId);
  await ctx.media.remove(keys);
}

/** Removes the person and, through cascades, everything they made and every record derived from it. */
export async function deleteUser(ctx: Context, userId: string) {
  const keys = mediaKeys(ctx, "p.author_id = ?", userId);
  const { avatar_key } = ctx.db.prepare("SELECT avatar_key FROM users WHERE id = ?").get(userId) as { avatar_key: string | null };
  if (avatar_key) keys.push(avatar_key);
  ctx.db.prepare("DELETE FROM users WHERE id = ?").run(userId);
  await ctx.media.remove(keys);
}
