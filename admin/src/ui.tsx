import { Component, createContext, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { ApiError } from "./api.ts";

export function Field(props: { label: string; hint?: ReactNode; error?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={`field${props.error ? " invalid" : ""}`}>
      <label htmlFor={id}>{props.label}</label>
      {props.children(id)}
      {props.error ? <p className="error-text">{props.error}</p> : props.hint && <p className="hint">{props.hint}</p>}
    </div>
  );
}

export function TextField(props: {
  label: string; value: string; onChange: (v: string) => void; hint?: ReactNode; error?: string;
  type?: string; placeholder?: string; autoFocus?: boolean; autoComplete?: string;
}) {
  return (
    <Field label={props.label} hint={props.hint} error={props.error}>
      {(id) => (
        <input
          id={id} type={props.type ?? "text"} value={props.value} placeholder={props.placeholder}
          autoFocus={props.autoFocus} autoComplete={props.autoComplete ?? "off"}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

/** Число хранится строкой, пока человек печатает; пустое поле отправляется как null, и сервер попросит его заполнить. */
export function NumberField(props: {
  label: string; value: number | null; onChange: (v: number | null) => void; hint?: ReactNode; error?: string; suffix?: string;
}) {
  return (
    <Field label={props.label} hint={props.hint} error={props.error}>
      {(id) => (
        <div className="with-suffix">
          <input
            id={id} type="number" inputMode="numeric" value={props.value ?? ""}
            onChange={(e) => props.onChange(e.target.value === "" ? null : Number(e.target.value))}
          />
          {props.suffix && <span>{props.suffix}</span>}
        </div>
      )}
    </Field>
  );
}

export function SelectField(props: {
  label: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string])[]; hint?: ReactNode; error?: string;
}) {
  return (
    <Field label={props.label} hint={props.hint} error={props.error}>
      {(id) => (
        <select id={id} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
          {props.options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
        </select>
      )}
    </Field>
  );
}

export function Switch(props: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: ReactNode }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span className="track" aria-hidden />
      <span>{props.label}{props.hint && <small>{props.hint}</small>}</span>
    </label>
  );
}

export function CheckList(props: { label: string; options: { id: number; name: string }[]; value: number[]; onChange: (v: number[]) => void; empty: string }) {
  return (
    <fieldset className="checks">
      <legend>{props.label}</legend>
      {props.options.length === 0 && <p className="hint">{props.empty}</p>}
      {props.options.map((o) => (
        <label key={o.id}>
          <input
            type="checkbox" checked={props.value.includes(o.id)}
            onChange={(e) => props.onChange(e.target.checked ? [...props.value, o.id] : props.value.filter((x) => x !== o.id))}
          />
          {o.name}
        </label>
      ))}
    </fieldset>
  );
}

export function Dialog(props: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className={props.wide ? "wide" : ""} aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); props.onClose(); }}>
      <header>
        <h2 id={titleId}>{props.title}</h2>
        <button type="button" className="icon" aria-label="Закрыть" onClick={props.onClose}>✕</button>
      </header>
      {props.children}
    </dialog>
  );
}

export function Confirm(props: { title: string; children: ReactNode; action: string; onConfirm: () => Promise<void>; onClose: () => void }) {
  const { busy, error, submit } = useSubmit();
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <div className="dialog-body">{props.children}{error && <p className="error-text" role="alert">{error}</p>}</div>
      <footer>
        <button type="button" onClick={props.onClose}>Не менять</button>
        <button type="button" className="danger" disabled={busy} onClick={() => submit(props.onConfirm)}>{props.action}</button>
      </footer>
    </Dialog>
  );
}

/** Общая обработка отправки формы: блокировка кнопки, общая ошибка и ошибки полей. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const submit = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError) setFields(e.fields);
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, fields, submit };
}

const ToastContext = createContext<(text: string) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  const show = useCallback((text: string) => setToast({ id: Date.now(), text }), []);
  return (
    <ToastContext value={show}>
      {children}
      <div className="toast-area" role="status">{toast && <div className="toast" key={toast.id}>{toast.text}</div>}</div>
    </ToastContext>
  );
}

export function PageHead(props: { title: string; children?: ReactNode }) {
  return <div className="page-head"><h1>{props.title}</h1><div className="actions">{props.children}</div></div>;
}

/** Состояния загрузки в одном месте: первая загрузка, ошибка, готово. */
export function Loaded<T>(props: { state: { data: T | null; error: string | null; loading: boolean; reload: () => void }; children: (data: T) => ReactNode }) {
  const { data, error, loading, reload } = props.state;
  if (error) return <div className="notice bad" role="alert">{error} <button type="button" onClick={reload}>Повторить</button></div>;
  if (data === null) return <p className="muted" aria-busy>Загрузка…</p>;
  return <div className={loading ? "stale" : undefined}>{props.children(data)}</div>;
}

export const Badge = ({ kind, children }: { kind: "good" | "warn" | "off"; children: ReactNode }) => <span className={`badge ${kind}`}>{children}</span>;

/** Ошибка одного экрана не должна прятать меню и остальные разделы. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return <div className="notice bad" role="alert">Этот экран не открылся из-за ошибки. <button type="button" onClick={() => location.reload()}>Обновить страницу</button></div>;
  }
}
