import type { DecayProfile } from "../../engine/index.ts";
import { nextDecayAt, parseProfile } from "../../engine/index.ts";
import type { Db } from "../db.ts";

/** The newest saved version is always the active one. */
export function activeProfile(db: Db): { version: number; config: DecayProfile } {
  const row = db.prepare("SELECT version, config FROM profiles ORDER BY version DESC LIMIT 1").get() as { version: number; config: string };
  return { version: row.version, config: parseProfile(JSON.parse(row.config)) };
}

export function saveProfile(db: Db, config: DecayProfile, note: string, userId: string): number {
  return db.transaction(() => {
    const before = activeProfile(db).config;
    const { lastInsertRowid } = db
      .prepare("INSERT INTO profiles (config, note, created_by, created_at) VALUES (?, ?, ?, ?)")
      .run(JSON.stringify(config), note, userId, Date.now());
    if (JSON.stringify(before.schedule) !== JSON.stringify(config.schedule)) reschedule(db, config);
    return Number(lastInsertRowid);
  })();
}

/** Applies a new schedule to posts already waiting, counting from each one's last step. */
function reschedule(db: Db, config: DecayProfile) {
  const posts = db.prepare("SELECT id, decay_step, COALESCE(decayed_at, created_at) AS since FROM posts").all() as
    { id: string; decay_step: number; since: number }[];
  const set = db.prepare("UPDATE posts SET next_decay_at = ?, decay_failures = 0 WHERE id = ?");
  for (const p of posts) set.run(nextDecayAt(config.schedule, p.decay_step, p.since), p.id);
}
