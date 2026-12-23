/** Работа с местным временем предприятия. Даты: 'YYYY-MM-DD', моменты: секунды Unix. */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string): Intl.DateTimeFormat {
  let f = formatters.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timezone, f);
  }
  return f;
}

export interface LocalTime {
  date: string;
  /** минуты от полуночи */
  minutes: number;
}

export function toLocal(epoch: number, timezone: string): LocalTime {
  const p: Record<string, string> = {};
  for (const { type, value } of formatter(timezone).formatToParts(epoch * 1000)) p[type] = value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

function offsetSeconds(epoch: number, timezone: string): number {
  const { date, minutes } = toLocal(epoch, timezone);
  return Date.parse(`${date}T00:00:00Z`) / 1000 + minutes * 60 - Math.floor(epoch / 60) * 60;
}

export function toEpoch(date: string, minutes: number, timezone: string): number {
  const asUtc = Date.parse(`${date}T00:00:00Z`) / 1000 + minutes * 60;
  // Второй проход нужен рядом с переводом часов.
  const guess = asUtc - offsetSeconds(asUtc, timezone);
  return asUtc - offsetSeconds(guess, timezone);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** 1 = понедельник, 7 = воскресенье */
export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}

export function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
}

export function parseTime(value: string): number | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function formatMinutes(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
