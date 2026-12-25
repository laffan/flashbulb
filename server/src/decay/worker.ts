import type { FastifyBaseLogger } from "fastify";
import type { Context } from "../context.ts";
import { getSettings } from "../settings.ts";
import { decayPost } from "./step.ts";

const TICK_MS = 60_000;
const BATCH = 10;
export const MAX_FAILURES = 5;

/** Backs off 15 min, 30 min, 1 h, 2 h; after MAX_FAILURES the post waits for an admin. */
const retryDelay = (failures: number) => 15 * 60_000 * 2 ** (failures - 1);

/** Works through posts whose next step is due. Safe to run in more than one process: posts are claimed. */
export async function runDuePosts(ctx: Context, log?: FastifyBaseLogger): Promise<number> {
  const { db } = ctx;
  let handled = 0;
  for (; handled < BATCH; handled++) {
    const settings = getSettings(db);
    if (!settings.decayEnabled) break;
    if (realCallsToday(ctx) >= settings.dailyCallLimit) {
      log?.warn({ limit: settings.dailyCallLimit }, "daily model call limit reached; waiting");
      break;
    }
    const now = Date.now();
    const due = db
      .prepare(
        `SELECT p.id, p.decay_failures FROM posts p JOIN users u ON u.id = p.author_id
         WHERE p.next_decay_at <= ? AND p.decay_paused = 0 AND p.decay_failures < ?
           AND u.decay_enabled = 1 AND u.status = 'active'
           AND (p.decay_claimed_until IS NULL OR p.decay_claimed_until < ?)
         ORDER BY p.next_decay_at LIMIT 1`,
      )
      .get(now, MAX_FAILURES, now) as { id: string; decay_failures: number } | undefined;
    if (!due) break;

    const result = await decayPost(ctx, due.id, "schedule");
    if (result.ok) {
      log?.info({ post: due.id, step: result.step, changed: result.changed }, "post degraded");
    } else {
      const failures = due.decay_failures + 1;
      db.prepare("UPDATE posts SET decay_failures = ?, next_decay_at = ? WHERE id = ?").run(failures, now + retryDelay(failures), due.id);
      log?.error({ post: due.id, failures, error: result.error }, "degradation step failed");
    }
  }
  return handled;
}

export function realCallsToday(ctx: Context): number {
  const row = ctx.db
    .prepare("SELECT COUNT(*) AS n FROM runs WHERE created_at > ? AND kind NOT IN ('simulator', 'missing')")
    .get(Date.now() - 86_400_000) as { n: number };
  return row.n;
}

export function startWorker(ctx: Context, log: FastifyBaseLogger): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await runDuePosts(ctx, log);
    } catch (e) {
      log.error(e, "worker tick failed");
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, TICK_MS);
  void tick();
  return () => clearInterval(timer);
}
