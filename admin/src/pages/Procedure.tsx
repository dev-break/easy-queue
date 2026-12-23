import { type FormEvent, useState } from "react";
import { messages } from "../../../src/bot/texts.ts";
import type { BusinessConfig, CustomText, Question } from "../../../src/domain/config.ts";
import { api, useData } from "../api.ts";
import { LANGUAGES } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { Field, Loaded, NumberField, PageHead, SelectField, Switch, useSubmit, useToast } from "../ui.tsx";

type Draft = Omit<BusinessConfig, "changeLeadMin"> & { changeLeadMin: number | null };
type Translation = Question["text"];

const TEXTS: { key: CustomText; label: string; hint?: string }[] = [
  { key: "hello", label: "Приветствие", hint: "{name} заменится названием организации." },
  { key: "chooseService", label: "Выбор услуги" },
  { key: "chooseStaff", label: "Выбор специалиста", hint: "Например: «Какой нужен врач?» или «Выберите кабинет:»" },
  { key: "anyStaff", label: "Кнопка «любой специалист»" },
  { key: "created", label: "После записи", hint: "Сюда можно добавить, что взять с собой и как подготовиться." },
  { key: "operatorCalled", label: "Вопрос передан оператору" },
];

const standard = (key: CustomText, locale: (typeof LANGUAGES)[number][0]) =>
  key === "hello" ? messages[locale].hello("{name}") : messages[locale][key];

export function Procedure({ business }: PageProps) {
  const state = useData<BusinessConfig>(`/b/${business.id}/config`);
  return (
    <>
      <PageHead title="Бот и запись" />
      <Loaded state={state}>{(c) => <ProcedureForm businessId={business.id} initial={c} />}</Loaded>
    </>
  );
}

function ProcedureForm({ businessId, initial }: { businessId: string; initial: BusinessConfig }) {
  const [c, setC] = useState<Draft>(initial);
  const set = (patch: Partial<Draft>) => setC((v) => ({ ...v, ...patch }));
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const setQuestion = (i: number, patch: Partial<Question>) => set({ questions: c.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
  const fieldError = (prefix: string) => Object.entries(fields).find(([k]) => k === prefix || k.startsWith(`${prefix}.`))?.[1];

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      await api(`/b/${businessId}/config`, "PUT", c);
      toast("Сохранено. Бот подхватит изменения в течение минуты.");
    });
  };
  return (
    <form className="stack narrow" onSubmit={onSubmit}>
      <section className="card form">
        <h2>Чем занимается организация</h2>
        <Field label="Описание для ассистента" error={fields.description}
          hint="Помогает понимать сообщения клиентов. Клиенты этот текст не видят, он отправляется поставщику модели.">
          {(id) => <textarea id={id} rows={3} value={c.description} onChange={(e) => set({ description: e.target.value })}
            placeholder="Например: стоматология, лечим взрослых и детей. «Чистка» означает профессиональную гигиену." />}
        </Field>
      </section>

      <section className="card form">
        <h2>Порядок записи</h2>
        <SelectField label="Специалист" value={c.staffChoice} onChange={(v) => set({ staffChoice: v as Draft["staffChoice"] })}
          options={[["ask", "Клиент выбирает сам"], ["auto", "Назначать первого свободного"]]}
          hint="Специалистом может быть и кабинет, бокс или оборудование." />
        <Switch label="Клиент может перенести запись" checked={c.allowReschedule} onChange={(v) => set({ allowReschedule: v })} />
        <Switch label="Клиент может отменить запись" checked={c.allowCancel} onChange={(v) => set({ allowCancel: v })} />
        {(c.allowReschedule || c.allowCancel) && (
          <NumberField label="Менять запись не позже чем за" suffix="минут до начала" value={c.changeLeadMin} onChange={(v) => set({ changeLeadMin: v })}
            error={fields.changeLeadMin} hint="0: в любой момент до начала. 1440: за сутки. Позже бот предложит написать оператору." />
        )}
      </section>

      <section className="card form">
        <h2>Вопросы клиенту</h2>
        <p className="hint">Бот задаст их перед подтверждением записи. Ответы видны в разделе «Записи» и не отправляются поставщику модели.</p>
        {c.questions.map((q, i) => (
          <fieldset className="question form" key={q.id}>
            <legend>Вопрос {i + 1}</legend>
            <Translations value={q.text} onChange={(text) => setQuestion(i, { text })} placeholder={() => ""} error={fieldError(`questions.${i}.text`)}
              hint="Без перевода клиент увидит вопрос на русском." />
            <div className="cols">
              <SelectField label="Ответ" value={q.type} options={[["text", "Любой текст"], ["phone", "Телефон"]]} onChange={(v) => setQuestion(i, { type: v as Question["type"] })} />
              <Switch label="Обязательный" hint="Иначе вопрос можно пропустить." checked={q.required} onChange={(v) => setQuestion(i, { required: v })} />
            </div>
            <div><button type="button" className="quiet danger" style={{ marginLeft: -8 }} onClick={() => set({ questions: c.questions.filter((_, j) => j !== i) })}>Удалить вопрос</button></div>
          </fieldset>
        ))}
        {c.questions.length < 5 && (
          <div><button type="button" onClick={() => set({ questions: [...c.questions, { id: Math.random().toString(36).slice(2, 10), type: "text", required: true, text: {} }] })}>Добавить вопрос</button></div>
        )}
      </section>

      <section className="card form">
        <h2>Тексты бота</h2>
        <p className="hint">Пустое поле означает стандартный текст, он показан серым.</p>
        {TEXTS.map(({ key, label, hint }) => (
          <details key={key} className="text-item" open={Boolean(fieldError(`texts.${key}`))}>
            <summary>{label}{Object.values(c.texts[key] ?? {}).some(Boolean) && <span className="badge good">изменён</span>}</summary>
            <Translations value={c.texts[key] ?? {}} onChange={(t) => set({ texts: { ...c.texts, [key]: t } })} placeholder={(l) => standard(key, l)}
              error={fieldError(`texts.${key}`)} hint={hint} />
          </details>
        ))}
      </section>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div><button className="primary" disabled={busy}>Сохранить</button></div>
    </form>
  );
}

function Translations(props: {
  value: Translation; onChange: (v: Translation) => void; placeholder: (locale: (typeof LANGUAGES)[number][0]) => string; hint?: string; error?: string;
}) {
  return (
    <div className={props.error ? "translations invalid" : "translations"}>
      {LANGUAGES.map(([locale, name]) => (
        <Field key={locale} label={name}>
          {(id) => <textarea id={id} rows={2} value={props.value[locale] ?? ""} placeholder={props.placeholder(locale)}
            onChange={(e) => props.onChange({ ...props.value, [locale]: e.target.value })} />}
        </Field>
      ))}
      {props.error ? <p className="error-text">{props.error}</p> : props.hint && <p className="hint">{props.hint}</p>}
    </div>
  );
}
