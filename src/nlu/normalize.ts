import { isValidDate, parseTime } from "../domain/time.ts";
import { detectLanguage } from "./rules.ts";
import type { Locale, ModelOutput, NluRequest, Understanding } from "./types.ts";

/** Отбрасывает всё, чего нет в справочнике предприятия или что не является датой и временем. */
export function normalize(output: ModelOutput, request: NluRequest): Understanding {
  const date = (value: string | null) => (value && isValidDate(value) ? value : null);
  const time = (value: string | null) => (value ? parseTime(value) : null);
  // В русском и английском нет букв ә, ғ, қ, ў и других: «Динараға» не повод переходить на русский.
  const foreign = /[әіңғүұқөһўҳ]/iu.test(request.text) && (output.language === "ru" || output.language === "en");
  const language = foreign ? detectLanguage(request.text) : output.language;
  return {
    intent: output.intent,
    language,
    serviceId: request.services.some((s) => s.id === output.service_id) ? output.service_id : null,
    staffId: request.staff.some((s) => s.id === output.staff_id) ? output.staff_id : null,
    date: date(output.date),
    time: time(output.time),
    timeFrom: time(output.time_from),
    timeTo: time(output.time_to),
    currentBookingDate: date(output.current_booking_date),
    phrase: safePhrase(output.reply, language ?? request.currentLanguage),
  };
}

// Факты сообщает сервер. Фразу, где модель утверждает, что запись уже сделана или время свободно, не показываем.
const CLAIMS =
  /запис(?:ал|ан|ыва[ею]|ываю)|запиш[еу]|заброн|закреп|подтвержд|отменил|перен[её]с(?:ла|ли)?(?!\p{L})|свободн|жаздым|жазып қо|жаза(?:мыз|мын)|раста(?:й|ды)|босат|бос уақыт|yozdim|yozib qo.?y|yozaman|yozamiz|belgilad|tasdiql|bekor qildi|bo.?sh vaqt|book you|booked|reserve|lock in|confirm|available|cancell?ed|rescheduled/iu;

/** Модель изредка отвечает не на том языке. Для каждого языка есть надёжный признак в самих буквах. */
export function looksLike(text: string, locale: Locale): boolean {
  const cyrillic = /[а-яё]/iu.test(text);
  const kazakh = /[әіңғүұқөһ]/iu.test(text);
  if (locale === "ru") return cyrillic && !kazakh;
  if (locale === "kk") return kazakh;
  return !cyrillic && !kazakh;
}

export function safePhrase(text: string | null, locale: Locale): string | null {
  const phrase = text?.trim().replace(/\s+/g, " ") ?? "";
  if (phrase.length < 3 || phrase.length > 160 || !looksLike(phrase, locale)) return null;
  return /[\d@<>?]|https?:|www\./i.test(phrase) || CLAIMS.test(phrase) ? null : phrase;
}
