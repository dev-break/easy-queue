import { STRINGS } from "./strings.ts";

// Всё, что не зависит от браузера: проверяется тестами.

export const LANGUAGES = [["ru", "Русский"], ["kk", "Қазақша"], ["uz", "O‘zbekcha"], ["en", "English"]] as const;
export type Locale = (typeof LANGUAGES)[number][0];
export type Text = keyof typeof STRINGS;

const isLocale = (v: unknown): v is Locale => LANGUAGES.some(([id]) => id === v);

/** Сначала выбор человека, затем первый знакомый язык из настроек браузера. Если ни один не подошёл, казахский. */
export function pickLocale(saved: string | null, preferred: readonly string[]): Locale {
  if (isLocale(saved)) return saved;
  return preferred.map((tag) => tag?.toLowerCase().split(/[-_]/)[0]).find(isLocale) ?? "kk";
}

const COLUMN = { kk: 0, uz: 1, en: 2 } as const;
export const translate = (text: Text, to: Locale): string => (to === "ru" ? text : STRINGS[text][COLUMN[to]]);

export type Value = string | number;
export const fill = (text: string, values: readonly Value[]) => text.replace(/\{(\d)\}/g, (_, i: string) => String(values[Number(i)] ?? ""));

/** Нужная форма слова из ключа вида «запись|записи|записей». */
export function pluralForm(text: Text, n: number, to: Locale): string {
  const forms = translate(text, to).split("|");
  const rule = new Intl.PluralRules(to === "ru" ? "ru" : "en").select(n);
  const index = to === "ru" ? (rule === "one" ? 0 : rule === "few" ? 1 : 2) : rule === "one" ? 0 : 1;
  return forms[index] ?? forms[0]!;
}

// Сервер отвечает по-русски. Сообщения с подставленными значениями узнаём по шаблону.
const TEMPLATES = [
  "Не длиннее {0} символов", "Не меньше {0}", "Не больше {0}",
  "Токен верный, но Telegram не принял адрес {0}. Нужен публичный адрес с https; на своём сервере его задаёт PUBLIC_URL.",
] as const satisfies readonly Text[];

export function serverText(message: string, to: Locale): string {
  if (to === "ru") return message;
  if (Object.hasOwn(STRINGS, message)) return translate(message as Text, to);
  for (const template of TEMPLATES) {
    const [before, after] = template.split("{0}") as [string, string];
    if (message.length > before.length + after.length && message.startsWith(before) && message.endsWith(after)) {
      return fill(translate(template, to), [message.slice(before.length, message.length - after.length)]);
    }
  }
  return message;
}
