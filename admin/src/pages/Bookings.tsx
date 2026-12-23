import { CalendarRange, ChevronLeft, ChevronRight, Rows3 } from "lucide-react";
import { useState } from "react";
import { type Booking, type Staff, useData } from "../api.ts";
import { BookingDialog } from "../BookingDialog.tsx";
import { DayBoard } from "../DayBoard.tsx";
import { capitalize, dateIn, localTime, longDay, money, plural, shiftDate, time } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { Badge, Empty, Loaded, PageHead, Segmented, SelectField, TextField } from "../ui.tsx";

export function Bookings({ business }: PageProps) {
  const [view, setView] = useState<"day" | "list">("day");
  return (
    <>
      <PageHead title="Записи">
        <Segmented label="Вид" value={view} onChange={setView} options={[["day", <><CalendarRange size={17} />День</>], ["list", <><Rows3 size={17} />Список</>]]} />
      </PageHead>
      {view === "day" ? <Day business={business} /> : <List business={business} />}
    </>
  );
}

function Day({ business }: Pick<PageProps, "business">) {
  const tz = business.timezone;
  const today = dateIn(tz);
  const [date, setDate] = useState(today);
  const [picked, setPicked] = useState<Booking | null>(null);
  const state = useData<Booking[]>(`/b/${business.id}/bookings?from=${date}&to=${date}`);
  const staff = useData<Staff[]>(`/b/${business.id}/staff`);
  const count = (state.data ?? []).filter((b) => b.status === "confirmed").length;
  return (
    <section className="card">
      <div className="card-head">
        <div><h2 style={{ fontSize: 19 }}>{capitalize(longDay(date))}</h2><p className="muted">{count === 0 ? "Записей нет" : plural(count, "запись", "записи", "записей")}</p></div>
        <div className="day-nav">
          {date !== today && <button type="button" className="quiet" onClick={() => setDate(today)}>Сегодня</button>}
          <button type="button" className="icon" aria-label="Предыдущий день" onClick={() => setDate(shiftDate(date, -1))}><ChevronLeft size={22} /></button>
          <input type="date" aria-label="День" value={date} style={{ width: 160 }} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <button type="button" className="icon" aria-label="Следующий день" onClick={() => setDate(shiftDate(date, 1))}><ChevronRight size={22} /></button>
        </div>
      </div>
      <Loaded state={staff} height={220}>
        {(members) => <div className={state.loading ? "stale" : undefined}><DayBoard key={date} date={date} tz={tz} staff={members} bookings={state.data ?? []} onPick={setPicked} /></div>}
      </Loaded>
      {state.error && <p className="error-text" role="alert">{state.error}</p>}
      {picked && <BookingDialog businessId={business.id} tz={tz} booking={picked} onClose={() => setPicked(null)} onChanged={state.reload} />}
    </section>
  );
}

function List({ business }: Pick<PageProps, "business">) {
  const tz = business.timezone;
  const [from, setFrom] = useState(dateIn(tz));
  const [to, setTo] = useState(dateIn(tz, 6));
  const [staff, setStaff] = useState("");
  const [showCancelled, setShowCancelled] = useState(false);
  const [picked, setPicked] = useState<{ booking: Booking; cancelling: boolean } | null>(null);
  const state = useData<Booking[]>(`/b/${business.id}/bookings?from=${from}&to=${to}`);

  return (
    <>
      <div className="cols filters">
        <TextField label="С" type="date" value={from} onChange={(v) => { if (v) { setFrom(v); if (v > to) setTo(v); } }} />
        <TextField label="По" type="date" value={to} onChange={(v) => { if (v) { setTo(v); if (v < from) setFrom(v); } }} />
        <SelectField label="Сотрудник" value={staff} onChange={setStaff}
          options={[["", "Все"], ...[...new Set((state.data ?? []).map((b) => b.staff))].map((s) => [s, s] as const)]} />
        <SelectField label="Показывать" value={showCancelled ? "all" : "active"} onChange={(v) => setShowCancelled(v === "all")}
          options={[["active", "Только действующие"], ["all", "Вместе с отменёнными"]]} />
      </div>
      <Loaded state={state} height={360}>
        {(all) => {
          const shown = all.filter((b) => (!staff || b.staff === staff) && (showCancelled || b.status === "confirmed"));
          const days = [...new Set(shown.map((b) => localTime(b.start_at, tz).date))].map((day) => [day, shown.filter((b) => localTime(b.start_at, tz).date === day)] as const);
          if (shown.length === 0) return <section className="card"><Empty title="За эти дни записей нет">Выберите другой период или дождитесь первых клиентов.</Empty></section>;
          return days.map(([day, bookings]) => (
            <section className="card" key={day}>
              <div className="card-head">
                <h2>{capitalize(longDay(day))}</h2>
                <span className="muted">{plural(bookings.filter((b) => b.status === "confirmed").length, "запись", "записи", "записей")}</span>
              </div>
              <table className="bookings cards-on-phone">
                <thead><tr><th>Время</th><th>Услуга</th><th>Клиент</th><th className="num">Цена</th><th /></tr></thead>
                <tbody>{bookings.map((b) => (
                  <tr key={b.id} className={b.status === "cancelled" ? "off" : undefined}>
                    <td className="nowrap"><b>{time(b.start_at, tz)}</b>–{time(b.end_at, tz)}</td>
                    <td>{b.service}<small>{b.staff}</small></td>
                    <td>{b.client ?? "Без имени"}{b.answers.map((a) => <small key={a.question}>{a.question} {a.answer}</small>)}</td>
                    <td className="num">{money(b.price, b.currency)}</td>
                    <td className="row-actions">
                      {b.status === "cancelled" ? <Badge kind="off">отменена</Badge>
                        : b.start_at * 1000 > Date.now() && <button type="button" className="quiet danger" onClick={() => setPicked({ booking: b, cancelling: true })}>Отменить</button>}
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </section>
          ));
        }}
      </Loaded>
      {picked && <BookingDialog businessId={business.id} tz={tz} booking={picked.booking} cancelling={picked.cancelling} onClose={() => setPicked(null)} onChanged={state.reload} />}
    </>
  );
}
