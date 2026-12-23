/**
 * Запуск на своём сервере: Miniflare исполняет ту же сборку воркера, D1 и KV лежат в DATA_DIR.
 * Наружу смотрит этот сервер, а не Miniflare: у эмулятора есть служебные адреса без защиты.
 */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, request, type ServerResponse } from "node:http";
import { join } from "node:path";
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from "miniflare";
import { connectDemo, demoHistory } from "./demo.ts";

interface App {
  compatibilityDate: string;
  compatibilityFlags: string[];
  vars: Record<string, string>;
  cron: string;
  migrations: { name: string; queries: string[] }[];
  seed: string[];
}

const DAY = 86_400_000;
const MAX_BODY = 1024 * 1024;
const dist = join(import.meta.dirname, "..");
const app = JSON.parse(readFileSync(join(import.meta.dirname, "app.json"), "utf8")) as App;
const env = process.env;
const port = Number(env.PORT || 8787);
const log = (message: string) => console.log(`[easyqueue] ${message}`);

function requireSecret(name: string, min: number): string {
  const value = env[name] ?? "";
  if (value.length < min) {
    console.error(`[easyqueue] Задайте ${name}, не короче ${min} символов. Например: openssl rand -hex 32`);
    process.exit(1);
  }
  return value;
}
const encryptionKey = requireSecret("ENCRYPTION_KEY", 32);
const adminKey = requireSecret("ADMIN_KEY", 24);

const mf = new Miniflare(
  convertV4MiniflareOptions({
    host: "127.0.0.1",
    port: 0,
    log: new Log(LogLevel.WARN),
    telemetry: { enabled: false },
    // Иначе Miniflare при старте запрашивает данные о местоположении у Cloudflare.
    cf: false,
    resourcePersistencePath: env.DATA_DIR || "/data",
    name: "easyqueue",
    modules: [{ type: "ESModule", path: "index.js", contents: readFileSync(join(dist, "worker/index.js"), "utf8") }],
    compatibilityDate: app.compatibilityDate,
    compatibilityFlags: app.compatibilityFlags,
    // Имена постоянные: от них зависит, какие файлы базы откроются после обновления.
    d1Databases: { DB: "easyqueue" },
    kvNamespaces: { KV: "easyqueue" },
    assets: { directory: join(dist, "client"), routerConfig: { has_user_worker: true } },
    bindings: {
      ...app.vars,
      // Пустое значение считаем незаданным: Compose и Coolify передают такие переменные пустыми.
      ...Object.fromEntries(Object.keys(app.vars).flatMap((k) => (env[k] ? [[k, env[k]]] : []))),
      ENCRYPTION_KEY: encryptionKey,
      ADMIN_KEY: adminKey,
    },
  }),
);

/** Ведёт ту же таблицу, что и `wrangler d1 migrations apply`. Каждая миграция применяется целиком или никак. */
async function migrate(): Promise<void> {
  const db = await mf.getD1Database("DB");
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE,
       applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)`,
    )
    .run();
  const { results } = await db.prepare("SELECT name FROM d1_migrations").all<{ name: string }>();
  const applied = new Set(results.map((r) => r.name));
  for (const { name, queries } of app.migrations) {
    if (applied.has(name)) continue;
    await db.batch([...queries.map((q) => db.prepare(q)), db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").bind(name)]);
    log(`миграция применена: ${name}`);
  }
}

/** Демо-данные попадают только в пустую базу. */
async function seedDemo(): Promise<void> {
  const db = await mf.getD1Database("DB");
  const existing = await db.prepare("SELECT COUNT(*) AS n FROM businesses").first<{ n: number }>();
  if (existing!.n > 0) return log("в базе уже есть организации, демо-данные не добавлены");
  await db.batch([...app.seed, ...demoHistory(Math.floor(Date.now() / 1000))].map((q) => db.prepare(q)));
  log("добавлены демо-данные");
}

function isInternal(url: string): boolean {
  try {
    return /(^|\/)cdn-cgi(\/|$)/i.test(decodeURIComponent(new URL(url, "http://x").pathname));
  } catch {
    return true;
  }
}

function proxy(target: URL, req: IncomingMessage, res: ServerResponse): void {
  if (isInternal(req.url ?? "/")) return void res.writeHead(404).end("Not found");
  if (Number(req.headers["content-length"] ?? 0) > MAX_BODY) return void res.writeHead(413, { connection: "close" }).end();
  // Заголовками mf-* управляется сам Miniflare, клиенту они недоступны.
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith("mf-")));
  const upstream = request(
    { host: target.hostname, port: target.port, path: req.url, method: req.method, headers },
    (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    },
  );
  upstream.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end("Bad gateway")));
  res.on("close", () => upstream.destroy());
  let size = 0;
  req.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_BODY) req.destroy();
  });
  req.pipe(upstream);
}

const target = await mf.ready;
await migrate();
if (env.SEED_DEMO === "true") await seedDemo();

const server = createServer((req, res) => proxy(target, req, res));
await new Promise<void>((resolve) => server.listen(port, "0.0.0.0", resolve));
log(`работает на порту ${port}, админка: ${env.PUBLIC_URL || `http://localhost:${port}`}/admin/`);

// Cloudflare запускает очистку по расписанию из wrangler.jsonc, здесь её запускаем сами: при старте и раз в сутки.
const cleanup = async () => {
  try {
    await (await mf.getWorker()).scheduled({ cron: app.cron });
  } catch (error) {
    console.error("[easyqueue] очистка не выполнена:", (error as Error).message);
  }
};
void cleanup();
const timer = setInterval(cleanup, DAY);

if (env.DEMO_BOT_TOKEN) {
  // Эмулятор мог ещё не запуститься.
  for (let attempt = 1; ; attempt++) {
    try {
      await connectDemo(`http://127.0.0.1:${port}`, adminKey, env.DEMO_BOT_TOKEN, env.LLM_API_KEY || undefined);
      log("бот эмулятора подключён");
      break;
    } catch (error) {
      if (attempt === 10) {
        console.error("[easyqueue] бот эмулятора не подключён:", (error as Error).message);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(timer);
    server.close();
    server.closeIdleConnections();
    await mf.dispose();
    process.exit(0);
  });
}
