import { Bot, Plus, TriangleAlert } from "lucide-react";
import { type CSSProperties, type FormEvent, useState } from "react";
import { api, type Me, useData } from "../api.ts";
import { num, plural, TIMEZONES, usd } from "../format.ts";
import { Avatar, Dialog, Loaded, PageHead, SelectField, SubmitButton, TextField, useSubmit, useToast } from "../ui.tsx";
import { LANGUAGES, locale, tr } from "../i18n.ts";

interface Row { id: string; name: string; active: boolean; bookings: number; messages: number; cost_micro: number; bot_username: string | null; own_key: boolean }

export function Organizations({ refreshMe }: { me: Me; refreshMe: () => Promise<void> }) {
  const state = useData<Row[]>("/platform/businesses");
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHead title={tr("Организации")} text={state.data ? tr("{0}, показатели за последние 30 дней", plural(state.data.length, "организация|организации|организаций")) : " "}>
        <button type="button" className="primary" onClick={() => setAdding(true)}><Plus size={18} />{tr("Добавить")}</button>
      </PageHead>
      <Loaded state={state} height={420}>
        {(rows) => (
          <div className="grid-cards">
            {rows.map((r, i) => (
              <a key={r.id} href={`#/b/${r.id}/overview`} className={r.active ? "card org-card" : "card org-card off"} style={{ "--i": i } as CSSProperties}>
                <header><Avatar id={r.id} name={r.name} size={52} /><div><h2>{r.name}</h2><small>{r.id}</small></div></header>
                <div>
                  {!r.active ? <span className="badge off">{tr("отключена")}</span>
                    : r.bot_username ? <span className="badge good"><Bot size={15} />@{r.bot_username}</span>
                    : <span className="badge warn"><TriangleAlert size={14} />{tr("бот не подключён")}</span>}
                </div>
                <dl className="org-numbers">
                  <div><dt>{tr("Записи")}</dt><dd>{num(r.bookings)}</dd></div>
                  <div><dt>{tr("Сообщения")}</dt><dd>{num(r.messages)}</dd></div>
                  <div><dt>{r.own_key ? tr("Модель") : tr("Расходы")}</dt><dd>{r.own_key ? tr("свой ключ") : usd(r.cost_micro / 1e6)}</dd></div>
                </dl>
              </a>
            ))}
            <button type="button" className="add-card" style={{ "--i": rows.length } as CSSProperties} onClick={() => setAdding(true)}><Plus size={28} />{tr("Добавить организацию")}</button>
          </div>
        )}
      </Loaded>
      {adding && <NewOrganization onClose={() => setAdding(false)} onSaved={async (id) => { await refreshMe(); location.hash = `#/b/${id}/overview`; }} />}
    </>
  );
}

function NewOrganization({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => Promise<void> }) {
  const [v, setV] = useState({ id: "", name: "", timezone: "Asia/Almaty", default_locale: locale as string });
  const set = (patch: Partial<typeof v>) => setV((x) => ({ ...x, ...patch }));
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      await api("/platform/businesses", "POST", v);
      toast(tr("Организация создана. Добавьте услуги и сотрудников."));
      await onSaved(v.id);
    });
  };
  return (
    <Dialog title={tr("Новая организация")} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="dialog-body">
          <TextField label={tr("Название")} value={v.name} onChange={(name) => set({ name })} error={fields.name} autoFocus />
          <TextField label={tr("Адрес в системе")} value={v.id} onChange={(id) => set({ id })} error={fields.id} placeholder="my-clinic"
            hint={tr("Строчная латиница, цифры, дефис. Изменить потом нельзя.")} />
          <div className="cols">
            <SelectField label={tr("Часовой пояс")} value={v.timezone} options={TIMEZONES} onChange={(timezone) => set({ timezone })} />
            <SelectField label={tr("Язык по умолчанию")} value={v.default_locale} options={LANGUAGES} onChange={(default_locale) => set({ default_locale })} />
          </div>
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>
        <footer><button type="button" onClick={onClose}>{tr("Не создавать")}</button><SubmitButton busy={busy}>{tr("Создать")}</SubmitButton></footer>
      </form>
    </Dialog>
  );
}
