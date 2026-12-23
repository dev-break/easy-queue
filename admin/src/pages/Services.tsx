import { Clock, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api, type Service, type Staff, useData } from "../api.ts";
import { money, plural } from "../format.ts";
import type { PageProps } from "../main.tsx";
import { Avatar, Badge, CheckList, Dialog, Empty, Loaded, NumberField, PageHead, SelectField, SubmitButton, Switch, TextField, useSubmit, useToast } from "../ui.tsx";
import { tr } from "../i18n.ts";

type Draft = Omit<Service, "id" | "upcoming" | "price" | "duration_min"> & { price: number | null; duration_min: number | null };
const CURRENCIES = [["KZT", tr("₸ тенге")], ["UZS", tr("сум")], ["KGS", tr("сом")], ["TJS", tr("сомони")], ["USD", tr("$ доллар")]] as const;

export function Services({ business }: PageProps) {
  const state = useData<Service[]>(`/b/${business.id}/services`);
  const staff = useData<Staff[]>(`/b/${business.id}/staff`);
  const [editing, setEditing] = useState<Service | "new" | null>(null);
  const staffName = (id: number) => staff.data?.find((s) => s.id === id);

  return (
    <>
      <PageHead title={tr("Услуги")} text={tr("Бот показывает их клиентам и берёт отсюда цены")}><button type="button" className="primary" onClick={() => setEditing("new")}><Plus size={18} />{tr("Добавить")}</button></PageHead>
      <Loaded state={state}>
        {(services) => services.length === 0 ? <section className="card"><Empty title={tr("Услуг пока нет")} action={<button type="button" className="primary" onClick={() => setEditing("new")}><Plus size={18} />{tr("Добавить услугу")}</button>}>{tr("Добавьте первую, и бот начнёт её предлагать.")}</Empty></section> : (
          <section className="card">
            <table className="cards-on-phone">
              <thead><tr><th>{tr("Название")}</th><th>{tr("Кто выполняет")}</th><th className="num">{tr("Время")}</th><th className="num">{tr("Цена")}</th><th /></tr></thead>
              <tbody>{services.map((s) => {
                const members = s.staff_ids.map(staffName).filter((m) => m?.active).map((m) => m!);
                return (
                  <tr key={s.id} className={s.active ? undefined : "off"}>
                    <td><b style={{ fontWeight: 550 }}>{s.name_ru}</b> {!s.active && <Badge kind="off">{tr("скрыта")}</Badge>}<small>{[s.name_kk, s.name_uz, s.name_en].filter(Boolean).join(" · ")}</small></td>
                    <td>{members.length > 0 ? <div className="with-avatar"><span className="avatars">{members.slice(0, 4).map((m) => <Avatar key={m.id} id={`s${m.id}`} name={m.name} size={30} round />)}</span>{members.map((m) => m.name).join(", ")}</div> : staff.data && <Badge kind="warn">{tr("никто, записаться нельзя")}</Badge>}</td>
                    <td className="num"><Clock size={14} style={{ verticalAlign: "-2px", color: "var(--muted)" }} /> {tr("{0} мин", s.duration_min)}</td>
                    <td className="num"><b>{s.price === 0 ? tr("бесплатно") : money(s.price, s.currency)}</b></td>
                    <td className="row-actions"><button type="button" className="quiet" onClick={() => setEditing(s)}>{tr("Изменить")}</button></td>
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
      toast(tr("Услуга сохранена. Бот уже использует новые данные."));
      props.onSaved();
    });
  };
  return (
    <Dialog title={service ? tr("Услуга") : tr("Новая услуга")} onClose={props.onClose} wide>
      <form onSubmit={onSubmit}>
        <div className="dialog-body">
          <div className="cols two">
            <TextField label={tr("Название на русском")} value={draft.name_ru} onChange={(v) => set({ name_ru: v })} error={fields.name_ru} autoFocus={!service} />
            <TextField label={tr("На казахском")} value={draft.name_kk ?? ""} onChange={(v) => set({ name_kk: v })} error={fields.name_kk} />
            <TextField label={tr("На узбекском")} value={draft.name_uz ?? ""} onChange={(v) => set({ name_uz: v })} error={fields.name_uz} />
            <TextField label={tr("На английском")} value={draft.name_en ?? ""} onChange={(v) => set({ name_en: v })} error={fields.name_en} />
          </div>
          <p className="hint">{tr("Если перевода нет, клиент увидит русское название.")}</p>
          <div className="cols">
            <NumberField label={tr("Длительность")} suffix={tr("мин")} value={draft.duration_min} onChange={(v) => set({ duration_min: v })} error={fields.duration_min} />
            <NumberField label={tr("Цена")} value={draft.price} onChange={(v) => set({ price: v })} error={fields.price} />
            <SelectField label={tr("Валюта")} value={draft.currency} options={CURRENCIES} onChange={(v) => set({ currency: v })} />
          </div>
          <CheckList label={tr("Кто выполняет")} value={draft.staff_ids} onChange={(v) => set({ staff_ids: v })}
            options={props.staff.filter((s) => s.active || draft.staff_ids.includes(s.id))} empty={tr("Сотрудников пока нет. Их можно добавить позже.")} />
          <Switch label={tr("Доступна для записи")} checked={draft.active} onChange={(v) => set({ active: v })} />
          {service && service.upcoming > 0 && (
            <p className="notice" style={{ display: "block" }}>{tr("На эту услугу уже есть {0}. Они сохранятся с прежними ценой и временем.", plural(service.upcoming, "запись|записи|записей"))}</p>
          )}
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" onClick={props.onClose}>{tr("Не сохранять")}</button>
          <SubmitButton busy={busy}>{tr("Сохранить")}</SubmitButton>
        </footer>
      </form>
    </Dialog>
  );
}
