import { CalendarOff, Plus, Trash2, X } from "lucide-react";
import { type CSSProperties, type FormEvent, useState } from "react";
import { api, type Service, type Shift, type Staff, useData } from "../api.ts";
import { dateIn, dayMonth, minToTime, plural, timeToMin, WEEKDAYS, weekdayOf } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { Avatar, Badge, CheckList, Dialog, Empty, Loaded, PageHead, SubmitButton, Switch, TextField, useSubmit, useToast } from "../ui.tsx";
import { tr } from "../i18n.ts";

const DEFAULT_HOURS: Shift[] = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start_min: 600, end_min: 1140 }));

/** «Пн–Пт 10:00–19:00»: соседние дни с одинаковыми сменами объединяются. */
function describeHours(hours: Shift[]): string[] {
  const text = (day: number) => hours.filter((h) => h.weekday === day).map((h) => `${minToTime(h.start_min)}–${minToTime(h.end_min)}`).join(", ");
  const lines: string[] = [];
  for (let day = 1; day <= 7; ) {
    let last = day;
    while (last < 7 && text(last + 1) === text(day)) last++;
    if (text(day)) lines.push(`${WEEKDAYS[day - 1]}${last > day ? `–${WEEKDAYS[last - 1]}` : ""} ${text(day)}`);
    day = last + 1;
  }
  return lines;
}

export function StaffPage({ business }: PageProps) {
  const state = useData<Staff[]>(`/b/${business.id}/staff`);
  const services = useData<Service[]>(`/b/${business.id}/services`);
  const [editing, setEditing] = useState<Staff | "new" | null>(null);
  const [away, setAway] = useState<Staff | null>(null);
  const toast = useToast();
  const serviceNames = (ids: number[]) => (services.data ?? []).filter((s) => s.active && ids.includes(s.id)).map((s) => s.name_ru);

  return (
    <>
      <PageHead title={tr("Сотрудники")} text={tr("Графики, из которых бот собирает свободное время")}><button type="button" className="primary" onClick={() => setEditing("new")}><Plus size={18} />{tr("Добавить")}</button></PageHead>
      <Loaded state={state}>
        {(staff) => staff.length === 0 ? <section className="card"><Empty title={tr("Сотрудников пока нет")} action={<button type="button" className="primary" onClick={() => setEditing("new")}><Plus size={18} />{tr("Добавить сотрудника")}</button>}>{tr("Без них бот не сможет предложить время. Сотрудником может быть и кабинет или бокс.")}</Empty></section> : (
          <div className="grid-cards">
            {staff.map((m, i) => {
              const names = serviceNames(m.service_ids);
              return (
                <section className="card staff-card" key={m.id} style={{ "--i": i } as CSSProperties}>
                  <header>
                    <Avatar id={`s${m.id}`} name={m.name} size={48} round />
                    <div><h2>{m.name}</h2><small>{m.upcoming > 0 ? plural(m.upcoming, "запись впереди|записи впереди|записей впереди") : tr("записей пока нет")}</small></div>
                    <button type="button" className="quiet" onClick={() => setEditing(m)}>{tr("Изменить")}</button>
                  </header>
                  {!m.active && <div><Badge kind="off">{tr("не принимает записи")}</Badge></div>}
                  {m.hours.length > 0
                    ? <><WeekStrip hours={m.hours} today={weekdayOf(dateIn(business.timezone))} /><p className="muted" style={{ fontSize: 14 }}>{describeHours(m.hours).join("; ")}</p></>
                    : <div><Badge kind="warn">{tr("график не задан, записаться нельзя")}</Badge></div>}
                  {names.length > 0 ? <div className="chips">{names.map((n) => <span className="chip" key={n}>{n}</span>)}</div> : services.data && <div><Badge kind="warn">{tr("услуги не выбраны")}</Badge></div>}
                  {m.time_off.map((o) => (
                    <div className="away-row" key={o.id}>
                      <span><CalendarOff size={16} style={{ verticalAlign: "-3px", color: "var(--muted)" }} /> {dayMonth(o.start_at, business.timezone)} – {dayMonth(o.end_at, business.timezone)}</span>
                      <button type="button" className="icon" aria-label={tr("Убрать отсутствие")} onClick={async () => {
                        try { await api(`/b/${business.id}/time-off/${o.id}`, "DELETE"); toast(tr("Отсутствие убрано, время снова доступно.")); }
                        catch (e) { toast((e as Error).message); }
                        await state.reload();
                      }}><Trash2 size={17} /></button>
                    </div>
                  ))}
                  <div style={{ marginLeft: -10 }}><button type="button" className="quiet" onClick={() => setAway(m)}><CalendarOff size={16} />{tr("Добавить отсутствие")}</button></div>
                </section>
              );
            })}
          </div>
        )}
      </Loaded>
      {editing && (
        <StaffDialog businessId={business.id} member={editing === "new" ? null : editing} services={services.data ?? []}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void state.reload(); }} />
      )}
      {away && (
        <TimeOffDialog businessId={business.id} member={away} today={dateIn(business.timezone)}
          onClose={() => setAway(null)} onSaved={() => { setAway(null); void state.reload(); }} />
      )}
    </>
  );
}

