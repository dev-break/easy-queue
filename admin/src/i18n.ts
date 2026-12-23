import { Fragment, type ReactNode, createElement } from "react";
import { fill, type Locale, pickLocale, pluralForm as formFor, serverText, type Text, translate, type Value } from "./translate.ts";

export { LANGUAGES, type Locale, type Text } from "./translate.ts";

const KEY = "eq-locale";
function savedLocale(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

/** Язык определяется один раз при загрузке, поэтому переводить можно и в константах модулей. */
export const locale: Locale = pickLocale(savedLocale(), typeof navigator === "undefined" ? [] : (navigator.languages ?? [navigator.language]));

export function changeLocale(next: Locale): void {
  if (next === locale) return;
  try { localStorage.setItem(KEY, next); } catch { /* хранилище запрещено: язык не запомнится */ }
  location.reload();
}

/** Перевод на выбранный язык: tr("Удалить вопрос {0}", 2) */
export const tr = (text: Text, ...values: Value[]): string => fill(translate(text, locale), values);

/** То же, но на место {0} встаёт элемент: ссылка, выделенное число. */
export function trx(text: Text, ...nodes: ReactNode[]): ReactNode {
  return translate(text, locale).split(/\{(\d)\}/).map((part, i) => createElement(Fragment, { key: i }, i % 2 ? nodes[Number(part)] : part));
}

export const fromServer = (message: string): string => serverText(message, locale);
export const pluralForm = (text: Text, n: number): string => formFor(text, n, locale);
