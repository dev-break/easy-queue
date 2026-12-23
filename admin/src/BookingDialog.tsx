import { Banknote, CalendarClock, MessageSquareText, Scissors, User, UserRound } from "lucide-react";
import { useState } from "react";
import { api, type Booking } from "./api.ts";
import { capitalize, localTime, longDay, money, time } from "./format.ts";
import { Badge, Confirm, Dialog, useToast } from "./ui.tsx";
import { tr } from "./i18n.ts";

/** Карточка записи. Отсюда же её можно отменить. */
export function BookingDialog(props: { businessId: string; tz: string; booking: Booking; cancelling?: boolean; onClose: () => void; onChanged: () => void }) {
  const { booking: b, tz } = props;
  const [cancelling, setCancelling] = useState(props.cancelling ?? false);
  const toast = useToast();
  if (cancelling) {
    return (
      <Confirm title={tr("Отменить запись?")} action={tr("Отменить запись")} onClose={props.onClose} onConfirm={async () => {
        const { notified } = await api<{ notified: boolean }>(`/b/${props.businessId}/bookings/${b.id}/cancel`, "POST");
        toast(notified ? tr("Запись отменена, клиент получил сообщение.") : tr("Запись отменена. Сообщить клиенту не удалось, свяжитесь с ним сами."));
        props.onClose();
        props.onChanged();
      }}>
        <p>{b.client ?? tr("Клиент без имени")}, {longDay(localTime(b.start_at, tz).date)}, {time(b.start_at, tz)}, {b.service}, {b.staff}.</p>
        <p className="muted">{tr("Бот сообщит клиенту об отмене в Telegram. Вернуть запись нельзя.")}</p>
      </Confirm>
    );
  }
  const upcoming = b.status === "confirmed" && b.start_at * 1000 > Date.now();
  const facts = [
    [CalendarClock, tr("Время"), `${capitalize(longDay(localTime(b.start_at, tz).date))}, ${time(b.start_at, tz)}–${time(b.end_at, tz)}`],
    [Scissors, tr("Услуга"), b.service],
    [UserRound, tr("Специалист"), b.staff],
    [User, tr("Клиент"), b.client ?? tr("Без имени")],
    [Banknote, tr("Цена"), money(b.price, b.currency)],
    ...b.answers.map((a) => [MessageSquareText, a.question, a.answer] as const),
  ] as const;
  return (
    <Dialog title={tr("Запись")} onClose={props.onClose}>
      <div className="dialog-body">
        {b.status === "cancelled" && <div><Badge kind="off">{tr("отменена")}</Badge></div>}
        <dl className="facts">{facts.map(([Icon, name, value], i) => <div key={i}><Icon size={20} /><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      </div>
      <footer>
        {upcoming && <button type="button" className="danger" onClick={() => setCancelling(true)}>{tr("Отменить запись")}</button>}
        <button type="button" onClick={props.onClose}>{tr("Закрыть")}</button>
      </footer>
    </Dialog>
  );
}
