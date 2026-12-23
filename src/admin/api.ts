import { type Context, Hono } from "hono";
import { z } from "zod";
import { dateTime, serviceName } from "../bot/i18n.ts";
import { messages } from "../bot/texts.ts";
import { addDays, toEpoch, toLocal } from "../domain/time.ts";
import { publicOrigin } from "../http.ts";
import { logError } from "../log.ts";
import type { Env } from "../env.ts";
import { Greetings } from "../nlu/greeting.ts";
import type { LanguageModel } from "../nlu/types.ts";
import { downKey, effectiveModel, loadModelSettings, saveModelSettings } from "../nlu/settings.ts";
import { canStoreSecrets, deleteSecret, PLATFORM, readSecret, secretHint, secretStatement } from "../secrets.ts";
import { html, lines } from "../telegram/html.ts";
import { Messenger } from "../telegram/messenger.ts";
import { businessCacheKey, ConnectionError, connectBot, disconnectBot, publishProfile, telegramApi, webhookStatus } from "../telegram/connection.ts";
import {
  type AdminEnv, login, logout, type Principal, randomToken, requireBusiness, requireOwnClient, requirePlatform,
  requireSession, sha256,
} from "./auth.ts";
import { modelCatalog, testModel } from "./models.ts";
import { AdminRepo } from "./repo.ts";
import {
  ApiKeyInput, BotInput, BusinessInput, ConfigInput, dateString, KeyInput, ModelInput, ModelTestInput, NewBusinessInput, OwnModelInput, ServiceInput, StaffInput, TimeOffInput,
} from "./schemas.ts";

interface AdminOverrides {
  now?: number;
  telegramFetch?: typeof fetch;
  model?: LanguageModel | null;
  defer?: (work: Promise<unknown>) => void;
}

const GREETINGS_PER_DAY = 20;

class BadInput extends Error {
  readonly fields: Record<string, string>;
  constructor(error: z.ZodError) {
    super("Проверьте выделенные поля");
    this.fields = Object.fromEntries(error.issues.map((i) => [i.path.join("."), i.message]));
  }
}

async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new BadInput(parsed.error);
  return parsed.data;
}

const OPERATOR_CODE_SECONDS = 3600;

/** Сохраняет API-ключ и снимает отметку о сбое, оставшуюся от прежнего. */
async function saveApiKey(c: Context<AdminEnv>, scope: string): Promise<Response> {
  const { key } = await body(c, ApiKeyInput);
  await (await secretStatement(c.env, scope, "llm_api_key", key, c.get("now"))).run();
  await c.env.KV.delete(downKey(scope));
  return c.json({ ok: true });
}

async function runModelTest(c: Context<AdminEnv>, env: Env, apiKey: string | null): Promise<Response> {
  const { model } = await body(c, ModelTestInput);
  if (!apiKey) return c.json({ error: "Сначала сохраните API-ключ" }, 409);
  return c.json(await testModel(env, apiKey, { ...(await loadModelSettings(env)), model, timeoutMs: 20_000 }));
}

const numericId = (c: Context, name: string) => Number(c.req.param(name)) || 0;

export function adminApi(overrides: AdminOverrides): Hono<AdminEnv> {
  const api = new Hono<AdminEnv>();

  api.onError(async (error, c) => {
    if (error instanceof BadInput) return c.json({ error: error.message, fields: error.fields }, 400);
    if (error instanceof ConnectionError) return c.json({ error: error.message }, 409);
    await logError(c.env.DB, c.get("now"), null, "admin_failed", error);
    if (!canStoreSecrets(c.env)) return c.json({ error: "Не задан секрет воркера ENCRYPTION_KEY, без него нельзя хранить ключи и токены." }, 500);
    return c.json({ error: "Внутренняя ошибка. Попробуйте ещё раз." }, 500);
  });
  api.use(async (c, next) => {
    c.set("now", overrides.now ?? Math.floor(Date.now() / 1000));
    await next();
    c.header("cache-control", "no-store");
  });
  api.use(requireOwnClient);

  api.post("/session", async (c) => {
    const { key } = await body(c, z.object({ key: z.string().max(200) }));
    const principal = await login(c, key);
    return principal ? c.json(await me(c, principal)) : c.json({ error: "Ключ не подходит или отозван" }, 401);
  });
  api.delete("/session", async (c) => {
    await logout(c);
    return c.json({ ok: true });
  });

  api.use(requireSession);
  api.get("/session", async (c) => c.json(await me(c, c.get("principal"))));

  api.get("/models", async (c) => {
    try {
      return c.json(await modelCatalog(c.env, await readSecret(c.env, PLATFORM, "llm_api_key")));
    } catch (error) {
      await logError(c.env.DB, c.get("now"), null, "model_catalog_failed", error);
      return c.json({ error: "Не удалось получить список моделей. Название можно ввести вручную." }, 502);
    }
  });

  api.use("/b/:business/*", requireBusiness);
  api.route("/b/:business", businessApi(overrides));

  api.use("/platform/*", requirePlatform);
  api.route("/platform", platformApi());
  api.notFound((c) => c.json({ error: "Не найдено" }, 404));
  return api;
}

