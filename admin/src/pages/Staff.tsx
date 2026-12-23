import { type FormEvent, useState } from "react";
import { api, type Service, type Shift, type Staff, useData } from "../api.ts";
import { dateIn, dayMonth, minToTime, plural, timeToMin, WEEKDAYS } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { Badge, CheckList, Dialog, Loaded, PageHead, Switch, TextField, useSubmit, useToast } from "../ui.tsx";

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
      <PageHead title="Сотрудники"><button type="button" className="primary" onClick={() => setEditing("new")}>Добавить сотрудника</button></PageHead>
      <Loaded state={state}>
        {(staff) => staff.length === 0 ? <p className="muted">Сотрудников пока нет. Без них бот не сможет предложить время.</p> : (
          <div className="grid-2">
            {staff.map((m) => {
              const hours = describeHours(m.hours);
              return (
                <section className="card staff-card" key={m.id}>
                  <header>
                    <h2>{m.name} {!m.active && <Badge kind="off">не работает</Badge>}</h2>
                    <button type="button" className="quiet" onClick={() => setEditing(m)}>Изменить</button>
                  </header>
                  <dl>
                    <div><dt>График</dt><dd>{hours.length > 0 ? hours.map((h) => <div key={h}>{h}</div>) : <Badge kind="warn">не задан, записаться нельзя</Badge>}</dd></div>
                    <div><dt>Услуги</dt><dd>{serviceNames(m.service_ids).join(", ") || <Badge kind="warn">не выбраны</Badge>}</dd></div>
                    <div><dt>Предстоящие записи</dt><dd>{m.upcoming}</dd></div>
                    <div>
                      <dt>Отсутствие</dt>
                      {m.time_off.map((o) => (
                        <dd key={o.id}>
                          {dayMonth(o.start_at, business.timezone)} – {dayMonth(o.end_at, business.timezone)}
                          <button type="button" className="quiet danger" onClick={async () => {
                            try { await api(`/b/${business.id}/time-off/${o.id}`, "DELETE"); toast("Отсутствие убрано, время снова доступно."); }
                            catch (e) { toast((e as Error).message); }
                            await state.reload();
                          }}>Убрать</button>
                        </dd>
                      ))}
                      <dd><button type="button" className="quiet" style={{ marginLeft: -8 }} onClick={() => setAway(m)}>Добавить отсутствие</button></dd>
                    </div>
                  </dl>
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
      toast("Сотрудник сохранён.");
      props.onSaved();
    });
  };
  const hoursError = Object.entries(fields).find(([k]) => k.startsWith("hours"))?.[1];
  return (
    <Dialog title={member ? member.name : "Новый сотрудник"} onClose={props.onClose} wide>
      <form onSubmit={onSubmit}>
        <div className="dialog-body">
          <TextField label="Имя" value={name} onChange={setName} error={fields.name} autoFocus={!member} hint="Клиенты видят это имя в боте." />
          <CheckList label="Услуги" value={serviceIds} onChange={setServiceIds} empty="Услуг пока нет."
            options={props.services.filter((s) => s.active || serviceIds.includes(s.id)).map((s) => ({ id: s.id, name: s.name_ru }))} />
          <WeekEditor hours={hours} onChange={setHours} error={hoursError} />
          <Switch label="Принимает записи" checked={active} onChange={setActive} />
          {member && member.upcoming > 0 && (
            <p className="notice">У сотрудника {plural(member.upcoming, "предстоящая запись", "предстоящие записи", "предстоящих записей")}. Изменения их не затронут, при необходимости отмените их в разделе «Записи».</p>
          )}
          {error && !hoursError && <p className="error-text" role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" onClick={props.onClose}>Не сохранять</button>
          <button className="primary" disabled={busy}>Сохранить</button>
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
      <legend>График работы</legend>
      <p className="hint" style={{ margin: "2px 0 10px" }}>Обед задаётся двумя интервалами в один день.</p>
      <div className="week">
        {WEEKDAYS.map((label, i) => {
          const shifts = hours.filter((h) => h.weekday === i + 1);
          return (
            <div key={label}>
              <span className="label">{label}</span>
              <div className="shifts">
                {shifts.length === 0 && <span className="muted">выходной</span>}
                {shifts.map((s, j) => (
                  <span className="shift" key={j}>
                    <input type="time" required aria-label={`${label}: начало`} value={minToTime(s.start_min)} onChange={(e) => update(s, { start_min: timeToMin(e.target.value) })} />
                    –
                    <input type="time" required aria-label={`${label}: конец`} value={minToTime(s.end_min % 1440)} onChange={(e) => update(s, { end_min: timeToMin(e.target.value, true) })} />
                    <button type="button" className="icon" aria-label={`${label}: убрать интервал`} onClick={() => onChange(hours.filter((h) => h !== s))}>✕</button>
                  </span>
                ))}
                <button type="button" className="quiet" onClick={() => add(i + 1)}>{shifts.length === 0 ? "Добавить смену" : "Ещё интервал"}</button>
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
        ? `Отсутствие добавлено. На это время уже есть ${plural(affected, "запись", "записи", "записей")}: отмените их в разделе «Записи».`
        : "Отсутствие добавлено, бот не предложит это время.");
      props.onSaved();
    });
  };
  return (
    <Dialog title={`Отсутствие: ${props.member.name}`} onClose={props.onClose}>
      <form onSubmit={onSubmit}>
        <div className="dialog-body">
          <div className="cols">
            <TextField label="С даты" type="date" value={from} onChange={(v) => { setFrom(v); if (v > to) setTo(v); }} error={fields.from} />
            <TextField label="Со времени" type="time" value={fromTime} onChange={setFromTime} />
          </div>
          <div className="cols">
            <TextField label="По дату включительно" type="date" value={to} onChange={setTo} error={fields.to} />
            <TextField label="До времени" type="time" value={toTime} onChange={setToTime} hint="00:00 значит до конца дня" />
          </div>
          {error && <p className="error-text" role="alert">{fields[""] ?? error}</p>}
        </div>
        <footer>
          <button type="button" onClick={props.onClose}>Не добавлять</button>
          <button className="primary" disabled={busy || !from || !to}>Добавить</button>
        </footer>
      </form>
    </Dialog>
  );
}
