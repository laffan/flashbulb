import { join } from "node:path";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import type { Config } from "./config.ts";
import type { Context } from "./context.ts";
import { Keys } from "./crypto.ts";
import { openDb } from "./db.ts";
import { HttpError } from "./http.ts";
import { DiskStorage, Media } from "./media.ts";
import { accountRoutes } from "./routes/account.ts";
import { adminRoutes } from "./routes/admin.ts";
import { peopleRoutes } from "./routes/people.ts";
import { postRoutes } from "./routes/posts.ts";

export function createContext(config: Config, overrides: Partial<Context> = {}): Context {
  const keys = new Keys(config.secret);
  return {
    config,
    keys,
    db: openDb(config.dataDir),
    media: new Media(new DiskStorage(join(config.dataDir, "media")), keys),
    fetch: globalThis.fetch,
    ...overrides,
  };
}

/** Leaves out client addresses and query strings (photo links carry signatures), so the log identifies nobody. */
const serializers = { req: (req: { method: string; url: string }) => ({ method: req.method, path: req.url.split("?")[0] }) };

const PAGE_POLICY = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

export async function buildApp(ctx: Context, logLevel?: "info" | "debug") {
  const { config } = ctx;
  // Trust X-Forwarded-For only from this machine, where Apache runs; rate limits key on the client address.
  const app = Fastify({ logger: logLevel ? { level: logLevel, serializers } : false, trustProxy: "loopback", bodyLimit: 1024 * 1024 });

  await app.register(cookie);
  // Cross-origin callers (the app) use bearer tokens; cookies are never accepted cross-origin.
  await app.register(cors, {
    origin: config.corsOrigins,
    credentials: false,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["authorization", "content-type", "x-flashbulb-client"],
    maxAge: 86400,
  });
  await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 10 } });
  await app.register(rateLimit, { max: 600, timeWindow: "1 minute" });

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, req, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500 && !(error instanceof HttpError)) {
      req.log.error(error);
      return reply.code(500).send({ error: "Something went wrong on the server", code: "internal" });
    }
    return reply.code(status).send({ error: error.message, code: error.code ?? "error" });
  });

  await app.register(async (api) => {
    api.get("/health", async () => ({ ok: true }));
    accountRoutes(api, ctx);
    peopleRoutes(api, ctx);
    postRoutes(api, ctx);
    await api.register(async (scope) => adminRoutes(scope, ctx), { prefix: "/admin" });
  }, { prefix: "/api" });

  app.get<{ Params: { name: string }; Querystring: { e?: string; s?: string } }>("/media/:name", async (req, reply) => {
    const stream = ctx.media.open(req.params.name, req.query.e ?? "", req.query.s ?? "");
    if (!stream) return reply.code(403).send({ error: "This link has expired", code: "expired" });
    // A file that has been deleted surfaces as a stream error before any bytes are sent.
    stream.once("error", () => {
      if (!reply.sent && !reply.raw.headersSent) reply.code(404).send({ error: "Not found", code: "not_found" });
    });
    return reply.header("cache-control", "private, max-age=86400, immutable").header("x-content-type-options", "nosniff").type("image/jpeg").send(stream);
  });

  if (config.webDir) {
    await app.register(fastifyStatic, {
      root: config.webDir,
      cacheControl: false,
      // Built assets have a content hash in their name; everything else must be rechecked after a deploy.
      setHeaders: (reply, path) => {
        reply.header("cache-control", path.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
        reply.header("x-content-type-options", "nosniff").header("referrer-policy", "same-origin");
        if (path.endsWith(".html")) reply.header("content-security-policy", PAGE_POLICY);
      },
    });
  }
  // Client-side routes all load the same page.
  app.setNotFoundHandler((req, reply) => {
    if (config.webDir && req.method === "GET" && !/^\/(api|media|assets)\//.test(req.url)) {
      return reply.header("cache-control", "no-cache").sendFile("index.html");
    }
    return reply.code(404).send({ error: "Not found", code: "not_found" });
  });
  return app;
}
