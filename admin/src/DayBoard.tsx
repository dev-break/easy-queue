import { type CSSProperties, useCallback, useEffect, useState } from "react";
import type { Booking, Staff } from "./api.ts";
import { localTime, minToTime, weekdayOf } from "./format.ts";
import { Avatar, Empty } from "./ui.tsx";
import { tr } from "./i18n.ts";

/** Текущее время, обновляется раз в 15 секунд. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** День организации: дорожка на каждого сотрудника, рабочие часы, записи и линия «сейчас». */
export function DayBoard(props: { date: string; tz: string; staff: Staff[]; bookings: Booking[]; onPick: (b: Booking) => void }) {
  const { date, tz } = props;
  const now = useNow();
  // На узком экране сразу показываем текущее время, а не начало дня.
  const showNow = useCallback((board: HTMLDivElement | null) => {
    const line = board?.querySelector<HTMLElement>(".now");
    if (board && line) board.scrollLeft = line.offsetLeft - board.clientWidth / 3;
  }, []);
  const day = weekdayOf(date);
  const bookings = props.bookings
    .filter((b) => b.status === "confirmed" && localTime(b.start_at, tz).date === date)
    .map((b) => {
      const start = localTime(b.start_at, tz).minutes;
      return { ...b, start, end: start + (b.end_at - b.start_at) / 60 };
    });
  const lanes = props.staff
    .map((m) => ({ ...m, shifts: m.hours.filter((h) => h.weekday === day), items: bookings.filter((b) => b.staff === m.name) }))
    .filter((m) => m.items.length > 0 || (m.active && m.shifts.length > 0));
  if (lanes.length === 0) return <Empty title={tr("В этот день никто не работает")}>{tr("График задаётся в разделе «Сотрудники».")}</Empty>;

  const starts = lanes.flatMap((l) => [...l.shifts.map((s) => s.start_min), ...l.items.map((b) => b.start)]);
  const ends = lanes.flatMap((l) => [...l.shifts.map((s) => s.end_min), ...l.items.map((b) => b.end)]);
  const from = Math.floor(Math.min(...starts) / 60) * 60;
  const to = Math.ceil(Math.max(...ends) / 60) * 60;
  const hours = (to - from) / 60;
  const place = (a: number, b: number): CSSProperties => ({ left: `${((a - from) / (to - from)) * 100}%`, width: `${((b - a) / (to - from)) * 100}%` });
  const current = localTime(now, tz);
  const isToday = current.date === date;
  // Отсутствие может длиться несколько дней: берём часть, которая приходится на этот.
  const clip = (start: number, end: number) => {
    const s = localTime(start, tz), e = localTime(end, tz);
    const a = Math.max(from, s.date < date ? 0 : s.date > date ? Infinity : s.minutes);
    const b = Math.min(to, e.date > date ? 1440 : e.date < date ? -1 : e.minutes);
    return b > a ? place(a, b) : null;
  };

  return (
    <div className="board" ref={showNow} tabIndex={0} role="group" aria-label={tr("Расписание по сотрудникам")}>
      <div className="board-inner" style={{ "--hours": hours } as CSSProperties}>
        <div className="board-hours">{Array.from({ length: hours + 1 }, (_, i) => <span key={i} style={{ left: `${(i / hours) * 100}%` }}>{minToTime(from + i * 60)}</span>)}</div>
        {lanes.map((l, i) => (
          <div className="lane" key={l.id}>
            <div className="lane-name"><Avatar id={`s${l.id}`} name={l.name} size={34} round /><b>{l.name}</b></div>
            <div className="lane-track">
              {l.shifts.map((s) => <div key={s.start_min} className="shift" style={{ ...place(s.start_min, s.end_min), "--i": i } as CSSProperties} />)}
              {l.time_off.map((o) => { const style = clip(o.start_at, o.end_at); return style && <div key={o.id} className="away" style={style} title={tr("Отсутствует")} />; })}
              {l.items.map((b, j) => (
                <button key={b.id} type="button" className={b.end_at < now ? "slot past" : "slot"} style={{ ...place(b.start, b.end), "--i": i + j } as CSSProperties}
                  title={`${minToTime(b.start)}, ${b.service}, ${b.client ?? tr("без имени")}`} onClick={() => props.onPick(b)}>
                  <b>{minToTime(b.start)}</b><span>{b.client ?? b.service}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
        {isToday && current.minutes >= from && current.minutes <= to && (
          <div className="now-layer"><div className="now" style={{ left: `${((current.minutes - from) / (to - from)) * 100}%` }} /></div>
        )}
      </div>
    </div>
  );
}
