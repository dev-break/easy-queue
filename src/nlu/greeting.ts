import type { Env } from "../env.ts";
import { parseConfig } from "../domain/config.ts";
import { logError } from "../log.ts";
import { TenantRepo } from "../db/tenant-repo.ts";
import { PLATFORM } from "../secrets.ts";
import { looksLike } from "./normalize.ts";
import { createModel, downKey, effectiveModel } from "./settings.ts";
import { type GreetingRequest, type LanguageModel, LOCALES, type Locale } from "./types.ts";

export type GreetingTexts = Partial<Record<Locale, string>>;
interface Stored {
  key: string;
  texts: GreetingTexts;
}

const RETRY_SECONDS = 600;
const failKey = (businessId: string) => `greeting:failed:${businessId}`;

/**
 * Модель пишет приветствие заранее, а не каждому клиенту: ответ мгновенный, текст одинаковый для всех,
 * и его можно посмотреть в админке.
 */
export class Greetings {
  readonly #env: Env;
  readonly #businessId: string;
  readonly #now: number;
  /** подмена в тестах; null: модели нет */
  readonly #model: LanguageModel | null | undefined;
  constructor(env: Env, businessId: string, now: number, model?: LanguageModel | null) {
    this.#env = env;
    this.#businessId = businessId;
    this.#now = now;
    this.#model = model;
  }

  async #load(): Promise<{ request: GreetingRequest; key: string; stored: Stored | null }> {
    const [business, services] = await Promise.all([
      this.#env.DB.prepare("SELECT name, config, greeting FROM businesses WHERE id = ?")
        .bind(this.#businessId)
        .first<{ name: string; config: string; greeting: string | null }>(),
      new TenantRepo(this.#env.DB, this.#businessId).services(),
    ]);
    const request = {
      name: business!.name,
      description: parseConfig(business!.config).description || null,
      services: services.slice(0, 20).map((s) => ({
        ru: s.name_ru,
        ...(s.name_kk && { kk: s.name_kk }),
        ...(s.name_uz && { uz: s.name_uz }),
        ...(s.name_en && { en: s.name_en }),
      })),
    };
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(request)));
    const key = [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
    return { request, key, stored: business!.greeting ? (JSON.parse(business!.greeting) as Stored) : null };
  }

  /** Сохранённое приветствие и признак, что организация с тех пор изменилась. */
  async current(): Promise<{ texts: GreetingTexts | null; stale: boolean }> {
    const { key, stored } = await this.#load();
    return { texts: stored?.texts ?? null, stale: stored?.key !== key };
  }

  /** Просит модель написать приветствие. null: не получилось, останется прежнее или стандартное. */
  async write(force = false): Promise<GreetingTexts | null> {
    const env = this.#env;
    const { settings, apiKey, ownKey } = await effectiveModel(env, this.#businessId);
    const model = this.#model !== undefined ? this.#model : apiKey ? createModel(env, apiKey, { ...settings, model: env.LLM_WRITER_MODEL || settings.model }) : null;
    if (!model || !settings.enabled) return null;
    // После неудачи не заставляем ждать каждого следующего клиента.
    if (!force && ((await env.KV.get(failKey(this.#businessId))) || (await env.KV.get(downKey(ownKey ? this.#businessId : PLATFORM))))) return null;

    const { request, key } = await this.#load();
    try {
      const { output, ...usage } = await model.greet(request);
      const day = new Date(this.#now * 1000).toISOString().slice(0, 10);
      await new TenantRepo(env.DB, this.#businessId).addUsage(day, usage, ownKey);
      const texts = Object.fromEntries(
        LOCALES.map((l) => [l, output[l].trim()] as const).filter(([l, text]) => isSafe(text, l, request)),
      ) as GreetingTexts;
      if (Object.keys(texts).length === 0) throw new Error("greeting_rejected");
      await env.DB.prepare("UPDATE businesses SET greeting = ? WHERE id = ?")
        .bind(JSON.stringify({ key, texts } satisfies Stored), this.#businessId)
        .run();
      return texts;
    } catch (error) {
      await logError(env.DB, this.#now, this.#businessId, "greeting_failed", error);
      await env.KV.put(failKey(this.#businessId), "1", { expirationTtl: RETRY_SECONDS });
      return null;
    }
  }
}

/** Цены, часы, телефоны и ссылки модель могла выдумать, поэтому текст с цифрами или ссылками не берём. */
export function isSafe(text: string, locale: Locale, source: GreetingRequest): boolean {
  const rest = text.replaceAll(source.name, "");
  if (text.length < 30 || text.length > 600 || /[\d@<>]|https?:|www\./i.test(rest) || !looksLike(rest, locale)) return false;
  if (locale !== "ru" && locale !== "kk") return true;
  // Латиница посреди русского или казахского текста: либо название из данных организации, либо ошибка модели.
  const known = JSON.stringify(source).toLowerCase();
  return (rest.match(/[a-z]{3,}/gi) ?? []).every((word) => word.toLowerCase() === "telegram" || known.includes(word.toLowerCase()));
}
