import Database from "better-sqlite3";
import { join } from "node:path";
import { DEFAULT_PROFILE } from "../engine/index.ts";

export type Db = Database.Database;

/**
 * Append only. Each entry runs once, in order; never edit one that has shipped.
 * Times are unix milliseconds.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    avatar_key TEXT,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
    decay_enabled INTEGER NOT NULL DEFAULT 1,
    consent_version INTEGER,
    consented_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  -- One row per pair; user_a < user_b keeps the pair unique in either direction.
  CREATE TABLE friendships (
    user_a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    requested_by TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','accepted')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_a, user_b),
    CHECK (user_a < user_b)
  );
  CREATE INDEX friendships_b ON friendships(user_b);

  CREATE TABLE blocks (
    blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id)
  );

  -- image_key, caption and location hold the memory as it is now. History is in versions.
  CREATE TABLE posts (
    id TEXT PRIMARY KEY,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    audience TEXT NOT NULL CHECK (audience IN ('friends','everyone')),
    image_key TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    filter TEXT NOT NULL DEFAULT 'none',
    created_at INTEGER NOT NULL,
    decay_step INTEGER NOT NULL DEFAULT 0,
    decayed_at INTEGER,
    next_decay_at INTEGER,
    decay_paused INTEGER NOT NULL DEFAULT 0,
    decay_failures INTEGER NOT NULL DEFAULT 0,
    decay_claimed_until INTEGER
  );
  CREATE INDEX posts_author ON posts(author_id, created_at);
  CREATE INDEX posts_created ON posts(created_at);
  CREATE INDEX posts_due ON posts(next_decay_at) WHERE decay_paused = 0;

  CREATE TABLE comments (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX comments_post ON comments(post_id, created_at);
  CREATE INDEX comments_author ON comments(author_id);

  CREATE TABLE likes (
    post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, user_id)
  );
  CREATE INDEX likes_user ON likes(user_id);

  CREATE TABLE notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('friend_request','friend_accept','like','comment')),
    post_id TEXT REFERENCES posts(id) ON DELETE CASCADE,
    comment_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    read_at INTEGER
  );
  CREATE INDEX notifications_user ON notifications(user_id, id);

  CREATE TABLE reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    post_id TEXT REFERENCES posts(id) ON DELETE CASCADE,
    comment_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );

  CREATE TABLE profiles (
    version INTEGER PRIMARY KEY AUTOINCREMENT,
    config TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE connections (
    name TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    base_url TEXT NOT NULL DEFAULT '',
    api_key_enc TEXT,
    api_key_hint TEXT,
    options TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL
  );

  -- One row per model call, successful or not.
  CREATE TABLE runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    comment_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
    step INTEGER NOT NULL,
    target TEXT NOT NULL CHECK (target IN ('image','caption','location','comment')),
    trigger TEXT NOT NULL CHECK (trigger IN ('schedule','manual')),
    status TEXT NOT NULL CHECK (status IN ('ok','refused','error')),
    error TEXT,
    operations TEXT NOT NULL,
    severity REAL NOT NULL,
    source TEXT NOT NULL,
    profile_version INTEGER NOT NULL,
    connection TEXT NOT NULL,
    kind TEXT NOT NULL,
    model TEXT NOT NULL,
    params TEXT NOT NULL,
    system TEXT NOT NULL,
    prompt TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX runs_post ON runs(post_id);
  CREATE INDEX runs_comment ON runs(comment_id);
  CREATE INDEX runs_created ON runs(created_at);

  -- Every state each thing has ever been in. The lowest id per thing is the original.
  -- run_id is null for originals and for admin restores.
  CREATE TABLE versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    comment_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
    target TEXT NOT NULL CHECK (target IN ('image','caption','location','comment')),
    step INTEGER NOT NULL,
    value TEXT NOT NULL,
    run_id INTEGER REFERENCES runs(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX versions_post ON versions(post_id, target, id);
  CREATE INDEX versions_comment ON versions(comment_id);
  CREATE INDEX versions_run ON versions(run_id);

  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
];

export function openDb(dataDir: string): Db {
  const db = new Database(dataDir === ":memory:" ? ":memory:" : join(dataDir, "flashbulb.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");

  const current = db.pragma("user_version", { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  if (!db.prepare("SELECT 1 FROM profiles LIMIT 1").get()) {
    db.prepare("INSERT INTO profiles (config, note, created_at) VALUES (?, ?, ?)")
      .run(JSON.stringify(DEFAULT_PROFILE), "Built-in starting point", Date.now());
  }
  return db;
}
