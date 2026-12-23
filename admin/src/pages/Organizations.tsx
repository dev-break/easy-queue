import { type FormEvent, useState } from "react";
import { api, type Me, useData } from "../api.ts";
import { LANGUAGES, num, TIMEZONES, usd } from "../format.ts";
import { Badge, Dialog, Loaded, PageHead, SelectField, TextField, useSubmit, useToast } from "../ui.tsx";

interface Row { id: string; name: string; active: boolean; bookings: number; messages: number; cost_micro: number; bot_username: string | null; own_key: boolean }

export function Organizations({ refreshMe }: { me: Me; refreshMe: () => Promise<void> }) {
  const state = useData<Row[]>("/platform/businesses");
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHead title="Организации"><button type="button" className="primary" onClick={() => setAdding(true)}>Добавить организацию</button></PageHead>
      <Loaded state={state}>
        {(rows) => (
          <section className="card">
            <p className="muted">Показатели за последние 30 дней.</p>
            <div className="table-wrap"><table>
              <thead><tr><th>Организация</th><th>Бот</th><th className="num">Записи</th><th className="num">Сообщения</th><th className="num">Расходы на модель</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id} className={r.active ? undefined : "off"}>
                  <td><a href={`#/b/${r.id}/overview`}>{r.name}</a><small>{r.id}</small></td>
                  <td>{!r.active ? <Badge kind="off">отключена</Badge> : r.bot_username ? `@${r.bot_username}` : <a href={`#/b/${r.id}/connections`}>Подключить</a>}</td>
                  <td className="num">{num(r.bookings)}</td>
                  <td className="num">{num(r.messages)}</td>
                  <td className="num">{r.own_key ? <span className="muted">свой ключ</span> : usd(r.cost_micro / 1e6)}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </section>
        )}
      </Loaded>
      {adding && <NewOrganization onClose={() => setAdding(false)} onSaved={async (id) => { await refreshMe(); location.hash = `#/b/${id}/services`; }} />}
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
          <p className="hint">Бота можно подключить сразу после создания, в разделе «Подключения».</p>
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" onClick={onClose}>Не создавать</button>
          <button className="primary" disabled={busy}>Создать</button>
        </footer>
      </form>
    </Dialog>
  );
}
