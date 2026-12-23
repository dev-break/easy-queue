import { type FormEvent, useState } from "react";
import { api, useData } from "../api.ts";
import { LANGUAGES, TIMEZONES } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { Loaded, NumberField, PageHead, SelectField, Switch, TextField, useSubmit, useToast } from "../ui.tsx";

interface Settings {
  id: string; name: string; timezone: string; default_locale: string; address: string | null; phone: string | null;
  slot_step_min: number | null; min_lead_min: number | null; horizon_days: number | null;
  max_active: number | null; active: boolean;
}

export function Organization(props: PageProps) {
  const state = useData<Settings>(`/b/${props.business.id}/settings`);
  return (
    <>
      <PageHead title="Организация" />
      <Loaded state={state}>{(s) => <OrganizationForm {...props} initial={s} />}</Loaded>
    </>
  );
}

function OrganizationForm({ business, me, refreshMe, initial }: PageProps & { initial: Settings }) {
  const [s, setS] = useState(initial);
  const set = (patch: Partial<Settings>) => setS((v) => ({ ...v, ...patch }));
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      await api(`/b/${business.id}/settings`, "PUT", s);
      toast("Сохранено. Бот подхватит изменения в течение минуты.");
      await refreshMe();
    });
  };
  const zones = TIMEZONES.some(([z]) => z === s.timezone) ? TIMEZONES : [...TIMEZONES, [s.timezone, s.timezone] as const];
  return (
    <form className="stack narrow" onSubmit={onSubmit}>
      <section className="card form">
        <h2>Об организации</h2>
        <TextField label="Название" value={s.name} onChange={(v) => set({ name: v })} error={fields.name} />
        <TextField label="Адрес" value={s.address ?? ""} onChange={(v) => set({ address: v })} error={fields.address} />
        <div className="cols">
          <TextField label="Телефон" type="tel" value={s.phone ?? ""} onChange={(v) => set({ phone: v })} error={fields.phone} />
          <SelectField label="Часовой пояс" value={s.timezone} options={zones} onChange={(v) => set({ timezone: v })} error={fields.timezone} />
        </div>
      </section>
      <section className="card form">
        <h2>Правила записи</h2>
        <div className="cols">
          <NumberField label="Шаг времени" suffix="мин" value={s.slot_step_min} onChange={(v) => set({ slot_step_min: v })} error={fields.slot_step_min} hint="30: бот предложит 10:00, 10:30, 11:00" />
          <NumberField label="Записаться не позже чем за" suffix="мин" value={s.min_lead_min} onChange={(v) => set({ min_lead_min: v })} error={fields.min_lead_min} />
          <NumberField label="Запись открыта вперёд на" suffix="дней" value={s.horizon_days} onChange={(v) => set({ horizon_days: v })} error={fields.horizon_days} />
          <NumberField label="Активных записей у клиента" value={s.max_active} onChange={(v) => set({ max_active: v })} error={fields.max_active} hint="не больше этого числа" />
        </div>
      </section>
      <section className="card form">
        <h2>Бот</h2>
        <SelectField label="Язык по умолчанию" value={s.default_locale} options={LANGUAGES} onChange={(v) => set({ default_locale: v })}
          hint="Пока клиент не написал. Дальше бот отвечает на языке клиента." />
        {me.platform && <Switch label="Организация работает" hint="Если выключить, бот перестанет отвечать." checked={s.active} onChange={(v) => set({ active: v })} />}
      </section>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div><button className="primary" disabled={busy}>Сохранить</button></div>
    </form>
  );
}