/** Неделя одним взглядом: столбик на день, закрашены рабочие часы между 7:00 и 23:00. */
function WeekStrip({ hours, today }: { hours: Shift[]; today: number }) {
  const from = 7 * 60, span = 16 * 60;
  const pct = (m: number) => Math.min(100, Math.max(0, ((m - from) / span) * 100));
  return (
    <div className="week-strip" aria-hidden>
      {WEEKDAYS.map((label, d) => (
        <div key={label} className={d + 1 === today ? "today" : undefined}>
          <div className="day">
            {hours.filter((h) => h.weekday === d + 1).map((h) => (
              <i key={h.start_min} style={{ top: `${pct(h.start_min)}%`, height: `${pct(h.end_min) - pct(h.start_min)}%`, "--d": d } as CSSProperties} />
            ))}
          </div>
          {label}
        </div>
      ))}
    </div>
  );
}

function StaffDialog(props: { businessId: string; member: Staff | null; services: Service[]; onClose: () => void; onSaved: () => void }) {
  const { member } = props;
  const [name, setName] = useState(member?.name ?? "");
  const [active, setActive] = useState(member?.active ?? true);
  const [serviceIds, setServiceIds] = useState(member?.service_ids ?? []);
  const [hours, setHours] = useState<Shift[]>(member?.hours ?? DEFAULT_HOURS);
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      await api(`/b/${props.businessId}/staff${member ? `/${member.id}` : ""}`, member ? "PUT" : "POST", { name, active, service_ids: serviceIds, hours });
      toast(tr("Сотрудник сохранён."));
      props.onSaved();
    });
  };
  const hoursError = Object.entries(fields).find(([k]) => k.startsWith("hours"))?.[1];
  return (
    <Dialog title={member ? member.name : tr("Новый сотрудник")} onClose={props.onClose} wide>
      <form onSubmit={onSubmit}>
        <div className="dialog-body">
          <TextField label={tr("Имя")} value={name} onChange={setName} error={fields.name} autoFocus={!member} hint={tr("Клиенты видят это имя в боте.")} />
          <CheckList label={tr("Услуги")} value={serviceIds} onChange={setServiceIds} empty={tr("Услуг пока нет.")}
            options={props.services.filter((s) => s.active || serviceIds.includes(s.id)).map((s) => ({ id: s.id, name: s.name_ru }))} />
          <WeekEditor hours={hours} onChange={setHours} error={hoursError} />
          <Switch label={tr("Принимает записи")} checked={active} onChange={setActive} />
          {member && member.upcoming > 0 && (
            <p className="notice" style={{ display: "block" }}>{tr("У сотрудника {0}. Изменения их не затронут, при необходимости отмените их в разделе «Записи».", plural(member.upcoming, "предстоящая запись|предстоящие записи|предстоящих записей"))}</p>
          )}
          {error && !hoursError && <p className="error-text" role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" onClick={props.onClose}>{tr("Не сохранять")}</button>
          <SubmitButton busy={busy}>{tr("Сохранить")}</SubmitButton>
        </footer>
      </form>
    </Dialog>
  );
}

