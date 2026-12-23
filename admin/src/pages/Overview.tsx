import { ArrowRight, Bot, CalendarCheck2, CalendarClock, CalendarPlus, CalendarX2, Check, Coins, Headset, MessageCircle, Sparkles, WalletMinimal } from "lucide-react";
import { useState } from "react";
import { type Booking, type ConnectionsInfo, type Service, type Staff, useData } from "../api.ts";
import { BookingDialog } from "../BookingDialog.tsx";
import { BarList, ColumnChart, Tile } from "../charts.tsx";
import { DayBoard, useNow } from "../DayBoard.tsx";
import { capitalize, dateIn, dayMonth, longDay, money, num, plural, time, usd } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { CardHead, CountUp, Loaded, PageHead, Segmented } from "../ui.tsx";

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
  if (before === 0) return <>за прошлый период данных нет</>;
  const change = Math.round(((now - before) / before) * 100);
  if (change === 0) return <>как в прошлом периоде</>;
  return <><span className={change > 0 ? "up" : "down"}>{change > 0 ? "▲ +" : "▼ −"}{num(Math.abs(change))}%</span> к прошлому периоду</>;
}

export function Overview({ business, me }: PageProps) {
  const base = `/b/${business.id}`;
  const [days, setDays] = useState(30);
  const state = useData<OverviewData>(`${base}/overview?days=${days}`);
  const staff = useData<Staff[]>(`${base}/staff`);
  return (
    <>
      <PageHead title={business.name} text={capitalize(longDay(dateIn(business.timezone)))}><Clock tz={business.timezone} /></PageHead>
      <Setup base={base} hash={`#/b/${business.id}`} staff={staff.data} />
      <Today base={base} tz={business.timezone} staff={staff} onChanged={state.reload} />
      <div className="page-head" style={{ marginTop: 12 }}>
        <h2 style={{ fontSize: 20 }}>Показатели</h2>
        <Segmented label="Период" value={days} onChange={setDays} options={[[7, "7 дней"], [30, "30 дней"], [90, "90 дней"]]} />
      </div>
      <Loaded state={state} height={520}>
        {({ totals, days: series, services, staff: byStaff, assistant, errors }) => {
          const messages = assistant.model + assistant.fallback;
          const revenue = totals.revenue[0];
          return (
            <>
              <div className="tiles">
                <Tile icon={CalendarPlus} label="Новые записи" value={<CountUp value={totals.created} format={num} />} note={<Delta now={totals.created} before={totals.previous.created} />} trend={series.map((d) => d.confirmed + d.cancelled)} />
                <Tile icon={WalletMinimal} label="Визиты на сумму" value={<CountUp value={revenue?.total ?? 0} format={(n) => (revenue ? money(n, revenue.currency) : "0")} />}
                  note={totals.revenue.length > 1 ? `и ещё ${totals.revenue.slice(1).map((r) => money(r.total, r.currency)).join(", ")}` : "прошедшие визиты по ценам записи"} />
                <Tile icon={CalendarCheck2} label="Предстоящие записи" value={<CountUp value={totals.upcoming} format={num} />} note="на сейчас" />
                <Tile icon={CalendarX2} label="Отменены" value={<CountUp value={totals.cancelled} format={num} />} note={totals.created > 0 ? `${Math.round((totals.cancelled / totals.created) * 100)}% новых записей` : "отмен не было"} />
              </div>
              <ColumnChart title="Новые записи по дням" data={series} empty="За этот период записей не было. Они появятся, как только клиенты начнут писать боту."
                series={[{ key: "confirmed", name: "действуют", slot: 1 }, { key: "cancelled", name: "отменены", slot: 2 }]} />
              <div className="grid-2">
                <BarList title="Популярные услуги" unit="записей" data={services} empty="Записей ещё нет." />
                <BarList title="Записи по сотрудникам" unit="записей" data={byStaff} empty="Записей ещё нет." />
              </div>

              <h2 style={{ fontSize: 20, marginTop: 12 }}>Ассистент</h2>
              <div className="tiles">
                <Tile icon={MessageCircle} label="Сообщения текстом" value={<CountUp value={messages} format={num} />} note="нажатия кнопок не считаются" trend={series.map((d) => d.model + d.fallback)} />
                <Tile icon={Sparkles} label="Распознаны моделью" value={<CountUp value={messages > 0 ? Math.round((assistant.model / messages) * 100) : 0} format={(n) => `${n}%`} />} note={`без модели: ${num(assistant.fallback)}`} />
                <Tile icon={Headset} label="Переданы оператору" value={<CountUp value={assistant.operator} format={num} />} note="жалобы и сложные вопросы" />
                {assistant.own_cost_micro > 0 || !me.platform
                  ? <Tile icon={Coins} label="Расходы на своём ключе" value={usd(assistant.own_cost_micro / 1e6)} note={assistant.own_cost_micro > 0 ? "по данным сервиса моделей" : "используется общий ключ"} />
                  : <Tile icon={Coins} label="Расходы на модель" value={usd((assistant.cost_micro ?? 0) / 1e6)} note={assistant.model > 0 ? `${usd((assistant.cost_micro ?? 0) / 1e3 / assistant.model)} за 1000 сообщений` : "сообщений ещё не было"} />}
              </div>
              <div className="grid-wide">
                <ColumnChart title="Сообщения по дням" data={series} empty="За этот период сообщений не было."
                  series={[{ key: "model", name: "распознаны моделью", slot: 1 }, { key: "fallback", name: "без модели", slot: 2 }]} />
                <BarList title="О чём пишут" unit="сообщений" data={assistant.intents.map((i) => ({ name: INTENTS[i.intent] ?? i.intent, n: i.n }))} empty="Сообщений ещё нет." />
              </div>
              {errors.length > 0 && (
                <section className="card">
                  <CardHead title="Сбои" />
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
                </section>
              )}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function Clock({ tz }: { tz: string }) {
  return <span className="clock" aria-label="Местное время">{time(useNow(), tz)}</span>;
}

/** Что осталось сделать, чтобы бот начал записывать. Исчезает, когда всё готово. */
function Setup({ base, hash, staff }: { base: string; hash: string; staff: Staff[] | null }) {
  const services = useData<Service[]>(`${base}/services`);
  const connections = useData<ConnectionsInfo>(`${base}/connections`);
  if (!staff || !services.data || !connections.data) return null;
  const steps = [
    { title: "Услуги", todo: "Добавить услуги", done: services.data.some((s) => s.active), href: `${hash}/services` },
    { title: "Графики", todo: "Задать графики", done: staff.some((m) => m.active && m.hours.length > 0 && m.service_ids.length > 0), href: `${hash}/staff` },
    { title: "Бот", todo: "Подключить бота", done: connections.data.bot !== null, href: `${hash}/connections` },
    { title: "Модель", todo: "Добавить ключ модели", done: connections.data.model_ready, href: `${hash}/connections` },
  ];
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const length = 2 * Math.PI * 38;
  return (
    <section className="card setup" aria-label={`Готово ${done} из ${steps.length}`}>
      <svg className="ring" viewBox="0 0 92 92" aria-hidden>
        <circle cx="46" cy="46" r="38" />
        <circle className="fill" cx="46" cy="46" r="38" strokeDasharray={length} strokeDashoffset={length * (1 - done / steps.length)} />
        <text x="46" y="53" textAnchor="middle">{done}/{steps.length}</text>
      </svg>
      <div className="stack" style={{ gap: 14 }}>
        <h2>До запуска {plural(steps.length - done, "остался шаг", "осталось шага", "осталось шагов").replace(/^(\S+) (\S+) (.*)$/, "$2 $1 $3")}</h2>
        <div className="setup-steps">
          {steps.map((s) => s.done ? <span key={s.title}><Check size={18} />{s.title}</span> : <a key={s.title} href={s.href}>{s.todo}<ArrowRight size={18} /></a>)}
        </div>
      </div>
    </section>
  );
}

function Today(props: { base: string; tz: string; staff: ReturnType<typeof useData<Staff[]>>; onChanged: () => void }) {
  const today = dateIn(props.tz);
  const bookings = useData<Booking[]>(`${props.base}/bookings?from=${today}&to=${today}`);
  const [picked, setPicked] = useState<Booking | null>(null);
  const now = useNow();
  const active = (bookings.data ?? []).filter((b) => b.status === "confirmed");
  const next = active.find((b) => b.start_at > now);
  return (
    <section className="card">
      <CardHead icon={CalendarClock} title="Сегодня">
        <span className="muted">
          {active.length === 0 ? "записей пока нет" : plural(active.length, "запись", "записи", "записей")}
          {next && `, следующая в ${time(next.start_at, props.tz)}`}
        </span>
      </CardHead>
      <Loaded state={props.staff} height={160}>
        {(staff) => staff.length === 0
          ? <p className="muted"><Bot size={18} style={{ verticalAlign: "middle" }} /> Добавьте сотрудников, и здесь появится расписание дня.</p>
          : <DayBoard date={today} tz={props.tz} staff={staff} bookings={bookings.data ?? []} onPick={setPicked} />}
      </Loaded>
      {picked && <BookingDialog businessId={props.base.slice(3)} tz={props.tz} booking={picked} onClose={() => setPicked(null)} onChanged={() => { void bookings.reload(); props.onChanged(); }} />}
    </section>
  );
}
