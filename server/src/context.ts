import type { Config } from "./config.ts";
import type { Keys } from "./crypto.ts";
import type { Db } from "./db.ts";
import type { Media } from "./media.ts";

/** Everything a route or the worker needs. Built once in app.ts. */
export interface Context {
  config: Config;
  db: Db;
  keys: Keys;
  media: Media;
  /** Used for calls to AI providers. Replaced in tests. */
  fetch: typeof fetch;
}
