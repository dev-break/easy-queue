import type { Booking, Business, Service } from "../db/tenant-repo.ts";
import type { CustomText } from "../domain/config.ts";
import { formatMinutes, toLocal, weekday } from "../domain/time.ts";
import { type Html, html, lines } from "../telegram/html.ts";
import { LOCALES, type Locale } from "../nlu/types.ts";
import { type Messages, messages } from "./texts.ts";

/** Стандартные тексты с заменами организации. Без замены на нужном языке остаётся стандартный текст этого языка. */
export function textsFor(business: Pick<Business, "config">, locale: Locale): Messages {
  const result = { ...messages[locale] };
  for (const [key, translations] of Object.entries(business.config.texts) as [CustomText, Partial<Record<Locale, string>>][]) {
    const text = translations[locale];
    if (!text) continue;
    if (key === "hello") result.hello = (name) => text.replaceAll("{name}", name);
    else result[key] = text;
  }
  return result;
}

type Named = Pick<Service, "name_ru" | "name_kk" | "name_uz" | "name_en">;

export function serviceName(s: Named, locale: Locale): string {
  return s[`name_${locale}`] ?? s.name_ru;
}

const CURRENCY: Record<string, string> = { KZT: "₸", UZS: "so‘m", KGS: "сом" };

export function price(amount: number, currency: string, locale: Locale): string {
  if (amount === 0) return messages[locale].free;
  return `${String(amount).replace(/\B(?=(\d{3})+$)/g, "\u00a0")}\u00a0${CURRENCY[currency] ?? currency}`;
}

/** «чт 24.12» */
export function shortDate(date: string, locale: Locale): string {
  return `${messages[locale].weekdays[weekday(date) - 1]} ${date.slice(8)}.${date.slice(5, 7)}`;
}

/** «пятница, 25 декабря» */
export function longDate(date: string, locale: Locale): string {
  const t = messages[locale];
  return t.longDate(t.weekdaysLong[weekday(date) - 1]!, Number(date.slice(8)), t.months[Number(date.slice(5, 7)) - 1]!);
}

export interface Card {
  service: string;
  startAt: number;
  endAt: number;
  staff: string;
  price?: { amount: number; currency: string };
  answers?: { question: string; answer: string }[];
}

/** Карточка записи: одинаковая в предложении, подтверждении и списке. */
export function bookingCard(c: Card, business: Pick<Business, "timezone">, locale: Locale): Html {
  const start = toLocal(c.startAt, business.timezone);
  return html`<blockquote>${lines(
    html`<b>${c.service}</b>`,
    `📅 ${longDate(start.date, locale)}`,
    html`🕒 <b>${formatMinutes(start.minutes)}</b>–${formatMinutes(toLocal(c.endAt, business.timezone).minutes)}`,
    `👤 ${c.staff}`,
    c.price && `💳 ${price(c.price.amount, c.price.currency, locale)}`,
    ...(c.answers ?? []).map((a) => html`✏️ ${a.question} <b>${a.answer}</b>`),
  )}</blockquote>`;
}

export function dateTime(epoch: number, business: Pick<Business, "timezone">, locale: Locale): string {
  const { date, minutes } = toLocal(epoch, business.timezone);
  return `${shortDate(date, locale)}, ${formatMinutes(minutes)}`;
}

export function bookingLine(b: Booking, business: Pick<Business, "timezone">, locale: Locale): string {
  return `${dateTime(b.start_at, business, locale)} · ${serviceName(b, locale)} · ${b.staff_name}`;
}

/** Ответ «да» или «нет» на предложение подтвердить. Решает точное совпадение слова, а не модель. */
export function yesOrNo(text: string, current: Locale): { answer: "yes" | "no"; locale: Locale } | null {
  const word = text.trim().toLowerCase().replace(/[.!,\s]+$/u, "").replace(/[’ʻ`]/g, "‘");
  for (const [answer, key] of [["yes", "yesWords"], ["no", "noWords"]] as const) {
    const locales = LOCALES.filter((l) => messages[l][key].includes(word));
    // «ok» есть в нескольких языках и язык диалога не меняет.
    if (locales.length > 0) return { answer, locale: locales.includes(current) ? current : locales[0]! };
  }
  return null;
}
