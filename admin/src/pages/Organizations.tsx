import { Bot, Plus, TriangleAlert } from "lucide-react";
import { type CSSProperties, type FormEvent, useState } from "react";
import { api, type Me, useData } from "../api.ts";
import { LANGUAGES, num, plural, TIMEZONES, usd } from "../format.ts";
import { Avatar, Dialog, Loaded, PageHead, SelectField, SubmitButton, TextField, useSubmit, useToast } from "../ui.tsx";

interface Row { id: string; name: string; active: boolean; bookings: number; messages: number; cost_micro: number; bot_username: string | null; own_key: boolean }

export function Organizations({ refreshMe }: { me: Me; refreshMe: () => Promise<void> }) {
  const state = useData<Row[]>("/platform/businesses");
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHead title="Организации" text={state.data ? `${plural(state.data.length, "организация", "организации", "организаций")}, показатели за последние 30 дней` : " "}>
        <button type="button" className="primary" onClick={() => setAdding(true)}><Plus size={18} />Добавить</button>
      </PageHead>
      <Loaded state={state} height={420}>
        {(rows) => (
          <div className="grid-cards">
            {rows.map((r, i) => (
              <a key={r.id} href={`#/b/${r.id}/overview`} className={r.active ? "card org-card" : "card org-card off"} style={{ "--i": i } as CSSProperties}>
                <header><Avatar id={r.id} name={r.name} size={52} /><div><h2>{r.name}</h2><small>{r.id}</small></div></header>
                <div>
                  {!r.active ? <span className="badge off">отключена</span>
                    : r.bot_username ? <span className="badge good"><Bot size={15} />@{r.bot_username}</span>
                    : <span className="badge warn"><TriangleAlert size={14} />бот не подключён</span>}
                </div>
                <dl className="org-numbers">
                  <div><dt>Записи</dt><dd>{num(r.bookings)}</dd></div>
                  <div><dt>Сообщения</dt><dd>{num(r.messages)}</dd></div>
                  <div><dt>{r.own_key ? "Модель" : "Расходы"}</dt><dd>{r.own_key ? "свой ключ" : usd(r.cost_micro / 1e6)}</dd></div>
                </dl>
              </a>
            ))}
            <button type="button" className="add-card" style={{ "--i": rows.length } as CSSProperties} onClick={() => setAdding(true)}><Plus size={28} />Добавить организацию</button>
          </div>
        )}
      </Loaded>
      {adding && <NewOrganization onClose={() => setAdding(false)} onSaved={async (id) => { await refreshMe(); location.hash = `#/b/${id}/overview`; }} />}
    </>
  );
}

function NewOrganization({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => Promise<void> }) {
  const [v, setV] = useState({ id: "", name: "", timezone: "Asia/Almaty", default_locale: "ru" });
  const set = (patch: Partial<typeof v>) => setV((x) => ({ ...x, ...patch }));
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      await api("/platform/businesses", "POST", v);
      toast("Организация создана. Добавьте услуги и сотрудников.");
      await onSaved(v.id);
    });
  };
  return (
    <Dialog title="Новая организация" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="dialog-body">
          <TextField label="Название" value={v.name} onChange={(name) => set({ name })} error={fields.name} autoFocus />
          <TextField label="Адрес в системе" value={v.id} onChange={(id) => set({ id })} error={fields.id} placeholder="my-clinic"
            hint="Строчная латиница, цифры, дефис. Изменить потом нельзя." />
          <div className="cols">
            <SelectField label="Часовой пояс" value={v.timezone} options={TIMEZONES} onChange={(timezone) => set({ timezone })} />
            <SelectField label="Язык по умолчанию" value={v.default_locale} options={LANGUAGES} onChange={(default_locale) => set({ default_locale })} />
          </div>
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>
        <footer><button type="button" onClick={onClose}>Не создавать</button><SubmitButton busy={busy}>Создать</SubmitButton></footer>
      </form>
    </Dialog>
  );
}
