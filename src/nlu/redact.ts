/**
 * Скрывает то, что можно надёжно узнать по форме: почту, ссылки, ники, телефоны, карты, ИИН и ПИНФЛ.
 * Имена в свободном тексте так не распознать; это ограничение описано в README.
 */
export function redact(text: string): string {
  return text
    .replace(/[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu, "[email]")
    .replace(/(?:https?:\/\/|www\.|t\.me\/)\S+/giu, "[link]")
    .replace(/(^|[^\p{L}\d])@[a-z]\w{3,}/giu, "$1[username]")
    .replace(/\+?\d(?:[\s().-]{0,3}\d){8,}/g, (match) => {
      // «24.12.2026 15» тоже похоже на номер: дату оставляем, остаток проверяем отдельно.
      const date = /^(?:\d{1,2}[.-]\d{1,2}[.-]\d{4}|\d{4}-\d{2}-\d{2})(?!\d)/.exec(match)?.[0];
      if (date) return date + redact(match.slice(date.length));
      return match.replace(/\D/g, "").length >= 12 ? "[number]" : "[phone]";
    });
}
