import { z } from "zod";
import { BusinessConfig } from "../domain/config.ts";
import { isValidDate } from "../domain/time.ts";
import { PLATFORM } from "../secrets.ts";
import { LOCALES } from "../nlu/types.ts";

const text = (max: number) => z.string().trim().min(1, "Заполните поле").max(max, `Не длиннее ${max} символов`);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Не длиннее ${max} символов`)
    .nullable()
    .transform((v) => v || null);
const int = (min: number, max: number) =>
  z.number("Введите число").int("Введите целое число").min(min, `Не меньше ${min}`).max(max, `Не больше ${max}`);
const ids = z.array(z.number().int().positive()).max(200);
export const dateString = z.string().refine(isValidDate, "Неверная дата");

export const CURRENCIES = ["KZT", "UZS", "KGS", "TJS", "USD"] as const;

export const ServiceInput = z.object({
  name_ru: text(80),
  name_kk: optionalText(80),
  name_uz: optionalText(80),
  name_en: optionalText(80),
  duration_min: int(5, 720),
  price: int(0, 1_000_000_000),
  currency: z.enum(CURRENCIES),
  active: z.boolean(),
  staff_ids: ids,
});
export type ServiceInput = z.infer<typeof ServiceInput>;

export const StaffInput = z.object({
  name: text(60),
  active: z.boolean(),
  service_ids: ids,
  hours: z
    .array(
      z
        .object({ weekday: int(1, 7), start_min: int(0, 1439), end_min: int(1, 1440) })
        .refine((h) => h.end_min > h.start_min, "Конец смены должен быть позже начала"),
    )
    .max(28)
    .refine(
      (hours) =>
        !hours.some((a, i) =>
          hours.some((b, j) => i < j && a.weekday === b.weekday && a.start_min < b.end_min && a.end_min > b.start_min),
        ),
      "Интервалы одного дня пересекаются",
    ),
});
export type StaffInput = z.infer<typeof StaffInput>;

export const TimeOffInput = z
  .object({ from: dateString, from_min: int(0, 1439), to: dateString, to_min: int(1, 1440) })
  .refine((v) => v.to > v.from || (v.to === v.from && v.to_min > v.from_min), "Конец должен быть позже начала");

const timezone = z.string().refine((v) => {
  try {
    return Boolean(new Intl.DateTimeFormat("en", { timeZone: v }));
  } catch {
    return false;
  }
}, "Неизвестный часовой пояс");

export const BusinessInput = z.object({
  name: text(80),
  timezone,
  default_locale: z.enum(LOCALES),
  address: optionalText(200),
  phone: optionalText(40),
  slot_step_min: int(5, 240),
  min_lead_min: int(0, 10_080),
  horizon_days: int(1, 60),
  max_active: int(1, 50),
  active: z.boolean(),
});
export type BusinessInput = z.infer<typeof BusinessInput>;

export const ConfigInput = BusinessConfig.refine(
  (c) => new Set(c.questions.map((q) => q.id)).size === c.questions.length,
  "Вопросы повторяются",
);

export const NewBusinessInput = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,39}$/, "От 2 до 40 символов: строчная латиница, цифры, дефис")
    // Под именем platform хранятся общие ключи.
    .refine((id) => id !== PLATFORM, "Это имя занято системой"),
  name: text(80),
  timezone,
  default_locale: z.enum(LOCALES),
});

const modelId = z.string().trim().regex(/^[\w.~:/@-]{2,120}$/, "Неверное название модели");
export const ModelInput = z.object({
  enabled: z.boolean(),
  model: modelId,
  timeoutMs: int(2000, 30_000),
  limitPerClient: int(0, 10_000),
  limitPerBusiness: int(0, 1_000_000),
});
export const ModelTestInput = z.object({ model: modelId });

export const BotInput = z.object({
  token: z.string().trim().regex(/^\d{3,20}:[\w-]{5,100}$/, "Токен выглядит так: 123456789:AAE…"),
});
export const ApiKeyInput = z.object({ key: z.string().trim().min(8, "Слишком короткий ключ").max(400, "Слишком длинный ключ").regex(/^\S+$/, "В ключе не должно быть пробелов") });
export const OwnModelInput = z.object({ model: modelId.nullable() });

export const KeyInput = z.object({ label: text(60), business_id: z.string().nullable() });