function WeekEditor({ hours, onChange, error }: { hours: Shift[]; onChange: (h: Shift[]) => void; error?: string }) {
  const update = (target: Shift, patch: Partial<Shift>) => onChange(hours.map((h) => (h === target ? { ...h, ...patch } : h)));
  const add = (weekday: number) => {
    // Вторая смена начинается через час после первой: так удобно задавать обед.
    const last = hours.filter((h) => h.weekday === weekday).at(-1);
    const start = last ? Math.min(last.end_min + 60, 1380) : 600;
    onChange([...hours, { weekday, start_min: start, end_min: last ? Math.min(start + 240, 1440) : 1140 }]);
  };
  return (
    <fieldset>
      <legend>{tr("График работы")}</legend>
      <p className="hint" style={{ margin: "2px 0 10px" }}>{tr("Обед задаётся двумя интервалами в один день.")}</p>
      <div className="week">
        {WEEKDAYS.map((label, i) => {
          const shifts = hours.filter((h) => h.weekday === i + 1);
          return (
            <div key={label}>
              <span className="label">{label}</span>
              <div className="shifts">
                {shifts.length === 0 && <span className="muted">{tr("выходной")}</span>}
                {shifts.map((s, j) => (
                  <span className="shift-edit" key={j}>
                    <input type="time" required aria-label={tr("{0}: начало", label)} value={minToTime(s.start_min)} onChange={(e) => update(s, { start_min: timeToMin(e.target.value) })} />
                    –
                    <input type="time" required aria-label={tr("{0}: конец", label)} value={minToTime(s.end_min % 1440)} onChange={(e) => update(s, { end_min: timeToMin(e.target.value, true) })} />
                    <button type="button" className="icon" aria-label={tr("{0}: убрать интервал", label)} onClick={() => onChange(hours.filter((h) => h !== s))}><X size={18} /></button>
                  </span>
                ))}
                <button type="button" className="quiet" onClick={() => add(i + 1)}>{shifts.length === 0 ? tr("Добавить смену") : tr("Ещё интервал")}</button>
              </div>
            </div>
          );
        })}
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
    </fieldset>
  );
}

function TimeOffDialog(props: { businessId: string; member: Staff; today: string; onClose: () => void; onSaved: () => void }) {
  const [from, setFrom] = useState(props.today);
  const [to, setTo] = useState(props.today);
  const [fromTime, setFromTime] = useState("00:00");
  const [toTime, setToTime] = useState("00:00");
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      const { affected } = await api<{ affected: number }>(`/b/${props.businessId}/staff/${props.member.id}/time-off`, "POST", {
        from, from_min: timeToMin(fromTime), to, to_min: timeToMin(toTime, true),
      });
      toast(affected > 0
        ? tr("Отсутствие добавлено. На это время уже есть {0}: отмените их в разделе «Записи».", plural(affected, "запись|записи|записей"))
        : tr("Отсутствие добавлено, бот не предложит это время."));
      props.onSaved();
    });
  };
  return (
    <Dialog title={tr("Отсутствие: {0}", props.member.name)} onClose={props.onClose}>
      <form onSubmit={onSubmit}>
        <div className="dialog-body">
          <div className="cols">
            <TextField label={tr("С даты")} type="date" value={from} onChange={(v) => { setFrom(v); if (v > to) setTo(v); }} error={fields.from} />
            <TextField label={tr("Со времени")} type="time" value={fromTime} onChange={setFromTime} />
          </div>
          <div className="cols">
            <TextField label={tr("По дату включительно")} type="date" value={to} onChange={setTo} error={fields.to} />
            <TextField label={tr("До времени")} type="time" value={toTime} onChange={setToTime} hint={tr("00:00 значит до конца дня")} />
          </div>
          {error && <p className="error-text" role="alert">{fields[""] ?? error}</p>}
        </div>
        <footer>
          <button type="button" onClick={props.onClose}>{tr("Не добавлять")}</button>
          <SubmitButton busy={busy} disabled={!from || !to}>{tr("Добавить")}</SubmitButton>
        </footer>
      </form>
    </Dialog>
  );
}
