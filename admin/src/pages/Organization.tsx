import { Bot, Building2, SlidersHorizontal } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api, useData } from "../api.ts";
import { TIMEZONES } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { Loaded, NumberField, PageHead, SaveBar, Section, SelectField, Switch, TextField, useSubmit, useToast } from "../ui.tsx";
import { LANGUAGES, tr } from "../i18n.ts";

interface Settings {
  id: string; name: string; timezone: string; default_locale: string; address: string | null; phone: string | null;
  slot_step_min: number | null; min_lead_min: number | null; horizon_days: number | null;
  max_active: number | null; active: boolean;
}

export function Organization(props: PageProps) {
  const state = useData<Settings>(`/b/${props.business.id}/settings`);
  return (
    <>
      <PageHead title={tr("Организация")} />
      <Loaded state={state}>{(s) => <OrganizationForm {...props} initial={s} />}</Loaded>
    </>
  );
}

function OrganizationForm({ business, me, refreshMe, initial }: PageProps & { initial: Settings }) {
  const [saved, setSaved] = useState(initial);
  const [s, setS] = useState(initial);
  const set = (patch: Partial<Settings>) => setS((v) => ({ ...v, ...patch }));
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      await api(`/b/${business.id}/settings`, "PUT", s);
      setSaved(s);
      toast(tr("Сохранено. Бот подхватит изменения в течение минуты."));
      await refreshMe();
    });
  };
  const zones = TIMEZONES.some(([z]) => z === s.timezone) ? TIMEZONES : [...TIMEZONES, [s.timezone, s.timezone] as const];
  return (
    <form onSubmit={onSubmit}>
      <Section icon={Building2} title={tr("Об организации")} text={tr("Название, адрес и телефон бот сообщает клиентам.")}>
        <TextField label={tr("Название")} value={s.name} onChange={(v) => set({ name: v })} error={fields.name} />
        <TextField label={tr("Адрес")} value={s.address ?? ""} onChange={(v) => set({ address: v })} error={fields.address} />
        <div className="cols">
          <TextField label={tr("Телефон")} type="tel" value={s.phone ?? ""} onChange={(v) => set({ phone: v })} error={fields.phone} />
          <SelectField label={tr("Часовой пояс")} value={s.timezone} options={zones} onChange={(v) => set({ timezone: v })} error={fields.timezone} />
        </div>
      </Section>
      <Section icon={SlidersHorizontal} title={tr("Правила записи")} text={tr("Какое время бот предлагает и сколько записей может держать один клиент.")}>
        <div className="cols two">
          <NumberField label={tr("Шаг времени")} suffix={tr("мин")} value={s.slot_step_min} onChange={(v) => set({ slot_step_min: v })} error={fields.slot_step_min} hint={tr("30: бот предложит 10:00, 10:30, 11:00")} />
          <NumberField label={tr("Записаться не позже чем за")} suffix={tr("мин")} value={s.min_lead_min} onChange={(v) => set({ min_lead_min: v })} error={fields.min_lead_min} />
          <NumberField label={tr("Запись открыта вперёд на")} suffix={tr("дней")} value={s.horizon_days} onChange={(v) => set({ horizon_days: v })} error={fields.horizon_days} />
          <NumberField label={tr("Активных записей у клиента")} value={s.max_active} onChange={(v) => set({ max_active: v })} error={fields.max_active} hint={tr("не больше этого числа")} />
        </div>
      </Section>
      <Section icon={Bot} title={tr("Бот")} text={tr("Токен, группа операторов и ключ модели находятся в разделе «Подключения».")}>
        <SelectField label={tr("Язык по умолчанию")} value={s.default_locale} options={LANGUAGES} onChange={(v) => set({ default_locale: v })}
          hint={tr("Пока клиент не написал. Дальше бот отвечает на языке клиента.")} />
        {me.platform && <Switch label={tr("Организация работает")} hint={tr("Если выключить, бот перестанет отвечать.")} checked={s.active} onChange={(v) => set({ active: v })} />}
      </Section>
      <SaveBar dirty={JSON.stringify(s) !== JSON.stringify(saved)} busy={busy} error={error} onReset={() => setS(saved)} />
    </form>
  );
}
