import { Check, CircleCheck, LoaderCircle, type LucideIcon, TriangleAlert, X } from "lucide-react";
import { Component, createContext, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { ApiError } from "./api.ts";
import { Outline } from "./Logo.tsx";
import { tr } from "./i18n.ts";

// --- Поля ---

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

/** Пустое поле отправляется как null, и сервер попросит его заполнить. */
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

export function Segmented<T extends string | number>(props: { label: string; value: T; options: readonly (readonly [T, ReactNode])[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="group" aria-label={props.label}>
      {props.options.map(([v, text]) => <button key={v} type="button" aria-pressed={v === props.value} onClick={() => props.onChange(v)}>{text}</button>)}
    </div>
  );
}

export function SubmitButton({ busy, children, disabled }: { busy: boolean; children: ReactNode; disabled?: boolean }) {
  return <button className="primary" disabled={busy || disabled}>{busy && <LoaderCircle size={18} className="spin" />}{children}</button>;
}

// --- Окна ---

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
        <button type="button" className="icon" aria-label={tr("Закрыть")} onClick={props.onClose}><X size={20} /></button>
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
        <button type="button" onClick={props.onClose}>{tr("Не менять")}</button>
        <button type="button" className="solid-danger" disabled={busy} onClick={() => submit(props.onConfirm)}>{busy && <LoaderCircle size={18} className="spin" />}{props.action}</button>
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

/** Появляется, только когда есть что сохранять. Кнопка отправляет форму, внутри которой лежит панель. */
export function SaveBar({ dirty, busy, error, onReset }: { dirty: boolean; busy: boolean; error: string | null; onReset: () => void }) {
  if (!dirty) return null;
  return (
    <div className="save-bar" role="region" aria-label={tr("Несохранённые изменения")}>
      {error ? <span className="error-text" role="alert">{error}</span> : <span>{tr("Есть несохранённые изменения")}</span>}
      <button type="button" onClick={onReset} disabled={busy}>{tr("Сбросить")}</button>
      <SubmitButton busy={busy}>{tr("Сохранить")}</SubmitButton>
    </div>
  );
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
      <div className="toast-area" role="status">{toast && <div className="toast" key={toast.id}><CircleCheck size={20} />{toast.text}</div>}</div>
    </ToastContext>
  );
}

// --- Разметка страниц ---

export function PageHead(props: { title: string; text?: ReactNode; children?: ReactNode }) {
  return <div className="page-head"><div><h1>{props.title}</h1>{props.text && <p>{props.text}</p>}</div><div className="actions">{props.children}</div></div>;
}

export function CardHead(props: { icon?: LucideIcon; title: ReactNode; children?: ReactNode }) {
  return <div className="card-head"><h2>{props.icon && <props.icon size={20} />}{props.title}</h2>{props.children}</div>;
}

/** Раздел настроек: слева объяснение, справа поля. */
export function Section(props: { icon: LucideIcon; title: string; text?: ReactNode; badge?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-text"><h2><props.icon size={20} />{props.title}</h2>{props.text && <p>{props.text}</p>}{props.badge}</div>
      <div className="card form">{props.children}</div>
    </section>
  );
}

export function Empty(props: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><Outline /><b>{props.title}</b>{props.children && <p>{props.children}</p>}{props.action}</div>;
}

/** Состояния загрузки в одном месте: первая загрузка, ошибка, готово. */
export function Loaded<T>(props: { state: { data: T | null; error: string | null; loading: boolean; reload: () => void }; height?: number; children: (data: T) => ReactNode }) {
  const { data, error, loading, reload } = props.state;
  if (error) return <div className="notice bad" role="alert"><TriangleAlert size={20} /><p>{error}</p><button type="button" onClick={reload}>{tr("Повторить")}</button></div>;
  if (data === null) return <div className="skeleton" style={{ height: props.height ?? 260 }} aria-busy aria-label={tr("Загрузка")} />;
  return <div className={loading ? "stack stale" : "stack"}>{props.children(data)}</div>;
}

export function Badge({ kind, children }: { kind: "good" | "warn" | "off"; children: ReactNode }) {
  return <span className={`badge ${kind}`}>{kind === "good" ? <Check size={14} /> : kind === "warn" ? <TriangleAlert size={14} /> : null}{children}</span>;
}

const TONES = ["#7fd4e2", "#f2b33d", "#9fd8a4", "#f0a58a", "#b7b6f0", "#e7cf7a"];

/** Цвет зависит от id, поэтому у организации и сотрудника он не меняется. */
export function Avatar({ id, name, size, round }: { id: string | number; name: string; size?: number; round?: boolean }) {
  const hash = [...String(id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  const letter = (/[«“"](.)/u.exec(name)?.[1] ?? name[0] ?? "?").toUpperCase();
  return <span className={`avatar${round ? " round" : ""}`} aria-hidden style={{ "--tone": TONES[hash % TONES.length], ...(size && { "--size": `${size}px` }) } as React.CSSProperties}>{letter}</span>;
}

/** Число «докручивается» до значения. Программы чтения с экрана сразу получают итог. */
export function CountUp({ value, format }: { value: number; format: (n: number) => string }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden) { from.current = value; setShown(value); return; }
    const start = performance.now(), origin = from.current;
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / 800);
      const next = t === 1 ? value : origin + (value - origin) * (1 - (1 - t) ** 4);
      from.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);
  const whole = Number.isInteger(value);
  return <><span aria-hidden>{format(whole ? Math.round(shown) : shown)}</span><span className="sr">{format(value)}</span></>;
}

/** Ошибка одного экрана не должна прятать меню и остальные разделы. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return <div className="notice bad" role="alert"><TriangleAlert size={20} /><p>{tr("Этот экран не открылся из-за ошибки.")}</p><button type="button" onClick={() => location.reload()}>{tr("Обновить страницу")}</button></div>;
  }
}
