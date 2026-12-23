/** Готовая разметка Telegram. Обычная строка разметкой не считается и всегда экранируется. */
export class Html {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
}

export type Text = string | Html;

export const toHtml = (text: Text): string =>
  text instanceof Html ? text.value : text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** html`<b>${имя}</b>`: всё подставленное экранируется, поэтому имя клиента не может сломать разметку. */
export function html(strings: TemplateStringsArray, ...values: (Text | number)[]): Html {
  return new Html(strings.reduce((out, s, i) => out + (i > 0 ? toHtml(typeof values[i - 1] === "number" ? String(values[i - 1]) : (values[i - 1] as Text)) : "") + s, ""));
}

/** Склеивает строки сообщения, пропуская пустые места. "" оставляет пустую строку. */
export const lines = (...parts: (Text | null | undefined | false)[]): Html =>
  new Html(parts.filter((p): p is Text => p !== null && p !== undefined && p !== false).map(toHtml).join("\n"));
