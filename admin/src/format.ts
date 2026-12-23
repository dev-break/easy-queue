import { messages } from "../../src/bot/texts.ts";
import { locale, pluralForm, type Text, tr } from "./i18n.ts";

// Названия дней и месяцев берём у бота: казахские и узбекские есть не в каждом браузере.
const names = messages[locale];
const MONTHS = {
  ru: ["янв.", "февр.", "мар.", "апр.", "мая", "июн.", "июл.", "авг.", "сент.", "окт.", "нояб.", "дек."],
  kk: ["қаң.", "ақп.", "нау.", "сәу.", "мам.", "мау.", "шіл.", "там.", "қыр.", "қаз.", "қар.", "жел."],
  uz: ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avg", "sen", "okt", "noy", "dek"],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
}[locale];
const NUMBERS = locale === "en" ? "en-GB" : "ru-RU";

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const WEEKDAYS = names.weekdays.map(capitalize);
export const TIMEZONES = [
  ["Asia/Almaty", tr("Алматы, Астана")], ["Asia/Aqtobe", tr("Актобе")], ["Asia/Aqtau", tr("Актау")], ["Asia/Atyrau", tr("Атырау")],
  ["Asia/Oral", tr("Уральск")], ["Asia/Qyzylorda", tr("Кызылорда")], ["Asia/Qostanay", tr("Костанай")], ["Asia/Tashkent", tr("Ташкент")],
  ["Asia/Samarkand", tr("Самарканд")], ["Asia/Bishkek", tr("Бишкек")], ["Asia/Dushanbe", tr("Душанбе")], ["Asia/Ashgabat", tr("Ашхабад")],
] as const;

const SYMBOLS: Record<string, string> = { KZT: "₸", UZS: tr("сум"), KGS: tr("сом"), TJS: tr("сомони"), USD: "$" };
const number = new Intl.NumberFormat(NUMBERS);

export const num = (n: number) => number.format(n);
export const money = (n: number, currency: string) => `${num(n)}\u00a0${SYMBOLS[currency] ?? currency}`;
/** Всегда два знака; очень малые суммы не превращаем в ноль. */
export const usd = (n: number) => {
  const text = (v: number) => "$" + v.toLocaleString(NUMBERS, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n > 0 && n < 0.01 ? tr("меньше {0}", text(0.01)) : text(n);
};

/** Число с нужной формой слова: plural(2, "запись|записи|записей"). Место числа можно указать как {n}. */
export function plural(n: number, forms: Text): string {
  const form = pluralForm(forms, n);
  return form.includes("{n}") ? form.replace("{n}", num(n)) : `${num(n)} ${form}`;
}

export const time = (epoch: number, tz: string) => minToTime(localTime(epoch, tz).minutes);
export const dayMonth = (epoch: number, tz: string) => `${shortDay(localTime(epoch, tz).date)}, ${time(epoch, tz)}`;

/** Дата YYYY-MM-DD в поясе организации, со сдвигом в днях */
export function dateIn(tz: string, shift = 0): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(Date.now() + shift * 86_400_000);
}
/** «пятница, 25 декабря» */
export const longDay = (date: string) => names.longDate(names.weekdaysLong[weekdayOf(date) - 1]!, Number(date.slice(8)), names.months[Number(date.slice(5, 7)) - 1]!);
/** «25 дек.» */
export const shortDay = (date: string) => `${Number(date.slice(8))}${locale === "uz" ? "-" : " "}${MONTHS[Number(date.slice(5, 7)) - 1]}`;

export const minToTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** 24:00 в поле времени выглядит как 00:00, поэтому конец смены в полночь означает конец суток. */
export function timeToMin(value: string, isEnd = false): number {
  const [h = 0, m = 0] = value.split(":").map(Number);
  const total = h * 60 + m;
  return isEnd && total === 0 ? 1440 : total;
}

const hm = new Map<string, Intl.DateTimeFormat>();
/** Местные дата и минуты от полуночи */
export function localTime(epoch: number, timeZone: string): { date: string; minutes: number } {
  let f = hm.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    hm.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(epoch * 1000).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
/** 1 = понедельник */
export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
export const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
