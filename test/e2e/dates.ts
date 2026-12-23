import { shortDate } from "../../src/bot/i18n.ts";
import { addDays as add, toLocal } from "../../src/domain/time.ts";
import type { Locale } from "../../src/nlu/types.ts";

/** Дата через n дней от сегодняшней в Алматы. */
export const addDays = (n: number) => add(toLocal(Math.floor(Date.now() / 1000), "Asia/Almaty").date, n);
export const shortDateParts = (date: string, locale: Locale) => shortDate(date, locale);
