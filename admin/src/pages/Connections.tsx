import { useState } from "react";
import { api, useData } from "../api.ts";
import { dayMonth } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { ModelPicker } from "../ModelPicker.tsx";
import { SecretField } from "../SecretField.tsx";
import { Badge, Loaded, PageHead, useSubmit, useToast } from "../ui.tsx";

interface ConnectionsData {
  bot: { username: string | null; token_hint: string; webhook: { ok: boolean; pending: number; last_error: string | null; last_error_at: number | null } | null } | null;
  operators: boolean;
  api_key_hint: string | null;
  own_model: string | null;
  shared_model: string;
  service: string;
}

export function Connections({ business }: PageProps) {
  const base = `/b/${business.id}`;
  const state = useData<ConnectionsData>(`${base}/connections`);
  return (
    <>
      <PageHead title="Подключения" />
      <Loaded state={state}>
        {(d) => (
          <div className="stack narrow">
            <section className="card form">
              <h2>Бот в Telegram</h2>
              {d.bot && (
                <div>
                  <p><a href={`https://t.me/${d.bot.username}`} target="_blank" rel="noreferrer">@{d.bot.username}</a>{" "}
                    {d.bot.webhook?.ok ? <Badge kind="good">работает</Badge> : <Badge kind="warn">сообщения не приходят</Badge>}</p>
                  {!d.bot.webhook?.ok && <p className="hint">Telegram отправляет сообщения бота на другой адрес. Сохраните токен ещё раз, чтобы вернуть их сюда.</p>}
                  {d.bot.webhook?.last_error && <p className="hint">Последняя ошибка доставки{d.bot.webhook.last_error_at ? `, ${dayMonth(d.bot.webhook.last_error_at, business.timezone)}` : ""}: {d.bot.webhook.last_error}</p>}
                </div>
              )}
              <SecretField label="Токен бота" path={`${base}/bot`} field="token" saved={d.bot?.token_hint ?? null} placeholder="123456789:AAE…"
                hint={<>Создайте бота в <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> командой /newbot и вставьте токен. Остальное настроится само.</>}
                submitText="Подключить бота" savedText="Бот подключён и уже отвечает." removeAction="Отключить"
                removeTitle="Отключить бота?" removeText="Бот перестанет отвечать клиентам, группу операторов придётся подключить заново. Записи и услуги сохранятся." onDone={state.reload} />
            </section>
            <Operators base={base} connected={d.operators} botReady={d.bot !== null} botName={d.bot?.username ?? ""} reload={state.reload} />
            <section className="card form">
              <h2>Модель</h2>
              <p className="muted">{d.api_key_hint
                ? "Организация платит за модель сама, со своего ключа. Общий ключ не используется."
                : `Используются общий ключ платформы и модель ${d.shared_model}. Можно указать свой ключ, тогда модель выбираете вы.`}</p>
              <SecretField label="Ключ API" path={`${base}/api-key`} field="key" saved={d.api_key_hint} placeholder="sk-or-…"
                hint={`Ключ сервиса ${d.service}.`} submitText="Сохранить ключ" savedText="Ключ сохранён, бот уже использует его." removeAction="Удалить"
                removeTitle="Удалить свой ключ?" removeText="Бот вернётся к общему ключу и общей модели." onDone={state.reload} />
            </section>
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
    <section className="card form">
      <h2>Группа операторов {props.connected && <Badge kind="good">подключена</Badge>}</h2>
      <p className="muted">Сюда бот пересылает жалобы и сложные вопросы. Ответ на сообщение бота уходит клиенту, ответ /close завершает разговор.</p>
      {!props.botReady && <p className="hint">Сначала подключите бота.</p>}
      {code && (
        <ol className="steps">
          <li>Добавьте @{props.botName} в группу операторов.</li>
          <li>Отправьте в группу: <code className="secret">/operators {code}</code></li>
          <li>Бот ответит, что группа подключена. <button type="button" className="quiet" onClick={() => void props.reload()}>Обновить статус</button></li>
        </ol>
      )}
      {code && <p className="hint">Код действует один час и только один раз.</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" disabled={busy || !props.botReady} onClick={() => submit(async () => setCode((await api<{ code: string }>(`${props.base}/operators/code`, "POST")).code))}>
          {props.connected ? "Подключить другую группу" : "Подключить группу"}
        </button>
        {props.connected && (
          <button type="button" className="quiet danger" disabled={busy} onClick={() => submit(async () => {
            await api(`${props.base}/operators`, "DELETE");
            toast("Группа отключена. Вместо оператора бот предложит позвонить.");
            await props.reload();
          })}>Отключить</button>
        )}
      </div>
    </section>
  );
}

function OwnModel({ base, data, reload }: { base: string; data: ConnectionsData; reload: () => Promise<void> }) {
  const saved = data.own_model ?? data.shared_model;
  const [model, setModel] = useState(saved);
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  return (
    <form className="card form" onSubmit={(e) => {
      e.preventDefault();
      void submit(async () => { await api(`${base}/model`, "PUT", { model }); toast(`Бот использует ${model}.`); await reload(); });
    }}>
      <h2>Своя модель</h2>
      <ModelPicker value={model} saved={saved} onChange={setModel} service={data.service} testPath={`${base}/model/test`} canTest error={fields.model} />
      {error && <p className="error-text" role="alert">{error}</p>}
      <div><button className="primary" disabled={busy || model === saved}>Сохранить модель</button></div>
    </form>
  );
}
