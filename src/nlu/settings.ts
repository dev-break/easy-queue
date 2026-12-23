import type { Env } from "../env.ts";
import { PLATFORM, readSecret } from "../secrets.ts";
import { OpenAiCompatibleModel } from "./openai-compatible.ts";
import type { LanguageModel } from "./types.ts";

/** У каждого ключа своя отметка о сбое: неверный ключ одной организации не отключает модель остальным. */
export const downKey = (scope: string) => `llm:down:${scope}`;

/** Адрес сервиса здесь намеренно отсутствует: его смена в админке позволила бы увести чужие ключи. */
export interface ModelSettings {
  enabled: boolean;
  model: string;
  timeoutMs: number;
  limitPerClient: number;
  limitPerBusiness: number;
}

export interface EffectiveModel {
  settings: ModelSettings;
  /** null: ключ не задан ни у организации, ни у платформы */
  apiKey: string | null;
  ownKey: boolean;
}

export async function loadModelSettings(env: Env): Promise<ModelSettings> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'model'").first<{ value: string }>();
  return {
    enabled: env.LLM_PROVIDER !== "none",
    model: env.LLM_MODEL,
    timeoutMs: Number(env.LLM_TIMEOUT_MS),
    limitPerClient: Number(env.LLM_DAILY_LIMIT_PER_CLIENT),
    limitPerBusiness: Number(env.LLM_DAILY_LIMIT_PER_BUSINESS),
    ...(row && (JSON.parse(row.value) as Partial<ModelSettings>)),
  };
}

/** Свой ключ организации важнее общего. Без своего ключа действует и общая модель. */
export async function effectiveModel(env: Env, businessId: string): Promise<EffectiveModel> {
  const settings = await loadModelSettings(env);
  const own = await readSecret(env, businessId, "llm_api_key");
  if (!own) return { settings, apiKey: await readSecret(env, PLATFORM, "llm_api_key"), ownKey: false };
  const row = await env.DB.prepare("SELECT llm_model FROM businesses WHERE id = ?")
    .bind(businessId)
    .first<{ llm_model: string | null }>();
  return { settings: { ...settings, model: row?.llm_model ?? settings.model }, apiKey: own, ownKey: true };
}

export async function saveModelSettings(env: Env, settings: ModelSettings, now: number): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('model', ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(JSON.stringify(settings), now)
    .run();
  // Новая модель не должна ждать, пока истечёт отметка о сбое прежней.
  await env.KV.delete(downKey(PLATFORM));
}

export function createModel(env: Env, apiKey: string, settings: ModelSettings): LanguageModel {
  return new OpenAiCompatibleModel({
    baseUrl: env.LLM_BASE_URL,
    apiKey,
    model: settings.model,
    timeoutMs: settings.timeoutMs,
    extraBody: env.LLM_EXTRA_BODY ? (JSON.parse(env.LLM_EXTRA_BODY) as Record<string, unknown>) : {},
  });
}
