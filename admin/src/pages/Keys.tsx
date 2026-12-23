import { Copy, KeyRound, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api, type Me, useData } from "../api.ts";
import { dayMonth } from "../format.ts";
import { Avatar, Badge, Confirm, Dialog, Empty, Loaded, PageHead, SelectField, SubmitButton, TextField, useSubmit, useToast } from "../ui.tsx";

interface Key { id: number; label: string; business_id: string | null; business: string | null; created_at: number; last_used_at: number | null }
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function Keys({ me }: { me: Me }) {
  const state = useData<Key[]>("/platform/keys");
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<Key | null>(null);
  const toast = useToast();
  return (
    <>
      <PageHead title="Доступы" text="Личные ключи для входа. Организация видит только свой раздел"><button type="button" className="primary" onClick={() => setAdding(true)}><Plus size={18} />Выдать доступ</button></PageHead>
      <Loaded state={state}>
        {(keys) => keys.length === 0 ? <section className="card"><Empty title="Пока есть только главный ключ" action={<button type="button" className="primary" onClick={() => setAdding(true)}><KeyRound size={18} />Выдать доступ</button>}>Выдайте организации её ключ: она увидит только свой раздел.</Empty></section> : (
          <section className="card">
            <table className="cards-on-phone">
              <thead><tr><th>Кому</th><th>Что видит</th><th>Последний вход</th><th /></tr></thead>
              <tbody>{keys.map((k) => (
                <tr key={k.id}>
                  <td><b style={{ fontWeight: 550 }}>{k.label}</b></td>
                  <td>{k.business_id ? <span className="with-avatar"><Avatar id={k.business_id} name={k.business ?? ""} size={30} />{k.business}</span> : <Badge kind="warn">всю платформу</Badge>}</td>
                  <td className="muted">{k.last_used_at ? dayMonth(k.last_used_at, TZ) : "ещё не входил"}</td>
                  <td className="row-actions"><button type="button" className="quiet danger" onClick={() => setRevoking(k)}>Отозвать</button></td>
                </tr>
              ))}</tbody>
            </table>
          </section>
        )}
      </Loaded>
      {adding && <NewKey me={me} onClose={() => { setAdding(false); void state.reload(); }} />}
      {revoking && (
        <Confirm title="Отозвать доступ?" action="Отозвать" onClose={() => setRevoking(null)} onConfirm={async () => {
          await api(`/platform/keys/${revoking.id}`, "DELETE");
          setRevoking(null);
          toast("Доступ отозван.");
          await state.reload();
        }}>
          <p>«{revoking.label}» сразу потеряет доступ, открытые сеансы закроются. Вернуть этот ключ нельзя, можно выдать новый.</p>
        </Confirm>
      )}
    </>
  );
}

function NewKey({ me, onClose }: { me: Me; onClose: () => void }) {
  const [label, setLabel] = useState("");
  const [business, setBusiness] = useState(me.businesses[0]?.id ?? "");
  const [key, setKey] = useState<string | null>(null);
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => setKey((await api<{ key: string }>("/platform/keys", "POST", { label, business_id: business || null })).key));
  };
  if (key) {
    return (
      <Dialog title="Ключ создан" onClose={onClose}>
        <div className="dialog-body">
          <p>Передайте ключ безопасным способом. Он показывается один раз.</p>
          <code className="secret">{key}</code>
        </div>
        <footer>
          <button type="button" onClick={() => navigator.clipboard.writeText(key).then(() => toast("Ключ скопирован."), () => toast("Скопируйте ключ вручную."))}><Copy size={17} />Скопировать</button>
          <button type="button" className="primary" onClick={onClose}>Готово</button>
        </footer>
      </Dialog>
    );
  }
  return (
    <Dialog title="Выдать доступ" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="dialog-body">
          <TextField label="Кому" value={label} onChange={setLabel} error={fields.label} placeholder="Например, администратор клиники" autoFocus />
          <SelectField label="Что видит" value={business} onChange={setBusiness}
            options={[...me.businesses.map((b) => [b.id, `Только «${b.name}»`] as const), ["", "Всю платформу"]]} />
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" onClick={onClose}>Не выдавать</button>
          <SubmitButton busy={busy}>Создать ключ</SubmitButton>
        </footer>
      </form>
    </Dialog>
  );
}
