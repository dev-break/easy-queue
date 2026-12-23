import { ChevronRight, CircleHelp, LoaderCircle, ListChecks, NotebookText, Plus, RefreshCw, Sparkles, Trash2, Type } from "lucide-react";
import { type FormEvent, useState } from "react";
import { messages } from "../../../src/bot/texts.ts";
import type { BusinessConfig, CustomText, Question } from "../../../src/domain/config.ts";
import { api, useData } from "../api.ts";
import { BotPreview, type GreetingTexts } from "../BotPreview.tsx";
import type { PageProps } from "../main.tsx";
import { Badge, CardHead, Field, Loaded, NumberField, PageHead, SaveBar, SelectField, Switch, useSubmit, useToast } from "../ui.tsx";
import { LANGUAGES, locale, tr } from "../i18n.ts";

type Draft = Omit<BusinessConfig, "changeLeadMin"> & { changeLeadMin: number | null };
type Translation = Question["text"];

const TEXTS: { key: CustomText; label: string; hint?: string }[] = [
  { key: "hello", label: tr("Своё приветствие"), hint: tr("Заменит приветствие ассистента. {name} станет названием организации.") },
  { key: "chooseService", label: tr("Выбор услуги") },
  { key: "chooseStaff", label: tr("Выбор специалиста"), hint: tr("Например: «Какой нужен врач?» или «Выберите кабинет:»") },
  { key: "anyStaff", label: tr("Кнопка «любой специалист»") },
  { key: "created", label: tr("После записи"), hint: tr("Сюда можно добавить, что взять с собой и как подготовиться.") },
  { key: "operatorCalled", label: tr("Вопрос передан оператору") },
];

const standard = (key: CustomText, locale: (typeof LANGUAGES)[number][0]) =>
  key === "hello" ? messages[locale].hello("{name}") : messages[locale][key];

