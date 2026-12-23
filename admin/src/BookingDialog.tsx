import { Banknote, CalendarClock, MessageSquareText, Scissors, User, UserRound } from "lucide-react";
import { useState } from "react";
import { api, type Booking } from "./api.ts";
import { at, capitalize, money, time } from "./format.ts";
import { Badge, Confirm, Dialog, useToast } from "./ui.tsx";

/** Карточка записи. Отсюда же её можно отменить. */
export function BookingDialog(props: { businessId: string; tz: string; booking: Booking; cancelling?: boolean; onClose: () => void; onChanged: () => void }) {
  const { booking: b, tz } = props;
  const [cancelling, setCancelling] = useState(props.cancelling ?? false);
  const toast = useToast();
  if (cancelling) {
    return (
      <Confirm title="Отменить запись?" action="Отменить запись" onClose={props.onClose} onConfirm={async () => {
        const { notified } = await api<{ notified: boolean }>(`/b/${props.businessId}/bookings/${b.id}/cancel`, "POST");
        toast(notified ? "Запись отменена, клиент получил сообщение." : "Запись отменена. Сообщить клиенту не удалось, свяжитесь с ним сами.");
        props.onClose();
        props.onChanged();
      }}>
        <p>{b.client ?? "Клиент без имени"}, {at(b.start_at, tz, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}, {b.service}, {b.staff}.</p>
        <p className="muted">Бот сообщит клиенту об отмене в Telegram. Вернуть запись нельзя.</p>
      </Confirm>
    );
  }
  const upcoming = b.status === "confirmed" && b.start_at * 1000 > Date.now();
  const facts = [
    [CalendarClock, "Время", `${capitalize(at(b.start_at, tz, { weekday: "long", day: "numeric", month: "long" }))}, ${time(b.start_at, tz)}–${time(b.end_at, tz)}`],
    [Scissors, "Услуга", b.service],
    [UserRound, "Специалист", b.staff],
    [User, "Клиент", b.client ?? "Без имени"],
    [Banknote, "Цена", money(b.price, b.currency)],
    ...b.answers.map((a) => [MessageSquareText, a.question, a.answer] as const),
  ] as const;
  return (
    <Dialog title="Запись" onClose={props.onClose}>
      <div className="dialog-body">
        {b.status === "cancelled" && <div><Badge kind="off">отменена</Badge></div>}
        <dl className="facts">{facts.map(([Icon, name, value], i) => <div key={i}><Icon size={20} /><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      </div>
      <footer>
        {upcoming && <button type="button" className="danger" onClick={() => setCancelling(true)}>Отменить запись</button>}
        <button type="button" onClick={props.onClose}>Закрыть</button>
      </footer>
    </Dialog>
  );
}