async function me(c: Context<AdminEnv>, principal: Principal) {
  const { results } = await c.env.DB.prepare(
    "SELECT id, name, timezone, active FROM businesses WHERE ?1 IS NULL OR id = ?1 ORDER BY name",
  )
    .bind(principal.businessId)
    .all<{ id: string; name: string; timezone: string; active: number }>();
  return {
    label: principal.label,
    platform: principal.businessId === null,
    businesses: results.map((b) => ({ ...b, active: Boolean(b.active) })),
  };
}

function businessApi(overrides: AdminOverrides): Hono<AdminEnv> {
  const api = new Hono<AdminEnv>();
  const idOf = (c: Context<AdminEnv>) => c.req.param("business")!;
  const repoOf = (c: Context<AdminEnv>) => new AdminRepo(c.env.DB, idOf(c));
  const greetingsOf = (c: Context<AdminEnv>) => new Greetings(c.env, idOf(c), c.get("now"), overrides.model);
  const defer = (c: Context<AdminEnv>, work: Promise<unknown>) => (overrides.defer ? overrides.defer(work) : c.executionCtx.waitUntil(work));
  const missing = (c: Context, error: string) => c.json({ error }, 404);

  api.get("/overview", async (c) => {
    const { days } = z.object({ days: z.enum(["7", "30", "90"]).transform(Number) }).parse({ days: c.req.query("days") ?? "30" });
    const repo = repoOf(c);
    const now = c.get("now");
    const { timezone } = await repo.business();
    const today = toLocal(now, timezone).date;
    const firstDay = addDays(today, 1 - days);
    const from = toEpoch(firstDay, 0, timezone);
    const to = toEpoch(addDays(today, 1), 0, timezone);
    const previousFrom = toEpoch(addDays(firstDay, -days), 0, timezone);
    const offset = Date.parse(`${firstDay}T00:00:00Z`) / 1000 - from;

    const [stats, totals, previous, revenue, upcoming, assistant, errors] = await Promise.all([
      repo.bookingStats(from, to, offset),
      repo.createdTotals(from, to),
      repo.createdTotals(previousFrom, from),
      repo.revenue(from, now),
      repo.upcomingTotal(now),
      repo.assistantStats(firstDay, today),
      repo.errors(from),
    ]);
    const metric = (day: string, name: string) =>
      assistant.stats.find((s) => s.day === day && s.metric === name)?.value ?? 0;
    const total = (name: string) => assistant.stats.reduce((n, s) => n + (s.metric === name ? s.value : 0), 0);
    const intents = [...new Set(assistant.stats.map((s) => s.metric).filter((m) => m.startsWith("intent:")))]
      .map((m) => ({ intent: m.slice(7), n: total(m) }))
      .sort((a, b) => b.n - a.n);
    const byDay = (day: string, status: string) => stats.created.find((r) => r.day === day && r.status === status)?.n ?? 0;

    return c.json({
      totals: { ...totals, previous, revenue, upcoming },
      days: Array.from({ length: days }, (_, i) => {
        const day = addDays(firstDay, i);
        return {
          day,
          confirmed: byDay(day, "confirmed"),
          cancelled: byDay(day, "cancelled"),
          model: metric(day, "msg_model"),
          fallback: metric(day, "msg_fallback"),
        };
      }),
      services: stats.services,
      staff: stats.staff,
      assistant: {
        model: total("msg_model"),
        fallback: total("msg_fallback"),
        operator: total("operator"),
        intents,
        // Расходы на модель несёт платформа, организации их не показываем.
        own_cost_micro: assistant.usage.own_cost_micro,
        ...(c.get("principal").businessId === null && {
          tokens: assistant.usage.tokens,
          cost_micro: assistant.usage.cost_micro,
        }),
      },
      errors,
    });
  });

  api.get("/bookings", async (c) => {
    const range = z.object({ from: dateString, to: dateString }).safeParse(c.req.query());
    if (!range.success) throw new BadInput(range.error);
    const repo = repoOf(c);
    const { timezone } = await repo.business();
    return c.json(
      await repo.bookings(toEpoch(range.data.from, 0, timezone), toEpoch(addDays(range.data.to, 1), 0, timezone)),
    );
  });

  api.post("/bookings/:id/cancel", async (c) => {
    const repo = repoOf(c);
    const id = numericId(c, "id");
    if (!(await repo.cancelBooking(id, c.get("now")))) {
      return c.json({ error: "Запись не найдена, уже отменена или прошла" }, 409);
    }
    return c.json({ notified: await notifyCancelled(c, repo, id, overrides) });
  });

  api.get("/services", async (c) => c.json(await repoOf(c).services(c.get("now"))));
  api.post("/services", async (c) => {
    await repoOf(c).saveService(null, await body(c, ServiceInput));
    return c.json({ ok: true }, 201);
  });
  api.put("/services/:id", async (c) =>
    (await repoOf(c).saveService(numericId(c, "id"), await body(c, ServiceInput))) ? c.json({ ok: true }) : missing(c, "Услуга не найдена"),
  );

  api.get("/staff", async (c) => c.json(await repoOf(c).staff(c.get("now"))));
  api.post("/staff", async (c) => {
    await repoOf(c).saveStaff(null, await body(c, StaffInput));
    return c.json({ ok: true }, 201);
  });
  api.put("/staff/:id", async (c) =>
    (await repoOf(c).saveStaff(numericId(c, "id"), await body(c, StaffInput))) ? c.json({ ok: true }) : missing(c, "Сотрудник не найден"),
  );
  api.post("/staff/:id/time-off", async (c) => {
    const input = await body(c, TimeOffInput);
    const repo = repoOf(c);
    const { timezone } = await repo.business();
    const affected = await repo.addTimeOff(
      numericId(c, "id"),
      toEpoch(input.from, input.from_min, timezone),
      toEpoch(input.to, input.to_min, timezone),
    );
    return affected === null ? missing(c, "Сотрудник не найден") : c.json({ affected }, 201);
  });
  api.delete("/time-off/:id", async (c) =>
    (await repoOf(c).deleteTimeOff(numericId(c, "id"))) ? c.json({ ok: true }) : missing(c, "Отсутствие не найдено"),
  );

  api.get("/settings", async (c) =>
    c.json(await repoOf(c).business()),
  );
  api.get("/config", async (c) => c.json((await repoOf(c).business()).config));
  api.put("/config", async (c) => {
    await repoOf(c).saveConfig(await body(c, ConfigInput));
    await c.env.KV.delete(businessCacheKey(idOf(c)));
    return c.json({ ok: true });
  });
  api.put("/settings", async (c) => {
    const input = await body(c, BusinessInput);
    const repo = repoOf(c);
    // Отключить или включить организацию может только платформа.
    const active = c.get("principal").businessId === null ? input.active : (await repo.business()).active;
    await repo.saveBusiness({ ...input, active });
    await c.env.KV.delete(businessCacheKey(idOf(c)));
    return c.json({ ok: true });
  });

  // --- Подключения: бот, группа операторов, свой API-ключ ---

  api.get("/connections", async (c) => {
    const id = idOf(c);
    const [business, webhook, token, ownKey, shared] = await Promise.all([
      repoOf(c).business(),
      webhookStatus(c.env, id, publicOrigin(c), overrides.telegramFetch),
      secretHint(c.env, id, "bot_token"),
      secretHint(c.env, id, "llm_api_key"),
      loadModelSettings(c.env),
    ]);
    return c.json({
      bot: token && { username: business.bot_username, token_hint: token, webhook },
      operators: business.operator_chat_id !== null,
      api_key_hint: ownKey,
      own_model: business.llm_model,
      shared_model: shared.model,
      // Хватает ли ключей, чтобы бот понимал свободный текст.
      model_ready: shared.enabled && Boolean(ownKey ?? (await secretHint(c.env, PLATFORM, "llm_api_key"))),
      service: new URL(c.env.LLM_BASE_URL).host,
    });
  });
  api.put("/bot", async (c) => {
    const { token } = await body(c, BotInput);
    // После ответа параметры маршрута уже недоступны, поэтому id берём сразу.
    const id = idOf(c);
    const username = await connectBot(c.env, id, token, publicOrigin(c), randomToken(), c.get("now"), overrides.telegramFetch);
    // Приветствие и описание бота готовятся после ответа, чтобы не задерживать подключение.
    const prepare = async () => {
      const greetings = greetingsOf(c);
      const { texts, stale } = await greetings.current();
      await publishProfile(c.env, id, stale ? ((await greetings.write()) ?? texts) : texts, overrides.telegramFetch);
    };
    defer(c, prepare());
    return c.json({ username });
  });
  api.get("/greeting", async (c) => c.json(await greetingsOf(c).current()));
  api.post("/greeting", async (c) => {
    if (!(await repoOf(c).claimGreeting(new Date(c.get("now") * 1000).toISOString().slice(0, 10), GREETINGS_PER_DAY))) {
      return c.json({ error: "На сегодня хватит: приветствие можно переписать до 20 раз в сутки." }, 429);
    }
    const texts = await greetingsOf(c).write(true);
    if (!texts) return c.json({ error: "Не получилось написать приветствие. Проверьте ключ и модель." }, 409);
    defer(c, publishProfile(c.env, idOf(c), texts, overrides.telegramFetch));
    return c.json({ texts, stale: false });
  });
  api.delete("/bot", async (c) => {
    await disconnectBot(c.env, idOf(c), overrides.telegramFetch);
    return c.json({ ok: true });
  });
  api.post("/operators/code", async (c) => {
    // 32 случайных бита на час: код вводят в Telegram, а бот отвечает на каждую попытку отдельно.
    const code = crypto.randomUUID().slice(0, 8);
    await repoOf(c).setOperatorCode(code, c.get("now") + OPERATOR_CODE_SECONDS);
    return c.json({ code }, 201);
  });
  api.delete("/operators", async (c) => {
    await repoOf(c).removeOperators();
    await c.env.KV.delete(businessCacheKey(idOf(c)));
    return c.json({ ok: true });
  });
  api.put("/api-key", (c) => saveApiKey(c, idOf(c)));
  api.delete("/api-key", async (c) => {
    await deleteSecret(c.env, idOf(c), "llm_api_key");
    return c.json({ ok: true });
  });
  api.put("/model", async (c) => {
    await repoOf(c).setModel((await body(c, OwnModelInput)).model);
    await c.env.KV.delete(downKey(idOf(c)));
    return c.json({ ok: true });
  });
  // Проверка идёт только на своём ключе: общий ключ оплачивает платформа.
  api.post("/model/test", async (c) => {
    const { apiKey, ownKey } = await effectiveModel(c.env, idOf(c));
    return runModelTest(c, c.env, ownKey ? apiKey : null);
  });

  return api;
}

