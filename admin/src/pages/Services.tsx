import { type FormEvent, useState } from "react";
import { api, type Service, type Staff, useData } from "../api.ts";
import { money, plural } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { Badge, CheckList, Dialog, Loaded, NumberField, PageHead, SelectField, Switch, TextField, useSubmit, useToast } from "../ui.tsx";

type Draft = Omit<Service, "id" | "upcoming" | "price" | "duration_min"> & { price: number | null; duration_min: number | null };
const CURRENCIES = [["KZT", "₸ тенге"], ["UZS", "сум"], ["KGS", "сом"], ["TJS", "сомони"], ["USD", "$ доллар"]] as const;

export function Services({ business }: PageProps) {
  const state = useData<Service[]>(`/b/${business.id}/services`);
  const staff = useData<Staff[]>(`/b/${business.id}/staff`);
  const [editing, setEditing] = useState<Service | "new" | null>(null);
  const staffName = (id: number) => staff.data?.find((s) => s.id === id);

  return (
    <>
      <PageHead title="Услуги"><button type="button" className="primary" onClick={() => setEditing("new")}>Добавить услугу</button></PageHead>
      <Loaded state={state}>
        {(services) => services.length === 0 ? <p className="muted">Услуг пока нет. Добавьте первую, и бот начнёт её предлагать.</p> : (
          <section className="card">
            <table className="cards-on-phone">
              <thead><tr><th>Название</th><th>Кто выполняет</th><th className="num">Время</th><th className="num">Цена</th><th /></tr></thead>
              <tbody>{services.map((s) => {
                const names = s.staff_ids.map(staffName).filter((m) => m?.active).map((m) => m!.name);
                return (
                  <tr key={s.id} className={s.active ? undefined : "off"}>
                    <td>{s.name_ru} {!s.active && <Badge kind="off">скрыта</Badge>}<small>{[s.name_kk, s.name_uz, s.name_en].filter(Boolean).join(" · ")}</small></td>
                    <td>{names.length > 0 ? names.join(", ") : staff.data && <Badge kind="warn">никто, записаться нельзя</Badge>}</td>
                    <td className="num">{s.duration_min} мин</td>
                    <td className="num">{money(s.price, s.currency)}</td>
                    <td className="row-actions"><button type="button" className="quiet" onClick={() => setEditing(s)}>Изменить</button></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </section>
        )}
      </Loaded>
      {editing && (
        <ServiceDialog businessId={business.id} service={editing === "new" ? null : editing} staff={staff.data ?? []}
          currency={state.data?.[0]?.currency ?? "KZT"} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void state.reload(); }} />
      )}
    </>
  );
}

function ServiceDialog(props: { businessId: string; service: Service | null; staff: Staff[]; currency: string; onClose: () => void; onSaved: () => void }) {
  const { service } = props;
  const [draft, setDraft] = useState<Draft>(() => service ?? {
    name_ru: "", name_kk: null, name_uz: null, name_en: null, duration_min: 60, price: null, currency: props.currency, active: true,
    staff_ids: props.staff.filter((s) => s.active).map((s) => s.id),
  });
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      await api(`/b/${props.businessId}/services${service ? `/${service.id}` : ""}`, service ? "PUT" : "POST", draft);
      toast("Услуга сохранена. Бот уже использует новые данные.");
      props.onSaved();
    });
  };
  return (
    <Dialog title={service ? "Услуга" : "Новая услуга"} onClose={props.onClose} wide>
      <form onSubmit={onSubmit}>
        <div className="dialog-body">
          <div className="cols">
            <TextField label="Название на русском" value={draft.name_ru} onChange={(v) => set({ name_ru: v })} error={fields.name_ru} autoFocus={!service} />
            <TextField label="На казахском" value={draft.name_kk ?? ""} onChange={(v) => set({ name_kk: v })} error={fields.name_kk} />
            <TextField label="На узбекском" value={draft.name_uz ?? ""} onChange={(v) => set({ name_uz: v })} error={fields.name_uz} />
            <TextField label="На английском" value={draft.name_en ?? ""} onChange={(v) => set({ name_en: v })} error={fields.name_en} />
          </div>
          <p className="hint">Если перевода нет, клиент увидит русское название.</p>
          <div className="cols">
            <NumberField label="Длительность" suffix="мин" value={draft.duration_min} onChange={(v) => set({ duration_min: v })} error={fields.duration_min} />
            <NumberField label="Цена" value={draft.price} onChange={(v) => set({ price: v })} error={fields.price} />
            <SelectField label="Валюта" value={draft.currency} options={CURRENCIES} onChange={(v) => set({ currency: v })} />
          </div>
          <CheckList label="Кто выполняет" value={draft.staff_ids} onChange={(v) => set({ staff_ids: v })}
            options={props.staff.filter((s) => s.active || draft.staff_ids.includes(s.id))} empty="Сотрудников пока нет. Их можно добавить позже." />
          <Switch label="Доступна для записи" checked={draft.active} onChange={(v) => set({ active: v })} />
          {service && service.upcoming > 0 && (
            <p className="notice">На эту услугу уже есть {plural(service.upcoming, "запись", "записи", "записей")}. Они сохранятся с прежними ценой и временем.</p>
          )}
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" onClick={props.onClose}>Не сохранять</button>
          <button className="primary" disabled={busy}>Сохранить</button>
        </footer>
      </form>
    </Dialog>
  );
}
