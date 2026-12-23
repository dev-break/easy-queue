import type { Intent, Locale, Understanding } from "./types.ts";

/**
 * Запасной разбор по ключевым словам, когда модель недоступна. Он определяет только тему,
 * а услугу, день и время клиент выбирает кнопками. Порядок важен: «отменить запись» содержит «запись».
 */
const RULES: [Intent, RegExp][] = [
  ["operator", /оператор|администратор|менеджер|человек|жалоб|шағым|адаммен|shikoyat|operator|administrator|шикоят|\bhuman\b|complain|manager/iu],
  ["reschedule", /перен[её]с|перенос|перезапис|ауыстыр|көшір|ko['‘’ʻ`]?chir|кўчир|boshqa vaqt|reschedul|\bmove\b/iu],
  ["cancel", /отмен|болдырма|бас тарт|жою|bekor|бекор|cancel/iu],
  ["my_bookings", /мо[ияёе]\s+запис|когда я записан|жазылуларым|жазбаларым|yozuvlarim|mening yozuv|ёзувларим|\bmy (booking|appointment)/iu],
  ["services", /цен[аыу]|сколько стоит|прайс|услуг|баға|қанша тұрады|қызмет|narx|qancha turadi|xizmat|нарх|хизмат|\bprice|how much|\bcost|services/iu],
  ["business_info", /адрес|где вы|телефон|график|мекенжай|қайда|manzil|qayerda|манзил|address|where are you|phone/iu],
  ["book", /запис|запиш|свободн|жазыл|жазып|бос уақыт|yozil|yozib|bo['‘’ʻ`]?sh vaqt|ёзил|\bbook|appointment|\bfree\b/iu],
];

const WORDS: Record<Locale, RegExp> = {
  ru: /(?<!\p{L})(хочу|можно|запис\p{L}*|запиш\p{L}*|отмен\p{L}*|перенес\p{L}*|сколько|стоит|завтра|сегодня|на|в|мне|меня|здравствуйте|привет|спасибо|цен\p{L}*|когда|где|есть|и|не)(?!\p{L})/giu,
  kk: /(?<!\p{L})(жаз\p{L}*|ертен|бугин|уакыт|канша|саламатсы\p{L}*|салем|рахмет|керек|маган|болдыр\p{L}*|ауыстыр\p{L}*|кайда|бар ма|erten|bugin|zhaz\p{L}*|jaz\p{L}*|salem|rahmet|qashan|uaqyt)(?!\p{L})/giu,
  uz: /(?<!\p{L})(yoz\p{L}*|ertaga|bugun|soat|kerak|qancha|salom|assalomu|rahmat|bekor|narx\p{L}*|qayerda|menga|bormi|qachon\p{L}*|xizmat\p{L}*|kuni|эртага|бугун|соат|керак|канча|салом|рахмат|бекор|нарх\p{L}*|ёз\p{L}*)(?!\p{L})/giu,
  en: /(?<!\p{L})(i|you|the|a|to|for|at|is|are|my|me|want|would|like|can|please|book|cancel|move|how|much|when|where|today|tomorrow|hello|hi|hey|thanks|thank|appointment|price)(?!\p{L})/giu,
};

/** Определяет язык без модели. null: по тексту не понять, например «15:00» или «маникюр». */
export function detectLanguage(text: string): Locale | null {
  // Буквы, которых нет в других языках бота.
  if (/[ўҳ]/iu.test(text)) return "uz";
  if (/[әңөұүһі]/iu.test(text)) return "kk";
  if (/\b\w*[og]['‘’ʻ`]\w*/iu.test(text) && !/\b(go|do|who|so)['’]\w/iu.test(text)) return "uz";
  const plain = text.replaceAll(/қ/giu, "к").replaceAll(/ғ/giu, "г");
  const scores = (Object.keys(WORDS) as Locale[])
    .map((locale) => ({ locale, n: plain.match(WORDS[locale])?.length ?? 0 }))
    .sort((a, b) => b.n - a.n);
  return scores[0]!.n > scores[1]!.n ? scores[0]!.locale : null;
}

export function understandByRules(text: string): Understanding {
  return {
    intent: RULES.find(([, re]) => re.test(text))?.[0] ?? "unclear",
    language: detectLanguage(text),
    serviceId: null,
    staffId: null,
    date: null,
    time: null,
    timeFrom: null,
    timeTo: null,
    currentBookingDate: null,
    phrase: null,
  };
}
