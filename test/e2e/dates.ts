import { shortDate } from "../../src/bot/i18n.ts";
import { messages } from "../../src/bot/texts.ts";
import { addDays as add, toLocal } from "../../src/domain/time.ts";
import type { Locale } from "../../src/nlu/types.ts";

/** Дата через n дней от сегодняшней в Алматы. */
export const addDays = (n: number) => add(toLocal(Math.floor(Date.now() / 1000), "Asia/Almaty").date, n);
/** Подпись дня на кнопке: завтрашний день бот называет словом. */
export const shortDateParts = (date: string, locale: Locale) => (date === addDays(1) ? messages[locale].tomorrow : shortDate(date, locale));
