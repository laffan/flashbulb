import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { FriendLists, UserPage } from "../api-types.ts";
import type { Context } from "../context.ts";
import { HttpError, notFound, pageQuery, parse, participant, readCursor } from "../http.ts";
import { blockedEitherWay, listPosts, notify, pair, relation, withRelation } from "../social.ts";
import type { PersonRow } from "../social.ts";

const PERSON = "u.id, u.username, u.display_name, u.avatar_key";
const BLOCK_FREE = `NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = @me AND b.blocked_id = u.id)
                                                  OR (b.blocked_id = @me AND b.blocker_id = u.id))`;
/** Ids of @me's friends. */
const FRIEND_IDS = `SELECT CASE WHEN user_a = @me THEN user_b ELSE user_a END FROM friendships
                    WHERE status = 'accepted' AND (user_a = @me OR user_b = @me)`;

export function peopleRoutes(app: FastifyInstance, ctx: Context) {
  const { db } = ctx;

  app.get("/users/search", async (req) => {
    const me = participant(ctx, req);
    const { q } = parse(z.object({ q: z.string().trim().min(1).max(60) }), req.query);
    const like = q.replace(/[\\%_]/g, "\\$&");
    const rows = db
      .prepare(
        `SELECT ${PERSON} FROM users u
         WHERE u.status = 'active' AND u.id != @me AND ${BLOCK_FREE}
           AND (u.username LIKE @prefix ESCAPE '\\' OR u.display_name LIKE @any ESCAPE '\\')
         ORDER BY u.username LIKE @prefix ESCAPE '\\' DESC, u.username LIMIT 20`,
      )
      .all({ me: me.id, prefix: `${like}%`, any: `%${like}%` }) as PersonRow[];
    return rows.map((r) => withRelation(ctx, me.id, r));
  });

  /** People with the most friends in common first, then newcomers. */
  app.get("/users/suggested", async (req) => {
    const me = participant(ctx, req);
    const rows = db
      .prepare(
        `SELECT ${PERSON}, (
           SELECT COUNT(*) FROM friendships f WHERE f.status = 'accepted'
             AND ((f.user_a = u.id AND f.user_b IN (${FRIEND_IDS})) OR (f.user_b = u.id AND f.user_a IN (${FRIEND_IDS})))
         ) AS mutual
         FROM users u
         WHERE u.status = 'active' AND u.id != @me AND ${BLOCK_FREE}
           AND NOT EXISTS (SELECT 1 FROM friendships f WHERE (f.user_a = @me AND f.user_b = u.id) OR (f.user_b = @me AND f.user_a = u.id))
         ORDER BY mutual DESC, u.created_at DESC LIMIT 12`,
      )
      .all({ me: me.id }) as PersonRow[];
    return rows.map((r) => withRelation(ctx, me.id, r));
  });

  const byUsername = (me: string, username: string) => {
    const row = db.prepare("SELECT * FROM users WHERE username = ? AND status = 'active'").get(username) as (PersonRow & { bio: string }) | undefined;
    // Someone who has blocked you looks the same as someone who does not exist.
    if (!row || db.prepare("SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?").get(row.id, me)) throw notFound("No such person");
    return row;
  };

  app.get<{ Params: { username: string } }>("/users/:username", async (req): Promise<UserPage> => {
    const me = participant(ctx, req);
    const row = byUsername(me.id, req.params.username);
    const counts = db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM posts WHERE author_id = @id) AS posts,
                (SELECT COUNT(*) FROM friendships WHERE status = 'accepted' AND (user_a = @id OR user_b = @id)) AS friends`,
      )
      .get({ id: row.id }) as { posts: number; friends: number };
    return { ...withRelation(ctx, me.id, row), bio: row.bio, postCount: counts.posts, friendCount: counts.friends };
  });

  app.get<{ Params: { username: string } }>("/users/:username/posts", async (req) => {
    const me = participant(ctx, req);
    const row = byUsername(me.id, req.params.username);
    return listPosts(ctx, me.id, "p.author_id = @author", readCursor(parse(pageQuery, req.query).before), 24, { author: row.id });
  });

  app.get("/friends", async (req): Promise<FriendLists> => {
    const me = participant(ctx, req);
    const rows = db
      .prepare(
        `SELECT ${PERSON}, f.status, f.requested_by FROM friendships f
         JOIN users u ON u.id = CASE WHEN f.user_a = @me THEN f.user_b ELSE f.user_a END
         WHERE (f.user_a = @me OR f.user_b = @me) AND u.status = 'active' ORDER BY u.username`,
      )
      .all({ me: me.id }) as (PersonRow & { status: string; requested_by: string })[];
    const blocked = db
      .prepare(`SELECT ${PERSON} FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ? ORDER BY u.username`)
      .all(me.id) as PersonRow[];
    const show = (list: PersonRow[]) => list.map((r) => withRelation(ctx, me.id, r));
    const pending = rows.filter((r) => r.status === "pending");
    return {
      friends: show(rows.filter((r) => r.status === "accepted")),
      incoming: show(pending.filter((r) => r.requested_by !== me.id)),
      outgoing: show(pending.filter((r) => r.requested_by === me.id)),
      blocked: show(blocked),
    };
  });

  /** Sends a request, or accepts one that is already waiting. */
  app.put<{ Params: { id: string } }>("/friends/:id", async (req) => {
    const me = participant(ctx, req);
    const other = req.params.id;
    if (other === me.id) throw new HttpError(400, "You cannot befriend yourself");
    if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND status = 'active'").get(other) || blockedEitherWay(ctx, me.id, other)) {
      throw notFound("No such person");
    }
    const state = relation(ctx, me.id, other);
    if (state === "none") {
      db.prepare("INSERT INTO friendships (user_a, user_b, requested_by, status, created_at) VALUES (?, ?, ?, 'pending', ?)")
        .run(...pair(me.id, other), me.id, Date.now());
      notify(ctx, other, me.id, "friend_request");
    } else if (state === "incoming") {
      db.prepare("UPDATE friendships SET status = 'accepted' WHERE user_a = ? AND user_b = ?").run(...pair(me.id, other));
      notify(ctx, other, me.id, "friend_accept");
    }
    return { relation: relation(ctx, me.id, other) };
  });

  /** Unfriends, cancels a request, or declines one. */
  app.delete<{ Params: { id: string } }>("/friends/:id", async (req) => {
    const me = participant(ctx, req);
    unlink(me.id, req.params.id);
    return { relation: relation(ctx, me.id, req.params.id) };
  });

  app.put<{ Params: { id: string } }>("/blocks/:id", async (req) => {
    const me = participant(ctx, req);
    const other = req.params.id;
    if (other === me.id || !db.prepare("SELECT 1 FROM users WHERE id = ?").get(other)) throw notFound("No such person");
    unlink(me.id, other);
    db.prepare("INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)").run(me.id, other, Date.now());
    return { relation: "blocked" };
  });

  app.delete<{ Params: { id: string } }>("/blocks/:id", async (req) => {
    const me = participant(ctx, req);
    db.prepare("DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?").run(me.id, req.params.id);
    return { relation: relation(ctx, me.id, req.params.id) };
  });

  function unlink(me: string, other: string) {
    db.prepare("DELETE FROM friendships WHERE user_a = ? AND user_b = ?").run(...pair(me, other));
    db.prepare("DELETE FROM notifications WHERE kind = 'friend_request' AND ((user_id = ? AND actor_id = ?) OR (user_id = ? AND actor_id = ?))")
      .run(me, other, other, me);
  }
}
