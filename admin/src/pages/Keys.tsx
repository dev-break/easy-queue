import { Copy, KeyRound, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api, type Me, useData } from "../api.ts";
import { dayMonth } from "../format.ts";
import { Avatar, Badge, Confirm, Dialog, Empty, Loaded, PageHead, SelectField, SubmitButton, TextField, useSubmit, useToast } from "../ui.tsx";
import { tr } from "../i18n.ts";

interface Key { id: number; label: string; business_id: string | null; business: string | null; created_at: number; last_used_at: number | null }
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function Keys({ me }: { me: Me }) {
  const state = useData<Key[]>("/platform/keys");
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<Key | null>(null);
  const toast = useToast();
  return (
    <>
      <PageHead title={tr("Доступы")} text={tr("Личные ключи для входа. Организация видит только свой раздел")}><button type="button" className="primary" onClick={() => setAdding(true)}><Plus size={18} />{tr("Выдать доступ")}</button></PageHead>
      <Loaded state={state}>
        {(keys) => keys.length === 0 ? <section className="card"><Empty title={tr("Пока есть только главный ключ")} action={<button type="button" className="primary" onClick={() => setAdding(true)}><KeyRound size={18} />{tr("Выдать доступ")}</button>}>{tr("Выдайте организации её ключ: она увидит только свой раздел.")}</Empty></section> : (
          <section className="card">
            <table className="cards-on-phone">
              <thead><tr><th>{tr("Кому")}</th><th>{tr("Что видит")}</th><th>{tr("Последний вход")}</th><th /></tr></thead>
              <tbody>{keys.map((k) => (
                <tr key={k.id}>
                  <td><b style={{ fontWeight: 550 }}>{k.label}</b></td>
                  <td>{k.business_id ? <span className="with-avatar"><Avatar id={k.business_id} name={k.business ?? ""} size={30} />{k.business}</span> : <Badge kind="warn">{tr("всю платформу")}</Badge>}</td>
                  <td className="muted">{k.last_used_at ? dayMonth(k.last_used_at, TZ) : tr("ещё не входил")}</td>
                  <td className="row-actions"><button type="button" className="quiet danger" onClick={() => setRevoking(k)}>{tr("Отозвать")}</button></td>
                </tr>
              ))}</tbody>
            </table>
          </section>
        )}
      </Loaded>
      {adding && <NewKey me={me} onClose={() => { setAdding(false); void state.reload(); }} />}
      {revoking && (
        <Confirm title={tr("Отозвать доступ?")} action={tr("Отозвать")} onClose={() => setRevoking(null)} onConfirm={async () => {
          await api(`/platform/keys/${revoking.id}`, "DELETE");
          setRevoking(null);
          toast(tr("Доступ отозван."));
          await state.reload();
        }}>
          <p>{tr("«{0}» сразу потеряет доступ, открытые сеансы закроются. Вернуть этот ключ нельзя, можно выдать новый.", revoking.label)}</p>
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
      <Dialog title={tr("Ключ создан")} onClose={onClose}>
        <div className="dialog-body">
          <p>{tr("Передайте ключ безопасным способом. Он показывается один раз.")}</p>
          <code className="secret">{key}</code>
        </div>
        <footer>
          <button type="button" onClick={() => navigator.clipboard.writeText(key).then(() => toast(tr("Ключ скопирован.")), () => toast(tr("Скопируйте ключ вручную.")))}><Copy size={17} />{tr("Скопировать")}</button>
          <button type="button" className="primary" onClick={onClose}>{tr("Готово")}</button>
        </footer>
      </Dialog>
    );
  }
  return (
    <Dialog title={tr("Выдать доступ")} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <div className="dialog-body">
          <TextField label={tr("Кому")} value={label} onChange={setLabel} error={fields.label} placeholder={tr("Например, администратор клиники")} autoFocus />
          <SelectField label={tr("Что видит")} value={business} onChange={setBusiness}
            options={[...me.businesses.map((b) => [b.id, tr("Только «{0}»", b.name)] as const), ["", tr("Всю платформу")]]} />
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" onClick={onClose}>{tr("Не выдавать")}</button>
          <SubmitButton busy={busy}>{tr("Создать ключ")}</SubmitButton>
        </footer>
      </form>
    </Dialog>
  );
}
