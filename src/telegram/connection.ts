import { Api, GrammyError } from "grammy";
import type { BotFullInfo } from "grammy/types";
import type { Env } from "../env.ts";
import { workerFetch } from "../http.ts";
import type { GreetingTexts } from "../nlu/greeting.ts";
import { LOCALES, type Locale } from "../nlu/types.ts";
import { readSecret, secretStatement } from "../secrets.ts";

export const businessCacheKey = (id: string) => `business:${id}`;
export const botCacheKey = (token: string) => `bot:${token.split(":")[0]}`;
export const BOT_INFO_CACHE_SECONDS = 86_400;

/** Ошибка, текст которой можно показать в админке. */
export class ConnectionError extends Error {}

export function telegramApi(env: Env, token: string, doFetch: typeof fetch = workerFetch): Api {
  return new Api(token, { apiRoot: env.TELEGRAM_API_BASE, fetch: doFetch });
}

/** Проверяет токен, направляет сообщения бота на этот воркер и только потом сохраняет токен. */
export async function connectBot(
  env: Env,
  businessId: string,
  token: string,
  origin: string,
  webhookSecret: string,
  now: number,
  doFetch?: typeof fetch,
): Promise<string> {
  const api = telegramApi(env, token, doFetch);
  let bot: BotFullInfo;
  try {
    bot = await api.getMe();
  } catch (error) {
    throw new ConnectionError(
      error instanceof GrammyError ? "Telegram не принял токен. Скопируйте его из @BotFather ещё раз." : "Telegram сейчас недоступен. Попробуйте позже.",
    );
  }
  const taken = await env.DB.prepare("SELECT 1 FROM businesses WHERE bot_id = ? AND id <> ?").bind(bot.id, businessId).first();
  if (taken) throw new ConnectionError("Этот бот уже подключён к другой организации.");

  const previous = await readSecret(env, businessId, "bot_token").catch(() => null);
  try {
    await api.setWebhook(`${origin}/telegram/${businessId}`, {
      secret_token: webhookSecret,
      allowed_updates: ["message", "callback_query"],
    });
  } catch (error) {
    throw new ConnectionError(
      `Токен верный, но Telegram не принял адрес ${origin}${error instanceof GrammyError ? `: ${error.description}` : ""}. Нужен публичный адрес с https; на своём сервере его задаёт PUBLIC_URL.`,
    );
  }
  await env.DB.batch([
    await secretStatement(env, businessId, "bot_token", token, now),
    await secretStatement(env, businessId, "webhook_secret", webhookSecret, now),
    env.DB.prepare("UPDATE businesses SET bot_id = ?, bot_username = ? WHERE id = ?").bind(bot.id, bot.username ?? null, businessId),
    // У другого бота своя нумерация обновлений: старые номера приняли бы его сообщения за повторные.
    env.DB.prepare("DELETE FROM processed_updates WHERE business_id = ?").bind(businessId),
  ]);
  await env.KV.put(botCacheKey(token), JSON.stringify(bot), { expirationTtl: BOT_INFO_CACHE_SECONDS });

  if (previous && previous.split(":")[0] !== token.split(":")[0]) {
    await telegramApi(env, previous, doFetch).deleteWebhook().catch(() => undefined);
  }
  return bot.username ?? String(bot.id);
}

export async function disconnectBot(env: Env, businessId: string, doFetch?: typeof fetch): Promise<void> {
  const token = await readSecret(env, businessId, "bot_token").catch(() => null);
  if (token) await telegramApi(env, token, doFetch).deleteWebhook().catch(() => undefined);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM secrets WHERE scope = ? AND name IN ('bot_token', 'webhook_secret')").bind(businessId),
    // Группа операторов подключена к прежнему боту, новому боту она недоступна.
    env.DB.prepare("UPDATE businesses SET bot_id = NULL, bot_username = NULL, operator_chat_id = NULL WHERE id = ?").bind(businessId),
  ]);
  await env.KV.delete(businessCacheKey(businessId));
}

export async function webhookStatus(env: Env, businessId: string, origin: string, doFetch?: typeof fetch) {
  const token = await readSecret(env, businessId, "bot_token");
  if (!token) return null;
  try {
    const info = await telegramApi(env, token, doFetch).getWebhookInfo();
    return {
      ok: info.url === `${origin}/telegram/${businessId}`,
      pending: info.pending_update_count,
      last_error: info.last_error_message ?? null,
      last_error_at: info.last_error_date ?? null,
    };
  } catch {
    return { ok: false, pending: 0, last_error: "Telegram не отвечает или отозвал токен", last_error_at: null };
  }
}

const COMMANDS: Record<Locale, [menu: string, lang: string]> = {
  ru: ["Меню", "Сменить язык"],
  kk: ["Мәзір", "Тілді өзгерту"],
  uz: ["Menyu", "Tilni o‘zgartirish"],
  en: ["Menu", "Change language"],
};

/** Команды и описание бота на языке клиента. Описание видно ещё до кнопки «Старт». Сбой ничему не мешает. */
export async function publishProfile(env: Env, businessId: string, greeting: GreetingTexts | null, doFetch?: typeof fetch): Promise<void> {
  const token = await readSecret(env, businessId, "bot_token");
  if (!token) return;
  const api = telegramApi(env, token, doFetch);
  const row = await env.DB.prepare("SELECT default_locale FROM businesses WHERE id = ?").bind(businessId).first<{ default_locale: Locale }>();
  const calls = [undefined, ...LOCALES].flatMap((code) => {
    const locale = code ?? row!.default_locale;
    const [menu, lang] = COMMANDS[locale];
    const other = code && { language_code: code };
    const text = greeting?.[locale];
    return [
      () => api.setMyCommands([{ command: "menu", description: menu }, { command: "lang", description: lang }], other),
      ...(text ? [() => api.setMyDescription(text.slice(0, 512), other)] : []),
    ];
  });
  for (const call of calls) await call().catch(() => undefined);
}
