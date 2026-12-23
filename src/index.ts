import type { BotFullInfo, Update } from "grammy/types";
import { Hono } from "hono";
import { adminApi } from "./admin/api.ts";
import { createBot } from "./bot/bot.ts";
import { type Business, findBusiness, purgeExpired, TenantRepo } from "./db/tenant-repo.ts";
import { Scheduling } from "./domain/scheduling.ts";
import type { Env } from "./env.ts";
import { logError } from "./log.ts";
import { Greetings } from "./nlu/greeting.ts";
import type { LanguageModel } from "./nlu/types.ts";
import { Messenger } from "./telegram/messenger.ts";
import { workerFetch } from "./http.ts";
import { readSecret } from "./secrets.ts";
import { BOT_INFO_CACHE_SECONDS, botCacheKey, businessCacheKey } from "./telegram/connection.ts";

const BUSINESS_CACHE_SECONDS = 60;

/** Подмена зависимостей в тестах. */
export interface Overrides {
  now?: number;
  model?: LanguageModel | null;
  telegramFetch?: typeof fetch;
  /** куда складывать отложенную работу; в Workers это waitUntil */
  defer?: (work: Promise<unknown>) => void;
}

async function sameSecret(a: string, b: string): Promise<boolean> {
  const digest = (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return crypto.subtle.timingSafeEqual(x, y);
}

async function cached<T>(kv: KVNamespace, key: string, ttl: number, load: () => Promise<T | null>): Promise<T | null> {
  const hit = await kv.get<T>(key, "json");
  if (hit) return hit;
  const value = await load();
  if (value) await kv.put(key, JSON.stringify(value), { expirationTtl: ttl });
  return value;
}

export function createApp(overrides: Overrides = {}): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();

  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/", (c) => c.redirect("/admin/"));
  app.route("/api", adminApi(overrides));

  app.post("/telegram/:businessId{[a-z0-9-]+}", async (c) => {
    const env = c.env;
    const businessId = c.req.param("businessId");

    // Предприятие определяется адресом и его собственным секретом, а не содержимым сообщения.
    const expected = await readSecret(env, businessId, "webhook_secret");
    const given = c.req.header("x-telegram-bot-api-secret-token") ?? "";
    if (!expected || !(await sameSecret(given, expected))) return c.text("Forbidden", 403);

    const now = overrides.now ?? Math.floor(Date.now() / 1000);
    try {
      const update = (await c.req.json()) as Update;
      // Настройки предприятия меняются редко, поэтому они в KV. Цены и расписание не кэшируются.
      const business = await cached<Business>(env.KV, businessCacheKey(businessId), BUSINESS_CACHE_SECONDS, () =>
        findBusiness(env.DB, businessId),
      );
      if (!business) return c.text("ok");
      const repo = new TenantRepo(env.DB, businessId);
      if (!(await repo.claimUpdate(update.update_id, now))) return c.text("ok");

      const token = (await readSecret(env, businessId, "bot_token"))!;
      const bot = createBot(
        token,
        { client: { apiRoot: env.TELEGRAM_API_BASE, fetch: overrides.telegramFetch ?? workerFetch } },
        (api) => ({
          env,
          business,
          repo,
          scheduling: new Scheduling(repo, business, now),
          telegram: new Messenger(api),
          model: overrides.model,
          greetings: new Greetings(env, businessId, now, overrides.model),
          defer: overrides.defer ?? ((work) => c.executionCtx.waitUntil(work)),
          now,
        }),
      );
      // Без кэша grammY вызывал бы getMe на каждое сообщение. Число до двоеточия в токене: id бота, не секрет.
      bot.botInfo = (await cached<BotFullInfo>(
        env.KV,
        botCacheKey(token),
        BOT_INFO_CACHE_SECONDS,
        () => bot.api.getMe(),
      ))!;
      await bot.handleUpdate(update);
    } catch (error) {
      await logError(env.DB, now, businessId, "webhook_failed", error);
    }
    // Всегда 200: иначе Telegram будет повторять обновление, а оно уже отмечено как обработанное.
    return c.text("ok");
  });

  return app;
}

const app = createApp();

export default {
  fetch: app.fetch,
  scheduled: (_controller, env) => purgeExpired(env.DB, Math.floor(Date.now() / 1000)),
} satisfies ExportedHandler<Env>;
