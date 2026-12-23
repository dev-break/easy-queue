import { Cpu, LoaderCircle, Play } from "lucide-react";
import { useMemo, useState } from "react";
import { api, useData } from "./api.ts";
import { num, usd } from "./format.ts";
import { Badge, Field, useSubmit } from "./ui.tsx";
import { tr } from "./i18n.ts";

interface CatalogModel { id: string; name: string; input: number | null; output: number | null }
interface TestResult { locale: string; text: string; ok: boolean; ms: number; costMicro: number; error: string | null }

// Средний размер запроса по живым замерам: 2270 токенов на вход и 170 на выход.
const per1000 = (m: CatalogModel) => (m.input === null || m.output === null ? null : (2270 * m.input + 170 * m.output) / 1000);
const priceText = (m: CatalogModel) => { const p = per1000(m); return p === null ? tr("цена неизвестна") : `≈ ${usd(p)}`; };

/** Выбор модели из каталога сервиса и её быстрая проверка. */
export function ModelPicker(props: { value: string; saved: string; onChange: (id: string) => void; service: string; testPath: string; canTest: boolean; error?: string }) {
  const catalog = useData<CatalogModel[]>("/models");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ model: string; rows: TestResult[] } | null>(null);
  const test = useSubmit();
  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (catalog.data ?? []).filter((m) => words.every((w) => `${m.id} ${m.name}`.toLowerCase().includes(w)));
  }, [catalog.data, query]);
  const current = catalog.data?.find((m) => m.id === props.value);

  return (
    <>
      <div className="model-now">
        <span className="avatar" style={{ "--tone": "var(--accent-soft)", "--size": "48px", color: "var(--accent)" } as React.CSSProperties}><Cpu size={24} /></span>
        <div><h3>{current?.name ?? props.value}</h3>
        <p className="muted"><code>{props.value}</code>{current && <> · {tr("{0} за 1000 сообщений", priceText(current))}</>}</p></div>
      </div>
      <Field label={tr("Выбрать другую")} error={props.error} hint={tr("Модели сервиса {0}, которые умеют отвечать по схеме. Справа: примерная цена 1000 сообщений.", props.service)}>
        {(id) => <input id={id} type="search" placeholder={tr("Например, haiku или gemini")} value={query} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />}
      </Field>
      {catalog.error && <p className="error-text" role="alert">{catalog.error}</p>}
      {(catalog.data || catalog.error) && (
        <div className="model-list">
          {found.map((m) => (
            <button type="button" key={m.id} aria-pressed={m.id === props.value} onClick={() => props.onChange(m.id)}>
              <span>{m.name}</span><span className="num">{priceText(m)}</span><small>{m.id}</small>
            </button>
          ))}
          {found.length === 0 && query.trim() && (
            <button type="button" onClick={() => props.onChange(query.trim())}><span>{tr("Использовать «{0}»", query.trim())}</span></button>
          )}
        </div>
      )}
      <div className="actions">
        <button type="button" disabled={test.busy || !props.canTest} onClick={() => test.submit(async () => {
          const model = props.value;
          setResults({ model, rows: await api<TestResult[]>(props.testPath, "POST", { model }) });
        })}>{test.busy ? <LoaderCircle size={17} className="spin" /> : <Play size={17} />}{tr("Проверить модель")}</button>
        <span className="hint">{props.canTest ? tr("По одной фразе на четырёх языках. Стоит доли цента.") : tr("Для проверки сохраните API-ключ.")}</span>
      </div>
      {test.error && <p className="error-text" role="alert">{test.error}</p>}
      {results && (
        <div className="table-wrap" aria-live="polite"><table>
          <caption className="hint" style={{ textAlign: "left" }}>{results.model}</caption>
          <thead><tr><th>{tr("Фраза")}</th><th>{tr("Результат")}</th><th className="num">{tr("Время")}</th></tr></thead>
          <tbody>{results.rows.map((r) => (
            <tr key={r.locale}>
              <td>{r.text}</td>
              <td>{r.ok ? <Badge kind="good">{tr("верно")}</Badge> : <Badge kind="warn">{r.error ? tr("нет ответа") : tr("неверно")}</Badge>}{r.error && <small>{r.error}</small>}</td>
              <td className="num">{tr("{0} с", num(Math.round(r.ms / 100) / 10))}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </>
  );
}
