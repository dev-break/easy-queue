import { type CSSProperties, useState } from "react";
import { messages } from "../../src/bot/texts.ts";
import type { BusinessConfig, CustomText } from "../../src/domain/config.ts";
import { LANGUAGES } from "./format.ts";
import { Mark } from "./Ornament.tsx";
import { Segmented } from "./ui.tsx";

type Locale = (typeof LANGUAGES)[number][0];
interface Line { me?: boolean; text: string; keys?: string[]; custom?: boolean }

const SAMPLE: Record<Locale, { service: string; person: string; when: string; phone: string; text: string }> = {
  ru: { service: "Консультация", person: "Айгуль", when: "пт 25.12, 15:00", phone: "+7 701 000 00 00", text: "Ответ клиента" },
  kk: { service: "Кеңес", person: "Айгүл", when: "жм 25.12, 15:00", phone: "+7 701 000 00 00", text: "Клиенттің жауабы" },
  uz: { service: "Konsultatsiya", person: "Aygul", when: "ju 25.12, 15:00", phone: "+998 90 000 00 00", text: "Mijozning javobi" },
  en: { service: "Consultation", person: "Aigul", when: "Fri 25.12, 15:00", phone: "+7 701 000 00 00", text: "Client’s answer" },
};

/** Разговор, который увидит клиент. Собран из тех же текстов, что использует бот. */
export function BotPreview({ name, config }: { name: string; config: Pick<BusinessConfig, "staffChoice" | "questions" | "texts"> }) {
  const [locale, setLocale] = useState<Locale>("ru");
  const t = messages[locale];
  const sample = SAMPLE[locale];
  const own = (key: CustomText) => config.texts[key]?.[locale]?.trim();
  const text = (key: Exclude<CustomText, "hello">) => ({ text: own(key) || t[key], custom: Boolean(own(key)) });

  const answers = config.questions.map((q) => ({ question: q.text[locale]?.trim() || q.text.ru?.trim() || "…", answer: q.type === "phone" ? sample.phone : sample.text, required: q.required }));
  const lines: Line[] = [
    { text: own("hello")?.replaceAll("{name}", name) || t.hello(name), custom: Boolean(own("hello")), keys: [t.book, t.my, t.services, t.operator] },
    { me: true, text: t.book },
    { ...text("chooseService"), keys: [sample.service] },
    { me: true, text: sample.service },
    ...(config.staffChoice === "ask" ? [{ ...text("chooseStaff"), keys: [text("anyStaff").text, sample.person] }, { me: true, text: sample.person }] : []),
    { text: t.chooseTime(sample.when.split(",")[0]!), keys: ["14:00", "14:30", "15:00", "15:30"] },
    { me: true, text: "15:00" },
    ...answers.flatMap((a) => [{ text: `${a.question}\n${t.answerPrompt}`, custom: true, ...(!a.required && { keys: [t.skip] }) }, { me: true, text: a.answer }]),
    { text: [t.confirmCreate, sample.service, sample.when, sample.person, ...answers.map((a) => `${a.question} ${a.answer}`)].join("\n"), keys: [t.yes, t.no] },
    { me: true, text: t.yes },
    { text: `${text("created").text}\n${sample.when} · ${sample.service} · ${sample.person}`, custom: text("created").custom },
  ];

  return (
    <aside className="preview" aria-label="Превью бота">
      <Segmented label="Язык превью" value={locale} onChange={setLocale} options={LANGUAGES.map(([id]) => [id, id.toUpperCase()] as const)} />
      <div className="phone">
        <div className="phone-screen">
          <div className="phone-head"><Mark size={36} /><div><b>{name}</b><small>бот</small></div></div>
          <div className="chat" key={locale} tabIndex={0}>
            {lines.map((l, i) => (
              // Ключ по месту в разговоре: правка текста не должна запускать появление заново.
              <div key={i} style={{ display: "contents" }}>
                <div className={`bubble${l.me ? " me" : ""}${l.custom ? " changed" : ""}`} style={{ "--i": i } as CSSProperties}>{l.text}</div>
                {l.keys && <div className="keys">{l.keys.map((k) => <span key={k}>{k}</span>)}</div>}
              </div>
            ))}
          </div>
        </div>
      </div>
      <p className="hint">Золотая рамка: ваши тексты и вопросы</p>
    </aside>
  );
}
