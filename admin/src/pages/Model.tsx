import { Cpu, KeyRound, SlidersHorizontal } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api, useData } from "../api.ts";
import { ModelPicker } from "../ModelPicker.tsx";
import { SecretField } from "../SecretField.tsx";
import { Loaded, NumberField, PageHead, SaveBar, Section, Switch, useSubmit, useToast } from "../ui.tsx";
import { tr } from "../i18n.ts";

interface Settings { enabled: boolean; model: string; timeoutMs: number | null; limitPerClient: number | null; limitPerBusiness: number | null }
interface ModelInfo { settings: Settings; service: string; key_hint: string | null }

export function Model() {
  const state = useData<ModelInfo>("/platform/model");
  return (
    <>
      <PageHead title={tr("Модель")} text={tr("Понимает свободный текст клиентов. Цены и время бот всегда берёт из вашей базы")} />
      <Loaded state={state} height={480}>
        {(info) => (
          <div>
            <Section icon={KeyRound} title={tr("Общий ключ API")} text={tr("Им пользуются все организации, у которых нет своего ключа. Хранится зашифрованным, прочитать его обратно нельзя.")}>
              {!info.key_hint && <p className="notice" style={{ display: "block" }}>{tr("Общего ключа пока нет. Боты организаций без своего ключа отвечают только кнопками.")}</p>}
              <SecretField label={tr("Ключ API")} path="/platform/api-key" field="key" saved={info.key_hint} placeholder="sk-or-…"
                hint={tr("Ключ сервиса {0}.", info.service)}
                submitText={tr("Сохранить ключ")} savedText={tr("Ключ сохранён, боты уже используют его.")} removeAction={tr("Удалить")}
                removeTitle={tr("Удалить общий ключ?")} removeText={tr("Боты всех организаций без своего ключа перейдут на кнопки.")} onDone={state.reload} />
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
      toast(s.enabled ? tr("Общая модель: {0}.", s.model) : tr("Модель выключена, боты работают на кнопках."));
      await reload();
    });
  };
  return (
    <form onSubmit={onSubmit}>
      <Section icon={Cpu} title={tr("Общая модель")} text={tr("Справа в списке примерная цена 1000 сообщений. Перед сменой проверьте модель на четырёх языках.")}>
        <ModelPicker value={s.model} saved={info.settings.model} onChange={(model) => set({ model })} service={info.service}
          testPath="/platform/model/test" canTest={info.key_hint !== null} error={fields.model} />
      </Section>
      <Section icon={SlidersHorizontal} title={tr("Работа и ограничения")} text={tr("Защита от лишних расходов. Сверх лимита бот отвечает кнопками.")}>
        <Switch label={tr("Распознавать сообщения моделью")} checked={s.enabled} onChange={(v) => set({ enabled: v })}
          hint={tr("Если выключить, все боты останутся на кнопках, а тему сообщения определят по ключевым словам.")} />
        <div className="cols">
          <NumberField label={tr("Ждать ответа")} suffix={tr("мс")} value={s.timeoutMs} onChange={(v) => set({ timeoutMs: v })} error={fields.timeoutMs} hint={tr("Дольше бот не ждёт и переходит на кнопки.")} />
          <NumberField label={tr("На клиента в сутки")} suffix={tr("сообщ.")} value={s.limitPerClient} onChange={(v) => set({ limitPerClient: v })} error={fields.limitPerClient} />
          <NumberField label={tr("На организацию в сутки")} suffix={tr("сообщ.")} value={s.limitPerBusiness} onChange={(v) => set({ limitPerBusiness: v })} error={fields.limitPerBusiness} hint={tr("Не действует, если у организации свой ключ.")} />
        </div>
      </Section>
      <SaveBar dirty={JSON.stringify(s) !== JSON.stringify(info.settings)} busy={busy} error={error} onReset={() => setS(info.settings)} />
    </form>
  );
}
