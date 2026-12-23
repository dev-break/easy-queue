import { z } from "zod";
import { LOCALES, type Locale } from "../nlu/types.ts";

/** Тексты бота, которые организация может заменить своими. */
export const CUSTOM_TEXTS = ["hello", "chooseService", "chooseStaff", "anyStaff", "created", "operatorCalled"] as const;
export type CustomText = (typeof CUSTOM_TEXTS)[number];

const translation = (max: number) =>
  z.partialRecord(z.enum(LOCALES), z.string().trim().max(max, `Не длиннее ${max} символов`)).transform(
    (t) => Object.fromEntries(Object.entries(t).filter(([, v]) => v)) as Partial<Record<Locale, string>>,
  );

export const Question = z.object({
  id: z.string().regex(/^[a-z0-9]{1,12}$/),
  type: z.enum(["text", "phone"]),
  required: z.boolean(),
  text: translation(200).refine((t) => Boolean(t.ru), "Напишите вопрос хотя бы на русском"),
});
export type Question = z.infer<typeof Question>;

/** Как организация принимает записи. Отсутствующие поля получают значения по умолчанию. */
export const BusinessConfig = z.object({
  /** чем занимается организация; уходит модели, чтобы она лучше понимала клиентов */
  description: z.string().trim().max(300, "Не длиннее 300 символов").default(""),
  staffChoice: z.enum(["ask", "auto"]).default("ask"),
  allowReschedule: z.boolean().default(true),
  allowCancel: z.boolean().default(true),
  /** за сколько минут до начала клиент ещё может изменить запись */
  changeLeadMin: z.number("Введите число").int("Введите целое число").min(0, "Не меньше 0").max(20_160, "Не больше 20160").default(0),
  questions: z.array(Question).max(5, "Не больше 5 вопросов").default([]),
  texts: z.partialRecord(z.enum(CUSTOM_TEXTS), translation(500)).default({}),
});
export type BusinessConfig = z.infer<typeof BusinessConfig>;

export const parseConfig = (json: string): BusinessConfig => BusinessConfig.parse(JSON.parse(json));
