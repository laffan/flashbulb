import type { Artifact, Task } from "../../engine/index.ts";
import { nextDecayAt, planStep, ProviderError, runImageTask, runTextTask } from "../../engine/index.ts";
import type { Context } from "../context.ts";
import { connectionKind, engineHost } from "./connections.ts";
import { activeProfile } from "./profiles.ts";

const HOUR = 3_600_000;
const CLAIM_MS = 30 * 60_000;

interface PostRow {
  id: string;
  image_key: string;
  width: number;
  height: number;
  caption: string;
  location: string;
  created_at: number;
  decay_step: number;
}

interface Done {
  task: Task;
  runId: number;
  /** Media key or text; null when the provider refused and the thing stays as it was. */
  value: string | null;
}

export type StepResult =
  | { ok: true; step: number; changed: number; refused: number }
  | { ok: false; error: string };

/**
 * Takes one post through its next step.
 *
 * All or nothing: model calls happen first, then one transaction applies them. If a call
 * fails, nothing visible changes and the step is retried later. A refusal is not a failure;
 * it is logged and that one item is left alone, otherwise it would block the post for good.
 */
export async function decayPost(ctx: Context, postId: string, trigger: "schedule" | "manual"): Promise<StepResult> {
  const { db, media } = ctx;
  const now = Date.now();
  const claimed = db
    .prepare("UPDATE posts SET decay_claimed_until = ? WHERE id = ? AND (decay_claimed_until IS NULL OR decay_claimed_until < ?)")
    .run(now + CLAIM_MS, postId, now);
  if (claimed.changes === 0) return { ok: false, error: "This post is already being processed, or no longer exists" };

  const written: string[] = [];
  try {
    const post = db.prepare("SELECT * FROM posts WHERE id = ?").get(postId) as PostRow;
    const profile = activeProfile(db);
    const step = post.decay_step + 1;
    const tasks = planStep(profile.config, step, artifactOf(ctx, post, now, profile.config.schedule.firstStepHours));
    const host = engineHost(ctx);

    const done: Done[] = [];
    for (const task of tasks) {
      const started = Date.now();
      const log = (status: string, error: string | null) =>
        logRun(ctx, post.id, step, trigger, profile.version, task, connectionKind(ctx, task.connection), status, error, Date.now() - started);
      try {
        let value: string;
        if (task.target === "image") {
          const key = task.source === "original" ? originalOf(ctx, post.id, "image") : post.image_key;
          const result = await runImageTask(task, await media.load(key, post), host);
          value = (await media.save(result.bytes, post)).key;
          written.push(value);
        } else {
          value = await runTextTask(task, host);
          if (task.commentId && !commentExists(ctx, task.commentId)) continue;
        }
        done.push({ task, runId: log("ok", null), value });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        const refused = e instanceof ProviderError && e.refused;
        // The post or comment may have been deleted while the model was working.
        if (!db.prepare("SELECT 1 FROM posts WHERE id = ?").get(postId)) throw e;
        if (task.commentId && !commentExists(ctx, task.commentId)) continue;
        const runId = log(refused ? "refused" : "error", message);
        if (!refused) throw e;
        done.push({ task, runId, value: null });
      }
    }

    const changed = apply(ctx, post, step, done, nextDecayAt(profile.config.schedule, step, Date.now()));
    return { ok: true, step, changed, refused: done.filter((d) => d.value === null).length };
  } catch (e) {
    await media.remove(written);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    db.prepare("UPDATE posts SET decay_claimed_until = NULL WHERE id = ?").run(postId);
  }
}

function commentExists(ctx: Context, id: string): boolean {
  return ctx.db.prepare("SELECT 1 FROM comments WHERE id = ?").get(id) !== undefined;
}

