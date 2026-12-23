import { Bot, Cpu, Headset, KeyRound, Link2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { api, type ConnectionsInfo, useData } from "../api.ts";
import { dayMonth } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { ModelPicker } from "../ModelPicker.tsx";
import { SecretField } from "../SecretField.tsx";
import { Badge, Loaded, PageHead, SaveBar, Section, useSubmit, useToast } from "../ui.tsx";
import { tr, trx } from "../i18n.ts";

export function Connections({ business }: PageProps) {
  const base = `/b/${business.id}`;
  const state = useData<ConnectionsInfo>(`${base}/connections`);
  return (
    <>
      <PageHead title={tr("Подключения")} text={tr("Бот, операторы и ключ модели")} />
      <Loaded state={state} height={480}>
        {(d) => (
          <div>
            <Section icon={Bot} title={tr("Бот в Telegram")} text={trx("Создайте бота в {0} командой /newbot и вставьте токен. Остальное настроится само.", <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a>)}
              badge={!d.bot ? <Badge kind="warn">{tr("не подключён")}</Badge> : d.bot.webhook?.ok ? <Badge kind="good">{tr("работает")}</Badge> : <Badge kind="warn">{tr("сообщения не приходят")}</Badge>}>
              {d.bot && (
                <div>
                  <a className="button" href={`https://t.me/${d.bot.username}`} target="_blank" rel="noreferrer"><Link2 size={17} />@{d.bot.username}</a>
                  {!d.bot.webhook?.ok && <p className="hint" style={{ marginTop: 10 }}>{tr("Telegram отправляет сообщения бота на другой адрес. Сохраните токен ещё раз, чтобы вернуть их сюда.")}</p>}
                  {d.bot.webhook?.last_error && <p className="hint" style={{ marginTop: 10 }}>{tr("Последняя ошибка доставки:")} {d.bot.webhook.last_error_at && `${dayMonth(d.bot.webhook.last_error_at, business.timezone)}, `}{d.bot.webhook.last_error}</p>}
                </div>
              )}
              <SecretField label={tr("Токен бота")} path={`${base}/bot`} field="token" saved={d.bot?.token_hint ?? null} placeholder="123456789:AAE…"
                hint={tr("Хранится зашифрованным, прочитать его обратно нельзя.")}
                submitText={tr("Подключить бота")} savedText={tr("Бот подключён и уже отвечает.")} removeAction={tr("Отключить")}
                removeTitle={tr("Отключить бота?")} removeText={tr("Бот перестанет отвечать клиентам, группу операторов придётся подключить заново. Записи и услуги сохранятся.")} onDone={state.reload} />
            </Section>
            <Operators base={base} connected={d.operators} botReady={d.bot !== null} botName={d.bot?.username ?? ""} reload={state.reload} />
            <Section icon={KeyRound} title={tr("Ключ модели")} text={d.api_key_hint
              ? tr("Организация платит за модель сама. Общий ключ не используется.")
              : tr("Можно указать свой ключ: тогда расходы и выбор модели переходят к вам.")}
              badge={d.model_ready ? <Badge kind="good">{d.api_key_hint ? tr("свой ключ") : tr("общий ключ")}</Badge> : <Badge kind="warn">{tr("ключа нет, бот работает на кнопках")}</Badge>}>
              <SecretField label={tr("Ключ API")} path={`${base}/api-key`} field="key" saved={d.api_key_hint} placeholder="sk-or-…"
                hint={d.api_key_hint ? tr("Ключ сервиса {0}.", d.service) : tr("Ключ сервиса {0}. Сейчас выбрана общая модель {1}.", d.service, d.shared_model)} submitText={tr("Сохранить ключ")} savedText={tr("Ключ сохранён, бот уже использует его.")} removeAction={tr("Удалить")}
                removeTitle={tr("Удалить свой ключ?")} removeText={tr("Бот вернётся к общему ключу и общей модели.")} onDone={state.reload} />
            </Section>
            {d.api_key_hint && <OwnModel key={d.own_model ?? d.shared_model} base={base} data={d} reload={state.reload} />}
          </div>
        )}
      </Loaded>
    </>
  );
}

function Operators(props: { base: string; connected: boolean; botReady: boolean; botName: string; reload: () => Promise<void> }) {
  const [code, setCode] = useState<string | null>(null);
  const { busy, error, submit } = useSubmit();
  const toast = useToast();
  return (
    <Section icon={Headset} title={tr("Группа операторов")} text={tr("Сюда бот пересылает жалобы и сложные вопросы. Ответ на сообщение бота уходит клиенту, ответ /close завершает разговор.")}
      badge={props.connected ? <Badge kind="good">{tr("подключена")}</Badge> : <Badge kind="off">{tr("не подключена")}</Badge>}>
      {!props.botReady && <p className="muted">{tr("Сначала подключите бота.")}</p>}
      {code && (
        <ol className="steps">
          <li>{tr("Добавьте {0} в группу операторов.", `@${props.botName}`)}</li>
          <li>{tr("Отправьте в группу:")} <code className="secret">/operators {code}</code></li>
          <li>{tr("Бот ответит, что группа подключена.")} <button type="button" className="quiet" onClick={() => void props.reload()}><RefreshCw size={15} />{tr("Обновить статус")}</button></li>
        </ol>
      )}
      {code && <p className="hint">{tr("Код действует один час и только один раз.")}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" disabled={busy || !props.botReady} onClick={() => submit(async () => setCode((await api<{ code: string }>(`${props.base}/operators/code`, "POST")).code))}>
          {props.connected ? tr("Подключить другую группу") : tr("Подключить группу")}
        </button>
        {props.connected && (
          <button type="button" className="quiet danger" disabled={busy} onClick={() => submit(async () => {
            await api(`${props.base}/operators`, "DELETE");
            toast(tr("Группа отключена. Вместо оператора бот предложит позвонить."));
            await props.reload();
          })}>{tr("Отключить")}</button>
        )}
      </div>
    </Section>
  );
}

function OwnModel({ base, data, reload }: { base: string; data: ConnectionsInfo; reload: () => Promise<void> }) {
  const saved = data.own_model ?? data.shared_model;
  const [model, setModel] = useState(saved);
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      void submit(async () => { await api(`${base}/model`, "PUT", { model }); toast(tr("Бот использует {0}.", model)); await reload(); });
    }}>
      <Section icon={Cpu} title={tr("Своя модель")} text={tr("Работает на вашем ключе.")}>
      <ModelPicker value={model} saved={saved} onChange={setModel} service={data.service} testPath={`${base}/model/test`} canTest error={fields.model} />
      </Section>
      <SaveBar dirty={model !== saved} busy={busy} error={error} onReset={() => setModel(saved)} />
    </form>
  );
}
