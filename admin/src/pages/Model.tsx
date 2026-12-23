import { type FormEvent, useState } from "react";
import { api, useData } from "../api.ts";
import { ModelPicker } from "../ModelPicker.tsx";
import { SecretField } from "../SecretField.tsx";
import { Loaded, NumberField, PageHead, Switch, useSubmit, useToast } from "../ui.tsx";

interface Settings { enabled: boolean; model: string; timeoutMs: number | null; limitPerClient: number | null; limitPerBusiness: number | null }
interface ModelInfo { settings: Settings; service: string; key_hint: string | null }

export function Model() {
  const state = useData<ModelInfo>("/platform/model");
  return (
    <>
      <PageHead title="Модель" />
      <Loaded state={state}>
        {(info) => (
          <div className="stack narrow">
            {!info.key_hint && <p className="notice">Общего ключа пока нет. Боты организаций без своего ключа отвечают только кнопками.</p>}
            <section className="card form">
              <h2>Общий ключ API</h2>
              <p className="muted">Им пользуются все организации, у которых нет своего ключа.</p>
              <SecretField label="Ключ API" path="/platform/api-key" field="key" saved={info.key_hint} placeholder="sk-or-…"
                hint={`Ключ сервиса ${info.service}. Хранится зашифрованным, прочитать его обратно нельзя.`}
                submitText="Сохранить ключ" savedText="Ключ сохранён, боты уже используют его." removeAction="Удалить"
                removeTitle="Удалить общий ключ?" removeText="Боты всех организаций без своего ключа перейдут на кнопки." onDone={state.reload} />
            </section>
            <ModelForm key={info.settings.model} info={info} reload={state.reload} />
          </div>
        )}
      </Loaded>
    </>
  );
}

function ModelForm({ info, reload }: { info: ModelInfo; reload: () => Promise<void> }) {
  const [s, setS] = useState(info.settings);
  const set = (patch: Partial<Settings>) => setS((v) => ({ ...v, ...patch }));
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      await api("/platform/model", "PUT", s);
      toast(s.enabled ? `Общая модель: ${s.model}.` : "Модель выключена, боты работают на кнопках.");
      await reload();
    });
  };
  return (
    <form className="stack" onSubmit={onSubmit}>
      <section className="card form">
        <h2>Общая модель</h2>
        <ModelPicker value={s.model} saved={info.settings.model} onChange={(model) => set({ model })} service={info.service}
          testPath="/platform/model/test" canTest={info.key_hint !== null} error={fields.model} />
      </section>
      <section className="card form">
        <h2>Работа и ограничения</h2>
        <Switch label="Распознавать сообщения моделью" checked={s.enabled} onChange={(v) => set({ enabled: v })}
          hint="Если выключить, все боты останутся на кнопках, а тему сообщения определят по ключевым словам." />
        <div className="cols">
          <NumberField label="Ждать ответа" suffix="мс" value={s.timeoutMs} onChange={(v) => set({ timeoutMs: v })} error={fields.timeoutMs} hint="Дольше бот не ждёт и переходит на кнопки." />
          <NumberField label="На клиента в сутки" suffix="сообщ." value={s.limitPerClient} onChange={(v) => set({ limitPerClient: v })} error={fields.limitPerClient} />
          <NumberField label="На организацию в сутки" suffix="сообщ." value={s.limitPerBusiness} onChange={(v) => set({ limitPerBusiness: v })} error={fields.limitPerBusiness} hint="Не действует, если у организации свой ключ." />
        </div>
      </section>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div><button className="primary" disabled={busy}>Сохранить</button></div>
    </form>
  );
}
