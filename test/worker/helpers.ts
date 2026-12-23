import { applyD1Migrations, env as rawEnv } from "cloudflare:test";
import { expect } from "vitest";
import seed from "../../seed/demo.sql?raw";
import type { Env } from "../../src/env.ts";
import { createApp } from "../../src/index.ts";
import { type SecretName, secretStatement } from "../../src/secrets.ts";
import type { LanguageModel, ModelOutput, NluRequest } from "../../src/nlu/types.ts";
import { toEpoch } from "../../src/domain/time.ts";

export const env = rawEnv as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
export const TZ = "Asia/Almaty";
/** Четверг, 24.12.2026, 09:00 в Алматы */
export const NOW = toEpoch("2026-12-24", 9 * 60, TZ);
export const at = (date: string, h: number, m = 0) => toEpoch(date, h * 60 + m, TZ);

const TABLES = [
  "secrets",
  "admin_sessions", "admin_keys", "settings", "daily_stats",
  "error_log", "llm_usage", "processed_updates", "operator_messages", "pending_actions", "conversations",
  "bookings", "clients", "time_off", "working_hours", "staff_services", "services", "staff", "businesses",
];

export async function reset(): Promise<void> {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch(TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  const statements = seed.replace(/^--.*$/gm, "").split(/;\s*(?:\n|$)/).filter((s) => s.trim());
  await env.DB.batch(statements.map((s) => env.DB.prepare(s)));
  const secrets: [string, SecretName, string][] = [
    ["platform", "llm_api_key", "shared-llm-key"],
    ["demo-salon", "bot_token", "1:SALON"], ["demo-salon", "webhook_secret", "salon-secret"],
    ["demo-barber", "bot_token", "2:BARBER"], ["demo-barber", "webhook_secret", "barber-secret"],
  ];
  await env.DB.batch(await Promise.all(secrets.map(([scope, name, value]) => secretStatement(env, scope, name, value, NOW))));
  await Promise.all(["llm:down:platform", "llm:down:demo-salon", "business:demo-salon", "business:demo-barber"].map((k) => env.KV.delete(k)));
}

export const count = async (sql: string, ...args: unknown[]) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).bind(...args).first<{ n: number }>())!.n;

export const said = (o: Partial<ModelOutput>): ModelOutput => ({
  intent: "unclear", language: "ru", service_id: null, staff_id: null, date: null, time: null,
  time_from: null, time_to: null, current_booking_date: null, ...o,
});

interface Sent {
  method: string;
  body: {
    chat_id: number;
    text: string;
    message_id?: number;
    reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] };
  };
}

let updateId = 1;

/** Предприятие с подставным Telegram и подставной моделью. */
export class Bot {
  sent: Sent[] = [];
  requests: NluRequest[] = [];
  now = NOW;
  answer: Partial<ModelOutput> | Error = {};
  model: LanguageModel | null = {
    understand: async (request) => {
      this.requests.push(request);
      if (this.answer instanceof Error) throw this.answer;
      return { output: said(this.answer), inputTokens: 100, outputTokens: 10, costMicro: 5 };
    },
  };
  #messageId = 1000;
  readonly businessId: string;
  readonly secret: string;
  constructor(businessId = "demo-salon", secret = "salon-secret") {
    this.businessId = businessId;
    this.secret = secret;
  }

  #fetch = (async (url: string | URL, init: RequestInit) => {
    const method = String(url).split("/").at(-1)!;
    if (method === "getMe") {
      return Response.json({ ok: true, result: { id: 1, is_bot: true, first_name: "Bot", username: "test_bot" } });
    }
    if (method.startsWith("send") || method.startsWith("edit")) {
      this.sent.push({ method, body: JSON.parse(init.body as string) });
    }
    return Response.json({ ok: true, result: { message_id: ++this.#messageId } });
  }) as unknown as typeof fetch;

  async raw(update: object): Promise<Response> {
    const app = createApp({ now: this.now, model: this.model, telegramFetch: this.#fetch });
    return app.request(
      `/telegram/${this.businessId}`,
      {
        method: "POST",
        headers: { "x-telegram-bot-api-secret-token": this.secret },
        body: JSON.stringify(update),
      },
      env,
    );
  }

  text(text: string, user = 100, answer?: Partial<ModelOutput> | Error) {
    if (answer) this.answer = answer;
    return this.raw({
      update_id: updateId++,
      message: { message_id: 1, chat: { id: user, type: "private" }, from: { id: user, first_name: "Секретное Имя" }, text },
    });
  }

  press(data: string, user = 100) {
    return this.raw({
      update_id: updateId++,
      callback_query: {
        id: "q", data, from: { id: user, first_name: "Секретное Имя" },
        message: { message_id: 5, chat: { id: user, type: "private" } },
      },
    });
  }

  messages(user = 100) {
    return this.sent.filter((s) => s.body.chat_id === user && !s.method.endsWith("ChatAction")).map((s) => s.body);
  }
  last(user = 100) {
    const m = this.messages(user).at(-1);
    if (!m) throw new Error("бот ничего не ответил");
    return m;
  }
  buttons(user = 100) {
    return (this.last(user).reply_markup?.inline_keyboard ?? []).flat();
  }
  /** callback_data кнопки подтверждения из последнего сообщения */
  confirmButton(user = 100): string {
    const b = this.buttons(user).find((x) => x.callback_data.startsWith("ok:"));
    expect(b, `нет кнопки подтверждения: ${this.last(user).text}`).toBeDefined();
    return b!.callback_data;
  }

  /** Проходит путь до подтверждённой записи. */
  async book(service: number, staff: number, start: number, user = 100): Promise<void> {
    await this.press(`b:t:${service}:${staff}:${start}`, user);
    await this.press(this.confirmButton(user), user);
  }
}
