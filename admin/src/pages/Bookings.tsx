import { useState } from "react";
import { api, useData } from "../api.ts";
import { at, dateIn, longDay, money, plural, time } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { Badge, Confirm, Loaded, PageHead, SelectField, TextField, useToast } from "../ui.tsx";

interface Booking {
  id: number; start_at: number; end_at: number; status: "confirmed" | "cancelled";
  price: number; currency: string; service: string; staff: string; client: string | null;
  answers: { question: string; answer: string }[];
}

export function Bookings({ business }: PageProps) {
  const tz = business.timezone;
  const [from, setFrom] = useState(dateIn(tz));
  const [to, setTo] = useState(dateIn(tz, 6));
  const [staff, setStaff] = useState("");
  const [showCancelled, setShowCancelled] = useState(false);
  const [cancelling, setCancelling] = useState<Booking | null>(null);
  const state = useData<Booking[]>(`/b/${business.id}/bookings?from=${from}&to=${to}`);
  const toast = useToast();
  const setRange = (a: number, b: number) => { setFrom(dateIn(tz, a)); setTo(dateIn(tz, b)); };

  return (
    <>
      <PageHead title="Записи">
        <button type="button" onClick={() => setRange(0, 0)}>Сегодня</button>
        <button type="button" onClick={() => setRange(0, 6)}>Неделя вперёд</button>
        <button type="button" onClick={() => setRange(-30, -1)}>Прошлые 30 дней</button>
      </PageHead>
      <div className="cols filters">
        <TextField label="С" type="date" value={from} onChange={(v) => { if (v) { setFrom(v); if (v > to) setTo(v); } }} />
        <TextField label="По" type="date" value={to} onChange={(v) => { if (v) { setTo(v); if (v < from) setFrom(v); } }} />
        <SelectField label="Сотрудник" value={staff} onChange={setStaff}
          options={[["", "Все"], ...[...new Set((state.data ?? []).map((b) => b.staff))].map((s) => [s, s] as const)]} />
        <SelectField label="Показывать" value={showCancelled ? "all" : "active"} onChange={(v) => setShowCancelled(v === "all")}
          options={[["active", "Только действующие"], ["all", "Вместе с отменёнными"]]} />
      </div>
      <Loaded state={state}>
        {(all) => {
          const shown = all.filter((b) => (!staff || b.staff === staff) && (showCancelled || b.status === "confirmed"));
          const dayOf = (b: Booking) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(b.start_at * 1000);
          const days = [...new Set(shown.map(dayOf))].map((day) => [day, shown.filter((b) => dayOf(b) === day)] as const);
          if (shown.length === 0) return <p className="muted">За эти дни записей нет.</p>;
          return (
            <div className="stack">
              {days.map(([day, bookings]) => (
                <section className="card" key={day}>
                  <h2>{longDay(day)} <span className="muted">· {plural(bookings.filter((b) => b.status === "confirmed").length, "запись", "записи", "записей")}</span></h2>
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
                            : b.start_at * 1000 > Date.now() && <button type="button" className="quiet danger" onClick={() => setCancelling(b)}>Отменить</button>}
                        </td>
                      </tr>
                    ))}</tbody>
                  </table>
                </section>
              ))}
            </div>
          );
        }}
      </Loaded>
      {cancelling && (
        <Confirm title="Отменить запись?" action="Отменить запись" onClose={() => setCancelling(null)}
          onConfirm={async () => {
            const { notified } = await api<{ notified: boolean }>(`/b/${business.id}/bookings/${cancelling.id}/cancel`, "POST");
            setCancelling(null);
            toast(notified ? "Запись отменена, клиент получил сообщение." : "Запись отменена. Сообщить клиенту не удалось, свяжитесь с ним сами.");
            await state.reload();
          }}>
          <p>{cancelling.client ?? "Клиент без имени"}, {at(cancelling.start_at, tz, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}, {cancelling.service}, {cancelling.staff}.</p>
          <p className="muted">Бот сообщит клиенту об отмене в Telegram. Вернуть запись нельзя.</p>
        </Confirm>
      )}
    </>
  );
}
