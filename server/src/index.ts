import { buildApp, createContext } from "./app.ts";
import { loadConfig } from "./config.ts";
import { startWorker } from "./decay/worker.ts";

const config = loadConfig();
const ctx = createContext(config);
const app = await buildApp(ctx, { level: config.production ? "info" : "debug" });

await app.listen({ host: config.host, port: config.port });
if (!config.webDir) app.log.warn("No built website found; serving the API only");
const stopWorker = startWorker(ctx, app.log);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    stopWorker();
    await app.close();
    ctx.db.close();
    process.exit(0);
  });
}
