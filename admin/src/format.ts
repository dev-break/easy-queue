export const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
export const LANGUAGES = [["ru", "Русский"], ["kk", "Қазақша"], ["uz", "O‘zbekcha"], ["en", "English"]] as const;
export const TIMEZONES = [
  ["Asia/Almaty", "Алматы, Астана"], ["Asia/Aqtobe", "Актобе"], ["Asia/Aqtau", "Актау"], ["Asia/Atyrau", "Атырау"],
  ["Asia/Oral", "Уральск"], ["Asia/Qyzylorda", "Кызылорда"], ["Asia/Qostanay", "Костанай"], ["Asia/Tashkent", "Ташкент"],
  ["Asia/Samarkand", "Самарканд"], ["Asia/Bishkek", "Бишкек"], ["Asia/Dushanbe", "Душанбе"], ["Asia/Ashgabat", "Ашхабад"],
] as const;

const SYMBOLS: Record<string, string> = { KZT: "₸", UZS: "сум", KGS: "сом", TJS: "сомони", USD: "$" };
const number = new Intl.NumberFormat("ru-RU");

export const num = (n: number) => number.format(n);
export const money = (n: number, currency: string) => `${num(n)}\u00a0${SYMBOLS[currency] ?? currency}`;
/** Всегда два знака; очень малые суммы не превращаем в ноль. */
export const usd = (n: number) =>
  n > 0 && n < 0.01 ? "меньше $0,01" : "$" + n.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Форма слова по числу: plural(2, "запись", "записи", "записей") */
export function plural(n: number, one: string, few: string, many: string): string {
  const form = new Intl.PluralRules("ru").select(n);
  return `${num(n)} ${form === "one" ? one : form === "few" ? few : many}`;
}

export const at = (epoch: number, timeZone: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("ru-RU", { timeZone, ...options }).format(epoch * 1000);
export const time = (epoch: number, tz: string) => at(epoch, tz, { hour: "2-digit", minute: "2-digit" });
export const dayMonth = (epoch: number, tz: string) => at(epoch, tz, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Дата YYYY-MM-DD в поясе организации, со сдвигом в днях */
export function dateIn(tz: string, shift = 0): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(Date.now() + shift * 86_400_000);
}
export const longDay = (date: string) =>
  new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${date}T00:00:00Z`));
export const shortDay = (date: string) =>
  new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(`${date}T00:00:00Z`));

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
export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
