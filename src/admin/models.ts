import type { Env } from "../env.ts";
import { createModel, type ModelSettings } from "../nlu/settings.ts";
import type { Locale, NluRequest } from "../nlu/types.ts";
import { workerFetch } from "../http.ts";

export interface CatalogModel {
  id: string;
  name: string;
  /** доллары за миллион токенов; null, если сервис не сообщает цену */
  input: number | null;
  output: number | null;
}

interface RawModel {
  id: string;
  name?: string;
  pricing?: { prompt?: string; completion?: string };
  supported_parameters?: string[];
}

/** Модели сервиса, которые умеют отвечать по JSON-схеме. */
export async function modelCatalog(env: Env, apiKey: string | null, doFetch: typeof fetch = workerFetch): Promise<CatalogModel[]> {
  const key = `models:${env.LLM_BASE_URL}`;
  const cached = await env.KV.get<CatalogModel[]>(key, "json");
  if (cached) return cached;
  const response = await doFetch(`${env.LLM_BASE_URL.replace(/\/+$/, "")}/models`, {
    headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`models_http_${response.status}`);
  const { data } = (await response.json()) as { data: RawModel[] };
  const perMillion = (v: string | undefined) => {
    const n = Number(v);
    return v === undefined || !Number.isFinite(n) || n < 0 ? null : n * 1e6;
  };
  const models = data
    // Варианты :batch отвечают с задержкой до суток и для чата не подходят.
    .filter((m) => !m.id.endsWith(":batch"))
    // Псевдонимы вида ~vendor/model-latest меняют модель без предупреждения.
    .filter((m) => !m.id.startsWith("~"))
    .filter((m) => !m.supported_parameters || m.supported_parameters.includes("structured_outputs"))
    .map((m) => ({
      id: m.id,
      name: m.name ?? m.id,
      input: perMillion(m.pricing?.prompt),
      output: perMillion(m.pricing?.completion),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  await env.KV.put(key, JSON.stringify(models), { expirationTtl: 3600 });
  return models;
}

// Четверг, 24.12.2026. Правильный ответ для всех фраз: стрижка завтра в 15:00, язык тот же, что у фразы.
const SAMPLES: { locale: Locale; text: string }[] = [
  { locale: "ru", text: "Здравствуйте, запишите на стрижку завтра в 3" },
  { locale: "kk", text: "Сәлем, ертең сағат 3-ке шаш қиюға жазылайын деп едім" },
  { locale: "uz", text: "Assalomu alaykum, ertaga soat 3 ga soch oldirishga yozib qo'ying" },
  { locale: "en", text: "Hi, can I book a haircut for tomorrow at 3?" },
];

/** Быстрая проверка перед сменой модели: по одной фразе на каждом языке. */
export async function testModel(env: Env, apiKey: string, settings: ModelSettings) {
  const model = createModel(env, apiKey, settings);
  return Promise.all(
    SAMPLES.map(async ({ locale, text }) => {
      const request: NluRequest = {
        text, today: "2026-12-24", weekday: 4, localTime: "09:00", currentLanguage: "ru", draft: null,
        business: { name: "Demo", description: null }, staff: [{ id: 1, name: "Айгуль" }],
        services: [
          { id: 1, names: ["Стрижка", "Шаш қию", "Soch olish", "Haircut"], durationMin: 60 },
          { id: 2, names: ["Маникюр", "Manikyur", "Manicure"], durationMin: 90 },
        ],
      };
      const started = Date.now();
      try {
        const { output, costMicro } = await model.understand(request);
        const ok = output.language === locale && output.intent === "book" && output.service_id === 1 && output.date === "2026-12-25" && output.time === "15:00";
        return { locale, text, ok, ms: Date.now() - started, costMicro, error: null };
      } catch (error) {
        return { locale, text, ok: false, ms: Date.now() - started, costMicro: 0, error: (error as Error).message };
      }
    }),
  );
}
