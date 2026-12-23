/**
 * Локальный стенд: tgfake (эмулятор Telegram) + воркер под wrangler dev с локальными D1 и KV.
 * `npm run stand` запускает его для ручной проверки, сквозные тесты используют startStand().
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv, promisify } from "node:util";
import { connectDemo, demoHistory } from "../self-host/demo.ts";

const run = promisify(execFile);
const ROOT = join(import.meta.dirname, "..");
const TGFAKE = join(ROOT, ".tools/tgfake");
const WRANGLER = join(ROOT, "node_modules/.bin/wrangler");
export const OPERATOR_CHAT = -100200;
const BOT_TOKEN = "7000000001:STAND";

export interface Stand {
  telegram: string;
  worker: string;
  adminKey: string;
  model: ChildProcess | null;
  /** последние строки вывода воркера, чтобы разбирать сбои */
  workerLog(): string;
  stop(): Promise<void>;
}

export interface StandOptions {
  /** правила скриптовой модели tgfake; без них берутся настройки модели из .dev.vars */
  modelRules?: { match: string; answer: string }[];
  telegramPort?: number;
  workerPort?: number;
  /** каталог с данными, который переживает перезапуск; без него данные временные */
  dataDir?: string;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

async function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer().once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

async function waitFor(url: string, child: ChildProcess, log: () => string): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`процесс завершился до запуска ${url}:\n${log()}`);
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`нет ответа от ${url}:\n${log()}`);
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  await exited;
}

export async function startStand(options: StandOptions = {}): Promise<Stand> {
  if (!existsSync(TGFAKE)) throw new Error("Нет .tools/tgfake. Установите: npm run tgfake:install");
  const dir = mkdtempSync(join(tmpdir(), "easyqueue-stand-"));
  const children: ChildProcess[] = [];
  const stop = async () => {
    await Promise.all(children.map(stopChild));
    rmSync(dir, { recursive: true, force: true });
  };

  try {
    const start = (file: string, args: string[]): [ChildProcess, () => string] => {
      const child = spawn(file, args, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
      children.push(child);
      let log = "";
      for (const stream of [child.stdout!, child.stderr!]) stream.on("data", (d) => (log = (log + d).slice(-8000)));
      return [child, () => log];
    };

    const telegramPort = options.telegramPort ?? (await freePort());
    const telegram = `http://127.0.0.1:${telegramPort}`;
    const [tg, tgLog] = start(TGFAKE, ["-addr", `127.0.0.1:${telegramPort}`, "-bot-name", "EasyQueue"]);

    const vars: Record<string, string> = { TELEGRAM_API_BASE: telegram };
    let model: ChildProcess | null = null;
    let llmKey: string | undefined;
    if (options.modelRules) {
      const rules = join(dir, "rules.json");
      writeFileSync(rules, JSON.stringify(options.modelRules));
      const port = await freePort();
      const [child, log] = start(TGFAKE, ["-addr", `127.0.0.1:${port}`, "-llm", "-llm-script", rules]);
      await waitFor(`http://127.0.0.1:${port}/v1/models`, child, log);
      model = child;
      Object.assign(vars, { LLM_BASE_URL: `http://127.0.0.1:${port}/v1`, LLM_EXTRA_BODY: "" });
      llmKey = "stand-model-key";
    } else {
      const file = join(ROOT, ".dev.vars");
      if (existsSync(file)) llmKey = parseEnv(readFileSync(file, "utf8")).LLM_API_KEY;
    }

    // Ключи хранятся рядом с данными стенда: иначе после перезапуска их не расшифровать.
    const dataDir = options.dataDir ?? join(dir, "data");
    mkdirSync(dataDir, { recursive: true });
    const keysFile = join(dataDir, "keys.json");
    const isNew = !existsSync(keysFile);
    if (isNew) {
      const key = () => randomBytes(24).toString("hex");
      writeFileSync(keysFile, JSON.stringify({ ENCRYPTION_KEY: key(), ADMIN_KEY: key() }), { mode: 0o600 });
    }
    const keys = JSON.parse(readFileSync(keysFile, "utf8")) as { ENCRYPTION_KEY: string; ADMIN_KEY: string };
    const envFile = join(dir, "vars.env");
    writeFileSync(envFile, Object.entries({ ...vars, ...keys }).map(([k, v]) => `${k}='${v}'`).join("\n"), { mode: 0o600 });

    const persist = ["--persist-to", join(dataDir, "state")];
    const d1 = ["--local", ...persist];
    await run(WRANGLER, ["d1", "migrations", "apply", "DB", ...d1], { cwd: ROOT, env: { ...process.env, CI: "1" } });
    if (isNew) {
      const seed = join(dir, "seed.sql");
      const history = options.dataDir ? demoHistory(Math.floor(Date.now() / 1000)).join(";\n") : "";
      writeFileSync(
        seed,
        `${readFileSync(join(ROOT, "seed/demo.sql"), "utf8")}
UPDATE businesses SET operator_chat_id = ${OPERATOR_CHAT} WHERE id = 'demo-salon';
${history}`,
      );
      await run(WRANGLER, ["d1", "execute", "DB", "--file", seed, "--yes", ...d1], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
    }

    const workerPort = options.workerPort ?? (await freePort());
    const worker = `http://127.0.0.1:${workerPort}`;
    const [w, workerLog] = start(WRANGLER, [
      "dev", "--ip", "127.0.0.1", "--port", String(workerPort), "--inspector-port", String(await freePort()),
      ...persist, "--env-file", envFile, "--show-interactive-dev-session=false",
    ]);
    await Promise.all([waitFor(`${worker}/health`, w, workerLog), waitFor(`${telegram}/sim/state`, tg, tgLog)]);

    // Бот и ключ модели подключаются через админку, как это сделал бы человек.
    await connectDemo(worker, keys.ADMIN_KEY, BOT_TOKEN, llmKey);
    return { telegram, worker, adminKey: keys.ADMIN_KEY, model, workerLog, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

if (import.meta.main) {
  const port = (name: string, fallback: number) => Number(process.env[name] || fallback);
  const telegramPort = port("TGFAKE_PORT", 18790);
  const workerPort = port("APP_PORT", 8787);
  for (const p of [telegramPort, workerPort]) {
    if (await isFree(p)) continue;
    console.error(`Порт ${p} занят. Скорее всего, стенд уже запущен в другой вкладке: остановите его там (Ctrl+C).
Или запустите второй на других портах: APP_PORT=8788 TGFAKE_PORT=18791 npm run stand`);
    process.exit(1);
  }
  const stand = await startStand({ telegramPort, workerPort, dataDir: join(ROOT, ".wrangler/stand") });
  console.log(`Чат с ботом:  ${stand.telegram}/
Админка:      ${stand.worker}/admin/
Ключ входа:   ${stand.adminKey}
Данные стенда лежат в .wrangler/stand и переживают перезапуск. Остановить: Ctrl+C.`);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void stand.stop().then(() => process.exit(0)));
  }
}
