import { z } from "zod";

export const LOCALES = ["ru", "kk", "uz", "en"] as const;
export type Locale = (typeof LOCALES)[number];

export const INTENTS = [
  "book",
  "reschedule",
  "cancel",
  "my_bookings",
  "services",
  "business_info",
  "greeting",
  "operator",
  "unclear",
] as const;
export type Intent = (typeof INTENTS)[number];

/** Формат ответа модели. Проверяется заново в normalize(): модели мы не доверяем. */
export const ModelOutput = z.object({
  intent: z.enum(INTENTS),
  language: z.enum(LOCALES).nullable(),
  service_id: z.number().int().nullable(),
  staff_id: z.number().int().nullable(),
  date: z.string().nullable(),
  time: z.string().nullable(),
  time_from: z.string().nullable(),
  time_to: z.string().nullable(),
  current_booking_date: z.string().nullable(),
  reply: z.string().nullable(),
});
export type ModelOutput = z.infer<typeof ModelOutput>;

/** Проверенный результат распознавания, с которым работает диалог. */
export interface Understanding {
  intent: Intent;
  language: Locale | null;
  serviceId: number | null;
  staffId: number | null;
  /** желаемая (новая) дата */
  date: string | null;
  /** точное время, минуты от полуночи */
  time: number | null;
  timeFrom: number | null;
  timeTo: number | null;
  /** дата уже существующей записи, которую переносят или отменяют */
  currentBookingDate: string | null;
  /** живая фраза от модели над ответом бота; null: не нужна или не прошла проверку */
  phrase: string | null;
}

/** Всё, что уходит внешнему сервису. Данных о клиенте здесь нет намеренно. */
export interface NluRequest {
  text: string;
  /** язык, на котором бот отвечал до этого сообщения */
  currentLanguage: Locale;
  today: string;
  weekday: number;
  localTime: string;
  business: { name: string; description: string | null };
  services: { id: number; names: string[]; durationMin: number }[];
  staff: { id: number; name: string }[];
  /** незавершённый запрос из прошлых сообщений */
  draft: {
    intent: "book" | "reschedule" | "cancel";
    service_id: number | null;
    date: string | null;
    time: string | null;
  } | null;
}

export interface Usage {  inputTokens: number;
  outputTokens: number;
  /** миллионные доли доллара; 0, если сервис не сообщает стоимость */
  costMicro: number;
}

export interface NluResult extends Usage {
  output: ModelOutput;
}

/** Из чего модель пишет приветствие. О клиентах здесь ничего нет. */
export interface GreetingRequest {
  name: string;
  description: string | null;
  /** названия на языках, на которых они заполнены */
  services: Partial<Record<Locale, string>>[];
}
export const GreetingOutput = z.object({ ru: z.string(), kk: z.string(), uz: z.string(), en: z.string() });
export type GreetingOutput = z.infer<typeof GreetingOutput>;

/** Точка подключения поставщика модели. Логика бронирования о поставщике ничего не знает. */
export interface LanguageModel {
  understand(request: NluRequest): Promise<NluResult>;
  /** Приветствие организации сразу на всех языках. */
  greet(request: GreetingRequest): Promise<Usage & { output: GreetingOutput }>;
}

/** outage: сервис недоступен; bad_output: ответил, но результат непригоден. */
export class ModelError extends Error {
  readonly kind: "outage" | "bad_output";
  constructor(kind: "outage" | "bad_output", message: string) {
    super(message);
    this.name = "ModelError";
    this.kind = kind;
  }
}
