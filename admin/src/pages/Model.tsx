import { Cpu, KeyRound, SlidersHorizontal } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api, useData } from "../api.ts";
import { ModelPicker } from "../ModelPicker.tsx";
import { SecretField } from "../SecretField.tsx";
import { Loaded, NumberField, PageHead, SaveBar, Section, Switch, useSubmit, useToast } from "../ui.tsx";

interface Settings { enabled: boolean; model: string; timeoutMs: number | null; limitPerClient: number | null; limitPerBusiness: number | null }
interface ModelInfo { settings: Settings; service: string; key_hint: string | null }

export function Model() {
  const state = useData<ModelInfo>("/platform/model");
  return (
    <>
      <PageHead title="Модель" text="Понимает свободный текст клиентов. Цены и время бот всегда берёт из вашей базы" />
      <Loaded state={state} height={480}>
        {(info) => (
          <div>
            <Section icon={KeyRound} title="Общий ключ API" text="Им пользуются все организации, у которых нет своего ключа. Хранится зашифрованным, прочитать его обратно нельзя.">
              {!info.key_hint && <p className="notice" style={{ display: "block" }}>Общего ключа пока нет. Боты организаций без своего ключа отвечают только кнопками.</p>}
              <SecretField label="Ключ API" path="/platform/api-key" field="key" saved={info.key_hint} placeholder="sk-or-…"
                hint={`Ключ сервиса ${info.service}.`}
                submitText="Сохранить ключ" savedText="Ключ сохранён, боты уже используют его." removeAction="Удалить"
                removeTitle="Удалить общий ключ?" removeText="Боты всех организаций без своего ключа перейдут на кнопки." onDone={state.reload} />
            </Section>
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
    <form onSubmit={onSubmit}>
      <Section icon={Cpu} title="Общая модель" text="Справа в списке примерная цена 1000 сообщений. Перед сменой проверьте модель на четырёх языках.">
        <ModelPicker value={s.model} saved={info.settings.model} onChange={(model) => set({ model })} service={info.service}
          testPath="/platform/model/test" canTest={info.key_hint !== null} error={fields.model} />
      </Section>
      <Section icon={SlidersHorizontal} title="Работа и ограничения" text="Защита от лишних расходов. Сверх лимита бот отвечает кнопками.">
        <Switch label="Распознавать сообщения моделью" checked={s.enabled} onChange={(v) => set({ enabled: v })}
          hint="Если выключить, все боты останутся на кнопках, а тему сообщения определят по ключевым словам." />
        <div className="cols">
          <NumberField label="Ждать ответа" suffix="мс" value={s.timeoutMs} onChange={(v) => set({ timeoutMs: v })} error={fields.timeoutMs} hint="Дольше бот не ждёт и переходит на кнопки." />
          <NumberField label="На клиента в сутки" suffix="сообщ." value={s.limitPerClient} onChange={(v) => set({ limitPerClient: v })} error={fields.limitPerClient} />
          <NumberField label="На организацию в сутки" suffix="сообщ." value={s.limitPerBusiness} onChange={(v) => set({ limitPerBusiness: v })} error={fields.limitPerBusiness} hint="Не действует, если у организации свой ключ." />
        </div>
      </Section>
      <SaveBar dirty={JSON.stringify(s) !== JSON.stringify(info.settings)} busy={busy} error={error} onReset={() => setS(info.settings)} />
    </form>
  );
}
