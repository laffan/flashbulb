import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { nextDecayAt, TEXT_LIMITS } from "../../engine/index.ts";
import type { Notification } from "../api-types.ts";
import type { Context } from "../context.ts";
import { newId } from "../crypto.ts";
import { activeProfile } from "../decay/profiles.ts";
import { HttpError, notFound, pageQuery, parse, participant, readCursor } from "../http.ts";
import { blockedEitherWay, deletePost, IS_FRIEND, listComments, listPosts, notify, visiblePost, withRelation } from "../social.ts";
import type { PersonRow } from "../social.ts";
import { readUpload } from "../upload.ts";

const newPost = z.object({
  caption: z.string().trim().max(TEXT_LIMITS.caption).default(""),
  location: z.string().trim().max(TEXT_LIMITS.location).default(""),
  audience: z.enum(["friends", "everyone"]).default("friends"),
  filter: z.string().max(40).default("none"),
});

type Id = { Params: { id: string } };

export function postRoutes(app: FastifyInstance, ctx: Context) {
  const { db } = ctx;

  app.get("/feed", async (req) => {
    const me = participant(ctx, req);
    return listPosts(ctx, me.id, `p.author_id = @me OR ${IS_FRIEND}`, readCursor(parse(pageQuery, req.query).before), 10);
  });

  /** Public photos by people you are not yet friends with. */
  app.get("/explore", async (req) => {
    const me = participant(ctx, req);
    return listPosts(ctx, me.id, `p.audience = 'everyone' AND p.author_id != @me AND NOT ${IS_FRIEND}`, readCursor(parse(pageQuery, req.query).before), 24);
  });

  app.post("/posts", async (req, reply) => {
    const me = participant(ctx, req);
    const { image, fields } = await readUpload(req);
    const body = parse(newPost, fields);
    const saved = await ctx.media.save(image);
    const id = newId();
    const now = Date.now();
    const addVersion = db.prepare("INSERT INTO versions (post_id, target, step, value, created_at) VALUES (?, ?, 0, ?, ?)");
    db.transaction(() => {
      db.prepare(
        `INSERT INTO posts (id, author_id, audience, image_key, width, height, caption, location, filter, created_at, next_decay_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, me.id, body.audience, saved.key, saved.width, saved.height, body.caption, body.location, body.filter, now,
        nextDecayAt(activeProfile(db).config.schedule, 0, now));
      addVersion.run(id, "image", saved.key, now);
      addVersion.run(id, "caption", body.caption, now);
      addVersion.run(id, "location", body.location, now);
    })();
    reply.code(201);
    return visiblePost(ctx, me.id, id);
  });

  const seen = (me: string, id: string) => {
    const post = visiblePost(ctx, me, id);
    if (!post) throw notFound("This post is not available");
    return post;
  };

  app.get<Id>("/posts/:id", async (req) => seen(participant(ctx, req).id, req.params.id));

  app.delete<Id>("/posts/:id", async (req) => {
    const me = participant(ctx, req);
    if (!seen(me.id, req.params.id).mine) throw new HttpError(403, "You can only delete your own posts", "forbidden");
    await deletePost(ctx, req.params.id);
    return { ok: true };
  });

  app.put<Id>("/posts/:id/like", async (req) => {
    const me = participant(ctx, req);
    const post = seen(me.id, req.params.id);
    const { changes } = db.prepare("INSERT OR IGNORE INTO likes (post_id, user_id, created_at) VALUES (?, ?, ?)").run(post.id, me.id, Date.now());
    if (changes) notify(ctx, post.author.id, me.id, "like", post.id);
    return seen(me.id, post.id);
  });

  app.delete<Id>("/posts/:id/like", async (req) => {
    const me = participant(ctx, req);
    const post = seen(me.id, req.params.id);
    db.prepare("DELETE FROM likes WHERE post_id = ? AND user_id = ?").run(post.id, me.id);
    db.prepare("DELETE FROM notifications WHERE kind = 'like' AND post_id = ? AND actor_id = ?").run(post.id, me.id);
    return seen(me.id, post.id);
  });

  app.get<Id>("/posts/:id/comments", async (req) => {
    const me = participant(ctx, req);
    return listComments(ctx, me.id, seen(me.id, req.params.id).id);
  });

  app.post<Id>("/posts/:id/comments", async (req, reply) => {
    const me = participant(ctx, req);
    const post = seen(me.id, req.params.id);
    const { body } = parse(z.object({ body: z.string().trim().min(1, "write something first").max(TEXT_LIMITS.comment) }), req.body);
    const id = newId();
    const now = Date.now();
    db.transaction(() => {
      db.prepare("INSERT INTO comments (id, post_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)").run(id, post.id, me.id, body, now);
      db.prepare("INSERT INTO versions (post_id, comment_id, target, step, value, created_at) VALUES (?, ?, 'comment', 0, ?, ?)").run(post.id, id, body, now);
      notify(ctx, post.author.id, me.id, "comment", post.id, id);
    })();
    reply.code(201);
    return listComments(ctx, me.id, post.id);
  });

  app.delete<Id>("/comments/:id", async (req) => {
    const me = participant(ctx, req);
    const row = db.prepare("SELECT c.post_id, c.author_id, p.author_id AS post_author FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?")
      .get(req.params.id) as { post_id: string; author_id: string; post_author: string } | undefined;
    if (!row) throw notFound();
    if (row.author_id !== me.id && row.post_author !== me.id) throw new HttpError(403, "You cannot delete this comment", "forbidden");
    db.prepare("DELETE FROM comments WHERE id = ?").run(req.params.id);
    return { ok: true };
  });

  app.get("/notifications", async (req): Promise<Notification[]> => {
    const me = participant(ctx, req);
    const rows = db
      .prepare(
        `SELECT n.id AS note_id, n.kind, n.post_id, n.created_at, n.read_at, c.body, p.image_key, u.id, u.username, u.display_name, u.avatar_key
         FROM notifications n JOIN users u ON u.id = n.actor_id
         LEFT JOIN posts p ON p.id = n.post_id LEFT JOIN comments c ON c.id = n.comment_id
         WHERE n.user_id = ? AND u.status = 'active' ORDER BY n.id DESC LIMIT 60`,
      )
      .all(me.id) as (PersonRow & {
        note_id: number; kind: Notification["kind"]; post_id: string | null; created_at: number; read_at: number | null;
        body: string | null; image_key: string | null;
      })[];
    return rows
      .filter((r) => !blockedEitherWay(ctx, me.id, r.id))
      .map((r) => ({
        id: r.note_id,
        kind: r.kind,
        actor: withRelation(ctx, me.id, r),
        post: r.post_id && r.image_key ? { id: r.post_id, thumb: ctx.media.url(r.image_key, true) } : null,
        text: r.body,
        createdAt: r.created_at,
        read: r.read_at !== null,
      }));
  });

  app.post("/notifications/read", async (req) => {
    const me = participant(ctx, req);
    db.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").run(Date.now(), me.id);
    return { ok: true };
  });

  app.post("/reports", async (req, reply) => {
    const me = participant(ctx, req);
    const body = parse(z.object({ postId: z.string(), commentId: z.string().optional(), reason: z.string().trim().min(1, "say what is wrong").max(1000) }), req.body);
    const post = seen(me.id, body.postId);
    if (body.commentId && !db.prepare("SELECT 1 FROM comments WHERE id = ? AND post_id = ?").get(body.commentId, post.id)) throw notFound();
    db.prepare("INSERT INTO reports (reporter_id, post_id, comment_id, reason, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(me.id, post.id, body.commentId ?? null, body.reason, Date.now());
    reply.code(201);
    return { ok: true };
  });
}