export function Procedure({ business }: PageProps) {
  const state = useData<BusinessConfig>(`/b/${business.id}/config`);
  return (
    <>
      <PageHead title={tr("Бот и запись")} text={tr("Что бот говорит и о чём спрашивает. Превью меняется, пока вы печатаете")} />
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
  const greeting = useData<{ texts: GreetingTexts | null; stale: boolean }>(`/b/${business.id}/greeting`);
  const setQuestion = (i: number, patch: Partial<Question>) => set({ questions: c.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
  const fieldError = (prefix: string) => Object.entries(fields).find(([k]) => k === prefix || k.startsWith(`${prefix}.`))?.[1];

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      await api(`/b/${business.id}/config`, "PUT", c);
      const described = c.description !== saved.description;
      setSaved(c);
      toast(tr("Сохранено. Бот подхватит изменения в течение минуты."));
      // Новое описание меняет и приветствие. Без ключа модели оно просто останется прежним.
      if (described) await api(`/b/${business.id}/greeting`, "POST").then(greeting.reload, () => undefined);
    });
  };
  return (
    <form className="with-preview" onSubmit={onSubmit}>
      <div className="stack">
      <section className="card form">
        <CardHead icon={NotebookText} title={tr("Чем занимается организация")} />
        <Field label={tr("Описание для ассистента")} error={fields.description}
          hint={tr("Помогает понимать сообщения клиентов. Клиенты этот текст не видят, он отправляется поставщику модели.")}>
          {(id) => <textarea id={id} rows={3} value={c.description} onChange={(e) => set({ description: e.target.value })}
            placeholder={tr("Например: стоматология, лечим взрослых и детей. «Чистка» означает профессиональную гигиену.")} />}
        </Field>
      </section>

      <section className="card form">
        <CardHead icon={ListChecks} title={tr("Порядок записи")} />
        <SelectField label={tr("Специалист")} value={c.staffChoice} onChange={(v) => set({ staffChoice: v as Draft["staffChoice"] })}
          options={[["ask", tr("Клиент выбирает сам")], ["auto", tr("Назначать первого свободного")]]}
          hint={tr("Специалистом может быть и кабинет, бокс или оборудование.")} />
        <Switch label={tr("Клиент может перенести запись")} checked={c.allowReschedule} onChange={(v) => set({ allowReschedule: v })} />
        <Switch label={tr("Клиент может отменить запись")} checked={c.allowCancel} onChange={(v) => set({ allowCancel: v })} />
        {(c.allowReschedule || c.allowCancel) && (
          <NumberField label={tr("Менять запись не позже чем за")} suffix={tr("минут до начала")} value={c.changeLeadMin} onChange={(v) => set({ changeLeadMin: v })}
            error={fields.changeLeadMin} hint={tr("0: в любой момент до начала. 1440: за сутки. Позже бот предложит написать оператору.")} />
        )}
      </section>

      <section className="card form">
        <CardHead icon={CircleHelp} title={tr("Вопросы клиенту")} />
        <p className="hint">{tr("Бот задаст их перед подтверждением записи. Ответы видны в разделе «Записи» и не отправляются поставщику модели.")}</p>
        {c.questions.map((q, i) => (
          <fieldset className="question form" key={q.id}>
            <legend>{tr("Вопрос {0}", i + 1)}<button type="button" className="icon" aria-label={tr("Удалить вопрос {0}", i + 1)} onClick={() => set({ questions: c.questions.filter((_, j) => j !== i) })}><Trash2 size={18} /></button></legend>
            <Translations value={q.text} onChange={(text) => setQuestion(i, { text })} placeholder={() => ""} error={fieldError(`questions.${i}.text`)}
              hint={tr("Без перевода клиент увидит вопрос на русском.")} />
            <div className="cols">
              <SelectField label={tr("Ответ")} value={q.type} options={[["text", tr("Любой текст")], ["phone", tr("Телефон")]]} onChange={(v) => setQuestion(i, { type: v as Question["type"] })} />
              <Switch label={tr("Обязательный")} hint={tr("Иначе вопрос можно пропустить.")} checked={q.required} onChange={(v) => setQuestion(i, { required: v })} />
            </div>
          </fieldset>
        ))}
        {c.questions.length < 5 && (
          <div><button type="button" onClick={() => set({ questions: [...c.questions, { id: Math.random().toString(36).slice(2, 10), type: "text", required: true, text: {} }] })}><Plus size={17} />{tr("Добавить вопрос")}</button></div>
        )}
      </section>

      <Greeting businessId={business.id} state={greeting} replaced={Boolean(c.texts.hello?.ru?.trim())} />

      <section className="card form">
        <CardHead icon={Type} title={tr("Тексты бота")} />
        <p className="hint">{tr("Пустое поле означает стандартный текст, он показан серым.")}</p>
        {TEXTS.map(({ key, label, hint }) => (
          <details key={key} className="text-item" open={Boolean(fieldError(`texts.${key}`))}>
            <summary><ChevronRight size={18} />{label}{Object.values(c.texts[key] ?? {}).some(Boolean) && <Badge kind="good">{tr("изменён")}</Badge>}</summary>
            <Translations value={c.texts[key] ?? {}} onChange={(t) => set({ texts: { ...c.texts, [key]: t } })} placeholder={(l) => standard(key, l)}
              error={fieldError(`texts.${key}`)} hint={hint} />
          </details>
        ))}
      </section>
      </div>
      <BotPreview name={business.name} config={c} greeting={greeting.data?.texts ?? null} />
      <SaveBar dirty={JSON.stringify(c) !== JSON.stringify(saved)} busy={busy} error={error} onReset={() => setC(saved)} />
    </form>
  );
}

function Greeting(props: { businessId: string; state: ReturnType<typeof useData<{ texts: GreetingTexts | null; stale: boolean }>>; replaced: boolean }) {
  const { busy, error, submit } = useSubmit();
  const toast = useToast();
  const texts = props.state.data?.texts;
  return (
    <section className="card form">
      <CardHead icon={Sparkles} title={tr("Приветствие от ассистента")}>
        <button type="button" disabled={busy} onClick={() => submit(async () => {
          await api(`/b/${props.businessId}/greeting`, "POST");
          await props.state.reload();
          toast(tr("Готово, бот уже здоровается по-новому."));
        })}>{busy ? <LoaderCircle size={17} className="spin" /> : <RefreshCw size={17} />}{texts ? tr("Написать заново") : tr("Написать")}</button>
      </CardHead>
      <p className="hint">{tr("Модель пишет его по описанию и услугам, сразу на четырёх языках. Перед текстом бот здоровается с клиентом по имени.")}</p>
      {props.state.data && (texts
        ? <p className="greeting-text">{texts[locale] ?? texts.ru ?? Object.values(texts)[0]}</p>
        : <p className="muted">{tr("Пока не написано: бот напишет его при первом клиенте или по кнопке выше.")}</p>)}
      {props.replaced && <p className="hint">{tr("Сейчас на русском вместо него показывается ваш текст из раздела «Тексты бота».")}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </section>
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
