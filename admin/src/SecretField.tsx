import { type FormEvent, type ReactNode, useState } from "react";
import { api } from "./api.ts";
import { Badge, Confirm, TextField, useSubmit, useToast } from "./ui.tsx";

/** Ключ или токен: показываем только последние символы, заменить можно, прочитать обратно нельзя. */
export function SecretField(props: {
  label: string; hint: ReactNode; saved: string | null; path: string; field: "key" | "token"; placeholder: string;
  submitText: string; savedText: string; removeTitle: string; removeText: string; removeAction: string; onDone: () => Promise<void>;
}) {
  const [value, setValue] = useState("");
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const { busy, error, fields, submit } = useSubmit();
  const toast = useToast();
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      await api(props.path, "PUT", { [props.field]: value.trim() });
      setValue("");
      setEditing(false);
      toast(props.savedText);
      await props.onDone();
    });
  };
  return (
    <>
      {props.saved && (
        <div className="actions">
          <span>{props.label}: <code>····{props.saved}</code> <Badge kind="good">сохранён</Badge></span>
          {!editing && <button type="button" className="quiet" onClick={() => setEditing(true)}>Заменить</button>}
          <button type="button" className="quiet danger" onClick={() => setRemoving(true)}>{props.removeAction}</button>
        </div>
      )}
      {(!props.saved || editing) && (
        <form className="form" onSubmit={onSubmit}>
          <TextField label={props.saved ? `Новый ${props.label.toLowerCase()}` : props.label} type="password" value={value} onChange={setValue}
            placeholder={props.placeholder} hint={props.hint} error={fields[props.field] ?? error ?? undefined} />
          <div className="actions">
            <button className="primary" disabled={busy || !value.trim()}>{busy ? "Проверяю…" : props.submitText}</button>
            {editing && <button type="button" onClick={() => { setEditing(false); setValue(""); }}>Не менять</button>}
          </div>
        </form>
      )}
      {removing && (
        <Confirm title={props.removeTitle} action={props.removeAction} onClose={() => setRemoving(false)} onConfirm={async () => {
          await api(props.path, "DELETE");
          setRemoving(false);
          toast("Готово.");
          await props.onDone();
        }}><p>{props.removeText}</p></Confirm>
      )}
    </>
  );
}