/** Сообщает клиенту в Telegram, что запись отменила организация. false: доставить не удалось. */
async function notifyCancelled(c: Context<AdminEnv>, repo: AdminRepo, id: number, overrides: AdminOverrides): Promise<boolean> {
  const business = await repo.business();
  const token = await readSecret(c.env, business.id, "bot_token");
  const booking = await repo.bookingForNotice(id);
  if (!token || !booking) return false;
  const locale = booking.locale ?? business.default_locale;
  const api = telegramApi(c.env, token, overrides.telegramFetch);
  try {
    const t = messages[locale];
    await new Messenger(api).send(
      booking.telegram_user_id,
      lines(html`😔 <b>${t.cancelledByStaff}</b>`, `${dateTime(booking.start_at, business, locale)} · ${serviceName(booking, locale)} · ${booking.staff_name}`),
      [[{ text: t.book, callback_data: "m:book", style: "primary" }]],
    );
    return true;
  } catch (error) {
    await logError(c.env.DB, c.get("now"), business.id, "cancel_notice_failed", error);
    return false;
  }
}

function platformApi(): Hono<AdminEnv> {
  const api = new Hono<AdminEnv>();

  api.get("/model", async (c) =>
    c.json({
      settings: await loadModelSettings(c.env),
      service: new URL(c.env.LLM_BASE_URL).host,
      key_hint: await secretHint(c.env, PLATFORM, "llm_api_key"),
    }),
  );
  api.put("/model", async (c) => {
    await saveModelSettings(c.env, await body(c, ModelInput), c.get("now"));
    return c.json({ ok: true });
  });
  api.post("/model/test", async (c) => runModelTest(c, c.env, await readSecret(c.env, PLATFORM, "llm_api_key")));
  api.put("/api-key", (c) => saveApiKey(c, PLATFORM));
  api.delete("/api-key", async (c) => {
    await deleteSecret(c.env, PLATFORM, "llm_api_key");
    return c.json({ ok: true });
  });

  api.get("/businesses", async (c) => {
    const since = c.get("now") - 30 * 86_400;
    const { results } = await c.env.DB.prepare(
      `SELECT b.id, b.name, b.active, b.bot_username,
         EXISTS (SELECT 1 FROM secrets s WHERE s.scope = b.id AND s.name = 'llm_api_key') AS own_key,
         (SELECT COUNT(*) FROM bookings k WHERE k.business_id = b.id AND k.created_at >= ?1) AS bookings,
         (SELECT COALESCE(SUM(value), 0) FROM daily_stats d
            WHERE d.business_id = b.id AND d.metric IN ('msg_model', 'msg_fallback') AND d.day >= ?2) AS messages,
         (SELECT COALESCE(SUM(cost_micro), 0) FROM llm_usage u
            WHERE u.business_id = b.id AND u.client_id = 0 AND u.day >= ?2) AS cost_micro
       FROM businesses b ORDER BY b.active DESC, b.name`,
    )
      .bind(since, new Date(since * 1000).toISOString().slice(0, 10))
      .all<{ id: string; name: string; active: number; bot_username: string | null; own_key: number; bookings: number; messages: number; cost_micro: number }>();
    return c.json(results.map((b) => ({ ...b, active: Boolean(b.active), own_key: Boolean(b.own_key) })));
  });
  api.post("/businesses", async (c) => {
    const input = await body(c, NewBusinessInput);
    const r = await c.env.DB.prepare("INSERT OR IGNORE INTO businesses (id, name, timezone, default_locale) VALUES (?, ?, ?, ?)")
      .bind(input.id, input.name, input.timezone, input.default_locale)
      .run();
    if (r.meta.changes === 0) return c.json({ error: "Проверьте выделенные поля", fields: { id: "Такой адрес уже занят" } }, 409);
    return c.json({ ok: true }, 201);
  });

  api.get("/keys", async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT k.id, k.label, k.business_id, b.name AS business, k.created_at, k.last_used_at
       FROM admin_keys k LEFT JOIN businesses b ON b.id = k.business_id WHERE k.revoked_at IS NULL ORDER BY k.id DESC`,
    ).all();
    return c.json(results);
  });
  api.post("/keys", async (c) => {
    const { label, business_id } = await body(c, KeyInput);
    if (business_id && !(await c.env.DB.prepare("SELECT 1 FROM businesses WHERE id = ?").bind(business_id).first())) {
      return c.json({ error: "Организация не найдена" }, 404);
    }
    // Ключ показывается один раз, в базе остаётся только хэш.
    const key = `eq_${randomToken()}`;
    await c.env.DB.prepare("INSERT INTO admin_keys (label, key_hash, business_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(label, await sha256(key), business_id, c.get("now"))
      .run();
    return c.json({ key }, 201);
  });
  api.delete("/keys/:id", async (c) => {
    const r = await c.env.DB.prepare("UPDATE admin_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
      .bind(c.get("now"), numericId(c, "id"))
      .run();
    return r.meta.changes > 0 ? c.json({ ok: true }) : c.json({ error: "Ключ не найден" }, 404);
  });

  return api;
}
