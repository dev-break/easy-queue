import { useState } from "react";
import { useData } from "../api.ts";
import { BarList, ColumnChart, Tile } from "../charts.tsx";
import { dayMonth, money, num, plural, usd } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { Loaded, PageHead } from "../ui.tsx";

interface OverviewData {
  totals: {
    created: number; cancelled: number; previous: { created: number; cancelled: number };
    revenue: { currency: string; total: number }[]; upcoming: number;
  };
  days: { day: string; confirmed: number; cancelled: number; model: number; fallback: number }[];
  services: { name: string; n: number }[];
  staff: { name: string; n: number }[];
  assistant: { model: number; fallback: number; operator: number; intents: { intent: string; n: number }[]; tokens?: number; cost_micro?: number; own_cost_micro: number };
  errors: { code: string; detail: string | null; n: number; last_at: number }[];
}

const INTENTS: Record<string, string> = {
  book: "Записаться", reschedule: "Перенести", cancel: "Отменить", my_bookings: "Мои записи", services: "Услуги и цены",
  business_info: "Адрес и контакты", greeting: "Приветствие", operator: "Оператор", unclear: "Непонятно",
};
const ERRORS: Record<string, string> = {
  llm_outage: "Модель не ответила, бот перешёл на кнопки",
  llm_bad_output: "Модель ответила неправильно, бот перешёл на кнопки",
  update_failed: "Сбой при обработке сообщения",
  webhook_failed: "Сбой при приёме сообщения",
  operator_forward_failed: "Не удалось передать вопрос оператору",
  operator_reply_failed: "Не удалось доставить ответ оператора",
  cancel_notice_failed: "Не удалось сообщить клиенту об отмене",
};

function Delta({ now, before }: { now: number; before: number }) {
  if (before === 0) return <>нет данных за прошлый период</>;
  const change = Math.round(((now - before) / before) * 100);
  if (change === 0) return <>как в прошлом периоде</>;
  return <><span className={change > 0 ? "up" : "down"}>{change > 0 ? "▲ +" : "▼ −"}{num(Math.abs(change))}%</span> к прошлому периоду</>;
}

export function Overview({ business, me }: PageProps) {
  const [days, setDays] = useState(30);
  const state = useData<OverviewData>(`/b/${business.id}/overview?days=${days}`);
  return (
    <>
      <PageHead title="Аналитика">
        <div className="segmented" role="group" aria-label="Период">
          {[7, 30, 90].map((d) => <button key={d} type="button" aria-pressed={d === days} onClick={() => setDays(d)}>{d} дней</button>)}
        </div>
      </PageHead>
      <Loaded state={state}>
        {({ totals, days: series, services, staff, assistant, errors }) => {
          const messages = assistant.model + assistant.fallback;
          return (
            <div className="stack">
              <div className="tiles">
                <Tile label="Новые записи" value={num(totals.created)} note={<Delta now={totals.created} before={totals.previous.created} />} />
                <Tile label="Отменены" value={num(totals.cancelled)} note={totals.created > 0 ? `${Math.round((totals.cancelled / totals.created) * 100)}% новых записей` : undefined} />
                <Tile label="Визиты на сумму" value={totals.revenue[0] ? money(totals.revenue[0].total, totals.revenue[0].currency) : "0"}
                  note={totals.revenue.length > 1 ? `и ещё ${totals.revenue.slice(1).map((r) => money(r.total, r.currency)).join(", ")}` : "по ценам записи, прошедшие визиты"} />
                <Tile label="Предстоящие записи" value={num(totals.upcoming)} note="на сейчас" />
              </div>
              <ColumnChart title="Новые записи по дням" data={series} empty="За этот период записей не было."
                series={[{ key: "confirmed", name: "действуют", slot: 1 }, { key: "cancelled", name: "отменены", slot: 2 }]} />
              <div className="grid-2">
                <BarList title="Популярные услуги" unit="записей" data={services} empty="Записей ещё нет." />
                <BarList title="Записи по сотрудникам" unit="записей" data={staff} empty="Записей ещё нет." />
              </div>

              <h2>ИИ-ассистент</h2>
              <div className="tiles">
                <Tile label="Сообщения текстом" value={num(messages)} note="нажатия кнопок не считаются" />
                <Tile label="Распознаны моделью" value={messages > 0 ? `${Math.round((assistant.model / messages) * 100)}%` : "0%"} note={`без модели: ${num(assistant.fallback)}`} />
                <Tile label="Переданы оператору" value={num(assistant.operator)} />
                {assistant.own_cost_micro > 0 && <Tile label="Расходы на своём ключе" value={usd(assistant.own_cost_micro / 1e6)} note="по данным сервиса моделей" />}
                {me.platform && (
                  <Tile label="Расходы платформы на модель" value={usd((assistant.cost_micro ?? 0) / 1e6)}
                    note={`${num(assistant.tokens ?? 0)} токенов${assistant.model > 0 && assistant.own_cost_micro === 0 ? `, ${usd((assistant.cost_micro ?? 0) / 1e3 / assistant.model)} за 1000 сообщений` : ""}`} />
                )}
              </div>
              <div className="grid-2">
                <ColumnChart title="Сообщения по дням" data={series} empty="За этот период сообщений не было."
                  series={[{ key: "model", name: "распознаны моделью", slot: 1 }, { key: "fallback", name: "без модели", slot: 2 }]} />
                <BarList title="О чём пишут" unit="сообщений" data={assistant.intents.map((i) => ({ name: INTENTS[i.intent] ?? i.intent, n: i.n }))} empty="Сообщений ещё нет." />
              </div>
              <section className="card">
                <h2>Сбои</h2>
                {errors.length === 0 ? <p className="muted">За этот период сбоев не было.</p> : (
                  <div className="table-wrap"><table>
                    <thead><tr><th>Что случилось</th><th className="num">Сколько раз</th><th className="num">Последний раз</th></tr></thead>
                    <tbody>{errors.map((e) => (
                      <tr key={e.code + e.detail}>
                        <td>{ERRORS[e.code] ?? e.code}{me.platform && e.detail && <small>{e.detail}</small>}</td>
                        <td className="num">{plural(e.n, "раз", "раза", "раз")}</td>
                        <td className="num">{dayMonth(e.last_at, business.timezone)}</td>
                      </tr>
                    ))}</tbody>
                  </table></div>
                )}
              </section>
            </div>
          );
        }}
      </Loaded>
    </>
  );
}
