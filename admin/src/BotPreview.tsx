import { type CSSProperties, type ReactNode, useState } from "react";
import { messages } from "../../src/bot/texts.ts";
import type { BusinessConfig, CustomText } from "../../src/domain/config.ts";
import { Mark } from "./Logo.tsx";
import { Segmented } from "./ui.tsx";
import { LANGUAGES, type Locale, locale as current, tr } from "./i18n.ts";

export type GreetingTexts = Partial<Record<Locale, string>>;
type Key = string | { text: string; style: "primary" | "success" };
interface Line { me?: boolean; body: ReactNode; keys?: Key[][]; custom?: boolean }

const SAMPLE: Record<Locale, { client: string; ask: string; service: string; person: string; day: string; phrase: string; phone: string; text: string }> = {
  ru: { client: "Мадина", ask: "Хочу на консультацию в пятницу после обеда", service: "Консультация", person: "Айгуль", day: "пятница, 25 декабря", phrase: "Отлично, подберём время для консультации.", phone: "+7 701 000 00 00", text: "Ответ клиента" },
  kk: { client: "Мадина", ask: "Жұмаға түстен кейін кеңеске жазылғым келеді", service: "Кеңес", person: "Айгүл", day: "25 желтоқсан, жұма", phrase: "Жақсы, кеңеске уақыт таңдайық.", phone: "+7 701 000 00 00", text: "Клиенттің жауабы" },
  uz: { client: "Madina", ask: "Juma kuni tushdan keyin konsultatsiyaga yozilmoqchiman", service: "Konsultatsiya", person: "Aygul", day: "25-dekabr, juma", phrase: "Yaxshi, konsultatsiya uchun vaqt tanlaymiz.", phone: "+998 90 000 00 00", text: "Mijozning javobi" },
  en: { client: "Madina", ask: "I’d like a consultation on Friday afternoon", service: "Consultation", person: "Aigul", day: "Friday, 25 December", phrase: "Great, let’s find a time for your consultation.", phone: "+7 701 000 00 00", text: "Client’s answer" },
};

/** Разговор, который увидит клиент. Собран из тех же текстов, что использует бот. */
export function BotPreview({ name, config, greeting }: { name: string; config: Pick<BusinessConfig, "questions" | "texts">; greeting: GreetingTexts | null }) {
  const [locale, setLocale] = useState<Locale>(current);
  const t = messages[locale];
  const s = SAMPLE[locale];
  const own = (key: CustomText) => config.texts[key]?.[locale]?.trim();
  const answers = config.questions.map((q) => ({
    question: q.text[locale]?.trim() || q.text.ru?.trim() || "…", answer: q.type === "phone" ? s.phone : s.text, required: q.required, phone: q.type === "phone",
  }));
  const card = (withPrice: boolean, extra?: ReactNode) => (
    <blockquote>
      <b>{s.service}</b>{"\n"}📅 {s.day}{"\n"}🕒 <b>15:00</b>–16:00{"\n"}👤 {s.person}{withPrice && "\n💳 7\u00a0000\u00a0₸"}{extra}
    </blockquote>
  );
  const hello = own("hello")?.replaceAll("{name}", name);
  const lines: Line[] = [
    { body: hello || <>👋 <b>{t.greet(s.client)}</b>{"\n\n"}{greeting?.[locale] ?? t.hello(name)}</>, custom: Boolean(hello), keys: [[t.toMenu]] },
    { me: true, body: s.ask },
    { body: <><i>{s.phrase}</i>{"\n\n"}🕒 <b>{t.chooseTime(s.day)}</b></>, keys: [["14:00", "14:30", "15:00", "15:30"], [t.back, t.toMenu]] },
    { me: true, body: "15:00" },
    ...answers.flatMap((a): Line[] => [
      { body: <>✏️ <b>{a.question}</b>{"\n"}{a.phone ? t.phonePrompt : <i>{t.answerPrompt}</i>}</>, custom: true, keys: [...(a.phone ? [[{ text: t.sharePhone, style: "primary" as const }]] : []), ...(a.required ? [] : [[t.skip]])] },
      { me: true, body: a.answer },
    ]),
    { body: <><b>{t.confirmCreate}</b>{card(true, answers.map((a) => <span key={a.question}>{"\n"}✏️ {a.question} <b>{a.answer}</b></span>))}</>, keys: [[{ text: t.yes, style: "success" }], [t.otherTime, t.no]] },
    { me: true, body: t.yes },
    { body: <>🎉 <b>{own("created") || t.created}</b>{card(true)}</>, custom: Boolean(own("created")), keys: [[t.my, t.toMenu]] },
  ];

  return (
    <aside className="preview" aria-label={tr("Превью бота")}>
      <Segmented label={tr("Язык превью")} value={locale} onChange={setLocale} options={LANGUAGES.map(([id]) => [id, id.toUpperCase()] as const)} />
      <div className="phone">
        <div className="phone-screen">
          <div className="phone-head"><Mark size={36} /><div><b>{name}</b><small>{tr("бот")}</small></div></div>
          <div className="chat" key={locale} tabIndex={0}>
            {lines.map((l, i) => (
              // Ключ по месту в разговоре: правка текста не должна запускать появление заново.
              <div key={i} style={{ display: "contents" }}>
                <div className={`bubble${l.me ? " me" : ""}${l.custom ? " changed" : ""}`} style={{ "--i": i } as CSSProperties}>{l.body}</div>
                {l.keys && l.keys.length > 0 && (
                  <div className="keys">{l.keys.map((row, r) => (
                    <div key={r}>{row.map((k) => typeof k === "string" ? <span key={k}>{k}</span> : <span key={k.text} className={k.style}>{k.text}</span>)}</div>
                  ))}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <p className="hint">{tr("Золотая рамка: ваши тексты и вопросы. В настоящем чате бот убирает прошлые шаги, остаются только итоги.")}</p>
    </aside>
  );
}