function apply(ctx: Context, post: PostRow, step: number, done: Done[], next: number | null): number {
  const { db } = ctx;
  const now = Date.now();
  const addVersion = db.prepare(
    "INSERT INTO versions (post_id, comment_id, target, step, value, run_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  return db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM posts WHERE id = ?").get(post.id)) throw new Error("Post was deleted during the step");
    let changed = 0;
    for (const { task, runId, value } of done) {
      if (value === null) continue;
      if (task.target === "comment") {
        const { changes } = db.prepare("UPDATE comments SET body = ? WHERE id = ?").run(value, task.commentId);
        if (changes === 0) continue; // deleted by its author in the meantime
      } else {
        const column = task.target === "image" ? "image_key" : task.target;
        db.prepare(`UPDATE posts SET ${column} = ? WHERE id = ?`).run(value, post.id);
      }
      addVersion.run(post.id, task.commentId, task.target, step, value, runId, now);
      changed++;
    }
    db.prepare("UPDATE posts SET decay_step = ?, decayed_at = ?, next_decay_at = ?, decay_failures = 0 WHERE id = ?")
      .run(step, now, next, post.id);
    return changed;
  })();
}

function artifactOf(ctx: Context, post: PostRow, now: number, minCommentAgeHours: number): Artifact {
  const comments = ctx.db
    .prepare(
      `SELECT c.id, c.body AS current,
              (SELECT value FROM versions v WHERE v.comment_id = c.id ORDER BY v.id LIMIT 1) AS original
       FROM comments c JOIN users u ON u.id = c.author_id
       WHERE c.post_id = ? AND c.created_at <= ? AND u.decay_enabled = 1`,
    )
    // A comment needs time to be forgotten too: it waits as long as a new photo would.
    .all(post.id, now - minCommentAgeHours * HOUR) as Artifact["comments"];
  return {
    ageHours: (now - post.created_at) / HOUR,
    caption: { original: originalOf(ctx, post.id, "caption"), current: post.caption },
    location: { original: originalOf(ctx, post.id, "location"), current: post.location },
    comments,
  };
}

export function originalOf(ctx: Context, postId: string, target: "image" | "caption" | "location"): string {
  const row = ctx.db.prepare("SELECT value FROM versions WHERE post_id = ? AND target = ? ORDER BY id LIMIT 1").get(postId, target) as
    { value: string } | undefined;
  return row?.value ?? "";
}

function logRun(
  ctx: Context, postId: string, step: number, trigger: string, profileVersion: number,
  task: Task, kind: string, status: string, error: string | null, duration: number,
): number {
  const { lastInsertRowid } = ctx.db
    .prepare(
      `INSERT INTO runs (post_id, comment_id, step, target, trigger, status, error, operations, severity, source,
                         profile_version, connection, kind, model, params, system, prompt, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      postId, task.commentId, step, task.target, trigger, status, error, JSON.stringify(task.operations), task.severity, task.source,
      profileVersion, task.connection, kind, task.model, JSON.stringify(task.params), task.system, task.prompt, duration, Date.now(),
    );
  return Number(lastInsertRowid);
}

/** Puts everything on a post back to how it was first shared and starts its clock again. */
export function restorePost(ctx: Context, postId: string): void {
  const { db } = ctx;
  const now = Date.now();
  const schedule = activeProfile(db).config.schedule;
  const addVersion = db.prepare("INSERT INTO versions (post_id, comment_id, target, step, value, created_at) VALUES (?, ?, ?, 0, ?, ?)");
  db.transaction(() => {
    const image = originalOf(ctx, postId, "image");
    const caption = originalOf(ctx, postId, "caption");
    const location = originalOf(ctx, postId, "location");
    db.prepare(
      `UPDATE posts SET image_key = ?, caption = ?, location = ?, decay_step = 0, decayed_at = ?, next_decay_at = ?, decay_failures = 0
       WHERE id = ?`,
    ).run(image, caption, location, now, nextDecayAt(schedule, 0, now), postId);
    addVersion.run(postId, null, "image", image, now);
    addVersion.run(postId, null, "caption", caption, now);
    addVersion.run(postId, null, "location", location, now);
    const comments = db
      .prepare("SELECT id, (SELECT value FROM versions v WHERE v.comment_id = c.id ORDER BY v.id LIMIT 1) AS original FROM comments c WHERE post_id = ?")
      .all(postId) as { id: string; original: string }[];
    for (const c of comments) {
      db.prepare("UPDATE comments SET body = ? WHERE id = ?").run(c.original, c.id);
      addVersion.run(postId, c.id, "comment", c.original, now);
    }
  })();
}
