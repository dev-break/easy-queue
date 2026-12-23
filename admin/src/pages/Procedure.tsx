import { ChevronRight, CircleHelp, ListChecks, NotebookText, Plus, Trash2, Type } from "lucide-react";
import { type FormEvent, useState } from "react";
import { messages } from "../../../src/bot/texts.ts";
import type { BusinessConfig, CustomText, Question } from "../../../src/domain/config.ts";
import { api, useData } from "../api.ts";
import { BotPreview } from "../BotPreview.tsx";
import { LANGUAGES } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { Badge, CardHead, Field, Loaded, NumberField, PageHead, SaveBar, SelectField, Switch, useSubmit, useToast } from "../ui.tsx";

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
      <PageHead title="Бот и запись" text="Что бот говорит и о чём спрашивает. Превью меняется, пока вы печатаете" />
      <Loaded state={state} height={560}>{(c) => <ProcedureForm business={business} initial={c} />}</Loaded>
    </>
  );
}

function ProcedureForm({ business, initial }: { business: PageProps["business"]; initial: BusinessConfig }) {
  const [saved, setSaved] = useState<Draft>(initial);
  const [c, setC] = useState<Draft>(initial);
  const set = (patch: Partial<Draft>) => setC((v) => ({ ...v, ...patch }));
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const setQuestion = (i: number, patch: Partial<Question>) => set({ questions: c.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
  const fieldError = (prefix: string) => Object.entries(fields).find(([k]) => k === prefix || k.startsWith(`${prefix}.`))?.[1];

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      await api(`/b/${business.id}/config`, "PUT", c);
      setSaved(c);
      toast("Сохранено. Бот подхватит изменения в течение минуты.");
    });
  };
  return (
    <form className="with-preview" onSubmit={onSubmit}>
      <div className="stack">
      <section className="card form">
        <CardHead icon={NotebookText} title="Чем занимается организация" />
        <Field label="Описание для ассистента" error={fields.description}
          hint="Помогает понимать сообщения клиентов. Клиенты этот текст не видят, он отправляется поставщику модели.">
          {(id) => <textarea id={id} rows={3} value={c.description} onChange={(e) => set({ description: e.target.value })}
            placeholder="Например: стоматология, лечим взрослых и детей. «Чистка» означает профессиональную гигиену." />}
        </Field>
      </section>

      <section className="card form">
        <CardHead icon={ListChecks} title="Порядок записи" />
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
        <CardHead icon={CircleHelp} title="Вопросы клиенту" />
        <p className="hint">Бот задаст их перед подтверждением записи. Ответы видны в разделе «Записи» и не отправляются поставщику модели.</p>
        {c.questions.map((q, i) => (
          <fieldset className="question form" key={q.id}>
            <legend>Вопрос {i + 1}<button type="button" className="icon" aria-label={`Удалить вопрос ${i + 1}`} onClick={() => set({ questions: c.questions.filter((_, j) => j !== i) })}><Trash2 size={18} /></button></legend>
            <Translations value={q.text} onChange={(text) => setQuestion(i, { text })} placeholder={() => ""} error={fieldError(`questions.${i}.text`)}
              hint="Без перевода клиент увидит вопрос на русском." />
            <div className="cols">
              <SelectField label="Ответ" value={q.type} options={[["text", "Любой текст"], ["phone", "Телефон"]]} onChange={(v) => setQuestion(i, { type: v as Question["type"] })} />
              <Switch label="Обязательный" hint="Иначе вопрос можно пропустить." checked={q.required} onChange={(v) => setQuestion(i, { required: v })} />
            </div>
          </fieldset>
        ))}
        {c.questions.length < 5 && (
          <div><button type="button" onClick={() => set({ questions: [...c.questions, { id: Math.random().toString(36).slice(2, 10), type: "text", required: true, text: {} }] })}><Plus size={17} />Добавить вопрос</button></div>
        )}
      </section>

      <section className="card form">
        <CardHead icon={Type} title="Тексты бота" />
        <p className="hint">Пустое поле означает стандартный текст, он показан серым.</p>
        {TEXTS.map(({ key, label, hint }) => (
          <details key={key} className="text-item" open={Boolean(fieldError(`texts.${key}`))}>
            <summary><ChevronRight size={18} />{label}{Object.values(c.texts[key] ?? {}).some(Boolean) && <Badge kind="good">изменён</Badge>}</summary>
            <Translations value={c.texts[key] ?? {}} onChange={(t) => set({ texts: { ...c.texts, [key]: t } })} placeholder={(l) => standard(key, l)}
              error={fieldError(`texts.${key}`)} hint={hint} />
          </details>
        ))}
      </section>
      </div>
      <BotPreview name={business.name} config={c} />
      <SaveBar dirty={JSON.stringify(c) !== JSON.stringify(saved)} busy={busy} error={error} onReset={() => setC(saved)} />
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
